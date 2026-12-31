import type {
  OnnxInferenceSessionLike,
  OnnxInputMetadataLike,
  OnnxRuntimeWebLike,
  OnnxSessionCreateOptionsLike,
  OnnxTensorDtype,
  OnnxTensorLike,
} from "./local-webgpu-engine.js";

/** Transferable numeric tensor payload sent across the ONNX Web Worker boundary. */
export interface OnnxWorkerTensorPayload {
  /** Tensor element type. */
  readonly type: OnnxTensorDtype;
  /** Underlying typed array buffer. */
  readonly data: Float32Array | Int32Array | BigInt64Array;
  /** Tensor dimension sizes. */
  readonly dims: readonly number[];
}

/** Minimal `Worker` subset used by {@link createWorkerOnnxRuntime}, allowing test doubles. */
export interface OnnxWorkerLike {
  /** Posts a message and optional transferable buffers to the worker. */
  postMessage(message: unknown, transfer?: Transferable[]): void;
  /** Terminates the worker immediately, releasing WASM and WebGPU memory. */
  terminate(): void;
  /** Handler invoked with replies posted by the worker. */
  onmessage: ((event: MessageEvent<unknown>) => void) | null;
  /** Handler invoked on uncaught worker errors. */
  onerror: ((event: ErrorEvent) => void) | null;
}

/** Minimal dedicated worker global scope subset accepted by {@link attachOnnxWorkerHandler}. */
export interface OnnxWorkerScopeLike {
  /** Worker name (used to avoid hijacking ONNX Runtime `em-pthread` sub-workers). */
  readonly name?: string;
  /** Handler receiving incoming requests from the main thread. */
  onmessage: ((event: MessageEvent<unknown>) => void) | null;
  /** Posts a reply and optional transferable buffers back to the main thread. */
  postMessage(message: unknown, transfer?: Transferable[]): void;
}

interface SessionInfo {
  readonly session: number;
  readonly inputNames?: readonly string[];
  readonly outputNames?: readonly string[];
  readonly inputMetadata?:
    | readonly OnnxInputMetadataLike[]
    | Readonly<Record<string, OnnxInputMetadataLike>>;
}

type WorkerRequestBody =
  | {
      readonly type: "create";
      readonly model: Uint8Array;
      readonly options?: OnnxSessionCreateOptionsLike;
    }
  | {
      readonly type: "run";
      readonly session: number;
      readonly feeds: Record<string, OnnxWorkerTensorPayload>;
    }
  | {
      readonly type: "release";
      readonly session: number;
    };

type WorkerRequest = WorkerRequestBody & { readonly id: number };

type WorkerReply =
  | { readonly id: number; readonly ok: true; readonly result: unknown }
  | { readonly id: number; readonly ok: false; readonly message: string };

class WireTensor implements OnnxTensorLike {
  readonly type: OnnxTensorDtype;
  readonly data: Float32Array | Int32Array | BigInt64Array;
  readonly dims: readonly number[];

  constructor(
    type: OnnxTensorDtype,
    data: Float32Array | Int32Array | BigInt64Array,
    dims: readonly number[],
  ) {
    this.type = type;
    this.data = data;
    this.dims = dims;
  }
}

function isTransferableArrayBuffer(buffer: ArrayBufferLike): buffer is ArrayBuffer {
  return typeof ArrayBuffer !== "undefined" && buffer instanceof ArrayBuffer;
}

function copyOutputData(
  data: OnnxTensorLike["data"],
  type?: string,
): Float32Array | Int32Array | BigInt64Array {
  if (data instanceof Float32Array) {
    return data.slice();
  }
  if (data instanceof Int32Array) {
    return data.slice();
  }
  if (data instanceof BigInt64Array) {
    return data.slice();
  }
  if (type === "int64") {
    return BigInt64Array.from(Array.from(data, (v) => BigInt(typeof v === "bigint" ? v : Number(v ?? 0))));
  }
  if (type === "int32") {
    return Int32Array.from(Array.from(data, (v) => Number(v ?? 0)));
  }
  return Float32Array.from(Array.from(data, (v) => Number(v ?? 0)));
}

function normalizeTensorType(type: string | undefined, data: Float32Array | Int32Array | BigInt64Array): OnnxTensorDtype {
  if (type === "int64" || data instanceof BigInt64Array) {
    return "int64";
  }
  if (type === "int32" || data instanceof Int32Array) {
    return "int32";
  }
  return "float32";
}

function extractInputMetadata(
  meta: OnnxInferenceSessionLike["inputMetadata"],
): SessionInfo["inputMetadata"] {
  if (!meta) {
    return undefined;
  }
  if (Array.isArray(meta)) {
    return meta.map((entry) => ({
      ...(entry?.name !== undefined ? { name: entry.name } : {}),
      ...(entry?.type !== undefined ? { type: entry.type } : {}),
    }));
  }
  const copy: Record<string, OnnxInputMetadataLike> = {};
  for (const [key, entry] of Object.entries(meta)) {
    copy[key] = {
      ...(entry?.name !== undefined ? { name: entry.name } : {}),
      ...(entry?.type !== undefined ? { type: entry.type } : {}),
    };
  }
  return copy;
}

/**
 * Creates an {@link OnnxRuntimeWebLike} adapter that executes ONNX model loading
 * and inference inside a dedicated Web Worker (supporting both WebGPU and WASM
 * execution providers off the main UI thread).
 *
 * The worker starts lazily when the first session is created and terminates
 * automatically once all sessions are released so GPU/WASM memory is reclaimed.
 *
 * @param spawnWorker - Factory returning a dedicated module `Worker` running {@link attachOnnxWorkerHandler}.
 * @returns An {@link OnnxRuntimeWebLike} suitable for passing as `ort` or `loadOrt` to {@link createLocalWebGpuEngine}.
 * @example
 * ```ts
 * import { createLocalWebGpuEngine, createWorkerOnnxRuntime } from "@pelen/kit/ui";
 *
 * const engine = createLocalWebGpuEngine({
 *   model: "whisper-base-fp16",
 *   loadOrt: async () =>
 *     createWorkerOnnxRuntime(
 *       () => new Worker(new URL("./onnx.worker.ts", import.meta.url), { type: "module" }),
 *     ),
 * });
 * ```
 */
export function createWorkerOnnxRuntime(
  spawnWorker: () => OnnxWorkerLike,
): OnnxRuntimeWebLike {
  let worker: OnnxWorkerLike | null = null;
  let nextRequestId = 0;
  let activeSessions = 0;
  const pending = new Map<
    number,
    { resolve: (result: unknown) => void; reject: (error: Error) => void }
  >();

  const shutDown = (reason: string): void => {
    const current = worker;
    worker = null;
    activeSessions = 0;
    if (current) {
      current.onmessage = null;
      current.onerror = null;
      try {
        current.terminate();
      } catch {
        // Ignore termination errors during teardown.
      }
    }
    const waiters = [...pending.values()];
    pending.clear();
    for (const waiter of waiters) {
      waiter.reject(new Error(reason));
    }
  };

  const ensureWorker = (): OnnxWorkerLike => {
    if (worker) {
      return worker;
    }
    const started = spawnWorker();
    started.onmessage = (event) => {
      const reply = event.data as WorkerReply | undefined;
      if (!reply || typeof reply.id !== "number") {
        return;
      }
      const waiter = pending.get(reply.id);
      if (!waiter) {
        return;
      }
      pending.delete(reply.id);
      if (reply.ok) {
        waiter.resolve(reply.result);
      } else {
        waiter.reject(new Error(reply.message || "ONNX worker request failed."));
      }
    };
    started.onerror = (event) => {
      shutDown(event?.message || "Local speech ONNX worker crashed.");
    };
    worker = started;
    return started;
  };

  const send = <T>(
    message: WorkerRequestBody,
    transfer: Transferable[] = [],
  ): Promise<T> => {
    const target = ensureWorker();
    const id = ++nextRequestId;
    return new Promise<T>((resolve, reject) => {
      pending.set(id, { resolve: resolve as (value: unknown) => void, reject });
      try {
        target.postMessage({ id, ...message }, transfer);
      } catch (err) {
        pending.delete(id);
        reject(err instanceof Error ? err : new Error(String(err)));
      }
    });
  };

  const terminateIfIdle = (): void => {
    if (activeSessions === 0 && pending.size === 0) {
      shutDown("Local speech ONNX worker closed.");
    }
  };

  const create = async (
    modelBytes: Uint8Array,
    options?: OnnxSessionCreateOptionsLike,
  ): Promise<OnnxInferenceSessionLike> => {
    // Only transfer an exclusive full-buffer ArrayBuffer; otherwise copy a slice so callers' buffers stay intact.
    const ownsFullBuffer =
      modelBytes.byteOffset === 0 &&
      modelBytes.byteLength === modelBytes.buffer.byteLength &&
      isTransferableArrayBuffer(modelBytes.buffer);
    const payload = ownsFullBuffer ? modelBytes : modelBytes.slice();
    const transfer: Transferable[] = isTransferableArrayBuffer(payload.buffer)
      ? [payload.buffer]
      : [];

    let info: SessionInfo;
    try {
      info = await send<SessionInfo>(
        {
          type: "create",
          model: payload,
          ...(options ? { options } : {}),
        },
        transfer,
      );
    } catch (err) {
      terminateIfIdle();
      throw err;
    }

    activeSessions += 1;
    const owner = worker;
    let released = false;
    const isAlive = (): boolean => !released && worker === owner && owner !== null;

    return {
      ...(info.inputNames ? { inputNames: info.inputNames } : {}),
      ...(info.outputNames ? { outputNames: info.outputNames } : {}),
      ...(info.inputMetadata ? { inputMetadata: info.inputMetadata } : {}),
      run: async (feeds) => {
        if (!isAlive()) {
          throw new Error("ONNX worker session is no longer loaded.");
        }
        const wireFeeds: Record<string, OnnxWorkerTensorPayload> = {};
        for (const [name, tensor] of Object.entries(feeds)) {
          const copied = copyOutputData(tensor.data, tensor.type);
          wireFeeds[name] = {
            type: normalizeTensorType(tensor.type, copied),
            data: copied,
            dims: [...tensor.dims],
          };
        }
        return await send<Record<string, OnnxTensorLike>>({
          type: "run",
          session: info.session,
          feeds: wireFeeds,
        });
      },
      release: async () => {
        if (!isAlive()) {
          return;
        }
        released = true;
        try {
          await send<null>({ type: "release", session: info.session });
        } finally {
          activeSessions = Math.max(0, activeSessions - 1);
          terminateIfIdle();
        }
      },
    };
  };

  return {
    Tensor: WireTensor as OnnxRuntimeWebLike["Tensor"],
    InferenceSession: { create },
  };
}

/**
 * Attaches the worker-side message handler for {@link createWorkerOnnxRuntime}
 * inside a dedicated Web Worker script.
 *
 * Automatically skips binding on ONNX Runtime's own `em-pthread` sub-workers so
 * multi-threaded WASM execution continues to function when cross-origin isolated.
 *
 * @param ort - Loaded `onnxruntime-web` module inside the worker.
 * @param target - Worker global scope (defaults to `globalThis`).
 * @example
 * ```ts
 * import type { OnnxRuntimeWebLike } from "@pelen/kit/ui";
 * import { attachOnnxWorkerHandler } from "@pelen/kit/ui";
 *
 * declare const ort: OnnxRuntimeWebLike;
 * attachOnnxWorkerHandler(ort);
 * ```
 */
export function attachOnnxWorkerHandler(
  ort: OnnxRuntimeWebLike,
  target: OnnxWorkerScopeLike = globalThis as unknown as OnnxWorkerScopeLike,
): void {
  if (typeof target.name === "string" && target.name.startsWith("em-pthread")) {
    return;
  }

  const sessions = new Map<number, OnnxInferenceSessionLike>();
  let nextSessionId = 0;

  const getSession = (id: number): OnnxInferenceSessionLike => {
    const found = sessions.get(id);
    if (!found) {
      throw new Error("ONNX worker session is no longer loaded.");
    }
    return found;
  };

  target.onmessage = (event: MessageEvent<unknown>) => {
    const req = event.data as WorkerRequest | undefined;
    if (!req || typeof req.id !== "number") {
      return;
    }

    void (async () => {
      try {
        if (req.type === "create") {
          const session = await ort.InferenceSession.create(req.model, req.options);
          const sessionId = ++nextSessionId;
          sessions.set(sessionId, session);
          const info: SessionInfo = {
            session: sessionId,
            ...(session.inputNames ? { inputNames: [...session.inputNames] } : {}),
            ...(session.outputNames ? { outputNames: [...session.outputNames] } : {}),
            ...(session.inputMetadata
              ? { inputMetadata: extractInputMetadata(session.inputMetadata) }
              : {}),
          };
          target.postMessage({ id: req.id, ok: true, result: info } satisfies WorkerReply);
          return;
        }

        if (req.type === "run") {
          const session = getSession(req.session);
          const feeds: Record<string, OnnxTensorLike> = {};
          for (const [name, tensor] of Object.entries(req.feeds)) {
            feeds[name] =
              tensor.type === "int64"
                ? new ort.Tensor("int64", tensor.data as BigInt64Array, tensor.dims)
                : new ort.Tensor(tensor.type, tensor.data as Float32Array | Int32Array, tensor.dims);
          }
          const outputs = await session.run(feeds);
          const wireOutputs: Record<string, OnnxWorkerTensorPayload> = {};
          const transfer: Transferable[] = [];
          for (const [name, tensor] of Object.entries(outputs)) {
            const copied = copyOutputData(tensor.data, tensor.type);
            wireOutputs[name] = {
              type: normalizeTensorType(tensor.type, copied),
              data: copied,
              dims: [...tensor.dims],
            };
            if (isTransferableArrayBuffer(copied.buffer)) {
              transfer.push(copied.buffer);
            }
          }
          target.postMessage(
            { id: req.id, ok: true, result: wireOutputs } satisfies WorkerReply,
            transfer,
          );
          return;
        }

        if (req.type === "release") {
          const session = sessions.get(req.session);
          sessions.delete(req.session);
          await session?.release?.();
          target.postMessage({ id: req.id, ok: true, result: null } satisfies WorkerReply);
          return;
        }
      } catch (err) {
        const message = err instanceof Error && err.message ? err.message : String(err);
        target.postMessage({ id: req.id, ok: false, message } satisfies WorkerReply);
      }
    })();
  };
}

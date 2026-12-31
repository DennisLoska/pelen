import { describe, expect, it, vi } from "vitest";
import type {
  OnnxRuntimeWebLike,
  OnnxSessionCreateOptionsLike,
  OnnxTensorDtype,
  OnnxTensorLike,
} from "../../../src/ui/voice/local-webgpu-engine.js";
import {
  attachOnnxWorkerHandler,
  createWorkerOnnxRuntime,
  type OnnxWorkerLike,
  type OnnxWorkerScopeLike,
} from "../../../src/ui/voice/onnx-worker.js";

class FakeTensor implements OnnxTensorLike {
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

function createConnectedWorker(ort: OnnxRuntimeWebLike, name = "onnx-worker") {
  let terminated = false;
  const hostSide: OnnxWorkerLike = {
    onmessage: null,
    onerror: null,
    postMessage(message) {
      if (terminated) {
        throw new Error("Worker already terminated");
      }
      queueMicrotask(() => {
        workerScope.onmessage?.({ data: message } as MessageEvent<unknown>);
      });
    },
    terminate() {
      terminated = true;
    },
  };
  const workerScope: OnnxWorkerScopeLike = {
    name,
    onmessage: null,
    postMessage(message) {
      if (terminated) {
        return;
      }
      queueMicrotask(() => {
        hostSide.onmessage?.({ data: message } as MessageEvent<unknown>);
      });
    },
  };
  attachOnnxWorkerHandler(ort, workerScope);
  return {
    worker: hostSide,
    workerScope,
    isTerminated: () => terminated,
  };
}

describe("createWorkerOnnxRuntime and attachOnnxWorkerHandler", () => {
  it("runs create, run, and release across the worker boundary, forwards WebGPU options, and terminates when idle", async () => {
    const createOptsSeen: Array<OnnxSessionCreateOptionsLike | undefined> = [];
    const releaseSpy = vi.fn();

    const fakeOrt: OnnxRuntimeWebLike = {
      Tensor: FakeTensor,
      InferenceSession: {
        async create(_bytes, options) {
          createOptsSeen.push(options);
          return {
            inputNames: ["audio_signal", "length"],
            outputNames: ["outputs"],
            inputMetadata: [
              { name: "audio_signal", type: "float32" },
              { name: "length", type: "int64" },
            ],
            async run(feeds) {
              const signal = feeds.audio_signal!.data as Float32Array;
              const len = feeds.length!.data as BigInt64Array;
              return {
                outputs: new FakeTensor(
                  "float32",
                  new Float32Array([signal[0]! * 2, Number(len[0])]),
                  [1, 2],
                ),
              };
            },
            release: releaseSpy,
          };
        },
      },
    };

    let lastConnection: ReturnType<typeof createConnectedWorker> | null = null;
    const spawn = vi.fn(() => {
      lastConnection = createConnectedWorker(fakeOrt);
      return lastConnection.worker;
    });

    const runtime = createWorkerOnnxRuntime(spawn);
    expect(spawn).not.toHaveBeenCalled();

    const session = await runtime.InferenceSession.create(new Uint8Array([1, 2, 3]), {
      executionProviders: ["webgpu", "wasm"],
      graphOptimizationLevel: "all",
    });

    expect(spawn).toHaveBeenCalledTimes(1);
    expect(createOptsSeen).toEqual([
      { executionProviders: ["webgpu", "wasm"], graphOptimizationLevel: "all" },
    ]);
    expect(session.inputNames).toEqual(["audio_signal", "length"]);
    expect(session.inputMetadata).toEqual([
      { name: "audio_signal", type: "float32" },
      { name: "length", type: "int64" },
    ]);

    const outputs = await session.run({
      audio_signal: new runtime.Tensor("float32", new Float32Array([3.5]), [1]),
      length: new runtime.Tensor("int64", BigInt64Array.from([42n]), [1]),
    });
    expect(Array.from(outputs.outputs!.data as Float32Array)).toEqual([7, 42]);
    expect(lastConnection!.isTerminated()).toBe(false);

    await session.release?.();
    expect(releaseSpy).toHaveBeenCalledTimes(1);
    expect(lastConnection!.isTerminated()).toBe(true);

    // Further runs on a released session reject clearly.
    await expect(
      session.run({
        audio_signal: new runtime.Tensor("float32", new Float32Array([1]), [1]),
      }),
    ).rejects.toThrow("no longer loaded");
  });

  it("skips attaching message handler on ONNX Runtime em-pthread sub-workers", () => {
    const fakeOrt: OnnxRuntimeWebLike = {
      Tensor: FakeTensor,
      InferenceSession: {
        create: vi.fn(),
      },
    };
    const existingHandler = vi.fn();
    const pthreadScope: OnnxWorkerScopeLike = {
      name: "em-pthread-1",
      onmessage: existingHandler,
      postMessage: vi.fn(),
    };

    attachOnnxWorkerHandler(fakeOrt, pthreadScope);
    expect(pthreadScope.onmessage).toBe(existingHandler);
  });

  it("rejects pending requests when the worker crashes", async () => {
    const worker: OnnxWorkerLike = {
      onmessage: null,
      onerror: null,
      postMessage() {
        queueMicrotask(() => {
          worker.onerror?.({ message: "GPU device lost" } as ErrorEvent);
        });
      },
      terminate: vi.fn(),
    };
    const runtime = createWorkerOnnxRuntime(() => worker);

    await expect(runtime.InferenceSession.create(new Uint8Array([1]))).rejects.toThrow(
      "GPU device lost",
    );
    expect(worker.terminate).toHaveBeenCalled();
  });
});

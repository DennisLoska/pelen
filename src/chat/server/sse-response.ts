import { encodeSSE, SSE_HEARTBEAT } from "../sse.js";

export interface SSEStreamWriter {
  /** Aborted when the client disconnects, the request signal aborts, or the body is cancelled. */
  readonly signal: AbortSignal;
  /** `true` once the stream has been closed or cancelled; further writes are no-ops. */
  readonly closed: boolean;
  /** Encodes `event` as one SSE `data:` frame (with an optional `id:`). */
  send(event: unknown, id?: number | string): void;
  /**
   * Writes an SSE comment frame. Each line of `text` becomes its own `: ` comment line, so
   * embedded newlines can never inject SSE fields. No-op once closed.
   */
  comment(text: string): void;
  /** Closes the stream. Idempotent. */
  close(): void;
}

export interface CreateSSEResponseOptions {
  /**
   * Produces events. The stream closes automatically (and clears any heartbeat timer) when
   * `onStream` resolves or throws, when `writer.close()` is called, when `signal` aborts,
   * or when the client disconnects.
   */
  onStream(writer: SSEStreamWriter): void | Promise<void>;
  /** Usually `request.signal`; aborting it aborts `writer.signal` and closes the stream. */
  signal?: AbortSignal;
  headers?: HeadersInit;
  /** Heartbeat comment interval in milliseconds. `0` disables heartbeats. Default `15000`. */
  heartbeatMs?: number;
  status?: number;
}

const DEFAULT_HEARTBEAT_MS = 15_000;

/** Creates a Fetch-standard `text/event-stream` Response driven by `opts.onStream`. */
export function createSSEResponse(opts: CreateSSEResponseOptions): Response {
  const encoder = new TextEncoder();
  const abortController = new AbortController();
  const heartbeatMs = opts.heartbeatMs ?? DEFAULT_HEARTBEAT_MS;
  let controller: ReadableStreamDefaultController<Uint8Array> | undefined;
  let heartbeat: ReturnType<typeof setInterval> | undefined;
  let closed = false;

  const onExternalAbort = (): void => {
    terminate(opts.signal?.reason);
  };

  function release(): void {
    closed = true;
    if (heartbeat !== undefined) {
      clearInterval(heartbeat);
      heartbeat = undefined;
    }
    opts.signal?.removeEventListener("abort", onExternalAbort);
  }

  function close(): void {
    if (closed) {
      return;
    }
    release();
    try {
      controller?.close();
    } catch {
      // Already closed or errored.
    }
  }

  function terminate(reason: unknown): void {
    close();
    if (!abortController.signal.aborted) {
      abortController.abort(reason);
    }
  }

  function write(chunk: string): void {
    if (closed || controller === undefined) {
      return;
    }
    try {
      controller.enqueue(encoder.encode(chunk));
    } catch {
      close();
    }
  }

  const writer: SSEStreamWriter = {
    signal: abortController.signal,
    get closed() {
      return closed;
    },
    send(event, id) {
      if (closed) {
        return;
      }
      write(encodeSSE(event, id));
    },
    comment(text) {
      if (closed) {
        return;
      }
      write(`${text.split(/\r\n|\r|\n/).map((line) => `: ${line}\n`).join("")}\n`);
    },
    close,
  };

  async function run(): Promise<void> {
    try {
      await opts.onStream(writer);
    } catch {
      // Errors are absorbed: the producer is responsible for emitting a safe error event first.
    } finally {
      close();
    }
  }

  const body = new ReadableStream<Uint8Array>({
    start(c) {
      controller = c;
      if (opts.signal?.aborted) {
        terminate(opts.signal.reason);
      } else {
        opts.signal?.addEventListener("abort", onExternalAbort, { once: true });
        if (heartbeatMs > 0) {
          heartbeat = setInterval(() => write(SSE_HEARTBEAT), heartbeatMs);
        }
      }
      void run();
    },
    cancel(reason) {
      release();
      if (!abortController.signal.aborted) {
        abortController.abort(reason);
      }
    },
  });

  const headers = new Headers({
    "content-type": "text/event-stream; charset=utf-8",
    "cache-control": "no-cache, no-transform",
    "x-accel-buffering": "no",
  });
  if (opts.headers !== undefined) {
    new Headers(opts.headers).forEach((value, key) => headers.set(key, value));
  }

  return new Response(body, { status: opts.status ?? 200, headers });
}

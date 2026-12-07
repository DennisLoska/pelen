import { authorizeSystemRequest, methodNotAllowedResponse, type SystemHandler } from "./http.js";
import type { CreateSystemSSEHandlerOptions } from "./types.js";

const DEFAULT_INTERVAL_MS = 2000;
const MIN_INTERVAL_MS = 10;
const DEFAULT_HEARTBEAT_MS = 15_000;
const SSE_HEARTBEAT_FRAME = ": ping\n\n";

function reportSafe(onError: ((err: unknown) => void) | undefined, err: unknown): void {
  try {
    onError?.(err);
  } catch {
    // Logging errors must never interrupt SSE teardown.
  }
}

/**
 * Creates a Fetch-standard GET SSE handler streaming an initial `event: snapshot` frame
 * followed by periodic updates every `intervalMs` milliseconds, cleaning up timers on abort/cancel.
 */
export function createSystemSSEHandler(options: CreateSystemSSEHandlerOptions): SystemHandler {
  const intervalMs =
    options.intervalMs !== undefined && Number.isFinite(options.intervalMs)
      ? Math.max(MIN_INTERVAL_MS, Math.floor(options.intervalMs))
      : DEFAULT_INTERVAL_MS;
  const heartbeatMs =
    options.heartbeatMs !== undefined && Number.isFinite(options.heartbeatMs)
      ? Math.max(0, Math.floor(options.heartbeatMs))
      : DEFAULT_HEARTBEAT_MS;

  return async (req: Request): Promise<Response> => {
    if (req.method !== "GET") {
      return methodNotAllowedResponse();
    }

    const denied = await authorizeSystemRequest(req, options.authorize, options.onError);
    if (denied !== undefined) {
      return denied;
    }

    const encoder = new TextEncoder();
    let controller: ReadableStreamDefaultController<Uint8Array> | undefined;
    let pollTimer: ReturnType<typeof setTimeout> | undefined;
    let heartbeatTimer: ReturnType<typeof setInterval> | undefined;
    let closed = false;

    const cleanup = (): void => {
      if (closed) {
        return;
      }
      closed = true;
      if (pollTimer !== undefined) {
        clearTimeout(pollTimer);
        pollTimer = undefined;
      }
      if (heartbeatTimer !== undefined) {
        clearInterval(heartbeatTimer);
        heartbeatTimer = undefined;
      }
      req.signal.removeEventListener("abort", onAbort);
    };

    const closeStream = (): void => {
      cleanup();
      try {
        controller?.close();
      } catch {
        // Stream already closed or errored.
      }
    };

    const onAbort = (): void => {
      closeStream();
    };

    const enqueueText = (frame: string): boolean => {
      if (closed || controller === undefined) {
        return false;
      }
      try {
        controller.enqueue(encoder.encode(frame));
        return true;
      } catch {
        cleanup();
        return false;
      }
    };

    const scheduleNext = (): void => {
      if (closed || req.signal.aborted) {
        return;
      }
      pollTimer = setTimeout(() => {
        pollTimer = undefined;
        void emitSnapshot();
      }, intervalMs);
    };

    const emitSnapshot = async (): Promise<void> => {
      if (closed || req.signal.aborted) {
        return;
      }
      try {
        const snapshot = await options.sampler.sample(req.signal);
        if (closed || req.signal.aborted) {
          return;
        }
        const frame = `event: snapshot\ndata: ${JSON.stringify(snapshot)}\n\n`;
        if (!enqueueText(frame)) {
          return;
        }
      } catch (err) {
        if (closed || req.signal.aborted) {
          return;
        }
        reportSafe(options.onError, err);
      }
      scheduleNext();
    };

    const body = new ReadableStream<Uint8Array>({
      start(c) {
        controller = c;
        if (req.signal.aborted) {
          closeStream();
          return;
        }
        req.signal.addEventListener("abort", onAbort, { once: true });
        if (heartbeatMs > 0) {
          heartbeatTimer = setInterval(() => {
            enqueueText(SSE_HEARTBEAT_FRAME);
          }, heartbeatMs);
        }
        void emitSnapshot();
      },
      cancel() {
        cleanup();
      },
    });

    return new Response(body, {
      status: 200,
      headers: {
        "content-type": "text/event-stream; charset=utf-8",
        "cache-control": "no-store",
        "x-accel-buffering": "no",
      },
    });
  };
}

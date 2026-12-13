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
 *
 * Each frame is `event: snapshot` with System Snapshot JSON as `data`; `: ping` comments are
 * sent every `heartbeatMs`. Non-`GET` requests get `405`, and `authorize` runs before the stream opens.
 *
 * @param options - System Sampler, emission and heartbeat intervals, `authorize` and `onError`.
 * @returns A {@link SystemHandler} that answers with a `text/event-stream` response.
 * @remarks Server-only. The next sample is scheduled `intervalMs` after the previous one
 * finishes, so slow probes stretch the cadence. A failed sample is reported to `onError` and
 * the stream keeps going. Frames are dropped, not queued, while the client applies
 * backpressure. Timers stop when the request aborts or the client cancels the body. The
 * response sets `x-accel-buffering: no` for nginx-style proxies.
 * @example
 * ```ts
 * import { createSystemSSEHandler } from "@pelen/kit/system/server";
 * import { createNativeSystemSampler } from "@pelen/kit/system/native";
 *
 * const sampler = createNativeSystemSampler({ minIntervalMs: 1_000 });
 * const streamHandler = createSystemSSEHandler({
 *   sampler,
 *   intervalMs: 2_000,
 *   heartbeatMs: 15_000,
 *   onError: (err) => console.error("system telemetry failed", err),
 * });
 *
 * export default {
 *   fetch: (req: Request) => streamHandler(req),
 * };
 * ```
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
    const streamAc = new AbortController();
    let controller: ReadableStreamDefaultController<Uint8Array> | undefined;
    let pollTimer: ReturnType<typeof setTimeout> | undefined;
    let heartbeatTimer: ReturnType<typeof setInterval> | undefined;
    let closed = false;

    const cleanup = (reason?: unknown): void => {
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
      if (!streamAc.signal.aborted) {
        streamAc.abort(reason);
      }
    };

    const closeStream = (reason?: unknown): void => {
      cleanup(reason);
      try {
        controller?.close();
      } catch {
        // Stream already closed or errored.
      }
    };

    const onAbort = (): void => {
      closeStream(req.signal.reason);
    };

    const enqueueText = (frame: string): boolean => {
      if (closed || controller === undefined) {
        return false;
      }
      if (controller.desiredSize !== null && controller.desiredSize <= 0) {
        return true;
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
      if (closed || streamAc.signal.aborted) {
        return;
      }
      pollTimer = setTimeout(() => {
        pollTimer = undefined;
        void emitSnapshot();
      }, intervalMs);
    };

    const emitSnapshot = async (): Promise<void> => {
      if (closed || streamAc.signal.aborted) {
        return;
      }
      try {
        const snapshot = await options.sampler.sample(streamAc.signal);
        if (closed || streamAc.signal.aborted) {
          return;
        }
        const frame = `event: snapshot\ndata: ${JSON.stringify(snapshot)}\n\n`;
        if (!enqueueText(frame)) {
          return;
        }
      } catch (err) {
        if (closed || streamAc.signal.aborted) {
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
          closeStream(req.signal.reason);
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
      cancel(reason) {
        cleanup(reason);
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

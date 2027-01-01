import {
  encodeEvalSSE,
  EVAL_PROTOCOL_HEADER,
  EVAL_PROTOCOL_VERSION,
  type EvalEvent,
  type EvalRunDetail,
} from "../index.js";
import type { EvalEngine } from "./engine.js";
import { EvalEngineError, sanitizeEvalError } from "./errors.js";

const DEFAULT_HEARTBEAT_MS = 15_000;
const SSE_HEARTBEAT_FRAME = ": keepalive\n\n";

/**
 * Authorization hook run before every Eval Handler request.
 *
 * @remarks Return `true` or `undefined` to allow, `false` or `null` for a JSON 401, or a `Response` (returned or thrown) to send it as is with `cache-control: no-store`. Thrown errors become sanitized error responses.
 */
export type EvalAuthorizeFn = (
  req: Request,
) => boolean | Response | null | undefined | Promise<boolean | Response | null | undefined>;

/**
 * Returns the Eval Engine that serves a request, for example the Eval Workspace of its principal.
 *
 * @remarks It runs after `authorize`. A thrown error becomes a sanitized error response.
 */
export type EvalEngineForRequest = (req: Request) => EvalEngine | Promise<EvalEngine>;

/**
 * Fetch-standard handler that streams one Eval Run as Eval Protocol SSE, created by {@link createEvalSSEHandler}.
 */
export type EvalSSEHandler = (req: Request) => Promise<Response>;

/**
 * Options for {@link createEvalSSEHandler}.
 */
export interface CreateEvalSSEHandlerOptions {
  /** Eval Engine whose runs are streamed, or a function that returns the one for a request. */
  engine: EvalEngine | EvalEngineForRequest;
  /** Called before each request to allow or reject it; every request is allowed when omitted. */
  authorize?: EvalAuthorizeFn;
  /**
   * Interval in milliseconds between `: keepalive` comment frames; `0` disables them.
   *
   * @default 15_000
   */
  heartbeatMs?: number;
  /** Called with unexpected (non-{@link EvalEngineError}) errors before they are masked. */
  onError?: (err: unknown) => void;
}

function reportSafe(onError: ((err: unknown) => void) | undefined, err: unknown): void {
  try {
    onError?.(err);
  } catch {
    // Logging errors must never interrupt SSE teardown.
  }
}

export function withEvalNoStore(response: Response): Response {
  const current = response.headers.get("cache-control");
  if (current !== null && current.toLowerCase().includes("no-store")) {
    return response;
  }
  const headers = new Headers(response.headers);
  headers.set("cache-control", "no-store");
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

export function evalJsonErrorResponse(
  status: number,
  code: string,
  message: string,
  retryable = false,
  extraHeaders?: HeadersInit,
): Response {
  const headers = new Headers(extraHeaders);
  headers.set("content-type", "application/json; charset=utf-8");
  headers.set("cache-control", "no-store");
  return new Response(JSON.stringify({ error: { code, message, retryable } }), {
    status,
    headers,
  });
}

export function evalErrorResponse(
  err: unknown,
  onError?: (err: unknown) => void,
): Response {
  if (!(err instanceof EvalEngineError)) {
    reportSafe(onError, err);
  }
  const safe = sanitizeEvalError(err);
  return evalJsonErrorResponse(safe.status, safe.code, safe.message, safe.retryable);
}

export async function authorizeEvalRequest(
  req: Request,
  authorize: EvalAuthorizeFn | undefined,
  onError?: (err: unknown) => void,
): Promise<Response | undefined> {
  if (authorize === undefined) {
    return undefined;
  }
  try {
    const verdict = await authorize(req);
    if (verdict instanceof Response) {
      return withEvalNoStore(verdict);
    }
    if (verdict === false || verdict === null) {
      return evalJsonErrorResponse(401, "unauthorized", "Unauthorized.");
    }
    return undefined;
  } catch (err) {
    if (err instanceof Response) {
      return withEvalNoStore(err);
    }
    return evalErrorResponse(err, onError);
  }
}

export async function resolveEvalEngine(
  engine: EvalEngine | EvalEngineForRequest,
  req: Request,
): Promise<EvalEngine> {
  return typeof engine === "function" ? engine(req) : engine;
}

function isTerminalEvent(event: EvalEvent): boolean {
  return (
    event.type === "run_done" || event.type === "run_aborted" || event.type === "run_error"
  );
}

function synthesizeCompletedEvents(detail: EvalRunDetail): EvalEvent[] {
  const { run, results } = detail;
  const events: EvalEvent[] = [
    {
      type: "eval_run_start",
      runId: run.id,
      datasetId: run.datasetId,
      datasetRevision: run.datasetRevision,
      totalCases: run.metrics?.totalCases ?? results.length,
      startedAt: run.startedAt ?? run.createdAt,
    },
  ];
  for (const res of results) {
    events.push({ type: "case_result", runId: run.id, result: res });
  }
  if (run.metrics !== undefined) {
    events.push({ type: "run_summary", runId: run.id, metrics: run.metrics });
  }
  const completedAt = run.completedAt ?? new Date().toISOString();
  if (run.status === "cancelled") {
    events.push({
      type: "run_aborted",
      runId: run.id,
      reason: run.error ?? "Cancelled.",
      completedAt,
    });
  } else if (run.status === "failed") {
    events.push({
      type: "run_error",
      runId: run.id,
      code: "internal",
      message: run.error ?? "Evaluation run failed.",
      retryable: false,
    });
  } else {
    events.push({
      type: "run_done",
      runId: run.id,
      status: "completed",
      completedAt,
      ...(run.metrics !== undefined ? { metrics: run.metrics } : {}),
    });
  }
  return events;
}

function extractRunIdFromRequest(req: Request): string | null {
  const url = new URL(req.url);
  const match = /\/runs\/([^/]+)\/stream\/?$/.exec(url.pathname);
  if (match?.[1] !== undefined) {
    try {
      const decoded = decodeURIComponent(match[1]).trim();
      return decoded.length > 0 ? decoded : null;
    } catch {
      return null;
    }
  }

  const queryRunId = url.searchParams.get("runId")?.trim();
  return queryRunId && queryRunId.length > 0 ? queryRunId : null;
}

/**
 * Builds an Eval Protocol v1 SSE `Response` for an already-authorized and located run.
 */
export function createEvalRunSSEResponse(
  engine: EvalEngine,
  detail: EvalRunDetail,
  req: Request,
  heartbeatMs: number,
): Response {
  const runId = detail.run.id;
  const encoder = new TextEncoder();
  let controller: ReadableStreamDefaultController<Uint8Array> | undefined;
  let heartbeatTimer: ReturnType<typeof setInterval> | undefined;
  let unsubscribe: (() => void) | undefined;
  let closed = false;
  let seq = 0;

  const cleanup = (): void => {
    if (closed) {
      return;
    }
    closed = true;
    if (heartbeatTimer !== undefined) {
      clearInterval(heartbeatTimer);
      heartbeatTimer = undefined;
    }
    req.signal.removeEventListener("abort", onAbort);
    const unsub = unsubscribe;
    unsubscribe = undefined;
    unsub?.();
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

  const enqueueFrame = (frame: string): boolean => {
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

  const body = new ReadableStream<Uint8Array>({
    start(c) {
      controller = c;
      if (req.signal.aborted) {
        closeStream();
        return;
      }

      req.signal.addEventListener("abort", onAbort, { once: true });

      let emittedCount = 0;
      let sawTerminal = false;

      const handleEvent = (event: EvalEvent): void => {
        if (closed) {
          return;
        }
        emittedCount += 1;
        seq += 1;
        if (!enqueueFrame(encodeEvalSSE(event, seq))) {
          return;
        }
        if (isTerminalEvent(event)) {
          sawTerminal = true;
          closeStream();
        }
      };

      const unsub = engine.subscribeRun(runId, handleEvent, req.signal);

      if (closed || sawTerminal) {
        unsub();
        closeStream();
        return;
      }
      unsubscribe = unsub;

      // Cold-store fallback when the run has no in-memory stream state.
      if (emittedCount === 0) {
        if (
          detail.run.status === "completed" ||
          detail.run.status === "failed" ||
          detail.run.status === "cancelled"
        ) {
          for (const ev of synthesizeCompletedEvents(detail)) {
            handleEvent(ev);
            if (closed) {
              return;
            }
          }
          closeStream();
          return;
        }

        // Persisted non-terminal run ("running" or "queued") with no active in-memory stream:
        // fail fast with a terminal run_error instead of hanging indefinitely on heartbeats.
        handleEvent({
          type: "run_error",
          runId,
          code: "stream_unavailable",
          message: "Live stream is unavailable for this evaluation run.",
          retryable: false,
        });
        closeStream();
        return;
      }

      if (heartbeatMs > 0) {
        heartbeatTimer = setInterval(() => {
          enqueueFrame(SSE_HEARTBEAT_FRAME);
        }, heartbeatMs);
      }
    },
    cancel() {
      cleanup();
    },
  });

  return new Response(body, {
    status: 200,
    headers: {
      "content-type": "text/event-stream; charset=utf-8",
      "cache-control": "no-cache, no-transform",
      "x-accel-buffering": "no",
      [EVAL_PROTOCOL_HEADER]: String(EVAL_PROTOCOL_VERSION),
    },
  });
}

/**
 * Creates a standalone Fetch-standard `GET` handler that streams one Eval Run as Eval Protocol v1 SSE.
 *
 * @param options - Eval Engine, authorization hook, heartbeat interval and error callback.
 * @returns An {@link EvalSSEHandler} that reads the run id from a `/runs/:runId/stream` path or a `runId` query parameter.
 * @remarks Responses carry `x-pelen-eval: 1`. Buffered events are replayed first, then live events follow until a terminal event closes the stream; finished runs without buffered events are synthesized from the stored run. Client disconnects unsubscribe cleanly. Non-`GET` requests get a 405 and unknown runs a JSON 404. {@link createEvalHandler} already serves this route.
 * @example
 * ```ts
 * import { createEvalEngine, createEvalSSEHandler } from "@pelen/kit/eval/server";
 *
 * const engine = createEvalEngine();
 * const streamRun = createEvalSSEHandler({
 *   engine,
 *   heartbeatMs: 10_000,
 *   authorize: (req) => req.headers.get("authorization") === `Bearer ${process.env.EVAL_TOKEN}`,
 * });
 *
 * // GET https://example.com/api/eval/runs/<runId>/stream
 * export default { fetch: streamRun };
 * ```
 */
export function createEvalSSEHandler(options: CreateEvalSSEHandlerOptions): EvalSSEHandler {
  const heartbeatMs =
    options.heartbeatMs !== undefined && Number.isFinite(options.heartbeatMs)
      ? Math.max(0, Math.floor(options.heartbeatMs))
      : DEFAULT_HEARTBEAT_MS;

  return async (req: Request): Promise<Response> => {
    if (req.method !== "GET") {
      return evalJsonErrorResponse(405, "bad_request", "Method not allowed.", false, {
        allow: "GET",
      });
    }

    const denied = await authorizeEvalRequest(req, options.authorize, options.onError);
    if (denied !== undefined) {
      return denied;
    }

    const runId = extractRunIdFromRequest(req);
    if (runId === null) {
      return evalJsonErrorResponse(400, "bad_request", "Missing or invalid runId in stream URL.");
    }

    let engine: EvalEngine;
    let detail: EvalRunDetail;
    try {
      engine = await resolveEvalEngine(options.engine, req);
      detail = await engine.getRun(runId);
    } catch (err) {
      return evalErrorResponse(err, options.onError);
    }

    return createEvalRunSSEResponse(engine, detail, req, heartbeatMs);
  };
}

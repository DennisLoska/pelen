import type { Router } from "../../ai/types.js";
import type { AiModelOverride, AiQuickPick, ChatErrorCode } from "../protocol.js";
import {
  AiSettingsError,
  buildAiSettingsSnapshot,
  createAiSettingsService,
  type BuildAiSettingsSnapshotOptions,
} from "./ai-settings-service.js";

export { buildAiSettingsSnapshot, type BuildAiSettingsSnapshotOptions };

type MaybePromise<T> = T | Promise<T>;

export interface CreateAiSettingsHandlerOptions<Ctx = undefined> {
  router: Router;
  /**
   * Resolves the request context; return `null` to reject with 401.
   *
   * @default undefined (every request is authorized with an `undefined` ctx)
   */
  authorize?: (req: Request) => MaybePromise<Ctx | null>;
  getOverride: (ctx: Ctx) => MaybePromise<AiModelOverride | null>;
  setOverride: (ctx: Ctx, override: AiModelOverride | null) => MaybePromise<void>;
  /**
   * Quick Picks included verbatim in every snapshot.
   *
   * @default [] (no Quick Picks)
   */
  quickPicks?: readonly AiQuickPick[];
  /**
   * Model route used when no Model Override is stored.
   *
   * @default undefined (the effective route falls back to the defaultModel of the first Ladder provider that is configured, not cooling down, and has that model allowed in the catalog)
   */
  defaults?: AiModelOverride;
  /**
   * Clock used for the snapshot `updatedAt` timestamp.
   *
   * @default () => new Date()
   */
  now?: () => Date;
  /**
   * Receives the original (unsanitized) error for server-side logging. `AiSettingsError`
   * validation rejections (unknown or disallowed models), malformed JSON bodies (answered with
   * 400) and oversized bodies (answered with 413) are not reported. Errors thrown by
   * `authorize` (reported with an `undefined` ctx), `GET` and `DELETE` failures, request body
   * stream read failures (answered with 400) and other unexpected `PUT` failures are reported.
   * Throws from `onError` itself are swallowed.
   *
   * @default undefined
   */
  onError?: (err: unknown, ctx: Ctx) => void;
}

export type AiSettingsHandler = (req: Request) => Promise<Response>;

const MAX_BODY_BYTES = 16_384;
const ALLOWED_METHODS = "GET, PUT, DELETE";
const TOO_LARGE = Symbol("too-large");

const ERROR_MESSAGES = {
  methodNotAllowed: "Method not allowed.",
  unauthorized: "Unauthorized.",
  tooLarge: "Request body is too large.",
  invalidRequest: "Invalid AI settings request.",
  internal: "Something went wrong. Please try again.",
} as const;

function jsonResponse(status: number, body: unknown, headers: HeadersInit = {}): Response {
  const h = new Headers(headers);
  h.set("content-type", "application/json; charset=utf-8");
  h.set("cache-control", "no-store");
  return new Response(JSON.stringify(body), { status, headers: h });
}

function jsonError(
  status: number,
  code: ChatErrorCode,
  message: string,
  headers?: HeadersInit,
): Response {
  return jsonResponse(status, { error: { code, message, retryable: false } }, headers);
}

async function readBody(req: Request, maxBytes: number): Promise<string | typeof TOO_LARGE> {
  const declared = req.headers.get("content-length");
  if (declared !== null && /^\d+$/.test(declared.trim()) && Number(declared) > maxBytes) {
    if (req.body !== null) {
      try {
        void req.body.cancel().catch(() => {});
      } catch {
        // Stream may already be locked or disturbed.
      }
    }
    return TOO_LARGE;
  }
  if (req.body === null) {
    return "";
  }
  const reader = req.body.getReader();
  const decoder = new TextDecoder();
  let total = 0;
  let text = "";
  let complete = false;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) {
        complete = true;
        break;
      }
      total += value.byteLength;
      if (total > maxBytes) {
        return TOO_LARGE;
      }
      text += decoder.decode(value, { stream: true });
    }
  } finally {
    if (!complete) {
      try {
        void reader.cancel().catch(() => {});
      } catch {
        // Ignore cancel errors during cleanup.
      }
    }
    try {
      reader.releaseLock();
    } catch {
      // Lock already released.
    }
  }
  return text + decoder.decode();
}

/**
 * Creates a Fetch-standard AI Settings handler supporting `GET`, `PUT`, and `DELETE` over
 * caller-provided `getOverride` / `setOverride` callbacks.
 *
 * Error bodies are always sanitized `{ error: { code, message, retryable: false } }`; internal
 * failures are reported to `onError` with the original error.
 *
 * @param opts - Router, override persistence callbacks, and optional `authorize`, `quickPicks`,
 *   `defaults`, `now` and `onError` settings.
 * @returns A Fetch-standard `(req: Request) => Promise<Response>` handler. It never throws:
 *   every failure is answered with a sanitized JSON error response.
 *
 * @example
 * ```ts
 * import type { Router } from "@pelen/kit/ai";
 * import type { AiModelOverride } from "@pelen/kit/chat";
 * import { createAiSettingsHandler } from "@pelen/kit/chat/server";
 *
 * declare const router: Router;
 * let stored: AiModelOverride | null = null;
 * const handleAiSettings = createAiSettingsHandler({
 *   router,
 *   getOverride: () => stored,
 *   setOverride: (_ctx, override) => {
 *     stored = override;
 *   },
 *   onError: (err) => console.error("ai settings failed", err),
 * });
 * ```
 */
export function createAiSettingsHandler<Ctx = undefined>(
  opts: CreateAiSettingsHandlerOptions<Ctx>,
): AiSettingsHandler {
  const service = createAiSettingsService<Ctx>({
    router: opts.router,
    getOverride: opts.getOverride,
    setOverride: opts.setOverride,
    ...(opts.quickPicks !== undefined ? { quickPicks: opts.quickPicks } : {}),
    ...(opts.defaults !== undefined ? { defaults: opts.defaults } : {}),
    ...(opts.now !== undefined ? { now: opts.now } : {}),
  });

  const report = (err: unknown, ctx: Ctx): void => {
    try {
      const pending: unknown = opts.onError?.(err, ctx);
      if (
        pending !== null &&
        (typeof pending === "object" || typeof pending === "function") &&
        typeof (pending as PromiseLike<unknown>).then === "function"
      ) {
        void Promise.resolve(pending).catch(() => {});
      }
    } catch {
      // Logging errors must never break the response.
    }
  };

  return async (req) => {
    const method = req.method;
    if (method !== "GET" && method !== "PUT" && method !== "DELETE") {
      return jsonError(405, "bad_request", ERROR_MESSAGES.methodNotAllowed, {
        allow: ALLOWED_METHODS,
      });
    }

    let ctx: Ctx;
    if (opts.authorize !== undefined) {
      let authorized: Ctx | null;
      try {
        authorized = await opts.authorize(req);
      } catch (err) {
        report(err, undefined as Ctx);
        return jsonError(500, "internal", ERROR_MESSAGES.internal);
      }
      if (authorized === null) {
        return jsonError(401, "unauthorized", ERROR_MESSAGES.unauthorized);
      }
      ctx = authorized;
    } else {
      ctx = undefined as Ctx;
    }

    if (method === "GET") {
      try {
        const snapshot = await service.get(ctx);
        return jsonResponse(200, snapshot);
      } catch (err) {
        report(err, ctx);
        return jsonError(500, "internal", ERROR_MESSAGES.internal);
      }
    }

    if (method === "DELETE") {
      try {
        const snapshot = await service.resetOverride(ctx);
        return jsonResponse(200, snapshot);
      } catch (err) {
        report(err, ctx);
        return jsonError(500, "internal", ERROR_MESSAGES.internal);
      }
    }

    let raw: string | typeof TOO_LARGE;
    try {
      raw = await readBody(req, MAX_BODY_BYTES);
    } catch (err) {
      report(err, ctx);
      return jsonError(400, "bad_request", ERROR_MESSAGES.invalidRequest);
    }
    if (raw === TOO_LARGE) {
      return jsonError(413, "bad_request", ERROR_MESSAGES.tooLarge);
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      return jsonError(400, "bad_request", ERROR_MESSAGES.invalidRequest);
    }

    try {
      const snapshot = await service.setOverride(ctx, parsed as AiModelOverride);
      return jsonResponse(200, snapshot);
    } catch (err) {
      if (err instanceof AiSettingsError) {
        return jsonError(err.status, "bad_request", err.message);
      }
      report(err, ctx);
      return jsonError(500, "internal", ERROR_MESSAGES.internal);
    }
  };
}

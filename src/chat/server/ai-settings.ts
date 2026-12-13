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

/**
 * Options for {@link createAiSettingsHandler}.
 *
 * @typeParam Ctx - Request context returned by `authorize`.
 */
export interface CreateAiSettingsHandlerOptions<Ctx = undefined> {
  /** Router whose status and model catalog the snapshots describe. */
  router: Router;
  /**
   * Resolves the request context; return `null` to reject with 401.
   *
   * @default undefined — every request is authorized with an `undefined` context.
   */
  authorize?: (req: Request) => MaybePromise<Ctx | null>;
  /** Called to load the persisted Model Override for a context. */
  getOverride: (ctx: Ctx) => MaybePromise<AiModelOverride | null>;
  /** Called to persist a validated Model Override, or `null` to clear it. */
  setOverride: (ctx: Ctx, override: AiModelOverride | null) => MaybePromise<void>;
  /**
   * Quick Picks offered in the AI Settings Snapshot.
   * @default [] — the snapshot lists no Quick Picks.
   */
  quickPicks?: readonly AiQuickPick[];
  /**
   * Default route pinned when no Model Override is active.
   * @default undefined — the effective route is the first available provider default on the Ladder.
   */
  defaults?: AiModelOverride;
  /** Clock used for the snapshot's `updatedAt`; defaults to `() => new Date()`. */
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

/** Fetch-standard AI Settings handler: answers `GET`, `PUT` and `DELETE` with JSON AI Settings Snapshots. */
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
 * Creates a Fetch-standard AI Settings handler over caller-provided Model Override callbacks.
 *
 * `GET` returns the current AI Settings Snapshot, `PUT` with an `{ provider, model }` JSON body
 * validates and saves a Model Override, and `DELETE` resets to the defaults; each responds with
 * the resulting snapshot.
 *
 * @typeParam Ctx - Request context returned by `authorize`.
 * @param opts - Router, authorization, override callbacks, Quick Picks, defaults and an optional `onError` callback.
 * @returns An {@link AiSettingsHandler}.
 * @remarks Server-only. Never throws: failures become JSON `{ error }` responses (`405` with an
 * `allow` header, `401` when `authorize` returns `null`, `413` for bodies over 16 KiB, `400` for
 * invalid JSON or an {@link AiSettingsError}, `500` otherwise), all with `cache-control: no-store`.
 * Internal failures are passed to `onError` before the sanitized response is returned.
 * @example
 * ```ts
 * import { createAiSettingsHandler } from "@pelen/kit/chat/server";
 * import type { Router } from "@pelen/kit/ai";
 * import type { AiModelOverride } from "@pelen/kit/chat";
 *
 * declare const router: Router;
 * let saved: AiModelOverride | null = null;
 *
 * export const aiSettings = createAiSettingsHandler({
 *   router,
 *   getOverride: () => saved,
 *   setOverride: (_ctx, override) => {
 *     saved = override;
 *   },
 *   onError: (err) => console.error("ai settings failed", err),
 *   quickPicks: [{ id: "fast", label: "Fast", provider: "openai", model: "gpt-6-luna" }],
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

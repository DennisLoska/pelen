import type { AgentDefinition } from "../../ai/agents/define-agent.js";
import type { Route, Router } from "../../ai/types.js";
import { safeAttachmentUrl } from "../attachment-url.js";
import {
  CHAT_PROTOCOL_HEADER,
  CHAT_PROTOCOL_VERSION,
  type ChatAttachmentRef,
  type ChatRequest,
} from "../protocol.js";
import type { ChatToolLike } from "./agent-adapter.js";
import {
  chatEngineControls,
  ChatEngineError,
  createChatEngine,
  type ChatEngine,
  type PreparedChatTurn,
} from "./chat-engine.js";
import { SAFE_CHAT_ERROR_MESSAGES, type SafeChatError } from "./error-map.js";
import type { RouterStreamAdapter } from "./router-adapter.js";
import { createSSEResponse } from "./sse-response.js";
import type { ChatSessionStore, OnChatTurnStart } from "./types.js";

export interface ChatHandlerLimits {
  /** Maximum request body size in bytes. Default 1_000_000. */
  maxBodyBytes?: number;
  /** Maximum user message length in characters. Default 32_000. */
  maxMessageChars?: number;
}

type MaybePromise<T> = T | Promise<T>;

interface CreateChatHandlerEngineOptions<Ctx = undefined> {
  /** Pre-built Chat Engine created via `createChatEngine()` to share session locks across REST and tRPC. */
  engine: ChatEngine<Ctx>;
  router?: undefined;
  /** Resolves the request context; return `null` to reject with 401. Defaults to `undefined` ctx. */
  authorize?: (req: Request) => MaybePromise<Ctx | null>;
  /** HTTP body size limit; configure `maxMessageChars` on `createChatEngine()` instead. */
  limits?: Pick<ChatHandlerLimits, "maxBodyBytes"> & { maxMessageChars?: never };
  heartbeatMs?: number;
  /** Receives the original (unsanitized) error for server-side logging. */
  onError?: (err: unknown, ctx: Ctx) => void;
}

interface CreateChatHandlerRouterOptions<Ctx = undefined> {
  engine?: undefined;
  router: Router;
  /** Optional declarative Agent Definition supplying default system prompt, tools, guardrails, route, and maxToolSteps. */
  agent?: AgentDefinition<Ctx>;
  /** Resolves the request context; return `null` to reject with 401. Defaults to `undefined` ctx. */
  authorize?: (req: Request) => MaybePromise<Ctx | null>;
  /**
   * Defaults to a per-handler `memorySessionStore()`. When `authorize` returns a non-string
   * context (e.g. an object), pass an explicit `store` (such as
   * `memorySessionStore({ principal: (ctx) => ctx.userId })`) so sessions stay isolated per user.
   */
  store?: ChatSessionStore<Ctx>;
  system?: string | ((ctx: Ctx) => MaybePromise<string | undefined>);
  tools?: readonly ChatToolLike<Ctx>[] | ((ctx: Ctx) => MaybePromise<readonly ChatToolLike<Ctx>[]>);
  /**
   * Synchronous hook for publishing host Custom Parts after the session event.
   *
   * @default undefined
   */
  onTurnStart?: OnChatTurnStart<Ctx>;
  /** Maximum Tool Loop rounds per request. Must be a non-negative integer. Default 8. */
  maxToolSteps?: number;
  /** Returns a Pinned Route for this request, or nothing to use the Router's ladder. */
  route?: (ctx: Ctx) => MaybePromise<Route | null | undefined>;
  limits?: ChatHandlerLimits;
  /** Seam for tests and custom routing. Defaults to `defaultRouterStreamAdapter`. */
  streamAdapter?: RouterStreamAdapter;
  idFactory?: () => string;
  heartbeatMs?: number;
  /** Custom mapping to client-safe errors; the result is still sanitized. */
  mapError?: (err: unknown) => SafeChatError;
  /** Receives the original (unsanitized) error for server-side logging. */
  onError?: (err: unknown, ctx: Ctx) => void;
  now?: () => number;
}

export type CreateChatHandlerOptions<Ctx = undefined> =
  | CreateChatHandlerEngineOptions<Ctx>
  | CreateChatHandlerRouterOptions<Ctx>;

export type ChatHandler = (req: Request) => Promise<Response>;

const DEFAULT_MAX_BODY_BYTES = 1_000_000;
const MAX_ID_CHARS = 200;
const MAX_ATTACHMENTS = 32;

const HTTP_MESSAGES = {
  method: "Method not allowed.",
  tooLarge: "Request body is too large.",
  invalidJson: "Request body must be valid JSON.",
  invalidRequest: "Invalid chat request.",
} as const;

function jsonError(status: number, error: SafeChatError, headers: HeadersInit = {}): Response {
  const h = new Headers(headers);
  h.set("content-type", "application/json; charset=utf-8");
  h.set("cache-control", "no-store");
  return new Response(JSON.stringify({ error }), { status, headers: h });
}

function badRequest(status: number, message: string, headers?: HeadersInit): Response {
  return jsonError(status, { code: "bad_request", message, retryable: false }, headers);
}

const TOO_LARGE = Symbol("too-large");

async function readBody(req: Request, maxBytes: number): Promise<string | typeof TOO_LARGE> {
  const declared = req.headers.get("content-length");
  if (declared !== null && /^\d+$/.test(declared.trim()) && Number(declared) > maxBytes) {
    await req.body?.cancel().catch(() => {});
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
    // Always release the body: cancel unfinished reads (oversize or read error), then drop the lock.
    if (!complete) {
      await reader.cancel().catch(() => {});
    }
    try {
      reader.releaseLock();
    } catch {
      // Lock already released.
    }
  }
  return text + decoder.decode();
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function isOptionalId(v: unknown): boolean {
  return v === undefined || (typeof v === "string" && v.length > 0 && v.length <= MAX_ID_CHARS);
}

function isAttachment(v: unknown): v is ChatAttachmentRef {
  return (
    isRecord(v) &&
    typeof v.id === "string" &&
    typeof v.name === "string" &&
    typeof v.mimeType === "string" &&
    typeof v.size === "number" &&
    Number.isFinite(v.size) &&
    v.size >= 0 &&
    (v.url === undefined ||
      (typeof v.url === "string" && safeAttachmentUrl(v.url, v.mimeType) !== null))
  );
}

function parseChatRequest(v: unknown): ChatRequest | null {
  if (!isRecord(v) || !isRecord(v.message) || typeof v.message.content !== "string") {
    return null;
  }
  if (!isOptionalId(v.sessionId) || !isOptionalId(v.clientMessageId)) {
    return null;
  }
  if (v.regenerate !== undefined && typeof v.regenerate !== "boolean") {
    return null;
  }
  const attachments = v.message.attachments;
  if (
    attachments !== undefined &&
    (!Array.isArray(attachments) || attachments.length > MAX_ATTACHMENTS || !attachments.every(isAttachment))
  ) {
    return null;
  }
  const request: ChatRequest = {
    message: {
      content: v.message.content,
      ...(attachments !== undefined
        ? {
            attachments: (attachments as ChatAttachmentRef[]).map((a) => {
              const safeUrl =
                a.url !== undefined ? safeAttachmentUrl(a.url, a.mimeType) : null;
              return {
                id: a.id,
                name: a.name,
                mimeType: a.mimeType,
                size: a.size,
                ...(safeUrl !== null ? { url: safeUrl } : {}),
              };
            }),
          }
        : {}),
    },
  };
  if (typeof v.sessionId === "string") request.sessionId = v.sessionId;
  if (typeof v.clientMessageId === "string") request.clientMessageId = v.clientMessageId;
  if (v.regenerate === true) request.regenerate = true;
  return request;
}

function internalError(): SafeChatError {
  return { code: "internal", message: SAFE_CHAT_ERROR_MESSAGES.internal, retryable: false };
}

/**
 * Creates a Fetch-standard Chat Handler that streams Chat Events over SSE.
 *
 * @typeParam Ctx Request context passed to the Chat Engine.
 * @param opts Options for the handler and its Chat Engine or Router.
 * @returns A Fetch request handler for chat turns.
 * @example
 * ```ts
 * import type { Router } from "@pelen/kit/ai";
 * import { createChatHandler } from "@pelen/kit/chat/server";
 *
 * export function chatEndpoint(router: Router) {
 *   return createChatHandler({
 *     router,
 *     onTurnStart({ emitCustomPart }) {
 *       emitCustomPart({ type: "custom", id: "job", kind: "demo.job", data: { pct: 0 } });
 *     },
 *   });
 * }
 * ```
 */
export function createChatHandler<Ctx = undefined>(opts: CreateChatHandlerOptions<Ctx>): ChatHandler {
  const maxBodyBytes = opts.limits?.maxBodyBytes ?? DEFAULT_MAX_BODY_BYTES;
  if (
    opts.engine !== undefined &&
    opts.limits !== undefined &&
    (opts.limits as ChatHandlerLimits).maxMessageChars !== undefined
  ) {
    throw new TypeError(
      "createChatHandler({ engine }) does not accept limits.maxMessageChars; configure maxMessageChars on createChatEngine() instead.",
    );
  }
  const engine =
    opts.engine !== undefined
      ? opts.engine
      : createChatEngine<Ctx>({
          router: opts.router,
          ...(opts.agent !== undefined ? { agent: opts.agent } : {}),
          ...(opts.store !== undefined ? { store: opts.store } : {}),
          ...(opts.system !== undefined ? { system: opts.system } : {}),
          ...(opts.tools !== undefined ? { tools: opts.tools } : {}),
          ...(opts.onTurnStart !== undefined ? { onTurnStart: opts.onTurnStart } : {}),
          ...(opts.maxToolSteps !== undefined ? { maxToolSteps: opts.maxToolSteps } : {}),
          ...(opts.route !== undefined ? { route: opts.route } : {}),
          ...(opts.limits?.maxMessageChars !== undefined
            ? { maxMessageChars: opts.limits.maxMessageChars }
            : {}),
          ...(opts.streamAdapter !== undefined ? { streamAdapter: opts.streamAdapter } : {}),
          ...(opts.idFactory !== undefined ? { idFactory: opts.idFactory } : {}),
          ...(opts.mapError !== undefined ? { mapError: opts.mapError } : {}),
          ...(opts.onError !== undefined ? { onError: opts.onError } : {}),
          ...(opts.now !== undefined ? { now: opts.now } : {}),
        });
  const controls = chatEngineControls(engine);
  if (controls === undefined) {
    throw new TypeError(
      "createChatHandler({ engine }) requires an engine created by createChatEngine().",
    );
  }

  const reportError = (err: unknown, ctx: Ctx): void => {
    try {
      opts.onError?.(err, ctx);
    } catch {
      // A failing logger must never break the response.
    }
  };

  return async (req) => {
    if (req.method !== "POST") {
      return badRequest(405, HTTP_MESSAGES.method, { allow: "POST" });
    }

    let ctx: Ctx;
    if (opts.authorize !== undefined) {
      let authorized: Ctx | null;
      try {
        authorized = await opts.authorize(req);
      } catch (err) {
        reportError(err, undefined as Ctx);
        return jsonError(500, internalError());
      }
      if (authorized === null) {
        return jsonError(401, {
          code: "unauthorized",
          message: SAFE_CHAT_ERROR_MESSAGES.unauthorized,
          retryable: false,
        });
      }
      ctx = authorized;
    } else {
      ctx = undefined as Ctx;
    }

    let raw: string | typeof TOO_LARGE;
    try {
      raw = await readBody(req, maxBodyBytes);
    } catch {
      return badRequest(400, HTTP_MESSAGES.invalidRequest);
    }
    if (raw === TOO_LARGE) {
      return badRequest(413, HTTP_MESSAGES.tooLarge);
    }

    let json: unknown;
    try {
      json = JSON.parse(raw);
    } catch {
      return badRequest(400, HTTP_MESSAGES.invalidJson);
    }
    const chatRequest = parseChatRequest(json);
    if (chatRequest === null) {
      return badRequest(400, HTTP_MESSAGES.invalidRequest);
    }

    let prepared: PreparedChatTurn;
    try {
      prepared = await controls.prepareTurn(ctx, chatRequest, req.signal);
    } catch (err) {
      if (err instanceof ChatEngineError) {
        return jsonError(err.status, err.safeError);
      }
      reportError(err, ctx);
      return jsonError(500, internalError());
    }

    const protocolHeaders = { [CHAT_PROTOCOL_HEADER]: String(CHAT_PROTOCOL_VERSION) };
    let streaming = false;
    try {
      const response = createSSEResponse({
        signal: req.signal,
        headers: protocolHeaders,
        ...(opts.heartbeatMs !== undefined ? { heartbeatMs: opts.heartbeatMs } : {}),
        async onStream(writer) {
          try {
            await prepared.run((event) => writer.send(event), writer.signal);
          } finally {
            // Release before closing so a client reacting to end-of-stream is never rejected with 409.
            prepared.release();
            writer.close();
          }
        },
      });
      streaming = true;
      return response;
    } finally {
      if (!streaming) {
        prepared.release();
      }
    }
  };
}

/** Minimal structural shape of a Hono context; avoids a runtime dependency on Hono. */
export interface HonoLikeContext {
  req: { raw: Request };
}

/** Adapts `createChatHandler` to a Hono route handler: `app.post("/api/chat", createHonoChatRoute(opts))`. */
export function createHonoChatRoute<Ctx = undefined>(
  opts: CreateChatHandlerOptions<Ctx>,
): (c: HonoLikeContext) => Promise<Response> {
  const handler = createChatHandler(opts);
  return (c) => handler(c.req.raw);
}

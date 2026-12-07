import type { Route, Router } from "../../ai/types.js";
import {
  CHAT_PROTOCOL_HEADER,
  CHAT_PROTOCOL_VERSION,
  type ChatAttachmentRef,
  type ChatRequest,
} from "../protocol.js";
import { SAFE_CHAT_ERROR_MESSAGES, sanitizeChatError, toChatError, type SafeChatError } from "./error-map.js";
import type { RouterStreamAdapter } from "./router-adapter.js";
import { createSSEResponse } from "./sse-response.js";
import { memorySessionControls, memorySessionStore } from "./stores/memory.js";
import { isAbortError, runToolLoop } from "./tool-loop.js";
import type { ChatSessionStore, ChatTool, StoredChatMessage } from "./types.js";

export interface ChatHandlerLimits {
  /** Maximum request body size in bytes. Default 1_000_000. */
  maxBodyBytes?: number;
  /** Maximum user message length in characters. Default 32_000. */
  maxMessageChars?: number;
}

type MaybePromise<T> = T | Promise<T>;

export interface CreateChatHandlerOptions<Ctx = undefined> {
  router: Router;
  /** Resolves the request context; return `null` to reject with 401. Defaults to `undefined` ctx. */
  authorize?: (req: Request) => MaybePromise<Ctx | null>;
  /**
   * Defaults to a per-handler `memorySessionStore()`. When `authorize` returns a non-string
   * context (e.g. an object), pass an explicit `store` (such as
   * `memorySessionStore({ principal: (ctx) => ctx.userId })`) so sessions stay isolated per user.
   */
  store?: ChatSessionStore<Ctx>;
  system?: string | ((ctx: Ctx) => MaybePromise<string | undefined>);
  tools?: readonly ChatTool<Ctx>[] | ((ctx: Ctx) => MaybePromise<readonly ChatTool<Ctx>[]>);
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

export type ChatHandler = (req: Request) => Promise<Response>;

const DEFAULT_MAX_BODY_BYTES = 1_000_000;
const DEFAULT_MAX_MESSAGE_CHARS = 32_000;
const DEFAULT_MAX_TOOL_STEPS = 8;
const MAX_ID_CHARS = 200;
const MAX_ATTACHMENTS = 32;

const HTTP_MESSAGES = {
  method: "Method not allowed.",
  tooLarge: "Request body is too large.",
  invalidJson: "Request body must be valid JSON.",
  invalidRequest: "Invalid chat request.",
  tooLong: "Message is too long.",
  notFound: "Chat session not found.",
  nothingToRegenerate: "There is no message to regenerate.",
  busy: "A chat turn is already in progress for this session.",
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

function defaultId(): string {
  const cryptoApi = (globalThis as { crypto?: { randomUUID?: () => string } }).crypto;
  if (cryptoApi?.randomUUID) {
    return cryptoApi.randomUUID();
  }
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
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
    (v.url === undefined || typeof v.url === "string")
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
            attachments: (attachments as ChatAttachmentRef[]).map((a) => ({
              id: a.id,
              name: a.name,
              mimeType: a.mimeType,
              size: a.size,
              ...(a.url !== undefined ? { url: a.url } : {}),
            })),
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

function findLastUserIndex(history: readonly StoredChatMessage[]): number {
  for (let i = history.length - 1; i >= 0; i -= 1) {
    if (history[i]?.role === "user") {
      return i;
    }
  }
  return -1;
}

const DEFAULT_LOCK_SCOPE = Symbol("pelen.default-lock");

/**
 * Creates a Fetch-standard Chat Handler: `(req: Request) => Promise<Response>` streaming Chat
 * Events over SSE from a `pelen/ai` Router with a bounded Tool Loop.
 */
export function createChatHandler<Ctx = undefined>(opts: CreateChatHandlerOptions<Ctx>): ChatHandler {
  const store = opts.store ?? memorySessionStore<Ctx>();
  const memory = memorySessionControls(store);
  const newId = opts.idFactory ?? defaultId;
  const now = opts.now ?? Date.now;
  const maxBodyBytes = opts.limits?.maxBodyBytes ?? DEFAULT_MAX_BODY_BYTES;
  const maxMessageChars = opts.limits?.maxMessageChars ?? DEFAULT_MAX_MESSAGE_CHARS;
  const maxToolSteps = opts.maxToolSteps ?? DEFAULT_MAX_TOOL_STEPS;
  if (!Number.isInteger(maxToolSteps) || maxToolSteps < 0) {
    throw new RangeError("maxToolSteps must be a non-negative integer");
  }
  /** Active session IDs scoped by principal key; a session is mutated by at most one request at a time. */
  const activeSessions = new Map<string | symbol, Set<string>>();

  const lockScopeOf = (ctx: Ctx): string | symbol =>
    typeof store.principal === "function" ? store.principal(ctx) : DEFAULT_LOCK_SCOPE;

  const reportError = (err: unknown, ctx: Ctx): void => {
    try {
      opts.onError?.(err, ctx);
    } catch {
      // A failing logger must never break the response.
    }
  };

  const safeError = (err: unknown): SafeChatError => {
    try {
      return sanitizeChatError((opts.mapError ?? toChatError)(err));
    } catch {
      return internalError();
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
    const regenerate = chatRequest.regenerate === true;
    if (chatRequest.message.content.length > maxMessageChars) {
      return badRequest(400, HTTP_MESSAGES.tooLong);
    }
    if (
      !regenerate &&
      chatRequest.message.content.trim().length === 0 &&
      (chatRequest.message.attachments ?? []).length === 0
    ) {
      return badRequest(400, HTTP_MESSAGES.invalidRequest);
    }
    if (regenerate && chatRequest.sessionId === undefined) {
      return badRequest(400, HTTP_MESSAGES.nothingToRegenerate);
    }

    const protocolHeaders = { [CHAT_PROTOCOL_HEADER]: String(CHAT_PROTOCOL_VERSION) };

    // An already-aborted request must never touch persistence (no create, truncate or append).
    if (req.signal.aborted) {
      return createSSEResponse({
        signal: req.signal,
        headers: protocolHeaders,
        onStream(writer) {
          writer.send({ type: "aborted" });
        },
      });
    }

    let locked: { scope: string | symbol; sessionId: string } | undefined;
    const acquireSession = (scope: string | symbol, id: string): boolean => {
      let bucket = activeSessions.get(scope);
      if (bucket?.has(id)) {
        return false;
      }
      if (bucket === undefined) {
        bucket = new Set();
        activeSessions.set(scope, bucket);
      }
      bucket.add(id);
      memory?.pin(scope, id);
      locked = { scope, sessionId: id };
      return true;
    };
    const releaseSession = (): void => {
      if (locked !== undefined) {
        const bucket = activeSessions.get(locked.scope);
        if (bucket !== undefined) {
          bucket.delete(locked.sessionId);
          if (bucket.size === 0) {
            activeSessions.delete(locked.scope);
          }
        }
        memory?.unpin(locked.scope, locked.sessionId);
        locked = undefined;
      }
    };
    let streaming = false;
    try {
      let sessionId: string;
      let history: StoredChatMessage[];
      let system: string | undefined;
      let tools: readonly ChatTool<Ctx>[];
      let route: Route | undefined;
      try {
        if (chatRequest.sessionId !== undefined) {
          const requestedId = chatRequest.sessionId;
          const scope = lockScopeOf(ctx);
          if (!acquireSession(scope, requestedId)) {
            // Only reveal the in-flight turn to a principal that can see the session.
            const visible = await store.load(ctx, requestedId);
            if (visible === null) {
              return badRequest(404, HTTP_MESSAGES.notFound);
            }
            return jsonError(409, { code: "bad_request", message: HTTP_MESSAGES.busy, retryable: true });
          }
          const loaded = await store.load(ctx, requestedId);
          if (loaded === null) {
            return badRequest(404, HTTP_MESSAGES.notFound);
          }
          sessionId = requestedId;
          history = loaded;
        } else {
          const scope = lockScopeOf(ctx);
          // For the memory store, create and pin without an await between them.
          sessionId = memory?.create(scope) ?? (await store.create(ctx)).id;
          if (!acquireSession(scope, sessionId)) {
            return jsonError(409, { code: "bad_request", message: HTTP_MESSAGES.busy, retryable: true });
          }
          history = [];
        }
        system = typeof opts.system === "function" ? await opts.system(ctx) : opts.system;
        tools = (typeof opts.tools === "function" ? await opts.tools(ctx) : opts.tools) ?? [];
        route = (await opts.route?.(ctx)) ?? undefined;
      } catch (err) {
        reportError(err, ctx);
        return jsonError(500, internalError());
      }

      let keepCount = history.length;
      let reuseLatestUser = false;
      if (regenerate) {
        const lastUser = findLastUserIndex(history);
        if (lastUser === -1) {
          return badRequest(400, HTTP_MESSAGES.nothingToRegenerate);
        }
        const latestUser = history[lastUser]!;
        if (chatRequest.clientMessageId !== undefined &&
          latestUser.clientMessageId !== chatRequest.clientMessageId &&
          latestUser.id !== chatRequest.clientMessageId) {
          return badRequest(409, "Cannot regenerate a superseded message.");
        }
        keepCount = lastUser + 1;
      } else if (chatRequest.clientMessageId !== undefined) {
        const lastUser = findLastUserIndex(history);
        if (lastUser !== -1 && history[lastUser]?.clientMessageId === chatRequest.clientMessageId) {
          reuseLatestUser = true;
          keepCount = lastUser + 1;
        }
      }

      const response = createSSEResponse({
        signal: req.signal,
        headers: protocolHeaders,
        ...(opts.heartbeatMs !== undefined ? { heartbeatMs: opts.heartbeatMs } : {}),
        async onStream(writer) {
          const produced: StoredChatMessage[] = [];
          let persistenceAttempted = false;
          try {
            if (writer.signal.aborted) {
              // The client left before anything was persisted: leave the session untouched.
              writer.send({ type: "aborted" });
              return;
            }
            const messageId = newId();
            let messages: StoredChatMessage[];
            if (regenerate || reuseLatestUser) {
              if (keepCount < history.length) {
                await store.truncate(ctx, sessionId, keepCount);
              }
              messages = history.slice(0, keepCount);
            } else {
              const userMessage: StoredChatMessage = {
                id: newId(),
                role: "user",
                content: chatRequest.message.content,
                createdAt: now(),
                ...(chatRequest.clientMessageId !== undefined
                  ? { clientMessageId: chatRequest.clientMessageId }
                  : {}),
                ...(chatRequest.message.attachments !== undefined
                  ? { attachments: chatRequest.message.attachments }
                  : {}),
              };
              await store.append(ctx, sessionId, [userMessage]);
              messages = [...history, userMessage];
            }

            writer.send({ type: "session", sessionId, messageId });
            writer.send({ type: "status", phase: "thinking", label: "Thinking…" });

            const result = await runToolLoop<Ctx>({
              router: opts.router,
              ...(opts.streamAdapter !== undefined ? { adapter: opts.streamAdapter } : {}),
              ctx,
              messages,
              ...(system !== undefined ? { system } : {}),
              tools,
              ...(route !== undefined ? { route } : {}),
              maxToolSteps,
              signal: writer.signal,
              emit: (event) => writer.send(event),
              newId,
              now,
              assistantMessageId: messageId,
              produced,
            });

            if (result.produced.length > 0) {
              persistenceAttempted = true;
              await store.append(ctx, sessionId, result.produced);
            }
            writer.send({
              type: "done",
              finishReason: result.finishReason,
              ...(result.route !== undefined ? { route: result.route } : {}),
              ...(result.usage !== undefined ? { usage: result.usage } : {}),
            });
          } catch (err) {
            if (!persistenceAttempted && produced.length > 0) {
              try {
                await store.append(ctx, sessionId, produced);
              } catch (storeErr) {
                reportError(storeErr, ctx);
              }
            }
            if (isAbortError(err) || writer.signal.aborted) {
              if (!writer.closed) {
                writer.send({ type: "aborted" });
              }
            } else {
              reportError(err, ctx);
              writer.send({ type: "error", ...safeError(err) });
            }
          } finally {
            // Release before closing so a client reacting to end-of-stream is never rejected with 409.
            releaseSession();
            writer.close();
          }
        },
      });
      streaming = true;
      return response;
    } finally {
      if (!streaming) {
        releaseSession();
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

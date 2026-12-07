import type { Route, Router } from "../../ai/types.js";
import type {
  ChatEvent,
  ChatRequest,
  ChatSessionSummary,
  UiMessage,
} from "../protocol.js";
import { SAFE_CHAT_ERROR_MESSAGES, sanitizeChatError, toChatError, type SafeChatError } from "./error-map.js";
import type { RouterStreamAdapter } from "./router-adapter.js";
import { storedToUiMessages } from "./sessions-handler.js";
import { memorySessionControls, memorySessionStore } from "./stores/memory.js";
import { isAbortError, runToolLoop } from "./tool-loop.js";
import type { ChatSessionStore, ChatTool, StoredChatMessage } from "./types.js";

type MaybePromise<T> = T | Promise<T>;

export type ChatEngineErrorCode =
  | "invalid_request"
  | "too_long"
  | "not_found"
  | "nothing_to_regenerate"
  | "busy"
  | "superseded"
  | "internal";

export class ChatEngineError extends Error {
  readonly code: ChatEngineErrorCode;
  readonly status: 400 | 404 | 409 | 500;
  readonly safeError: SafeChatError;

  constructor(
    code: ChatEngineErrorCode,
    status: 400 | 404 | 409 | 500,
    safeError: SafeChatError,
  ) {
    super(safeError.message);
    this.name = "ChatEngineError";
    this.code = code;
    this.status = status;
    this.safeError = safeError;
  }
}

export interface CreateChatEngineOptions<Ctx = undefined> {
  router: Router;
  /**
   * Defaults to a per-engine `memorySessionStore()`. When `Ctx` is an object (e.g. `{ userId }`),
   * pass an explicit `store` (such as `memorySessionStore({ principal: (ctx) => ctx.userId })`)
   * so sessions stay isolated per principal.
   */
  store?: ChatSessionStore<Ctx>;
  system?: string | ((ctx: Ctx) => MaybePromise<string | undefined>);
  tools?: readonly ChatTool<Ctx>[] | ((ctx: Ctx) => MaybePromise<readonly ChatTool<Ctx>[]>);
  /** Maximum Tool Loop rounds per request. Must be a non-negative integer. Default 8. */
  maxToolSteps?: number;
  /** Returns a Pinned Route for this request, or nothing to use the Router's ladder. */
  route?: (ctx: Ctx) => MaybePromise<Route | null | undefined>;
  /** Maximum user message length in characters. Default 32_000. */
  maxMessageChars?: number;
  /** Seam for tests and custom routing. Defaults to `defaultRouterStreamAdapter`. */
  streamAdapter?: RouterStreamAdapter;
  idFactory?: () => string;
  /** Custom mapping to client-safe errors; the result is still sanitized. */
  mapError?: (err: unknown) => SafeChatError;
  /** Receives the original (unsanitized) error for server-side logging. */
  onError?: (err: unknown, ctx: Ctx) => void;
  now?: () => number;
}

export interface ChatEngine<Ctx = undefined> {
  streamTurn(
    ctx: Ctx,
    request: ChatRequest,
    signal?: AbortSignal,
  ): AsyncGenerator<ChatEvent, void, void>;
  listSessions(ctx: Ctx): Promise<ChatSessionSummary[]>;
  getSession(ctx: Ctx, id: string): Promise<{ id: string; messages: UiMessage[] } | null>;
  deleteSession(ctx: Ctx, id: string): Promise<boolean>;
}

/** Internal coordination seam allowing `createChatHandler` to return HTTP status codes before SSE starts. */
export interface PreparedChatTurn {
  run(emit: (event: ChatEvent) => void, signal: AbortSignal): Promise<void>;
  release(): void;
}

interface ChatEngineControls<Ctx> {
  prepareTurn(ctx: Ctx, request: ChatRequest, signal?: AbortSignal): Promise<PreparedChatTurn>;
}

const engineControls = new WeakMap<object, ChatEngineControls<unknown>>();

export function chatEngineControls<Ctx>(
  engine: ChatEngine<Ctx>,
): ChatEngineControls<Ctx> | undefined {
  return engineControls.get(engine) as ChatEngineControls<Ctx> | undefined;
}

const DEFAULT_MAX_MESSAGE_CHARS = 32_000;
const DEFAULT_MAX_TOOL_STEPS = 8;
const DEFAULT_LOCK_SCOPE = Symbol("pelen.default-lock");

const ENGINE_MESSAGES = {
  invalidRequest: "Invalid chat request.",
  tooLong: "Message is too long.",
  notFound: "Chat session not found.",
  nothingToRegenerate: "There is no message to regenerate.",
  busy: "A chat turn is already in progress for this session.",
  superseded: "Cannot regenerate a superseded message.",
} as const;

function defaultId(): string {
  const cryptoApi = (globalThis as { crypto?: { randomUUID?: () => string } }).crypto;
  if (cryptoApi?.randomUUID) {
    return cryptoApi.randomUUID();
  }
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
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

/**
 * Creates a transport-neutral Chat Engine that manages principal-scoped sessions, concurrency
 * locking, persistence, and bounded Tool Loop execution over `pelen/ai`.
 */
export function createChatEngine<Ctx = undefined>(
  opts: CreateChatEngineOptions<Ctx>,
): ChatEngine<Ctx> {
  const store = opts.store ?? memorySessionStore<Ctx>();
  const memory = memorySessionControls(store);
  const newId = opts.idFactory ?? defaultId;
  const now = opts.now ?? Date.now;
  const maxMessageChars = opts.maxMessageChars ?? DEFAULT_MAX_MESSAGE_CHARS;
  const maxToolSteps = opts.maxToolSteps ?? DEFAULT_MAX_TOOL_STEPS;
  if (!Number.isInteger(maxToolSteps) || maxToolSteps < 0) {
    throw new RangeError("maxToolSteps must be a non-negative integer");
  }

  /** Active session IDs scoped by principal key; a session is mutated by at most one turn at a time. */
  const activeSessions = new Map<string | symbol, Set<string>>();

  const lockScopeOf = (ctx: Ctx): string | symbol =>
    typeof store.principal === "function" ? store.principal(ctx) : DEFAULT_LOCK_SCOPE;

  const reportError = (err: unknown, ctx: Ctx): void => {
    try {
      opts.onError?.(err, ctx);
    } catch {
      // A failing logger must never break the turn.
    }
  };

  const safeError = (err: unknown): SafeChatError => {
    try {
      return sanitizeChatError((opts.mapError ?? toChatError)(err));
    } catch {
      return internalError();
    }
  };

  async function prepareTurn(
    ctx: Ctx,
    chatRequest: ChatRequest,
    signal?: AbortSignal,
  ): Promise<PreparedChatTurn> {
    const regenerate = chatRequest.regenerate === true;
    if (chatRequest.message.content.length > maxMessageChars) {
      throw new ChatEngineError("too_long", 400, {
        code: "bad_request",
        message: ENGINE_MESSAGES.tooLong,
        retryable: false,
      });
    }
    if (
      !regenerate &&
      chatRequest.message.content.trim().length === 0 &&
      (chatRequest.message.attachments ?? []).length === 0
    ) {
      throw new ChatEngineError("invalid_request", 400, {
        code: "bad_request",
        message: ENGINE_MESSAGES.invalidRequest,
        retryable: false,
      });
    }
    if (regenerate && chatRequest.sessionId === undefined) {
      throw new ChatEngineError("nothing_to_regenerate", 400, {
        code: "bad_request",
        message: ENGINE_MESSAGES.nothingToRegenerate,
        retryable: false,
      });
    }

    // An already-aborted turn must never touch persistence (no create, truncate, or append).
    if (signal?.aborted) {
      return {
        async run(emit) {
          emit({ type: "aborted" });
        },
        release() {},
      };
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
    const release = (): void => {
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
              throw new ChatEngineError("not_found", 404, {
                code: "bad_request",
                message: ENGINE_MESSAGES.notFound,
                retryable: false,
              });
            }
            throw new ChatEngineError("busy", 409, {
              code: "bad_request",
              message: ENGINE_MESSAGES.busy,
              retryable: true,
            });
          }
          const loaded = await store.load(ctx, requestedId);
          if (loaded === null) {
            throw new ChatEngineError("not_found", 404, {
              code: "bad_request",
              message: ENGINE_MESSAGES.notFound,
              retryable: false,
            });
          }
          sessionId = requestedId;
          history = loaded;
        } else {
          const scope = lockScopeOf(ctx);
          // For the memory store, create and pin without an await between them.
          sessionId = memory?.create(scope) ?? (await store.create(ctx)).id;
          if (!acquireSession(scope, sessionId)) {
            throw new ChatEngineError("busy", 409, {
              code: "bad_request",
              message: ENGINE_MESSAGES.busy,
              retryable: true,
            });
          }
          history = [];
        }
        system = typeof opts.system === "function" ? await opts.system(ctx) : opts.system;
        tools = (typeof opts.tools === "function" ? await opts.tools(ctx) : opts.tools) ?? [];
        route = (await opts.route?.(ctx)) ?? undefined;
      } catch (err) {
        if (err instanceof ChatEngineError) {
          throw err;
        }
        reportError(err, ctx);
        throw new ChatEngineError("internal", 500, internalError());
      }

      let keepCount = history.length;
      let reuseLatestUser = false;
      if (regenerate) {
        const lastUser = findLastUserIndex(history);
        if (lastUser === -1) {
          throw new ChatEngineError("nothing_to_regenerate", 400, {
            code: "bad_request",
            message: ENGINE_MESSAGES.nothingToRegenerate,
            retryable: false,
          });
        }
        const latestUser = history[lastUser]!;
        if (
          chatRequest.clientMessageId !== undefined &&
          latestUser.clientMessageId !== chatRequest.clientMessageId &&
          latestUser.id !== chatRequest.clientMessageId
        ) {
          throw new ChatEngineError("superseded", 409, {
            code: "bad_request",
            message: ENGINE_MESSAGES.superseded,
            retryable: false,
          });
        }
        keepCount = lastUser + 1;
      } else if (chatRequest.clientMessageId !== undefined) {
        const lastUser = findLastUserIndex(history);
        if (lastUser !== -1 && history[lastUser]?.clientMessageId === chatRequest.clientMessageId) {
          reuseLatestUser = true;
          keepCount = lastUser + 1;
        }
      }

      return {
        release,
        async run(emit, runSignal) {
          const produced: StoredChatMessage[] = [];
          let persistenceAttempted = false;
          try {
            if (runSignal.aborted) {
              // The client left before anything was persisted: leave the session untouched.
              emit({ type: "aborted" });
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

            emit({ type: "session", sessionId, messageId });
            emit({ type: "status", phase: "thinking", label: "Thinking…" });

            const result = await runToolLoop<Ctx>({
              router: opts.router,
              ...(opts.streamAdapter !== undefined ? { adapter: opts.streamAdapter } : {}),
              ctx,
              messages,
              ...(system !== undefined ? { system } : {}),
              tools,
              ...(route !== undefined ? { route } : {}),
              maxToolSteps,
              signal: runSignal,
              emit,
              newId,
              now,
              assistantMessageId: messageId,
              produced,
            });

            if (result.produced.length > 0) {
              persistenceAttempted = true;
              await store.append(ctx, sessionId, result.produced);
            }
            emit({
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
            if (isAbortError(err) || runSignal.aborted) {
              emit({ type: "aborted" });
            } else {
              reportError(err, ctx);
              emit({ type: "error", ...safeError(err) });
            }
          } finally {
            release();
          }
        },
      };
    } catch (err) {
      release();
      throw err;
    }
  }

  async function* streamTurn(
    ctx: Ctx,
    request: ChatRequest,
    signal?: AbortSignal,
  ): AsyncGenerator<ChatEvent, void, void> {
    const prepared = await prepareTurn(ctx, request, signal);
    const turnController = new AbortController();
    const onExternalAbort = (): void => {
      if (!turnController.signal.aborted) {
        turnController.abort(signal?.reason);
      }
    };
    if (signal !== undefined) {
      if (signal.aborted) {
        onExternalAbort();
      } else {
        signal.addEventListener("abort", onExternalAbort, { once: true });
      }
    }

    const queue: ChatEvent[] = [];
    let notify: (() => void) | null = null;
    let finished = false;

    const wake = (): void => {
      if (notify !== null) {
        const resolve = notify;
        notify = null;
        resolve();
      }
    };

    const push = (event: ChatEvent): void => {
      queue.push(event);
      wake();
    };

    const turnPromise = prepared
      .run(push, turnController.signal)
      .finally(() => {
        finished = true;
        wake();
      });

    try {
      while (true) {
        if (queue.length > 0) {
          yield queue.shift()!;
          continue;
        }
        if (finished) {
          break;
        }
        await new Promise<void>((resolve) => {
          notify = resolve;
        });
      }
    } finally {
      signal?.removeEventListener("abort", onExternalAbort);
      if (!finished && !turnController.signal.aborted) {
        turnController.abort();
      }
      await turnPromise;
      prepared.release();
    }
  }

  const engine: ChatEngine<Ctx> = {
    streamTurn,
    listSessions(ctx) {
      return store.list(ctx);
    },
    async getSession(ctx, id) {
      const stored = await store.load(ctx, id);
      if (stored === null) {
        return null;
      }
      return { id, messages: storedToUiMessages(stored) };
    },
    deleteSession(ctx, id) {
      return store.delete(ctx, id);
    },
  };

  engineControls.set(engine, { prepareTurn } as ChatEngineControls<unknown>);
  return engine;
}

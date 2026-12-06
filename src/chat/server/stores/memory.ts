import type { ChatSessionSummary } from "../../protocol.js";
import { ChatSessionNotFoundError, type ChatSessionStore, type StoredChatMessage } from "../types.js";

export interface MemorySessionStoreOptions<Ctx> {
  /**
   * Maps a request context to the principal that owns sessions. Defaults to an internal
   * anonymous sentinel for `undefined`/`null` (isolated from any string principal such as
   * `"anonymous"`) and the context itself for non-empty strings; throws `TypeError` for
   * empty strings or non-string contexts. Pass this whenever `Ctx` is an object (e.g.
   * `(ctx) => ctx.userId`) so sessions stay isolated per user.
   */
  principal?: (ctx: Ctx) => string;
  idFactory?: () => string;
  /** Maximum sessions kept per principal; least recently updated sessions are evicted. Default 100. */
  maxSessions?: number;
}

interface MemorySession {
  messages: StoredChatMessage[];
  updatedAt: number;
  /** Explicit title supplied at creation; when absent the title is derived from messages. */
  title?: string;
}

type PrincipalKey = string | symbol;

const ANONYMOUS_PRINCIPAL = Symbol("pelen.anonymous");
const DEFAULT_MAX_SESSIONS = 100;
const TITLE_MAX_CHARS = 60;
const EMPTY_TITLE = "New chat";

function defaultPrincipal(ctx: unknown): PrincipalKey {
  if (ctx === undefined || ctx === null) {
    return ANONYMOUS_PRINCIPAL;
  }
  if (typeof ctx === "string") {
    if (ctx.length === 0) {
      throw new TypeError("memorySessionStore requires a non-empty string principal");
    }
    return ctx;
  }
  throw new TypeError(
    "memorySessionStore requires an explicit principal function for non-string contexts",
  );
}

function defaultId(): string {
  const cryptoApi = (globalThis as { crypto?: { randomUUID?: () => string } }).crypto;
  if (cryptoApi?.randomUUID) {
    return cryptoApi.randomUUID();
  }
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
}

function title(messages: readonly StoredChatMessage[]): string {
  const first = messages.find((m) => m.role === "user");
  const text = first?.content.trim().replace(/\s+/g, " ") ?? "";
  if (text.length === 0) {
    return EMPTY_TITLE;
  }
  return text.length > TITLE_MAX_CHARS ? `${text.slice(0, TITLE_MAX_CHARS - 1)}…` : text;
}

/** In-memory, principal-scoped Chat Session Store with per-principal LRU eviction. */
export function memorySessionStore<Ctx = undefined>(
  opts: MemorySessionStoreOptions<Ctx> = {},
): ChatSessionStore<Ctx> {
  const principalOf: (ctx: Ctx) => PrincipalKey = opts.principal ?? defaultPrincipal;
  const newId = opts.idFactory ?? defaultId;
  const maxSessions = Math.max(1, Math.floor(opts.maxSessions ?? DEFAULT_MAX_SESSIONS));
  const principals = new Map<PrincipalKey, Map<string, MemorySession>>();

  function sessionsOf(ctx: Ctx, create: boolean): Map<string, MemorySession> | undefined {
    const key = principalOf(ctx);
    let sessions = principals.get(key);
    if (sessions === undefined && create) {
      sessions = new Map();
      principals.set(key, sessions);
    }
    return sessions;
  }

  function touch(sessions: Map<string, MemorySession>, id: string, session: MemorySession): void {
    session.updatedAt = Date.now();
    sessions.delete(id);
    sessions.set(id, session);
  }

  function requireSession(ctx: Ctx, id: string): { sessions: Map<string, MemorySession>; session: MemorySession } {
    const sessions = sessionsOf(ctx, false);
    const session = sessions?.get(id);
    if (sessions === undefined || session === undefined) {
      throw new ChatSessionNotFoundError();
    }
    return { sessions, session };
  }

  return {
    principal: principalOf,
    async create(ctx, init) {
      const sessions = sessionsOf(ctx, true)!;
      let id = newId();
      while (sessions.has(id)) {
        id = newId() + defaultId();
      }
      while (sessions.size >= maxSessions) {
        const oldest = sessions.keys().next().value as string;
        sessions.delete(oldest);
      }
      sessions.set(id, {
        messages: [],
        updatedAt: Date.now(),
        ...(init?.title !== undefined ? { title: init.title } : {}),
      });
      return { id };
    },
    async load(ctx, id) {
      const session = sessionsOf(ctx, false)?.get(id);
      return session === undefined ? null : structuredClone(session.messages);
    },
    async append(ctx, id, messages) {
      const { sessions, session } = requireSession(ctx, id);
      session.messages.push(...structuredClone([...messages]));
      touch(sessions, id, session);
    },
    async truncate(ctx, id, keepCount) {
      const { sessions, session } = requireSession(ctx, id);
      session.messages.length = Math.min(session.messages.length, Math.max(0, Math.floor(keepCount)));
      touch(sessions, id, session);
    },
    async list(ctx) {
      const sessions = sessionsOf(ctx, false);
      if (sessions === undefined) {
        return [];
      }
      const summaries: ChatSessionSummary[] = [];
      for (const [id, session] of sessions) {
        summaries.push({
          id,
          title: session.title ?? title(session.messages),
          messageCount: session.messages.length,
          updatedAt: session.updatedAt,
        });
      }
      return summaries.reverse();
    },
  };
}

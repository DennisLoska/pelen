import { SAFE_CHAT_ERROR_MESSAGES, type SafeChatError } from "./error-map.js";
import { storedToUiMessages } from "./message-mapper.js";
import type { ChatEngine } from "./chat-engine.js";
import type { ChatSessionStore } from "./types.js";

type MaybePromise<T> = T | Promise<T>;

/**
 * Options shared by both `createChatSessionsHandler` variants (store mode and engine mode).
 *
 * Security note for cookie-authenticated deployments: `DELETE /:id` mutates server state.
 * Because browsers attach cookies automatically on cross-site requests, enforce CSRF
 * protection (for example by checking the `Origin` / `Sec-Fetch-Site` headers or validating
 * a CSRF token) inside `authorize` or upstream middleware before authorizing requests.
 *
 * @typeParam Ctx - Request context returned by `authorize`.
 */
interface ChatSessionsHandlerCommonOptions<Ctx = undefined> {
  /**
   * Resolves the request context. Return `null` or `undefined` to reject with 401, or
   * return/throw a `Response` to send a custom auth response (for example 401 or 403).
   *
   * Every handler-produced or forwarded auth response has `cache-control: no-store` applied so
   * private session metadata and auth rejections are never cached by intermediaries.
   *
   * @default undefined — every request is authorized with an `undefined` context.
   */
  authorize?: (req: Request) => MaybePromise<Ctx | Response | null | undefined>;
  /**
   * Mount path prefix stripped before routing (`/` for list, `/:id` for get/delete), for example `"/api/sessions"`.
   * @default "/"
   */
  basePath?: string;
  /**
   * Receives the original (unsanitized) error for server-side logging. Throws are swallowed.
   *
   * @default undefined
   */
  onError?: (err: unknown, ctx: Ctx) => void;
}

/**
 * Options for {@link createChatSessionsHandler}. Provide exactly one of `store` (direct
 * `ChatSessionStore` access) or `engine` (routes go through a Chat Engine).
 *
 * Security note for cookie-authenticated deployments: `DELETE /:id` mutates server state.
 * Because browsers attach cookies automatically on cross-site requests, enforce CSRF
 * protection (for example by checking the `Origin` / `Sec-Fetch-Site` headers or validating
 * a CSRF token) inside `authorize` or upstream middleware before authorizing requests.
 *
 * @typeParam Ctx - Request context returned by `authorize`.
 */
export type CreateChatSessionsHandlerOptions<Ctx = undefined> = ChatSessionsHandlerCommonOptions<Ctx> &
  (
    | {
        /** Session store read and written directly by the routes. */
        store: ChatSessionStore<Ctx>;
        /** Must be omitted when `store` is set. */
        engine?: undefined;
      }
    | {
        /**
         * Chat Engine whose `listSessions` / `getSession` / `deleteSession` back the routes;
         * deletes go through its session locks and abort an active turn for that Chat Session.
         */
        engine: ChatEngine<Ctx>;
        /** Must be omitted when `engine` is set. */
        store?: undefined;
      }
  );

/** Fetch-standard Chat Sessions Handler: answers session list, load and delete requests with JSON. */
export type ChatSessionsHandler = (req: Request) => Promise<Response>;

const MAX_ID_CHARS = 200;

const SESSION_MESSAGES = {
  methodNotAllowed: "Method not allowed.",
  notFound: "Chat session not found.",
  invalidPath: "Invalid session identifier.",
} as const;

function jsonResponse(status: number, body: unknown, headers: HeadersInit = {}): Response {
  const h = new Headers(headers);
  h.set("content-type", "application/json; charset=utf-8");
  h.set("cache-control", "no-store");
  return new Response(JSON.stringify(body), { status, headers: h });
}

function jsonError(status: number, error: SafeChatError, headers?: HeadersInit): Response {
  return jsonResponse(status, { error }, headers);
}

function badRequest(status: number, message: string, headers?: HeadersInit): Response {
  return jsonError(status, { code: "bad_request", message, retryable: false }, headers);
}

function internalError(): SafeChatError {
  return { code: "internal", message: SAFE_CHAT_ERROR_MESSAGES.internal, retryable: false };
}

function withNoStore(response: Response): Response {
  if (response.headers.get("cache-control") === "no-store") {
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

function hasControlChar(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f) {
      return true;
    }
  }
  return false;
}

function normalizeBasePath(basePath?: string): string {
  if (basePath === undefined || basePath.length === 0) {
    return "";
  }
  const withLeading = basePath.startsWith("/") ? basePath : `/${basePath}`;
  return withLeading.replace(/\/+$/, "");
}

type ParsedRoute =
  | { kind: "list" }
  | { kind: "item"; id: string }
  | { kind: "not_found" }
  | { kind: "bad_request" };

function decodePrefixSegment(raw: string | undefined): string | null {
  if (!raw) return null;
  try {
    const value = decodeURIComponent(raw);
    if (value.includes("/") || value.includes("\\") || value === "." || value === "..") return null;
    return value;
  } catch {
    return null;
  }
}

function parseSessionRoute(urlString: string, prefix: readonly (string | null)[]): ParsedRoute {
  let pathname: string;
  try {
    pathname = new URL(urlString).pathname;
  } catch {
    return { kind: "bad_request" };
  }

  // Match decoded literals but leave the ID encoded until its own validation below.
  const parts = pathname.split("/");
  if (parts[0] === "") parts.shift();
  else if (prefix.length > 0) return { kind: "not_found" };
  if (!prefix.every((value, i) => value !== null && decodePrefixSegment(parts[i]) === value)) {
    return { kind: "not_found" };
  }
  if (parts.at(-1) === "") parts.pop();
  const relative = parts[prefix.length];
  if (relative === undefined) return { kind: "list" };
  if (parts.length > prefix.length + 1) return { kind: "not_found" };

  let id: string;
  try {
    id = decodeURIComponent(relative);
  } catch {
    return { kind: "bad_request" };
  }
  if (id.length === 0) {
    return { kind: "not_found" };
  }
  if (
    id.length > MAX_ID_CHARS ||
    hasControlChar(id) ||
    id.includes("/") ||
    id.includes("\\") ||
    id === "." ||
    id === ".."
  ) {
    return { kind: "bad_request" };
  }
  return { kind: "item", id };
}

/**
 * Creates a Fetch-standard Chat Sessions Handler for listing, loading and deleting Chat Sessions.
 *
 * Routes, relative to {@link CreateChatSessionsHandlerOptions.basePath}:
 * - `GET /` -> `{ sessions: ChatSessionSummary[] }`
 * - `GET /:id` -> `{ id, messages: UiMessage[] }` (or `404`)
 * - `DELETE /:id` -> `{ deleted: true }` (or `404`)
 *
 * Pass either a `store` (direct `ChatSessionStore` access) or an `engine` (a Chat Engine, so
 * deletes share its session locks and abort an in-flight turn). The handler passes the
 * resolved context to the store or engine. Unexpected failures go to `onError` and yield
 * sanitized `{ error: { code, message, retryable } }` responses. A custom authorization
 * `Response` keeps its own body.
 *
 * @typeParam Ctx - Request context returned by `authorize`.
 * @param opts - Store or engine, authorization, mount path and error logging.
 * @returns A {@link ChatSessionsHandler}.
 * @remarks Server-only. Errors become JSON `{ error }` responses (`400` invalid ids,
 * `401` when `authorize` returns `null` or `undefined`, `404`, `405` with an `allow` header, `500` for
 * storage failures), all with `cache-control: no-store`.
 *
 * @example
 * ```ts
 * import { createChatEngine, createChatSessionsHandler, memorySessionStore } from "@pelen/kit/chat/server";
 * import type { Router } from "@pelen/kit/ai";
 *
 * declare const router: Router;
 * const engine = createChatEngine({ router, store: memorySessionStore() });
 * const handleSessions = createChatSessionsHandler({ engine, basePath: "/api/chat/sessions" });
 * ```
 * @example
 * ```ts
 * import { createChatSessionsHandler, memorySessionStore } from "@pelen/kit/chat/server";
 *
 * declare function userIdFrom(req: Request): Promise<string | null>;
 *
 * const store = memorySessionStore<{ userId: string }>({ principal: (ctx) => ctx.userId });
 *
 * export const sessions = createChatSessionsHandler<{ userId: string }>({
 *   store,
 *   basePath: "/api/sessions",
 *   authorize: async (req) => {
 *     const userId = await userIdFrom(req);
 *     return userId === null ? null : { userId };
 *   },
 * });
 * ```
 */
export function createChatSessionsHandler<Ctx = undefined>(
  opts: CreateChatSessionsHandlerOptions<Ctx>,
): ChatSessionsHandler {
  const prefix = normalizeBasePath(opts.basePath).split("/").slice(1).map(decodePrefixSegment);

  const reportError = (err: unknown, ctx: Ctx): void => {
    try {
      opts.onError?.(err, ctx);
    } catch {
      // A failing logger must never break the response.
    }
  };

  return async (req) => {
    const route = parseSessionRoute(req.url, prefix);
    if (route.kind === "bad_request") {
      return badRequest(400, SESSION_MESSAGES.invalidPath);
    }
    if (route.kind === "not_found") {
      return badRequest(404, SESSION_MESSAGES.notFound);
    }

    const method = req.method;
    if (route.kind === "list" && method !== "GET") {
      return badRequest(405, SESSION_MESSAGES.methodNotAllowed, { allow: "GET" });
    }
    if (route.kind === "item" && method !== "GET" && method !== "DELETE") {
      return badRequest(405, SESSION_MESSAGES.methodNotAllowed, { allow: "GET, DELETE" });
    }

    let ctx: Ctx;
    if (opts.authorize !== undefined) {
      let authorized: Ctx | Response | null | undefined;
      try {
        authorized = await opts.authorize(req);
      } catch (err) {
        if (err instanceof Response) {
          return withNoStore(err);
        }
        reportError(err, undefined as Ctx);
        return jsonError(500, internalError());
      }
      if (authorized instanceof Response) {
        return withNoStore(authorized);
      }
      if (authorized === null || authorized === undefined) {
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

    try {
      const engine = opts.engine;
      if (route.kind === "list") {
        const sessions =
          engine !== undefined ? await engine.listSessions(ctx) : await opts.store.list(ctx);
        return jsonResponse(200, { sessions });
      }
      if (method === "GET") {
        if (engine !== undefined) {
          const session = await engine.getSession(ctx, route.id);
          if (session === null) {
            return badRequest(404, SESSION_MESSAGES.notFound);
          }
          return jsonResponse(200, session);
        }
        const stored = await opts.store.load(ctx, route.id);
        if (stored === null) {
          return badRequest(404, SESSION_MESSAGES.notFound);
        }
        return jsonResponse(200, { id: route.id, messages: storedToUiMessages(stored) });
      }
      const deleted =
        engine !== undefined
          ? await engine.deleteSession(ctx, route.id)
          : await opts.store.delete(ctx, route.id);
      if (!deleted) {
        return badRequest(404, SESSION_MESSAGES.notFound);
      }
      return jsonResponse(200, { deleted: true });
    } catch (err) {
      reportError(err, ctx);
      return jsonError(500, internalError());
    }
  };
}

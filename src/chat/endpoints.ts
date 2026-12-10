/** Default API Base used by every pelen client when none is given. */
const DEFAULT_API_BASE = "/api";

/**
 * Joins an API Base with an area path. Kept private per client area so each
 * area stays zero-import.
 */
function joinApiBase(apiBase: string | undefined, path: string): string {
  const base = apiBase ?? DEFAULT_API_BASE;
  if (base.includes("?") || base.includes("#")) {
    throw new TypeError(`apiBase must not contain "?" or "#" (received ${JSON.stringify(base)}).`);
  }
  return `${base.replace(/\/+$/, "")}${path}`;
}

/** Chat Endpoint Helpers: concrete Pelen Server paths for chat clients. */
export interface ChatEndpoints {
  /** `POST` streaming Chat Handler, e.g. `"/api/chat"`. */
  chat: string;
  /** Chat Sessions collection, e.g. `"/api/chat/sessions"`. */
  sessions: string;
  /** AI Settings endpoint, e.g. `"/api/ai/settings"`. */
  aiSettings: string;
}

/**
 * Derives the chat Endpoint Helpers from an API Base (the client-side mount
 * point of a Pelen Server).
 *
 * @param apiBase - API Base path or absolute URL; trailing slashes are ignored
 *   and `""`/`"/"` mean the origin root. Defaults to `"/api"` when omitted.
 * @default "/api"
 * @returns The chat, sessions and AI Settings endpoint URLs.
 * @throws {TypeError} When `apiBase` contains `?` or `#`.
 * @example
 * ```ts
 * import { chatEndpoints, sseTransport } from "@pelen/kit/chat";
 *
 * const { chat } = chatEndpoints("/api"); // "/api/chat"
 * const transport = sseTransport({ url: chat });
 * ```
 */
export function chatEndpoints(apiBase?: string): ChatEndpoints {
  return {
    chat: joinApiBase(apiBase, "/chat"),
    sessions: joinApiBase(apiBase, "/chat/sessions"),
    aiSettings: joinApiBase(apiBase, "/ai/settings"),
  };
}

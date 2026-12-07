import { safeMediaUrl } from "../media-url.js";
import type {
  ChatAttachmentRef,
  MediaPart,
  ToolPart,
  UiMessage,
  UiMessagePart,
} from "../protocol.js";
import { SAFE_CHAT_ERROR_MESSAGES, type SafeChatError } from "./error-map.js";
import type { ChatSessionStore, StoredChatMessage } from "./types.js";

type MaybePromise<T> = T | Promise<T>;

export interface CreateChatSessionsHandlerOptions<Ctx = undefined> {
  store: ChatSessionStore<Ctx>;
  /**
   * Resolves the request context. Return `null` to reject with 401, or return/throw a `Response`
   * to send a custom auth response (for example 401 or 403). Defaults to `undefined` ctx.
   */
  authorize?: (req: Request) => MaybePromise<Ctx | Response | null>;
  /**
   * Optional mount path prefix stripped before routing (`/` for list, `/:id` for get/delete).
   * Example: `"/api/sessions"`. Defaults to `"/"`.
   */
  basePath?: string;
  /** Receives the original (unsanitized) error for server-side logging. */
  onError?: (err: unknown, ctx: Ctx) => void;
}

export type ChatSessionsHandler = (req: Request) => Promise<Response>;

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

function cloneAttachments(
  attachments: readonly ChatAttachmentRef[] | undefined,
): ChatAttachmentRef[] | undefined {
  if (attachments === undefined || attachments.length === 0) {
    return undefined;
  }
  return attachments.map((attachment) => ({
    id: attachment.id,
    name: attachment.name,
    mimeType: attachment.mimeType,
    size: attachment.size,
    ...(attachment.url !== undefined ? { url: attachment.url } : {}),
  }));
}

function cloneMediaPart(part: MediaPart): MediaPart | null {
  const url = safeMediaUrl(part.url);
  if (url === null) {
    return null;
  }
  let poster: string | undefined;
  if (part.poster !== undefined) {
    const safePoster = safeMediaUrl(part.poster);
    if (safePoster !== null) {
      poster = safePoster;
    }
  }
  const copy: MediaPart = {
    type: "media",
    kind: part.kind,
    url,
  };
  if (part.id !== undefined) copy.id = part.id;
  if (part.alt !== undefined) copy.alt = part.alt;
  if (part.title !== undefined) copy.title = part.title;
  if (part.mimeType !== undefined) copy.mimeType = part.mimeType;
  if (poster !== undefined) copy.poster = poster;
  if (part.width !== undefined) copy.width = part.width;
  if (part.height !== undefined) copy.height = part.height;
  if (part.durationSec !== undefined) copy.durationSec = part.durationSec;
  if (part.meta !== undefined) copy.meta = { ...part.meta };
  return copy;
}

function cloneArgs(args: unknown): unknown {
  if (args === undefined || args === null || typeof args !== "object") {
    return args;
  }
  try {
    return structuredClone(args);
  } catch {
    return args;
  }
}

function appendAssistantParts(target: UiMessagePart[], message: StoredChatMessage): void {
  if (typeof message.reasoning === "string" && message.reasoning.length > 0) {
    target.push({ type: "reasoning", text: message.reasoning });
  }
  if (message.content.length > 0) {
    target.push({ type: "text", text: message.content });
  }
  if (message.toolCalls !== undefined) {
    for (const call of message.toolCalls) {
      const part: ToolPart = {
        type: "tool",
        id: call.id,
        name: call.name,
        args: cloneArgs(call.args),
        status: "failed",
      };
      target.push(part);
    }
  }
  if (message.media !== undefined) {
    for (const media of message.media) {
      const cloned = cloneMediaPart(media);
      if (cloned !== null) {
        target.push(cloned);
      }
    }
  }
}

function attachToolResult(messages: UiMessage[], toolMessage: StoredChatMessage): void {
  const callId = toolMessage.toolCallId;
  if (callId === undefined) {
    return;
  }
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const msg = messages[i];
    if (msg === undefined || msg.role !== "assistant") {
      continue;
    }
    for (let j = 0; j < msg.parts.length; j += 1) {
      const part = msg.parts[j];
      if (part !== undefined && part.type === "tool" && part.id === callId) {
        msg.parts[j] = {
          ...part,
          status: toolMessage.ok === false ? "failed" : "done",
          ...(toolMessage.content.length > 0 ? { summary: toolMessage.content } : {}),
        };
        return;
      }
    }
  }
}

/**
 * Converts persisted `StoredChatMessage[]` (user, assistant, tool) into client-ready
 * `UiMessage[]`, preserving reasoning, text, tool call/result status, attachments, and media.
 */
export function storedToUiMessages(messages: readonly StoredChatMessage[]): UiMessage[] {
  const result: UiMessage[] = [];
  let currentAssistant: UiMessage | null = null;
  let lastRole: StoredChatMessage["role"] | null = null;

  for (const message of messages) {
    if (message.role === "user") {
      currentAssistant = null;
      const parts: UiMessagePart[] = [];
      if (message.content.length > 0 || !message.media?.length) {
        parts.push({ type: "text", text: message.content });
      }
      if (message.media !== undefined) {
        for (const media of message.media) {
          const cloned = cloneMediaPart(media);
          if (cloned !== null) {
            parts.push(cloned);
          }
        }
      }
      const attachments = cloneAttachments(message.attachments);
      result.push({
        id: message.id,
        role: "user",
        parts,
        ...(attachments !== undefined ? { attachments } : {}),
        status: "done",
        createdAt: message.createdAt,
      });
    } else if (message.role === "assistant") {
      if (currentAssistant !== null && lastRole === "tool") {
        appendAssistantParts(currentAssistant.parts, message);
      } else {
        const parts: UiMessagePart[] = [];
        appendAssistantParts(parts, message);
        const uiMessage: UiMessage = {
          id: message.id,
          role: "assistant",
          parts,
          status: "done",
          createdAt: message.createdAt,
        };
        result.push(uiMessage);
        currentAssistant = uiMessage;
      }
    } else if (message.role === "tool") {
      attachToolResult(result, message);
    }
    lastRole = message.role;
  }

  return result;
}

function normalizeBasePath(basePath?: string): string {
  if (basePath === undefined || basePath.length === 0) {
    return "";
  }
  const withLeading = basePath.startsWith("/") ? basePath : `/${basePath}`;
  const trimmed = withLeading.replace(/\/+$/, "");
  return trimmed;
}

type ParsedRoute =
  | { kind: "list" }
  | { kind: "item"; id: string }
  | { kind: "not_found" }
  | { kind: "bad_request" };

function parseSessionRoute(urlString: string, prefix: string): ParsedRoute {
  let pathname: string;
  try {
    pathname = new URL(urlString).pathname;
  } catch {
    return { kind: "bad_request" };
  }

  let relative: string;
  if (prefix.length > 0) {
    if (pathname === prefix || pathname === `${prefix}/`) {
      return { kind: "list" };
    }
    if (!pathname.startsWith(`${prefix}/`)) {
      return { kind: "not_found" };
    }
    relative = pathname.slice(prefix.length + 1);
  } else {
    relative = pathname.startsWith("/") ? pathname.slice(1) : pathname;
  }

  if (relative.endsWith("/")) {
    relative = relative.slice(0, -1);
  }
  if (relative.length === 0) {
    return { kind: "list" };
  }
  if (relative.includes("/")) {
    return { kind: "not_found" };
  }

  let id: string;
  try {
    id = decodeURIComponent(relative);
  } catch {
    return { kind: "bad_request" };
  }
  if (id.length === 0) {
    return { kind: "not_found" };
  }
  return { kind: "item", id };
}

/**
 * Creates a Fetch-standard handler for listing, loading, and deleting Chat Sessions:
 * - `GET /` -> `{ sessions: ChatSessionSummary[] }`
 * - `GET /:id` -> `{ id, messages: UiMessage[] }` (or `404`)
 * - `DELETE /:id` -> `{ deleted: true }` (or `404`)
 */
export function createChatSessionsHandler<Ctx = undefined>(
  opts: CreateChatSessionsHandlerOptions<Ctx>,
): ChatSessionsHandler {
  const prefix = normalizeBasePath(opts.basePath);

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
      let authorized: Ctx | Response | null;
      try {
        authorized = await opts.authorize(req);
      } catch (err) {
        if (err instanceof Response) {
          return err;
        }
        reportError(err, undefined as Ctx);
        return jsonError(500, internalError());
      }
      if (authorized instanceof Response) {
        return authorized;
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

    try {
      if (route.kind === "list") {
        const sessions = await opts.store.list(ctx);
        return jsonResponse(200, { sessions });
      }
      if (method === "GET") {
        const stored = await opts.store.load(ctx, route.id);
        if (stored === null) {
          return badRequest(404, SESSION_MESSAGES.notFound);
        }
        return jsonResponse(200, { id: route.id, messages: storedToUiMessages(stored) });
      }
      const deleted = await opts.store.delete(ctx, route.id);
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

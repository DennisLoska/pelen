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
  /** Chat Attachment collection for binary upload, download and delete, e.g. `"/api/chat/attachments"`. */
  attachments: string;
}

/** AI Settings Endpoint Helpers: concrete Pelen Server paths below the AI Settings endpoint. */
export interface AiSettingsEndpoints {
  /** `PUT` endpoint that saves or resets a ladder, e.g. `"/api/ai/settings/ladders"`. */
  readonly ladders: string;
  /** Model discovery and Disabled Model endpoint, e.g. `"/api/ai/settings/models"`. */
  readonly models: string;
}

/**
 * Derives the chat Endpoint Helpers from an API Base (the client-side mount
 * point of a Pelen Server).
 *
 * @param apiBase - API Base path or absolute URL; trailing slashes are ignored
 *   and `""`/`"/"` mean the origin root. Defaults to `"/api"` when omitted.
 * @returns The chat, sessions, AI Settings and attachments endpoint URLs.
 * @remarks Throws a `TypeError` when `apiBase` contains `?` or `#`.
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
    attachments: joinApiBase(apiBase, "/chat/attachments"),
  };
}

/**
 * Derives the ladder and model endpoints from an AI Settings endpoint URL or path.
 *
 * @param settingsEndpoint - Non-empty AI Settings endpoint path or absolute URL; trailing slashes
 *   are ignored.
 * @returns The ladder and model endpoint URLs.
 * @remarks Throws a `TypeError` when `settingsEndpoint` is empty, whitespace-only, or contains `?`
 *   or `#`.
 * @example
 * ```ts
 * import { aiSettingsEndpoints, chatEndpoints } from "@pelen/kit/chat";
 *
 * const { ladders, models } = aiSettingsEndpoints(chatEndpoints("/api").aiSettings);
 * // ladders: "/api/ai/settings/ladders"
 * // models: "/api/ai/settings/models"
 * ```
 */
export function aiSettingsEndpoints(settingsEndpoint: string): AiSettingsEndpoints {
  if (settingsEndpoint.trim() === "") {
    throw new TypeError(
      `settingsEndpoint must not be empty or whitespace-only (received ${JSON.stringify(settingsEndpoint)}).`,
    );
  }
  if (settingsEndpoint.includes("?") || settingsEndpoint.includes("#")) {
    throw new TypeError(
      `settingsEndpoint must not contain "?" or "#" (received ${JSON.stringify(settingsEndpoint)}).`,
    );
  }
  const base = settingsEndpoint.replace(/\/+$/, "");
  return { ladders: `${base}/ladders`, models: `${base}/models` };
}

/**
 * Derives the speech-to-text transcription endpoint from an API Base (the client-side mount point
 * of a Pelen Server).
 *
 * @param apiBase - API Base path or absolute URL; trailing slashes are ignored and `""`/`"/"` mean
 *   the origin root. Defaults to `"/api"` when omitted.
 * @returns The `POST` transcription endpoint URL, e.g. `"/api/chat/transcribe"`.
 * @remarks Throws a `TypeError` when `apiBase` contains `?` or `#`.
 * @example
 * ```ts
 * import { chatTranscribeEndpoint } from "@pelen/kit/chat";
 *
 * const url = chatTranscribeEndpoint("/api"); // "/api/chat/transcribe"
 * ```
 */
export function chatTranscribeEndpoint(apiBase?: string): string {
  return joinApiBase(apiBase, "/chat/transcribe");
}

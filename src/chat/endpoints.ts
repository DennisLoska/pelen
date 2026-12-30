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

/**
 * AI Settings Ladder Endpoint Helpers: concrete Pelen Server paths for Ladder Override writes and
 * Eligible Model discovery.
 */
export interface AiSettingsLadderEndpoints {
  /** Ladder Override endpoint, e.g. `"/api/ai/settings/ladder"`. */
  readonly ladder: string;
  /** Eligible Model discovery endpoint, e.g. `"/api/ai/settings/ladder/models"`. */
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

function settingsBase(settingsEndpoint: string): string {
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
  return settingsEndpoint.replace(/\/+$/, "");
}

/**
 * Derives the Ladder Override and Eligible Model discovery endpoints from an AI Settings endpoint
 * URL or path.
 *
 * @param settingsEndpoint - Non-empty AI Settings endpoint path or absolute URL; trailing slashes
 *   are ignored.
 * @returns The Ladder Override and model discovery endpoint URLs.
 * @remarks Throws a `TypeError` when `settingsEndpoint` is empty, whitespace-only, or contains `?`
 *   or `#`.
 * @example
 * ```ts
 * import { aiSettingsLadderEndpoints, chatEndpoints } from "@pelen/kit/chat";
 *
 * const { aiSettings } = chatEndpoints("/api");
 * const { ladder, models } = aiSettingsLadderEndpoints(aiSettings);
 * // ladder: "/api/ai/settings/ladder"
 * // models: "/api/ai/settings/ladder/models"
 * ```
 */
export function aiSettingsLadderEndpoints(settingsEndpoint: string): AiSettingsLadderEndpoints {
  const base = settingsBase(settingsEndpoint);
  return {
    ladder: `${base}/ladder`,
    models: `${base}/ladder/models`,
  };
}

/**
 * Derives the model discovery and Disabled Model endpoint from an AI Settings endpoint URL or path.
 *
 * @param settingsEndpoint - Non-empty AI Settings endpoint path or absolute URL; trailing slashes
 *   are ignored.
 * @returns The models endpoint URL.
 * @remarks Throws a `TypeError` when `settingsEndpoint` is empty, whitespace-only, or contains `?`
 *   or `#`.
 * @example
 * ```ts
 * import { aiSettingsModelsEndpoint, chatEndpoints } from "@pelen/kit/chat";
 *
 * const models = aiSettingsModelsEndpoint(chatEndpoints("/api").aiSettings);
 * // "/api/ai/settings/models"
 * ```
 */
export function aiSettingsModelsEndpoint(settingsEndpoint: string): string {
  return `${settingsBase(settingsEndpoint)}/models`;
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

/**
 * Derives the voice transcription override endpoint from an AI Settings endpoint URL or path.
 *
 * @param settingsEndpoint - Non-empty AI Settings endpoint path or absolute URL; trailing slashes
 *   are ignored.
 * @returns The voice override endpoint URL, e.g. `"/api/ai/settings/voice"`.
 * @remarks Throws a `TypeError` when `settingsEndpoint` is empty, whitespace-only, or contains `?`
 *   or `#`.
 * @example
 * ```ts
 * import { aiSettingsVoiceEndpoint, chatEndpoints } from "@pelen/kit/chat";
 *
 * const voice = aiSettingsVoiceEndpoint(chatEndpoints("/api").aiSettings);
 * // "/api/ai/settings/voice"
 * ```
 */
export function aiSettingsVoiceEndpoint(settingsEndpoint: string): string {
  return `${settingsBase(settingsEndpoint)}/voice`;
}

/**
 * Derives the Capability Ladder endpoint from an AI Settings endpoint URL or path.
 *
 * `GET ?capability=<id>&provider=<id>` lists models, `POST` refreshes them and `PUT` saves a ladder.
 *
 * @param settingsEndpoint - Non-empty AI Settings endpoint path or absolute URL; trailing slashes
 *   are ignored.
 * @returns The Capability Ladder endpoint URL, e.g. `"/api/ai/settings/capabilities"`.
 * @remarks Throws a `TypeError` when `settingsEndpoint` is empty, whitespace-only, or contains `?`
 *   or `#`.
 * @example
 * ```ts
 * import { aiSettingsCapabilitiesEndpoint, chatEndpoints } from "@pelen/kit/chat";
 *
 * const capabilities = aiSettingsCapabilitiesEndpoint(chatEndpoints("/api").aiSettings);
 * // "/api/ai/settings/capabilities"
 * ```
 */
export function aiSettingsCapabilitiesEndpoint(settingsEndpoint: string): string {
  return `${settingsBase(settingsEndpoint)}/capabilities`;
}

/**
 * Isomorphic browser/edge client helpers for `POST {basePath}/chat/transcribe` and
 * `PUT`/`DELETE {basePath}/ai/settings/voice`.
 *
 * Web-standard Core module with zero Node built-ins or external dependencies.
 *
 * @module
 */

import { isValidAttachmentFilename } from "./attachment-policy.js";
import { aiSettingsVoiceEndpoint, chatEndpoints, chatTranscribeEndpoint } from "./endpoints.js";
import type {
  AiSettingsSnapshot,
  AiVoiceOverride,
  AiVoiceSettingsClient,
  ChatTranscriptionResult,
} from "./protocol.js";
import {
  MAX_TRANSCRIPTION_PROMPT_CHARS,
  isAllowedTranscriptionMimeType,
  isValidTranscriptionLanguage,
  normalizeTranscriptionMimeType,
  resolveTranscriptionFilename,
} from "./transcribe-policy.js";

const MAX_RESPONSE_BYTES = 262_144;
const MAX_ERROR_RESPONSE_BYTES = 16_384;

/** Audio payload accepted by {@link transcribeChatAudio}. */
export type ChatAudioInput = Blob | File | Uint8Array;

/** Options for {@link transcribeChatAudio}. */
export interface TranscribeChatAudioOptions {
  /**
   * Explicit transcription endpoint URL (for example `"/api/chat/transcribe"`). Wins over
   * `apiBase` when both are given; trailing slashes are stripped.
   * @default undefined
   * Uses `chatTranscribeEndpoint(apiBase)`.
   */
  url?: string;
  /**
   * API Base from which the transcription endpoint is derived when `url` is omitted.
   * @default "/api"
   */
  apiBase?: string;
  /**
   * Audio MIME type (for example `"audio/webm"` or `"audio/wav"`). Required when `audio` is a
   * `Uint8Array` or a `Blob` without a `type`.
   * @default undefined
   * Inferred from `audio.type` when `audio` is a `Blob` or `File`.
   */
  mimeType?: string;
  /**
   * Optional filename hint sent with the upload (for example `"recording.webm"`).
   * @default undefined
   * Derived from `audio.name` (when `File`) or the normalized `mimeType`.
   */
  filename?: string;
  /**
   * Optional BCP-47 or ISO-639-1 language hint (for example `"en"` or `"de-DE"`).
   * @default undefined
   */
  language?: string;
  /**
   * Optional vocabulary or style prompt to guide transcription accuracy.
   * @default undefined
   */
  prompt?: string;
  /**
   * Request body encoding: `"multipart"` sends `multipart/form-data`; `"raw"` sends raw audio
   * bytes with `Content-Type` and `X-Pelen-*` headers.
   * @default "multipart"
   */
  mode?: "multipart" | "raw";
  /**
   * Fetch implementation used for the request.
   * @default globalThis.fetch
   */
  fetch?: typeof globalThis.fetch;
  /**
   * Extra request headers sent with the request. Transport-owned metadata headers override
   * caller headers of the same name.
   * @default undefined
   */
  headers?: HeadersInit;
  /**
   * `RequestInit.credentials` applied to the request.
   * @default "same-origin"
   */
  credentials?: RequestCredentials;
  /**
   * Abort signal used to cancel the transcription request.
   * @default undefined
   */
  signal?: AbortSignal;
}

/** Options for {@link createVoiceSettingsClient}. */
export interface CreateVoiceSettingsClientOptions {
  /**
   * Explicit voice override endpoint URL (for example `"/api/ai/settings/voice"`). Wins over
   * `settingsEndpoint` and `apiBase` when set.
   * @default undefined
   * Derived from `settingsEndpoint` or `apiBase`.
   */
  url?: string;
  /**
   * AI Settings endpoint URL (for example `"/api/ai/settings"`), used to derive the voice
   * override URL when `url` is omitted.
   * @default undefined
   * Uses `chatEndpoints(apiBase).aiSettings`.
   */
  settingsEndpoint?: string;
  /**
   * API Base used when both `url` and `settingsEndpoint` are omitted.
   * @default "/api"
   */
  apiBase?: string;
  /**
   * Fetch implementation used for every request.
   * @default globalThis.fetch
   */
  fetch?: typeof globalThis.fetch;
  /**
   * Extra request headers sent with every request.
   * @default undefined
   */
  headers?: HeadersInit;
  /**
   * `RequestInit.credentials` applied to every request.
   * @default "same-origin"
   */
  credentials?: RequestCredentials;
}

/**
 * Error raised by {@link transcribeChatAudio} when pre-request validation, network transport,
 * HTTP status, or response validation fails.
 */
export class ChatTranscribeError extends Error {
  /** HTTP status code of the failed response, or `0` for pre-request validation and network failures. */
  readonly status: number;
  /** Stable, client-safe machine-readable error code. */
  readonly code: string;
  /** Whether retrying the same request may succeed. */
  readonly retryable: boolean;

  /**
   * Creates an error for a failed chat audio transcription request.
   *
   * @param message - Client-safe human-readable error message.
   * @param status - HTTP status code, or `0` when no HTTP response was received.
   * @param code - Machine-readable error code.
   * @param retryable - Whether retrying the same request may succeed.
   */
  constructor(message: string, status: number, code: string, retryable: boolean) {
    super(message);
    this.name = "ChatTranscribeError";
    this.status = status;
    this.code = code;
    this.retryable = retryable;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isAbortError(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    (error as { name?: unknown }).name === "AbortError"
  );
}

function createAbortError(signal?: AbortSignal): unknown {
  if (signal !== undefined && signal.reason !== undefined) {
    return signal.reason;
  }
  return new DOMException("The operation was aborted.", "AbortError");
}

function isJsonContentType(contentType: string | null): boolean {
  if (contentType === null) {
    return false;
  }
  const semi = contentType.indexOf(";");
  const essence = (semi === -1 ? contentType : contentType.slice(0, semi)).trim().toLowerCase();
  return essence === "application/json" || essence.endsWith("+json");
}

function resolveExplicitUrl(url: string): string {
  const trimmed = url.trim();
  if (trimmed.length === 0) {
    throw new TypeError(`url must not be empty or whitespace-only (received ${JSON.stringify(url)}).`);
  }
  if (trimmed.includes("?") || trimmed.includes("#")) {
    throw new TypeError(`url must not contain "?" or "#" (received ${JSON.stringify(url)}).`);
  }
  const stripped = trimmed.replace(/\/+$/, "");
  if (stripped.length === 0) {
    throw new TypeError(`url must not be empty (received ${JSON.stringify(url)}).`);
  }
  return stripped;
}

async function readBoundedText(
  response: Response,
  maxBytes: number,
  signal?: AbortSignal,
): Promise<string | null> {
  if (signal?.aborted) {
    void response.body?.cancel().catch(() => {});
    throw createAbortError(signal);
  }
  if (response.body === null) {
    return "";
  }

  const reader = response.body.getReader();
  const onAbort = () => {
    void reader.cancel().catch(() => {});
  };
  signal?.addEventListener("abort", onAbort, { once: true });

  const decoder = new TextDecoder();
  let totalBytes = 0;
  let text = "";
  let finished = false;

  try {
    while (true) {
      if (signal?.aborted) {
        throw createAbortError(signal);
      }
      const { value, done } = await reader.read();
      if (signal?.aborted) {
        throw createAbortError(signal);
      }
      if (done) {
        finished = true;
        text += decoder.decode();
        return text;
      }
      totalBytes += value.byteLength;
      if (totalBytes > maxBytes) {
        return null;
      }
      text += decoder.decode(value, { stream: true });
    }
  } catch (error) {
    if (signal?.aborted || isAbortError(error)) {
      throw error;
    }
    return null;
  } finally {
    signal?.removeEventListener("abort", onAbort);
    if (!finished) {
      void reader.cancel().catch(() => {});
    }
    try {
      reader.releaseLock();
    } catch {
      // Reader lock already released.
    }
  }
}

function defaultTranscribeHttpError(status: number): ChatTranscribeError {
  if (status === 401 || status === 403) {
    return new ChatTranscribeError(
      "You are not authorized to transcribe audio.",
      status,
      "unauthorized",
      false,
    );
  }
  if (status === 413) {
    return new ChatTranscribeError(
      "Audio payload exceeds the maximum allowed size.",
      status,
      "too_large",
      false,
    );
  }
  if (status === 415) {
    return new ChatTranscribeError(
      "Unsupported audio media type.",
      status,
      "unsupported_media_type",
      false,
    );
  }
  if (status === 429) {
    return new ChatTranscribeError(
      "The transcription service is busy right now. Please try again shortly.",
      status,
      "rate_limited",
      true,
    );
  }
  if (status === 504) {
    return new ChatTranscribeError(
      "The transcription request timed out. Please try again.",
      status,
      "timeout",
      true,
    );
  }
  if (status >= 500 && status <= 599) {
    return new ChatTranscribeError(
      "The transcription service is temporarily unavailable.",
      status,
      "unavailable",
      true,
    );
  }
  return new ChatTranscribeError(
    `Transcription request failed with status ${status}.`,
    status,
    "bad_request",
    false,
  );
}

async function readSanitizedErrorBody(
  response: Response,
  signal?: AbortSignal,
): Promise<{ code?: string; message?: string; retryable?: boolean } | null> {
  if (!isJsonContentType(response.headers.get("content-type"))) {
    void response.body?.cancel().catch(() => {});
    return null;
  }
  const rawText = await readBoundedText(response, MAX_ERROR_RESPONSE_BYTES, signal);
  if (rawText === null || rawText.trim().length === 0) {
    return null;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    return null;
  }
  if (isRecord(parsed) && isRecord(parsed.error)) {
    const err = parsed.error;
    return {
      ...(typeof err.code === "string" && err.code.trim().length > 0 ? { code: err.code } : {}),
      ...(typeof err.message === "string" && err.message.trim().length > 0
        ? { message: err.message }
        : {}),
      ...(typeof err.retryable === "boolean" ? { retryable: err.retryable } : {}),
    };
  }
  return null;
}

function isBasicAiSettingsSnapshot(value: unknown): value is AiSettingsSnapshot {
  if (!isRecord(value)) return false;
  return (
    (value.source === "override" || value.source === "defaults") &&
    (value.effective === null ||
      (isRecord(value.effective) &&
        typeof value.effective.provider === "string" &&
        typeof value.effective.model === "string")) &&
    (value.override === null ||
      (isRecord(value.override) &&
        typeof value.override.provider === "string" &&
        typeof value.override.model === "string")) &&
    Array.isArray(value.ladder) &&
    Array.isArray(value.providers) &&
    Array.isArray(value.catalog) &&
    Array.isArray(value.quickPicks) &&
    typeof value.updatedAt === "string"
  );
}

/**
 * Sends an audio payload to the Pelen Server speech-to-text transcription endpoint
 * (`POST {basePath}/chat/transcribe`) and validates the returned {@link ChatTranscriptionResult}.
 *
 * Pre-validates non-empty audio, allowed audio MIME type, safe filename, and optional `language` /
 * `prompt` hints before calling `fetch`. Supports both `multipart/form-data` (default) and raw
 * audio uploads (`mode: "raw"`).
 *
 * @param audio - Audio `Blob`, `File`, or `Uint8Array` to transcribe.
 * @param options - Endpoint URL or API Base, MIME type, hints, upload mode, headers, credentials,
 *   custom `fetch`, and abort signal.
 * @returns Resolves to the validated {@link ChatTranscriptionResult}.
 * @throws {@link ChatTranscribeError} Rejects when pre-validation fails (`status: 0`,
 *   `code: "bad_request"`, `retryable: false`), network transport fails (`status: 0`,
 *   `retryable: true`), the server responds with a non-`200` status, or the payload fails
 *   validation.
 * @remarks Isomorphic Web-standard Core helper using global `fetch`. Throws a `TypeError` when
 *   `options.url` is empty/whitespace-only or when `options.url` or `options.apiBase` contains `?`
 *   or `#`. Native `AbortError`s and rejections raised while `options.signal` is aborted propagate
 *   unchanged. Non-JSON error response bodies are never included in the thrown error message.
 * @example
 * ```ts
 * import { transcribeChatAudio } from "@pelen/kit/chat";
 *
 * declare const recording: Blob;
 *
 * const transcript = await transcribeChatAudio(recording, {
 *   apiBase: "/api",
 *   language: "en",
 * });
 * console.log(transcript.text);
 * ```
 */
export async function transcribeChatAudio(
  audio: ChatAudioInput,
  options?: TranscribeChatAudioOptions,
): Promise<ChatTranscriptionResult> {
  const endpoint =
    options?.url !== undefined
      ? resolveExplicitUrl(options.url)
      : chatTranscribeEndpoint(options?.apiBase);

  const isBytes = audio instanceof Uint8Array;
  const isBlob = typeof Blob !== "undefined" && audio instanceof Blob;
  if (!isBytes && !isBlob) {
    throw new ChatTranscribeError(
      "Audio payload must be a Blob, File, or Uint8Array.",
      0,
      "bad_request",
      false,
    );
  }

  const size = isBytes ? audio.byteLength : audio.size;
  if (!Number.isSafeInteger(size) || size <= 0) {
    throw new ChatTranscribeError("Audio payload must not be empty.", 0, "bad_request", false);
  }

  const rawMime = options?.mimeType ?? (isBlob ? audio.type : "");
  const mimeType = normalizeTranscriptionMimeType(rawMime);
  if (mimeType === null || !isAllowedTranscriptionMimeType(mimeType)) {
    throw new ChatTranscribeError("Unsupported audio media type.", 0, "bad_request", false);
  }

  const isFile = typeof File !== "undefined" && audio instanceof File;
  if (options?.filename !== undefined && !isValidAttachmentFilename(options.filename)) {
    throw new ChatTranscribeError("Invalid audio filename.", 0, "bad_request", false);
  }
  const filename = resolveTranscriptionFilename(
    options?.filename ?? (isFile ? audio.name : undefined),
    mimeType,
  );

  let language: string | undefined;
  if (options?.language !== undefined) {
    const trimmed = options.language.trim();
    if (trimmed.length > 0) {
      if (!isValidTranscriptionLanguage(trimmed)) {
        throw new ChatTranscribeError("Invalid language tag.", 0, "bad_request", false);
      }
      language = trimmed;
    }
  }

  let prompt: string | undefined;
  if (options?.prompt !== undefined) {
    const trimmed = options.prompt.trim();
    if (trimmed.length > MAX_TRANSCRIPTION_PROMPT_CHARS) {
      throw new ChatTranscribeError(
        "Transcription prompt exceeds maximum length.",
        0,
        "bad_request",
        false,
      );
    }
    if (trimmed.length > 0) {
      prompt = trimmed;
    }
  }

  const mode = options?.mode ?? "multipart";
  const headers = new Headers(options?.headers);
  let body: BodyInit;

  if (mode === "raw") {
    headers.set("content-type", mimeType);
    headers.set("x-pelen-filename", encodeURIComponent(filename));
    if (language !== undefined) {
      headers.set("x-pelen-language", language);
    }
    if (prompt !== undefined) {
      headers.set("x-pelen-prompt", encodeURIComponent(prompt));
    }
    body = isBytes ? new Uint8Array(audio) : audio;
  } else {
    headers.delete("content-type");
    const form = new FormData();
    const uploadBlob = isBytes
      ? new File([audio.slice()], filename, { type: mimeType })
      : new File([audio], filename, { type: mimeType });
    form.set("file", uploadBlob, filename);
    if (language !== undefined) {
      form.set("language", language);
    }
    if (prompt !== undefined) {
      form.set("prompt", prompt);
    }
    body = form;
  }

  const fetchFn = options?.fetch ?? globalThis.fetch;
  const init: RequestInit = {
    method: "POST",
    headers,
    body,
    credentials: options?.credentials ?? "same-origin",
  };
  if (options?.signal !== undefined) {
    init.signal = options.signal;
  }

  let response: Response;
  try {
    response = await fetchFn(endpoint, init);
  } catch (error) {
    if (options?.signal?.aborted || isAbortError(error)) {
      throw error;
    }
    throw new ChatTranscribeError(
      "Unable to reach the transcription service.",
      0,
      "network_error",
      true,
    );
  }

  if (response.status !== 200) {
    if (!response.ok) {
      const fallback = defaultTranscribeHttpError(response.status);
      const parsedError = await readSanitizedErrorBody(response, options?.signal);
      if (parsedError?.code !== undefined && parsedError.message !== undefined) {
        throw new ChatTranscribeError(
          parsedError.message,
          response.status,
          parsedError.code,
          parsedError.retryable ?? fallback.retryable,
        );
      }
      throw fallback;
    }
    void response.body?.cancel().catch(() => {});
    throw new ChatTranscribeError(
      `Unexpected transcription status ${response.status}.`,
      response.status,
      "bad_output",
      false,
    );
  }

  const rawText = await readBoundedText(response, MAX_RESPONSE_BYTES, options?.signal);
  if (rawText === null || rawText.trim().length === 0) {
    throw new ChatTranscribeError("Invalid transcription response.", response.status, "bad_output", false);
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    throw new ChatTranscribeError("Invalid transcription response.", response.status, "bad_output", false);
  }

  if (
    !isRecord(parsed) ||
    typeof parsed.text !== "string" ||
    !isRecord(parsed.route) ||
    typeof parsed.route.provider !== "string" ||
    parsed.route.provider.length === 0 ||
    typeof parsed.route.model !== "string" ||
    parsed.route.model.length === 0 ||
    (parsed.language !== undefined && typeof parsed.language !== "string") ||
    (parsed.durationSec !== undefined &&
      (typeof parsed.durationSec !== "number" ||
        !Number.isFinite(parsed.durationSec) ||
        parsed.durationSec < 0))
  ) {
    throw new ChatTranscribeError("Invalid transcription response.", response.status, "bad_output", false);
  }

  return {
    text: parsed.text,
    route: {
      provider: parsed.route.provider,
      model: parsed.route.model,
    },
    ...(parsed.language !== undefined ? { language: parsed.language } : {}),
    ...(parsed.durationSec !== undefined ? { durationSec: parsed.durationSec } : {}),
  };
}

/**
 * Creates a Fetch-based {@link AiVoiceSettingsClient} that saves (`PUT`) and resets (`DELETE`)
 * server-side voice transcription overrides via `PUT`/`DELETE {basePath}/ai/settings/voice`.
 *
 * @param options - Explicit endpoint URL, AI Settings endpoint, API Base, headers, credentials,
 *   and optional Fetch implementation.
 * @returns An {@link AiVoiceSettingsClient} resolving to updated {@link AiSettingsSnapshot} payloads.
 * @remarks Isomorphic Web-standard Core helper using global `fetch`. Throws a `TypeError` at
 *   creation when URL/API Base options are empty or contain `?` or `#`. Rejects with a sanitized
 *   `Error` on non-2xx responses or malformed payloads (never echoing non-JSON response bodies);
 *   native `AbortError`s propagate unchanged.
 * @example
 * ```ts
 * import { createVoiceSettingsClient } from "@pelen/kit/chat";
 *
 * const voice = createVoiceSettingsClient({ apiBase: "/api" });
 * const snapshot = await voice.save({ provider: "openai", model: "gpt-4o-mini-transcribe" });
 * console.log(snapshot.voiceSettings?.effective);
 * ```
 */
export function createVoiceSettingsClient(
  options: CreateVoiceSettingsClientOptions = {},
): AiVoiceSettingsClient {
  const endpoint =
    options.url !== undefined
      ? resolveExplicitUrl(options.url)
      : aiSettingsVoiceEndpoint(
          options.settingsEndpoint ?? chatEndpoints(options.apiBase).aiSettings,
        );
  const fetchFn = options.fetch ?? globalThis.fetch;
  const credentials = options.credentials ?? "same-origin";

  async function send(
    method: "PUT" | "DELETE",
    body?: AiVoiceOverride,
    signal?: AbortSignal,
  ): Promise<AiSettingsSnapshot> {
    const headers = new Headers(options.headers);
    headers.set("accept", "application/json");
    if (method === "PUT") {
      headers.set("content-type", "application/json");
    }

    const init: RequestInit = {
      method,
      cache: "no-store",
      headers,
      credentials,
      ...(method === "PUT" ? { body: JSON.stringify(body) } : {}),
      ...(signal !== undefined ? { signal } : {}),
    };

    const response = await fetchFn(endpoint, init);
    if (!response.ok) {
      const parsedError = await readSanitizedErrorBody(response, signal);
      throw new Error(
        parsedError?.message ?? `Failed to update voice settings (HTTP ${response.status}).`,
      );
    }

    const rawText = await readBoundedText(response, MAX_RESPONSE_BYTES, signal);
    if (rawText === null || rawText.trim().length === 0) {
      throw new Error("Invalid AI settings snapshot response.");
    }

    let payload: unknown;
    try {
      payload = JSON.parse(rawText);
    } catch {
      throw new Error("Invalid AI settings snapshot JSON response.");
    }

    if (!isBasicAiSettingsSnapshot(payload)) {
      throw new Error("Invalid AI settings snapshot payload.");
    }
    return payload;
  }

  return {
    async save(override: AiVoiceOverride, signal?: AbortSignal): Promise<AiSettingsSnapshot> {
      if (
        !isRecord(override) ||
        typeof override.provider !== "string" ||
        override.provider.trim().length === 0 ||
        typeof override.model !== "string" ||
        override.model.trim().length === 0
      ) {
        throw new Error("Voice override must include non-empty provider and model IDs.");
      }
      return send("PUT", { provider: override.provider, model: override.model }, signal);
    },

    reset(signal?: AbortSignal): Promise<AiSettingsSnapshot> {
      return send("DELETE", undefined, signal);
    },
  };
}

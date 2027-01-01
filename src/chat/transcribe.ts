/**
 * Isomorphic browser/edge client helpers for `POST {basePath}/chat/transcribe`.
 *
 * Web-standard Core module with zero Node built-ins or external dependencies.
 *
 * @module
 */

import { isValidAttachmentFilename } from "./attachment-policy.js";
import { chatTranscribeEndpoint } from "./endpoints.js";
import { isAbortError, isRecord, readBoundedText, readErrorBody } from "./http-internal.js";
import type { ChatTranscriptionResult } from "./protocol.js";
import {
  MAX_TRANSCRIPTION_PROMPT_CHARS,
  isAllowedTranscriptionMimeType,
  isValidTranscriptionLanguage,
  normalizeTranscriptionMimeType,
  resolveTranscriptionFilename,
} from "./transcribe-policy.js";

const MAX_RESPONSE_BYTES = 262_144;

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
      const parsedError = await readErrorBody(response, options?.signal);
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

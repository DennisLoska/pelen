/**
 * Fetch-standard speech-to-text transcription handler (`POST {basePath}/chat/transcribe`).
 *
 * Accepts either `multipart/form-data` (with a `file` or `audio` part plus optional `language`
 * and `prompt` fields) or a raw audio body (`Content-Type: audio/*` with optional `X-Pelen-*`
 * headers). Enforces Origin Guard, `authorize`, `Content-Encoding`, MIME allowlist, declared and
 * streamed byte caps, and uniform sanitized `{ error: { code, message, retryable } }` responses.
 *
 * Web-standard Core module with zero Node built-ins or globals.
 *
 * @module
 */

import { PelenError, RoutesExhaustedError } from "../../ai/errors.js";
import type { AttemptFailure, SpeechTranscriber, TranscriptionRoute } from "../../ai/types.js";
import { isValidAttachmentFilename } from "../attachment-policy.js";
import type { ChatErrorCode, ChatTranscriptionResult } from "../protocol.js";
import {
  ALLOWED_TRANSCRIPTION_MIME_TYPES,
  DEFAULT_MAX_TRANSCRIBE_BYTES,
  MAX_TRANSCRIPTION_PROMPT_CHARS,
  isAllowedTranscriptionMimeType,
  isValidTranscriptionLanguage,
  normalizeTranscriptionMimeType,
  resolveTranscriptionFilename,
} from "../transcribe-policy.js";
import { readAttachmentBytes } from "./attachment-bytes.js";
import { SAFE_CHAT_ERROR_MESSAGES } from "./error-map.js";
import {
  cancelBodyQuietly,
  declaredBodyLength,
  hasEncodedBody,
  isPrintableAscii,
  jsonResponse,
  requestCancelled,
} from "./http-internal.js";
import { createOriginGuard, CROSS_ORIGIN_MESSAGE, normalizeAllowedOrigins } from "./origin-guard.js";

type MaybePromise<T> = T | Promise<T>;

const MAX_ENCODED_HEADER_LEN = 1_024;
const MAX_ENCODED_PROMPT_HEADER_LEN = 8_192;

/**
 * Extra byte allowance above `maxBytes` for `multipart/form-data` framing, boundaries, and
 * text fields (`language`, `prompt`).
 * @internal
 */
export const MULTIPART_TRANSCRIBE_OVERHEAD_BYTES = 65_536;

const HANDLER_MESSAGES = {
  methodNotAllowed: "Method not allowed.",
  crossOrigin: CROSS_ORIGIN_MESSAGE,
  unauthorized: "Unauthorized.",
  unsupportedEncoding: "Unsupported Content-Encoding for audio transcription.",
  unsupportedMediaType: "Unsupported audio media type.",
  emptyBody: "Audio payload must not be empty.",
  tooLarge: "Audio payload exceeds the maximum allowed size.",
  invalidMultipart: "Invalid multipart audio transcription request.",
  invalidFilename: "Invalid audio filename.",
  invalidLanguage: "Invalid transcription language tag.",
  invalidPrompt: "Invalid transcription prompt.",
  cancelled: "Request cancelled.",
  rateLimited: "The transcription service is busy right now. Please try again shortly.",
  timeout: "The transcription request timed out. Please try again.",
  unavailable: "The transcription service is temporarily unavailable. Please try again.",
  badOutput: "The transcription service returned an unexpected response. Please try again.",
  unsupportedProvider: "The selected provider does not support speech-to-text transcription.",
  badRequest: "The audio transcription request could not be processed.",
  internal: SAFE_CHAT_ERROR_MESSAGES.internal,
} as const;

/**
 * Options for {@link createChatTranscribeHandler}.
 *
 * @typeParam Ctx - Request context resolved by `authorize`.
 */
export interface CreateChatTranscribeHandlerOptions<Ctx = undefined> {
  /** Router or {@link SpeechTranscriber} that executes speech-to-text transcription. */
  transcriber: SpeechTranscriber;
  /**
   * Resolves the request context; return `null` or `undefined` to reject with 401, or return/throw
   * a `Response` to send a custom auth response with `cache-control: no-store`.
   * @default undefined
   * Every request is authorized with an `undefined` context.
   */
  authorize?: (request: Request) => MaybePromise<Ctx | Response | null | undefined>;
  /**
   * Maximum accepted audio payload size in bytes (a positive safe integer).
   * @default 10_485_760
   */
  maxBytes?: number;
  /**
   * Replacement allowlist of accepted audio MIME types.
   * @default ALLOWED_TRANSCRIPTION_MIME_TYPES
   */
  allowedMimeTypes?: readonly string[];
  /**
   * Resolves an explicit transcription route for the request principal (for example from a
   * persisted voice override). Return `null` or `undefined` to use the transcriber's default ladder.
   * @default undefined
   */
  route?: (ctx: Ctx) => MaybePromise<TranscriptionRoute | null | undefined>;
  /**
   * Resolves the principal's transcription ladder, used with Fallback when `route` pins nothing (for
   * example from `service.capabilities.resolveRoutes(ctx, "transcription")`). Return `null` or
   * `undefined` to use the transcriber's default ladder.
   * @default undefined
   */
  routes?: (ctx: Ctx) => MaybePromise<readonly TranscriptionRoute[] | null | undefined>;
  /**
   * Default Deadline in milliseconds forwarded to `transcriber.transcribe()`.
   * @default undefined
   */
  timeoutMs?: number;
  /**
   * Extra exact `http(s)://host[:port]` browser origins accepted by the built-in Origin Guard on
   * `POST` requests.
   * @default []
   * Allows same-origin requests only.
   */
  allowedOrigins?: readonly string[];
  /**
   * Receives raw (unsanitized) authorization, stream, and upstream transcription errors for
   * server-side logging. Confirmed client cancellations (499) and request validation rejections
   * bypass `onError`. Throws from `onError` are swallowed.
   * @default undefined
   */
  onError?: (error: unknown, ctx: Ctx | undefined) => void;
}

/** Fetch-standard speech-to-text handler (`POST {basePath}/chat/transcribe`). */
export type ChatTranscribeHandler = (request: Request) => Promise<Response>;

/** @internal Parameters for {@link handleAuthorizedTranscribeRequest}. */
export interface AuthorizedTranscribeRequest<Ctx = undefined> {
  readonly transcriber: SpeechTranscriber;
  readonly ctx: Ctx;
  readonly request: Request;
  readonly maxBytes: number;
  readonly allowedMimeTypes?: readonly string[];
  readonly route?: (ctx: Ctx) => MaybePromise<TranscriptionRoute | null | undefined>;
  readonly routes?: (ctx: Ctx) => MaybePromise<readonly TranscriptionRoute[] | null | undefined>;
  readonly timeoutMs?: number;
  readonly onError?: (error: unknown, ctx: Ctx | undefined) => void;
}

function reportError<Ctx>(
  onError: ((error: unknown, ctx: Ctx | undefined) => void) | undefined,
  error: unknown,
  ctx: Ctx | undefined,
): void {
  if (onError === undefined) return;
  try {
    const result: unknown = onError(error, ctx);
    if (typeof (result as PromiseLike<unknown> | null | undefined)?.then === "function") {
      (result as PromiseLike<unknown>).then(undefined, () => undefined);
    }
  } catch {
    // A failing logger must never break the response.
  }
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

function nosniffJson(status: number, body: unknown, headers?: HeadersInit): Response {
  const h = new Headers(headers);
  h.set("x-content-type-options", "nosniff");
  return jsonResponse(status, body, h);
}

function errorResponse(
  status: number,
  code: ChatErrorCode,
  message: string,
  options: { retryable?: boolean; headers?: HeadersInit } = {},
): Response {
  return nosniffJson(
    status,
    {
      error: {
        code,
        message,
        retryable: options.retryable === true,
      },
    },
    options.headers,
  );
}

/** Like `requestCancelled`, and also accepts the Router's own `aborted` error. */
function transcriptionCancelled(request: Request, error: unknown): boolean {
  return (
    requestCancelled(request, error) ||
    (request.signal.aborted && error instanceof PelenError && error.code === "aborted")
  );
}

function decodeEncodedHeader(raw: string | null, maxLen: number): string | null | undefined {
  if (raw === null) return undefined;
  if (raw.length === 0 || raw.length > maxLen || !isPrintableAscii(raw)) {
    return null;
  }
  try {
    return decodeURIComponent(raw);
  } catch {
    return null;
  }
}

function isRateLimitAttempt(attempt: AttemptFailure): boolean {
  return attempt.outcome === "failed"
    ? attempt.code === "rate_limited"
    : attempt.reason === "cooldown";
}

function isUnsupportedAttempt(attempt: AttemptFailure): boolean {
  return attempt.outcome === "failed" && attempt.code === "unsupported_capability";
}

function mapTranscriptionError(err: unknown): {
  status: number;
  code: ChatErrorCode;
  message: string;
  retryable: boolean;
} {
  if (err instanceof RoutesExhaustedError) {
    const attempts = err.attempts;
    if (attempts.length > 0 && attempts.every(isUnsupportedAttempt)) {
      return {
        status: 400,
        code: "bad_request",
        message: HANDLER_MESSAGES.unsupportedProvider,
        retryable: false,
      };
    }
    if (attempts.length > 0 && attempts.every(isRateLimitAttempt)) {
      return {
        status: 429,
        code: "rate_limited",
        message: HANDLER_MESSAGES.rateLimited,
        retryable: true,
      };
    }
    return {
      status: 503,
      code: "unavailable",
      message: HANDLER_MESSAGES.unavailable,
      retryable: true,
    };
  }
  if (err instanceof PelenError) {
    if (err.status === 401 || err.status === 403 || err.code === "auth") {
      return {
        status: 503,
        code: "unavailable",
        message: HANDLER_MESSAGES.unavailable,
        retryable: true,
      };
    }
    switch (err.code) {
      case "rate_limited":
        return {
          status: 429,
          code: "rate_limited",
          message: HANDLER_MESSAGES.rateLimited,
          retryable: true,
        };
      case "timeout":
        return {
          status: 504,
          code: "timeout",
          message: HANDLER_MESSAGES.timeout,
          retryable: true,
        };
      case "provider_unavailable":
      case "aborted":
        return {
          status: 503,
          code: "unavailable",
          message: HANDLER_MESSAGES.unavailable,
          retryable: true,
        };
      case "invalid_output":
        return {
          status: 502,
          code: "bad_output",
          message: HANDLER_MESSAGES.badOutput,
          retryable: true,
        };
      case "unsupported_capability":
        return {
          status: 400,
          code: "bad_request",
          message: HANDLER_MESSAGES.unsupportedProvider,
          retryable: false,
        };
      case "invalid_request":
      case "policy":
      case "model_not_allowed":
      case "route_unresolved":
        return {
          status: 400,
          code: "bad_request",
          message: HANDLER_MESSAGES.badRequest,
          retryable: false,
        };
      case "configuration":
      case "internal":
      default:
        return {
          status: 500,
          code: "internal",
          message: HANDLER_MESSAGES.internal,
          retryable: false,
        };
    }
  }
  return {
    status: 500,
    code: "internal",
    message: HANDLER_MESSAGES.internal,
    retryable: false,
  };
}

interface ParsedAudioPayload {
  readonly audio: Uint8Array;
  readonly mimeType: string;
  readonly filename: string;
  readonly language?: string;
  readonly prompt?: string;
}

function parseContentLength(request: Request, maxAllowed: number): number | undefined | Response {
  const declared = declaredBodyLength(request, maxAllowed);
  if (typeof declared !== "string") return declared;
  cancelBodyQuietly(request);
  return declared === "empty"
    ? errorResponse(400, "bad_request", HANDLER_MESSAGES.emptyBody)
    : errorResponse(413, "bad_request", HANDLER_MESSAGES.tooLarge);
}

async function parseMultipartAudio(
  request: Request,
  rawContentType: string,
  maxBytes: number,
  allowedMimeTypes: readonly string[] | undefined,
  onError: ((error: unknown) => void) | undefined,
): Promise<ParsedAudioPayload | Response> {
  const maxRequestBytes = maxBytes + MULTIPART_TRANSCRIBE_OVERHEAD_BYTES;
  const declared = parseContentLength(request, maxRequestBytes);
  if (declared instanceof Response) return declared;
  if (request.body === null) {
    return errorResponse(400, "bad_request", HANDLER_MESSAGES.emptyBody);
  }

  let rawBytes: Uint8Array;
  try {
    rawBytes = await readAttachmentBytes(request.body, maxRequestBytes, request.signal, declared);
  } catch (error) {
    if (error instanceof RangeError) {
      return errorResponse(413, "bad_request", HANDLER_MESSAGES.tooLarge);
    }
    if (transcriptionCancelled(request, error)) {
      return errorResponse(499, "bad_request", HANDLER_MESSAGES.cancelled);
    }
    onError?.(error);
    return errorResponse(400, "bad_request", HANDLER_MESSAGES.invalidMultipart);
  }

  if (rawBytes.byteLength === 0) {
    return errorResponse(400, "bad_request", HANDLER_MESSAGES.emptyBody);
  }

  let form: FormData;
  try {
    form = await new Response(new Uint8Array(rawBytes), {
      headers: { "content-type": rawContentType },
    }).formData();
  } catch {
    return errorResponse(400, "bad_request", HANDLER_MESSAGES.invalidMultipart);
  }

  const fileEntry = form.get("file") ?? form.get("audio");
  if (typeof Blob === "undefined" || !(fileEntry instanceof Blob)) {
    return errorResponse(400, "bad_request", HANDLER_MESSAGES.invalidMultipart);
  }
  if (fileEntry.size <= 0) {
    return errorResponse(400, "bad_request", HANDLER_MESSAGES.emptyBody);
  }
  if (fileEntry.size > maxBytes) {
    return errorResponse(413, "bad_request", HANDLER_MESSAGES.tooLarge);
  }

  const mimeType = normalizeTranscriptionMimeType(fileEntry.type);
  if (mimeType === null || !isAllowedTranscriptionMimeType(mimeType, allowedMimeTypes)) {
    return errorResponse(415, "bad_request", HANDLER_MESSAGES.unsupportedMediaType);
  }

  let language: string | undefined;
  const rawLang = form.get("language");
  if (rawLang !== null) {
    if (typeof rawLang !== "string") {
      return errorResponse(400, "bad_request", HANDLER_MESSAGES.invalidLanguage);
    }
    const trimmed = rawLang.trim();
    if (trimmed.length > 0) {
      if (!isValidTranscriptionLanguage(trimmed)) {
        return errorResponse(400, "bad_request", HANDLER_MESSAGES.invalidLanguage);
      }
      language = trimmed;
    }
  }

  let prompt: string | undefined;
  const rawPrompt = form.get("prompt");
  if (rawPrompt !== null) {
    if (typeof rawPrompt !== "string") {
      return errorResponse(400, "bad_request", HANDLER_MESSAGES.invalidPrompt);
    }
    const trimmed = rawPrompt.trim();
    if (trimmed.length > MAX_TRANSCRIPTION_PROMPT_CHARS) {
      return errorResponse(400, "bad_request", HANDLER_MESSAGES.invalidPrompt);
    }
    if (trimmed.length > 0) {
      prompt = trimmed;
    }
  }

  const candidateName = typeof File !== "undefined" && fileEntry instanceof File ? fileEntry.name : undefined;
  const filename = resolveTranscriptionFilename(candidateName, mimeType);
  const audio = new Uint8Array(await fileEntry.arrayBuffer());
  if (audio.byteLength === 0) {
    return errorResponse(400, "bad_request", HANDLER_MESSAGES.emptyBody);
  }
  if (audio.byteLength > maxBytes) {
    return errorResponse(413, "bad_request", HANDLER_MESSAGES.tooLarge);
  }

  return {
    audio,
    mimeType,
    filename,
    ...(language !== undefined ? { language } : {}),
    ...(prompt !== undefined ? { prompt } : {}),
  };
}

async function parseRawAudio(
  request: Request,
  mimeType: string,
  maxBytes: number,
  onError: ((error: unknown) => void) | undefined,
): Promise<ParsedAudioPayload | Response> {
  const decodedFilename = decodeEncodedHeader(
    request.headers.get("x-pelen-filename"),
    MAX_ENCODED_HEADER_LEN,
  );
  if (decodedFilename === null || (decodedFilename !== undefined && !isValidAttachmentFilename(decodedFilename))) {
    cancelBodyQuietly(request);
    return errorResponse(400, "bad_request", HANDLER_MESSAGES.invalidFilename);
  }

  const rawLanguage = request.headers.get("x-pelen-language");
  let language: string | undefined;
  if (rawLanguage !== null) {
    const trimmed = rawLanguage.trim();
    if (trimmed.length > 0) {
      if (!isValidTranscriptionLanguage(trimmed)) {
        cancelBodyQuietly(request);
        return errorResponse(400, "bad_request", HANDLER_MESSAGES.invalidLanguage);
      }
      language = trimmed;
    }
  }

  const decodedPrompt = decodeEncodedHeader(
    request.headers.get("x-pelen-prompt"),
    MAX_ENCODED_PROMPT_HEADER_LEN,
  );
  let prompt: string | undefined;
  if (decodedPrompt === null) {
    cancelBodyQuietly(request);
    return errorResponse(400, "bad_request", HANDLER_MESSAGES.invalidPrompt);
  }
  if (decodedPrompt !== undefined) {
    const trimmed = decodedPrompt.trim();
    if (trimmed.length > MAX_TRANSCRIPTION_PROMPT_CHARS) {
      cancelBodyQuietly(request);
      return errorResponse(400, "bad_request", HANDLER_MESSAGES.invalidPrompt);
    }
    if (trimmed.length > 0) {
      prompt = trimmed;
    }
  }

  const declared = parseContentLength(request, maxBytes);
  if (declared instanceof Response) return declared;
  if (request.body === null) {
    return errorResponse(400, "bad_request", HANDLER_MESSAGES.emptyBody);
  }

  let audio: Uint8Array;
  try {
    audio = await readAttachmentBytes(request.body, maxBytes, request.signal, declared);
  } catch (error) {
    if (error instanceof RangeError) {
      return errorResponse(413, "bad_request", HANDLER_MESSAGES.tooLarge);
    }
    if (transcriptionCancelled(request, error)) {
      return errorResponse(499, "bad_request", HANDLER_MESSAGES.cancelled);
    }
    onError?.(error);
    return errorResponse(500, "internal", HANDLER_MESSAGES.internal);
  }

  if (audio.byteLength === 0) {
    return errorResponse(400, "bad_request", HANDLER_MESSAGES.emptyBody);
  }

  const filename = resolveTranscriptionFilename(decodedFilename, mimeType);
  return {
    audio,
    mimeType,
    filename,
    ...(language !== undefined ? { language } : {}),
    ...(prompt !== undefined ? { prompt } : {}),
  };
}

/**
 * Executes an already-authorized transcription request.
 *
 * Shared by standalone {@link createChatTranscribeHandler} and Pelen Server `chatFeature` so
 * authorization and the Origin Guard never run twice.
 *
 * @internal
 */
export async function handleAuthorizedTranscribeRequest<Ctx = undefined>(
  input: AuthorizedTranscribeRequest<Ctx>,
): Promise<Response> {
  const { transcriber, ctx, request, maxBytes, allowedMimeTypes, route, routes, timeoutMs, onError } = input;
  const report = (err: unknown): void => reportError(onError, err, ctx);

  if (request.signal.aborted) {
    cancelBodyQuietly(request);
    return errorResponse(499, "bad_request", HANDLER_MESSAGES.cancelled);
  }

  if (hasEncodedBody(request)) {
    cancelBodyQuietly(request);
    return errorResponse(415, "bad_request", HANDLER_MESSAGES.unsupportedEncoding);
  }

  const rawContentType = request.headers.get("content-type");
  if (rawContentType === null || rawContentType.trim().length === 0) {
    cancelBodyQuietly(request);
    return errorResponse(415, "bad_request", HANDLER_MESSAGES.unsupportedMediaType);
  }

  const essence = rawContentType.split(";", 1)[0]!.trim().toLowerCase();
  let parsed: ParsedAudioPayload | Response;
  if (essence === "multipart/form-data") {
    parsed = await parseMultipartAudio(request, rawContentType, maxBytes, allowedMimeTypes, report);
  } else {
    const mimeType = normalizeTranscriptionMimeType(rawContentType);
    if (mimeType === null || !isAllowedTranscriptionMimeType(mimeType, allowedMimeTypes)) {
      cancelBodyQuietly(request);
      return errorResponse(415, "bad_request", HANDLER_MESSAGES.unsupportedMediaType);
    }
    parsed = await parseRawAudio(request, mimeType, maxBytes, report);
  }

  if (parsed instanceof Response) {
    return parsed;
  }

  if (request.signal.aborted) {
    return errorResponse(499, "bad_request", HANDLER_MESSAGES.cancelled);
  }

  let resolvedRoute: TranscriptionRoute | null | undefined;
  let resolvedRoutes: readonly TranscriptionRoute[] | null | undefined;
  try {
    resolvedRoute = await route?.(ctx);
    if (resolvedRoute === undefined || resolvedRoute === null) resolvedRoutes = await routes?.(ctx);
  } catch (error) {
    if (transcriptionCancelled(request, error)) {
      return errorResponse(499, "bad_request", HANDLER_MESSAGES.cancelled);
    }
    report(error);
    return errorResponse(500, "internal", HANDLER_MESSAGES.internal);
  }

  if (request.signal.aborted) {
    return errorResponse(499, "bad_request", HANDLER_MESSAGES.cancelled);
  }

  try {
    const result = await transcriber.transcribe({
      audio: parsed.audio,
      mimeType: parsed.mimeType,
      filename: parsed.filename,
      ...(parsed.language !== undefined ? { language: parsed.language } : {}),
      ...(parsed.prompt !== undefined ? { prompt: parsed.prompt } : {}),
      ...(resolvedRoute !== undefined && resolvedRoute !== null
        ? { provider: resolvedRoute.provider, model: resolvedRoute.model }
        : {}),
      ...(resolvedRoutes !== undefined && resolvedRoutes !== null ? { routes: resolvedRoutes } : {}),
      ...(timeoutMs !== undefined ? { timeoutMs } : {}),
      signal: request.signal,
    });

    if (request.signal.aborted) {
      return errorResponse(499, "bad_request", HANDLER_MESSAGES.cancelled);
    }

    const payload: ChatTranscriptionResult = {
      text: result.text,
      route: { provider: result.route.provider, model: result.route.model },
      ...(result.language !== undefined ? { language: result.language } : {}),
      ...(result.durationSec !== undefined ? { durationSec: result.durationSec } : {}),
    };
    return nosniffJson(200, payload);
  } catch (error) {
    if (transcriptionCancelled(request, error)) {
      return errorResponse(499, "bad_request", HANDLER_MESSAGES.cancelled);
    }
    report(error);
    const mapped = mapTranscriptionError(error);
    return errorResponse(mapped.status, mapped.code, mapped.message, {
      retryable: mapped.retryable,
    });
  }
}

/**
 * Validates transcription size cap and MIME allowlist options shared by standalone handlers and
 * Pelen Server features.
 * @internal
 */
export function validateTranscribeLimits(options: {
  maxBytes?: unknown;
  allowedMimeTypes?: unknown;
  timeoutMs?: unknown;
}): { maxBytes: number; allowedMimeTypes?: readonly string[]; timeoutMs?: number } {
  const maxBytes = options.maxBytes ?? DEFAULT_MAX_TRANSCRIBE_BYTES;
  if (typeof maxBytes !== "number" || !Number.isSafeInteger(maxBytes) || maxBytes <= 0) {
    throw new TypeError("maxBytes must be a positive safe integer.");
  }
  let allowedMimeTypes: readonly string[] | undefined;
  if (options.allowedMimeTypes !== undefined) {
    if (
      !Array.isArray(options.allowedMimeTypes) ||
      options.allowedMimeTypes.length === 0 ||
      !options.allowedMimeTypes.every((entry) => typeof entry === "string" && normalizeTranscriptionMimeType(entry) !== null)
    ) {
      throw new TypeError("allowedMimeTypes must be a non-empty array of valid audio MIME types.");
    }
    allowedMimeTypes = Object.freeze(
      options.allowedMimeTypes.map((entry) => normalizeTranscriptionMimeType(entry)!),
    );
  }
  let timeoutMs: number | undefined;
  if (options.timeoutMs !== undefined) {
    if (typeof options.timeoutMs !== "number" || !Number.isFinite(options.timeoutMs) || options.timeoutMs <= 0) {
      throw new TypeError("timeoutMs must be a positive finite number.");
    }
    timeoutMs = options.timeoutMs;
  }
  return {
    maxBytes,
    ...(allowedMimeTypes !== undefined ? { allowedMimeTypes } : {}),
    ...(timeoutMs !== undefined ? { timeoutMs } : {}),
  };
}

/**
 * Creates a Fetch-standard handler for `POST {basePath}/chat/transcribe`.
 *
 * Accepts `multipart/form-data` (with a `file` or `audio` part and optional `language` / `prompt`
 * fields) or raw audio bytes (`Content-Type: audio/*` with optional `X-Pelen-Filename`,
 * `X-Pelen-Language`, and `X-Pelen-Prompt` headers). Enforces the built-in Origin Guard,
 * `authorize`, audio MIME validation, declared and streamed byte caps, and uniform sanitized
 * `{ error: { code, message, retryable } }` JSON errors with `cache-control: no-store`.
 *
 * @typeParam Ctx - Request context resolved by `authorize`.
 * @param options - Transcriber, authorization, size/MIME limits, route override, Origin Guard, and error hook.
 * @returns A {@link ChatTranscribeHandler}.
 * @remarks Server-only. Throws a `TypeError` at construction when `transcriber` lacks a callable
 * `transcribe`, or when `maxBytes`, `allowedMimeTypes`, `timeoutMs`, `allowedOrigins`, `authorize`,
 * `route`, `routes`, or `onError` are invalid. Never forwards raw provider error bodies or credentials to clients.
 * @example
 * ```ts
 * import { openai, pelen } from "@pelen/kit/ai";
 * import { createChatTranscribeHandler } from "@pelen/kit/chat/server";
 *
 * const router = pelen({ providers: [openai({ defaultModel: "gpt-6-luna" })] });
 * export const transcribe = createChatTranscribeHandler({
 *   transcriber: router,
 *   maxBytes: 10_485_760,
 * });
 * ```
 */
export function createChatTranscribeHandler<Ctx = undefined>(
  options: CreateChatTranscribeHandlerOptions<Ctx>,
): ChatTranscribeHandler {
  if (options === null || typeof options !== "object" || Array.isArray(options)) {
    throw new TypeError("createChatTranscribeHandler requires an options object.");
  }
  if (typeof options.transcriber?.transcribe !== "function") {
    throw new TypeError("createChatTranscribeHandler requires a transcriber with a transcribe() method.");
  }
  if (options.authorize !== undefined && typeof options.authorize !== "function") {
    throw new TypeError("createChatTranscribeHandler: authorize must be a function.");
  }
  if (options.route !== undefined && typeof options.route !== "function") {
    throw new TypeError("createChatTranscribeHandler: route must be a function.");
  }
  if (options.routes !== undefined && typeof options.routes !== "function") {
    throw new TypeError("createChatTranscribeHandler: routes must be a function.");
  }
  if (options.onError !== undefined && typeof options.onError !== "function") {
    throw new TypeError("createChatTranscribeHandler: onError must be a function.");
  }
  if (options.allowedOrigins !== undefined) {
    normalizeAllowedOrigins(options.allowedOrigins);
  }
  const { maxBytes, allowedMimeTypes, timeoutMs } = validateTranscribeLimits(options);
  const originGuard = createOriginGuard(
    options.allowedOrigins !== undefined ? { allowedOrigins: options.allowedOrigins } : undefined,
  );
  const { transcriber, authorize, route, routes, onError } = options;

  return async (request: Request): Promise<Response> => {
    if (request.signal.aborted) {
      cancelBodyQuietly(request);
      return errorResponse(499, "bad_request", HANDLER_MESSAGES.cancelled);
    }

    if (request.method.toUpperCase() !== "POST") {
      cancelBodyQuietly(request);
      return errorResponse(405, "bad_request", HANDLER_MESSAGES.methodNotAllowed, {
        headers: { allow: "POST" },
      });
    }

    if (!originGuard(request)) {
      cancelBodyQuietly(request);
      return errorResponse(403, "unauthorized", HANDLER_MESSAGES.crossOrigin);
    }

    let ctx = undefined as Ctx;
    if (authorize !== undefined) {
      try {
        const verdict = await authorize(request);
        if (verdict instanceof Response) {
          cancelBodyQuietly(request);
          return withNoStore(verdict);
        }
        if (verdict === null || verdict === undefined) {
          cancelBodyQuietly(request);
          return errorResponse(401, "unauthorized", HANDLER_MESSAGES.unauthorized);
        }
        ctx = verdict;
      } catch (error) {
        cancelBodyQuietly(request);
        if (error instanceof Response) {
          return withNoStore(error);
        }
        if (transcriptionCancelled(request, error)) {
          return errorResponse(499, "bad_request", HANDLER_MESSAGES.cancelled);
        }
        reportError(onError, error, undefined);
        return errorResponse(500, "internal", HANDLER_MESSAGES.internal);
      }
    }

    return handleAuthorizedTranscribeRequest({
      transcriber,
      ctx,
      request,
      maxBytes,
      ...(allowedMimeTypes !== undefined ? { allowedMimeTypes } : {}),
      ...(route !== undefined ? { route } : {}),
      ...(routes !== undefined ? { routes } : {}),
      ...(timeoutMs !== undefined ? { timeoutMs } : {}),
      ...(onError !== undefined ? { onError } : {}),
    });
  };
}

export { ALLOWED_TRANSCRIPTION_MIME_TYPES };

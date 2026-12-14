import { PelenError, RoutesExhaustedError } from "../../ai/errors.js";
import type { AttemptFailure, ErrorCode } from "../../ai/types.js";
import { CHAT_ERROR_CODES, type ChatErrorCode } from "../protocol.js";

/** A client-safe error payload. Never contains provider bodies, keys, or raw messages. */
export interface SafeChatError {
  /** Client-facing error category. */
  code: ChatErrorCode;
  /** Fixed, end-user-safe message (at most 500 characters). */
  message: string;
  /** Whether the client may retry the same request. */
  retryable: boolean;
}

/** Fixed end-user messages for each chat error code, used by {@link toChatError} and {@link sanitizeChatError}. */
export const SAFE_CHAT_ERROR_MESSAGES: Readonly<Record<ChatErrorCode, string>> = Object.freeze({
  rate_limited: "The AI service is busy right now. Please try again shortly.",
  timeout: "The AI service took too long to respond. Please try again.",
  unavailable: "The AI service is temporarily unavailable. Please try again.",
  bad_output: "The AI service returned an unexpected response. Please try again.",
  bad_request: "The chat request could not be processed.",
  unauthorized: "You are not authorized to use this chat.",
  internal: "Something went wrong. Please try again.",
});

const RETRYABLE: Readonly<Record<ChatErrorCode, boolean>> = {
  rate_limited: true,
  timeout: true,
  unavailable: true,
  bad_output: true,
  bad_request: false,
  unauthorized: false,
  internal: false,
};

const AI_CODE_MAP: Readonly<Record<ErrorCode, ChatErrorCode>> = {
  rate_limited: "rate_limited",
  provider_unavailable: "unavailable",
  timeout: "timeout",
  aborted: "unavailable",
  // Provider credentials are a server concern; never tell the end user they are unauthorized.
  auth: "unavailable",
  policy: "bad_request",
  invalid_request: "bad_request",
  unsupported_capability: "bad_request",
  model_not_allowed: "bad_request",
  route_unresolved: "bad_request",
  invalid_output: "bad_output",
  routes_exhausted: "unavailable",
  configuration: "internal",
  internal: "internal",
};

const MAX_MESSAGE_CHARS = 500;
const CHAT_ERROR_CODE_SET: ReadonlySet<string> = new Set(CHAT_ERROR_CODES);
const UNSUPPORTED_CAPABILITY_MESSAGE =
  "The selected model cannot process this attachment format. Choose a compatible model or start a message without it.";

function safe(code: ChatErrorCode): SafeChatError {
  return { code, message: SAFE_CHAT_ERROR_MESSAGES[code], retryable: RETRYABLE[code] };
}

function unsupportedCapabilityError(): SafeChatError {
  return {
    code: "bad_request",
    message: UNSUPPORTED_CAPABILITY_MESSAGE,
    retryable: false,
  };
}

function isRateLimitAttempt(attempt: AttemptFailure): boolean {
  return attempt.outcome === "failed"
    ? attempt.code === "rate_limited"
    : attempt.reason === "cooldown";
}

function isUnsupportedCapabilityAttempt(attempt: AttemptFailure): boolean {
  return attempt.outcome === "failed" && attempt.code === "unsupported_capability";
}

function hasName(err: unknown, name: string): boolean {
  return typeof err === "object" && err !== null && (err as { name?: unknown }).name === name;
}

/**
 * Maps any thrown value to a fixed, client-safe chat error.
 *
 * Only error classes, codes and HTTP statuses are inspected; `message` and `cause` are never read
 * into the output. A {@link RoutesExhaustedError} whose every attempt was rate-limited or on
 * Cooldown maps to `"rate_limited"`; a direct `"unsupported_capability"` failure or a
 * {@link RoutesExhaustedError} whose every attempt failed with `"unsupported_capability"` maps to
 * a non-retryable `"bad_request"` with a fixed attachment-format message; provider auth failures
 * map to `"unavailable"` so end users are never told they are unauthorized; unknown values map to
 * `"internal"`.
 *
 * @param err - Any thrown or rejected value.
 * @returns A {@link SafeChatError} with a fixed client-safe message.
 * @example
 * ```ts
 * import { toChatError } from "@pelen/kit/chat/server";
 * import type { Router } from "@pelen/kit/ai";
 *
 * declare const router: Router;
 *
 * try {
 *   await router.complete({ messages: [{ role: "user", content: "Hello!" }] });
 * } catch (err) {
 *   const safe = toChatError(err);
 *   console.log(safe.code, safe.retryable);
 * }
 * ```
 */
export function toChatError(err: unknown): SafeChatError {
  if (err instanceof RoutesExhaustedError) {
    const attempts = err.attempts;
    if (attempts.length > 0 && attempts.every(isUnsupportedCapabilityAttempt)) {
      return unsupportedCapabilityError();
    }
    return attempts.length > 0 && attempts.every(isRateLimitAttempt)
      ? safe("rate_limited")
      : safe("unavailable");
  }
  if (err instanceof PelenError) {
    if (err.status === 401 || err.status === 403) {
      return safe("unavailable");
    }
    if (err.code === "unsupported_capability") {
      return unsupportedCapabilityError();
    }
    return safe(AI_CODE_MAP[err.code] ?? "internal");
  }
  if (hasName(err, "TimeoutError")) {
    return safe("timeout");
  }
  return safe("internal");
}

/**
 * Validates a (possibly custom-mapped) chat error before it is sent to a client.
 *
 * Unknown codes become `"internal"`, empty or non-string messages fall back to
 * {@link SAFE_CHAT_ERROR_MESSAGES}, messages are truncated to 500 characters, and a missing
 * `retryable` uses the code's default.
 *
 * @param e - Candidate error, for example the result of a host's custom error mapper.
 * @returns A well-formed {@link SafeChatError}.
 * @example
 * ```ts
 * import { sanitizeChatError } from "@pelen/kit/chat/server";
 *
 * const safe = sanitizeChatError({
 *   code: "bad_request",
 *   message: "Attachments larger than 10 MB are not supported.",
 *   retryable: false,
 * });
 * ```
 */
export function sanitizeChatError(e: SafeChatError): SafeChatError {
  const candidate = (typeof e === "object" && e !== null ? e : {}) as Partial<SafeChatError>;
  const code: ChatErrorCode =
    typeof candidate.code === "string" && CHAT_ERROR_CODE_SET.has(candidate.code)
      ? candidate.code
      : "internal";
  const message =
    typeof candidate.message === "string" && candidate.message.length > 0
      ? candidate.message.slice(0, MAX_MESSAGE_CHARS)
      : SAFE_CHAT_ERROR_MESSAGES[code];
  const retryable =
    typeof candidate.retryable === "boolean" ? candidate.retryable : RETRYABLE[code];
  return { code, message, retryable };
}

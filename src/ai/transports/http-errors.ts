import { PelenError, markNonResponseFormatCapabilityError, parseRetryAfter } from "../errors.js";
import type { PelenErrorOptions } from "../errors.js";
import type { ProviderConfig, Route } from "../types.js";

/** Actual configured provider kind; never derived from a provider id, URL or message. */
export type TransportProviderKind = ProviderConfig["kind"];

/**
 * OpenCode Go rejects requests without a session with this exact structured error
 * identifier. It is a route-local integration problem, not a caller request error.
 */
const OPENCODE_GO_MISSING_SESSION = "MissingSessionID";

/**
 * OpenCode Go reports in-stream usage/quota exhaustion with this exact structured
 * error identifier.
 */
const OPENCODE_GO_USAGE_LIMIT = "GoUsageLimitError";

function hasExactIdentifier(value: unknown, identifier: string): boolean {
  if (typeof value !== "object" || value === null) {
    return false;
  }
  const record = value as Record<string, unknown>;
  return record.type === identifier || record.code === identifier;
}

function hasExactNamedIdentifier(value: unknown, identifier: string): boolean {
  if (typeof value !== "object" || value === null) {
    return false;
  }
  const record = value as Record<string, unknown>;
  return (
    record.type === identifier ||
    record.code === identifier ||
    record.name === identifier
  );
}

/** True only when this object itself carries the exact identifier as `type` or `code`; never recurses. */
export function hasOpenCodeGoMissingSessionIdentifier(value: unknown): boolean {
  return hasExactIdentifier(value, OPENCODE_GO_MISSING_SESSION);
}

/**
 * True only when a parsed error payload carries the exact OpenCode Go
 * MissingSessionID identifier as `type` or `code`, either at the top level or in
 * the nested `error` object. Message text is never inspected.
 */
export function isOpenCodeGoMissingSession(payload: unknown): boolean {
  if (hasOpenCodeGoMissingSessionIdentifier(payload)) {
    return true;
  }
  if (typeof payload !== "object" || payload === null) {
    return false;
  }
  return hasExactIdentifier((payload as { error?: unknown }).error, OPENCODE_GO_MISSING_SESSION);
}

/** True only when this object itself carries the exact identifier as `type`, `code`, or `name`; never recurses. */
export function hasOpenCodeGoUsageLimitIdentifier(value: unknown): boolean {
  return hasExactNamedIdentifier(value, OPENCODE_GO_USAGE_LIMIT);
}

/**
 * True only when a parsed error payload carries the exact OpenCode Go
 * GoUsageLimitError identifier as `type`, `code`, or `name`, either at the top
 * level or in the nested `error` object. Message text is never inspected.
 */
export function isOpenCodeGoUsageLimit(payload: unknown): boolean {
  if (hasOpenCodeGoUsageLimitIdentifier(payload)) {
    return true;
  }
  if (typeof payload !== "object" || payload === null) {
    return false;
  }
  return hasExactNamedIdentifier(
    (payload as { error?: unknown }).error,
    OPENCODE_GO_USAGE_LIMIT,
  );
}

export interface ClassifyHttpFailureInput {
  route?: Route;
  status?: number;
  providerCode?: string;
  providerType?: string;
  parameter?: string;
  retryAfter?: string | null;
  signal?: AbortSignal;
  networkFailure?: boolean;
  /** Actual provider kind of the Route; enables exact provider-specific codes only. */
  providerKind?: TransportProviderKind;
  /** Parsed structured error payload; inspected only for exact provider-specific identifiers. */
  errorPayload?: unknown;
  /** True for structured error events inside an established stream (no HTTP status). */
  streamEvent?: boolean;
}

const SSE_RATE_LIMIT_CODES = new Set([
  "rate_limit_error",
  "rate_limit_exceeded",
  "insufficient_quota",
]);

const SSE_UNAVAILABLE_CODES = new Set([
  "server_error",
  "overloaded_error",
  "api_error",
  "service_unavailable",
  "upstream_error",
  "internal_error",
]);

const SSE_TIMEOUT_CODES = new Set([
  "timeout_error",
  "request_timeout",
]);

const SSE_AUTH_CODES = new Set([
  "authentication_error",
  "permission_error",
  "invalid_api_key",
]);

const POLICY_CODES = new Set([
  "content_policy_violation",
  "policy_violation",
  "content_filter",
  "safety_violation",
]);

const UNSUPPORTED_CAPABILITY_CODES = new Set([
  "unsupported_parameter",
  "unsupported_value",
  "unknown_parameter",
  "unsupported_feature",
  "feature_not_supported",
]);

const SSE_INVALID_REQUEST_CODES = new Set([
  "invalid_request_error",
  "not_found_error",
  "request_too_large",
  "context_length_exceeded",
]);

const UNSUPPORTED_CAPABILITY_PARAMETERS = new Set([
  "response_format",
  "prompt_cache_key",
  "prompt_cache_retention",
]);

function normalizeToken(value: string | undefined): string | undefined {
  if (value === undefined) {
    return undefined;
  }
  const normalized = value.trim().toLowerCase();
  return normalized.length > 0 ? normalized : undefined;
}

function errorOptions(
  route: Route | undefined,
  status?: number,
  retryAfterMs?: number,
): PelenErrorOptions {
  return {
    ...(route !== undefined ? { route } : {}),
    ...(status !== undefined ? { status } : {}),
    ...(retryAfterMs !== undefined ? { retryAfterMs } : {}),
  };
}

function classifySseToken(
  token: string | undefined,
  parameter: string | undefined,
  route: Route | undefined,
  retryAfterMs: number | undefined,
): PelenError | undefined {
  if (token === undefined) {
    return undefined;
  }
  if (SSE_RATE_LIMIT_CODES.has(token)) {
    return new PelenError("rate_limited", errorOptions(route, undefined, retryAfterMs));
  }
  if (SSE_UNAVAILABLE_CODES.has(token)) {
    return new PelenError("provider_unavailable", errorOptions(route, undefined, retryAfterMs));
  }
  if (SSE_TIMEOUT_CODES.has(token)) {
    return new PelenError("timeout", errorOptions(route));
  }
  if (SSE_AUTH_CODES.has(token)) {
    return new PelenError("auth", errorOptions(route));
  }
  if (POLICY_CODES.has(token)) {
    return new PelenError("policy", errorOptions(route));
  }
  if (UNSUPPORTED_CAPABILITY_CODES.has(token)) {
    if (parameter !== undefined && !UNSUPPORTED_CAPABILITY_PARAMETERS.has(parameter)) {
      return new PelenError("invalid_request", errorOptions(route));
    }
    const error = new PelenError("unsupported_capability", errorOptions(route));
    return parameter !== undefined && parameter !== "response_format"
      ? markNonResponseFormatCapabilityError(error)
      : error;
  }
  if (SSE_INVALID_REQUEST_CODES.has(token)) {
    return new PelenError("invalid_request", errorOptions(route));
  }
  return undefined;
}

export function classifyHttpFailure(input: ClassifyHttpFailureInput): PelenError {
  const { route, status, signal, networkFailure } = input;

  if (signal?.aborted === true) {
    return new PelenError("aborted", errorOptions(route));
  }

  if (networkFailure === true) {
    return new PelenError("provider_unavailable", errorOptions(route));
  }

  if (
    input.providerKind === "opencode-go" &&
    (status === 400 || (status === undefined && input.streamEvent === true)) &&
    isOpenCodeGoMissingSession(input.errorPayload)
  ) {
    return new PelenError("configuration", errorOptions(route, status));
  }

  const retryAfterMs = parseRetryAfter(input.retryAfter);
  const providerCode = normalizeToken(input.providerCode);
  const providerType = normalizeToken(input.providerType);
  const parameter = normalizeToken(input.parameter);

  if (status === undefined && input.streamEvent === true) {
    if (
      input.providerKind === "opencode-go" &&
      (input.providerCode?.trim() === OPENCODE_GO_USAGE_LIMIT ||
        input.providerType?.trim() === OPENCODE_GO_USAGE_LIMIT ||
        isOpenCodeGoUsageLimit(input.errorPayload))
    ) {
      return new PelenError("rate_limited", errorOptions(route, undefined, retryAfterMs));
    }

    const byCode = classifySseToken(providerCode, parameter, route, retryAfterMs);
    if (byCode !== undefined) {
      return byCode;
    }

    if (providerType !== undefined && providerType !== providerCode) {
      const byType = classifySseToken(providerType, parameter, route, retryAfterMs);
      if (byType !== undefined) {
        return byType;
      }
    }

    return new PelenError("internal", errorOptions(route));
  }

  if (status === 429) {
    return new PelenError("rate_limited", errorOptions(route, status, retryAfterMs));
  }

  if (status === 408) {
    return new PelenError("timeout", errorOptions(route, status));
  }

  if (status !== undefined && status >= 500 && status <= 599) {
    return new PelenError("provider_unavailable", errorOptions(route, status, retryAfterMs));
  }

  if (status === 401 || status === 403) {
    if (providerCode !== undefined && POLICY_CODES.has(providerCode)) {
      return new PelenError("policy", errorOptions(route, status));
    }
    return new PelenError("auth", errorOptions(route, status));
  }

  if (status === 400 || status === 422) {
    if (providerCode !== undefined && POLICY_CODES.has(providerCode)) {
      return new PelenError("policy", errorOptions(route, status));
    }

    if (parameter !== undefined && !UNSUPPORTED_CAPABILITY_PARAMETERS.has(parameter)) {
      return new PelenError("invalid_request", errorOptions(route, status));
    }

    if (providerCode !== undefined) {
      if (UNSUPPORTED_CAPABILITY_CODES.has(providerCode)) {
        const error = new PelenError("unsupported_capability", errorOptions(route, status));
        return parameter !== undefined && parameter !== "response_format"
          ? markNonResponseFormatCapabilityError(error)
          : error;
      }
      return new PelenError("invalid_request", errorOptions(route, status));
    }

    if (parameter !== undefined && UNSUPPORTED_CAPABILITY_PARAMETERS.has(parameter)) {
      const error = new PelenError("unsupported_capability", errorOptions(route, status));
      return parameter !== "response_format"
        ? markNonResponseFormatCapabilityError(error)
        : error;
    }

    return new PelenError("invalid_request", errorOptions(route, status));
  }

  if (status !== undefined && status >= 400 && status <= 499) {
    return new PelenError("invalid_request", errorOptions(route, status));
  }

  return new PelenError("internal", errorOptions(route, status));
}

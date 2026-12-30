import type { AttemptFailure, ErrorCode, Route } from "./types.js";

const DEFAULT_MAX_RETRY_AFTER_MS = 86_400_000;

const ERROR_MESSAGES: Readonly<Record<ErrorCode, string>> = {
  rate_limited: "Provider rate limit exceeded",
  provider_unavailable: "Provider is temporarily unavailable",
  timeout: "Generation request timed out",
  aborted: "Generation request was aborted",
  auth: "Provider authentication failed",
  policy: "Request rejected by provider policy",
  invalid_request: "Invalid generation request",
  unsupported_capability: "Route does not support the requested capability",
  model_not_allowed: "Model is not permitted by the provider allowlist",
  route_unresolved: "Could not resolve a unique route for the request",
  invalid_output: "Model output failed structured validation",
  routes_exhausted: "All routes were exhausted",
  configuration: "Invalid router configuration",
  internal: "Internal router error",
};

const DELTA_SECONDS_RE = /^\d+$/;
const IMF_FIXDATE_RE =
  /^(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun), (\d{2}) (Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec) (\d{4}) (\d{2}):(\d{2}):(\d{2}) GMT$/;
const RFC850_DATE_RE =
  /^(?:Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday), (\d{2})-(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)-(\d{2}) (\d{2}):(\d{2}):(\d{2}) GMT$/;
const ASCTIME_DATE_RE =
  /^(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun) (Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec) (\d{2}| \d) (\d{2}):(\d{2}):(\d{2}) (\d{4})$/;

const MONTH_INDEX: Readonly<Record<string, number>> = {
  Jan: 0,
  Feb: 1,
  Mar: 2,
  Apr: 3,
  May: 4,
  Jun: 5,
  Jul: 6,
  Aug: 7,
  Sep: 8,
  Oct: 9,
  Nov: 10,
  Dec: 11,
};

const URL_WITH_SCHEME_RE = /[a-zA-Z][a-zA-Z\d+.-]*:\/\/[^\s]+/g;
const STARTS_WITH_SCHEME_RE = /^[a-zA-Z][a-zA-Z\d+.-]*:\/\//;

function stripUrlPartsFallback(token: string): string {
  const schemeEnd = token.indexOf("://");
  if (schemeEnd === -1) {
    return token;
  }

  const prefix = token.slice(0, schemeEnd + 3);
  const rest = token.slice(schemeEnd + 3);
  const authorityEnd = rest.search(/[/?#\\]/);
  const authority = authorityEnd === -1 ? rest : rest.slice(0, authorityEnd);
  const atIdx = authority.lastIndexOf("@");
  const host = atIdx === -1 ? authority : authority.slice(atIdx + 1);
  return `${prefix}${host}`;
}

function sanitizeUrlToken(token: string): string {
  try {
    const parsed = new URL(token);
    return `${parsed.protocol}//${parsed.host}`;
  } catch {
    return stripUrlPartsFallback(token);
  }
}

function sanitizeRouteIdentifier(value: string): string {
  if (!value.includes("://")) {
    return value;
  }

  if (STARTS_WITH_SCHEME_RE.test(value)) {
    return sanitizeUrlToken(value);
  }

  return value.replace(URL_WITH_SCHEME_RE, sanitizeUrlToken);
}

function copyRoute(route: Route): Route {
  return {
    provider: sanitizeRouteIdentifier(route.provider),
    model: sanitizeRouteIdentifier(route.model),
  };
}

function copyAttemptFailure(attempt: AttemptFailure): AttemptFailure {
  if (attempt.outcome === "failed") {
    return {
      route: copyRoute(attempt.route),
      outcome: "failed",
      code: attempt.code,
    };
  }
  return {
    route: copyRoute(attempt.route),
    outcome: "skipped",
    reason: attempt.reason,
  };
}

/** Options for the {@link PelenError} constructor. */
export interface PelenErrorOptions {
  /**
   * Route the error relates to; credentials in URL-shaped identifiers are stripped.
   * @default undefined — the error is not tied to a Route.
   */
  route?: Route;
  /**
   * HTTP status returned by the Provider.
   * @default undefined — no HTTP response was involved.
   */
  status?: number;
  /**
   * Provider `Retry-After` hint in milliseconds, used as the Cooldown length.
   * @default undefined — the policy's `defaultCooldownMs` applies.
   */
  retryAfterMs?: number;
  /**
   * Static diagnostic appended to the fixed message as `"<message>. <hint>"`
   * and exposed as {@link PelenError.hint}. Never include secret values.
   *
   * @default undefined
   */
  hint?: string;
}

/**
 * Error raised by the Router, its Transports and `@pelen/kit/ai` helpers, classified by
 * {@link ErrorCode}.
 *
 * @remarks The message combines fixed text per code with an optional static hint.
 * Keep hints free of secrets and raw provider error bodies. `toJSON()` serializes `name`, `message`, `code`,
 * `route`, `status` and `retryAfterMs`.
 */
export class PelenError extends Error {
  /** Failure category. */
  readonly code: ErrorCode;
  /** Route the failure occurred on, when known. */
  readonly route?: Route;
  /** HTTP status returned by the Provider, when known. */
  readonly status?: number;
  /** Provider `Retry-After` hint in milliseconds, when sent. */
  readonly retryAfterMs?: number;
  /**
   * Value-free diagnostic (for example which credential sources were
   * checked), already included in `message`. Declared (not initialized) so
   * the own property exists only when a hint was given.
   */
  declare readonly hint?: string;

  /**
   * Creates an error for a failure category.
   * @param code - Stable error code; selects the fixed message.
   * @param options - Route, HTTP status, retry delay and an optional static `hint`.
   * @example
   * ```ts
   * import { PelenError } from "@pelen/kit/ai";
   *
   * const error = new PelenError("auth", { hint: "Checked apiKey." });
   * error.message; // "Provider authentication failed. Checked apiKey."
   * ```
   */
  constructor(code: ErrorCode, options?: PelenErrorOptions) {
    const hint = typeof options?.hint === "string" ? options.hint.trim() : "";
    super(hint.length > 0 ? `${ERROR_MESSAGES[code]}. ${hint}` : ERROR_MESSAGES[code]);
    this.name = "PelenError";
    this.code = code;

    if (hint.length > 0) {
      this.hint = hint;
    }

    if (options?.route !== undefined) {
      this.route = copyRoute(options.route);
    }
    if (options?.status !== undefined) {
      this.status = options.status;
    }
    if (options?.retryAfterMs !== undefined) {
      this.retryAfterMs = options.retryAfterMs;
    }

    Object.setPrototypeOf(this, new.target.prototype);
  }

  /**
   * Serializes the error to a plain JSON-safe object.
   * @returns The error's `name`, `message`, `code` and any `route`, `status` and `retryAfterMs`.
   */
  toJSON(): Record<string, unknown> {
    const serialized: Record<string, unknown> = {
      name: this.name,
      message: this.message,
      code: this.code,
    };

    if (this.route !== undefined) {
      serialized.route = copyRoute(this.route);
    }
    if (this.status !== undefined) {
      serialized.status = this.status;
    }
    if (this.retryAfterMs !== undefined) {
      serialized.retryAfterMs = this.retryAfterMs;
    }

    return serialized;
  }
}

/**
 * Error raised when a request names a Model outside the Provider's Allowlist (`code`
 * `"model_not_allowed"`).
 */
export class ModelNotAllowedError extends PelenError {
  /**
   * Creates the error for a rejected Route.
   * @param route - Route whose Model is not allowed.
   */
  constructor(route: Route) {
    super("model_not_allowed", { route });
    this.name = "ModelNotAllowedError";
  }
}

/**
 * Error raised when every Route on the Ladder was skipped or failed, or `maxAttempts` ran out
 * (`code` `"routes_exhausted"`).
 */
export class RoutesExhaustedError extends PelenError {
  /** Frozen record of every skipped or failed Route, in the order they were tried. */
  readonly attempts: readonly AttemptFailure[];

  /**
   * Creates the error from the recorded Attempts.
   * @param attempts - Skipped and failed Routes, in order.
   * @param options - Optional static `hint` that tells the caller how to recover.
   */
  constructor(attempts: readonly AttemptFailure[], options?: Pick<PelenErrorOptions, "hint">) {
    super("routes_exhausted", options);
    this.name = "RoutesExhaustedError";
    this.attempts = Object.freeze(attempts.map(copyAttemptFailure));
  }
}

const NON_RESPONSE_FORMAT_CAPABILITY_ERRORS = new WeakSet<PelenError>();

export function markNonResponseFormatCapabilityError(error: PelenError): PelenError {
  NON_RESPONSE_FORMAT_CAPABILITY_ERRORS.add(error);
  return error;
}

export function isNonResponseFormatCapabilityError(error: unknown): boolean {
  return error instanceof PelenError && NON_RESPONSE_FORMAT_CAPABILITY_ERRORS.has(error);
}

function buildValidatedUtcTimestamp(
  year: number,
  monthName: string | undefined,
  day: number,
  hour: number,
  minute: number,
  second: number,
): number | undefined {
  const monthIndex = monthName === undefined ? undefined : MONTH_INDEX[monthName];
  if (
    monthIndex === undefined ||
    !Number.isInteger(year) ||
    !Number.isInteger(day) ||
    !Number.isInteger(hour) ||
    !Number.isInteger(minute) ||
    !Number.isInteger(second) ||
    hour < 0 ||
    hour > 23 ||
    minute < 0 ||
    minute > 59 ||
    second < 0 ||
    second > 59
  ) {
    return undefined;
  }

  const ms = Date.UTC(year, monthIndex, day, hour, minute, second);
  const date = new Date(ms);
  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== monthIndex ||
    date.getUTCDate() !== day
  ) {
    return undefined;
  }

  return ms;
}

function parseRfc850Date(
  day: number,
  monthName: string | undefined,
  twoDigitYear: number,
  hour: number,
  minute: number,
  second: number,
  now: number,
): number | undefined {
  const monthIndex = monthName === undefined ? undefined : MONTH_INDEX[monthName];
  if (monthIndex === undefined) {
    return undefined;
  }

  const nowDate = new Date(now);
  const currentYear = nowDate.getUTCFullYear();
  const century = Math.floor(currentYear / 100) * 100;
  let year = century + twoDigitYear;

  const candidateMs = Date.UTC(year, monthIndex, day, hour, minute, second);
  const fiftyYearsAheadMs = Date.UTC(
    currentYear + 50,
    nowDate.getUTCMonth(),
    nowDate.getUTCDate(),
    nowDate.getUTCHours(),
    nowDate.getUTCMinutes(),
    nowDate.getUTCSeconds(),
    nowDate.getUTCMilliseconds(),
  );
  const fiftyYearsAgoMs = Date.UTC(
    currentYear - 50,
    nowDate.getUTCMonth(),
    nowDate.getUTCDate(),
    nowDate.getUTCHours(),
    nowDate.getUTCMinutes(),
    nowDate.getUTCSeconds(),
    nowDate.getUTCMilliseconds(),
  );

  if (candidateMs > fiftyYearsAheadMs) {
    year -= 100;
  } else if (candidateMs <= fiftyYearsAgoMs) {
    year += 100;
  }

  return buildValidatedUtcTimestamp(year, monthName, day, hour, minute, second);
}

function parseHttpDate(value: string, now: number): number | undefined {
  const imfMatch = IMF_FIXDATE_RE.exec(value);
  if (imfMatch !== null) {
    const [, day, month, year, hour, minute, second] = imfMatch;
    return buildValidatedUtcTimestamp(
      Number(year),
      month,
      Number(day),
      Number(hour),
      Number(minute),
      Number(second),
    );
  }

  const rfc850Match = RFC850_DATE_RE.exec(value);
  if (rfc850Match !== null) {
    const [, day, month, twoDigitYear, hour, minute, second] = rfc850Match;
    return parseRfc850Date(
      Number(day),
      month,
      Number(twoDigitYear),
      Number(hour),
      Number(minute),
      Number(second),
      now,
    );
  }

  const asctimeMatch = ASCTIME_DATE_RE.exec(value);
  if (asctimeMatch !== null) {
    const [, month, day, hour, minute, second, year] = asctimeMatch;
    return buildValidatedUtcTimestamp(
      Number(year),
      month,
      Number(day),
      Number(hour),
      Number(minute),
      Number(second),
    );
  }

  return undefined;
}

export function parseRetryAfter(
  value: string | null | undefined,
  now: number = Date.now(),
  maxMs: number = DEFAULT_MAX_RETRY_AFTER_MS,
): number | undefined {
  if (value == null) {
    return undefined;
  }

  const trimmed = value.trim();
  if (trimmed.length === 0) {
    return undefined;
  }

  const effectiveMaxMs = Number.isFinite(maxMs) ? Math.max(0, maxMs) : DEFAULT_MAX_RETRY_AFTER_MS;

  if (DELTA_SECONDS_RE.test(trimmed)) {
    const seconds = Number(trimmed);
    return Math.min(seconds * 1_000, effectiveMaxMs);
  }

  if (!Number.isFinite(now)) {
    return undefined;
  }

  const parsedMs = parseHttpDate(trimmed, now);
  if (parsedMs === undefined) {
    return undefined;
  }

  const deltaMs = parsedMs - now;
  if (deltaMs <= 0) {
    return 0;
  }

  return Math.min(deltaMs, effectiveMaxMs);
}

/**
 * Provider Rate Limits and credit balance parsed from response headers.
 */
export interface ProviderRateLimits {
  /** Request limit of the current window. */
  limitRequests?: number;
  /** Requests left in the current window. */
  remainingRequests?: number;
  /** Raw request-window reset value: a duration such as `6m0s` or a timestamp. */
  resetRequests?: string;
  /** Token limit of the current window. */
  limitTokens?: number;
  /** Tokens left in the current window. */
  remainingTokens?: number;
  /** Raw token-window reset value: a duration such as `1s` or a timestamp. */
  resetTokens?: string;
  /** ISO timestamp of the reset that matters most, preferring an exhausted window. */
  resetAt?: string;
  /** Remaining credits reported by the Provider. */
  remainingCredits?: number;
  /** Remaining account balance in US dollars. */
  balanceUsd?: number;
  /** ISO timestamp at which the headers were parsed. */
  updatedAt?: string;
}

/**
 * Response headers accepted by {@link parseRateLimitHeaders}: a `Headers` object or a plain record.
 */
export type RateLimitHeadersInput =
  | Headers
  | Readonly<Record<string, string | undefined>>
  | null
  | undefined;

const ALLOWLISTED_HEADER_NAMES = new Set<string>([
  // OpenAI
  "x-ratelimit-limit-requests",
  "x-ratelimit-remaining-requests",
  "x-ratelimit-reset-requests",
  "x-ratelimit-limit-tokens",
  "x-ratelimit-remaining-tokens",
  "x-ratelimit-reset-tokens",
  // Anthropic
  "anthropic-ratelimit-requests-limit",
  "anthropic-ratelimit-requests-remaining",
  "anthropic-ratelimit-requests-reset",
  "anthropic-ratelimit-tokens-limit",
  "anthropic-ratelimit-tokens-remaining",
  "anthropic-ratelimit-tokens-reset",
  // Credits / balance
  "x-ratelimit-remaining-credits",
  "x-credits-remaining",
  "x-balance-usd",
]);

const DURATION_TOKEN_RE = /(\d+(?:\.\d+)?)(ms|d|h|m|s)/gi;
const PLAIN_NUMBER_RE = /^\d+(?:\.\d+)?$/;
const MAX_DATE_MS = 8_640_000_000_000_000;

const UNIT_MS: Readonly<Record<string, number>> = {
  ms: 1,
  s: 1_000,
  m: 60_000,
  h: 3_600_000,
  d: 86_400_000,
};

function readAllowlistedHeaders(input: RateLimitHeadersInput): Map<string, string> {
  const values = new Map<string, string>();
  if (input == null) {
    return values;
  }

  if (input instanceof Headers) {
    for (const name of ALLOWLISTED_HEADER_NAMES) {
      const value = input.get(name);
      if (value !== null) {
        values.set(name, value);
      }
    }
    return values;
  }

  for (const [rawKey, value] of Object.entries(input)) {
    if (typeof value !== "string") {
      continue;
    }
    const key = rawKey.trim().toLowerCase();
    if (ALLOWLISTED_HEADER_NAMES.has(key)) {
      values.set(key, value);
    }
  }

  return values;
}

function parseFiniteNonNegative(raw: string | undefined): number | undefined {
  if (raw === undefined) {
    return undefined;
  }
  const trimmed = raw.trim();
  if (trimmed.length === 0) {
    return undefined;
  }
  const parsed = Number(trimmed);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : undefined;
}

function parseNonEmptyString(raw: string | undefined): string | undefined {
  if (raw === undefined) {
    return undefined;
  }
  const trimmed = raw.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function firstValidNumber(
  headers: ReadonlyMap<string, string>,
  names: readonly string[],
): number | undefined {
  for (const name of names) {
    const parsed = parseFiniteNonNegative(headers.get(name));
    if (parsed !== undefined) {
      return parsed;
    }
  }
  return undefined;
}

function firstNonEmptyString(
  headers: ReadonlyMap<string, string>,
  names: readonly string[],
): string | undefined {
  for (const name of names) {
    const parsed = parseNonEmptyString(headers.get(name));
    if (parsed !== undefined) {
      return parsed;
    }
  }
  return undefined;
}

function parseRelativeDurationMs(raw: string): number | undefined {
  DURATION_TOKEN_RE.lastIndex = 0;
  let consumed = 0;
  let totalMs = 0;
  let match: RegExpExecArray | null;

  while ((match = DURATION_TOKEN_RE.exec(raw)) !== null) {
    if (match.index !== consumed) {
      return undefined;
    }
    consumed = DURATION_TOKEN_RE.lastIndex;
    const amount = Number(match[1]);
    const unit = match[2]?.toLowerCase();
    const factor = unit !== undefined ? UNIT_MS[unit] : undefined;
    if (!Number.isFinite(amount) || amount < 0 || factor === undefined) {
      return undefined;
    }
    totalMs += amount * factor;
  }

  if (consumed === 0 || consumed !== raw.length || !Number.isFinite(totalMs)) {
    return undefined;
  }
  return totalMs;
}

function isValidDateMs(ms: number): boolean {
  return Number.isFinite(ms) && Math.abs(ms) <= MAX_DATE_MS;
}

function safeIsoTimestamp(ms: number): string | undefined {
  return isValidDateMs(ms) ? new Date(ms).toISOString() : undefined;
}

function parseResetTimestampMs(raw: string | undefined, nowMs: number): number | undefined {
  if (raw === undefined) {
    return undefined;
  }

  let parsedMs: number | undefined;
  const relativeMs = parseRelativeDurationMs(raw);
  if (relativeMs !== undefined) {
    parsedMs = nowMs + relativeMs;
  } else if (PLAIN_NUMBER_RE.test(raw)) {
    const numeric = Number(raw);
    if (!Number.isFinite(numeric) || numeric < 0) {
      return undefined;
    }
    if (numeric >= 1_000_000_000_000) {
      parsedMs = numeric;
    } else if (numeric >= 1_000_000_000) {
      parsedMs = numeric * 1_000;
    } else {
      parsedMs = nowMs + numeric * 1_000;
    }
  } else {
    parsedMs = Date.parse(raw);
  }

  return parsedMs !== undefined && isValidDateMs(parsedMs) ? parsedMs : undefined;
}

function resolveResetAt(
  resetRequests: string | undefined,
  resetTokens: string | undefined,
  remainingRequests: number | undefined,
  remainingTokens: number | undefined,
  nowMs: number,
): string | undefined {
  const reqMs = parseResetTimestampMs(resetRequests, nowMs);
  const tokMs = parseResetTimestampMs(resetTokens, nowMs);

  let chosenMs: number | undefined;
  if (remainingRequests === 0 && reqMs !== undefined) {
    chosenMs = reqMs;
  } else if (remainingTokens === 0 && tokMs !== undefined) {
    chosenMs = tokMs;
  } else if (reqMs !== undefined && tokMs !== undefined) {
    chosenMs = Math.max(reqMs, tokMs);
  } else {
    chosenMs = reqMs ?? tokMs;
  }

  return chosenMs !== undefined ? safeIsoTimestamp(chosenMs) : undefined;
}

/**
 * Extracts rate-limit and credit metadata using a strict static allowlist.
 *
 * Never reads authentication, cookie, or arbitrary headers. Understands the OpenAI
 * `x-ratelimit-*`, Anthropic `anthropic-ratelimit-*`, and credit/balance headers.
 *
 * @param headers - Response headers.
 * @param now - Epoch milliseconds used for `updatedAt` and to resolve relative resets.
 * @returns The parsed Provider Rate Limits, or `undefined` when no known header is present.
 * @example
 * ```ts
 * import { parseRateLimitHeaders } from "@pelen/kit/ai";
 *
 * const response = await fetch("https://example.com/v1/chat/completions", { method: "POST" });
 * const limits = parseRateLimitHeaders(response.headers);
 * if (limits?.remainingRequests === 0) {
 *   console.warn(`Rate limited until ${limits.resetAt}`);
 * }
 * ```
 */
export function parseRateLimitHeaders(
  headers: RateLimitHeadersInput,
  now: number = Date.now(),
): ProviderRateLimits | undefined {
  const allowlisted = readAllowlistedHeaders(headers);
  if (allowlisted.size === 0) {
    return undefined;
  }

  const limitRequests = firstValidNumber(allowlisted, [
    "x-ratelimit-limit-requests",
    "anthropic-ratelimit-requests-limit",
  ]);
  const remainingRequests = firstValidNumber(allowlisted, [
    "x-ratelimit-remaining-requests",
    "anthropic-ratelimit-requests-remaining",
  ]);
  const resetRequests = firstNonEmptyString(allowlisted, [
    "x-ratelimit-reset-requests",
    "anthropic-ratelimit-requests-reset",
  ]);
  const limitTokens = firstValidNumber(allowlisted, [
    "x-ratelimit-limit-tokens",
    "anthropic-ratelimit-tokens-limit",
  ]);
  const remainingTokens = firstValidNumber(allowlisted, [
    "x-ratelimit-remaining-tokens",
    "anthropic-ratelimit-tokens-remaining",
  ]);
  const resetTokens = firstNonEmptyString(allowlisted, [
    "x-ratelimit-reset-tokens",
    "anthropic-ratelimit-tokens-reset",
  ]);
  const remainingCredits = firstValidNumber(allowlisted, [
    "x-ratelimit-remaining-credits",
    "x-credits-remaining",
  ]);
  const balanceUsd = firstValidNumber(allowlisted, ["x-balance-usd"]);

  const hasAny =
    limitRequests !== undefined ||
    remainingRequests !== undefined ||
    resetRequests !== undefined ||
    limitTokens !== undefined ||
    remainingTokens !== undefined ||
    resetTokens !== undefined ||
    remainingCredits !== undefined ||
    balanceUsd !== undefined;

  if (!hasAny) {
    return undefined;
  }

  const nowIso = safeIsoTimestamp(now);
  const nowMs = nowIso !== undefined ? now : Date.now();
  const updatedAt = nowIso ?? new Date(nowMs).toISOString();
  const resetAt = resolveResetAt(
    resetRequests,
    resetTokens,
    remainingRequests,
    remainingTokens,
    nowMs,
  );

  return {
    ...(limitRequests !== undefined ? { limitRequests } : {}),
    ...(remainingRequests !== undefined ? { remainingRequests } : {}),
    ...(resetRequests !== undefined ? { resetRequests } : {}),
    ...(limitTokens !== undefined ? { limitTokens } : {}),
    ...(remainingTokens !== undefined ? { remainingTokens } : {}),
    ...(resetTokens !== undefined ? { resetTokens } : {}),
    ...(resetAt !== undefined ? { resetAt } : {}),
    ...(remainingCredits !== undefined ? { remainingCredits } : {}),
    ...(balanceUsd !== undefined ? { balanceUsd } : {}),
    updatedAt,
  };
}

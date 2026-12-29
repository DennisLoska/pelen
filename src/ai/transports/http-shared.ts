import { PelenError } from "../errors.js";
import type { Route } from "../types.js";

/** Error bodies past this size are dropped, so classification uses status and headers only. */
export const MAX_ERROR_BODY_BYTES = 65_536;

const MAX_WALKED_ERRORS = 16;

const NETWORK_ERROR_CODES = new Set([
  "ECONNREFUSED",
  "ECONNRESET",
  "ECONNABORTED",
  "ENOTFOUND",
  "EAI_AGAIN",
  "EPIPE",
  "ETIMEDOUT",
  "EHOSTUNREACH",
  "ENETUNREACH",
  "ENETDOWN",
  "EHOSTDOWN",
  "ESOCKETTIMEDOUT",
  "ERR_SOCKET_CLOSED",
  "ERR_STREAM_PREMATURE_CLOSE",
  "UND_ERR_CONNECT_TIMEOUT",
  "UND_ERR_HEADERS_TIMEOUT",
  "UND_ERR_BODY_TIMEOUT",
  "UND_ERR_SOCKET",
  "UND_ERR_CLOSED",
  "UND_ERR_DESTROYED",
  "UND_ERR_RESET",
]);

const FETCH_NETWORK_ERROR_MESSAGES = new Set([
  "fetch failed",
  "failed to fetch",
  "load failed",
  "networkerror when attempting to fetch resource.",
  "network request failed",
]);

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function setSanitizedHeader(
  target: Record<string, string>,
  rawKey: string,
  value: string,
  blocked: ReadonlySet<string>,
): void {
  const key = rawKey.trim().toLowerCase();
  if (key.length === 0 || blocked.has(key)) {
    return;
  }
  Object.defineProperty(target, key, {
    value,
    enumerable: true,
    writable: true,
    configurable: true,
  });
}

export function sanitizeHeaders(
  source: HeadersInit | undefined,
  blocked: ReadonlySet<string>,
): Record<string, string> {
  const result: Record<string, string> = {};
  if (source === undefined) {
    return result;
  }

  if (source instanceof Headers) {
    source.forEach((value, key) => {
      setSanitizedHeader(result, key, value, blocked);
    });
    return result;
  }

  for (const [key, value] of Array.isArray(source) ? source : Object.entries(source)) {
    setSanitizedHeader(result, key, value, blocked);
  }

  return result;
}

/**
 * What a transport's own rule says about one error in the chain: `"network"` ends
 * the walk with a match, `"cause-only"` skips every other check and follows only
 * `cause`, and `undefined` leaves the error to the shared checks.
 */
export type NetworkErrorVerdict = "network" | "cause-only" | undefined;

/**
 * Walks an error, its causes and its aggregated errors for a known network error
 * code. Transports differ in what else counts as a network failure, and the Router
 * falls back on it, so each passes its own `rule` instead of sharing one.
 */
export function isNetworkError(
  error: unknown,
  rule: (current: object) => NetworkErrorVerdict,
): boolean {
  const queue: unknown[] = [error];
  const visited = new Set<unknown>();

  while (queue.length > 0 && visited.size < MAX_WALKED_ERRORS) {
    const current = queue.shift();
    if (typeof current !== "object" || current === null || visited.has(current)) {
      continue;
    }
    visited.add(current);

    const record = current as { code?: unknown; cause?: unknown; errors?: unknown };
    const verdict = rule(current);
    if (verdict === "network") {
      return true;
    }
    if (verdict === "cause-only") {
      queue.push(record.cause);
      continue;
    }

    if (
      typeof record.code === "string" &&
      NETWORK_ERROR_CODES.has(record.code.trim().toUpperCase())
    ) {
      return true;
    }

    if (record.cause !== undefined) {
      queue.push(record.cause);
    }

    if (Array.isArray(record.errors)) {
      for (const nested of record.errors) {
        queue.push(nested);
      }
    }
  }

  return false;
}

/** Rule for a bare `TypeError` that carries a message `fetch` is known to use for network failures. */
export function fetchMessageRule(current: object): NetworkErrorVerdict {
  const { code, cause } = current as { code?: unknown; cause?: unknown };
  return current instanceof TypeError &&
    code === undefined &&
    cause === undefined &&
    FETCH_NETWORK_ERROR_MESSAGES.has(current.message.trim().toLowerCase())
    ? "network"
    : undefined;
}

export function isAbortLikeError(error: unknown): boolean {
  if (typeof error !== "object" || error === null) {
    return false;
  }
  return (error as { name?: unknown }).name === "AbortError";
}

export function isRedirectStatus(status: number): boolean {
  return status >= 300 && status < 400;
}

export function isRedirectResponse(response: Response): boolean {
  return response.type === "opaqueredirect" || isRedirectStatus(response.status);
}

/** Browsers report a manual redirect with status 0, which is left out of the error. */
export function redirectError(status: number, route: Route | undefined): PelenError {
  return new PelenError("invalid_request", {
    ...(route !== undefined ? { route } : {}),
    ...(status > 0 ? { status } : {}),
  });
}

/** Starts a cancel without waiting: a custom `fetch` body may never finish its cleanup. */
export function discard(
  source: ReadableStream<Uint8Array> | ReadableStreamDefaultReader<Uint8Array> | null | undefined,
): void {
  void source?.cancel().catch(() => undefined);
}

export function rejectIfRedirect(response: Response, route: Route | undefined): void {
  if (!isRedirectResponse(response)) {
    return;
  }
  discard(response.body);
  throw redirectError(response.status, route);
}

/**
 * Reads a success body as JSON. `mapError` is the transport's own error mapping;
 * a read failure it does not recognize as an abort or a network failure means the
 * body itself was unusable.
 */
export async function readJsonResponse(
  response: Response,
  route: Route | undefined,
  mapError: (error: unknown) => PelenError,
): Promise<unknown> {
  let rawText: string;
  try {
    rawText = await response.text();
  } catch (error) {
    const mapped = mapError(error);
    if (
      error instanceof PelenError ||
      mapped.code === "aborted" ||
      mapped.code === "provider_unavailable"
    ) {
      throw mapped;
    }
    throw new PelenError("invalid_output", route !== undefined ? { route } : undefined);
  }

  try {
    return JSON.parse(rawText) as unknown;
  } catch {
    throw new PelenError("invalid_output", route !== undefined ? { route } : undefined);
  }
}

/**
 * Reads an error body as JSON without ever buffering more than
 * {@link MAX_ERROR_BODY_BYTES}. Returns `undefined` for an oversized, empty,
 * unreadable or non-JSON body.
 */
export async function readBoundedErrorBody(response: Response): Promise<unknown> {
  if (response.body === null) {
    return undefined;
  }

  let reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
  const decoder = new TextDecoder("utf-8", { fatal: false });
  let totalBytes = 0;
  let text = "";

  try {
    reader = response.body.getReader();
    while (true) {
      const { done, value } = await reader.read();
      if (done) {
        break;
      }

      totalBytes += value.byteLength;
      if (totalBytes > MAX_ERROR_BODY_BYTES) {
        discard(reader);
        return undefined;
      }

      text += decoder.decode(value, { stream: true });
    }

    text += decoder.decode();
    return JSON.parse(text.trim()) as unknown;
  } catch {
    discard(reader);
    return undefined;
  } finally {
    try {
      reader?.releaseLock();
    } catch {
      // Lock already released or stream closed.
    }
  }
}

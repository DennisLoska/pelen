/**
 * Request and response helpers shared by the Fetch handlers in `src/chat/server`.
 *
 * Internal: never exported from `index.ts`. The per-handler `jsonError` variants stay local because
 * they compute `retryable` and extra headers differently.
 *
 * @module
 */
import { isAbortError } from "./tool-loop.js";

const DIGITS_RE = /^\d+$/;

/** Builds an uncacheable JSON response. */
export function jsonResponse(status: number, body: unknown, headers: HeadersInit = {}): Response {
  const h = new Headers(headers);
  h.set("content-type", "application/json; charset=utf-8");
  h.set("cache-control", "no-store");
  return new Response(JSON.stringify(body), { status, headers: h });
}

/** Whether `error` is the client's own disconnect rather than an internal abort. */
export function requestCancelled(req: Request, error: unknown): boolean {
  return req.signal.aborted && (isAbortError(error) || error === req.signal.reason);
}

/** Cancels an unread request body without waiting, so a stalled stream cannot delay the response. */
export function cancelBodyQuietly(req: Request): void {
  try {
    void req.body?.cancel().catch(() => undefined);
  } catch {
    // Body may already be locked or disturbed.
  }
}

/** Whether every character is printable ASCII (`0x20` to `0x7e`). */
export function isPrintableAscii(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code < 0x20 || code > 0x7e) return false;
  }
  return true;
}

/** Whether the request declares a `content-encoding` other than `identity`. */
export function hasEncodedBody(req: Request): boolean {
  const encoding = req.headers.get("content-encoding")?.trim().toLowerCase() ?? "";
  return encoding !== "" && encoding !== "identity";
}

/**
 * Reads the declared `content-length` of a binary upload: its value, `undefined` when absent,
 * `"empty"` for `0`, or `"too-large"` when it exceeds `maxBytes` or is not a plain integer.
 */
export function declaredBodyLength(
  req: Request,
  maxBytes: number,
): number | undefined | "empty" | "too-large" {
  const raw = req.headers.get("content-length")?.trim();
  if (raw === undefined) return undefined;
  const length = DIGITS_RE.test(raw) ? Number(raw) : Number.NaN;
  if (!Number.isSafeInteger(length) || length > maxBytes) return "too-large";
  return length === 0 ? "empty" : length;
}

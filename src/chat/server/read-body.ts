import { cancelBodyQuietly } from "./http-internal.js";

/** Marks a request body that exceeded its byte limit. */
export const TOO_LARGE = Symbol("too-large");

/**
 * Reads a request body as text, stopping as soon as it exceeds `maxBytes`.
 *
 * Cancellation is never awaited: a request stream whose `cancel()` stalls must not delay the 413.
 */
export async function readBody(req: Request, maxBytes: number): Promise<string | typeof TOO_LARGE> {
  const declared = req.headers.get("content-length");
  if (declared !== null && /^\d+$/.test(declared.trim()) && Number(declared) > maxBytes) {
    cancelBodyQuietly(req);
    return TOO_LARGE;
  }
  if (req.body === null) {
    return "";
  }
  const reader = req.body.getReader();
  const decoder = new TextDecoder();
  let total = 0;
  let text = "";
  let complete = false;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) {
        complete = true;
        break;
      }
      total += value.byteLength;
      if (total > maxBytes) {
        return TOO_LARGE;
      }
      text += decoder.decode(value, { stream: true });
    }
  } finally {
    if (!complete) {
      void reader.cancel().catch(() => {});
    }
    try {
      reader.releaseLock();
    } catch {
      // Lock already released.
    }
  }
  return text + decoder.decode();
}

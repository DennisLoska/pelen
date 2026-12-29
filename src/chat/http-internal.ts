/**
 * Internal response-reading helpers shared by the isomorphic chat clients.
 *
 * Not part of the public `@pelen/kit/chat` surface: never re-export it from `index.ts`.
 *
 * @module
 */

const MAX_ERROR_RESPONSE_BYTES = 16_384;

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function isAbortError(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    (error as { name?: unknown }).name === "AbortError"
  );
}

function createAbortError(signal: AbortSignal): unknown {
  return signal.reason !== undefined
    ? signal.reason
    : new DOMException("The operation was aborted.", "AbortError");
}

function isJsonContentType(contentType: string | null): boolean {
  if (contentType === null) {
    return false;
  }
  const semi = contentType.indexOf(";");
  const essence = (semi === -1 ? contentType : contentType.slice(0, semi)).trim().toLowerCase();
  return essence === "application/json" || essence.endsWith("+json");
}

/**
 * Reads a response body as UTF-8 text. Resolves to `null` when the body exceeds `maxBytes` or the
 * connection fails, and rejects with the abort reason when `signal` aborts.
 */
export async function readBoundedText(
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
      // Ignore if reader lock was already released.
    }
  }
}

/**
 * Reads the client-safe fields of a bounded `{ error: { code, message, retryable } }` body.
 * Resolves to `null` when the body is not JSON, too large, malformed or has no `error` object.
 */
export async function readErrorBody(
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
  if (!isRecord(parsed) || !isRecord(parsed.error)) {
    return null;
  }
  const { code, message, retryable } = parsed.error;
  return {
    ...(typeof code === "string" && code.trim().length > 0 ? { code } : {}),
    ...(typeof message === "string" && message.trim().length > 0 ? { message } : {}),
    ...(typeof retryable === "boolean" ? { retryable } : {}),
  };
}

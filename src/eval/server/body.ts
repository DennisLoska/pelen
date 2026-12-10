/**
 * Exact UTF-8 byte length of `text`, matching `TextEncoder#encode(text).byteLength`
 * (lone surrogates encode as U+FFFD, 3 bytes).
 *
 * @param text - String to measure.
 * @returns Number of bytes `text` occupies when encoded as UTF-8.
 */
export function utf8ByteLength(text: string): number {
  let bytes = 0;
  for (let index = 0; index < text.length; index += 1) {
    const code = text.charCodeAt(index);
    if (code < 0x80) {
      bytes += 1;
    } else if (code < 0x800) {
      bytes += 2;
    } else if (code >= 0xd800 && code <= 0xdbff && index + 1 < text.length) {
      const next = text.charCodeAt(index + 1);
      if (next >= 0xdc00 && next <= 0xdfff) {
        bytes += 4;
        index += 1;
      } else {
        bytes += 3;
      }
    } else {
      bytes += 3;
    }
  }
  return bytes;
}

/**
 * Reads a `Request`/`Response` body as UTF-8 text, failing fast once more than
 * `maxBytes` bytes are seen: a declared `content-length` above the cap cancels
 * the body before reading, the streamed running byte total cancels the reader
 * as soon as it exceeds the cap, and body-less sources are capped by the UTF-8
 * length of their `text()`. Uses only Web Streams and `TextDecoder`; a leading
 * BOM is preserved, matching the previous `Buffer#toString("utf8")` behavior.
 *
 * @param source - Request or response whose body is read (consumed).
 * @param maxBytes - Maximum accepted body size in bytes (inclusive).
 * @param onOverflow - Builds the error thrown when the cap is exceeded.
 * @returns The decoded body text.
 * @throws The error returned by `onOverflow` when the body exceeds `maxBytes`.
 */
export async function readTextCapped(
  source: Request | Response,
  maxBytes: number,
  onOverflow: () => Error,
): Promise<string> {
  const declaredHeader = source.headers?.get("content-length") ?? null;
  if (declaredHeader !== null) {
    const declared = Number(declaredHeader);
    if (Number.isFinite(declared) && declared > maxBytes) {
      await source.body?.cancel().catch(() => {});
      throw onOverflow();
    }
  }

  const body = source.body;
  if (body !== null && body !== undefined && typeof body.getReader === "function") {
    const reader = body.getReader();
    const decoder = new TextDecoder("utf-8", { ignoreBOM: true });
    let totalBytes = 0;
    let text = "";
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) {
          break;
        }
        if (value) {
          totalBytes += value.byteLength;
          if (totalBytes > maxBytes) {
            await reader.cancel().catch(() => {});
            throw onOverflow();
          }
          text += decoder.decode(value, { stream: true });
        }
      }
    } finally {
      reader.releaseLock();
    }
    return text + decoder.decode();
  }

  const text = await source.text();
  if (utf8ByteLength(text) > maxBytes) {
    throw onOverflow();
  }
  return text;
}

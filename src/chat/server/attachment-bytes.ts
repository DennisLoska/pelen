/**
 * Bounded Web-standard stream reading and chunked base64 encoding for Chat Attachments.
 *
 * Web-standard Core module with zero `Buffer` usage or large-array spread calls.
 */

const BASE64_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
/** Must be a multiple of 3 so every chunk aligns on base64 triplet boundaries. */
const BASE64_CHUNK_BYTES = 24_576;

function createAbortError(signal?: AbortSignal): Error {
  if (signal?.reason instanceof Error) {
    return signal.reason;
  }
  const message =
    typeof signal?.reason === "string" && signal.reason.length > 0
      ? signal.reason
      : "The operation was aborted.";
  const error = new Error(message);
  error.name = "AbortError";
  return error;
}

async function cancelQuietly(
  reader: ReadableStreamDefaultReader<Uint8Array>,
  reason: unknown,
): Promise<void> {
  try {
    await reader.cancel(reason);
  } catch {
    // Best-effort cancellation on error or abort.
  }
}

/**
 * Drains a binary `ReadableStream` into one contiguous `Uint8Array` with strict byte-cap
 * and cancellation enforcement.
 *
 * Checks abort status and cumulative byte limits before retaining each chunk, cancels the
 * upstream reader on overflow, abort or length mismatch, and always releases the reader lock.
 *
 * @param stream - Source byte stream.
 * @param maxBytes - Maximum bytes permitted from the stream (non-negative safe integer).
 * @param signal - Optional cancellation signal.
 * @param expectedBytes - Optional exact byte count the stream must yield.
 * @returns Resolves to the concatenated bytes.
 */
export async function readAttachmentBytes(
  stream: ReadableStream<Uint8Array>,
  maxBytes: number,
  signal?: AbortSignal,
  expectedBytes?: number,
): Promise<Uint8Array> {
  if (!Number.isSafeInteger(maxBytes) || maxBytes < 0) {
    throw new RangeError("maxBytes must be a non-negative safe integer.");
  }
  if (expectedBytes !== undefined && (!Number.isSafeInteger(expectedBytes) || expectedBytes < 0)) {
    throw new RangeError("expectedBytes must be a non-negative safe integer.");
  }

  const reader = stream.getReader();
  let finished = false;
  let abortCancelPromise: Promise<void> | undefined;
  let rejectOnAbort: ((reason: Error) => void) | undefined;

  const onAbort = (): void => {
    const error = createAbortError(signal);
    if (abortCancelPromise === undefined) {
      abortCancelPromise = cancelQuietly(reader, error);
    }
    rejectOnAbort?.(error);
  };

  try {
    if (signal?.aborted) {
      const error = createAbortError(signal);
      await cancelQuietly(reader, error);
      finished = true;
      throw error;
    }
    if (expectedBytes !== undefined && expectedBytes > maxBytes) {
      const error = new RangeError(
        `Expected attachment size (${expectedBytes} bytes) exceeds limit (${maxBytes} bytes).`,
      );
      await cancelQuietly(reader, error);
      finished = true;
      throw error;
    }

    const abortPromise =
      signal === undefined
        ? undefined
        : new Promise<never>((_, reject) => {
            rejectOnAbort = reject;
            signal.addEventListener("abort", onAbort, { once: true });
          });
    // Prevent unhandled rejection if the stream completes or fails before the race awaits it.
    abortPromise?.catch(() => undefined);

    const chunks: Uint8Array[] = [];
    let total = 0;

    for (;;) {
      if (signal?.aborted) {
        throw createAbortError(signal);
      }

      const readPromise = reader.read();
      const result =
        abortPromise === undefined
          ? await readPromise
          : await Promise.race([readPromise, abortPromise]);

      if (signal?.aborted) {
        throw createAbortError(signal);
      }
      if (result.done) {
        finished = true;
        break;
      }

      const chunk = result.value;
      if (!(chunk instanceof Uint8Array)) {
        throw new TypeError("Attachment stream yielded a non-Uint8Array chunk.");
      }

      const nextTotal = total + chunk.byteLength;
      if (nextTotal > maxBytes) {
        throw new RangeError(`Attachment stream exceeded maximum size of ${maxBytes} bytes.`);
      }
      if (expectedBytes !== undefined && nextTotal > expectedBytes) {
        throw new RangeError(
          `Attachment stream exceeded expected size of ${expectedBytes} bytes.`,
        );
      }

      if (chunk.byteLength > 0) {
        chunks.push(chunk);
        total = nextTotal;
      }
    }

    if (expectedBytes !== undefined && total !== expectedBytes) {
      throw new RangeError(
        `Attachment stream ended after ${total} bytes; expected ${expectedBytes} bytes.`,
      );
    }

    if (chunks.length === 0) {
      return new Uint8Array(0);
    }
    if (chunks.length === 1) {
      return chunks[0]!.slice();
    }

    const out = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) {
      out.set(chunk, offset);
      offset += chunk.byteLength;
    }
    return out;
  } catch (error) {
    if (!finished) {
      if (abortCancelPromise !== undefined) {
        await abortCancelPromise;
      } else {
        await cancelQuietly(reader, error);
      }
    }
    throw error;
  } finally {
    signal?.removeEventListener("abort", onAbort);
    reader.releaseLock();
  }
}

/**
 * Encodes binary bytes into standard RFC 4648 base64 using 3-byte-aligned chunks.
 *
 * Safe for multi-megabyte payloads on every Web-standard Runtime without stack overflow.
 *
 * @param bytes - Binary payload to encode.
 * @returns Base64-encoded string.
 */
export function encodeAttachmentBase64(bytes: Uint8Array): string {
  const length = bytes.byteLength;
  if (length === 0) {
    return "";
  }

  const parts: string[] = [];
  for (let start = 0; start < length; start += BASE64_CHUNK_BYTES) {
    const end = Math.min(start + BASE64_CHUNK_BYTES, length);
    const fullTripletEnd = start + Math.floor((end - start) / 3) * 3;
    let chunk = "";

    for (let index = start; index < fullTripletEnd; index += 3) {
      const b0 = bytes[index]!;
      const b1 = bytes[index + 1]!;
      const b2 = bytes[index + 2]!;
      chunk +=
        BASE64_ALPHABET[b0 >> 2]! +
        BASE64_ALPHABET[((b0 & 0x03) << 4) | (b1 >> 4)]! +
        BASE64_ALPHABET[((b1 & 0x0f) << 2) | (b2 >> 6)]! +
        BASE64_ALPHABET[b2 & 0x3f]!;
    }

    const remaining = end - fullTripletEnd;
    if (remaining === 1) {
      const b0 = bytes[fullTripletEnd]!;
      chunk +=
        BASE64_ALPHABET[b0 >> 2]! +
        BASE64_ALPHABET[(b0 & 0x03) << 4]! +
        "==";
    } else if (remaining === 2) {
      const b0 = bytes[fullTripletEnd]!;
      const b1 = bytes[fullTripletEnd + 1]!;
      chunk +=
        BASE64_ALPHABET[b0 >> 2]! +
        BASE64_ALPHABET[((b0 & 0x03) << 4) | (b1 >> 4)]! +
        BASE64_ALPHABET[(b1 & 0x0f) << 2]! +
        "=";
    }

    parts.push(chunk);
  }

  return parts.join("");
}

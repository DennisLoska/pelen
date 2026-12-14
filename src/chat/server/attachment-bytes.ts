/**
 * Bounded Web-standard stream reading and chunked base64 encoding for Chat Attachments.
 *
 * Web-standard Core module with zero `Buffer` usage or large-array spread calls.
 */

const BASE64_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
/** Must be a multiple of 3 so every chunk aligns on base64 triplet boundaries. */
const BASE64_CHUNK_BYTES = 24_576;
/** Initial capacity for the owned byte accumulator before doubling up to the byte limit. */
const INITIAL_BUFFER_BYTES = 8_192;

type StreamReadResult = Awaited<ReturnType<ReadableStreamDefaultReader<Uint8Array>["read"]>>;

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

function cancelReaderBestEffort(
  reader: ReadableStreamDefaultReader<Uint8Array>,
  reason: unknown,
): void {
  try {
    void reader.cancel(reason).catch(() => undefined);
  } catch {
    // Best-effort cancellation on error or abort.
  }
}

/**
 * Drains a binary `ReadableStream` into one contiguous `Uint8Array` with strict byte-cap
 * and cancellation enforcement.
 *
 * Checks abort status and cumulative byte limits before copying each non-empty chunk into a
 * bounded owned buffer, initiates best-effort cancellation without awaiting an unbounded
 * upstream `cancel()` promise, and always releases the reader lock.
 *
 * @param stream - Source byte stream.
 * @param maxBytes - Maximum bytes permitted from the stream (non-negative safe integer).
 * @param signal - Optional cancellation signal.
 * @param expectedBytes - Optional exact byte count the stream must yield.
 * @returns Resolves to an exact-sized independently owned `Uint8Array`.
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
  let cancelInitiated = false;
  let listenerRegistered = false;
  let rejectActiveRead: ((reason: Error) => void) | undefined;

  const cancelOnce = (reason: unknown): void => {
    if (!cancelInitiated) {
      cancelInitiated = true;
      cancelReaderBestEffort(reader, reason);
    }
  };

  const onAbort = (): void => {
    const error = createAbortError(signal);
    cancelOnce(error);
    const rejectStep = rejectActiveRead;
    rejectActiveRead = undefined;
    rejectStep?.(error);
  };

  const readNext = (): Promise<StreamReadResult> => {
    if (signal === undefined) {
      return reader.read();
    }
    if (signal.aborted) {
      return Promise.reject(createAbortError(signal));
    }
    return new Promise<StreamReadResult>((resolve, reject) => {
      let settled = false;
      const finishResolve = (value: StreamReadResult): void => {
        if (settled) {
          return;
        }
        settled = true;
        rejectActiveRead = undefined;
        resolve(value);
      };
      const finishReject = (reason: unknown): void => {
        if (settled) {
          return;
        }
        settled = true;
        rejectActiveRead = undefined;
        reject(reason);
      };
      rejectActiveRead = finishReject;
      try {
        reader.read().then(finishResolve, finishReject);
      } catch (error) {
        finishReject(error);
      }
    });
  };

  try {
    if (signal?.aborted) {
      const error = createAbortError(signal);
      cancelOnce(error);
      finished = true;
      throw error;
    }
    if (expectedBytes !== undefined && expectedBytes > maxBytes) {
      const error = new RangeError(
        `Expected attachment size (${expectedBytes} bytes) exceeds limit (${maxBytes} bytes).`,
      );
      cancelOnce(error);
      finished = true;
      throw error;
    }

    if (signal !== undefined) {
      signal.addEventListener("abort", onAbort, { once: true });
      listenerRegistered = true;
    }

    const capacityLimit =
      expectedBytes !== undefined ? Math.min(maxBytes, expectedBytes) : maxBytes;
    let buffer: Uint8Array | undefined;
    let total = 0;

    for (;;) {
      if (signal?.aborted) {
        throw createAbortError(signal);
      }

      const result = await readNext();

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
      if (chunk.byteLength === 0) {
        continue;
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

      if (buffer === undefined) {
        const initialCapacity = Math.min(
          capacityLimit,
          Math.max(INITIAL_BUFFER_BYTES, nextTotal),
        );
        buffer = new Uint8Array(initialCapacity);
      } else if (nextTotal > buffer.byteLength) {
        const doubled =
          buffer.byteLength > capacityLimit - buffer.byteLength
            ? capacityLimit
            : buffer.byteLength * 2;
        const nextCapacity = Math.min(capacityLimit, Math.max(doubled, nextTotal));
        const grown = new Uint8Array(nextCapacity);
        grown.set(buffer.subarray(0, total), 0);
        buffer = grown;
      }

      buffer.set(chunk, total);
      total = nextTotal;
    }

    if (expectedBytes !== undefined && total !== expectedBytes) {
      throw new RangeError(
        `Attachment stream ended after ${total} bytes; expected ${expectedBytes} bytes.`,
      );
    }

    if (buffer === undefined || total === 0) {
      return new Uint8Array(0);
    }
    if (buffer.byteLength === total) {
      return buffer;
    }
    return buffer.slice(0, total);
  } catch (error) {
    if (!finished) {
      cancelOnce(error);
    }
    throw error;
  } finally {
    rejectActiveRead = undefined;
    if (listenerRegistered) {
      signal?.removeEventListener("abort", onAbort);
    }
    try {
      reader.releaseLock();
    } catch {
      // Best-effort lock release when an upstream cancel or read is still pending.
    }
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

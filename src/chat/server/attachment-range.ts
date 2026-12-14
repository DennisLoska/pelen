/**
 * Single HTTP byte-range parsing and bounded stream slicing for Chat Attachment downloads.
 *
 * Web-standard Core module with zero Node built-ins or Node globals.
 *
 * @module
 */

/** A validated, inclusive single byte range `[start..end]` with exact `length = end - start + 1`. */
export interface ByteRange {
  readonly start: number;
  readonly end: number;
  readonly length: number;
}

const SINGLE_BYTE_RANGE_RE = /^bytes=(\d*)-(\d*)$/i;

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

/**
 * Parses a single HTTP `Range` header against a known byte `size`.
 *
 * Supports `bytes=start-end` (clamping valid upper bounds to `size - 1`), `bytes=start-`, and
 * `bytes=-suffix`. Rejects multiple ranges, reversed ranges, malformed syntax, zero suffixes
 * (`bytes=-0`), non-safe integers, non-positive sizes, and out-of-bounds starts by returning `null`.
 *
 * @param header - Raw `Range` request header value.
 * @param size - Total attachment size in bytes.
 * @returns The resolved inclusive {@link ByteRange}, or `null` when invalid or unsatisfiable.
 */
export function parseSingleByteRange(header: string, size: number): ByteRange | null {
  if (typeof header !== "string" || !Number.isSafeInteger(size) || size <= 0) {
    return null;
  }
  const trimmed = header.trim();
  const match = SINGLE_BYTE_RANGE_RE.exec(trimmed);
  if (match === null) {
    return null;
  }

  const startRaw = match[1]!;
  const endRaw = match[2]!;
  if (startRaw.length === 0 && endRaw.length === 0) {
    return null;
  }

  let start: number;
  let end: number;

  if (startRaw.length === 0) {
    // Suffix range: bytes=-<suffix>
    const suffix = Number(endRaw);
    if (!Number.isSafeInteger(suffix) || suffix <= 0) {
      return null;
    }
    start = Math.max(0, size - suffix);
    end = size - 1;
  } else if (endRaw.length === 0) {
    // Open-ended range: bytes=<start>-
    start = Number(startRaw);
    if (!Number.isSafeInteger(start) || start < 0 || start >= size) {
      return null;
    }
    end = size - 1;
  } else {
    // Closed range: bytes=<start>-<end>
    start = Number(startRaw);
    const rawEnd = Number(endRaw);
    if (
      !Number.isSafeInteger(start) ||
      !Number.isSafeInteger(rawEnd) ||
      start < 0 ||
      rawEnd < start ||
      start >= size
    ) {
      return null;
    }
    end = Math.min(rawEnd, size - 1);
  }

  const length = end - start + 1;
  if (!Number.isSafeInteger(length) || length <= 0) {
    return null;
  }
  return { start, end, length };
}

/**
 * Wraps a binary `ReadableStream` to emit only bytes `[range.start..range.end]` and cancel the
 * upstream reader immediately after `range.end` is emitted, when the consumer cancels the response
 * body, or when `signal` aborts.
 *
 * @param source - Underlying attachment byte stream.
 * @param range - Inclusive byte range to emit.
 * @param signal - Optional request abort signal.
 * @returns A bounded, cancellable `ReadableStream<Uint8Array>`.
 */
export function sliceAttachmentStream(
  source: ReadableStream<Uint8Array>,
  range: ByteRange,
  signal?: AbortSignal,
): ReadableStream<Uint8Array> {
  const reader = source.getReader();
  const { start, end, length } = range;
  let offset = 0;
  let emitted = 0;
  let finished = false;
  let cleanupPromise: Promise<void> | undefined;
  let streamController: ReadableStreamDefaultController<Uint8Array> | undefined;

  const cleanup = (cancelUpstream: boolean, reason?: unknown): Promise<void> => {
    if (cleanupPromise !== undefined) {
      return cleanupPromise;
    }
    finished = true;
    signal?.removeEventListener("abort", onAbort);
    cleanupPromise = (async () => {
      if (cancelUpstream) {
        try {
          await reader.cancel(reason);
        } catch {
          // Best-effort cancellation on completion, cancel or abort.
        }
      }
      try {
        reader.releaseLock();
      } catch {
        // Lock may already be released.
      }
    })();
    return cleanupPromise;
  };

  const onAbort = (): void => {
    const reason = createAbortError(signal);
    if (!finished && streamController !== undefined) {
      try {
        streamController.error(reason);
      } catch {
        // Stream may already be closed or errored.
      }
    }
    void cleanup(true, reason);
  };

  return new ReadableStream<Uint8Array>(
    {
      start(controller) {
        streamController = controller;
        if (signal !== undefined) {
          if (signal.aborted) {
            onAbort();
          } else {
            signal.addEventListener("abort", onAbort, { once: true });
          }
        }
      },
      async pull(controller) {
        if (finished) return;
        try {
          for (;;) {
            if (signal?.aborted) {
              const reason = createAbortError(signal);
              await cleanup(true, reason);
              try {
                controller.error(reason);
              } catch {
                // Stream may already be closed or errored.
              }
              return;
            }
            const result = await reader.read();
            if (finished) return;
            if (result.done) {
              await cleanup(false);
              try {
                if (emitted < length) {
                  controller.error(
                    new Error("Attachment stream ended before delivering expected bytes."),
                  );
                } else {
                  controller.close();
                }
              } catch {
                // Stream may already be closed or errored.
              }
              return;
            }
            const chunk = result.value;
            if (!(chunk instanceof Uint8Array)) {
              const error = new TypeError("Attachment stream yielded a non-Uint8Array chunk.");
              await cleanup(true, error);
              try {
                controller.error(error);
              } catch {
                // Stream may already be closed or errored.
              }
              return;
            }
            const chunkStart = offset;
            const chunkEnd = offset + chunk.byteLength;
            offset = chunkEnd;

            const sliceStart = Math.max(start, chunkStart);
            const sliceEnd = Math.min(end + 1, chunkEnd);
            if (sliceStart < sliceEnd) {
              const slice =
                sliceStart === chunkStart && sliceEnd === chunkEnd
                  ? chunk
                  : chunk.subarray(sliceStart - chunkStart, sliceEnd - chunkStart);
              emitted += slice.byteLength;
              controller.enqueue(slice);
              if (emitted >= length) {
                await cleanup(true);
                try {
                  controller.close();
                } catch {
                  // Stream may have been cancelled while cancelling upstream.
                }
              }
              return;
            }
          }
        } catch (error) {
          await cleanup(true, error);
          try {
            controller.error(error);
          } catch {
            // Stream may already be closed or errored.
          }
        }
      },
      async cancel(reason) {
        await cleanup(true, reason);
      },
    },
    { highWaterMark: 0 },
  );
}

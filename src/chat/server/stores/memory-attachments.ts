/**
 * In-memory principal-scoped {@link ChatAttachmentStore} implementation.
 *
 * Web-standard Core module with zero Node built-ins or Node globals.
 */

import { isManagedAttachmentId } from "../../attachment-policy.js";
import {
  ChatAttachmentCapacityError,
  assertValidAttachmentPrincipal,
  generateAttachmentId,
  type ChatAttachmentStore,
  type StoredChatAttachment,
} from "../attachment-store.js";

const DEFAULT_MAX_BYTES = 67_108_864;
const DEFAULT_MAX_ENTRIES = 256;
const STREAM_CHUNK_BYTES = 16_384;

/** Options for {@link memoryAttachmentStore}. */
export interface MemoryAttachmentStoreOptions {
  /**
   * Maximum total bytes retained across all principals; must be a positive safe integer.
   * @default 67108864
   */
  maxBytes?: number;
  /**
   * Maximum total attachments retained across all principals; must be a positive safe integer.
   * @default 256
   */
  maxEntries?: number;
  /**
   * Time source for `createdAt`, in Unix epoch milliseconds.
   * @default () => Date.now() — reads the current time on each call.
   */
  now?: () => number;
}

interface StoredEntry {
  readonly meta: StoredChatAttachment;
  readonly bytes: Uint8Array;
}

function assertPositiveSafeInteger(name: string, value: number): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value <= 0) {
    throw new RangeError(`${name} must be a positive safe integer.`);
  }
  return value;
}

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

function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) {
    throw createAbortError(signal);
  }
}

function cloneMetadata(meta: StoredChatAttachment): StoredChatAttachment {
  return {
    id: meta.id,
    name: meta.name,
    mimeType: meta.mimeType,
    size: meta.size,
    createdAt: meta.createdAt,
  };
}

function createClonedByteStream(
  source: Uint8Array,
  signal?: AbortSignal,
): ReadableStream<Uint8Array> {
  let offset = 0;
  let closed = false;
  let onAbort: (() => void) | undefined;

  const cleanup = (): void => {
    if (signal !== undefined && onAbort !== undefined) {
      signal.removeEventListener("abort", onAbort);
      onAbort = undefined;
    }
  };

  return new ReadableStream<Uint8Array>(
    {
      start(controller) {
        if (signal === undefined) {
          return;
        }
        if (signal.aborted) {
          closed = true;
          controller.error(createAbortError(signal));
          return;
        }
        onAbort = (): void => {
          if (closed) {
            return;
          }
          closed = true;
          cleanup();
          try {
            controller.error(createAbortError(signal));
          } catch {
            // Stream was already closed or errored.
          }
        };
        signal.addEventListener("abort", onAbort, { once: true });
      },
      pull(controller) {
        if (closed) {
          return;
        }
        if (signal?.aborted) {
          closed = true;
          cleanup();
          controller.error(createAbortError(signal));
          return;
        }
        if (offset >= source.byteLength) {
          closed = true;
          cleanup();
          controller.close();
          return;
        }
        const nextOffset = Math.min(offset + STREAM_CHUNK_BYTES, source.byteLength);
        const chunk = new Uint8Array(source.subarray(offset, nextOffset));
        offset = nextOffset;
        controller.enqueue(chunk);
      },
      cancel() {
        closed = true;
        cleanup();
      },
    },
    { highWaterMark: 0 },
  );
}

/**
 * Creates an in-memory {@link ChatAttachmentStore} for development, tests and single-process servers.
 *
 * Enforces {@link MemoryAttachmentStoreOptions.maxBytes} and
 * {@link MemoryAttachmentStoreOptions.maxEntries} globally across all principals without evicting
 * existing attachments, clones binary payloads defensively on write and read, and isolates every
 * operation by principal.
 *
 * @param options - Capacity limits and clock configuration.
 * @returns A ready {@link ChatAttachmentStore}.
 * @remarks Attachments are lost on restart and are not shared between processes. Throws a
 * `RangeError` when `maxBytes` or `maxEntries` is not a positive safe integer, and rejects with
 * {@link ChatAttachmentCapacityError} when an upload would exceed configured limits.
 * @example
 * ```ts
 * import { memoryAttachmentStore } from "@pelen/kit/chat/server";
 *
 * const store = memoryAttachmentStore({
 *   maxBytes: 32 * 1024 * 1024,
 *   maxEntries: 128,
 * });
 * const stored = await store.put("user-1", {
 *   name: "photo.png",
 *   mimeType: "image/png",
 *   bytes: new Uint8Array([0x89, 0x50, 0x4e, 0x47]),
 * });
 * const meta = await store.stat("user-1", stored.id);
 * ```
 */
export function memoryAttachmentStore(
  options: MemoryAttachmentStoreOptions = {},
): ChatAttachmentStore {
  const maxBytes = assertPositiveSafeInteger("maxBytes", options.maxBytes ?? DEFAULT_MAX_BYTES);
  const maxEntries = assertPositiveSafeInteger(
    "maxEntries",
    options.maxEntries ?? DEFAULT_MAX_ENTRIES,
  );
  const now = options.now ?? ((): number => Date.now());

  const principals = new Map<string, Map<string, StoredEntry>>();
  let totalBytes = 0;
  let totalEntries = 0;

  return {
    async put(principal, input, signal) {
      assertValidAttachmentPrincipal(principal);
      throwIfAborted(signal);
      if (!(input.bytes instanceof Uint8Array)) {
        throw new TypeError("Chat attachment input bytes must be a Uint8Array.");
      }

      const bytes = new Uint8Array(input.bytes);
      if (totalEntries + 1 > maxEntries) {
        throw new ChatAttachmentCapacityError(
          `Chat attachment store entry limit (${maxEntries}) exceeded.`,
        );
      }
      if (totalBytes + bytes.byteLength > maxBytes) {
        throw new ChatAttachmentCapacityError(
          `Chat attachment store byte limit (${maxBytes}) exceeded.`,
        );
      }

      let bucket = principals.get(principal);
      if (bucket === undefined) {
        bucket = new Map<string, StoredEntry>();
        principals.set(principal, bucket);
      }

      let id = generateAttachmentId();
      while (bucket.has(id)) {
        id = generateAttachmentId();
      }

      const meta: StoredChatAttachment = {
        id,
        name: input.name,
        mimeType: input.mimeType,
        size: bytes.byteLength,
        createdAt: now(),
      };

      bucket.set(id, { meta, bytes });
      totalEntries += 1;
      totalBytes += bytes.byteLength;

      return cloneMetadata(meta);
    },

    async stat(principal, id, signal) {
      assertValidAttachmentPrincipal(principal);
      throwIfAborted(signal);
      if (!isManagedAttachmentId(id)) {
        return null;
      }
      const entry = principals.get(principal)?.get(id);
      return entry === undefined ? null : cloneMetadata(entry.meta);
    },

    async read(principal, id, signal) {
      assertValidAttachmentPrincipal(principal);
      throwIfAborted(signal);
      if (!isManagedAttachmentId(id)) {
        return null;
      }
      const entry = principals.get(principal)?.get(id);
      if (entry === undefined) {
        return null;
      }
      return createClonedByteStream(entry.bytes, signal);
    },

    async delete(principal, id, signal) {
      assertValidAttachmentPrincipal(principal);
      throwIfAborted(signal);
      if (!isManagedAttachmentId(id)) {
        return false;
      }
      const bucket = principals.get(principal);
      const entry = bucket?.get(id);
      if (bucket === undefined || entry === undefined) {
        return false;
      }
      bucket.delete(id);
      if (bucket.size === 0) {
        principals.delete(principal);
      }
      totalEntries -= 1;
      totalBytes -= entry.bytes.byteLength;
      return true;
    },
  };
}

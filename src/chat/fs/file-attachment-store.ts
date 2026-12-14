/**
 * Atomic filesystem-backed {@link ChatAttachmentStore} implementation.
 *
 * Host Entry Point module requiring Host Capability `fs` (Node, Bun or Deno).
 */

import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { constants as fsConstants, type BigIntStats } from "node:fs";
import { chmod, link, lstat, mkdir, open, unlink, type FileHandle } from "node:fs/promises";
import { join, resolve, sep } from "node:path";
import { isManagedAttachmentId } from "../attachment-policy.js";
import {
  assertValidAttachmentPrincipal,
  generateAttachmentId,
  type ChatAttachmentStore,
  type StoredChatAttachment,
} from "../server/attachment-store.js";
import { validateStoredAttachmentMetadata } from "../server/attachment-validation.js";

const CONTAINER_MAGIC = Uint8Array.from([0x50, 0x45, 0x4c, 0x45, 0x4e, 0x41, 0x54, 0x31]); // "PELENAT1"
const HEADER_BYTES = 12;
const MAX_METADATA_BYTES = 4096;
const SHA256_HEX_PATTERN = /^[0-9a-f]{64}$/;
const WRITE_CHUNK_BYTES = 65_536;
const STREAM_CHUNK_BYTES = 16_384;
const MAX_ID_COLLISION_ATTEMPTS = 8;
const DIR_MODE = 0o700;
const FILE_MODE = 0o600;
const CORRUPT_RECORD_MESSAGE = "Chat attachment container is corrupt or invalid.";
const NON_REGULAR_RECORD_MESSAGE = "Chat attachment container path must be a regular file.";
const VALIDATION_PLACEHOLDER_ID = "att_00000000000000000000000000000000";

const DEFAULT_NO_FOLLOW_FLAG = fsConstants.O_NOFOLLOW ?? 0;

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder("utf-8", { fatal: true });

/** Options for {@link fileAttachmentStore}. */
export interface FileAttachmentStoreOptions {
  /**
   * Private root directory holding `PELENAT1` attachment container files.
   *
   * Must be a non-empty, non-whitespace-only path located outside any public web
   * root; the store assumes this root directory is trusted and resolves it once
   * at construction time via `path.resolve`.
   */
  directory: string;
  /**
   * Time source for `createdAt`, in Unix epoch milliseconds.
   * @default () => Date.now() — reads the current time on each call.
   */
  now?: () => number;
}

/** @internal Internal filesystem hooks for testing the no-`O_NOFOLLOW` fallback path. */
export interface FileAttachmentStoreInternalHooks {
  readonly noFollowFlag?: number;
  readonly open?: typeof open;
  readonly lstat?: typeof lstat;
}

interface VerifiedContainer {
  readonly handle: FileHandle;
  readonly path: string;
  readonly meta: StoredChatAttachment;
  readonly payloadOffset: number;
}

function sameFileIdentity(
  entryStat: { readonly dev: number | bigint; readonly ino: number | bigint },
  handleStat: { readonly dev: number | bigint; readonly ino: number | bigint },
): boolean {
  if (
    (typeof entryStat.dev !== "bigint" && !Number.isInteger(entryStat.dev)) ||
    (typeof entryStat.ino !== "bigint" && !Number.isInteger(entryStat.ino)) ||
    typeof entryStat.dev !== typeof handleStat.dev ||
    typeof entryStat.ino !== typeof handleStat.ino
  ) {
    return false;
  }
  return entryStat.dev === handleStat.dev && entryStat.ino === handleStat.ino;
}

function statByteSize(size: number | bigint): number {
  if (typeof size === "bigint") {
    return size >= 0n && size <= BigInt(Number.MAX_SAFE_INTEGER)
      ? Number(size)
      : Number.POSITIVE_INFINITY;
  }
  return size;
}

function getFsErrorCode(error: unknown): string | undefined {
  if (typeof error === "object" && error !== null && "code" in error) {
    const code = (error as { code?: unknown }).code;
    return typeof code === "string" ? code : undefined;
  }
  return undefined;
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

function sha256Digest(value: string): Buffer {
  return createHash("sha256").update(value, "utf8").digest();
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

function hasMagicHeader(header: Uint8Array): boolean {
  if (header.byteLength < CONTAINER_MAGIC.byteLength) {
    return false;
  }
  for (let index = 0; index < CONTAINER_MAGIC.byteLength; index += 1) {
    if (header[index] !== CONTAINER_MAGIC[index]) {
      return false;
    }
  }
  return true;
}

async function readExact(handle: FileHandle, length: number, position: number): Promise<Uint8Array> {
  const out = new Uint8Array(length);
  let totalRead = 0;
  while (totalRead < length) {
    const { bytesRead } = await handle.read(out, totalRead, length - totalRead, position + totalRead);
    if (bytesRead === 0) {
      throw new Error(CORRUPT_RECORD_MESSAGE);
    }
    totalRead += bytesRead;
  }
  return out;
}

async function writeChunked(
  handle: FileHandle,
  bytes: Uint8Array,
  signal?: AbortSignal,
): Promise<void> {
  let offset = 0;
  while (offset < bytes.byteLength) {
    throwIfAborted(signal);
    const chunkEnd = Math.min(offset + WRITE_CHUNK_BYTES, bytes.byteLength);
    let written = offset;
    while (written < chunkEnd) {
      const { bytesWritten } = await handle.write(bytes, written, chunkEnd - written);
      if (bytesWritten <= 0) {
        throw new Error("Short write while persisting chat attachment container.");
      }
      written += bytesWritten;
    }
    offset = chunkEnd;
  }
}

function encodeHeaderAndMetadata(
  meta: StoredChatAttachment,
  principalSha256: string,
): Uint8Array {
  const metaJson = JSON.stringify({
    id: meta.id,
    name: meta.name,
    mimeType: meta.mimeType,
    size: meta.size,
    createdAt: meta.createdAt,
    principalSha256,
  });
  const metaBytes = textEncoder.encode(metaJson);
  if (metaBytes.byteLength === 0 || metaBytes.byteLength > MAX_METADATA_BYTES) {
    throw new RangeError(
      `Serialized chat attachment metadata exceeds ${MAX_METADATA_BYTES} UTF-8 bytes.`,
    );
  }
  const headerAndMeta = new Uint8Array(HEADER_BYTES + metaBytes.byteLength);
  headerAndMeta.set(CONTAINER_MAGIC, 0);
  new DataView(headerAndMeta.buffer, headerAndMeta.byteOffset, headerAndMeta.byteLength).setUint32(
    8,
    metaBytes.byteLength,
    false,
  );
  headerAndMeta.set(metaBytes, HEADER_BYTES);
  return headerAndMeta;
}

function createFilePayloadStream(
  handle: FileHandle,
  payloadOffset: number,
  payloadSize: number,
  signal?: AbortSignal,
): ReadableStream<Uint8Array> {
  const payloadEnd = payloadOffset + payloadSize;
  let position = payloadOffset;
  let finished = false;
  let canceled = false;
  let handleClosed = false;
  let activeRead: Promise<unknown> | undefined;
  let closePromise: Promise<void> | undefined;
  let onAbort: (() => void) | undefined;

  const removeAbortListener = (): void => {
    if (signal !== undefined && onAbort !== undefined) {
      signal.removeEventListener("abort", onAbort);
      onAbort = undefined;
    }
  };

  const closeHandle = (): Promise<void> => {
    removeAbortListener();
    if (closePromise !== undefined) {
      return closePromise;
    }
    if (activeRead === undefined) {
      handleClosed = true;
      closePromise = handle.close().catch(() => undefined);
      return closePromise;
    }
    closePromise = (async (): Promise<void> => {
      await activeRead.catch(() => undefined);
      if (!handleClosed) {
        handleClosed = true;
        await handle.close().catch(() => undefined);
      }
    })();
    return closePromise;
  };

  return new ReadableStream<Uint8Array>(
    {
      start(controller) {
        if (signal === undefined) {
          return;
        }
        if (signal.aborted) {
          finished = true;
          void closeHandle();
          controller.error(createAbortError(signal));
          return;
        }
        onAbort = (): void => {
          if (finished) {
            return;
          }
          finished = true;
          void closeHandle();
          try {
            controller.error(createAbortError(signal));
          } catch {
            // Stream was already closed or errored.
          }
        };
        signal.addEventListener("abort", onAbort, { once: true });
      },

      async pull(controller) {
        if (finished) {
          return;
        }
        if (signal?.aborted) {
          finished = true;
          await closeHandle();
          if (!canceled) {
            controller.error(createAbortError(signal));
          }
          return;
        }
        const remaining = payloadEnd - position;
        if (remaining <= 0) {
          finished = true;
          await closeHandle();
          if (!canceled) {
            controller.close();
          }
          return;
        }

        const toRead = Math.min(STREAM_CHUNK_BYTES, remaining);
        const buffer = new Uint8Array(toRead);
        let bytesRead: number;
        try {
          const readOp = handle.read(buffer, 0, toRead, position);
          activeRead = readOp;
          const result = await readOp;
          bytesRead = result.bytesRead;
        } catch (error) {
          activeRead = undefined;
          if (!finished) {
            finished = true;
            await closeHandle();
            if (!canceled) {
              controller.error(error);
            }
          }
          return;
        } finally {
          activeRead = undefined;
        }

        if (finished) {
          await closeHandle();
          return;
        }
        if (signal?.aborted) {
          finished = true;
          await closeHandle();
          if (!canceled) {
            controller.error(createAbortError(signal));
          }
          return;
        }
        if (bytesRead === 0) {
          finished = true;
          await closeHandle();
          if (!canceled) {
            controller.error(new Error(CORRUPT_RECORD_MESSAGE));
          }
          return;
        }

        position += bytesRead;
        const chunk = bytesRead === toRead ? buffer : buffer.slice(0, bytesRead);
        controller.enqueue(chunk);

        if (position >= payloadEnd) {
          finished = true;
          await closeHandle();
          if (!canceled) {
            controller.close();
          }
        }
      },

      async cancel() {
        canceled = true;
        finished = true;
        await closeHandle();
      },
    },
    { highWaterMark: 0 },
  );
}

/**
 * Creates a filesystem-backed File Attachment Store implementing `ChatAttachmentStore`
 * with atomic single-file `PELENAT1` containers, constant-time principal isolation and
 * fail-closed corruption checks.
 *
 * Requires Host Capability `fs` (Node, Bun or Deno). Never import from edge bundles.
 *
 * @param options - Private storage directory and optional clock configuration.
 * @returns A ready `ChatAttachmentStore` persisting each attachment as `<id>.asset`
 *   under `options.directory`.
 * @remarks
 * Assumes `options.directory` is a private, trusted directory outside any public web
 * root; the path is resolved once at construction and created on demand with `0o700`
 * permissions (and containers with `0o600` on POSIX hosts).
 *
 * Throws a `TypeError` at construction when `options.directory` is empty or
 * whitespace-only. Read, stat and delete operations reject with an `Error` on malformed
 * containers, symlinks or non-regular files without disclosing target contents or
 * deleting the file; missing IDs, malformed IDs and foreign principals return `null`
 * or `false`.
 * @example
 * ```ts
 * import { fileAttachmentStore } from "@pelen/kit/chat/fs";
 *
 * const store = fileAttachmentStore({
 *   directory: "./.pelen/chat-attachments",
 * });
 * const stored = await store.put("user-1", {
 *   name: "photo.png",
 *   mimeType: "image/png",
 *   bytes: new Uint8Array([0x89, 0x50, 0x4e, 0x47]),
 * });
 * const meta = await store.stat("user-1", stored.id);
 * ```
 */
export function fileAttachmentStore(options: FileAttachmentStoreOptions): ChatAttachmentStore {
  return createFileAttachmentStore(options);
}

/** @internal Creates a {@link fileAttachmentStore} with optional internal hooks for testing. */
export function createFileAttachmentStoreForTest(
  options: FileAttachmentStoreOptions,
  hooks: FileAttachmentStoreInternalHooks = {},
): ChatAttachmentStore {
  return createFileAttachmentStore(options, hooks);
}

function createFileAttachmentStore(
  options: FileAttachmentStoreOptions,
  hooks: FileAttachmentStoreInternalHooks = {},
): ChatAttachmentStore {
  if (typeof options.directory !== "string" || options.directory.trim().length === 0) {
    throw new TypeError("File attachment store directory must be a non-empty, non-whitespace string.");
  }
  if (options.now !== undefined && typeof options.now !== "function") {
    throw new TypeError("File attachment store now option must be a function when provided.");
  }

  const rootDir = resolve(options.directory);
  const rootPrefix = rootDir.endsWith(sep) ? rootDir : `${rootDir}${sep}`;
  const now = options.now ?? ((): number => Date.now());
  const noFollowFlag = hooks.noFollowFlag ?? DEFAULT_NO_FOLLOW_FLAG;
  const hasNoFollow = noFollowFlag !== 0;
  const openFn = hooks.open ?? open;
  const lstatFn = hooks.lstat ?? lstat;
  const openReadFlags = fsConstants.O_RDONLY | noFollowFlag | (fsConstants.O_NONBLOCK ?? 0);
  const openTempFlags = fsConstants.O_CREAT | fsConstants.O_EXCL | fsConstants.O_WRONLY | noFollowFlag;

  function resolveContainerPath(id: string): string {
    const candidate = resolve(rootDir, `${id}.asset`);
    if (!candidate.startsWith(rootPrefix)) {
      throw new Error("Resolved chat attachment path escapes store directory.");
    }
    return candidate;
  }

  async function ensureRootDirectory(): Promise<void> {
    const created = await mkdir(rootDir, { recursive: true, mode: DIR_MODE });
    if (created !== undefined && process.platform !== "win32") {
      await chmod(rootDir, DIR_MODE);
    }
  }

  async function openVerifiedContainer(
    principal: string,
    id: string,
    signal?: AbortSignal,
  ): Promise<VerifiedContainer | null> {
    assertValidAttachmentPrincipal(principal);
    throwIfAborted(signal);
    if (!isManagedAttachmentId(id)) {
      return null;
    }

    const filePath = resolveContainerPath(id);
    let entryStat: BigIntStats | undefined;
    if (!hasNoFollow) {
      try {
        entryStat = await lstatFn(filePath, { bigint: true });
      } catch (error) {
        if (getFsErrorCode(error) === "ENOENT") {
          return null;
        }
        throw error;
      }
      if (entryStat.isSymbolicLink() || !entryStat.isFile()) {
        throw new Error(NON_REGULAR_RECORD_MESSAGE);
      }
      throwIfAborted(signal);
    }

    let handle: FileHandle;
    try {
      handle = await openFn(filePath, openReadFlags);
    } catch (error) {
      const code = getFsErrorCode(error);
      if (code === "ENOENT") {
        return null;
      }
      if (code === "ELOOP" || code === "EISDIR") {
        throw new Error(NON_REGULAR_RECORD_MESSAGE, { cause: error });
      }
      throw error;
    }

    try {
      throwIfAborted(signal);
      let fileSize: number;
      if (entryStat !== undefined) {
        const st = await handle.stat({ bigint: true });
        if (!st.isFile() || !sameFileIdentity(entryStat, st)) {
          throw new Error(NON_REGULAR_RECORD_MESSAGE);
        }
        let postOpenStat: BigIntStats;
        try {
          postOpenStat = await lstatFn(filePath, { bigint: true });
        } catch {
          throwIfAborted(signal);
          await handle.close().catch(() => undefined);
          return null;
        }
        throwIfAborted(signal);
        if (
          postOpenStat.isSymbolicLink() ||
          !postOpenStat.isFile() ||
          !sameFileIdentity(postOpenStat, st)
        ) {
          await handle.close().catch(() => undefined);
          return null;
        }
        fileSize = statByteSize(st.size);
      } else {
        const st = await handle.stat();
        if (!st.isFile()) {
          throw new Error(NON_REGULAR_RECORD_MESSAGE);
        }
        fileSize = statByteSize(st.size);
      }
      if (!Number.isSafeInteger(fileSize) || fileSize < HEADER_BYTES) {
        throw new Error(CORRUPT_RECORD_MESSAGE);
      }

      const header = await readExact(handle, HEADER_BYTES, 0);
      if (!hasMagicHeader(header)) {
        throw new Error(CORRUPT_RECORD_MESSAGE);
      }

      const metaLength = new DataView(
        header.buffer,
        header.byteOffset,
        header.byteLength,
      ).getUint32(8, false);
      if (
        metaLength === 0 ||
        metaLength > MAX_METADATA_BYTES ||
        HEADER_BYTES + metaLength > fileSize
      ) {
        throw new Error(CORRUPT_RECORD_MESSAGE);
      }

      throwIfAborted(signal);
      const metaBytes = await readExact(handle, metaLength, HEADER_BYTES);
      let parsed: unknown;
      try {
        parsed = JSON.parse(textDecoder.decode(metaBytes));
      } catch {
        throw new Error(CORRUPT_RECORD_MESSAGE);
      }

      if (!validateStoredAttachmentMetadata(parsed, id)) {
        throw new Error(CORRUPT_RECORD_MESSAGE);
      }
      if (!Object.prototype.hasOwnProperty.call(parsed, "principalSha256")) {
        throw new Error(CORRUPT_RECORD_MESSAGE);
      }

      const storedDigestHex = (parsed as unknown as Record<string, unknown>).principalSha256;
      if (typeof storedDigestHex !== "string" || !SHA256_HEX_PATTERN.test(storedDigestHex)) {
        throw new Error(CORRUPT_RECORD_MESSAGE);
      }

      const payloadOffset = HEADER_BYTES + metaLength;
      if (fileSize !== payloadOffset + parsed.size) {
        throw new Error(CORRUPT_RECORD_MESSAGE);
      }

      throwIfAborted(signal);
      const callerDigest = sha256Digest(principal);
      const storedDigest = Buffer.from(storedDigestHex, "hex");
      if (
        storedDigest.byteLength !== callerDigest.byteLength ||
        !timingSafeEqual(storedDigest, callerDigest)
      ) {
        await handle.close().catch(() => undefined);
        return null;
      }

      return {
        handle,
        path: filePath,
        meta: cloneMetadata(parsed),
        payloadOffset,
      };
    } catch (error) {
      await handle.close().catch(() => undefined);
      throw error;
    }
  }

  return {
    async put(principal, input, signal) {
      assertValidAttachmentPrincipal(principal);
      throwIfAborted(signal);
      if (typeof input !== "object" || input === null || !(input.bytes instanceof Uint8Array)) {
        throw new TypeError("Chat attachment input bytes must be a Uint8Array.");
      }

      const { name, mimeType, bytes } = input;
      const createdAt = now();
      if (typeof createdAt !== "number") {
        throw new TypeError("Chat attachment timestamp must be a finite non-negative number.");
      }
      if (!Number.isFinite(createdAt) || createdAt < 0) {
        throw new RangeError("Chat attachment timestamp must be a finite non-negative number.");
      }
      if (
        !validateStoredAttachmentMetadata(
          {
            id: VALIDATION_PLACEHOLDER_ID,
            name,
            mimeType,
            size: bytes.byteLength,
            createdAt,
          },
          VALIDATION_PLACEHOLDER_ID,
        )
      ) {
        throw new TypeError(
          "Chat attachment metadata must contain a valid filename and normalized allowed MIME type.",
        );
      }

      const payload = new Uint8Array(bytes);
      const principalSha256 = sha256Digest(principal).toString("hex");

      let dirReady = false;

      for (let attempt = 0; attempt < MAX_ID_COLLISION_ATTEMPTS; attempt += 1) {
        throwIfAborted(signal);
        const id = generateAttachmentId();
        const meta: StoredChatAttachment = {
          id,
          name,
          mimeType,
          size: payload.byteLength,
          createdAt,
        };
        const headerAndMeta = encodeHeaderAndMetadata(meta, principalSha256);
        if (!dirReady) {
          await ensureRootDirectory();
          dirReady = true;
          throwIfAborted(signal);
        }
        const finalPath = resolveContainerPath(id);
        const tempPath = join(rootDir, `.${randomBytes(16).toString("hex")}.tmp`);

        let handle: FileHandle | undefined;
        let tempCreated = false;
        let collision = false;

        try {
          handle = await openFn(tempPath, openTempFlags, FILE_MODE);
          tempCreated = true;

          await writeChunked(handle, headerAndMeta, signal);
          await writeChunked(handle, payload, signal);

          throwIfAborted(signal);
          if (process.platform !== "win32") {
            await handle.chmod(FILE_MODE);
          }
          await handle.sync();
          await handle.close();
          handle = undefined;

          throwIfAborted(signal);
          try {
            await link(tempPath, finalPath);
          } catch (error) {
            if (getFsErrorCode(error) === "EEXIST") {
              collision = true;
            } else {
              throw error;
            }
          }
        } finally {
          if (handle !== undefined) {
            await handle.close().catch(() => undefined);
          }
          if (tempCreated) {
            await unlink(tempPath).catch(() => undefined);
          }
        }

        if (!collision) {
          return cloneMetadata(meta);
        }
      }

      throw new Error("Failed to allocate a unique chat attachment identifier.");
    },

    async stat(principal, id, signal) {
      const verified = await openVerifiedContainer(principal, id, signal);
      if (verified === null) {
        return null;
      }
      try {
        return cloneMetadata(verified.meta);
      } finally {
        await verified.handle.close().catch(() => undefined);
      }
    },

    async read(principal, id, signal) {
      const verified = await openVerifiedContainer(principal, id, signal);
      if (verified === null) {
        return null;
      }
      if (signal?.aborted) {
        await verified.handle.close().catch(() => undefined);
        throw createAbortError(signal);
      }
      return createFilePayloadStream(
        verified.handle,
        verified.payloadOffset,
        verified.meta.size,
        signal,
      );
    },

    async delete(principal, id, signal) {
      const verified = await openVerifiedContainer(principal, id, signal);
      if (verified === null) {
        return false;
      }
      await verified.handle.close().catch(() => undefined);
      throwIfAborted(signal);

      try {
        await unlink(verified.path);
        return true;
      } catch (error) {
        if (getFsErrorCode(error) === "ENOENT") {
          return false;
        }
        throw error;
      }
    },
  };
}

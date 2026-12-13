/**
 * Database-agnostic Chat Attachment Store contract, errors and principal/ID helpers.
 *
 * Web-standard Core module with zero Node built-ins or Node globals.
 */

const MAX_PRINCIPAL_UTF8_BYTES = 512;

/** Input payload handed to {@link ChatAttachmentStore.put}. */
export interface ChatAttachmentUploadInput {
  /** Original filename supplied for the Chat Attachment. */
  readonly name: string;
  /** Validated MIME type of the uploaded binary payload. */
  readonly mimeType: string;
  /** Raw binary bytes to store. */
  readonly bytes: Uint8Array;
}

/** Metadata describing a Stored Chat Attachment returned by a {@link ChatAttachmentStore}. */
export interface StoredChatAttachment {
  /** Managed attachment identifier (`att_<32 lowercase hex chars>`). */
  readonly id: string;
  /** Original filename persisted with the attachment. */
  readonly name: string;
  /** Validated MIME type persisted with the attachment. */
  readonly mimeType: string;
  /** Exact byte length of the stored payload. */
  readonly size: number;
  /** Creation timestamp in Unix epoch milliseconds. */
  readonly createdAt: number;
}

/**
 * Database-agnostic persistence seam for principal-scoped Chat Attachments.
 *
 * Every operation takes an explicit `principal` string so stored binary payloads remain
 * strictly isolated between users or tenants. {@link memoryAttachmentStore} is the built-in
 * Web-standard implementation.
 *
 * @see {@link memoryAttachmentStore}
 */
export interface ChatAttachmentStore {
  /**
   * Stores an uploaded Chat Attachment under `principal` and returns its persisted metadata.
   * @throws {@link ChatAttachmentCapacityError} Rejects when persisting the attachment would exceed store limits.
   */
  put(
    principal: string,
    input: ChatAttachmentUploadInput,
    signal?: AbortSignal,
  ): Promise<StoredChatAttachment>;
  /** Returns metadata for a Stored Chat Attachment owned by `principal`, or `null` when unknown, malformed or foreign. */
  stat(
    principal: string,
    id: string,
    signal?: AbortSignal,
  ): Promise<StoredChatAttachment | null>;
  /** Opens an independent binary stream for an attachment owned by `principal`, or returns `null` on a miss. */
  read(
    principal: string,
    id: string,
    signal?: AbortSignal,
  ): Promise<ReadableStream<Uint8Array> | null>;
  /** Deletes an attachment owned by `principal`. Returns `true` if removed, or `false` when unknown, malformed or foreign. */
  delete(
    principal: string,
    id: string,
    signal?: AbortSignal,
  ): Promise<boolean>;
}

/**
 * Error raised by a {@link ChatAttachmentStore} when writing an attachment would exceed
 * configured byte or entry capacity limits.
 */
export class ChatAttachmentCapacityError extends Error {
  /** Machine-readable code identifying a store capacity rejection. */
  readonly code = "capacity_exceeded" as const;

  /**
   * Creates a capacity error with an optional explanation.
   * @param message - Description of which capacity limit was exceeded.
   */
  constructor(message = "Chat attachment store capacity exceeded.") {
    super(message);
    this.name = "ChatAttachmentCapacityError";
  }
}

/**
 * Validates that `principal` is a non-empty, non-whitespace-only UTF-16 string without
 * unpaired surrogates and at most 512 UTF-8 bytes.
 *
 * Valid principals are never trimmed or case-folded.
 *
 * @param principal - Caller-supplied principal identifier.
 */
export function assertValidAttachmentPrincipal(principal: string): void {
  if (typeof principal !== "string" || principal.length === 0 || principal.trim().length === 0) {
    throw new TypeError("Chat attachment principal must be a non-empty, non-whitespace string.");
  }

  let utf8Bytes = 0;
  for (let index = 0; index < principal.length; index += 1) {
    const code = principal.charCodeAt(index);
    if (code >= 0xd800 && code <= 0xdbff) {
      if (index + 1 >= principal.length) {
        throw new TypeError("Chat attachment principal must not contain unpaired UTF-16 surrogates.");
      }
      const low = principal.charCodeAt(index + 1);
      if (low < 0xdc00 || low > 0xdfff) {
        throw new TypeError("Chat attachment principal must not contain unpaired UTF-16 surrogates.");
      }
      index += 1;
      utf8Bytes += 4;
    } else if (code >= 0xdc00 && code <= 0xdfff) {
      throw new TypeError("Chat attachment principal must not contain unpaired UTF-16 surrogates.");
    } else if (code <= 0x7f) {
      utf8Bytes += 1;
    } else if (code <= 0x7ff) {
      utf8Bytes += 2;
    } else {
      utf8Bytes += 3;
    }

    if (utf8Bytes > MAX_PRINCIPAL_UTF8_BYTES) {
      throw new RangeError(
        `Chat attachment principal must not exceed ${MAX_PRINCIPAL_UTF8_BYTES} UTF-8 bytes.`,
      );
    }
  }
}

/**
 * Mints a 128-bit cryptographically random managed Chat Attachment ID (`att_<32 hex chars>`).
 *
 * @returns A fresh managed attachment identifier.
 */
export function generateAttachmentId(): string {
  const random = new Uint8Array(16);
  globalThis.crypto.getRandomValues(random);
  let hex = "";
  for (let index = 0; index < random.byteLength; index += 1) {
    hex += random[index]!.toString(16).padStart(2, "0");
  }
  return `att_${hex}`;
}

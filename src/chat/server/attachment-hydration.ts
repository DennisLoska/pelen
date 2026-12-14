/**
 * Turn-time Chat Attachment validation, budgeting and sequential multimodal hydration.
 *
 * Web-standard Core module with zero Node built-ins or Node globals.
 */

import type { ContentPart } from "../../ai/types.js";
import {
  isAllowedAttachmentMimeType,
  isManagedAttachmentId,
} from "../attachment-policy.js";
import { safeAttachmentUrl } from "../attachment-url.js";
import type { ChatAttachmentRef } from "../protocol.js";
import { encodeAttachmentBase64, readAttachmentBytes } from "./attachment-bytes.js";
import type { StoredChatAttachment } from "./attachment-store.js";
import {
  validateAttachmentSignature,
  validateStoredAttachmentMetadata,
} from "./attachment-validation.js";
import {
  ATTACHMENT_INVALID_MESSAGE,
  ATTACHMENT_UNAVAILABLE_MESSAGE,
  AttachmentSetupError,
  type ResolvedChatAttachmentService,
} from "./attachments.js";
import { isAbortError } from "./tool-loop.js";
import type { StoredChatMessage } from "./types.js";

/** Result of turn-time Attachment Hydration before session mutation. */
export interface AttachmentHydrationResult {
  /** Canonical refs to persist when appending a new user message, or `undefined` when not applicable. */
  readonly canonicalRefs: ChatAttachmentRef[] | undefined;
  /** Immutable multimodal content parts keyed by managed Chat Attachment ID. */
  readonly attachmentParts: ReadonlyMap<string, ContentPart>;
}

const EMPTY_ATTACHMENT_PARTS: ReadonlyMap<string, ContentPart> = new Map<string, ContentPart>();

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

function assertHydrationCountWithinLimit(current: number, limit: number): number {
  if (current >= limit) {
    throw new AttachmentSetupError(
      400,
      "invalid_request",
      "Too many attachments for this turn.",
    );
  }
  return current + 1;
}

function addBytesWithinLimit(
  current: number,
  delta: number,
  limit: number,
  message: string,
): number {
  if (delta > limit - current) {
    throw new AttachmentSetupError(400, "invalid_request", message);
  }
  return current + delta;
}

function assertAuthoritativeMetadata(
  meta: StoredChatAttachment | null,
  expectedId: string,
  maxFileBytes: number,
  allowedMimeTypes: readonly string[],
): StoredChatAttachment {
  if (meta === null) {
    throw new AttachmentSetupError(404, "not_found", ATTACHMENT_UNAVAILABLE_MESSAGE);
  }
  if (!validateStoredAttachmentMetadata(meta, expectedId)) {
    throw new AttachmentSetupError(400, "invalid_request", ATTACHMENT_INVALID_MESSAGE);
  }
  if (!isAllowedAttachmentMimeType(meta.mimeType, allowedMimeTypes)) {
    throw new AttachmentSetupError(
      400,
      "invalid_request",
      "Unsupported attachment media type.",
    );
  }
  if (meta.size > maxFileBytes) {
    throw new AttachmentSetupError(
      400,
      "invalid_request",
      "Attachment exceeds the maximum allowed size.",
    );
  }
  return meta;
}

function buildContentPart(meta: StoredChatAttachment, data: string): ContentPart {
  if (meta.mimeType.startsWith("image/")) {
    return Object.freeze({
      type: "image" as const,
      mediaType: meta.mimeType,
      source: Object.freeze({ type: "base64" as const, data }),
    });
  }
  return Object.freeze({
    type: "file" as const,
    mediaType: meta.mimeType,
    filename: meta.name,
    source: Object.freeze({ type: "base64" as const, data }),
  });
}

/**
 * Authorizes, budgets and sequentially hydrates managed Chat Attachments for one model turn.
 *
 * Runs strictly before any session creation, truncation or message append. Every managed
 * attachment occurrence across effective history and the incoming message counts toward the
 * turn's Attachment Hydration Budget, while each unique attachment ID is read from the store at
 * most once with maximum concurrency 1.
 */
export async function hydrateAttachments<Ctx>(
  service: ResolvedChatAttachmentService<Ctx>,
  ctx: Ctx,
  history: readonly StoredChatMessage[],
  incoming: readonly ChatAttachmentRef[] | undefined,
  signal?: AbortSignal,
): Promise<AttachmentHydrationResult> {
  const principal = service.resolvePrincipal(ctx);
  throwIfAborted(signal);

  const { limits } = service;
  const uniqueMeta = new Map<string, StoredChatAttachment>();
  let hydrationCount = 0;
  let hydrationBytes = 0;
  let canonicalRefs: ChatAttachmentRef[] | undefined;

  if (incoming !== undefined) {
    if (incoming.length > limits.maxAttachmentsPerMessage) {
      throw new AttachmentSetupError(
        400,
        "invalid_request",
        "Too many attachments on this message.",
      );
    }

    const seenIncomingIds = new Set<string>();
    for (const ref of incoming) {
      if (!isManagedAttachmentId(ref.id) || seenIncomingIds.has(ref.id)) {
        throw new AttachmentSetupError(400, "invalid_request", ATTACHMENT_INVALID_MESSAGE);
      }
      seenIncomingIds.add(ref.id);

      if (
        typeof ref.size !== "number" ||
        !Number.isSafeInteger(ref.size) ||
        ref.size < 0
      ) {
        throw new AttachmentSetupError(400, "invalid_request", ATTACHMENT_INVALID_MESSAGE);
      }
      if (ref.url !== undefined) {
        if (
          safeAttachmentUrl(ref.url, ref.mimeType) === null ||
          ref.url !== service.canonicalUrl(ref.id)
        ) {
          throw new AttachmentSetupError(400, "invalid_request", ATTACHMENT_INVALID_MESSAGE);
        }
      }
    }

    canonicalRefs = [];
    let messageBytes = 0;

    for (const ref of incoming) {
      throwIfAborted(signal);
      hydrationCount = assertHydrationCountWithinLimit(
        hydrationCount,
        limits.maxHydrationAttachments,
      );

      const rawMeta = await service.store.stat(principal, ref.id, signal);
      throwIfAborted(signal);
      const meta = assertAuthoritativeMetadata(
        rawMeta,
        ref.id,
        limits.maxFileBytes,
        limits.allowedMimeTypes,
      );

      if (
        ref.name !== meta.name ||
        ref.mimeType !== meta.mimeType ||
        ref.size !== meta.size
      ) {
        throw new AttachmentSetupError(400, "invalid_request", ATTACHMENT_INVALID_MESSAGE);
      }

      messageBytes = addBytesWithinLimit(
        messageBytes,
        meta.size,
        limits.maxMessageBytes,
        "Combined attachments exceed the maximum message size.",
      );
      hydrationBytes = addBytesWithinLimit(
        hydrationBytes,
        meta.size,
        limits.maxHydrationBytes,
        "Attachments exceed the maximum size for this turn.",
      );

      canonicalRefs.push(service.toCanonicalRef(meta));
      uniqueMeta.set(meta.id, meta);
    }
  }

  for (const message of history) {
    if (message.role !== "user" || !message.attachments?.length) {
      continue;
    }

    let managedCount = 0;
    for (const attachment of message.attachments) {
      if (isManagedAttachmentId(attachment.id)) {
        managedCount += 1;
        if (managedCount > limits.maxAttachmentsPerMessage) {
          throw new AttachmentSetupError(
            400,
            "invalid_request",
            "Too many attachments on this message.",
          );
        }
      }
    }
    if (managedCount === 0) {
      continue;
    }

    let messageBytes = 0;

    for (const attachment of message.attachments) {
      if (!isManagedAttachmentId(attachment.id)) {
        continue;
      }

      throwIfAborted(signal);
      hydrationCount = assertHydrationCountWithinLimit(
        hydrationCount,
        limits.maxHydrationAttachments,
      );

      const rawMeta = await service.store.stat(principal, attachment.id, signal);
      throwIfAborted(signal);
      const meta = assertAuthoritativeMetadata(
        rawMeta,
        attachment.id,
        limits.maxFileBytes,
        limits.allowedMimeTypes,
      );

      const existing = uniqueMeta.get(meta.id);
      if (existing !== undefined) {
        if (
          existing.name !== meta.name ||
          existing.mimeType !== meta.mimeType ||
          existing.size !== meta.size
        ) {
          throw new AttachmentSetupError(400, "invalid_request", ATTACHMENT_INVALID_MESSAGE);
        }
      } else {
        uniqueMeta.set(meta.id, meta);
      }

      messageBytes = addBytesWithinLimit(
        messageBytes,
        meta.size,
        limits.maxMessageBytes,
        "Combined attachments exceed the maximum message size.",
      );
      hydrationBytes = addBytesWithinLimit(
        hydrationBytes,
        meta.size,
        limits.maxHydrationBytes,
        "Attachments exceed the maximum size for this turn.",
      );
    }
  }

  if (uniqueMeta.size === 0) {
    return { canonicalRefs, attachmentParts: EMPTY_ATTACHMENT_PARTS };
  }

  const attachmentParts = new Map<string, ContentPart>();

  for (const [id, meta] of uniqueMeta) {
    throwIfAborted(signal);
    const stream = await service.store.read(principal, id, signal);
    if (signal?.aborted && stream !== null) {
      try {
        void stream.cancel(createAbortError(signal)).catch(() => undefined);
      } catch {
        // Best-effort cancellation on abort.
      }
    }
    throwIfAborted(signal);
    if (stream === null) {
      throw new AttachmentSetupError(404, "not_found", ATTACHMENT_UNAVAILABLE_MESSAGE);
    }

    let bytes: Uint8Array;
    try {
      bytes = await readAttachmentBytes(
        stream,
        Math.min(limits.maxFileBytes, meta.size),
        signal,
        meta.size,
      );
    } catch (err) {
      if (isAbortError(err) || signal?.aborted) {
        throw isAbortError(err) ? err : createAbortError(signal);
      }
      if (err instanceof RangeError || err instanceof TypeError) {
        throw new AttachmentSetupError(400, "invalid_request", ATTACHMENT_INVALID_MESSAGE, err);
      }
      throw err;
    }

    if (!validateAttachmentSignature(meta.mimeType, bytes)) {
      throw new AttachmentSetupError(400, "invalid_request", ATTACHMENT_INVALID_MESSAGE);
    }

    attachmentParts.set(id, buildContentPart(meta, encodeAttachmentBase64(bytes)));
  }

  return { canonicalRefs, attachmentParts };
}

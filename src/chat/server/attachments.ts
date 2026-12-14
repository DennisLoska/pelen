/**
 * Chat Attachment configuration, limit validation and service resolution.
 *
 * Web-standard Core module with zero Node built-ins or Node globals.
 */

import {
  ALLOWED_ATTACHMENT_MIME_TYPES,
  DEFAULT_MAX_ATTACHMENTS_PER_MESSAGE,
  DEFAULT_MAX_FILE_BYTES,
  DEFAULT_MAX_HYDRATION_ATTACHMENTS,
  DEFAULT_MAX_HYDRATION_BYTES,
  DEFAULT_MAX_MESSAGE_BYTES,
  isAllowedAttachmentMimeType,
  normalizeAttachmentMimeType,
} from "../attachment-policy.js";
import { safeAttachmentUrl } from "../attachment-url.js";
import type { ChatAttachmentRef } from "../protocol.js";
import {
  assertValidAttachmentPrincipal,
  type ChatAttachmentStore,
  type StoredChatAttachment,
} from "./attachment-store.js";
import { memoryAttachmentStore } from "./stores/memory-attachments.js";

/** Default URL prefix for canonical managed Chat Attachment URLs. */
export const DEFAULT_ATTACHMENT_BASE_PATH = "/api/chat/attachments";

/** Protocol ceiling for Chat Attachments on a single message. */
export const MAX_PROTOCOL_ATTACHMENTS_PER_MESSAGE = 32;

/** Client-safe message used when an attachment is missing, deleted or owned by another principal. */
export const ATTACHMENT_UNAVAILABLE_MESSAGE =
  "This attachment is unavailable. It may have been removed or expired.";

/** Client-safe message used when an attachment reference or stored payload fails validation. */
export const ATTACHMENT_INVALID_MESSAGE = "Invalid chat attachment.";

const SAMPLE_ATTACHMENT_ID = `att_${"0".repeat(32)}`;

/**
 * Size, count and MIME type limits enforced for Chat Attachments and Attachment Hydration.
 *
 * @example
 * ```ts
 * import type { ChatAttachmentLimits } from "@pelen/kit/chat/server";
 *
 * const limits: ChatAttachmentLimits = {
 *   maxFileBytes: 5 * 1024 * 1024,
 *   maxAttachmentsPerMessage: 4,
 *   maxMessageBytes: 10 * 1024 * 1024,
 *   maxHydrationBytes: 16 * 1024 * 1024,
 *   maxHydrationAttachments: 8,
 *   allowedMimeTypes: ["image/png", "image/jpeg", "audio/mpeg"],
 * };
 * ```
 */
export interface ChatAttachmentLimits {
  /**
   * Maximum size in bytes for a single uploaded or hydrated Chat Attachment; must be a positive
   * safe integer less than or equal to {@link ChatAttachmentLimits.maxMessageBytes}.
   * @default 10485760
   */
  maxFileBytes?: number;
  /**
   * Maximum number of Chat Attachments allowed on a single message; must be an integer in `1..32`.
   * @default 4
   */
  maxAttachmentsPerMessage?: number;
  /**
   * Maximum combined attachment size in bytes for a single message; must be a positive safe
   * integer between {@link ChatAttachmentLimits.maxFileBytes} and
   * {@link ChatAttachmentLimits.maxHydrationBytes}.
   * @default 20971520
   */
  maxMessageBytes?: number;
  /**
   * Maximum cumulative attachment bytes hydrated across a model turn; must be a positive safe
   * integer greater than or equal to {@link ChatAttachmentLimits.maxMessageBytes}.
   * @default 33554432
   */
  maxHydrationBytes?: number;
  /**
   * Maximum number of Chat Attachment occurrences hydrated across a model turn; must be a
   * positive safe integer.
   * @default 16
   */
  maxHydrationAttachments?: number;
  /**
   * Subset of built-in allowed MIME types accepted for Chat Attachments; must be a non-empty list
   * of supported image, audio or video MIME types.
   * @default undefined — accepts every built-in image, audio and video MIME type.
   */
  allowedMimeTypes?: readonly string[];
}

/**
 * Configuration enabling managed Chat Attachments and turn-time Attachment Hydration.
 *
 * @typeParam Ctx - Request context resolved by the transport (for example `{ userId }`).
 * @example
 * ```ts
 * import {
 *   createChatEngine,
 *   memoryAttachmentStore,
 *   memorySessionStore,
 *   type ChatAttachmentOptions,
 * } from "@pelen/kit/chat/server";
 * import type { Router } from "@pelen/kit/ai";
 *
 * declare const router: Router;
 *
 * const attachments: ChatAttachmentOptions<{ userId: string }> = {
 *   principal: (ctx) => ctx.userId,
 *   store: memoryAttachmentStore(),
 *   limits: { maxFileBytes: 5 * 1024 * 1024, allowedMimeTypes: ["image/png", "image/jpeg"] },
 *   basePath: "/api/chat/attachments",
 * };
 *
 * const engine = createChatEngine<{ userId: string }>({
 *   router,
 *   store: memorySessionStore({ principal: (ctx) => ctx.userId }),
 *   attachments,
 * });
 * ```
 */
export interface ChatAttachmentOptions<Ctx = undefined> {
  /** Resolves the principal string that scopes stored Chat Attachments for a request context. */
  principal: (ctx: Ctx) => string;
  /**
   * Principal-scoped Chat Attachment Store holding binary payloads.
   * @default undefined — a per-engine {@link memoryAttachmentStore} is created.
   */
  store?: ChatAttachmentStore;
  /**
   * Size, count and MIME allowlist limits for uploads and Attachment Hydration.
   * @default undefined — uses the built-in limits (10 MiB/file, 4/message, 20 MiB/message, 32 MiB/turn, 16/turn).
   */
  limits?: ChatAttachmentLimits;
  /**
   * Canonical root-relative URL prefix used to build canonical attachment URLs (`<basePath>/<id>`).
   * Must already be in canonical `URL.pathname` form (percent-encode non-ASCII characters yourself,
   * for example `"/caf%C3%A9"` rather than `"/café"`).
   * @default "/api/chat/attachments"
   */
  basePath?: string;
}

/** Engine error code subset produced during attachment setup and hydration. */
export type AttachmentSetupErrorCode = "invalid_request" | "not_found" | "internal";

/**
 * Internal setup error raised during attachment validation or hydration.
 *
 * Kept independent of `chat-engine.ts` to avoid circular imports; mapped to `ChatEngineError` at
 * the Chat Engine boundary.
 */
export class AttachmentSetupError extends Error {
  readonly status: 400 | 404 | 500;
  readonly code: AttachmentSetupErrorCode;
  readonly safeMessage: string;
  override readonly cause?: unknown;

  constructor(
    status: 400 | 404 | 500,
    code: AttachmentSetupErrorCode,
    safeMessage: string,
    cause?: unknown,
  ) {
    super(safeMessage);
    this.name = "AttachmentSetupError";
    this.status = status;
    this.code = code;
    this.safeMessage = safeMessage;
    if (cause !== undefined) {
      this.cause = cause;
    }
  }
}

/** Validated, fully resolved attachment limits. */
export interface ResolvedChatAttachmentLimits {
  readonly maxFileBytes: number;
  readonly maxAttachmentsPerMessage: number;
  readonly maxMessageBytes: number;
  readonly maxHydrationBytes: number;
  readonly maxHydrationAttachments: number;
  readonly allowedMimeTypes: readonly string[];
}

/** Validated, engine-scoped attachment service. */
export interface ResolvedChatAttachmentService<Ctx = undefined> {
  readonly store: ChatAttachmentStore;
  readonly limits: ResolvedChatAttachmentLimits;
  readonly basePath: string;
  resolvePrincipal(ctx: Ctx): string;
  canonicalUrl(id: string): string;
  toCanonicalRef(meta: StoredChatAttachment): ChatAttachmentRef;
}

function assertPositiveSafeInteger(name: string, value: unknown): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value <= 0) {
    throw new RangeError(`${name} must be a positive safe integer.`);
  }
  return value;
}

function resolveAllowedMimeTypes(raw: readonly string[] | undefined): readonly string[] {
  if (raw === undefined) {
    return ALLOWED_ATTACHMENT_MIME_TYPES;
  }
  if (!Array.isArray(raw) || raw.length === 0) {
    throw new TypeError("allowedMimeTypes must be a non-empty array of supported MIME types.");
  }

  const normalizedSet = new Set<string>();
  for (const entry of raw) {
    if (typeof entry !== "string") {
      throw new TypeError("allowedMimeTypes entries must be strings.");
    }
    const normalized = normalizeAttachmentMimeType(entry);
    if (normalized === null || !isAllowedAttachmentMimeType(normalized)) {
      throw new TypeError(`Unsupported chat attachment MIME type: ${entry}`);
    }
    normalizedSet.add(normalized);
  }

  return Object.freeze([...normalizedSet]);
}

// Require printable ASCII without spaces and reject raw characters URL parsers encode or normalize.
// Node 22 preserves "^" in pathnames, while newer versions encode it as "%5E".
const NON_CANONICAL_PATH_CHAR_RE = /[^\x21-\x7e]|["<>\\^`{}]/;

function isCanonicalPathname(path: string): boolean {
  if (NON_CANONICAL_PATH_CHAR_RE.test(path)) {
    return false;
  }
  try {
    return new URL(`http://pelen.invalid${path}`).pathname === path;
  } catch {
    return false;
  }
}

function hasDisallowedBasePathChar(value: string): boolean {
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    if (
      code <= 0x20 ||
      code === 0x7f ||
      code === 0x3f /* '?' */ ||
      code === 0x23 /* '#' */ ||
      code === 0x5c /* '\\' */
    ) {
      return true;
    }
  }
  return false;
}

/**
 * Validates and normalizes a canonical root-relative Chat Attachment base path.
 *
 * Requires `raw` to already be in canonical `URL.pathname` form (percent-encode non-ASCII
 * characters yourself: `"/caf%C3%A9"`, not `"/café"`), matching `createPelenServer`'s `basePath`
 * contract.
 */
export function normalizeAttachmentBasePath(raw: string | undefined): string {
  if (raw === undefined) {
    return DEFAULT_ATTACHMENT_BASE_PATH;
  }
  if (typeof raw !== "string" || raw.length === 0) {
    throw new TypeError("Chat attachment basePath must be a non-empty root-relative path.");
  }
  if (!raw.startsWith("/") || raw.startsWith("//") || hasDisallowedBasePathChar(raw)) {
    throw new TypeError("Chat attachment basePath must be a normalized root-relative path.");
  }

  let normalized = raw;
  while (normalized.length > 1 && normalized.endsWith("/")) {
    normalized = normalized.slice(0, -1);
  }

  if (!isCanonicalPathname(normalized)) {
    throw new TypeError(
      'Chat attachment basePath must be a canonical URL pathname (percent-encode non-ASCII characters; no ".", ".." or non-canonical characters).',
    );
  }

  if (normalized !== "/") {
    const segments = normalized.slice(1).split("/");
    for (const segment of segments) {
      if (segment.length === 0 || segment === "." || segment === "..") {
        throw new TypeError("Chat attachment basePath must not contain empty or dot segments.");
      }
      let decoded: string;
      try {
        decoded = decodeURIComponent(segment);
      } catch {
        throw new TypeError("Chat attachment basePath contains invalid percent-encoding.");
      }
      if (
        decoded === "." ||
        decoded === ".." ||
        decoded.includes("/") ||
        decoded.includes("\\")
      ) {
        throw new TypeError("Chat attachment basePath must not contain encoded dot or slash segments.");
      }
    }
  }

  const probeUrl =
    normalized === "/" ? `/${SAMPLE_ATTACHMENT_ID}` : `${normalized}/${SAMPLE_ATTACHMENT_ID}`;
  if (safeAttachmentUrl(probeUrl, "image/png") !== probeUrl) {
    throw new TypeError("Chat attachment basePath must produce valid root-relative attachment URLs.");
  }

  return normalized;
}

function assertValidStore(store: unknown): ChatAttachmentStore {
  if (
    store === null ||
    typeof store !== "object" ||
    typeof (store as Partial<ChatAttachmentStore>).put !== "function" ||
    typeof (store as Partial<ChatAttachmentStore>).stat !== "function" ||
    typeof (store as Partial<ChatAttachmentStore>).read !== "function" ||
    typeof (store as Partial<ChatAttachmentStore>).delete !== "function"
  ) {
    throw new TypeError("Chat attachment store must implement put, stat, read and delete.");
  }
  return store as ChatAttachmentStore;
}

/** Validates {@link ChatAttachmentOptions} and constructs an immutable attachment service. */
export function resolveChatAttachmentService<Ctx = undefined>(
  options: ChatAttachmentOptions<Ctx>,
): ResolvedChatAttachmentService<Ctx> {
  if (options === null || typeof options !== "object" || Array.isArray(options)) {
    throw new TypeError("Chat attachment options must be an object.");
  }
  if (typeof options.principal !== "function") {
    throw new TypeError("Chat attachment options require a principal function.");
  }

  const rawLimits = options.limits;
  if (
    rawLimits !== undefined &&
    (rawLimits === null || typeof rawLimits !== "object" || Array.isArray(rawLimits))
  ) {
    throw new TypeError("Chat attachment limits must be an object.");
  }

  const maxFileBytes = assertPositiveSafeInteger(
    "maxFileBytes",
    rawLimits?.maxFileBytes ?? DEFAULT_MAX_FILE_BYTES,
  );
  const maxAttachmentsPerMessage = assertPositiveSafeInteger(
    "maxAttachmentsPerMessage",
    rawLimits?.maxAttachmentsPerMessage ?? DEFAULT_MAX_ATTACHMENTS_PER_MESSAGE,
  );
  const maxMessageBytes = assertPositiveSafeInteger(
    "maxMessageBytes",
    rawLimits?.maxMessageBytes ?? DEFAULT_MAX_MESSAGE_BYTES,
  );
  const maxHydrationBytes = assertPositiveSafeInteger(
    "maxHydrationBytes",
    rawLimits?.maxHydrationBytes ?? DEFAULT_MAX_HYDRATION_BYTES,
  );
  const maxHydrationAttachments = assertPositiveSafeInteger(
    "maxHydrationAttachments",
    rawLimits?.maxHydrationAttachments ?? DEFAULT_MAX_HYDRATION_ATTACHMENTS,
  );

  if (maxAttachmentsPerMessage > MAX_PROTOCOL_ATTACHMENTS_PER_MESSAGE) {
    throw new RangeError(
      `maxAttachmentsPerMessage must not exceed ${MAX_PROTOCOL_ATTACHMENTS_PER_MESSAGE}.`,
    );
  }
  if (maxFileBytes > maxMessageBytes) {
    throw new RangeError("maxFileBytes must not exceed maxMessageBytes.");
  }
  if (maxMessageBytes > maxHydrationBytes) {
    throw new RangeError("maxMessageBytes must not exceed maxHydrationBytes.");
  }

  const allowedMimeTypes = resolveAllowedMimeTypes(rawLimits?.allowedMimeTypes);
  const basePath = normalizeAttachmentBasePath(options.basePath);
  const store =
    options.store !== undefined ? assertValidStore(options.store) : memoryAttachmentStore();
  const principalFn = options.principal;

  const limits: ResolvedChatAttachmentLimits = Object.freeze({
    maxFileBytes,
    maxAttachmentsPerMessage,
    maxMessageBytes,
    maxHydrationBytes,
    maxHydrationAttachments,
    allowedMimeTypes,
  });

  const canonicalUrl = (id: string): string =>
    basePath === "/" ? `/${id}` : `${basePath}/${id}`;

  return {
    store,
    limits,
    basePath,
    resolvePrincipal(ctx: Ctx): string {
      const principal = principalFn(ctx);
      assertValidAttachmentPrincipal(principal);
      return principal;
    },
    canonicalUrl,
    toCanonicalRef(meta: StoredChatAttachment): ChatAttachmentRef {
      return {
        id: meta.id,
        name: meta.name,
        mimeType: meta.mimeType,
        size: meta.size,
        url: canonicalUrl(meta.id),
      };
    },
  };
}

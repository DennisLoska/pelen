import { createSignal, type Accessor } from "solid-js";
import {
  ALLOWED_ATTACHMENT_MIME_TYPES,
  ChatAttachmentUploadError,
  DEFAULT_ATTACHMENT_ACCEPT,
  chatEndpoints,
  deleteChatAttachment,
  safeMediaUrl,
  uploadChatAttachment,
  type ChatAttachmentRef,
} from "../../chat/index.js";
import type { ComposerAttachment } from "./attachment-strip.js";

const DEFAULT_CONCURRENCY = 2;
const DEFAULT_MAX_FILE_BYTES = 10_485_760;
const DEFAULT_MAX_ATTACHMENTS_PER_MESSAGE = 4;
const MAX_ATTACHMENTS_PER_MESSAGE_CAP = 32;
const DEFAULT_MAX_MESSAGE_BYTES = 20_971_520;
const MAX_FILENAME_UTF8_BYTES = 255;

const MIME_ESSENCE_PATTERN = /^[a-z0-9][a-z0-9!#$&^_.+-]*\/[a-z0-9][a-z0-9!#$&^_.+-]*$/;
const MIME_TOKEN_CHAR_PATTERN = /^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/;
const ALLOWED_MIME_SET: ReadonlySet<string> = new Set<string>(ALLOWED_ATTACHMENT_MIME_TYPES);

/**
 * Configuration for managed Chat Attachment uploads in {@link createPelenChat}.
 *
 * @example
 * ```ts
 * import { createPelenChat, type ChatUploadOptions } from "@pelen/kit/ui";
 *
 * const uploads: ChatUploadOptions = {
 *   concurrency: 2,
 *   maxAttachmentsPerMessage: 4,
 *   allowedMimeTypes: ["image/png", "image/jpeg"],
 * };
 * const chat = createPelenChat({ apiBase: "/api", uploads });
 * ```
 */
export interface ChatUploadOptions {
  /**
   * Attachment collection URL (e.g. `"/api/chat/attachments"`). Wins over `apiBase` when both are
   * given; trailing slashes are stripped.
   *
   * @default undefined — derives `<apiBase>/chat/attachments` from the resolved API Base.
   */
  url?: string;
  /**
   * API Base used to derive the attachment collection URL when `url` is omitted.
   *
   * @default undefined — falls back to `createPelenChat`'s `apiBase`, then `PelenApiProvider`, then `"/api"`.
   */
  apiBase?: string;
  /**
   * Fetch implementation used by default upload and delete requests.
   *
   * @default globalThis.fetch
   */
  fetch?: typeof globalThis.fetch;
  /**
   * Extra request headers forwarded to default upload and delete requests.
   *
   * @default undefined
   */
  headers?: HeadersInit;
  /**
   * `RequestInit.credentials` applied to default upload and delete requests.
   *
   * @default "same-origin"
   */
  credentials?: RequestCredentials;
  /**
   * Maximum number of attachment uploads allowed to run concurrently.
   *
   * @default 2
   */
  concurrency?: number;
  /**
   * Maximum allowed size in bytes for a single file before client pre-validation rejects it.
   *
   * @default 10485760
   */
  maxFileBytes?: number;
  /**
   * Maximum number of valid attachments allowed in a single draft message (`1` to `32`).
   *
   * @default 4
   */
  maxAttachmentsPerMessage?: number;
  /**
   * Maximum combined size in bytes across all valid attachments in a single draft message.
   *
   * @default 20971520
   */
  maxMessageBytes?: number;
  /**
   * Non-empty subset of the built-in allowed MIME types accepted by this controller.
   *
   * @default undefined — allows all built-in attachment MIME types.
   */
  allowedMimeTypes?: readonly string[];
  /**
   * Custom upload handler called with the validated `File`, an `AbortSignal`, and a progress
   * callback (`0`–`1`), resolving to a canonical `ChatAttachmentRef`.
   */
  upload?: (
    file: File,
    options: { signal: AbortSignal; onProgress: (fraction: number) => void },
  ) => Promise<ChatAttachmentRef>;
  /**
   * Custom cleanup handler called best-effort when an unsent ready or orphaned attachment is
   * removed or discarded.
   */
  remove?: (ref: ChatAttachmentRef) => Promise<void>;
}

/**
 * Reactive draft upload controller exposed as `chat.uploads` when uploads are enabled on
 * {@link createPelenChat}.
 *
 * @example
 * ```ts
 * import { createPelenChat, type ChatUploads } from "@pelen/kit/ui";
 *
 * declare const files: File[];
 *
 * const chat = createPelenChat({ uploads: true });
 * const uploads: ChatUploads | undefined = chat.uploads;
 * uploads?.add(files);
 * if (uploads?.canSend()) {
 *   await chat.send("Please inspect these files.");
 * }
 * ```
 */
export interface ChatUploads {
  /** Reactive list of draft attachment chips in insertion order. */
  attachments: Accessor<ComposerAttachment[]>;
  /** Reactive readiness flag: `true` only when every current draft chip has status `"ready"`. */
  canSend: Accessor<boolean>;
  /** Reactive comma-separated MIME allowlist suitable for a file input's `accept` attribute. */
  accept: Accessor<string>;
  /** Validates and queues one or more files for upload; rejected files appear as removable `"error"` chips. */
  add(files: readonly File[]): void;
  /** Removes a draft item by id, aborting any in-flight upload, revoking its preview and deleting an unsent ready asset. */
  remove(id: string): void;
  /** Retries a failed upload by id with a fresh abort signal; ignored for pre-validation rejections or non-error items. */
  retry(id: string): void;
  /** Aborts all active uploads, revokes all previews, deletes all unsent ready assets and clears the draft list. */
  clear(): void;
  /** Returns shallow copies of the canonical `ChatAttachmentRef` values for all `"ready"` attachments. */
  readyRefs(): ChatAttachmentRef[];
}

export interface InternalChatUploads extends ChatUploads {
  consume(refIds?: ReadonlySet<string>): ChatAttachmentRef[];
  discard(): void;
}

interface UploadEntry {
  readonly id: string;
  readonly name: string;
  readonly size: number;
  readonly mimeType: string;
  readonly file: File | undefined;
  retryable: boolean;
  status: ComposerAttachment["status"];
  previewUrl: string | undefined;
  previewRevoked: boolean;
  ref: ChatAttachmentRef | undefined;
  progress: number | undefined;
  error: string | undefined;
  attemptGen: number;
  abortController: AbortController | undefined;
}

function isHttpWhitespace(code: number): boolean {
  return code === 0x20 || code === 0x09;
}

function hasDisallowedHeaderControl(value: string): boolean {
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    if ((code <= 0x1f && code !== 0x09) || code === 0x7f) {
      return true;
    }
  }
  return false;
}

function hasValidMimeParameters(rest: string): boolean {
  let pos = 0;
  const len = rest.length;

  while (pos < len) {
    while (pos < len && isHttpWhitespace(rest.charCodeAt(pos))) {
      pos += 1;
    }
    if (pos >= len) {
      return true;
    }
    if (rest.charCodeAt(pos) === 0x3b) {
      pos += 1;
      continue;
    }

    const eq = rest.indexOf("=", pos);
    if (eq === -1) {
      return false;
    }
    const name = rest.slice(pos, eq);
    if (name.length === 0 || !MIME_TOKEN_CHAR_PATTERN.test(name)) {
      return false;
    }

    pos = eq + 1;
    if (pos >= len) {
      return false;
    }

    if (rest.charCodeAt(pos) === 0x22) {
      pos += 1;
      let closed = false;
      while (pos < len) {
        const ch = rest.charCodeAt(pos);
        if (ch === 0x5c) {
          if (pos + 1 >= len) {
            return false;
          }
          pos += 2;
          continue;
        }
        if (ch === 0x22) {
          pos += 1;
          closed = true;
          break;
        }
        pos += 1;
      }
      if (!closed) {
        return false;
      }
      while (pos < len && isHttpWhitespace(rest.charCodeAt(pos))) {
        pos += 1;
      }
      if (pos < len && rest.charCodeAt(pos) !== 0x3b) {
        return false;
      }
    } else {
      const semi = rest.indexOf(";", pos);
      const rawValue = (semi === -1 ? rest.slice(pos) : rest.slice(pos, semi)).trim();
      if (rawValue.length === 0 || !MIME_TOKEN_CHAR_PATTERN.test(rawValue)) {
        return false;
      }
      pos = semi === -1 ? len : semi;
    }

    if (pos < len && rest.charCodeAt(pos) === 0x3b) {
      pos += 1;
    }
  }

  return true;
}

function normalizeAttachmentMimeType(raw: string): string | null {
  if (typeof raw !== "string" || raw.length === 0 || hasDisallowedHeaderControl(raw)) {
    return null;
  }

  const semi = raw.indexOf(";");
  const essence = (semi === -1 ? raw : raw.slice(0, semi)).trim().toLowerCase();
  if (!MIME_ESSENCE_PATTERN.test(essence)) {
    return null;
  }

  if (semi !== -1 && !hasValidMimeParameters(raw.slice(semi + 1))) {
    return null;
  }

  return essence;
}

function isValidAttachmentFilename(name: string): boolean {
  if (typeof name !== "string" || name.length === 0 || name === "." || name === "..") {
    return false;
  }

  let utf8Bytes = 0;
  for (let index = 0; index < name.length; index += 1) {
    const code = name.charCodeAt(index);
    if (code <= 0x1f || code === 0x7f || code === 0x2f || code === 0x5c) {
      return false;
    }
    if (code >= 0xd800 && code <= 0xdbff) {
      if (index + 1 >= name.length) {
        return false;
      }
      const low = name.charCodeAt(index + 1);
      if (low < 0xdc00 || low > 0xdfff) {
        return false;
      }
      index += 1;
      utf8Bytes += 4;
    } else if (code >= 0xdc00 && code <= 0xdfff) {
      return false;
    } else if (code <= 0x7f) {
      utf8Bytes += 1;
    } else if (code <= 0x7ff) {
      utf8Bytes += 2;
    } else {
      utf8Bytes += 3;
    }

    if (utf8Bytes > MAX_FILENAME_UTF8_BYTES) {
      return false;
    }
  }

  return true;
}

function assertPositiveSafeInt(value: number, name: string): void {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 1) {
    throw new RangeError(`${name} must be a positive safe integer (received ${String(value)}).`);
  }
}

function validateUrlOrApiBase(url: string | undefined, apiBase: string): void {
  if (url !== undefined) {
    const trimmed = url.trim();
    if (trimmed.length === 0) {
      throw new TypeError(
        `uploads.url must not be empty or whitespace-only (received ${JSON.stringify(url)}).`,
      );
    }
    if (trimmed.includes("?") || trimmed.includes("#")) {
      throw new TypeError(
        `uploads.url must not contain "?" or "#" (received ${JSON.stringify(url)}).`,
      );
    }
    if (trimmed.replace(/\/+$/, "").length === 0) {
      throw new TypeError(`uploads.url must not be empty (received ${JSON.stringify(url)}).`);
    }
    return;
  }
  chatEndpoints(apiBase);
}

function resolveAllowedMimeTypes(
  allowedMimeTypes: readonly string[] | undefined,
): { allowSet: ReadonlySet<string>; acceptValue: string } {
  if (allowedMimeTypes === undefined) {
    return { allowSet: ALLOWED_MIME_SET, acceptValue: DEFAULT_ATTACHMENT_ACCEPT };
  }
  if (!Array.isArray(allowedMimeTypes) || allowedMimeTypes.length === 0) {
    throw new RangeError("uploads.allowedMimeTypes must be a non-empty array.");
  }
  const normalizedList: string[] = [];
  const seen = new Set<string>();
  for (const raw of allowedMimeTypes) {
    const normalized = typeof raw === "string" ? normalizeAttachmentMimeType(raw) : null;
    if (normalized === null || !ALLOWED_MIME_SET.has(normalized)) {
      throw new RangeError(
        `uploads.allowedMimeTypes contains unsupported MIME type ${JSON.stringify(raw)}.`,
      );
    }
    if (!seen.has(normalized)) {
      seen.add(normalized);
      normalizedList.push(normalized);
    }
  }
  return { allowSet: seen, acceptValue: normalizedList.join(",") };
}

function cloneRef(ref: ChatAttachmentRef): ChatAttachmentRef {
  return {
    id: ref.id,
    name: ref.name,
    mimeType: ref.mimeType,
    size: ref.size,
    ...(ref.url !== undefined ? { url: ref.url } : {}),
  };
}

function validateAndCloneRef(raw: unknown): ChatAttachmentRef | null {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    return null;
  }
  const candidate = raw as Record<string, unknown>;
  if (
    typeof candidate.id !== "string" ||
    candidate.id.length === 0 ||
    typeof candidate.name !== "string" ||
    candidate.name.length === 0 ||
    typeof candidate.mimeType !== "string" ||
    candidate.mimeType.length === 0 ||
    typeof candidate.size !== "number" ||
    !Number.isSafeInteger(candidate.size) ||
    candidate.size < 0
  ) {
    return null;
  }
  if (candidate.url !== undefined) {
    if (
      typeof candidate.url !== "string" ||
      safeMediaUrl(candidate.url, { allowBlob: false, allowDataImage: false }) !== candidate.url
    ) {
      return null;
    }
  }
  return {
    id: candidate.id,
    name: candidate.name,
    mimeType: candidate.mimeType,
    size: candidate.size,
    ...(candidate.url !== undefined ? { url: candidate.url } : {}),
  };
}

function formatUploadError(error: unknown): string {
  if (error instanceof ChatAttachmentUploadError && error.message.trim().length > 0) {
    return error.message;
  }
  if (error instanceof Error && error.message.trim().length > 0) {
    return error.message;
  }
  return "Upload failed.";
}

function isRetryableUploadError(error: unknown): boolean {
  if (error instanceof ChatAttachmentUploadError) {
    return error.retryable;
  }
  if (
    typeof error === "object" &&
    error !== null &&
    typeof (error as { retryable?: unknown }).retryable === "boolean"
  ) {
    return (error as { retryable: boolean }).retryable;
  }
  return true;
}

function createPreviewUrl(file: File): string | undefined {
  if (typeof URL === "undefined" || typeof URL.createObjectURL !== "function") {
    return undefined;
  }
  try {
    return URL.createObjectURL(file);
  } catch {
    return undefined;
  }
}

function toChip(entry: UploadEntry): ComposerAttachment {
  return {
    id: entry.id,
    name: entry.name,
    size: entry.size,
    mimeType: entry.mimeType,
    status: entry.status,
    ...(entry.previewUrl !== undefined ? { previewUrl: entry.previewUrl } : {}),
    ...(entry.ref?.url !== undefined ? { url: entry.ref.url } : {}),
    ...(entry.ref !== undefined ? { ref: cloneRef(entry.ref) } : {}),
    ...(entry.progress !== undefined ? { progress: entry.progress } : {}),
    ...(entry.error !== undefined ? { error: entry.error } : {}),
    ...(entry.status === "error"
      ? { retryable: entry.retryable }
      : !entry.retryable
        ? { retryable: false }
        : {}),
  };
}

function isCountedActive(entry: UploadEntry): boolean {
  return entry.status === "queued" || entry.status === "uploading" || entry.status === "ready";
}

export function createChatUploads(
  options: ChatUploadOptions,
  resolvedApiBase: string,
): InternalChatUploads {
  const concurrency = options.concurrency ?? DEFAULT_CONCURRENCY;
  const maxFileBytes = options.maxFileBytes ?? DEFAULT_MAX_FILE_BYTES;
  const maxAttachmentsPerMessage =
    options.maxAttachmentsPerMessage ?? DEFAULT_MAX_ATTACHMENTS_PER_MESSAGE;
  const maxMessageBytes = options.maxMessageBytes ?? DEFAULT_MAX_MESSAGE_BYTES;

  assertPositiveSafeInt(concurrency, "uploads.concurrency");
  assertPositiveSafeInt(maxFileBytes, "uploads.maxFileBytes");
  assertPositiveSafeInt(maxAttachmentsPerMessage, "uploads.maxAttachmentsPerMessage");
  if (maxAttachmentsPerMessage > MAX_ATTACHMENTS_PER_MESSAGE_CAP) {
    throw new RangeError(
      `uploads.maxAttachmentsPerMessage must be <= ${MAX_ATTACHMENTS_PER_MESSAGE_CAP} (received ${maxAttachmentsPerMessage}).`,
    );
  }
  assertPositiveSafeInt(maxMessageBytes, "uploads.maxMessageBytes");
  if (maxFileBytes > maxMessageBytes) {
    throw new RangeError(
      `uploads.maxFileBytes (${maxFileBytes}) must be <= uploads.maxMessageBytes (${maxMessageBytes}).`,
    );
  }

  const { allowSet, acceptValue } = resolveAllowedMimeTypes(options.allowedMimeTypes);
  validateUrlOrApiBase(options.url, resolvedApiBase);

  const entries: UploadEntry[] = [];
  const [chipsSignal, setChipsSignal] = createSignal<ComposerAttachment[]>([]);
  let controllerGeneration = 0;
  let nextItemId = 0;

  const publish = (): void => {
    setChipsSignal(entries.map(toChip));
  };

  const revokePreview = (entry: UploadEntry): void => {
    if (entry.previewUrl !== undefined && !entry.previewRevoked) {
      entry.previewRevoked = true;
      const urlToRevoke = entry.previewUrl;
      entry.previewUrl = undefined;
      if (typeof URL !== "undefined" && typeof URL.revokeObjectURL === "function") {
        try {
          URL.revokeObjectURL(urlToRevoke);
        } catch {
          // Best-effort revocation.
        }
      }
    }
  };

  const buildRequestOptions = (signal?: AbortSignal) => ({
    ...(options.url !== undefined ? { url: options.url } : { apiBase: resolvedApiBase }),
    ...(options.fetch !== undefined ? { fetch: options.fetch } : {}),
    ...(options.headers !== undefined ? { headers: options.headers } : {}),
    ...(options.credentials !== undefined ? { credentials: options.credentials } : {}),
    ...(signal !== undefined ? { signal } : {}),
  });

  const reclaimAsset = (ref: ChatAttachmentRef): void => {
    if (options.remove !== undefined) {
      try {
        void Promise.resolve(options.remove(cloneRef(ref))).catch(() => undefined);
      } catch {
        // Best-effort cleanup.
      }
      return;
    }
    void deleteChatAttachment(ref.id, buildRequestOptions()).catch(() => undefined);
  };

  const performUpload = (
    file: File,
    signal: AbortSignal,
    onProgress: (fraction: number) => void,
  ): Promise<ChatAttachmentRef> => {
    if (options.upload !== undefined) {
      return options.upload(file, { signal, onProgress });
    }
    return uploadChatAttachment(file, buildRequestOptions(signal));
  };

  const startUpload = (entry: UploadEntry): void => {
    const file = entry.file;
    if (file === undefined) {
      return;
    }
    const ctrlGen = controllerGeneration;
    const itemGen = (entry.attemptGen += 1);
    const abortController = new AbortController();
    entry.abortController = abortController;
    entry.status = "uploading";
    entry.retryable = true;
    entry.progress = undefined;
    entry.error = undefined;

    const isCurrent = (): boolean =>
      ctrlGen === controllerGeneration &&
      entry.attemptGen === itemGen &&
      entries.includes(entry);

    const onProgress = (fraction: number): void => {
      if (!isCurrent() || entry.status !== "uploading" || !Number.isFinite(fraction)) {
        return;
      }
      const clamped = Math.max(0, Math.min(1, fraction));
      if (entry.progress !== clamped) {
        entry.progress = clamped;
        publish();
      }
    };

    let uploadPromise: Promise<ChatAttachmentRef>;
    try {
      uploadPromise = performUpload(file, abortController.signal, onProgress);
    } catch (error) {
      uploadPromise = Promise.reject(error);
    }

    void uploadPromise.then(
      (rawRef) => {
        const ref = validateAndCloneRef(rawRef);
        if (!isCurrent()) {
          if (ref !== null) {
            reclaimAsset(ref);
          }
          return;
        }
        entry.abortController = undefined;
        if (ref === null) {
          entry.status = "error";
          entry.progress = undefined;
          entry.error = "Invalid attachment upload response.";
          publish();
          pumpQueue();
          return;
        }
        entry.ref = ref;
        entry.status = "ready";
        entry.progress = 1;
        entry.error = undefined;
        publish();
        pumpQueue();
      },
      (error: unknown) => {
        if (!isCurrent()) {
          return;
        }
        entry.abortController = undefined;
        entry.status = "error";
        entry.progress = undefined;
        entry.retryable = isRetryableUploadError(error);
        entry.error = formatUploadError(error);
        publish();
        pumpQueue();
      },
    );
  };

  const pumpQueue = (shouldPublish = true): void => {
    let startedAny = false;
    for (const entry of [...entries]) {
      let uploadingCount = 0;
      for (const item of entries) {
        if (item.status === "uploading") {
          uploadingCount += 1;
        }
      }
      if (uploadingCount >= concurrency) {
        break;
      }
      if (entry.status === "queued" && entries.includes(entry)) {
        startedAny = true;
        startUpload(entry);
      }
    }
    if (shouldPublish && startedAny) {
      publish();
    }
  };

  const activeTotals = (): { count: number; bytes: number } => {
    let count = 0;
    let bytes = 0;
    for (const entry of entries) {
      if (isCountedActive(entry)) {
        count += 1;
        bytes += entry.size;
      }
    }
    return { count, bytes };
  };

  const add = (files: readonly File[]): void => {
    if (files.length === 0) {
      return;
    }
    let { count: activeCount, bytes: activeBytes } = activeTotals();

    for (const file of files) {
      const id = `upload-${(nextItemId += 1)}`;
      const normalizedMime = normalizeAttachmentMimeType(file.type);
      const displayMime = normalizedMime ?? file.type;
      const safeSize = Number.isFinite(file.size) && file.size >= 0 ? file.size : 0;

      let rejection: string | undefined;
      if (!isValidAttachmentFilename(file.name)) {
        rejection = "Invalid attachment filename.";
      } else if (normalizedMime === null || !allowSet.has(normalizedMime)) {
        rejection =
          normalizedMime !== null
            ? `Unsupported file type: ${normalizedMime}.`
            : "Unsupported file type.";
      } else if (!Number.isSafeInteger(file.size) || file.size <= 0) {
        rejection = file.size === 0 ? "File is empty." : "Invalid file size.";
      } else if (file.size > maxFileBytes) {
        rejection = `File exceeds maximum size of ${maxFileBytes} bytes.`;
      } else if (activeCount + 1 > maxAttachmentsPerMessage) {
        rejection = `Maximum of ${maxAttachmentsPerMessage} attachments per message reached.`;
      } else if (activeBytes + file.size > maxMessageBytes) {
        rejection = `Total attachment size exceeds maximum limit of ${maxMessageBytes} bytes.`;
      }

      if (rejection !== undefined) {
        entries.push({
          id,
          name: file.name,
          size: safeSize,
          mimeType: displayMime,
          file: undefined,
          retryable: false,
          status: "error",
          previewUrl: undefined,
          previewRevoked: false,
          ref: undefined,
          progress: undefined,
          error: rejection,
          attemptGen: 0,
          abortController: undefined,
        });
        continue;
      }

      activeCount += 1;
      activeBytes += file.size;
      entries.push({
        id,
        name: file.name,
        size: file.size,
        mimeType: normalizedMime!,
        file,
        retryable: true,
        status: "queued",
        previewUrl: createPreviewUrl(file),
        previewRevoked: false,
        ref: undefined,
        progress: undefined,
        error: undefined,
        attemptGen: 0,
        abortController: undefined,
      });
    }

    pumpQueue(false);
    publish();
  };

  const remove = (id: string): void => {
    const index = entries.findIndex((entry) => entry.id === id);
    if (index === -1) {
      return;
    }
    const [entry] = entries.splice(index, 1);
    if (entry === undefined) {
      return;
    }
    entry.attemptGen += 1;
    if (entry.abortController !== undefined) {
      const controller = entry.abortController;
      entry.abortController = undefined;
      controller.abort();
    }
    revokePreview(entry);
    if (entry.status === "ready" && entry.ref !== undefined) {
      const ref = entry.ref;
      entry.ref = undefined;
      reclaimAsset(ref);
    }
    pumpQueue(false);
    publish();
  };

  const retry = (id: string): void => {
    const entry = entries.find((item) => item.id === id);
    if (
      entry === undefined ||
      entry.status !== "error" ||
      !entry.retryable ||
      entry.file === undefined
    ) {
      return;
    }
    const { count: activeCount, bytes: activeBytes } = activeTotals();
    if (activeCount + 1 > maxAttachmentsPerMessage) {
      entry.error = `Maximum of ${maxAttachmentsPerMessage} attachments per message reached.`;
      publish();
      return;
    }
    if (activeBytes + entry.size > maxMessageBytes) {
      entry.error = `Total attachment size exceeds maximum limit of ${maxMessageBytes} bytes.`;
      publish();
      return;
    }
    entry.status = "queued";
    entry.error = undefined;
    entry.progress = undefined;
    entry.ref = undefined;
    pumpQueue(false);
    publish();
  };

  const discard = (): void => {
    controllerGeneration += 1;
    if (entries.length === 0) {
      return;
    }
    const snapshot = entries.splice(0, entries.length);
    publish();
    for (const entry of snapshot) {
      entry.attemptGen += 1;
      if (entry.abortController !== undefined) {
        const controller = entry.abortController;
        entry.abortController = undefined;
        controller.abort();
      }
      revokePreview(entry);
      if (entry.status === "ready" && entry.ref !== undefined) {
        const ref = entry.ref;
        entry.ref = undefined;
        reclaimAsset(ref);
      }
    }
  };

  const consume = (refIds?: ReadonlySet<string>): ChatAttachmentRef[] => {
    if (refIds === undefined) {
      controllerGeneration += 1;
      if (entries.length === 0) {
        return [];
      }
      const snapshot = entries.splice(0, entries.length);
      const refs: ChatAttachmentRef[] = [];
      for (const entry of snapshot) {
        entry.attemptGen += 1;
        if (entry.abortController !== undefined) {
          const controller = entry.abortController;
          entry.abortController = undefined;
          controller.abort();
        }
        revokePreview(entry);
        if (entry.status === "ready" && entry.ref !== undefined) {
          refs.push(cloneRef(entry.ref));
          entry.ref = undefined;
        }
      }
      publish();
      return refs;
    }

    if (entries.length === 0 || refIds.size === 0) {
      return [];
    }

    const refs: ChatAttachmentRef[] = [];
    let removedAny = false;
    for (let i = entries.length - 1; i >= 0; i -= 1) {
      const entry = entries[i]!;
      if (entry.status === "ready" && entry.ref !== undefined && refIds.has(entry.ref.id)) {
        entries.splice(i, 1);
        removedAny = true;
        entry.attemptGen += 1;
        revokePreview(entry);
        refs.unshift(cloneRef(entry.ref));
        entry.ref = undefined;
      }
    }
    if (removedAny) {
      publish();
    }
    return refs;
  };

  const readyRefs = (): ChatAttachmentRef[] => {
    const result: ChatAttachmentRef[] = [];
    for (const entry of entries) {
      if (entry.status === "ready" && entry.ref !== undefined) {
        result.push(cloneRef(entry.ref));
      }
    }
    return result;
  };

  const canSend: Accessor<boolean> = () =>
    chipsSignal().every((chip) => chip.status === "ready");
  const accept: Accessor<string> = () => acceptValue;

  return {
    attachments: chipsSignal,
    canSend,
    accept,
    add,
    remove,
    retry,
    clear: discard,
    readyRefs,
    consume,
    discard,
  };
}

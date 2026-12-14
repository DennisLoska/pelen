import {
  isAllowedAttachmentMimeType,
  isManagedAttachmentId,
  isValidAttachmentFilename,
  normalizeAttachmentMimeType,
} from "./attachment-policy.js";
import { chatEndpoints } from "./endpoints.js";
import { safeMediaUrl } from "./media-url.js";
import type { ChatAttachmentRef } from "./protocol.js";

const HTTP_SCHEME_RE = /^https?:\/\//i;
const MAX_UPLOAD_RESPONSE_BYTES = 65_536;
const MAX_ERROR_RESPONSE_BYTES = 16_384;

/** Options for {@link uploadChatAttachment}. */
export interface UploadChatAttachmentOptions {
  /**
   * Attachment collection URL (e.g. `"/api/chat/attachments"`). Wins over `apiBase` when both are
   * given; trailing slashes are stripped.
   *
   * @default undefined — uses `chatEndpoints(apiBase).attachments`.
   */
  url?: string;
  /**
   * API Base the attachment collection URL is derived from when `url` is omitted.
   *
   * @default "/api"
   */
  apiBase?: string;
  /**
   * Fetch implementation used for the upload request.
   *
   * @default globalThis.fetch
   */
  fetch?: typeof globalThis.fetch;
  /**
   * Extra request headers sent with the upload request. `Content-Type` and `X-Pelen-Filename` are
   * always set by the helper and override caller headers of the same name.
   *
   * @default undefined
   */
  headers?: HeadersInit;
  /**
   * `RequestInit.credentials` applied to the upload request.
   *
   * @default "same-origin"
   */
  credentials?: RequestCredentials;
  /**
   * Abort signal used to cancel the upload request.
   *
   * @default undefined
   */
  signal?: AbortSignal;
}

/** Options for {@link deleteChatAttachment}. */
export interface DeleteChatAttachmentOptions {
  /**
   * Attachment collection URL (e.g. `"/api/chat/attachments"`). Wins over `apiBase` when both are
   * given; trailing slashes are stripped.
   *
   * @default undefined — uses `chatEndpoints(apiBase).attachments`.
   */
  url?: string;
  /**
   * API Base the attachment collection URL is derived from when `url` is omitted.
   *
   * @default "/api"
   */
  apiBase?: string;
  /**
   * Fetch implementation used for the delete request.
   *
   * @default globalThis.fetch
   */
  fetch?: typeof globalThis.fetch;
  /**
   * Extra request headers sent with the delete request.
   *
   * @default undefined
   */
  headers?: HeadersInit;
  /**
   * `RequestInit.credentials` applied to the delete request.
   *
   * @default "same-origin"
   */
  credentials?: RequestCredentials;
  /**
   * Abort signal used to cancel the delete request.
   *
   * @default undefined
   */
  signal?: AbortSignal;
}

/**
 * Error raised by {@link uploadChatAttachment} and {@link deleteChatAttachment} when pre-request
 * validation, network transport, HTTP status, or response validation fails.
 */
export class ChatAttachmentUploadError extends Error {
  /** HTTP status code of the failed response, or `0` for pre-request validation and network failures. */
  readonly status: number;
  /** Stable, client-safe machine-readable error code. */
  readonly code: string;
  /** Whether retrying the same request may succeed. */
  readonly retryable: boolean;

  /**
   * Creates an error for a failed chat attachment upload or delete operation.
   *
   * @param message - Client-safe human-readable error message.
   * @param status - HTTP status code, or `0` when no HTTP response was received.
   * @param code - Machine-readable error code.
   * @param retryable - Whether retrying the same request may succeed.
   */
  constructor(message: string, status: number, code: string, retryable: boolean) {
    super(message);
    this.name = "ChatAttachmentUploadError";
    this.status = status;
    this.code = code;
    this.retryable = retryable;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isAbortError(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    (error as { name?: unknown }).name === "AbortError"
  );
}

function createAbortError(signal?: AbortSignal): unknown {
  if (signal !== undefined && signal.reason !== undefined) {
    return signal.reason;
  }
  return new DOMException("The operation was aborted.", "AbortError");
}

function resolveCollectionUrl(options?: { url?: string; apiBase?: string }): string {
  if (options?.url !== undefined) {
    const trimmed = options.url.trim();
    if (trimmed.length === 0) {
      throw new TypeError(
        `url must not be empty or whitespace-only (received ${JSON.stringify(options.url)}).`,
      );
    }
    if (trimmed.includes("?") || trimmed.includes("#")) {
      throw new TypeError(
        `url must not contain "?" or "#" (received ${JSON.stringify(options.url)}).`,
      );
    }
    const stripped = trimmed.replace(/\/+$/, "");
    if (stripped.length === 0) {
      throw new TypeError(`url must not be empty (received ${JSON.stringify(options.url)}).`);
    }
    return stripped;
  }

  return chatEndpoints(options?.apiBase).attachments;
}

function parseStrictHttpUrl(candidate: string): { url: URL; rawPath: string } | null {
  if (!HTTP_SCHEME_RE.test(candidate)) {
    return null;
  }

  const schemeEnd = candidate.indexOf("://");
  const afterScheme = candidate.slice(schemeEnd + 3);
  let authorityEnd = afterScheme.length;
  for (let i = 0; i < afterScheme.length; i += 1) {
    const code = afterScheme.charCodeAt(i);
    if (code === 47 || code === 63 || code === 35) {
      authorityEnd = i;
      break;
    }
  }

  const authority = afterScheme.slice(0, authorityEnd);
  if (authority.length === 0 || authority.includes("\\")) {
    return null;
  }

  let parsed: URL;
  try {
    parsed = new URL(candidate);
  } catch {
    return null;
  }

  if (
    (parsed.protocol !== "https:" && parsed.protocol !== "http:") ||
    parsed.hostname.length === 0 ||
    parsed.username.length > 0 ||
    parsed.password.length > 0
  ) {
    return null;
  }

  return { url: parsed, rawPath: afterScheme.slice(authorityEnd) };
}

function isValidCanonicalAttachmentUrl(rawUrl: string, collectionUrl: string, id: string): boolean {
  if (rawUrl.length === 0 || rawUrl.includes("?") || rawUrl.includes("#")) {
    return false;
  }
  if (safeMediaUrl(rawUrl, { allowBlob: false, allowDataImage: false }) !== rawUrl) {
    return false;
  }

  const parsedCollection = parseStrictHttpUrl(collectionUrl);
  if (parsedCollection !== null) {
    const collectionPath = parsedCollection.url.pathname.replace(/\/+$/, "");
    const expectedPath = `${collectionPath}/${id}`;
    if (rawUrl.startsWith("/")) {
      return rawUrl === expectedPath;
    }
    const parsedCandidate = parseStrictHttpUrl(rawUrl);
    return (
      parsedCandidate !== null &&
      parsedCandidate.url.origin === parsedCollection.url.origin &&
      parsedCandidate.url.pathname === expectedPath &&
      parsedCandidate.url.search === "" &&
      parsedCandidate.url.hash === "" &&
      parsedCandidate.rawPath === expectedPath
    );
  }

  const expectedPath = `${collectionUrl}/${id}`;
  return rawUrl.startsWith("/") && rawUrl === expectedPath;
}

function isJsonContentType(contentType: string | null): boolean {
  if (contentType === null) {
    return false;
  }
  const semi = contentType.indexOf(";");
  const essence = (semi === -1 ? contentType : contentType.slice(0, semi)).trim().toLowerCase();
  return essence === "application/json" || essence.endsWith("+json");
}

function defaultHttpError(status: number): ChatAttachmentUploadError {
  if (status === 401 || status === 403) {
    return new ChatAttachmentUploadError(
      "You are not authorized to access chat attachments.",
      status,
      "unauthorized",
      false,
    );
  }
  if (status === 404) {
    return new ChatAttachmentUploadError(
      "This attachment is unavailable.",
      status,
      "not_found",
      false,
    );
  }
  if (status === 413) {
    return new ChatAttachmentUploadError(
      "Attachment payload exceeds the maximum allowed size.",
      status,
      "too_large",
      false,
    );
  }
  if (status === 415) {
    return new ChatAttachmentUploadError(
      "Unsupported attachment media type.",
      status,
      "unsupported_media_type",
      false,
    );
  }
  if (status === 429) {
    return new ChatAttachmentUploadError(
      "Too many attachment requests. Please wait a moment and try again.",
      status,
      "rate_limited",
      true,
    );
  }
  if (status >= 500 && status <= 599) {
    return new ChatAttachmentUploadError(
      "Attachment service is temporarily unavailable.",
      status,
      "unavailable",
      true,
    );
  }
  return new ChatAttachmentUploadError(
    `Attachment request failed with status ${status}.`,
    status,
    "bad_request",
    false,
  );
}

async function readBoundedText(
  response: Response,
  maxBytes: number,
  signal?: AbortSignal,
): Promise<string | null> {
  if (signal?.aborted) {
    void response.body?.cancel().catch(() => {});
    throw createAbortError(signal);
  }
  if (response.body === null) {
    return "";
  }

  const reader = response.body.getReader();
  const onAbort = () => {
    void reader.cancel().catch(() => {});
  };
  signal?.addEventListener("abort", onAbort, { once: true });

  const decoder = new TextDecoder();
  let totalBytes = 0;
  let text = "";
  let finished = false;

  try {
    while (true) {
      if (signal?.aborted) {
        throw createAbortError(signal);
      }
      const { value, done } = await reader.read();
      if (signal?.aborted) {
        throw createAbortError(signal);
      }
      if (done) {
        finished = true;
        text += decoder.decode();
        return text;
      }
      totalBytes += value.byteLength;
      if (totalBytes > maxBytes) {
        return null;
      }
      text += decoder.decode(value, { stream: true });
    }
  } catch (error) {
    if (signal?.aborted || isAbortError(error)) {
      throw error;
    }
    return null;
  } finally {
    signal?.removeEventListener("abort", onAbort);
    if (!finished) {
      void reader.cancel().catch(() => {});
    }
    try {
      reader.releaseLock();
    } catch {
      // Ignore if reader lock was already released.
    }
  }
}

async function mapErrorResponse(
  response: Response,
  signal?: AbortSignal,
): Promise<ChatAttachmentUploadError> {
  const fallback = defaultHttpError(response.status);
  if (!isJsonContentType(response.headers.get("content-type"))) {
    void response.body?.cancel().catch(() => {});
    return fallback;
  }

  const rawText = await readBoundedText(response, MAX_ERROR_RESPONSE_BYTES, signal);
  if (rawText === null || rawText.trim().length === 0) {
    return fallback;
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    return fallback;
  }

  if (isRecord(parsed) && isRecord(parsed.error)) {
    const err = parsed.error;
    const code = typeof err.code === "string" && err.code.trim().length > 0 ? err.code : undefined;
    const message =
      typeof err.message === "string" && err.message.trim().length > 0 ? err.message : undefined;
    const retryable = typeof err.retryable === "boolean" ? err.retryable : fallback.retryable;

    if (code !== undefined && message !== undefined) {
      return new ChatAttachmentUploadError(message, response.status, code, retryable);
    }
  }

  return fallback;
}

/**
 * Uploads a binary file to the Chat Attachments collection and validates the server-issued
 * managed {@link ChatAttachmentRef}.
 *
 * Pre-validates non-empty size, allowlisted MIME type and filename safety before calling `fetch`,
 * sends the raw `File` with normalized `Content-Type` and single-encoded `X-Pelen-Filename`, and
 * verifies that the `201 Created` JSON payload echoes a managed ID, exact metadata and canonical
 * URL under the target collection.
 *
 * @param file - File to upload.
 * @param options - Endpoint URL or API Base, headers, credentials, custom `fetch` and abort signal.
 * @returns Resolves to the validated managed {@link ChatAttachmentRef}.
 * @throws {@link ChatAttachmentUploadError} Rejects when pre-validation fails (`status: 0`,
 *   `code: "bad_request"`, `retryable: false`), transport fails (`status: 0`, `retryable: true`),
 *   the server responds with a non-`201` status, or the `201` payload fails validation.
 * @remarks Isomorphic Web-standard Core helper using global `fetch`. Throws a `TypeError` when
 *   `options.url` is empty/whitespace-only or when `options.url` or `options.apiBase` contains `?`
 *   or `#`. Native `AbortError`s and rejections raised while `options.signal` is aborted propagate
 *   unchanged. Non-JSON error response bodies are never included in the thrown error message.
 * @example
 * ```ts
 * import { uploadChatAttachment } from "@pelen/kit/chat";
 *
 * declare const file: File;
 *
 * const ref = await uploadChatAttachment(file, { apiBase: "/api" });
 * console.log(ref.id, ref.url);
 * ```
 */
export async function uploadChatAttachment(
  file: File,
  options?: UploadChatAttachmentOptions,
): Promise<ChatAttachmentRef> {
  const collectionUrl = resolveCollectionUrl(options);

  if (!Number.isSafeInteger(file.size) || file.size <= 0) {
    throw new ChatAttachmentUploadError(
      "Attachment file must not be empty.",
      0,
      "bad_request",
      false,
    );
  }

  const mimeType = normalizeAttachmentMimeType(file.type);
  if (mimeType === null || !isAllowedAttachmentMimeType(mimeType)) {
    throw new ChatAttachmentUploadError(
      "Unsupported attachment media type.",
      0,
      "bad_request",
      false,
    );
  }

  if (!isValidAttachmentFilename(file.name)) {
    throw new ChatAttachmentUploadError(
      "Invalid attachment filename.",
      0,
      "bad_request",
      false,
    );
  }

  const headers = new Headers(options?.headers);
  headers.set("content-type", mimeType);
  headers.set("x-pelen-filename", encodeURIComponent(file.name));

  const fetchFn = options?.fetch ?? globalThis.fetch;
  const init: RequestInit = {
    method: "POST",
    headers,
    body: file,
    credentials: options?.credentials ?? "same-origin",
  };
  if (options?.signal !== undefined) {
    init.signal = options.signal;
  }

  let response: Response;
  try {
    response = await fetchFn(collectionUrl, init);
  } catch (error) {
    if (options?.signal?.aborted || isAbortError(error)) {
      throw error;
    }
    throw new ChatAttachmentUploadError(
      "Unable to reach the attachment service.",
      0,
      "network_error",
      true,
    );
  }

  if (response.status !== 201) {
    if (!response.ok) {
      throw await mapErrorResponse(response, options?.signal);
    }
    void response.body?.cancel().catch(() => {});
    throw new ChatAttachmentUploadError(
      `Unexpected attachment upload status ${response.status}.`,
      response.status,
      "bad_output",
      false,
    );
  }

  const rawText = await readBoundedText(response, MAX_UPLOAD_RESPONSE_BYTES, options?.signal);
  if (rawText === null || rawText.trim().length === 0) {
    throw new ChatAttachmentUploadError(
      "Invalid attachment upload response.",
      response.status,
      "bad_output",
      false,
    );
  }

  let body: unknown;
  try {
    body = JSON.parse(rawText);
  } catch {
    throw new ChatAttachmentUploadError(
      "Invalid attachment upload response.",
      response.status,
      "bad_output",
      false,
    );
  }

  if (
    !isRecord(body) ||
    typeof body.id !== "string" ||
    !isManagedAttachmentId(body.id) ||
    typeof body.name !== "string" ||
    body.name !== file.name ||
    typeof body.mimeType !== "string" ||
    body.mimeType !== mimeType ||
    typeof body.size !== "number" ||
    !Number.isSafeInteger(body.size) ||
    body.size !== file.size ||
    typeof body.url !== "string" ||
    !isValidCanonicalAttachmentUrl(body.url, collectionUrl, body.id)
  ) {
    throw new ChatAttachmentUploadError(
      "Invalid attachment upload response.",
      response.status,
      "bad_output",
      false,
    );
  }

  return {
    id: body.id,
    name: body.name,
    mimeType: body.mimeType,
    size: body.size,
    url: body.url,
  };
}

/**
 * Deletes a managed Chat Attachment by ID from the Chat Attachments collection.
 *
 * Validates that `id` matches the managed attachment ID grammar (`att_<32 hex>`) before calling
 * `fetch`, sends `DELETE` to `<collection>/<id>`, and resolves when the server answers `204` or
 * `200`.
 *
 * @param id - Managed attachment ID (`att_<32 hex>`).
 * @param options - Endpoint URL or API Base, headers, credentials, custom `fetch` and abort signal.
 * @throws {@link ChatAttachmentUploadError} Rejects when `id` is not a managed attachment ID
 *   (`status: 0`, `code: "bad_request"`, `retryable: false`), transport fails (`status: 0`,
 *   `retryable: true`), or the server answers with an error status.
 * @remarks Isomorphic Web-standard Core helper using global `fetch`. Throws a `TypeError` when
 *   `options.url` is empty/whitespace-only or when `options.url` or `options.apiBase` contains `?`
 *   or `#`. Native `AbortError`s and rejections raised while `options.signal` is aborted propagate
 *   unchanged. Non-JSON error response bodies are never included in the thrown error message.
 * @example
 * ```ts
 * import { deleteChatAttachment } from "@pelen/kit/chat";
 *
 * await deleteChatAttachment("att_0123456789abcdef0123456789abcdef", { apiBase: "/api" });
 * ```
 */
export async function deleteChatAttachment(
  id: string,
  options?: DeleteChatAttachmentOptions,
): Promise<void> {
  const collectionUrl = resolveCollectionUrl(options);

  if (!isManagedAttachmentId(id)) {
    throw new ChatAttachmentUploadError(
      "Invalid attachment ID.",
      0,
      "bad_request",
      false,
    );
  }

  const fetchFn = options?.fetch ?? globalThis.fetch;
  const init: RequestInit = {
    method: "DELETE",
    headers: new Headers(options?.headers),
    credentials: options?.credentials ?? "same-origin",
  };
  if (options?.signal !== undefined) {
    init.signal = options.signal;
  }

  let response: Response;
  try {
    response = await fetchFn(`${collectionUrl}/${id}`, init);
  } catch (error) {
    if (options?.signal?.aborted || isAbortError(error)) {
      throw error;
    }
    throw new ChatAttachmentUploadError(
      "Unable to reach the attachment service.",
      0,
      "network_error",
      true,
    );
  }

  if (response.status === 204 || response.status === 200) {
    void response.body?.cancel().catch(() => {});
    return;
  }

  if (!response.ok) {
    throw await mapErrorResponse(response, options?.signal);
  }

  void response.body?.cancel().catch(() => {});
  throw new ChatAttachmentUploadError(
    `Unexpected attachment delete status ${response.status}.`,
    response.status,
    "bad_output",
    false,
  );
}

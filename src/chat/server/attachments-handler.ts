/**
 * Fetch-standard authenticated binary Chat Attachment routes (`POST`, `GET`, `HEAD`, `DELETE`).
 *
 * Exports {@link handleAuthorizedAttachmentRequest} internally for Pelen Server `chatFeature`
 * mounting (so authorization and the Origin Guard run once) and the public standalone
 * {@link createChatAttachmentsHandler}. Web-standard Core module with zero Node built-ins or globals.
 *
 * @module
 */

import {
  isAllowedAttachmentMimeType,
  isManagedAttachmentId,
  isValidAttachmentFilename,
  normalizeAttachmentMimeType,
} from "../attachment-policy.js";
import { readAttachmentBytes } from "./attachment-bytes.js";
import { parseSingleByteRange, sliceAttachmentStream, type ByteRange } from "./attachment-range.js";
import { ChatAttachmentCapacityError, type StoredChatAttachment } from "./attachment-store.js";
import {
  validateAttachmentSignature,
  validateStoredAttachmentMetadata,
} from "./attachment-validation.js";
import {
  ATTACHMENT_UNAVAILABLE_MESSAGE,
  normalizeAttachmentBasePath,
  type ResolvedChatAttachmentService,
} from "./attachments.js";
import { chatEngineControls, type ChatEngine } from "./chat-engine.js";
import { SAFE_CHAT_ERROR_MESSAGES } from "./error-map.js";
import {
  createOriginGuard,
  isUnsafeMethod,
  normalizeAllowedOrigins,
} from "./origin-guard.js";
import { isAbortError } from "./tool-loop.js";

const MAX_ENCODED_FILENAME_LENGTH = 1024;
const DIGITS_RE = /^\d+$/;

const CAPACITY_EXCEEDED_MESSAGE =
  "Attachment storage is temporarily full. Please try again later.";

const HANDLER_MESSAGES = {
  notFound: "Not found.",
  methodNotAllowed: "Method not allowed.",
  crossOrigin: "Cross-origin requests are not allowed.",
  unsupportedMediaType: "Unsupported attachment media type.",
  unsupportedEncoding: "Unsupported Content-Encoding for attachment upload.",
  invalidFilename: "Invalid attachment filename.",
  emptyBody: "Attachment payload must not be empty.",
  tooLarge: "Attachment payload exceeds the maximum allowed size.",
  rangeNotSatisfiable: "Requested byte range is not satisfiable.",
} as const;

const MIME_EXTENSIONS: Readonly<Record<string, string>> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/gif": "gif",
  "image/webp": "webp",
  "audio/mpeg": "mp3",
  "audio/wav": "wav",
  "audio/ogg": "ogg",
  "audio/webm": "webm",
  "video/mp4": "mp4",
  "video/webm": "webm",
};

/** Authorized attachment operation dispatched by {@link handleAuthorizedAttachmentRequest}. */
export type AuthorizedAttachmentAction = "upload" | "get" | "head" | "delete";

/** Parameters for the internal {@link handleAuthorizedAttachmentRequest} dispatcher. */
export interface AuthorizedAttachmentRequest<Ctx = undefined> {
  /** Resolved Chat Attachment service from the Chat Engine. */
  readonly service: ResolvedChatAttachmentService<Ctx>;
  /** Trusted principal context already resolved by `authorize`. */
  readonly ctx: Ctx;
  /** Incoming Fetch request. */
  readonly request: Request;
  /** Route action to execute. */
  readonly action: AuthorizedAttachmentAction;
  /** Decoded item identifier for `get`, `head`, and `delete` actions. */
  readonly id?: string;
  /** Optional server-side error reporter. Throws are swallowed. */
  readonly onError?: (error: unknown, ctx: Ctx | undefined) => void;
}

/**
 * Options for {@link createChatAttachmentsHandler}.
 *
 * @typeParam Ctx - Request context resolved by `authorize`.
 */
export interface CreateChatAttachmentsHandlerOptions<Ctx = undefined> {
  /** Chat Engine created with {@link CreateChatEngineOptions.attachments} enabled. */
  engine: ChatEngine<Ctx>;
  /**
   * Resolves the request context. Return `null` to reject with 401, or return/throw a `Response`
   * to send a custom auth response with `cache-control: no-store`.
   */
  authorize: (request: Request) => Ctx | Response | null | Promise<Ctx | Response | null>;
  /**
   * Normalized root-relative mount prefix matching the engine's configured attachment `basePath`.
   * @default undefined — uses the Chat Engine's resolved attachment `basePath`.
   */
  basePath?: string;
  /**
   * Extra exact `http(s)://host[:port]` browser origins accepted by the built-in Origin Guard on
   * unsafe methods (`POST`, `DELETE`).
   * @default [] — allows same-origin requests only.
   */
  allowedOrigins?: readonly string[];
  /**
   * Called with unexpected authorization, stream or storage errors for server-side logging.
   * Throws are swallowed.
   */
  onError?: (error: unknown, ctx: Ctx | undefined) => void;
}

/** Fetch-standard Chat Attachments Handler serving binary uploads, ranged downloads and deletes. */
export type ChatAttachmentsHandler = (request: Request) => Promise<Response>;

function cancelBodyQuietly(request: Request): void {
  try {
    void request.body?.cancel().catch(() => undefined);
  } catch {
    // Body may already be locked or disturbed.
  }
}

function reportError<Ctx>(
  onError: ((error: unknown, ctx: Ctx | undefined) => void) | undefined,
  error: unknown,
  ctx: Ctx | undefined,
): void {
  if (onError === undefined) return;
  try {
    const result: unknown = onError(error, ctx);
    if (typeof (result as PromiseLike<unknown> | null | undefined)?.then === "function") {
      (result as PromiseLike<unknown>).then(undefined, () => undefined);
    }
  } catch {
    // A failing logger must never break the response.
  }
}

function withNoStore(response: Response): Response {
  if (response.headers.get("cache-control") === "no-store") {
    return response;
  }
  const headers = new Headers(response.headers);
  headers.set("cache-control", "no-store");
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

function errorResponse(
  status: number,
  code: string,
  message: string,
  options: { retryable?: boolean; headers?: HeadersInit; headOnly?: boolean } = {},
): Response {
  const headers = new Headers(options.headers);
  headers.set("cache-control", "no-store");
  headers.set("x-content-type-options", "nosniff");
  if (options.headOnly === true) {
    return new Response(null, { status, headers });
  }
  headers.set("content-type", "application/json; charset=utf-8");
  return new Response(
    JSON.stringify({
      error: {
        code,
        message,
        retryable: options.retryable === true,
      },
    }),
    { status, headers },
  );
}

function unavailableResponse(headOnly: boolean): Response {
  return errorResponse(404, "not_found", ATTACHMENT_UNAVAILABLE_MESSAGE, { headOnly });
}

function isPrintableAscii(value: string): boolean {
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    if (code < 0x20 || code > 0x7e) {
      return false;
    }
  }
  return true;
}

function parseUploadedFilename(request: Request): string | null {
  const raw = request.headers.get("x-pelen-filename");
  if (
    raw === null ||
    raw.length === 0 ||
    raw.length > MAX_ENCODED_FILENAME_LENGTH ||
    !isPrintableAscii(raw)
  ) {
    return null;
  }
  let decoded: string;
  try {
    decoded = decodeURIComponent(raw);
  } catch {
    return null;
  }
  return isValidAttachmentFilename(decoded) ? decoded : null;
}

function encodeRfc5987(value: string): string {
  return encodeURIComponent(value).replace(
    /['()*]/g,
    (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`,
  );
}

function extensionForMimeType(mimeType: string): string {
  return MIME_EXTENSIONS[mimeType] ?? "bin";
}

function buildDownloadHeaders(
  meta: StoredChatAttachment,
  contentLength: number,
  contentRange?: string,
): Headers {
  const ext = extensionForMimeType(meta.mimeType);
  const headers = new Headers({
    "content-type": meta.mimeType,
    "content-length": String(contentLength),
    "content-disposition": `attachment; filename="attachment.${ext}"; filename*=UTF-8''${encodeRfc5987(meta.name)}`,
    "x-content-type-options": "nosniff",
    "cache-control": "private, no-store",
    "content-security-policy": "default-src 'none'; sandbox",
    "cross-origin-resource-policy": "same-origin",
    "accept-ranges": "bytes",
  });
  if (contentRange !== undefined) {
    headers.set("content-range", contentRange);
  }
  return headers;
}

async function handleUpload<Ctx>(
  service: ResolvedChatAttachmentService<Ctx>,
  ctx: Ctx,
  request: Request,
  onError?: (error: unknown, ctx: Ctx | undefined) => void,
): Promise<Response> {
  // 1. Validate Content-Encoding (identity or absent) and single allowed Content-Type.
  const contentEncoding = request.headers.get("content-encoding");
  if (contentEncoding !== null) {
    const normalizedEncoding = contentEncoding.trim().toLowerCase();
    if (normalizedEncoding !== "" && normalizedEncoding !== "identity") {
      cancelBodyQuietly(request);
      return errorResponse(415, "bad_request", HANDLER_MESSAGES.unsupportedEncoding);
    }
  }

  const rawContentType = request.headers.get("content-type");
  const mimeType = rawContentType !== null ? normalizeAttachmentMimeType(rawContentType) : null;
  if (mimeType === null || !isAllowedAttachmentMimeType(mimeType, service.limits.allowedMimeTypes)) {
    cancelBodyQuietly(request);
    return errorResponse(415, "bad_request", HANDLER_MESSAGES.unsupportedMediaType);
  }

  // 2. Validate X-Pelen-Filename (encoded ASCII <= 1024, single decode, safe filename).
  const name = parseUploadedFilename(request);
  if (name === null) {
    cancelBodyQuietly(request);
    return errorResponse(400, "bad_request", HANDLER_MESSAGES.invalidFilename);
  }

  // 3. Validate declared Content-Length (if present).
  let declaredLength: number | undefined;
  const rawLength = request.headers.get("content-length");
  if (rawLength !== null) {
    const trimmed = rawLength.trim();
    if (!DIGITS_RE.test(trimmed)) {
      cancelBodyQuietly(request);
      return errorResponse(413, "bad_request", HANDLER_MESSAGES.tooLarge);
    }
    const parsed = Number(trimmed);
    if (!Number.isSafeInteger(parsed) || parsed > service.limits.maxFileBytes) {
      cancelBodyQuietly(request);
      return errorResponse(413, "bad_request", HANDLER_MESSAGES.tooLarge);
    }
    if (parsed === 0) {
      cancelBodyQuietly(request);
      return errorResponse(400, "bad_request", HANDLER_MESSAGES.emptyBody);
    }
    declaredLength = parsed;
  }

  // 4. Stream body with strict byte cap and declared-length enforcement.
  if (request.body === null) {
    return errorResponse(400, "bad_request", HANDLER_MESSAGES.emptyBody);
  }

  let bytes: Uint8Array;
  try {
    bytes = await readAttachmentBytes(
      request.body,
      service.limits.maxFileBytes,
      request.signal,
      declaredLength,
    );
  } catch (error) {
    if (error instanceof RangeError) {
      return errorResponse(413, "bad_request", HANDLER_MESSAGES.tooLarge);
    }
    if (isAbortError(error) || request.signal.aborted) {
      return errorResponse(400, "bad_request", SAFE_CHAT_ERROR_MESSAGES.bad_request);
    }
    reportError(onError, error, ctx);
    return errorResponse(500, "internal", SAFE_CHAT_ERROR_MESSAGES.internal);
  }

  if (bytes.byteLength === 0) {
    return errorResponse(400, "bad_request", HANDLER_MESSAGES.emptyBody);
  }

  // 5. Verify container magic-byte signature matches declared MIME type.
  if (!validateAttachmentSignature(mimeType, bytes)) {
    return errorResponse(415, "bad_request", HANDLER_MESSAGES.unsupportedMediaType);
  }

  // 6. Persist under the resolved principal.
  let meta: StoredChatAttachment;
  try {
    const principal = service.resolvePrincipal(ctx);
    meta = await service.store.put(principal, { name, mimeType, bytes }, request.signal);
  } catch (error) {
    if (error instanceof ChatAttachmentCapacityError) {
      return errorResponse(503, "unavailable", CAPACITY_EXCEEDED_MESSAGE, { retryable: true });
    }
    reportError(onError, error, ctx);
    return errorResponse(500, "internal", SAFE_CHAT_ERROR_MESSAGES.internal);
  }

  // 7. Validate store-returned metadata and respond 201 Created.
  if (
    !validateStoredAttachmentMetadata(meta) ||
    meta.name !== name ||
    meta.mimeType !== mimeType ||
    meta.size !== bytes.byteLength
  ) {
    reportError(onError, new Error("Chat attachment store returned invalid metadata."), ctx);
    return errorResponse(500, "internal", SAFE_CHAT_ERROR_MESSAGES.internal);
  }

  const ref = service.toCanonicalRef(meta);
  const location = service.canonicalUrl(meta.id);
  return new Response(JSON.stringify(ref), {
    status: 201,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "private, no-store",
      "x-content-type-options": "nosniff",
      location,
    },
  });
}

async function handleGetOrHead<Ctx>(
  service: ResolvedChatAttachmentService<Ctx>,
  ctx: Ctx,
  request: Request,
  id: string | undefined,
  isHead: boolean,
  onError?: (error: unknown, ctx: Ctx | undefined) => void,
): Promise<Response> {
  if (id === undefined || !isManagedAttachmentId(id)) {
    return unavailableResponse(isHead);
  }

  let principal: string;
  let meta: StoredChatAttachment | null;
  try {
    principal = service.resolvePrincipal(ctx);
    meta = await service.store.stat(principal, id, request.signal);
  } catch (error) {
    reportError(onError, error, ctx);
    return errorResponse(500, "internal", SAFE_CHAT_ERROR_MESSAGES.internal, { headOnly: isHead });
  }

  if (meta === null) {
    return unavailableResponse(isHead);
  }

  if (!validateStoredAttachmentMetadata(meta, id)) {
    reportError(onError, new Error("Chat attachment store returned invalid metadata."), ctx);
    return errorResponse(500, "internal", SAFE_CHAT_ERROR_MESSAGES.internal, { headOnly: isHead });
  }

  if (isHead) {
    return new Response(null, {
      status: 200,
      headers: buildDownloadHeaders(meta, meta.size),
    });
  }

  let range: ByteRange | undefined;
  const rangeHeader = request.headers.get("range");
  if (rangeHeader !== null) {
    const parsed = parseSingleByteRange(rangeHeader, meta.size);
    if (parsed === null) {
      return errorResponse(416, "bad_request", HANDLER_MESSAGES.rangeNotSatisfiable, {
        headers: { "content-range": `bytes */${meta.size}` },
      });
    }
    range = parsed;
  }

  let stream: ReadableStream<Uint8Array> | null;
  try {
    stream = await service.store.read(principal, id, request.signal);
  } catch (error) {
    reportError(onError, error, ctx);
    return errorResponse(500, "internal", SAFE_CHAT_ERROR_MESSAGES.internal);
  }

  if (stream === null) {
    return unavailableResponse(false);
  }

  if (range !== undefined) {
    const sliced = sliceAttachmentStream(stream, range, request.signal);
    return new Response(sliced, {
      status: 206,
      headers: buildDownloadHeaders(
        meta,
        range.length,
        `bytes ${range.start}-${range.end}/${meta.size}`,
      ),
    });
  }

  if (meta.size === 0) {
    try {
      void stream.cancel().catch(() => undefined);
    } catch {
      // Best-effort cancellation.
    }
    return new Response(null, {
      status: 200,
      headers: buildDownloadHeaders(meta, 0),
    });
  }

  const bounded = sliceAttachmentStream(
    stream,
    { start: 0, end: meta.size - 1, length: meta.size },
    request.signal,
  );
  return new Response(bounded, {
    status: 200,
    headers: buildDownloadHeaders(meta, meta.size),
  });
}

async function handleDelete<Ctx>(
  service: ResolvedChatAttachmentService<Ctx>,
  ctx: Ctx,
  request: Request,
  id: string | undefined,
  onError?: (error: unknown, ctx: Ctx | undefined) => void,
): Promise<Response> {
  if (id === undefined || !isManagedAttachmentId(id)) {
    return unavailableResponse(false);
  }

  let deleted: boolean;
  try {
    const principal = service.resolvePrincipal(ctx);
    deleted = await service.store.delete(principal, id, request.signal);
  } catch (error) {
    reportError(onError, error, ctx);
    return errorResponse(500, "internal", SAFE_CHAT_ERROR_MESSAGES.internal);
  }

  if (!deleted) {
    return unavailableResponse(false);
  }

  return new Response(null, {
    status: 204,
    headers: {
      "cache-control": "no-store",
      "x-content-type-options": "nosniff",
    },
  });
}

/**
 * Executes an already-authorized Chat Attachment request against a resolved attachment service.
 *
 * Shared by standalone {@link createChatAttachmentsHandler} and Pelen Server `chatFeature` so
 * authorization and the Origin Guard never run twice.
 *
 * @internal
 */
export async function handleAuthorizedAttachmentRequest<Ctx = undefined>(
  input: AuthorizedAttachmentRequest<Ctx>,
): Promise<Response> {
  const { service, ctx, request, action, id, onError } = input;
  switch (action) {
    case "upload":
      return handleUpload(service, ctx, request, onError);
    case "get":
      return handleGetOrHead(service, ctx, request, id, false, onError);
    case "head":
      return handleGetOrHead(service, ctx, request, id, true, onError);
    case "delete":
      return handleDelete(service, ctx, request, id, onError);
  }
}

type ParsedAttachmentRoute =
  | { readonly kind: "collection" }
  | { readonly kind: "item"; readonly id: string }
  | { readonly kind: "not_found" };

function parseAttachmentRoute(urlString: string, basePath: string): ParsedAttachmentRoute {
  let pathname: string;
  try {
    pathname = new URL(urlString).pathname;
  } catch {
    return { kind: "not_found" };
  }

  let rawId: string | undefined;
  if (basePath === "/") {
    if (pathname === "/") {
      return { kind: "collection" };
    }
    const rest = pathname.startsWith("/") ? pathname.slice(1) : pathname;
    if (rest.length === 0 || rest.includes("/")) {
      return { kind: "not_found" };
    }
    rawId = rest;
  } else {
    if (pathname === basePath || pathname === `${basePath}/`) {
      return { kind: "collection" };
    }
    const prefix = `${basePath}/`;
    if (!pathname.startsWith(prefix)) {
      return { kind: "not_found" };
    }
    const rest = pathname.slice(prefix.length);
    if (rest.length === 0 || rest.includes("/")) {
      return { kind: "not_found" };
    }
    rawId = rest;
  }

  let decodedId: string;
  try {
    decodedId = decodeURIComponent(rawId);
  } catch {
    decodedId = "";
  }
  return { kind: "item", id: decodedId };
}

/**
 * Creates a Fetch-standard handler for authenticated binary Chat Attachment uploads, ranged
 * downloads, metadata probes and deletions backed by a {@link ChatEngine}'s attachment service.
 *
 * Routes, relative to {@link CreateChatAttachmentsHandlerOptions.basePath} (defaulting to the
 * engine's configured attachment `basePath`):
 * - `POST /` — validates media type, `X-Pelen-Filename`, `Content-Length`, byte cap and binary
 *   container magic bytes, persists under the resolved principal, and returns `201 Created` with
 *   `Location` and a canonical {@link ChatAttachmentRef}.
 * - `GET /:id` — streams the stored bytes (with single byte `Range` support, returning `206` or
 *   `416`) with hardened attachment security headers.
 * - `HEAD /:id` — returns headers without reading payload bytes and ignores `Range`.
 * - `DELETE /:id` — removes a principal-owned attachment (`204`) or answers with an identical `404`.
 *
 * Unsafe methods (`POST`, `DELETE`) enforce the built-in Origin Guard before `authorize` and before
 * reading the request body.
 *
 * @typeParam Ctx - Request context resolved by `authorize`.
 * @param options - Chat Engine, `authorize`, optional `basePath`, `allowedOrigins` and `onError`.
 * @returns A {@link ChatAttachmentsHandler}.
 * @remarks Throws a `TypeError` at construction if `engine` was not created with `attachments`
 * enabled, `authorize` is not a function, `onError` is supplied and not a function, `allowedOrigins`
 * contains an invalid origin, or `basePath` is invalid or disagrees with the engine's configured
 * attachment `basePath`.
 *
 * @example
 * ```ts
 * import { anthropic, pelen } from "@pelen/kit/ai";
 * import {
 *   createChatAttachmentsHandler,
 *   createChatEngine,
 *   memoryAttachmentStore,
 * } from "@pelen/kit/chat/server";
 *
 * const router = pelen({ providers: [anthropic({ defaultModel: "claude-sonnet-5-5" })] });
 * const engine = createChatEngine<{ userId: string }>({
 *   router,
 *   attachments: {
 *     principal: (ctx) => ctx.userId,
 *     store: memoryAttachmentStore(),
 *   },
 * });
 *
 * export const attachments = createChatAttachmentsHandler<{ userId: string }>({
 *   engine,
 *   authorize: (request) => {
 *     const userId = request.headers.get("x-user-id");
 *     return userId ? { userId } : null;
 *   },
 * });
 * ```
 */
export function createChatAttachmentsHandler<Ctx = undefined>(
  options: CreateChatAttachmentsHandlerOptions<Ctx>,
): ChatAttachmentsHandler {
  if (options === null || typeof options !== "object" || Array.isArray(options)) {
    throw new TypeError("createChatAttachmentsHandler requires an options object.");
  }
  const controls = chatEngineControls(options.engine);
  const service = controls?.attachments as ResolvedChatAttachmentService<Ctx> | undefined;
  if (service === undefined) {
    throw new TypeError(
      "createChatAttachmentsHandler requires an engine created with attachments enabled.",
    );
  }
  if (typeof options.authorize !== "function") {
    throw new TypeError("createChatAttachmentsHandler requires an authorize function.");
  }
  if (options.onError !== undefined && typeof options.onError !== "function") {
    throw new TypeError("createChatAttachmentsHandler: onError must be a function.");
  }
  if (options.allowedOrigins !== undefined) {
    normalizeAllowedOrigins(options.allowedOrigins);
  }
  const originGuard = createOriginGuard(
    options.allowedOrigins !== undefined ? { allowedOrigins: options.allowedOrigins } : undefined,
  );

  let basePath = service.basePath;
  if (options.basePath !== undefined) {
    const normalized = normalizeAttachmentBasePath(options.basePath);
    if (normalized !== service.basePath) {
      throw new TypeError(
        `createChatAttachmentsHandler: basePath (${JSON.stringify(normalized)}) must match the engine's attachment basePath (${JSON.stringify(service.basePath)}).`,
      );
    }
    basePath = normalized;
  }

  const { authorize, onError } = options;

  return async (request: Request): Promise<Response> => {
    const method = request.method.toUpperCase();
    const route = parseAttachmentRoute(request.url, basePath);
    if (route.kind === "not_found") {
      cancelBodyQuietly(request);
      return errorResponse(404, "not_found", HANDLER_MESSAGES.notFound, {
        headOnly: method === "HEAD",
      });
    }

    let action: AuthorizedAttachmentAction;
    if (route.kind === "collection") {
      if (method !== "POST") {
        cancelBodyQuietly(request);
        return errorResponse(405, "bad_request", HANDLER_MESSAGES.methodNotAllowed, {
          headers: { allow: "POST" },
          headOnly: method === "HEAD",
        });
      }
      action = "upload";
    } else {
      if (method === "GET") {
        action = "get";
      } else if (method === "HEAD") {
        action = "head";
      } else if (method === "DELETE") {
        action = "delete";
      } else {
        cancelBodyQuietly(request);
        return errorResponse(405, "bad_request", HANDLER_MESSAGES.methodNotAllowed, {
          headers: { allow: "GET, HEAD, DELETE" },
        });
      }
    }

    if (isUnsafeMethod(method) && !originGuard(request)) {
      cancelBodyQuietly(request);
      return errorResponse(403, "unauthorized", HANDLER_MESSAGES.crossOrigin);
    }

    let ctx: Ctx;
    try {
      const verdict = await authorize(request);
      if (verdict instanceof Response) {
        cancelBodyQuietly(request);
        return withNoStore(verdict);
      }
      if (verdict === null || verdict === undefined) {
        cancelBodyQuietly(request);
        return errorResponse(401, "unauthorized", SAFE_CHAT_ERROR_MESSAGES.unauthorized, {
          headOnly: method === "HEAD",
        });
      }
      ctx = verdict;
    } catch (error) {
      cancelBodyQuietly(request);
      if (error instanceof Response) {
        return withNoStore(error);
      }
      reportError(onError, error, undefined);
      return errorResponse(500, "internal", SAFE_CHAT_ERROR_MESSAGES.internal, {
        headOnly: method === "HEAD",
      });
    }

    return handleAuthorizedAttachmentRequest({
      service,
      ctx,
      request,
      action,
      ...(route.kind === "item" ? { id: route.id } : {}),
      ...(onError !== undefined ? { onError } : {}),
    });
  };
}

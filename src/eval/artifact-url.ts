/**
 * Options for {@link safeArtifactUrl}.
 */
export interface SafeArtifactUrlOptions {
  /**
   * Whether base64 `data:` URIs of raster images (`png`, `jpeg`, `webp`, `gif`, `avif`), audio
   * (`wav`, `x-wav`, `mpeg`, `ogg`, `webm`) and video (`webm`, `mp4`) are accepted.
   * @default false
   */
  allowDataUri?: boolean;
  /**
   * Maximum decoded size of an accepted `data:` URI in bytes; non-positive or non-finite values reject every `data:` URI.
   * @default 5_242_880
   */
  maxDataUriBytes?: number;
}

const DEFAULT_MAX_DATA_URI_BYTES = 5_242_880;

const HTTP_SCHEME_RE = /^https?:\/\//i;

const SAFE_DATA_URI_RE =
  /^data:(?:image\/(?:png|jpeg|webp|gif|avif)|audio\/(?:wav|x-wav|mpeg|ogg|webm)|video\/(?:webm|mp4));base64,([A-Za-z0-9+/]+={0,2})$/i;

const BASE64_PAYLOAD_RE = /^[A-Za-z0-9+/]+={0,2}$/;

function hasAsciiControlChar(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f) {
      return true;
    }
  }
  return false;
}

function isValidBase64Payload(payload: string): boolean {
  if (payload.length === 0 || payload.length % 4 === 1) {
    return false;
  }
  if (!BASE64_PAYLOAD_RE.test(payload)) {
    return false;
  }
  if (payload.includes("=") && payload.length % 4 !== 0) {
    return false;
  }
  return true;
}

function estimateBase64Bytes(payload: string): number {
  let padding = 0;
  if (payload.endsWith("==")) {
    padding = 2;
  } else if (payload.endsWith("=")) {
    padding = 1;
  }
  return Math.max(0, Math.floor((payload.length * 3) / 4) - padding);
}

function isValidHttpUrl(candidate: string): boolean {
  if (!HTTP_SCHEME_RE.test(candidate)) {
    return false;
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

  if (authorityEnd === 0) {
    return false;
  }

  let parsed: URL;
  try {
    parsed = new URL(candidate);
  } catch {
    return false;
  }

  return (
    (parsed.protocol === "https:" || parsed.protocol === "http:") &&
    parsed.hostname.length > 0
  );
}

/**
 * Validates an Eval Artifact URL before it is rendered in `src`, `href` or `poster` attributes.
 *
 * Accepts absolute `http:` / `https:` URLs with a host and same-origin paths starting with a single `/`.
 * Rejects control characters, backslashes, protocol-relative URLs (`//host`), `javascript:` and every
 * other scheme, and HTML/SVG `data:` URIs. Strict base64 media `data:` URIs are accepted only with
 * {@link SafeArtifactUrlOptions.allowDataUri}.
 *
 * @param url - Untrusted URL from an Eval Artifact.
 * @param opts - `data:` URI policy.
 * @returns The trimmed URL when it is safe, or `null` when it must not be rendered.
 * @remarks Isomorphic and synchronous; the same check runs in browsers and on the server.
 * @example
 * ```ts
 * import { safeArtifactUrl } from "@pelen/kit/eval";
 * import type { EvalImageArtifact } from "@pelen/kit/eval";
 *
 * declare const artifact: EvalImageArtifact;
 *
 * const src = safeArtifactUrl(artifact.url, { allowDataUri: true, maxDataUriBytes: 1_000_000 });
 * if (src === null) console.warn("Blocked unsafe artifact URL");
 *
 * safeArtifactUrl("javascript:alert(1)"); // null
 * safeArtifactUrl("https://example.com/frame.png"); // "https://example.com/frame.png"
 * ```
 */
export function safeArtifactUrl(
  url: string,
  opts?: SafeArtifactUrlOptions,
): string | null {
  if (typeof url !== "string" || hasAsciiControlChar(url) || url.includes("\\")) {
    return null;
  }

  const trimmed = url.trim();
  if (trimmed.length === 0) {
    return null;
  }

  if (trimmed.startsWith("/")) {
    if (trimmed.startsWith("//")) {
      return null;
    }
    return trimmed;
  }

  const lower = trimmed.toLowerCase();
  if (lower.startsWith("data:")) {
    if (opts?.allowDataUri !== true) {
      return null;
    }
    const maxBytes = opts.maxDataUriBytes ?? DEFAULT_MAX_DATA_URI_BYTES;
    if (!Number.isFinite(maxBytes) || maxBytes <= 0) {
      return null;
    }
    const match = SAFE_DATA_URI_RE.exec(trimmed);
    const payload = match?.[1];
    if (payload === undefined || !isValidBase64Payload(payload)) {
      return null;
    }
    if (estimateBase64Bytes(payload) > maxBytes) {
      return null;
    }
    return trimmed;
  }

  if (isValidHttpUrl(trimmed)) {
    return trimmed;
  }

  return null;
}

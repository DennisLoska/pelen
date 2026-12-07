export interface SafeMediaUrlOptions {
  allowBlob?: boolean;
  allowDataImage?: boolean;
}

const DATA_RASTER_IMAGE_RE =
  /^data:image\/(?:png|jpeg|webp|gif|avif);base64,[A-Za-z0-9+/]+={0,2}$/i;

const HTTP_SCHEME_RE = /^https?:\/\//i;
const BLOB_NULL_RE = /^blob:null\/[^\s\\]+$/;
const WHITESPACE_RE = /\s/;

function hasAsciiControlChar(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f) {
      return true;
    }
  }
  return false;
}

function parseStrictHttpUrl(candidate: string): URL | null {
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
    parsed.hostname.length === 0
  ) {
    return null;
  }

  return parsed;
}

export function safeMediaUrl(url: string, opts?: SafeMediaUrlOptions): string | null {
  if (typeof url !== "string" || hasAsciiControlChar(url)) {
    return null;
  }

  const trimmed = url.trim();
  if (trimmed.length === 0) {
    return null;
  }

  if (trimmed.startsWith("/")) {
    if (trimmed.startsWith("//") || trimmed.startsWith("/\\")) {
      return null;
    }
    return trimmed;
  }

  const lower = trimmed.toLowerCase();
  if (lower.startsWith("data:")) {
    if (opts?.allowDataImage === true && DATA_RASTER_IMAGE_RE.test(trimmed)) {
      return trimmed;
    }
    return null;
  }

  if (lower.startsWith("blob:")) {
    if ((opts?.allowBlob ?? true) === false) {
      return null;
    }
    if (BLOB_NULL_RE.test(trimmed)) {
      return trimmed;
    }
    const inner = trimmed.slice(5);
    if (WHITESPACE_RE.test(inner) || inner.includes("\\")) {
      return null;
    }
    const parsedInner = parseStrictHttpUrl(inner);
    if (parsedInner !== null && parsedInner.pathname.length > 1) {
      return trimmed;
    }
    return null;
  }

  if (parseStrictHttpUrl(trimmed) !== null) {
    return trimmed;
  }

  return null;
}

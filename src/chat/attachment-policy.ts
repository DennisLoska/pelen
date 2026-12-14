/**
 * Shared Chat Attachment policy constants and validators.
 *
 * Web-standard Core module with zero external, AI, server or Node imports.
 */

/** Frozen allowlist of MIME types accepted for Chat Attachments. */
export const ALLOWED_ATTACHMENT_MIME_TYPES = Object.freeze([
  "image/jpeg",
  "image/png",
  "image/gif",
  "image/webp",
  "audio/mpeg",
  "audio/wav",
  "audio/ogg",
  "audio/webm",
  "video/mp4",
  "video/webm",
] as const);

/** Comma-separated `accept` attribute value matching {@link ALLOWED_ATTACHMENT_MIME_TYPES}. */
export const DEFAULT_ATTACHMENT_ACCEPT = ALLOWED_ATTACHMENT_MIME_TYPES.join(",");

/** Default maximum size in bytes for a single uploaded Chat Attachment (10 MiB). */
export const DEFAULT_MAX_FILE_BYTES = 10_485_760;

/** Default maximum number of Chat Attachments allowed on a single message. */
export const DEFAULT_MAX_ATTACHMENTS_PER_MESSAGE = 4;

/** Default maximum combined attachment size in bytes for a single message (20 MiB). */
export const DEFAULT_MAX_MESSAGE_BYTES = 20_971_520;

/** Default maximum cumulative attachment bytes hydrated across a model turn (32 MiB). */
export const DEFAULT_MAX_HYDRATION_BYTES = 33_554_432;

/** Default maximum number of Chat Attachments hydrated across a model turn. */
export const DEFAULT_MAX_HYDRATION_ATTACHMENTS = 16;

const MANAGED_ATTACHMENT_ID_PATTERN = /^att_[0-9a-f]{32}$/;
const MIME_ESSENCE_PATTERN = /^[a-z0-9][a-z0-9!#$&^_.+-]*\/[a-z0-9][a-z0-9!#$&^_.+-]*$/;
const MIME_TOKEN_CHAR_PATTERN = /^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/;
const ALLOWED_MIME_SET: ReadonlySet<string> = new Set<string>(ALLOWED_ATTACHMENT_MIME_TYPES);
const MAX_FILENAME_UTF8_BYTES = 255;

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

/**
 * Validates optional RFC 9110 media-type parameters (`*( OWS ";" OWS [ parameter ] )`)
 * so conflicting media types (for example `"image/png; text/html"` or `"image/png; a=b, text/html"`)
 * and unclosed quoted values are rejected.
 */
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
    if (rest.charCodeAt(pos) === 0x3b /* ';' */) {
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

    if (rest.charCodeAt(pos) === 0x22 /* '"' */) {
      pos += 1;
      let closed = false;
      while (pos < len) {
        const ch = rest.charCodeAt(pos);
        if (ch === 0x5c /* '\\' */) {
          if (pos + 1 >= len) {
            return false;
          }
          pos += 2;
          continue;
        }
        if (ch === 0x22 /* '"' */) {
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
      if (pos < len && rest.charCodeAt(pos) !== 0x3b /* ';' */) {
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

    if (pos < len && rest.charCodeAt(pos) === 0x3b /* ';' */) {
      pos += 1;
    }
  }

  return true;
}

/**
 * Checks whether an identifier matches the managed Chat Attachment ID grammar (`att_<32 hex chars>`).
 *
 * @param id - Candidate attachment identifier.
 * @returns `true` when `id` matches `/^att_[0-9a-f]{32}$/`.
 */
export function isManagedAttachmentId(id: string): boolean {
  return typeof id === "string" && MANAGED_ATTACHMENT_ID_PATTERN.test(id);
}

/**
 * Extracts the lowercase base MIME type before any `;` parameter list.
 *
 * Rejects empty, malformed or conflicting `Content-Type` values.
 *
 * @param raw - Raw MIME type or `Content-Type` header string.
 * @returns Lowercase `type/subtype`, or `null` when invalid.
 */
export function normalizeAttachmentMimeType(raw: string): string | null {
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

/**
 * Checks whether a MIME type is permitted by the default or supplied allowlist.
 *
 * @param mime - Raw or normalized MIME type string.
 * @param allowlist - Optional replacement allowlist; defaults to {@link ALLOWED_ATTACHMENT_MIME_TYPES}.
 * @returns `true` when `mime` normalizes to a member of the active allowlist.
 */
export function isAllowedAttachmentMimeType(
  mime: string,
  allowlist?: readonly string[],
): boolean {
  const normalized = normalizeAttachmentMimeType(mime);
  if (normalized === null) {
    return false;
  }
  if (allowlist === undefined) {
    return ALLOWED_MIME_SET.has(normalized);
  }
  for (const entry of allowlist) {
    if (normalizeAttachmentMimeType(entry) === normalized) {
      return true;
    }
  }
  return false;
}

/**
 * Validates an uploaded Chat Attachment filename.
 *
 * Rejects empty strings, ASCII control characters (`0x00`–`0x1F` and `0x7F`), path separators
 * (`/` and `\`), `.` and `..`, unpaired UTF-16 surrogates, and names exceeding 255 UTF-8 bytes.
 *
 * @param name - Candidate filename.
 * @returns `true` when the filename satisfies every safety invariant.
 */
export function isValidAttachmentFilename(name: string): boolean {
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

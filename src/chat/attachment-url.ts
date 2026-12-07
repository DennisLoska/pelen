import { safeMediaUrl } from "./media-url.js";

/** Maximum length in characters for non-data attachment URLs. */
export const MAX_ATTACHMENT_URL_LEN = 8_192;

/** Maximum length in characters for raster `data:image/*` attachment URLs. */
export const MAX_ATTACHMENT_DATA_IMAGE_URL_LEN = 524_288;

/**
 * Validates and normalizes a chat attachment URL against `safeMediaUrl` with MIME-gated
 * raster `data:image/*` support and explicit length bounds.
 */
export function safeAttachmentUrl(url: string, mimeType: string): string | null {
  if (typeof url !== "string" || typeof mimeType !== "string") {
    return null;
  }
  if (url.length > MAX_ATTACHMENT_DATA_IMAGE_URL_LEN) {
    return null;
  }
  const safe = safeMediaUrl(url, {
    allowBlob: true,
    allowDataImage: mimeType.trim().toLowerCase().startsWith("image/"),
  });
  if (safe === null) {
    return null;
  }
  const maxLen = safe.toLowerCase().startsWith("data:")
    ? MAX_ATTACHMENT_DATA_IMAGE_URL_LEN
    : MAX_ATTACHMENT_URL_LEN;
  return url.length <= maxLen && safe.length <= maxLen ? safe : null;
}

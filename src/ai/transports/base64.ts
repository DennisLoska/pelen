/**
 * Chunked RFC 4648 base64 encoder for Web-standard AI transports.
 *
 * Zero Node built-ins or Buffer globals; safe for multi-megabyte audio payloads.
 *
 * @module
 */

const BASE64_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
/** Multiple of 3 so every chunk aligns on base64 triplet boundaries. */
const BASE64_CHUNK_BYTES = 24_576;

export function encodeBase64(bytes: Uint8Array): string {
  const length = bytes.byteLength;
  if (length === 0) {
    return "";
  }

  const parts: string[] = [];
  for (let start = 0; start < length; start += BASE64_CHUNK_BYTES) {
    const end = Math.min(start + BASE64_CHUNK_BYTES, length);
    const fullTripletEnd = start + Math.floor((end - start) / 3) * 3;
    let chunk = "";

    for (let index = start; index < fullTripletEnd; index += 3) {
      const b0 = bytes[index]!;
      const b1 = bytes[index + 1]!;
      const b2 = bytes[index + 2]!;
      chunk +=
        BASE64_ALPHABET[b0 >> 2]! +
        BASE64_ALPHABET[((b0 & 0x03) << 4) | (b1 >> 4)]! +
        BASE64_ALPHABET[((b1 & 0x0f) << 2) | (b2 >> 6)]! +
        BASE64_ALPHABET[b2 & 0x3f]!;
    }

    const remaining = end - fullTripletEnd;
    if (remaining === 1) {
      const b0 = bytes[fullTripletEnd]!;
      chunk +=
        BASE64_ALPHABET[b0 >> 2]! +
        BASE64_ALPHABET[(b0 & 0x03) << 4]! +
        "==";
    } else if (remaining === 2) {
      const b0 = bytes[fullTripletEnd]!;
      const b1 = bytes[fullTripletEnd + 1]!;
      chunk +=
        BASE64_ALPHABET[b0 >> 2]! +
        BASE64_ALPHABET[((b0 & 0x03) << 4) | (b1 >> 4)]! +
        BASE64_ALPHABET[(b1 & 0x0f) << 2]! +
        "=";
    }

    parts.push(chunk);
  }

  return parts.join("");
}

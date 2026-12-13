/**
 * Binary container signature inspection and Stored Chat Attachment metadata validation.
 *
 * Web-standard Core module with zero Node built-ins or Node globals.
 */

import {
  isAllowedAttachmentMimeType,
  isManagedAttachmentId,
  isValidAttachmentFilename,
  normalizeAttachmentMimeType,
} from "../attachment-policy.js";
import type { StoredChatAttachment } from "./attachment-store.js";

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a] as const;
const EBML_MAX_SCAN_BYTES = 4096;
const MP4_RECOGNIZED_BRANDS: ReadonlySet<string> = new Set([
  "isom",
  "iso2",
  "iso3",
  "iso4",
  "iso5",
  "iso6",
  "mp41",
  "mp42",
  "avc1",
  "M4V ",
  "qt  ",
  "dash",
  "msdh",
  "msix",
]);

function matchesBytes(bytes: Uint8Array, offset: number, expected: readonly number[]): boolean {
  if (offset < 0 || offset + expected.length > bytes.byteLength) {
    return false;
  }
  for (let index = 0; index < expected.length; index += 1) {
    if (bytes[offset + index] !== expected[index]) {
      return false;
    }
  }
  return true;
}

function matchesAscii(bytes: Uint8Array, offset: number, expected: string): boolean {
  if (offset < 0 || offset + expected.length > bytes.byteLength) {
    return false;
  }
  for (let index = 0; index < expected.length; index += 1) {
    if (bytes[offset + index] !== expected.charCodeAt(index)) {
      return false;
    }
  }
  return true;
}

function readAscii(bytes: Uint8Array, offset: number, length: number): string {
  let out = "";
  for (let index = 0; index < length; index += 1) {
    out += String.fromCharCode(bytes[offset + index]!);
  }
  return out;
}

function readU32BE(bytes: Uint8Array, offset: number): number {
  return (
    ((bytes[offset]! << 24) |
      (bytes[offset + 1]! << 16) |
      (bytes[offset + 2]! << 8) |
      bytes[offset + 3]!) >>>
    0
  );
}

function readU32LE(bytes: Uint8Array, offset: number): number {
  return (
    (bytes[offset]! |
      (bytes[offset + 1]! << 8) |
      (bytes[offset + 2]! << 16) |
      (bytes[offset + 3]! << 24)) >>>
    0
  );
}

function validatePng(bytes: Uint8Array): boolean {
  if (bytes.byteLength < 33) {
    return false;
  }
  if (!matchesBytes(bytes, 0, PNG_SIGNATURE)) {
    return false;
  }
  return readU32BE(bytes, 8) === 13 && matchesAscii(bytes, 12, "IHDR");
}

function validateJpeg(bytes: Uint8Array): boolean {
  if (bytes.byteLength < 4) {
    return false;
  }
  if (bytes[0] !== 0xff || bytes[1] !== 0xd8 || bytes[2] !== 0xff) {
    return false;
  }
  const marker = bytes[3]!;
  return marker !== 0x00 && marker !== 0xff;
}

function validateGif(bytes: Uint8Array): boolean {
  return matchesAscii(bytes, 0, "GIF87a") || matchesAscii(bytes, 0, "GIF89a");
}

function validateWebp(bytes: Uint8Array): boolean {
  if (bytes.byteLength < 20) {
    return false;
  }
  if (!matchesAscii(bytes, 0, "RIFF") || !matchesAscii(bytes, 8, "WEBP")) {
    return false;
  }
  const riffSize = readU32LE(bytes, 4);
  if (riffSize < 12) {
    return false;
  }
  return (
    matchesAscii(bytes, 12, "VP8 ") ||
    matchesAscii(bytes, 12, "VP8L") ||
    matchesAscii(bytes, 12, "VP8X")
  );
}

function validateWav(bytes: Uint8Array): boolean {
  if (bytes.byteLength < 20) {
    return false;
  }
  if (!matchesAscii(bytes, 0, "RIFF") || !matchesAscii(bytes, 8, "WAVE")) {
    return false;
  }
  const riffSize = readU32LE(bytes, 4);
  if (riffSize < 12) {
    return false;
  }
  for (let index = 12; index < 16; index += 1) {
    const ch = bytes[index]!;
    if (ch < 0x20 || ch > 0x7e) {
      return false;
    }
  }
  const chunkSize = readU32LE(bytes, 16);
  return chunkSize <= bytes.byteLength - 20;
}

function isValidMpegFrameHeader(bytes: Uint8Array, offset: number): boolean {
  if (offset + 4 > bytes.byteLength) {
    return false;
  }
  const b0 = bytes[offset]!;
  const b1 = bytes[offset + 1]!;
  const b2 = bytes[offset + 2]!;
  if (b0 !== 0xff || (b1 & 0xe0) !== 0xe0) {
    return false;
  }
  const version = (b1 >> 3) & 0x03;
  const layer = (b1 >> 1) & 0x03;
  const bitrateIndex = (b2 >> 4) & 0x0f;
  const sampleRateIndex = (b2 >> 2) & 0x03;
  return version !== 1 && layer !== 0 && bitrateIndex !== 0 && bitrateIndex !== 15 && sampleRateIndex !== 3;
}

function validateMp3(bytes: Uint8Array): boolean {
  if (bytes.byteLength < 4) {
    return false;
  }
  let offset = 0;
  if (matchesAscii(bytes, 0, "ID3")) {
    if (bytes.byteLength < 14) {
      return false;
    }
    const majorVersion = bytes[3]!;
    const revision = bytes[4]!;
    const flags = bytes[5]!;
    if (majorVersion < 2 || majorVersion > 4 || revision === 0xff) {
      return false;
    }
    const disallowedFlagMask = majorVersion === 2 ? 0x3f : majorVersion === 3 ? 0x1f : 0x0f;
    if ((flags & disallowedFlagMask) !== 0) {
      return false;
    }
    const s0 = bytes[6]!;
    const s1 = bytes[7]!;
    const s2 = bytes[8]!;
    const s3 = bytes[9]!;
    if ((s0 | s1 | s2 | s3) >= 0x80) {
      return false;
    }
    const tagSize = (s0 << 21) | (s1 << 14) | (s2 << 7) | s3;
    const footerSize = majorVersion === 4 && (flags & 0x10) !== 0 ? 10 : 0;
    offset = 10 + tagSize + footerSize;
    if (offset + 4 > bytes.byteLength) {
      return false;
    }
  }
  return isValidMpegFrameHeader(bytes, offset);
}

function validateOgg(bytes: Uint8Array): boolean {
  if (bytes.byteLength < 28 || !matchesAscii(bytes, 0, "OggS")) {
    return false;
  }
  if (bytes[4] !== 0x00 || (bytes[5]! & 0xf8) !== 0) {
    return false;
  }
  const segmentCount = bytes[26]!;
  if (segmentCount === 0 || 27 + segmentCount > bytes.byteLength) {
    return false;
  }

  let totalBodyBytes = 0;
  let firstPacketBytes = 0;
  let firstPacketDone = false;
  for (let index = 0; index < segmentCount; index += 1) {
    const lacing = bytes[27 + index]!;
    totalBodyBytes += lacing;
    if (!firstPacketDone) {
      firstPacketBytes += lacing;
      if (lacing < 255) {
        firstPacketDone = true;
      }
    }
  }

  const packetOffset = 27 + segmentCount;
  if (packetOffset + totalBodyBytes > bytes.byteLength) {
    return false;
  }

  return (
    (firstPacketBytes >= 8 && matchesAscii(bytes, packetOffset, "OpusHead")) ||
    (firstPacketBytes >= 7 &&
      bytes[packetOffset] === 0x01 &&
      matchesAscii(bytes, packetOffset + 1, "vorbis")) ||
    (firstPacketBytes >= 5 &&
      bytes[packetOffset] === 0x7f &&
      matchesAscii(bytes, packetOffset + 1, "FLAC")) ||
    (firstPacketBytes >= 8 && matchesAscii(bytes, packetOffset, "Speex   "))
  );
}

interface EbmlVint {
  readonly value: number;
  readonly raw: number;
  readonly width: number;
  readonly isUnknown: boolean;
}

function readEbmlVint(bytes: Uint8Array, offset: number, maxWidth: number, end: number): EbmlVint | null {
  if (offset >= end) {
    return null;
  }
  const first = bytes[offset]!;
  if (first === 0) {
    return null;
  }
  let mask = 0x80;
  let width = 1;
  while ((first & mask) === 0 && width <= maxWidth) {
    mask >>= 1;
    width += 1;
  }
  if (width > maxWidth || offset + width > end) {
    return null;
  }

  const firstData = first & (mask - 1);
  let value = firstData;
  let raw = first;
  let allOnes = firstData === mask - 1;
  for (let index = 1; index < width; index += 1) {
    const next = bytes[offset + index]!;
    value = value * 256 + next;
    raw = raw * 256 + next;
    if (next !== 0xff) {
      allOnes = false;
    }
  }
  if (!Number.isSafeInteger(value)) {
    return null;
  }
  return { value, raw, width, isUnknown: allOnes };
}

function validateWebm(bytes: Uint8Array): boolean {
  if (bytes.byteLength < 6) {
    return false;
  }
  if (bytes[0] !== 0x1a || bytes[1] !== 0x45 || bytes[2] !== 0xdf || bytes[3] !== 0xa3) {
    return false;
  }
  const scanLimit = Math.min(bytes.byteLength, EBML_MAX_SCAN_BYTES);
  const headerSizeVint = readEbmlVint(bytes, 4, 8, scanLimit);
  if (headerSizeVint === null || headerSizeVint.isUnknown) {
    return false;
  }
  const headerStart = 4 + headerSizeVint.width;
  const headerEnd = headerStart + headerSizeVint.value;
  if (headerEnd > scanLimit) {
    return false;
  }

  let pos = headerStart;
  while (pos < headerEnd) {
    const idVint = readEbmlVint(bytes, pos, 4, headerEnd);
    if (idVint === null) {
      return false;
    }
    pos += idVint.width;

    const sizeVint = readEbmlVint(bytes, pos, 8, headerEnd);
    if (sizeVint === null || sizeVint.isUnknown) {
      return false;
    }
    pos += sizeVint.width;

    const nextPos = pos + sizeVint.value;
    if (nextPos > headerEnd) {
      return false;
    }

    if (idVint.raw === 0x4282) {
      let trimmedEnd = nextPos;
      while (trimmedEnd > pos && bytes[trimmedEnd - 1] === 0x00) {
        trimmedEnd -= 1;
      }
      return trimmedEnd - pos === 4 && matchesAscii(bytes, pos, "webm");
    }

    pos = nextPos;
  }

  return false;
}

function validateMp4(bytes: Uint8Array): boolean {
  if (bytes.byteLength < 16 || !matchesAscii(bytes, 4, "ftyp")) {
    return false;
  }

  let boxSize = readU32BE(bytes, 0);
  let majorOffset = 8;
  let compatOffset = 16;

  if (boxSize === 1) {
    if (bytes.byteLength < 24) {
      return false;
    }
    const high = readU32BE(bytes, 8);
    const low = readU32BE(bytes, 12);
    const extendedSize = high * 0x1_0000_0000 + low;
    if (!Number.isSafeInteger(extendedSize) || extendedSize < 24) {
      return false;
    }
    boxSize = extendedSize;
    majorOffset = 16;
    compatOffset = 24;
  } else if (boxSize < 16) {
    return false;
  }

  if (boxSize > bytes.byteLength || (boxSize - compatOffset) % 4 !== 0) {
    return false;
  }

  const majorBrand = readAscii(bytes, majorOffset, 4);
  if (MP4_RECOGNIZED_BRANDS.has(majorBrand)) {
    return true;
  }

  for (let pos = compatOffset; pos + 4 <= boxSize; pos += 4) {
    if (MP4_RECOGNIZED_BRANDS.has(readAscii(bytes, pos, 4))) {
      return true;
    }
  }

  return false;
}

/**
 * Inspects binary container magic bytes and header structure against the declared MIME type.
 *
 * @param mimeType - Declared Chat Attachment MIME type.
 * @param bytes - Raw uploaded bytes to verify.
 * @returns `true` when `bytes` contain a valid signature for `mimeType`.
 */
export function validateAttachmentSignature(mimeType: string, bytes: Uint8Array): boolean {
  if (!(bytes instanceof Uint8Array) || bytes.byteLength === 0) {
    return false;
  }
  const normalized = normalizeAttachmentMimeType(mimeType);
  if (normalized === null) {
    return false;
  }

  switch (normalized) {
    case "image/png":
      return validatePng(bytes);
    case "image/jpeg":
      return validateJpeg(bytes);
    case "image/gif":
      return validateGif(bytes);
    case "image/webp":
      return validateWebp(bytes);
    case "audio/wav":
      return validateWav(bytes);
    case "audio/mpeg":
      return validateMp3(bytes);
    case "audio/ogg":
      return validateOgg(bytes);
    case "audio/webm":
    case "video/webm":
      return validateWebm(bytes);
    case "video/mp4":
      return validateMp4(bytes);
    default:
      return false;
  }
}

/**
 * Runtime type guard validating a deserialized {@link StoredChatAttachment} record.
 *
 * @param meta - Candidate metadata object.
 * @param expectedId - Optional managed ID that `meta.id` must match exactly.
 * @returns `true` when `meta` satisfies every {@link StoredChatAttachment} invariant.
 */
export function validateStoredAttachmentMetadata(
  meta: unknown,
  expectedId?: string,
): meta is StoredChatAttachment {
  if (meta === null || typeof meta !== "object" || Array.isArray(meta)) {
    return false;
  }
  const candidate = meta as Record<string, unknown>;
  const { id, name, mimeType, size, createdAt } = candidate;

  if (typeof id !== "string" || !isManagedAttachmentId(id)) {
    return false;
  }
  if (expectedId !== undefined && id !== expectedId) {
    return false;
  }
  if (typeof name !== "string" || !isValidAttachmentFilename(name)) {
    return false;
  }
  if (
    typeof mimeType !== "string" ||
    normalizeAttachmentMimeType(mimeType) !== mimeType ||
    !isAllowedAttachmentMimeType(mimeType)
  ) {
    return false;
  }
  if (typeof size !== "number" || !Number.isSafeInteger(size) || size < 0) {
    return false;
  }
  if (typeof createdAt !== "number" || !Number.isFinite(createdAt) || createdAt < 0) {
    return false;
  }

  return true;
}

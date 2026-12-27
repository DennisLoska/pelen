/**
 * Shared speech-to-text transcription MIME allowlist, size limits, and metadata validators.
 *
 * Web-standard Core module with zero external, AI, server, or Node imports.
 *
 * @module
 */

import { isValidAttachmentFilename, normalizeAttachmentMimeType } from "./attachment-policy.js";

/** Frozen allowlist of canonical audio MIME types accepted for speech-to-text transcription. */
export const ALLOWED_TRANSCRIPTION_MIME_TYPES = Object.freeze([
  "audio/webm",
  "audio/ogg",
  "audio/wav",
  "audio/mpeg",
  "audio/mp4",
  "audio/flac",
  "audio/aac",
] as const);

/** Default maximum audio payload size in bytes accepted for transcription (10 MiB). */
export const DEFAULT_MAX_TRANSCRIBE_BYTES = 10_485_760;

/** Maximum character length of a transcription language hint (BCP-47 / ISO-639-1). */
export const MAX_TRANSCRIPTION_LANGUAGE_CHARS = 35;

/** Maximum character length of a transcription vocabulary or style prompt. */
export const MAX_TRANSCRIPTION_PROMPT_CHARS = 2_000;

/** Common non-canonical audio MIME aliases mapped onto {@link ALLOWED_TRANSCRIPTION_MIME_TYPES}. */
const TRANSCRIPTION_MIME_ALIASES: Readonly<Record<string, string>> = {
  "audio/x-wav": "audio/wav",
  "audio/wave": "audio/wav",
  "audio/mp3": "audio/mpeg",
  "audio/m4a": "audio/mp4",
  "audio/x-m4a": "audio/mp4",
  "audio/x-flac": "audio/flac",
};

const MIME_TO_EXTENSION: Readonly<Record<string, string>> = {
  "audio/webm": "webm",
  "audio/ogg": "ogg",
  "audio/wav": "wav",
  "audio/mpeg": "mp3",
  "audio/mp4": "m4a",
  "audio/flac": "flac",
  "audio/aac": "aac",
};

const ALLOWED_SET: ReadonlySet<string> = new Set<string>(ALLOWED_TRANSCRIPTION_MIME_TYPES);
const LANGUAGE_RE = /^[A-Za-z]{2,3}(?:[-_][A-Za-z0-9]{2,8})*$/;

/**
 * Extracts and canonicalizes the base audio MIME type before any `;` parameter list.
 *
 * Maps common audio aliases (such as `audio/x-wav` to `audio/wav`, `audio/mp3` to `audio/mpeg`,
 * and `audio/m4a` to `audio/mp4`) and rejects malformed or conflicting `Content-Type` values.
 *
 * @param raw - Raw MIME type or `Content-Type` header string.
 * @returns Lowercase canonical `type/subtype`, or `null` when invalid.
 * @internal
 */
export function normalizeTranscriptionMimeType(raw: string): string | null {
  const normalized = normalizeAttachmentMimeType(raw);
  if (normalized === null) {
    return null;
  }
  return TRANSCRIPTION_MIME_ALIASES[normalized] ?? normalized;
}

/**
 * Checks whether a MIME type is accepted for speech-to-text transcription.
 *
 * @param mime - Raw or normalized MIME type string.
 * @param allowlist - Optional replacement allowlist; defaults to {@link ALLOWED_TRANSCRIPTION_MIME_TYPES}.
 * @returns `true` when `mime` normalizes to a permitted transcription MIME type.
 * @internal
 */
export function isAllowedTranscriptionMimeType(
  mime: string,
  allowlist?: readonly string[],
): boolean {
  const canonical = normalizeTranscriptionMimeType(mime);
  if (canonical === null) {
    return false;
  }
  if (allowlist === undefined) {
    return ALLOWED_SET.has(canonical);
  }
  for (const entry of allowlist) {
    if (normalizeTranscriptionMimeType(entry) === canonical) {
      return true;
    }
  }
  return false;
}

/**
 * Expands an audio MIME allowlist with `multipart/form-data` and recognized aliases for HTTP
 * Content-Type gate checks.
 *
 * @param allowlist - Optional replacement audio MIME allowlist.
 * @returns Deduplicated lowercase media types accepted on `POST /chat/transcribe`.
 * @internal
 */
export function acceptedTranscribeContentTypes(
  allowlist?: readonly string[],
): readonly string[] {
  const accepted = new Set<string>(["multipart/form-data"]);
  const canonicalAllowed = new Set<string>();
  const source = allowlist ?? ALLOWED_TRANSCRIPTION_MIME_TYPES;
  for (const entry of source) {
    const canonical = normalizeTranscriptionMimeType(entry);
    if (canonical !== null) {
      canonicalAllowed.add(canonical);
      accepted.add(canonical);
    }
  }
  for (const [alias, canonical] of Object.entries(TRANSCRIPTION_MIME_ALIASES)) {
    if (canonicalAllowed.has(canonical)) {
      accepted.add(alias);
    }
  }
  return Object.freeze([...accepted]);
}

/**
 * Checks whether a language hint is a well-formed BCP-47 or ISO-639-1 tag.
 *
 * @param value - Candidate language tag.
 * @returns `true` when `value` is valid.
 * @internal
 */
export function isValidTranscriptionLanguage(value: string): boolean {
  return (
    typeof value === "string" &&
    value.length > 0 &&
    value.length <= MAX_TRANSCRIPTION_LANGUAGE_CHARS &&
    LANGUAGE_RE.test(value)
  );
}

/**
 * Derives a safe audio filename from an optional candidate or canonical MIME type.
 *
 * @param candidate - Optional caller-provided filename.
 * @param mimeType - Canonical audio MIME type.
 * @returns A validated filename suitable for multipart uploads.
 * @internal
 */
export function resolveTranscriptionFilename(
  candidate: string | undefined,
  mimeType: string,
): string {
  if (candidate !== undefined && isValidAttachmentFilename(candidate)) {
    return candidate;
  }
  return `audio.${MIME_TO_EXTENSION[mimeType] ?? "bin"}`;
}

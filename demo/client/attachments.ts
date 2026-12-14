const SUPPORTED_AUDIO_EXTENSIONS = new Map<string, string>([
  ["audio/webm", "webm"],
  ["audio/ogg", "ogg"],
  ["audio/wav", "wav"],
  ["audio/mpeg", "mp3"],
]);

/**
 * Converts a recorded voice `Blob` into a `File` for managed chat uploads.
 *
 * Normalizes MIME parameters (for example `"audio/webm;codecs=opus"` -> `"audio/webm"`) for
 * supported audio formats and derives a matching filename extension. Unsupported MIME strings
 * are preserved on the returned `File` so the managed upload controller surfaces client
 * validation errors cleanly.
 */
export function voiceAttachmentFile(blob: Blob, now: number = Date.now()): File {
  const rawType = blob.type.trim();
  if (rawType.length === 0) {
    return new File([blob], `voice-note-${now}.webm`, { type: "audio/webm" });
  }

  const semi = rawType.indexOf(";");
  const baseType = (semi === -1 ? rawType : rawType.slice(0, semi)).trim().toLowerCase();
  const ext = SUPPORTED_AUDIO_EXTENSIONS.get(baseType);
  if (ext !== undefined) {
    return new File([blob], `voice-note-${now}.${ext}`, { type: baseType });
  }

  const fallbackExt = baseType === "audio/mp4" ? "m4a" : "audio";
  return new File([blob], `voice-note-${now}.${fallbackExt}`, { type: rawType });
}

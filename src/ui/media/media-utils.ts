/** Formats seconds as `m:ss` (clamping invalid/negative values to `0:00`). */
export function formatMediaTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) {
    return "0:00";
  }
  const total = Math.floor(seconds);
  const mins = Math.floor(total / 60);
  const secs = total % 60;
  return `${mins}:${String(secs).padStart(2, "0")}`;
}

/** Builds a normalized deterministic peak array of length `barCount` in `[0.18, 1]`. */
export function buildWaveformPeaks(
  seed: string,
  peaks?: readonly number[],
  barCount = 32,
): number[] {
  if (peaks && peaks.length > 0) {
    return Array.from({ length: barCount }, (_, i) => {
      const idx = Math.min(
        peaks.length - 1,
        Math.floor((i / barCount) * peaks.length),
      );
      const raw = peaks[idx] ?? 0.35;
      if (!Number.isFinite(raw)) {
        return 0.35;
      }
      return Math.min(1, Math.max(0.18, raw));
    });
  }

  let hash = 2166136261;
  for (let i = 0; i < seed.length; i += 1) {
    hash ^= seed.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }

  const out: number[] = [];
  for (let i = 0; i < barCount; i += 1) {
    hash ^= (i + 1) * 0x9e3779b1;
    hash = Math.imul(hash, 16777619);
    const unit = ((hash >>> 0) % 1000) / 1000;
    const envelope = 0.55 + 0.45 * Math.sin(((i + 0.5) / barCount) * Math.PI);
    out.push(Number(Math.min(1, Math.max(0.18, (0.25 + unit * 0.75) * envelope)).toFixed(3)));
  }
  return out;
}

/** Builds deterministic per-bar animation timing in milliseconds for playing audio waveforms. */
export function waveformBarMotion(index: number): { durationMs: number; delayMs: number } {
  const durationMs = 620 + ((index * 137) % 360);
  const delayMs = -((index * 93) % 680);
  return { durationMs, delayMs };
}

/** Normalizes array or record metadata into display pill strings. */
export function normalizeMetaPills(
  meta?: readonly string[] | Readonly<Record<string, string | number>>,
): string[] {
  if (!meta) {
    return [];
  }
  if (Array.isArray(meta)) {
    return meta.filter((item): item is string => typeof item === "string" && item.length > 0);
  }
  return Object.entries(meta).map(([key, value]) => `${key}: ${value}`);
}

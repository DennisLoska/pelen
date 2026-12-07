const KIB = 1024;
const MIB = KIB * 1024;
const GIB = MIB * 1024;
const TIB = GIB * 1024;

function safeNonNegative(value: number): number {
  return Number.isFinite(value) && value > 0 ? value : 0;
}

/** Formats a byte count in gibibytes (for example `"4.5 GiB"`). */
export function formatGib(bytes: number, decimals = 1): string {
  const safe = safeNonNegative(bytes);
  return `${(safe / GIB).toFixed(decimals)} GiB`;
}

/** Formats a byte throughput rate using binary scaling (`B/s`, `KB/s`, `MB/s`, `GB/s`, `TB/s`). */
export function formatBytesPerSec(bytesPerSec: number, decimals = 1): string {
  const safe = safeNonNegative(bytesPerSec);
  if (safe < KIB) {
    return `${Math.round(safe)} B/s`;
  }
  if (safe < MIB) {
    return `${(safe / KIB).toFixed(decimals)} KB/s`;
  }
  if (safe < GIB) {
    return `${(safe / MIB).toFixed(decimals)} MB/s`;
  }
  if (safe < TIB) {
    return `${(safe / GIB).toFixed(decimals)} GB/s`;
  }
  return `${(safe / TIB).toFixed(decimals)} TB/s`;
}

/** Formats a percentage clamped to `[0, 100]` (for example `"42.0%"`). */
export function formatPercent(value: number, decimals = 1): string {
  const safe = Number.isFinite(value) ? Math.min(100, Math.max(0, value)) : 0;
  return `${safe.toFixed(decimals)}%`;
}

/** Formats a Celsius temperature (for example `"68°C"`). */
export function formatTempC(tempC: number, decimals = 0): string {
  const safe = Number.isFinite(tempC) ? tempC : 0;
  return `${safe.toFixed(decimals)}°C`;
}

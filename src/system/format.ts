const KIB = 1024;
const MIB = KIB * 1024;
const GIB = MIB * 1024;
const TIB = GIB * 1024;

function safeNonNegative(value: number): number {
  return Number.isFinite(value) && value > 0 ? value : 0;
}

/**
 * Formats a byte count in gibibytes (for example `"4.5 GiB"`).
 *
 * @param bytes - Byte count; negative, `NaN` and infinite values format as `0`.
 * @param decimals - Digits after the decimal point.
 * @returns The value divided by 2^30 with a ` GiB` suffix.
 * @remarks Isomorphic and pure.
 * @example
 * ```ts
 * import { formatGib } from "@pelen/kit/system";
 * import type { SystemSnapshot } from "@pelen/kit/system";
 *
 * declare const snapshot: SystemSnapshot;
 *
 * const label = `${formatGib(snapshot.memory.usedBytes)} / ${formatGib(snapshot.memory.totalBytes, 0)}`;
 * formatGib(4.5 * 1024 ** 3); // "4.5 GiB"
 * ```
 */
export function formatGib(bytes: number, decimals = 1): string {
  const safe = safeNonNegative(bytes);
  return `${(safe / GIB).toFixed(decimals)} GiB`;
}

/**
 * Formats a byte throughput rate using binary scaling (`B/s`, `KB/s`, `MB/s`, `GB/s`, `TB/s`).
 *
 * @param bytesPerSec - Rate in bytes per second; negative, `NaN` and infinite values format as `0 B/s`.
 * @param decimals - Digits after the decimal point for scaled units; plain `B/s` values are rounded to integers.
 * @returns The rate scaled by powers of 1024 with its unit suffix.
 * @remarks Isomorphic and pure.
 * @example
 * ```ts
 * import { formatBytesPerSec } from "@pelen/kit/system";
 * import type { DiskTelemetry } from "@pelen/kit/system";
 *
 * declare const disk: DiskTelemetry;
 *
 * const read = formatBytesPerSec(disk.readBytesPerSec ?? 0);
 * formatBytesPerSec(1_572_864); // "1.5 MB/s"
 * formatBytesPerSec(512); // "512 B/s"
 * ```
 */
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

/**
 * Formats a percentage clamped to `[0, 100]` (for example `"42.0%"`).
 *
 * @param value - Percentage; values outside `[0, 100]` are clamped and non-finite values format as `0`.
 * @param decimals - Digits after the decimal point.
 * @returns The clamped value with a `%` suffix.
 * @remarks Isomorphic and pure.
 * @example
 * ```ts
 * import { formatPercent } from "@pelen/kit/system";
 * import type { SystemSnapshot } from "@pelen/kit/system";
 *
 * declare const snapshot: SystemSnapshot;
 *
 * const cpu = formatPercent(snapshot.cpu.usagePercent); // e.g. "42.0%"
 * formatPercent(120, 0); // "100%"
 * ```
 */
export function formatPercent(value: number, decimals = 1): string {
  const safe = Number.isFinite(value) ? Math.min(100, Math.max(0, value)) : 0;
  return `${safe.toFixed(decimals)}%`;
}

/**
 * Formats a Celsius temperature (for example `"68°C"`).
 *
 * @param tempC - Temperature in Celsius; non-finite values format as `0`.
 * @param decimals - Digits after the decimal point.
 * @returns The temperature with a `°C` suffix.
 * @remarks Isomorphic and pure.
 * @example
 * ```ts
 * import { formatTempC } from "@pelen/kit/system";
 * import type { SystemSnapshot } from "@pelen/kit/system";
 *
 * declare const snapshot: SystemSnapshot;
 *
 * const temp = snapshot.cpu.temperatureC !== undefined ? formatTempC(snapshot.cpu.temperatureC) : "n/a";
 * formatTempC(67.6); // "68°C"
 * formatTempC(67.6, 1); // "67.6°C"
 * ```
 */
export function formatTempC(tempC: number, decimals = 0): string {
  const safe = Number.isFinite(tempC) ? tempC : 0;
  return `${safe.toFixed(decimals)}°C`;
}

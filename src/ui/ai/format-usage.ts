const PLACEHOLDER = "\u2014";

function formatUsdAmount(amount: number, decimals: number, locale?: string): string {
  if (!locale) {
    return `$${amount.toFixed(decimals)}`;
  }
  try {
    return new Intl.NumberFormat(locale, {
      style: "currency",
      currency: "USD",
      currencyDisplay: "narrowSymbol",
      minimumFractionDigits: decimals,
      maximumFractionDigits: decimals,
    }).format(amount);
  } catch {
    return `$${amount.toFixed(decimals)}`;
  }
}

function formatGroupedInteger(value: number, locale?: string): string {
  if (!locale) {
    return value.toLocaleString("en-US");
  }
  try {
    return new Intl.NumberFormat(locale).format(value);
  } catch {
    return value.toLocaleString("en-US");
  }
}

function formatCompactUnit(
  value: number,
  divisor: number,
  suffix: string,
  locale?: string,
): string {
  const scaled = value / divisor;
  if (!locale) {
    return `${scaled.toFixed(1).replace(/\.0$/, "")}${suffix}`;
  }
  try {
    const rounded = Math.round(scaled * 10) / 10;
    const formatted = new Intl.NumberFormat(locale, {
      minimumFractionDigits: 0,
      maximumFractionDigits: 1,
    }).format(rounded);
    return `${formatted}${suffix}`;
  } catch {
    return `${scaled.toFixed(1).replace(/\.0$/, "")}${suffix}`;
  }
}

/**
 * Formats an estimated US dollar cost with adaptive decimal precision.
 *
 * Returns `"-"` placeholder (`\u2014`) for `undefined`, non-finite numbers and unsigned negative values. Exact zero
 * (`0` or `-0`) always renders without a sign (`"$0.00"` in English). Nonzero values below `$0.0001` render
 * with `<`, values below `$0.01` use four decimals, values below `$1` use three decimals
 * and values at or above `$1` use two decimals.
 *
 * @param value - Cost in US dollars, or `undefined` when unavailable.
 * @param options - Formatting options; pass `{ signed: true }` to prefix nonzero deltas with `+` or `-`, and `{ locale }` for locale-aware currency formatting.
 * @returns The formatted USD string, or the placeholder when `value` is not usable.
 * @example
 * ```ts
 * import { formatCostUsd } from "@pelen/kit/ui";
 *
 * formatCostUsd(0.0042); // "$0.0042"
 * formatCostUsd(0.125, { signed: true }); // "+$0.125"
 * formatCostUsd(12.48, { locale: "de" }); // "12,48 $"
 * ```
 */
export function formatCostUsd(
  value: number | undefined,
  options?: { signed?: boolean; locale?: string },
): string {
  if (value === undefined || !Number.isFinite(value)) {
    return PLACEHOLDER;
  }
  const signed = options?.signed === true;
  const locale = options?.locale;
  if (value < 0 && !signed) {
    return PLACEHOLDER;
  }
  if (value === 0) {
    return formatUsdAmount(0, 2, locale);
  }
  const abs = Math.abs(value);
  const sign = signed ? (value < 0 ? "-" : "+") : "";
  if (abs < 0.0001) {
    return `${sign}<${formatUsdAmount(0.0001, 4, locale)}`;
  }
  if (abs < 0.01) {
    return `${sign}${formatUsdAmount(abs, 4, locale)}`;
  }
  if (abs < 1) {
    return `${sign}${formatUsdAmount(abs, 3, locale)}`;
  }
  return `${sign}${formatUsdAmount(abs, 2, locale)}`;
}

/**
 * Formats a non-negative token count in compact (`k`, `M`, `B`) or grouped integer form.
 *
 * Returns the placeholder (`\u2014`) for `undefined`, non-finite numbers and negative counts.
 *
 * @param value - Token count, or `undefined` when unavailable.
 * @param options - Formatting options; defaults to `{ compact: true }`. Pass `{ compact: false }` for grouped integers and `{ locale }` for locale-aware number separators.
 * @returns The formatted token count, or the placeholder when `value` is not usable.
 * @example
 * ```ts
 * import { formatTokenCount } from "@pelen/kit/ui";
 *
 * formatTokenCount(2_400); // "2.4k"
 * formatTokenCount(1_234_567, { compact: false, locale: "de" }); // "1.234.567"
 * ```
 */
export function formatTokenCount(
  value: number | undefined,
  options?: { compact?: boolean; locale?: string },
): string {
  if (value === undefined || !Number.isFinite(value) || value < 0) {
    return PLACEHOLDER;
  }
  const rounded = Math.round(value) || 0;
  const locale = options?.locale;
  if (options?.compact === false) {
    return formatGroupedInteger(rounded, locale);
  }
  if (rounded >= 1_000_000_000) {
    return formatCompactUnit(rounded, 1_000_000_000, "B", locale);
  }
  if (rounded >= 1_000_000) {
    if (rounded >= 999_950_000) {
      return formatCompactUnit(rounded, 1_000_000_000, "B", locale);
    }
    return formatCompactUnit(rounded, 1_000_000, "M", locale);
  }
  if (rounded >= 1_000) {
    if (rounded >= 999_950) {
      return formatCompactUnit(rounded, 1_000_000, "M", locale);
    }
    return formatCompactUnit(rounded, 1_000, "k", locale);
  }
  return String(rounded);
}

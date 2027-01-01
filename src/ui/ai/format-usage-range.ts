import type { PelenUiUsageMessages } from "../i18n/index.js";
import type { UsageCostRange } from "./create-usage-cost.js";
import { formatCooldownTime } from "./format-time.js";

/** Time ranges in display order. */
export const USAGE_RANGES: readonly UsageCostRange[] = ["24h", "7d", "30d", "all"];

/** Localized name of a time range. */
export function rangeLabel(range: UsageCostRange, messages: PelenUiUsageMessages): string {
  return {
    "24h": messages.range24h,
    "7d": messages.range7d,
    "30d": messages.range30d,
    all: messages.rangeAll,
  }[range];
}

/** Hours and minutes of a snapshot time, or a placeholder when the time is not valid. */
export function formatUpdatedTime(epochMs: number, locale?: string): string {
  const date = new Date(epochMs);
  return Number.isNaN(date.getTime()) ? "\u2014" : formatCooldownTime(date.toISOString(), locale);
}

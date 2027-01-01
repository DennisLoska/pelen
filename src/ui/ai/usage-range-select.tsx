import { createMemo, type JSX } from "solid-js";
import { cn } from "../cn.js";
import { usePelenUi } from "../i18n/index.js";
import { Select } from "../primitives/select.js";
import type { UsageCostRange } from "./create-usage-cost.js";
import { formatUpdatedTime, rangeLabel, USAGE_RANGES } from "./format-usage-range.js";
import { useBlockUsage, type UsageBlockProps } from "./usage-block.js";

/** Props for {@link UsageRangeSelect}. */
export type UsageRangeSelectProps = UsageBlockProps;

/**
 * Chooses the time range of the usage: 24 hours, 7 days, 30 days or everything.
 *
 * @remarks Every block with the same `usage` follows the choice. Screen readers hear when the new data has arrived.
 * @example
 * ```tsx
 * import { UsageRangeSelect, UsageSummary, createUsageCost } from "@pelen/kit/ui";
 *
 * export function Usage() {
 *   const usage = createUsageCost({ initialRange: "24h" });
 *   return (
 *     <>
 *       <UsageRangeSelect usage={usage} />
 *       <UsageSummary usage={usage} />
 *     </>
 *   );
 * }
 * ```
 */
export function UsageRangeSelect(props: UsageRangeSelectProps): JSX.Element {
  const ui = usePelenUi();
  const t = () => ui.messages().usage;
  const usage = useBlockUsage(props);
  const status = createMemo((): string => {
    const range = rangeLabel(usage.range(), t());
    if (usage.loading()) return t().statusLoading(range);
    if (usage.refreshing()) return t().statusRefreshing(range);
    const error = usage.error();
    if (error) return t().statusError(error.message);
    const snapshot = usage.snapshot();
    return snapshot
      ? t().statusShowing(range, formatUpdatedTime(snapshot.generatedAt, ui.formatLocale()))
      : t().statusReady(range);
  });
  return (
    <div class={cn("w-44", props.class)}>
      <span role="status" class="sr-only">{status()}</span>
      <Select
        ariaLabel={t().timeRangeLabel}
        options={USAGE_RANGES.map((range) => ({ value: range, label: rangeLabel(range, t()) }))}
        value={usage.range()}
        onChange={(range) => usage.setRange(range as UsageCostRange)}
      />
    </div>
  );
}

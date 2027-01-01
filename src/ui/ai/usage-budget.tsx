import { createMemo, For, Show, type JSX } from "solid-js";
import type { UsageSnapshotCap } from "../../chat/index.js";
import { usePelenUi } from "../i18n/index.js";
import { Badge } from "../primitives/badge.js";
import { ProgressBar, type ProgressTone } from "../primitives/progress-bar.js";
import { BlockCaption } from "./capability-block.js";
import { formatCostUsd } from "./format-usage.js";
import { UsageBlock, useBlockUsage, type UsageBlockProps } from "./usage-block.js";

/** Props for {@link UsageBudget}. */
export type UsageBudgetProps = UsageBlockProps;

function computeCapMetrics(
  cap: UsageSnapshotCap,
  locale?: string,
): {
  clampedPercent: number;
  percentLabel: string;
  tone: ProgressTone;
} {
  let rawRatio: number;
  if (cap.utilization !== undefined && Number.isFinite(cap.utilization) && cap.utilization >= 0) {
    rawRatio = cap.utilization;
  } else if (
    Number.isFinite(cap.capUsd) &&
    cap.capUsd > 0 &&
    Number.isFinite(cap.spentUsd) &&
    cap.spentUsd >= 0
  ) {
    rawRatio = cap.spentUsd / cap.capUsd;
  } else if (cap.capUsd === 0 && (cap.spentUsd > 0 || cap.exceeded || cap.blocked)) {
    rawRatio = 1;
  } else {
    rawRatio = 0;
  }
  const actualPercent = Number.isFinite(rawRatio) ? Math.max(0, rawRatio * 100) : 0;
  const clampedPercent = Math.min(100, Math.round(actualPercent));
  const roundedOneDecimal = Math.round(actualPercent * 10) / 10;
  let formattedNumber: string;
  if (!locale) {
    formattedNumber = Number.isInteger(roundedOneDecimal)
      ? String(roundedOneDecimal)
      : roundedOneDecimal.toFixed(1);
  } else {
    try {
      formattedNumber = new Intl.NumberFormat(locale, {
        minimumFractionDigits: Number.isInteger(roundedOneDecimal) ? 0 : 1,
        maximumFractionDigits: 1,
      }).format(roundedOneDecimal);
    } catch {
      formattedNumber = Number.isInteger(roundedOneDecimal)
        ? String(roundedOneDecimal)
        : roundedOneDecimal.toFixed(1);
    }
  }
  const percentLabel = `${formattedNumber}%`;
  const tone: ProgressTone =
    cap.blocked || cap.exceeded ? "destructive" : actualPercent >= 80 ? "warning" : "primary";
  return { clampedPercent, percentLabel, tone };
}

function BudgetCapRow(props: { label: string; cap: UsageSnapshotCap }): JSX.Element {
  const ui = usePelenUi();
  const t = () => ui.messages().usage;
  const locale = () => ui.formatLocale();
  const metrics = createMemo(() => computeCapMetrics(props.cap, locale()));
  return (
    <div class="flex flex-col gap-1.5">
      <div class="flex flex-wrap items-center justify-between gap-2 text-xs">
        <div class="flex min-w-0 items-center gap-2">
          <span class="truncate font-medium text-foreground">{props.label}</span>
          <Show when={props.cap.blocked}>
            <Badge variant="destructive">{t().budgetBlocked}</Badge>
          </Show>
          <Show when={props.cap.exceeded && !props.cap.blocked}>
            <Badge variant="destructive">{t().budgetExceeded}</Badge>
          </Show>
        </div>
        <span class="shrink-0 font-mono text-muted-foreground tabular-nums">
          {formatCostUsd(props.cap.spentUsd, { locale: locale() })} /{" "}
          {formatCostUsd(props.cap.capUsd, { locale: locale() })} ({metrics().percentLabel})
        </span>
      </div>
      <ProgressBar
        ariaLabel={t().budgetUtilizationAria(props.label)}
        value={metrics().clampedPercent}
        max={100}
        tone={metrics().tone}
        size="sm"
      />
    </div>
  );
}

/**
 * Shows how much of the total budget and of each provider's budget is used, and whether a budget only
 * warns or stops requests.
 *
 * @remarks Budgets count all retained usage. The chosen time range does not change them.
 * @example
 * ```tsx
 * import { UsageBudget, createUsageCost } from "@pelen/kit/ui";
 *
 * export function Budget() {
 *   const usage = createUsageCost({ apiBase: "/api" });
 *   return <UsageBudget usage={usage} />;
 * }
 * ```
 */
export function UsageBudget(props: UsageBudgetProps): JSX.Element {
  const ui = usePelenUi();
  const t = () => ui.messages().usage;
  const usage = useBlockUsage(props);
  return (
    <UsageBlock usage={usage} label={t().budgetTitle} class={props.class}>
      {(snapshot) => {
        const budget = () => {
          const configured = snapshot().budget;
          return configured && (configured.total || configured.providers.length > 0) ? configured : undefined;
        };
        return (
          <>
            <BlockCaption label={t().budgetTitle}>
              <Show when={budget()}>
                {(active) => (
                  <Badge variant={active().mode === "warn" ? "warning" : "secondary"}>
                    {active().mode === "warn" ? t().budgetWarnOnly : t().budgetEnforcing}
                  </Badge>
                )}
              </Show>
            </BlockCaption>
            <Show when={budget()} fallback={<p class="text-sm text-muted-foreground">{t().budgetNone}</p>}>
              {(active) => (
                <>
                  <p class="text-xs text-muted-foreground">{t().budgetDescription}</p>
                  <Show when={active().total}>
                    {(cap) => <BudgetCapRow label={t().budgetTotalSpend} cap={cap()} />}
                  </Show>
                  <For each={active().providers}>
                    {(cap) => <BudgetCapRow label={cap.provider} cap={cap} />}
                  </For>
                </>
              )}
            </Show>
          </>
        );
      }}
    </UsageBlock>
  );
}

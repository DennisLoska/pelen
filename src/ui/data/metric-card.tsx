import { createMemo, Show, splitProps, type JSX } from "solid-js";
import { cn } from "../cn.js";
import { Badge, type BadgeProps } from "../primitives/badge.js";
import { Card } from "../primitives/card.js";
import { Sparkline, toneTextClass, type HardwareTone } from "../system/hardware-card.js";

/** Semantic tone applied to the delta indicator in {@link MetricCard}. */
export type MetricCardDeltaTone = "positive" | "negative" | "neutral";

/** Props for {@link MetricCard}. */
export interface MetricCardProps extends JSX.HTMLAttributes<HTMLDivElement> {
  /** Primary metric heading (for example `"Pass Rate"`). */
  label: string;
  /** Formatted headline value rendered with tabular numerals. */
  value: string | number;
  /** Optional delta pill string (for example `"+4.2%"` or `"-120ms"`). */
  delta?: string;
  /** Semantic tone for the delta pill and default sparkline stroke. @default "neutral" */
  deltaTone?: MetricCardDeltaTone;
  /** Semantic threshold tone applied to the card border, headline value, and fallback sparkline stroke. @default "normal" */
  tone?: HardwareTone;
  /** Optional supporting line below the value (for example a 95% confidence interval). */
  subtitle?: string;
  /** Optional numeric series rendered as an inline {@link Sparkline}. */
  trend?: readonly number[];
  /** Optional CSS color override for the inline sparkline stroke. */
  trendColor?: string;
  /** Additional classes merged onto the card container. */
  class?: string;
}

function deltaBadgeVariant(tone: MetricCardDeltaTone): BadgeProps["variant"] {
  if (tone === "positive") return "success";
  if (tone === "negative") return "destructive";
  return "secondary";
}

function defaultTrendColor(cardTone: HardwareTone, deltaTone: MetricCardDeltaTone): string {
  if (cardTone === "critical") return "var(--destructive)";
  if (cardTone === "warning") return "var(--warning)";
  if (deltaTone === "positive") return "var(--success)";
  if (deltaTone === "negative") return "var(--destructive)";
  return "var(--chart-0)";
}

/**
 * Crisp KPI summary card composing {@link Card} and {@link Badge} with tabular numerals, semantic delta badge, subtitle, and optional sparkline.
 *
 * @example
 * ```tsx
 * import { MetricCard } from "@pelen/kit/ui";
 *
 * export function PassRateKpi() {
 *   return (
 *     <MetricCard
 *       label="Pass Rate"
 *       value="92.9%"
 *       delta="+7.2%"
 *       deltaTone="positive"
 *       subtitle="95% CI: 80.5% – 98.5%"
 *       trend={[76, 81, 84, 86, 89, 92.9]}
 *     />
 *   );
 * }
 * ```
 */
export function MetricCard(props: MetricCardProps): JSX.Element {
  const [local, rest] = splitProps(props, [
    "label",
    "value",
    "delta",
    "deltaTone",
    "tone",
    "subtitle",
    "trend",
    "trendColor",
    "class",
  ]);

  const cardTone = createMemo<HardwareTone>(() => local.tone ?? "normal");
  const deltaTone = createMemo<MetricCardDeltaTone>(() => local.deltaTone ?? "neutral");

  const trendBounds = createMemo(() => {
    const values = local.trend;
    if (!values || values.length === 0) return null;
    const finite = values.filter((v) => Number.isFinite(v));
    if (finite.length === 0) return { min: 0, max: 1 };
    const minVal = Math.min(...finite);
    const maxVal = Math.max(...finite);
    if (minVal === maxVal) {
      return { min: minVal - 1, max: maxVal + 1 };
    }
    return { min: minVal, max: maxVal };
  });

  const sparklineColor = createMemo(
    () => local.trendColor ?? defaultTrendColor(cardTone(), deltaTone()),
  );

  return (
    <Card
      data-tone={cardTone()}
      data-delta-tone={deltaTone()}
      class={cn(
        "flex flex-col gap-2 p-4 transition-colors hover:border-border/80",
        cardTone() === "critical" && "border-destructive/50",
        cardTone() === "warning" && "border-warning/50",
        local.class,
      )}
      {...rest}
    >
      <div class="flex items-start justify-between gap-2">
        <span class="truncate text-xs font-medium tracking-wide text-muted-foreground">
          {local.label}
        </span>
        <Show when={local.delta !== undefined && local.delta.length > 0}>
          <Badge variant={deltaBadgeVariant(deltaTone())} class="shrink-0 font-mono tabular-nums">
            {local.delta}
          </Badge>
        </Show>
      </div>

      <div class={cn("text-2xl font-semibold tracking-tight tabular-nums", toneTextClass(cardTone()))}>
        {local.value}
      </div>

      <Show when={local.subtitle}>
        {(subtitle) => (
          <p class="truncate text-xs text-muted-foreground tabular-nums">{subtitle()}</p>
        )}
      </Show>

      <Show when={trendBounds()}>
        {(bounds) => (
          <div class="pt-1">
            <Sparkline
              values={local.trend!}
              min={bounds().min}
              max={bounds().max}
              color={sparklineColor()}
              height={28}
              class="h-7 w-full"
            />
          </div>
        )}
      </Show>
    </Card>
  );
}

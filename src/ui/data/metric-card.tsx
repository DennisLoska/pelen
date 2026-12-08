import { createMemo, Show, splitProps, type JSX } from "solid-js";
import { cn } from "../cn.js";
import { Sparkline } from "../system/hardware-card.js";

/** Semantic tone applied to the delta indicator in {@link MetricCard}. */
export type MetricCardDeltaTone = "positive" | "negative" | "neutral";

/** Props for {@link MetricCard}. */
export interface MetricCardProps extends JSX.HTMLAttributes<HTMLElement> {
  /** Primary metric heading (for example `"Pass Rate"`). */
  label: string;
  /** Formatted headline value rendered with tabular numerals. */
  value: string | number;
  /** Optional delta pill string (for example `"+4.2%"` or `"-120ms"`). */
  delta?: string;
  /** Semantic tone for the delta pill and default sparkline stroke. @default "neutral" */
  deltaTone?: MetricCardDeltaTone;
  /** Optional supporting line below the value (for example a 95% confidence interval). */
  subtitle?: string;
  /** Optional numeric series rendered as an inline {@link Sparkline}. */
  trend?: readonly number[];
  /** Optional CSS color override for the inline sparkline stroke. */
  trendColor?: string;
  /** Additional classes merged onto the card container. */
  class?: string;
}

function deltaPillClass(tone: MetricCardDeltaTone): string {
  if (tone === "positive") {
    return "border-success/25 bg-success/15 text-success";
  }
  if (tone === "negative") {
    return "border-destructive/25 bg-destructive/15 text-destructive";
  }
  return "border-border bg-muted text-muted-foreground";
}

function defaultTrendColor(tone: MetricCardDeltaTone): string {
  if (tone === "positive") return "var(--success)";
  if (tone === "negative") return "var(--destructive)";
  return "var(--chart-0)";
}

/** Crisp KPI summary card with tabular numerals, semantic delta pill, subtitle, and optional sparkline. */
export function MetricCard(props: MetricCardProps): JSX.Element {
  const [local, rest] = splitProps(props, [
    "label",
    "value",
    "delta",
    "deltaTone",
    "subtitle",
    "trend",
    "trendColor",
    "class",
  ]);

  const tone = createMemo<MetricCardDeltaTone>(() => local.deltaTone ?? "neutral");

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

  const sparklineColor = createMemo(() => local.trendColor ?? defaultTrendColor(tone()));

  return (
    <section
      data-delta-tone={tone()}
      class={cn(
        "flex flex-col gap-2 rounded-xl border border-border bg-card p-4 text-card-foreground shadow-xs transition-colors hover:border-border/80",
        local.class,
      )}
      {...rest}
    >
      <div class="flex items-start justify-between gap-2">
        <span class="truncate text-xs font-medium tracking-wide text-muted-foreground">
          {local.label}
        </span>
        <Show when={local.delta !== undefined && local.delta.length > 0}>
          <span
            class={cn(
              "inline-flex shrink-0 items-center rounded-full border px-2 py-0.5 font-mono text-xs font-medium tabular-nums",
              deltaPillClass(tone()),
            )}
          >
            {local.delta}
          </span>
        </Show>
      </div>

      <div class="text-2xl font-semibold tracking-tight text-foreground tabular-nums">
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
    </section>
  );
}

import { Progress as KobalteProgress } from "@kobalte/core/progress";
import { createMemo, For, Show, type JSX } from "solid-js";
import { cn } from "../cn.js";
import { usePelenUi } from "../i18n/index.js";

/** Semantic fill tone for {@link ProgressBar} and {@link ProgressSegment}. */
export type ProgressTone = "primary" | "success" | "destructive" | "warning" | "info" | "muted";

/** A single slice inside a stacked multi-segment {@link ProgressBar}. */
export interface ProgressSegment {
  /** Human-readable label shown in the legend and tooltip. */
  label: string;
  /** Non-negative numeric value contributing to the stacked total. */
  value: number;
  /** Semantic color tone for this segment. @default "primary" */
  tone?: ProgressTone;
}

/** Props for {@link ProgressBar}. */
export interface ProgressBarProps {
  /** Current value in single-value mode. @default undefined — the bar sits at `min`. */
  value?: number;
  /** Minimum value in single-value mode. @default 0 */
  min?: number;
  /** Maximum value in single-value mode. @default 100 */
  max?: number;
  /** Accessible label rendered above the progress track. */
  label?: string;
  /** Accessible `aria-label` used when `label` is omitted. */
  ariaLabel?: string;
  /** Shows the formatted current value (or total count in multi-segment mode). @default false */
  showValue?: boolean;
  /** Custom value formatter for single-value mode. */
  formatValue?: (value: number, max: number) => string;
  /** Fill color tone in single-value mode. @default "primary" */
  tone?: ProgressTone;
  /** Marks single-value progress as indeterminate. @default false */
  indeterminate?: boolean;
  /** Stacked segments rendered in multi-segment breakdown mode. */
  segments?: readonly ProgressSegment[];
  /** Vertical thickness of the bar track. @default "md" */
  size?: "sm" | "md";
  /** Additional classes merged onto the root container. */
  class?: string;
}

function toneFillClass(tone: ProgressTone | undefined): string {
  switch (tone) {
    case "success":
      return "bg-success";
    case "destructive":
      return "bg-destructive";
    case "warning":
      return "bg-warning";
    case "info":
      return "bg-info";
    case "muted":
      return "bg-muted-foreground/45";
    default:
      return "bg-primary";
  }
}

function formatPercentWidth(percent: number): string {
  if (!Number.isFinite(percent) || percent <= 0) return "0%";
  const clamped = Math.min(100, Math.max(0, percent));
  return `${Number(clamped.toFixed(2))}%`;
}

/**
 * Accessible single-value (`@kobalte/core/progress`) or multi-segment stacked progress indicator.
 *
 * @example
 * ```tsx
 * import { ProgressBar } from "@pelen/kit/ui";
 *
 * export function Quota() {
 *   return (
 *     <div class="grid gap-4">
 *       <ProgressBar label="Daily tokens" value={72} max={100} showValue tone="warning" />
 *       <ProgressBar
 *         label="Eval cases"
 *         showValue
 *         segments={[
 *           { label: "Passed", value: 41, tone: "success" },
 *           { label: "Failed", value: 6, tone: "destructive" },
 *           { label: "Pending", value: 3, tone: "muted" },
 *         ]}
 *       />
 *     </div>
 *   );
 * }
 * ```
 */
export function ProgressBar(props: ProgressBarProps): JSX.Element {
  const ui = usePelenUi();
  const isSegmented = createMemo(() => Boolean(props.segments && props.segments.length > 0));
  const trackSizeClass = createMemo(() => (props.size === "sm" ? "h-1.5" : "h-2.5"));

  const singleBounds = createMemo(() => {
    const min = props.min !== undefined && Number.isFinite(props.min) ? props.min : 0;
    const rawMax = props.max !== undefined && Number.isFinite(props.max) ? props.max : 100;
    const max = rawMax > min ? rawMax : min + 100;
    const rawVal = props.value !== undefined && Number.isFinite(props.value) ? props.value : min;
    const value = Math.min(max, Math.max(min, rawVal));
    return { min, max, value };
  });

  const segmentedData = createMemo(() => {
    const raw = props.segments ?? [];
    const safeValues = raw.map((seg) =>
      Number.isFinite(seg.value) && seg.value > 0 ? seg.value : 0,
    );
    const total = safeValues.reduce((acc, v) => acc + v, 0);
    const items = raw.map((seg, idx) => {
      const safeValue = safeValues[idx] ?? 0;
      const percent = total > 0 ? (safeValue / total) * 100 : 0;
      return {
        label: seg.label,
        value: safeValue,
        tone: seg.tone ?? "primary",
        percent,
        width: formatPercentWidth(percent),
      };
    });
    return { total, items };
  });

  return (
    <Show
      when={isSegmented()}
      fallback={
        <KobalteProgress
          value={singleBounds().value}
          minValue={singleBounds().min}
          maxValue={singleBounds().max}
          indeterminate={props.indeterminate}
          aria-label={!props.label ? (props.ariaLabel ?? ui.messages().primitives.progress) : undefined}
          getValueLabel={({ value, min, max }) => {
            if (props.formatValue) {
              return props.formatValue(value, max);
            }
            const span = max - min;
            const pct = span > 0 ? Math.round(((value - min) / span) * 100) : 0;
            return `${pct}%`;
          }}
          class={cn("flex w-full flex-col gap-1.5", props.class)}
        >
          <Show when={props.label || props.showValue}>
            <div class="flex items-center justify-between gap-2 text-xs">
              <Show when={props.label} fallback={<span />}>
                <KobalteProgress.Label class="truncate font-medium text-foreground">
                  {props.label}
                </KobalteProgress.Label>
              </Show>
              <Show when={props.showValue}>
                <KobalteProgress.ValueLabel class="shrink-0 font-mono text-muted-foreground tabular-nums" />
              </Show>
            </div>
          </Show>
          <KobalteProgress.Track
            class={cn(
              "relative w-full overflow-hidden rounded-full bg-muted",
              trackSizeClass(),
            )}
          >
            <KobalteProgress.Fill
              class={cn(
                "h-full w-[var(--kb-progress-fill-width)] rounded-full transition-[width] duration-200 data-[indeterminate]:w-1/3 data-[indeterminate]:animate-pulse",
                toneFillClass(props.tone),
              )}
            />
          </KobalteProgress.Track>
        </KobalteProgress>
      }
    >
      <div
        role="group"
        aria-label={props.label ?? props.ariaLabel ?? ui.messages().primitives.progressBreakdown}
        class={cn("flex w-full flex-col gap-2", props.class)}
      >
        <Show when={props.label || props.showValue}>
          <div class="flex items-center justify-between gap-2 text-xs">
            <Show when={props.label} fallback={<span />}>
              <span class="truncate font-medium text-foreground">{props.label}</span>
            </Show>
            <Show when={props.showValue}>
              <span class="shrink-0 font-mono text-muted-foreground tabular-nums">
                {segmentedData().total}
              </span>
            </Show>
          </div>
        </Show>

        <div
          class={cn(
            "flex w-full overflow-hidden rounded-full bg-muted",
            trackSizeClass(),
          )}
        >
          <For each={segmentedData().items}>
            {(seg) => (
              <div
                class={cn("h-full transition-[width] duration-200", toneFillClass(seg.tone))}
                style={{ width: seg.width }}
                title={`${seg.label}: ${seg.value}`}
              />
            )}
          </For>
        </div>

        <div class="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
          <For each={segmentedData().items}>
            {(seg) => (
              <span class="inline-flex items-center gap-1.5 tabular-nums">
                <span
                  aria-hidden="true"
                  class={cn("size-2 shrink-0 rounded-full", toneFillClass(seg.tone))}
                />
                <span class="text-foreground">{seg.label}</span>
                <span class="font-mono text-muted-foreground">{seg.value}</span>
              </span>
            )}
          </For>
        </div>
      </div>
    </Show>
  );
}

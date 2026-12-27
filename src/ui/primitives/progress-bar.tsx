import { Progress as KobalteProgress } from "@kobalte/core/progress";
import { createMemo, For, Show, type JSX } from "solid-js";
import { cn } from "../cn.js";
import { usePelenUi } from "../i18n/index.js";

/** Semantic fill tone for {@link ProgressBar} and {@link ProgressSegment}. */
export type ProgressTone = "primary" | "success" | "destructive" | "warning" | "info" | "muted";

/** Vertical size preset for {@link ProgressBar}. */
export type ProgressSize = "sm" | "md" | "lg";

/** Placement of the formatted value label in {@link ProgressBar}. */
export type ProgressValuePosition = "header" | "center";

/** Built-in formatting mode for single-value {@link ProgressBar} labels. */
export type ProgressValueFormat = "percent" | "fraction";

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
  /** Current value in single-value mode. @default undefined */
  value?: number;
  /** Minimum value in single-value mode. @default 0 */
  min?: number;
  /** Maximum value in single-value mode. @default 100 */
  max?: number;
  /** Accessible label rendered above the progress track. */
  label?: string;
  /** Accessible `aria-label` used when `label` is omitted. */
  ariaLabel?: string;
  /**
   * Shows the formatted current value (or total count in multi-segment mode).
   * Defaults to `true` when `valuePosition` is `"center"`, otherwise `false`.
   */
  showValue?: boolean;
  /**
   * Where the formatted value is rendered: in the header row above the track (`"header"`)
   * or centered inside the progress track (`"center"`).
   * @default "header"
   */
  valuePosition?: ProgressValuePosition;
  /**
   * Built-in single-value formatting style (`"percent"` such as `"50%"`, or `"fraction"` such as `"5/10"`).
   * Ignored when `formatValue` is provided.
   * @default "percent"
   */
  valueFormat?: ProgressValueFormat;
  /** Custom value formatter for single-value mode (and multi-segment totals when provided). */
  formatValue?: (value: number, max: number) => string;
  /** Fill color tone in single-value mode. @default "primary" */
  tone?: ProgressTone;
  /** Marks single-value progress as indeterminate. @default false */
  indeterminate?: boolean;
  /** Stacked segments rendered in multi-segment breakdown mode. */
  segments?: readonly ProgressSegment[];
  /** Vertical thickness of the bar track. @default "md" */
  size?: ProgressSize;
  /** Additional classes merged onto the root container. */
  class?: string;
}

function toneFillClass(tone: ProgressTone | undefined, solidMuted = false): string {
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
      return solidMuted ? "bg-muted-foreground" : "bg-muted-foreground/45";
    default:
      return "bg-primary";
  }
}

function toneForegroundToken(tone: ProgressTone | undefined): string {
  switch (tone) {
    case "success":
      return "var(--success-foreground)";
    case "destructive":
      return "var(--destructive-foreground)";
    case "warning":
      return "var(--warning-foreground)";
    case "info":
      return "var(--info-foreground)";
    case "muted":
      return "var(--background)";
    default:
      return "var(--primary-foreground)";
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
 *       <ProgressBar label="Upload" value={5} max={10} valueFormat="fraction" valuePosition="center" />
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
  const valuePosition = createMemo<ProgressValuePosition>(() => props.valuePosition ?? "header");
  const isValueVisible = createMemo(() => props.showValue ?? valuePosition() === "center");
  const isCenteredValue = createMemo(
    () => isValueVisible() && valuePosition() === "center" && (isSegmented() || !props.indeterminate),
  );
  const isHeaderValue = createMemo(() => isValueVisible() && valuePosition() === "header");

  const trackSizeClass = createMemo(() => {
    const size = props.size ?? "md";
    if (isCenteredValue()) {
      if (size === "sm") return "h-5";
      if (size === "lg") return "h-7";
      return "h-6";
    }
    if (size === "sm") return "h-1.5";
    if (size === "lg") return "h-4";
    return "h-2.5";
  });

  const centeredTextClass = createMemo(() => {
    const size = props.size ?? "md";
    if (size === "sm") return "text-[11px] leading-5";
    if (size === "lg") return "text-xs leading-7";
    return "text-xs leading-6";
  });

  const singleBounds = createMemo(() => {
    const min = props.min !== undefined && Number.isFinite(props.min) ? props.min : 0;
    const rawMax = props.max !== undefined && Number.isFinite(props.max) ? props.max : 100;
    const isZeroRange = min === 0 && rawMax === 0;
    const max = rawMax > min ? rawMax : min + 100;
    const displayMax = isZeroRange ? 0 : max;
    const rawVal = props.value !== undefined && Number.isFinite(props.value) ? props.value : min;
    const value = isZeroRange ? 0 : Math.min(max, Math.max(min, rawVal));
    return { min, max, displayMax, value };
  });

  const fillPercent = createMemo(() => {
    const { min, max, value } = singleBounds();
    const span = max - min;
    if (span <= 0) return 0;
    return Math.min(100, Math.max(0, ((value - min) / span) * 100));
  });

  const formatSingleValue = (value: number, min: number, max: number): string => {
    const displayMax = singleBounds().displayMax;
    if (props.formatValue) {
      return props.formatValue(value, displayMax);
    }
    if (props.valueFormat === "fraction") {
      return `${value}/${displayMax}`;
    }
    const span = max - min;
    const pct = span > 0 ? Math.round(((value - min) / span) * 100) : 0;
    return `${pct}%`;
  };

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

  const formattedSegmentTotal = createMemo(() => {
    const total = segmentedData().total;
    return props.formatValue ? props.formatValue(total, total) : String(total);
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
          data-value-position={valuePosition()}
          aria-label={!props.label ? (props.ariaLabel ?? ui.messages().primitives.progress) : undefined}
          getValueLabel={({ value, min, max }) => formatSingleValue(value, min, max)}
          class={cn("flex w-full flex-col gap-1.5", props.class)}
        >
          <Show when={props.label || isHeaderValue()}>
            <div class="flex items-center justify-between gap-2 text-xs">
              <Show when={props.label} fallback={<span />}>
                <KobalteProgress.Label class="truncate font-medium text-foreground">
                  {props.label}
                </KobalteProgress.Label>
              </Show>
              <Show when={isHeaderValue()}>
                <KobalteProgress.ValueLabel
                  data-progress-value=""
                  class="shrink-0 font-mono text-muted-foreground tabular-nums"
                />
              </Show>
            </div>
          </Show>
          <KobalteProgress.Track
            data-progress-track=""
            class={cn(
              "relative w-full overflow-hidden rounded-full bg-muted",
              trackSizeClass(),
            )}
          >
            <KobalteProgress.Fill
              class={cn(
                "h-full w-[var(--kb-progress-fill-width)] rounded-full transition-[width] duration-200 data-[indeterminate]:w-1/3 data-[indeterminate]:animate-pulse",
                isCenteredValue() && "rounded-none",
                toneFillClass(props.tone, isCenteredValue()),
              )}
            />
            <Show when={isCenteredValue()}>
              <KobalteProgress.ValueLabel
                data-progress-value=""
                class={cn(
                  "pointer-events-none absolute inset-0 block w-full truncate bg-[image:var(--pb-label-bg)] bg-clip-text px-2 text-center font-mono font-medium text-transparent tabular-nums transition-[background-position] duration-200 forced-colors:bg-none forced-colors:bg-clip-border forced-colors:text-[CanvasText]",
                  centeredTextClass(),
                )}
                style={{
                  "--pb-label-bg": `linear-gradient(to right, ${toneForegroundToken(props.tone)} 0% 50%, var(--foreground) 50% 100%)`,
                  "background-size": "200% 100%",
                  "background-position": `${Number((100 - fillPercent()).toFixed(2))}% 0`,
                  "-webkit-background-clip": "text",
                }}
              />
            </Show>
          </KobalteProgress.Track>
        </KobalteProgress>
      }
    >
      <div
        role="group"
        data-value-position={valuePosition()}
        aria-label={props.label ?? props.ariaLabel ?? ui.messages().primitives.progressBreakdown}
        class={cn("flex w-full flex-col gap-2", props.class)}
      >
        <Show when={props.label || isHeaderValue()}>
          <div class="flex items-center justify-between gap-2 text-xs">
            <Show when={props.label} fallback={<span />}>
              <span class="truncate font-medium text-foreground">{props.label}</span>
            </Show>
            <Show when={isHeaderValue()}>
              <span
                data-progress-value=""
                class="shrink-0 font-mono text-muted-foreground tabular-nums"
              >
                {formattedSegmentTotal()}
              </span>
            </Show>
          </div>
        </Show>

        <div
          data-progress-track=""
          class={cn(
            "relative flex w-full overflow-hidden rounded-full bg-muted",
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
          <Show when={isCenteredValue()}>
            <div class="pointer-events-none absolute inset-0 flex items-center justify-center px-2">
              <span
                data-progress-value=""
                class={cn(
                  "max-w-full truncate rounded-full bg-card/90 px-2 py-0.5 font-mono font-medium leading-none text-foreground tabular-nums shadow-2xs",
                  props.size === "sm" ? "text-[11px]" : "text-xs",
                )}
              >
                {formattedSegmentTotal()}
              </span>
            </div>
          </Show>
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

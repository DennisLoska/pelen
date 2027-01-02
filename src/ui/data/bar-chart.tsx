import { createMemo, createSignal, For, onCleanup, Show, type JSX } from "solid-js";
import { cn } from "../cn.js";
import { usePelenUi } from "../i18n/index.js";

/** Layout orientation for {@link BarChart}. */
export type BarChartOrientation = "horizontal" | "vertical";

/** Single category datum rendered by {@link BarChart}. */
export interface BarChartItem {
  /** Stable identifier passed to `onBarSelect`. */
  id: string;
  /** Category label displayed along the chart axis. */
  label: string;
  /** Numeric value for single-series charts. */
  value?: number;
  /** Keyed values for grouped multi-series charts. */
  values?: Readonly<Record<string, number>>;
  /** Optional CSS color override for single-series bars. */
  color?: string;
}

/** Series descriptor for grouped {@link BarChart} datasets. */
export interface BarChartSeries {
  /** Property key matching entries in {@link BarChartItem.values}. */
  key: string;
  /** Human-readable series label displayed in the legend. */
  label: string;
  /** Optional CSS color override; defaults to `var(--chart-0..7)`. */
  color?: string;
}

/** Reference threshold line rendered over a {@link BarChart}. */
export interface BarChartThreshold {
  /** Numeric position of the threshold line along the value axis. */
  value: number;
  /** Optional callout label rendered next to the threshold line. */
  label?: string;
  /** Optional CSS color override for the dashed stroke. @default "var(--warning)" */
  color?: string;
}

/** Props for {@link BarChart}. */
export interface BarChartProps {
  /** Category items plotted by the chart. */
  data: readonly BarChartItem[];
  /** Optional grouped series descriptors; when omitted, renders single-series `item.value`. */
  series?: readonly BarChartSeries[];
  /** Axis orientation. @default "horizontal" */
  orientation?: BarChartOrientation;
  /** Optional chart heading and fallback accessible label. */
  title?: string;
  /** Explicit `aria-label` applied to the `<svg role="img">` element. */
  ariaLabel?: string;
  /** Explicit upper bound of the value axis; auto-computed from data when omitted. */
  maxValue?: number;
  /** Optional dashed reference threshold line. */
  thresholdLine?: BarChartThreshold;
  /** Formatter applied to bar value labels and default threshold labels. */
  formatValue?: (value: number) => string;
  /** Selection handler triggered on click or `Enter`/`Space` keydown on a bar. */
  onBarSelect?: (item: BarChartItem, seriesKey?: string) => void;
  /** Chart height in CSS pixels in vertical mode. @default 220 */
  height?: number;
  /**
   * Bar thickness in CSS pixels (clamped to `4`..`80`).
   * Controls bar width in `"vertical"` orientation and bar height in `"horizontal"` orientation.
   * Non-positive or non-finite values fall back to the default.
   * @default 8
   */
  barWidth?: number;
  /** Additional classes merged onto the root container. */
  class?: string;
}

const MIN_BAR_WIDTH = 4;
const MAX_BAR_WIDTH = 80;
const DEFAULT_BAR_WIDTH = 8;
/** Layout width before the container is measured, and where `ResizeObserver` is missing. */
const FALLBACK_WIDTH = 440;
/** Average advance of the 11 and 12 px label text, used to fit labels into measured space. */
const LABEL_CHAR_WIDTH = 7;

function resolveCustomBarWidth(value: number | undefined): number | null {
  if (value === undefined || !Number.isFinite(value) || value <= 0) return null;
  return Math.min(MAX_BAR_WIDTH, Math.max(MIN_BAR_WIDTH, value));
}

function chartTokenColor(index: number, custom?: string): string {
  return custom ?? `var(--chart-${index % 8})`;
}

function finiteNonNegative(value: number | undefined): number {
  if (value === undefined || !Number.isFinite(value) || value < 0) return 0;
  return value;
}

function defaultFormatValue(value: number): string {
  return Number.isInteger(value) ? String(value) : value.toFixed(1);
}

function truncateAxisLabel(
  label: string,
  maxChars = 52,
): { display: string; truncated: boolean } {
  const chars = Array.from(label);
  if (chars.length <= maxChars) return { display: label, truncated: false };
  return { display: `${chars.slice(0, maxChars - 1).join("").trimEnd()}…`, truncated: true };
}

/**
 * Responsive, accessible SVG bar chart supporting horizontal/vertical orientations, grouped series, and threshold lines.
 *
 * @remarks Draws one SVG unit per CSS pixel of the measured container, so bars stay thin and text stays
 * readable at any width. A vertical chart with more categories than fit scrolls horizontally.
 * @example
 * ```tsx
 * import { BarChart } from "@pelen/kit/ui";
 *
 * export function ScorerBreakdown() {
 *   return (
 *     <BarChart
 *       title="Scorer pass rates"
 *       maxValue={100}
 *       formatValue={(value) => `${value}%`}
 *       thresholdLine={{ value: 85, label: "Target 85%" }}
 *       onBarSelect={(item) => console.log(item.id)}
 *       data={[
 *         { id: "schema", label: "JSON Schema", value: 98 },
 *         { id: "latency", label: "Latency budget", value: 91 },
 *         { id: "judge", label: "Rubric judge", value: 86 },
 *       ]}
 *     />
 *   );
 * }
 * ```
 */
export function BarChart(props: BarChartProps): JSX.Element {
  const ui = usePelenUi();
  const orientation = createMemo<BarChartOrientation>(() => props.orientation ?? "horizontal");
  const formatVal = (value: number): string =>
    props.formatValue ? props.formatValue(value) : defaultFormatValue(value);

  const [measuredWidth, setMeasuredWidth] = createSignal(FALLBACK_WIDTH);
  let observer: ResizeObserver | undefined;
  const measure = (el: HTMLDivElement): void => {
    if (typeof ResizeObserver === "undefined") return;
    observer = new ResizeObserver((entries) => {
      const width = Math.floor(entries[0]?.contentRect.width ?? 0);
      // A hidden chart reports 0; keep the last layout until it is shown again.
      if (width > 0) setMeasuredWidth(width);
    });
    observer.observe(el);
  };
  onCleanup(() => observer?.disconnect());

  const activeSeries = createMemo(() =>
    props.series && props.series.length > 0 ? props.series : null,
  );

  const computedMax = createMemo(() => {
    if (props.maxValue !== undefined && Number.isFinite(props.maxValue) && props.maxValue > 0) {
      return props.maxValue;
    }
    let peak = 0;
    const series = activeSeries();
    for (const item of props.data) {
      if (series) {
        for (const s of series) {
          peak = Math.max(peak, finiteNonNegative(item.values?.[s.key]));
        }
      } else {
        peak = Math.max(peak, finiteNonNegative(item.value));
      }
    }
    if (props.thresholdLine && Number.isFinite(props.thresholdLine.value)) {
      peak = Math.max(peak, props.thresholdLine.value);
    }
    return peak > 0 ? peak : 1;
  });

  const svgAriaLabel = createMemo(() => {
    if (props.ariaLabel) return props.ariaLabel;
    if (props.title) return props.title;
    return ui.messages().data.barChart;
  });

  const handleBarKeyDown = (
    event: KeyboardEvent,
    item: BarChartItem,
    seriesKey?: string,
  ): void => {
    if (!props.onBarSelect) return;
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      props.onBarSelect(item, seriesKey);
    }
  };

  /** Characters in the longest formatted bar value, at least `floor`. */
  const longestValueChars = (floor: number): number => {
    const seriesList = activeSeries();
    let longest = floor;
    for (const item of props.data) {
      const values = seriesList ? seriesList.map((s) => item.values?.[s.key]) : [item.value];
      for (const value of values) {
        longest = Math.max(longest, Array.from(formatVal(finiteNonNegative(value))).length);
      }
    }
    return longest;
  };

  const horizontalLayout = createMemo(() => {
    if (orientation() !== "horizontal") return null;
    const seriesList = activeSeries();
    const maxValueChars = longestValueChars(4);
    const viewWidth = measuredWidth();
    const plotX = 2;
    const valueWidth = Math.min(120, Math.max(48, maxValueChars * LABEL_CHAR_WIDTH + 12));
    const plotWidth = Math.max(1, viewWidth - plotX - valueWidth - 8);
    const labelChars = Math.min(52, Math.max(4, Math.floor((viewWidth - plotX * 2) / LABEL_CHAR_WIDTH)));
    const topPad = props.thresholdLine ? 24 : 8;
    const bottomPad = 10;
    const seriesCount = seriesList ? seriesList.length : 1;
    const customBarWidth = resolveCustomBarWidth(props.barWidth);
    const labelLineHeight = 15;
    const labelBarGap = 4;
    const barHeight = customBarWidth ?? DEFAULT_BAR_WIDTH;
    const barRadius = Math.min(3, barHeight / 2);
    const barGap = seriesCount > 1 ? Math.max(4, 14 - barHeight) : 4;
    const rowGap = 12;
    const barsHeight = seriesCount * barHeight + Math.max(0, seriesCount - 1) * barGap;
    const rowHeight = labelLineHeight + labelBarGap + barsHeight;
    const count = props.data.length;
    const viewHeight = Math.max(
      72,
      topPad + count * rowHeight + Math.max(0, count - 1) * rowGap + bottomPad,
    );
    const max = computedMax();

    const rows = props.data.map((item, itemIdx) => {
      const rowY = topPad + itemIdx * (rowHeight + rowGap);
      const labelY = rowY + 12;
      const barStartY = rowY + labelLineHeight + labelBarGap;
      const { display: displayLabel, truncated: labelTruncated } = truncateAxisLabel(item.label, labelChars);
      const bars = seriesList
        ? seriesList.map((s, sIdx) => {
            const val = finiteNonNegative(item.values?.[s.key]);
            const width = Math.max(0, Math.min(plotWidth, (val / max) * plotWidth));
            return {
              item,
              seriesKey: s.key,
              seriesLabel: s.label,
              value: val,
              y: barStartY + sIdx * (barHeight + barGap),
              width,
              color: chartTokenColor(sIdx, s.color),
            };
          })
        : [
            (() => {
              const val = finiteNonNegative(item.value);
              const width = Math.max(0, Math.min(plotWidth, (val / max) * plotWidth));
              return {
                item,
                seriesKey: undefined as string | undefined,
                seriesLabel: undefined as string | undefined,
                value: val,
                y: barStartY,
                width,
                color: chartTokenColor(0, item.color),
              };
            })(),
          ];
      return {
        item,
        displayLabel,
        labelTruncated,
        labelY,
        bars,
      };
    });

    const threshold =
      props.thresholdLine && Number.isFinite(props.thresholdLine.value)
        ? (() => {
            const ratio = Math.max(0, Math.min(1, props.thresholdLine.value / max));
            const x = plotX + ratio * plotWidth;
            const anchor: "start" | "middle" | "end" =
              ratio > 0.78 ? "end" : ratio < 0.22 ? "start" : "middle";
            const labelX =
              anchor === "end"
                ? Math.min(viewWidth - 2, x)
                : anchor === "start"
                  ? Math.max(plotX, x)
                  : x;
            return {
              x,
              labelX,
              anchor,
              label: props.thresholdLine.label ?? formatVal(props.thresholdLine.value),
              color: props.thresholdLine.color ?? "var(--warning)",
            };
          })()
        : null;

    return {
      viewWidth,
      viewHeight,
      plotX,
      plotWidth,
      topPad,
      bottomPad,
      barHeight,
      barRadius,
      rows,
      threshold,
    };
  });

  const verticalLayout = createMemo(() => {
    if (orientation() !== "vertical") return null;
    const seriesList = activeSeries();
    const seriesCount = seriesList ? seriesList.length : 1;
    const count = Math.max(1, props.data.length);
    const customBarWidth = resolveCustomBarWidth(props.barWidth);
    const barWidth = customBarWidth ?? DEFAULT_BAR_WIDTH;
    // Room for one value label: neighbouring bars, in one group or two, sit at least this far apart.
    const valuePitch = Math.max(24, Math.ceil(longestValueChars(3) * 6.5) + 6);
    const barGap = seriesCount > 1 ? Math.max(4, valuePitch - barWidth) : 4;
    const clusterWidth = seriesCount * barWidth + Math.max(0, seriesCount - 1) * barGap;
    const longestLabel = Math.max(0, ...props.data.map((item) => Array.from(item.label).length));
    const labelWidth = Math.min(96, longestLabel * LABEL_CHAR_WIDTH);
    // Single bars only need their own text to stay apart, so many short categories (such as days) fit a phone.
    const groupMinWidth = Math.ceil(
      seriesCount > 1
        ? Math.max(labelWidth + 8, clusterWidth + Math.max(16, barGap), valuePitch)
        : Math.max(labelWidth + 4, longestValueChars(1) * 6.5 + 4, barWidth + 8),
    );
    const leftPad = 8;
    const rightPad = 8;
    const topPad = 24;
    const bottomPad = 32;
    const viewWidth = Math.max(measuredWidth(), leftPad + rightPad + count * groupMinWidth);
    const viewHeight =
      props.height !== undefined && Number.isFinite(props.height) && props.height > 100
        ? props.height
        : 220;
    const plotWidth = viewWidth - leftPad - rightPad;
    const plotHeight = viewHeight - topPad - bottomPad;
    const baselineY = topPad + plotHeight;
    const groupWidth = plotWidth / count;
    const barRadius = Math.min(3, barWidth / 2);
    const max = computedMax();

    const groups = props.data.map((item, itemIdx) => {
      const groupLeft = leftPad + itemIdx * groupWidth;
      const clusterStart = groupLeft + (groupWidth - clusterWidth) / 2;
      const bars = seriesList
        ? seriesList.map((s, sIdx) => {
            const val = finiteNonNegative(item.values?.[s.key]);
            const height = Math.max(1, Math.min(plotHeight, (val / max) * plotHeight));
            const x = clusterStart + sIdx * (barWidth + barGap);
            const y = baselineY - height;
            return {
              item,
              seriesKey: s.key,
              seriesLabel: s.label,
              value: val,
              x,
              y,
              height,
              color: chartTokenColor(sIdx, s.color),
            };
          })
        : [
            (() => {
              const val = finiteNonNegative(item.value);
              const height = Math.max(1, Math.min(plotHeight, (val / max) * plotHeight));
              const x = clusterStart;
              const y = baselineY - height;
              return {
                item,
                seriesKey: undefined as string | undefined,
                seriesLabel: undefined as string | undefined,
                value: val,
                x,
                y,
                height,
                color: chartTokenColor(0, item.color),
              };
            })(),
          ];
      return {
        item,
        ...truncateAxisLabel(item.label, Math.max(4, Math.floor(groupWidth / LABEL_CHAR_WIDTH))),
        labelX: groupLeft + groupWidth / 2,
        bars,
      };
    });

    const threshold =
      props.thresholdLine && Number.isFinite(props.thresholdLine.value)
        ? {
            y:
              baselineY -
              Math.max(0, Math.min(1, props.thresholdLine.value / max)) * plotHeight,
            label: props.thresholdLine.label ?? formatVal(props.thresholdLine.value),
            color: props.thresholdLine.color ?? "var(--warning)",
          }
        : null;

    return {
      viewWidth,
      viewHeight,
      leftPad,
      rightPad,
      baselineY,
      barWidth,
      barRadius,
      groups,
      threshold,
    };
  });

  return (
    <div
      class={cn(
        "flex flex-col gap-3 rounded-xl border border-border bg-card p-4 text-card-foreground shadow-xs",
        props.class,
      )}
    >
      <Show when={props.title || activeSeries()}>
        <div class="flex flex-wrap items-center justify-between gap-2">
          <Show when={props.title}>
            <h3 class="text-sm font-semibold text-foreground">{props.title}</h3>
          </Show>
          <Show when={activeSeries()}>
            {(series) => (
              <div class="flex flex-wrap items-center gap-3 text-xs text-muted-foreground">
                <For each={series()}>
                  {(s, idx) => (
                    <span class="inline-flex items-center gap-1.5">
                      <span
                        aria-hidden="true"
                        class="size-2.5 shrink-0 rounded-xs"
                        style={{ "background-color": chartTokenColor(idx(), s.color) }}
                      />
                      <span>{s.label}</span>
                    </span>
                  )}
                </For>
              </div>
            )}
          </Show>
        </div>
      </Show>

      {/* Inline-size containment: the drawn width must never keep the container from shrinking. */}
      <div ref={measure} class="min-w-40 overflow-x-auto [contain:inline-size]">
        <Show
          when={horizontalLayout()}
          fallback={
            <Show when={verticalLayout()}>
              {(layout) => (
                <svg
                  role="img"
                  aria-label={svgAriaLabel()}
                  width={layout().viewWidth}
                  height={layout().viewHeight}
                  viewBox={`0 0 ${layout().viewWidth} ${layout().viewHeight}`}
                  class="block overflow-visible"
                >
                  <line
                    x1={layout().leftPad}
                    x2={layout().viewWidth - layout().rightPad}
                    y1={layout().baselineY}
                    y2={layout().baselineY}
                    stroke="var(--border)"
                    stroke-width="1"
                  />

                  <For each={layout().groups}>
                    {(group) => (
                      <g>
                        <For each={group.bars}>
                          {(bar) => {
                            const isInteractive = () => Boolean(props.onBarSelect);
                            const labelText = createMemo(() =>
                              bar.seriesLabel
                                ? `${bar.item.label} (${bar.seriesLabel}): ${formatVal(bar.value)}`
                                : `${bar.item.label}: ${formatVal(bar.value)}`,
                            );
                            return (
                              <g>
                                <rect
                                  x={bar.x}
                                  y={bar.y}
                                  width={layout().barWidth}
                                  height={bar.height}
                                  rx={layout().barRadius}
                                  fill={bar.color}
                                  role={isInteractive() ? "button" : undefined}
                                  tabIndex={isInteractive() ? 0 : undefined}
                                  aria-label={isInteractive() ? labelText() : undefined}
                                  class={cn(
                                    "transition-opacity",
                                    isInteractive() &&
                                      "cursor-pointer hover:opacity-85 focus-visible:outline-none focus-visible:stroke-ring focus-visible:stroke-2",
                                  )}
                                  onClick={() => props.onBarSelect?.(bar.item, bar.seriesKey)}
                                  onKeyDown={(e) => handleBarKeyDown(e, bar.item, bar.seriesKey)}
                                >
                                  <title>{labelText()}</title>
                                </rect>
                                <text
                                  x={bar.x + layout().barWidth / 2}
                                  y={bar.y - 6}
                                  text-anchor="middle"
                                  fill="var(--muted-foreground)"
                                  class="font-mono text-[10px] tabular-nums"
                                >
                                  {formatVal(bar.value)}
                                </text>
                              </g>
                            );
                          }}
                        </For>
                        <text
                          x={group.labelX}
                          y={layout().baselineY + 18}
                          text-anchor="middle"
                          fill="var(--foreground)"
                          class="text-[11px] font-medium"
                        >
                          {group.display}
                          <Show when={group.truncated}>
                            <title>{group.item.label}</title>
                          </Show>
                        </text>
                      </g>
                    )}
                  </For>

                  <Show when={layout().threshold}>
                    {(threshold) => (
                      <g>
                        <line
                          x1={layout().leftPad}
                          x2={layout().viewWidth - layout().rightPad}
                          y1={threshold().y}
                          y2={threshold().y}
                          stroke={threshold().color}
                          stroke-width="1.5"
                          stroke-dasharray="4 3"
                        />
                        <text
                          x={layout().viewWidth - layout().rightPad}
                          y={threshold().y - 5}
                          text-anchor="end"
                          fill={threshold().color}
                          class="font-mono text-[10px] font-medium tabular-nums"
                        >
                          {threshold().label}
                        </text>
                      </g>
                    )}
                  </Show>
                </svg>
              )}
            </Show>
          }
        >
          {(layout) => (
            <svg
              role="img"
              aria-label={svgAriaLabel()}
              width={layout().viewWidth}
              height={layout().viewHeight}
              viewBox={`0 0 ${layout().viewWidth} ${layout().viewHeight}`}
              class="block overflow-hidden"
            >
              <For each={layout().rows}>
                {(row) => (
                  <g>
                    <For each={row.bars}>
                      {(bar) => {
                        const isInteractive = () => Boolean(props.onBarSelect);
                        const labelText = createMemo(() =>
                          bar.seriesLabel
                            ? `${bar.item.label} (${bar.seriesLabel}): ${formatVal(bar.value)}`
                            : `${bar.item.label}: ${formatVal(bar.value)}`,
                        );
                        return (
                          <g class={cn(isInteractive() && "transition-opacity hover:opacity-85")}>
                            <rect
                              x={layout().plotX}
                              y={bar.y}
                              width={layout().plotWidth}
                              height={layout().barHeight}
                              rx={layout().barRadius}
                              fill="var(--muted)"
                              fill-opacity="0.45"
                            />
                            <rect
                              x={layout().plotX}
                              y={bar.y}
                              width={Math.max(0, bar.width)}
                              height={layout().barHeight}
                              rx={layout().barRadius}
                              fill={bar.color}
                            />
                            <rect
                              x={layout().plotX}
                              y={bar.y}
                              width={layout().plotWidth}
                              height={layout().barHeight}
                              rx={layout().barRadius}
                              fill="transparent"
                              role={isInteractive() ? "button" : undefined}
                              tabIndex={isInteractive() ? 0 : undefined}
                              aria-label={isInteractive() ? labelText() : undefined}
                              class={cn(
                                isInteractive() &&
                                  "cursor-pointer focus-visible:outline-none focus-visible:stroke-ring focus-visible:stroke-2",
                              )}
                              onClick={() => props.onBarSelect?.(bar.item, bar.seriesKey)}
                              onKeyDown={(e) => handleBarKeyDown(e, bar.item, bar.seriesKey)}
                            >
                              <title>{labelText()}</title>
                            </rect>
                            <text
                              x={layout().plotX + layout().plotWidth + 8}
                              y={bar.y + layout().barHeight / 2 + 4}
                              text-anchor="start"
                              fill="var(--muted-foreground)"
                              class="font-mono text-[11px] tabular-nums"
                            >
                              {formatVal(bar.value)}
                            </text>
                          </g>
                        );
                      }}
                    </For>
                  </g>
                )}
              </For>

              <Show when={layout().threshold}>
                {(threshold) => (
                  <g pointer-events="none">
                    <line
                      x1={threshold().x}
                      x2={threshold().x}
                      y1={layout().topPad - 4}
                      y2={layout().viewHeight - layout().bottomPad}
                      stroke={threshold().color}
                      stroke-width="1.5"
                      stroke-dasharray="4 3"
                    />
                    <text
                      x={threshold().labelX}
                      y={layout().topPad - 8}
                      text-anchor={threshold().anchor}
                      fill={threshold().color}
                      class="font-mono text-[10px] font-medium tabular-nums"
                    >
                      {threshold().label}
                    </text>
                  </g>
                )}
              </Show>

              <For each={layout().rows}>
                {(row) => (
                  <Show
                    when={row.labelTruncated}
                    fallback={
                      <text
                        x={layout().plotX}
                        y={row.labelY}
                        text-anchor="start"
                        fill="var(--foreground)"
                        class="text-[12px] font-medium"
                      >
                        {row.displayLabel}
                      </text>
                    }
                  >
                    <text
                      x={layout().plotX}
                      y={row.labelY}
                      text-anchor="start"
                      fill="var(--foreground)"
                      class="text-[12px] font-medium"
                    >
                      {row.displayLabel}
                      <title>{row.item.label}</title>
                    </text>
                  </Show>
                )}
              </For>
            </svg>
          )}
        </Show>
      </div>
    </div>
  );
}

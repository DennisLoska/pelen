import { createMemo, Show, type JSX } from "solid-js";
import type { GpuTelemetry } from "../../system/index.js";
import { cn } from "../cn.js";

/** Semantic threshold tone for hardware telemetry components. */
export type HardwareTone = "normal" | "warning" | "critical";

/** Clamps a numeric percentage to `[min, max]`, falling back to `min` for non-finite values. */
export function clampPercent(value: number, min = 0, max = 100): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, value));
}

/** Computes a finite `[0, 100]` percentage from `used / total`, returning `0` on non-finite or non-positive totals. */
export function ratioPercent(used: number, total: number): number {
  if (!Number.isFinite(used) || !Number.isFinite(total) || total <= 0) return 0;
  if (used <= 0) return 0;
  if (used >= total) return 100;
  return clampPercent((used / total) * 100);
}

/** Computes semantic threshold tone (`>=90` critical, `>=75` warning, otherwise normal). */
export function resolveThresholdTone(percent: number): HardwareTone {
  if (!Number.isFinite(percent)) return "normal";
  if (percent >= 90) return "critical";
  if (percent >= 75) return "warning";
  return "normal";
}

/** Returns the highest severity tone among the provided candidates. */
/** The GPU that the system card and the status strip headline. */
export function busiestGpu(gpus: readonly GpuTelemetry[]): GpuTelemetry | undefined {
  let busiest: GpuTelemetry | undefined;
  for (const gpu of gpus) {
    if (!busiest || clampPercent(gpu.utilizationPercent) > clampPercent(busiest.utilizationPercent)) busiest = gpu;
  }
  return busiest;
}

export function maxHardwareTone(...tones: readonly HardwareTone[]): HardwareTone {
  if (tones.includes("critical")) return "critical";
  if (tones.includes("warning")) return "warning";
  return "normal";
}

/** Semantic text class for a {@link HardwareTone}. */
export function toneTextClass(tone: HardwareTone): string {
  if (tone === "critical") return "text-destructive";
  if (tone === "warning") return "text-warning";
  return "text-foreground";
}

/** Semantic fill bar class for a {@link HardwareTone}. */
export function toneBarClass(tone: HardwareTone, normalClass = "bg-primary"): string {
  if (tone === "critical") return "bg-destructive";
  if (tone === "warning") return "bg-warning";
  return normalClass;
}

/** Props for {@link Sparkline}. */
export interface SparklineProps {
  /** Ordered numeric samples plotted left-to-right. */
  values: readonly number[];
  /** Lower bound of the vertical domain. @default 0 */
  min?: number;
  /** Upper bound of the vertical domain. @default 100 */
  max?: number;
  /** Stroke and optional area color (typically a `--chart-0..7` token). @default "var(--chart-0)" */
  color?: string;
  /** Renders a subtle translucent area fill beneath the line. @default true */
  fill?: boolean;
  /** SVG viewBox width. @default 120 */
  width?: number;
  /** SVG viewBox height. @default 32 */
  height?: number;
  /** Additional classes merged onto the `<svg>` element. */
  class?: string;
}

/**
 * Renders a lightweight decorative SVG sparkline backed by theme `--chart-*` tokens.
 *
 * @example
 * ```tsx
 * import { Sparkline } from "@pelen/kit/ui";
 *
 * const view = <Sparkline values={[12, 30, 24, 58, 41]} color="var(--chart-2)" />;
 * ```
 */
export function Sparkline(props: SparklineProps): JSX.Element {
  const width = () => props.width ?? 120;
  const height = () => props.height ?? 32;
  const color = () => props.color ?? "var(--chart-0)";
  const showFill = () => props.fill !== false;

  const geometry = createMemo(() => {
    const w = width();
    const h = height();
    const pad = 2;
    const min = props.min ?? 0;
    const max = props.max ?? 100;
    const span = max > min ? max - min : 1;
    const vals = props.values.length > 0 ? props.values : [0];

    const yFor = (v: number): number => {
      const clamped = Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : min;
      const ratio = (clamped - min) / span;
      return pad + (1 - ratio) * (h - pad * 2);
    };

    const coords: Array<[number, number]> =
      vals.length === 1
        ? [
            [0, yFor(vals[0] ?? 0)],
            [w, yFor(vals[0] ?? 0)],
          ]
        : vals.map((v, i) => [(i / (vals.length - 1)) * w, yFor(v)]);

    const polyline = coords.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(" ");
    const areaPath =
      `M 0,${h.toFixed(1)} ` +
      coords.map(([x, y]) => `L ${x.toFixed(1)},${y.toFixed(1)}`).join(" ") +
      ` L ${w.toFixed(1)},${h.toFixed(1)} Z`;

    return { polyline, areaPath };
  });

  return (
    <svg
      viewBox={`0 0 ${width()} ${height()}`}
      preserveAspectRatio="none"
      aria-hidden="true"
      class={cn("block h-9 w-full overflow-visible", props.class)}
    >
      <Show when={showFill()}>
        <path d={geometry().areaPath} fill={color()} fill-opacity="0.14" stroke="none" />
      </Show>
      <polyline
        points={geometry().polyline}
        fill="none"
        stroke={color()}
        stroke-width="1.75"
        stroke-linecap="round"
        stroke-linejoin="round"
        vector-effect="non-scaling-stroke"
      />
    </svg>
  );
}

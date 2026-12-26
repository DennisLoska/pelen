import { createMemo, Index, Show, splitProps, type JSX } from "solid-js";
import { formatPercent, formatTempC, type SystemSnapshot } from "../../system/index.js";
import { cn } from "../cn.js";
import { usePelenUi } from "../i18n/index.js";
import { IconCpu } from "../icons.js";
import { Badge } from "../primitives/badge.js";
import { Skeleton } from "../primitives/skeleton.js";
import type { SystemTelemetryController } from "./create-system-telemetry.js";
import {
  clampPercent,
  HardwareCard,
  resolveThresholdTone,
  Sparkline,
  toneBarClass,
  toneTextClass,
} from "./hardware-card.js";

/** Props for {@link CpuCard}. */
export interface CpuCardProps {
  /** Reactive telemetry controller returned by {@link createSystemTelemetry}. */
  telemetry?: SystemTelemetryController;
  /** Direct {@link SystemSnapshot} (takes precedence over `telemetry`). */
  snapshot?: SystemSnapshot;
  /** Optional historical snapshots for the sparkline. */
  history?: readonly SystemSnapshot[];
  /** Card title. @default "CPU" */
  title?: string;
  /** Additional classes merged onto the card container. */
  class?: string;
}

/**
 * Renders a CPU telemetry card showing aggregate usage, sparkline, per-core bars, load average, model, and temperature.
 *
 * @remarks Reads `snapshot` (or `telemetry.snapshot()`) and draws the sparkline from `history` (or `telemetry.history()`).
 * @example
 * ```tsx
 * import { CpuCard, createSystemTelemetry } from "@pelen/kit/ui";
 *
 * function Panel() {
 *   const telemetry = createSystemTelemetry({ endpoint: "https://example.com/api/system" });
 *   return <CpuCard telemetry={telemetry} />;
 * }
 * ```
 */
export function CpuCard(props: CpuCardProps): JSX.Element {
  const ui = usePelenUi();
  const t = () => ui.messages().system;
  const [local] = splitProps(props, ["telemetry", "snapshot", "history", "title", "class"]);
  const snap = createMemo(() => local.snapshot ?? local.telemetry?.snapshot());
  const series = createMemo(() => {
    const hist = local.history ?? local.telemetry?.history() ?? [];
    if (hist.length > 0) return hist.map((s) => s.cpu.usagePercent);
    const current = snap();
    return current ? [current.cpu.usagePercent] : [];
  });
  const tone = createMemo(() =>
    snap() ? resolveThresholdTone(snap()!.cpu.usagePercent) : "normal",
  );
  const hasTemp = createMemo(() => snap()?.cpu.temperatureC !== undefined);

  return (
    <HardwareCard
      title={local.title ?? t().cpu}
      subtitle={snap()?.cpu.model}
      icon={<IconCpu size={15} />}
      badge={
        hasTemp() ? (
          <Badge
            variant={
              tone() === "critical"
                ? "destructive"
                : tone() === "warning"
                  ? "warning"
                  : "secondary"
            }
            class="font-mono tabular-nums"
          >
            <span class="inline-block min-w-[5.5ch] text-right">
              {formatTempC(snap()!.cpu.temperatureC!)}
            </span>
          </Badge>
        ) : undefined
      }
      tone={tone()}
      class={local.class}
    >
      <Show
        when={snap()}
        fallback={
          <div class="flex flex-col gap-2">
            <Skeleton class="h-7 w-20" />
            <Skeleton class="h-9 w-full" />
            <Skeleton class="h-10 w-full" />
          </div>
        }
      >
        {(s) => (
          <>
            <div class="flex items-baseline justify-between gap-2">
              <span class={cn("font-mono text-2xl font-semibold tabular-nums", toneTextClass(tone()))}>
                {formatPercent(s().cpu.usagePercent)}
              </span>
              <span class="font-mono text-xs text-muted-foreground tabular-nums">
                {t().cores(s().cpu.cores.length)}
              </span>
            </div>

            <Sparkline values={series()} color="var(--chart-0)" />

            <Show when={s().cpu.cores.length > 0}>
              <div
                class="flex h-10 items-end gap-1 rounded-md bg-muted/40 p-1.5"
                aria-hidden="true"
              >
                <Index each={s().cpu.cores}>
                  {(coreVal) => {
                    const pct = () => clampPercent(coreVal(), 4, 100);
                    const coreTone = () => resolveThresholdTone(coreVal());
                    return (
                      <div class="flex h-full flex-1 items-end">
                        <div
                          class={cn("w-full rounded-xs transition-all", toneBarClass(coreTone(), "bg-[var(--chart-0)]"))}
                          style={{ height: `${pct()}%` }}
                        />
                      </div>
                    );
                  }}
                </Index>
              </div>
            </Show>

            <div class="flex flex-wrap items-center justify-between gap-2 border-t border-border/60 pt-2 text-xs text-muted-foreground">
              <span>{t().loadAvg}</span>
              <span class="font-mono tabular-nums text-foreground">
                {s()
                  .cpu.loadAvg.map((v) => v.toFixed(2))
                  .join(" · ")}
              </span>
            </div>
          </>
        )}
      </Show>
    </HardwareCard>
  );
}

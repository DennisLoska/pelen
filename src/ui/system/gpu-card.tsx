import { createMemo, Index, Show, splitProps, type JSX } from "solid-js";
import {
  formatGib,
  formatPercent,
  formatTempC,
  type GpuTelemetry,
  type SystemSnapshot,
} from "../../system/index.js";
import { cn } from "../cn.js";
import { usePelenUi } from "../i18n/index.js";
import { IconGpu } from "../icons.js";
import { Badge } from "../primitives/badge.js";
import { Skeleton } from "../primitives/skeleton.js";
import type { SystemTelemetryController } from "./create-system-telemetry.js";
import {
  HardwareCard,
  maxHardwareTone,
  ratioPercent,
  resolveThresholdTone,
  Sparkline,
  toneBarClass,
  toneTextClass,
} from "./hardware-card.js";

/** Props for {@link GpuCard}. */
export interface GpuCardProps {
  /** Reactive telemetry controller returned by {@link createSystemTelemetry}. */
  telemetry?: SystemTelemetryController;
  /** Direct {@link SystemSnapshot} (takes precedence over `telemetry`). */
  snapshot?: SystemSnapshot;
  /** Optional historical snapshots for per-GPU sparklines. */
  history?: readonly SystemSnapshot[];
  /** Card title. @default "GPU" */
  title?: string;
  /** Additional classes merged onto the card container. */
  class?: string;
}

function vramPercent(gpu: GpuTelemetry): number {
  return ratioPercent(gpu.vramUsedBytes, gpu.vramTotalBytes);
}

/**
 * Renders a GPU telemetry card showing per-GPU utilization, sparkline, VRAM progress, temperature, power, and fan speed.
 *
 * @example
 * ```tsx
 * import { GpuCard, createSystemTelemetry } from "@pelen/kit/ui";
 *
 * function Panel() {
 *   const telemetry = createSystemTelemetry({ endpoint: "https://example.com/api/system" });
 *   return <GpuCard telemetry={telemetry} />;
 * }
 * ```
 */
export function GpuCard(props: GpuCardProps): JSX.Element {
  const ui = usePelenUi();
  const t = () => ui.messages().system;
  const [local] = splitProps(props, ["telemetry", "snapshot", "history", "title", "class"]);
  const snap = createMemo(() => local.snapshot ?? local.telemetry?.snapshot());
  const historyList = createMemo(() => local.history ?? local.telemetry?.history() ?? []);

  const overallTone = createMemo(() => {
    const gpus = snap()?.gpus ?? [];
    return maxHardwareTone(...gpus.map((g) => resolveThresholdTone(g.utilizationPercent)));
  });

  const seriesFor = (gpu: GpuTelemetry): number[] => {
    const hist = historyList();
    if (hist.length > 0) {
      const pts = hist
        .map((s) => s.gpus.find((item) => item.index === gpu.index)?.utilizationPercent)
        .filter((v): v is number => v !== undefined);
      if (pts.length > 0) return pts;
    }
    return [gpu.utilizationPercent];
  };

  return (
    <HardwareCard
      title={local.title ?? t().gpu}
      icon={<IconGpu size={15} />}
      badge={snap() && snap()!.gpus.length > 0 ? `${snap()!.gpus.length}` : undefined}
      tone={overallTone()}
      class={local.class}
    >
      <Show
        when={snap()}
        fallback={
          <div class="flex flex-col gap-2">
            <Skeleton class="h-6 w-32" />
            <Skeleton class="h-9 w-full" />
            <Skeleton class="h-3 w-full" />
          </div>
        }
      >
        {(s) => (
          <Show
            when={s().gpus.length > 0}
            fallback={
              <p class="rounded-md border border-dashed border-border px-3 py-4 text-center text-xs text-muted-foreground">
                {t().noGpuDetected}
              </p>
            }
          >
            <div class="flex flex-col gap-4">
              <Index each={s().gpus}>
                {(gpu) => {
                  const utilTone = () => resolveThresholdTone(gpu().utilizationPercent);
                  const memPct = () => Math.round(vramPercent(gpu()));
                  const memTone = () => resolveThresholdTone(memPct());
                  return (
                    <div class="flex flex-col gap-2.5 border-b border-border/60 pb-3 last:border-b-0 last:pb-0">
                      <div class="flex items-center justify-between gap-2">
                        <div class="flex min-w-0 items-center gap-1.5">
                          <span class="truncate text-sm font-medium text-foreground">{gpu().name}</span>
                          <Badge variant="outline" class="text-[10px] uppercase">
                            {gpu().vendor}
                          </Badge>
                        </div>
                        <span
                          class={cn(
                            "inline-block min-w-[6.5ch] shrink-0 text-right font-mono text-lg font-semibold tabular-nums",
                            toneTextClass(utilTone()),
                          )}
                        >
                          {formatPercent(gpu().utilizationPercent)}
                        </span>
                      </div>

                      <Sparkline values={seriesFor(gpu())} color="var(--chart-1)" />

                      <div class="flex flex-col gap-1">
                        <div class="flex items-center justify-between text-xs">
                          <span class="text-muted-foreground">{t().vram}</span>
                          <span class="font-mono tabular-nums text-foreground">
                            {formatGib(gpu().vramUsedBytes)} / {formatGib(gpu().vramTotalBytes)}
                          </span>
                        </div>
                        <div
                          role="progressbar"
                          aria-label={t().vramUsageAria(gpu().name)}
                          aria-valuemin={0}
                          aria-valuemax={100}
                          aria-valuenow={memPct()}
                          class="h-2 w-full overflow-hidden rounded-full bg-muted"
                        >
                          <div
                            class={cn("h-full rounded-full transition-all", toneBarClass(memTone(), "bg-[var(--chart-1)]"))}
                            style={{ width: `${memPct()}%` }}
                          />
                        </div>
                      </div>

                      <Show
                        when={
                          gpu().temperatureC !== undefined ||
                          gpu().powerWatts !== undefined ||
                          gpu().fanPercent !== undefined
                        }
                      >
                        <div class="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground font-mono tabular-nums">
                          <Show when={gpu().temperatureC !== undefined}>
                            <span class="inline-flex items-center gap-1 whitespace-nowrap">
                              <span>{t().tempPrefix}</span>
                              <span class="inline-block min-w-[5.5ch] text-right">
                                {formatTempC(gpu().temperatureC ?? 0)}
                              </span>
                            </span>
                          </Show>
                          <Show when={gpu().powerWatts !== undefined}>
                            <span class="inline-flex items-center gap-1 whitespace-nowrap">
                              <span class="inline-block min-w-[5.5ch] text-right">
                                {`${Math.round(gpu().powerWatts ?? 0)} W`}
                              </span>
                              <Show when={gpu().powerLimitWatts !== undefined}>
                                <span>{`/ ${Math.round(gpu().powerLimitWatts ?? 0)} W`}</span>
                              </Show>
                            </span>
                          </Show>
                          <Show when={gpu().fanPercent !== undefined}>
                            <span class="inline-flex items-center gap-1 whitespace-nowrap">
                              <span>{t().fanPrefix}</span>
                              <span class="inline-block min-w-[4.5ch] text-right">
                                {formatPercent(gpu().fanPercent ?? 0, 0)}
                              </span>
                            </span>
                          </Show>
                        </div>
                      </Show>
                    </div>
                  );
                }}
              </Index>
            </div>
          </Show>
        )}
      </Show>
    </HardwareCard>
  );
}

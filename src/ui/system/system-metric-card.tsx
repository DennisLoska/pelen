import { createMemo, Index, Show, splitProps, type Component, type JSX } from "solid-js";
import { Dynamic } from "solid-js/web";
import {
  formatBytesPerSec,
  formatGib,
  formatPercent,
  formatTempC,
  type GpuTelemetry,
  type SystemSnapshot,
} from "../../system/index.js";
import { cn } from "../cn.js";
import { usePelenUi } from "../i18n/index.js";
import type { PelenUiSystemMessages } from "../i18n/types.js";
import { IconCpu, IconGpu, IconHardDrive, IconMemory } from "../icons.js";
import { Badge } from "../primitives/badge.js";
import { Skeleton } from "../primitives/skeleton.js";
import type { SystemTelemetryController } from "./create-system-telemetry.js";
import {
  clampPercent,
  ratioPercent,
  resolveThresholdTone,
  Sparkline,
  toneBarClass,
  toneTextClass,
} from "./hardware-card.js";

/** One host resource shown by {@link SystemMetricCard} and {@link SystemStatusStrip}. */
export type SystemMetric = "cpu" | "gpu" | "ram" | "disk";

/** Props for {@link SystemMetricCard}. */
export interface SystemMetricCardProps {
  /** Host resource rendered by the card. */
  metric: SystemMetric;
  /** Reactive telemetry controller returned by {@link createSystemTelemetry}. */
  telemetry?: SystemTelemetryController;
  /** Direct {@link SystemSnapshot} (takes precedence over `telemetry`). */
  snapshot?: SystemSnapshot;
  /** Historical snapshots for the sparkline; defaults to `telemetry.history()`. */
  history?: readonly SystemSnapshot[];
  /** Card title. @default the localized metric name */
  title?: string;
  /** Additional classes merged onto the card container. */
  class?: string;
}

const MIB = 1024 ** 2;

function busiestGpu(snapshot: SystemSnapshot): GpuTelemetry | undefined {
  let busiest: GpuTelemetry | undefined;
  for (const gpu of snapshot.gpus) {
    if (!busiest || clampPercent(gpu.utilizationPercent) > clampPercent(busiest.utilizationPercent)) busiest = gpu;
  }
  return busiest;
}

function fullestDisk(snapshot: SystemSnapshot) {
  let fullest: SystemSnapshot["disks"][number] | undefined;
  for (const disk of snapshot.disks) {
    if (!fullest || ratioPercent(disk.usedBytes, disk.totalBytes) > ratioPercent(fullest.usedBytes, fullest.totalBytes)) {
      fullest = disk;
    }
  }
  return fullest;
}

function diskThroughput(snapshot: SystemSnapshot): number | undefined {
  let total: number | undefined;
  for (const disk of snapshot.disks) {
    for (const rate of [disk.readBytesPerSec, disk.writeBytesPerSec]) {
      if (rate !== undefined) total = (total ?? 0) + rate;
    }
  }
  return total;
}

/** Everything the shared card anatomy needs from one metric. */
interface MetricReading {
  headline: number;
  caption: JSX.Element;
  subtitle?: string;
  badge?: string;
  badgeClass?: string;
}

interface MetricDefinition {
  icon: Component<{ size?: number }>;
  color: string;
  title: (t: PelenUiSystemMessages) => string;
  empty?: (t: PelenUiSystemMessages) => string;
  /** `undefined` when the host reports nothing for this metric. */
  read: (snapshot: SystemSnapshot, t: PelenUiSystemMessages) => MetricReading | undefined;
  /** One sparkline point per snapshot. */
  sample: (snapshot: SystemSnapshot) => number | undefined;
  /** Upper bound of the sparkline; percentages use `100`. */
  sampleMax?: (values: readonly number[]) => number;
  details: Component<{ snapshot: SystemSnapshot }>;
}

function CpuDetails(props: { snapshot: SystemSnapshot }): JSX.Element {
  const ui = usePelenUi();
  return (
    <>
      <Show when={props.snapshot.cpu.cores.length > 0}>
        <div class="flex h-10 items-end gap-1 rounded-md bg-muted/40 p-1.5" aria-hidden="true">
          <Index each={props.snapshot.cpu.cores}>
            {(core) => (
              <div class="flex h-full flex-1 items-end">
                <div
                  class={cn("w-full rounded-xs transition-all", toneBarClass(resolveThresholdTone(core()), "bg-[var(--chart-0)]"))}
                  style={{ height: `${clampPercent(core(), 4, 100)}%` }}
                />
              </div>
            )}
          </Index>
        </div>
      </Show>
      <div class="flex flex-wrap items-center justify-between gap-2 border-t border-border/60 pt-2 text-xs text-muted-foreground">
        <span>{ui.messages().system.loadAvg}</span>
        <span class="font-mono tabular-nums text-foreground">
          {props.snapshot.cpu.loadAvg.map((v) => v.toFixed(2)).join(" · ")}
        </span>
      </div>
    </>
  );
}

function GpuDetails(props: { snapshot: SystemSnapshot }): JSX.Element {
  const ui = usePelenUi();
  const t = () => ui.messages().system;
  // With one GPU the card header already carries its name, utilization and temperature.
  const several = () => props.snapshot.gpus.length > 1;
  return (
    <div class="flex flex-col gap-3">
      <Index each={props.snapshot.gpus}>
        {(gpu) => {
          const memPct = () => Math.round(ratioPercent(gpu().vramUsedBytes, gpu().vramTotalBytes));
          const temperature = () => (several() ? gpu().temperatureC : undefined);
          return (
            <div class="flex flex-col gap-1.5 border-b border-border/60 pb-3 last:border-b-0 last:pb-0">
              <Show when={several()}>
                <div class="flex items-center justify-between gap-2">
                  <div class="flex min-w-0 items-center gap-1.5">
                    <span class="truncate text-sm font-medium text-foreground">{gpu().name}</span>
                    <Badge variant="outline" class="text-[10px] uppercase">
                      {gpu().vendor}
                    </Badge>
                  </div>
                  <span
                    class={cn(
                      "inline-block min-w-[6.5ch] shrink-0 text-right font-mono text-sm font-semibold tabular-nums",
                      toneTextClass(resolveThresholdTone(gpu().utilizationPercent)),
                    )}
                  >
                    {formatPercent(gpu().utilizationPercent)}
                  </span>
                </div>
              </Show>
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
                  class={cn("h-full rounded-full transition-all", toneBarClass(resolveThresholdTone(memPct()), "bg-[var(--chart-1)]"))}
                  style={{ width: `${memPct()}%` }}
                />
              </div>
              <Show when={temperature() !== undefined || gpu().powerWatts !== undefined || gpu().fanPercent !== undefined}>
                <div class="flex flex-wrap items-center gap-x-3 gap-y-1 font-mono text-xs tabular-nums text-muted-foreground">
                  <Show when={temperature() !== undefined}>
                    <span class="inline-flex items-center gap-1 whitespace-nowrap">
                      <span>{t().tempPrefix}</span>
                      <span class="inline-block min-w-[5.5ch] text-right">{formatTempC(temperature() ?? 0)}</span>
                    </span>
                  </Show>
                  <Show when={gpu().powerWatts !== undefined}>
                    <span class="inline-flex items-center gap-1 whitespace-nowrap">
                      <span class="inline-block min-w-[5.5ch] text-right">{`${Math.round(gpu().powerWatts ?? 0)} W`}</span>
                      <Show when={gpu().powerLimitWatts !== undefined}>
                        <span>{`/ ${Math.round(gpu().powerLimitWatts ?? 0)} W`}</span>
                      </Show>
                    </span>
                  </Show>
                  <Show when={gpu().fanPercent !== undefined}>
                    <span class="inline-flex items-center gap-1 whitespace-nowrap">
                      <span>{t().fanPrefix}</span>
                      <span class="inline-block min-w-[4.5ch] text-right">{formatPercent(gpu().fanPercent ?? 0, 0)}</span>
                    </span>
                  </Show>
                </div>
              </Show>
            </div>
          );
        }}
      </Index>
    </div>
  );
}

function RamDetails(props: { snapshot: SystemSnapshot }): JSX.Element {
  const ui = usePelenUi();
  const t = () => ui.messages().system;
  const memory = () => props.snapshot.memory;
  const used = () => ratioPercent(memory().usedBytes, memory().totalBytes);
  const cached = () =>
    Math.min(Math.max(0, 100 - used()), ratioPercent(memory().cachedBytes, memory().totalBytes));
  const swap = () => ratioPercent(memory().swapUsedBytes, memory().swapTotalBytes);
  return (
    <>
      <div class="flex flex-col gap-1.5">
        <div
          role="progressbar"
          aria-label={t().memoryUsageAria}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={Math.round(used())}
          class="flex h-2.5 w-full overflow-hidden rounded-full bg-muted"
        >
          <div
            class={cn("h-full transition-all", toneBarClass(resolveThresholdTone(used()), "bg-[var(--chart-2)]"))}
            style={{ width: `${used().toFixed(1)}%` }}
          />
          <Show when={cached() > 0}>
            <div class="h-full bg-[var(--chart-3)] opacity-65 transition-all" style={{ width: `${cached().toFixed(1)}%` }} />
          </Show>
        </div>
        <p class="flex flex-wrap items-center gap-x-3 gap-y-1 font-mono text-xs tabular-nums text-muted-foreground">
          <span class="inline-flex items-center gap-1 whitespace-nowrap">
            <span>{t().cached}</span>
            <span class="inline-block min-w-[9.5ch] text-right">{formatGib(memory().cachedBytes)}</span>
          </span>
          <span class="inline-flex items-center gap-1 whitespace-nowrap">
            <span>{t().free}</span>
            <span class="inline-block min-w-[9.5ch] text-right">{formatGib(memory().freeBytes)}</span>
          </span>
        </p>
      </div>
      <Show when={memory().swapTotalBytes > 0}>
        <div class="flex flex-col gap-1 border-t border-border/60 pt-2">
          <div class="flex items-center justify-between text-xs">
            <span class="text-muted-foreground">{t().swap}</span>
            <span class="font-mono tabular-nums text-foreground">
              {formatGib(memory().swapUsedBytes)} / {formatGib(memory().swapTotalBytes)}
            </span>
          </div>
          <div
            role="progressbar"
            aria-label={t().swapUsageAria}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={Math.round(swap())}
            class="h-1.5 w-full overflow-hidden rounded-full bg-muted"
          >
            <div class="h-full rounded-full bg-[var(--chart-4)] transition-all" style={{ width: `${swap().toFixed(1)}%` }} />
          </div>
        </div>
      </Show>
    </>
  );
}

function DiskDetails(props: { snapshot: SystemSnapshot }): JSX.Element {
  const ui = usePelenUi();
  const t = () => ui.messages().system;
  return (
    <>
      <Show when={diskThroughput(props.snapshot) !== undefined}>
        <div class="flex items-center justify-between gap-2 text-xs">
          <span class="text-muted-foreground">{t().throughput}</span>
          <span class="inline-block min-w-[11.5ch] text-right font-mono tabular-nums text-foreground">
            {formatBytesPerSec(diskThroughput(props.snapshot) ?? 0)}
          </span>
        </div>
      </Show>
      <div class="flex flex-col gap-3 border-t border-border/60 pt-2">
        <Index each={props.snapshot.disks}>
          {(disk) => {
            const pct = () => Math.round(ratioPercent(disk().usedBytes, disk().totalBytes));
            return (
              <div class="flex flex-col gap-1.5 border-b border-border/60 pb-3 last:border-b-0 last:pb-0">
                <div class="flex items-baseline justify-between gap-2">
                  <div class="flex min-w-0 items-center gap-1.5">
                    <span class="truncate font-mono text-xs font-semibold text-foreground">{disk().mount}</span>
                    <Show when={disk().fsType}>
                      {(fs) => <span class="text-[11px] text-muted-foreground">{fs()}</span>}
                    </Show>
                  </div>
                  <span class="shrink-0 font-mono text-xs tabular-nums text-muted-foreground">
                    {formatGib(disk().usedBytes)} / {formatGib(disk().totalBytes)}{" "}
                    <span class="inline-block min-w-[6.5ch] text-right text-foreground">
                      ({formatPercent(pct(), 0)})
                    </span>
                  </span>
                </div>
                <div
                  role="progressbar"
                  aria-label={t().diskUsageAria(disk().mount)}
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-valuenow={pct()}
                  class="h-2 w-full overflow-hidden rounded-full bg-muted"
                >
                  <div
                    class={cn("h-full rounded-full transition-all", toneBarClass(resolveThresholdTone(pct()), "bg-[var(--chart-3)]"))}
                    style={{ width: `${pct()}%` }}
                  />
                </div>
                <Show when={disk().readBytesPerSec !== undefined || disk().writeBytesPerSec !== undefined || disk().iops !== undefined}>
                  <div class="flex flex-wrap items-center gap-1.5 pt-0.5">
                    <Show when={disk().readBytesPerSec !== undefined}>
                      <Badge variant="outline" class="font-mono text-[11px] tabular-nums">
                        <span>{t().readPrefix}</span>
                        <span class="inline-block min-w-[11.5ch] text-right">
                          {formatBytesPerSec(disk().readBytesPerSec ?? 0)}
                        </span>
                      </Badge>
                    </Show>
                    <Show when={disk().writeBytesPerSec !== undefined}>
                      <Badge variant="outline" class="font-mono text-[11px] tabular-nums">
                        <span>{t().writePrefix}</span>
                        <span class="inline-block min-w-[11.5ch] text-right">
                          {formatBytesPerSec(disk().writeBytesPerSec ?? 0)}
                        </span>
                      </Badge>
                    </Show>
                    <Show when={disk().iops !== undefined}>
                      <Badge variant="secondary" class="font-mono text-[11px] tabular-nums">
                        <span class="inline-block min-w-[5.5ch] text-right">{Math.round(disk().iops ?? 0)}</span>
                        <span>IOPS</span>
                      </Badge>
                    </Show>
                  </div>
                </Show>
              </div>
            );
          }}
        </Index>
      </div>
    </>
  );
}

/** A changing temperature reserves its width so the card header does not jitter. */
const temperature = (value: number | undefined) =>
  value === undefined ? {} : { badge: formatTempC(value), badgeClass: "min-w-[5.5ch] text-right" };

const METRICS: Record<SystemMetric, MetricDefinition> = {
  cpu: {
    icon: IconCpu,
    color: "var(--chart-0)",
    title: (t) => t.cpu,
    read: ({ cpu }, t) => ({
      headline: cpu.usagePercent,
      caption: t.cores(cpu.cores.length),
      ...(cpu.model ? { subtitle: cpu.model } : {}),
      ...temperature(cpu.temperatureC),
    }),
    sample: (s) => s.cpu.usagePercent,
    details: CpuDetails,
  },
  gpu: {
    icon: IconGpu,
    color: "var(--chart-1)",
    title: (t) => t.gpu,
    empty: (t) => t.noGpuDetected,
    read: (s) => {
      const gpu = busiestGpu(s);
      if (!gpu) return undefined;
      const hottest = s.gpus.map((g) => g.temperatureC).filter((v): v is number => v !== undefined);
      return {
        headline: gpu.utilizationPercent,
        caption: <span class="uppercase">{gpu.vendor}</span>,
        subtitle: gpu.name,
        ...temperature(hottest.length > 0 ? Math.max(...hottest) : undefined),
      };
    },
    sample: (s) => busiestGpu(s)?.utilizationPercent,
    details: GpuDetails,
  },
  ram: {
    icon: IconMemory,
    color: "var(--chart-2)",
    title: (t) => t.memoryTitle,
    read: ({ memory }) => ({
      headline: ratioPercent(memory.usedBytes, memory.totalBytes),
      caption: (
        <span class="inline-flex gap-1 whitespace-nowrap">
          <span class="inline-block min-w-[9.5ch] text-right">{formatGib(memory.usedBytes)}</span>
          <span class="inline-block min-w-[11.5ch] text-left">{`/ ${formatGib(memory.totalBytes)}`}</span>
        </span>
      ),
    }),
    sample: (s) => ratioPercent(s.memory.usedBytes, s.memory.totalBytes),
    details: RamDetails,
  },
  disk: {
    icon: IconHardDrive,
    color: "var(--chart-3)",
    title: (t) => t.storageTitle,
    empty: (t) => t.noStorageMounts,
    read: (s) => {
      const disk = fullestDisk(s);
      if (!disk) return undefined;
      return {
        headline: ratioPercent(disk.usedBytes, disk.totalBytes),
        caption: disk.mount,
        ...(s.disks.length > 1 ? { badge: String(s.disks.length) } : {}),
      };
    },
    sample: diskThroughput,
    // A floor of 1 MiB/s keeps an idle disk on the baseline.
    sampleMax: (values) => Math.max(MIB, ...values),
    details: DiskDetails,
  },
};

/**
 * Renders one host resource as a card with a headline percentage, status badge, threshold tone,
 * sparkline and per-device details.
 *
 * @remarks The `disk` card headlines the fullest mount and plots total read and write throughput.
 * The `gpu` card headlines the busiest GPU and lists every GPU.
 * @example
 * ```tsx
 * import { createSystemTelemetry, SystemMetricCard } from "@pelen/kit/ui";
 *
 * function Panel() {
 *   const telemetry = createSystemTelemetry({ endpoint: "https://example.com/api/system" });
 *   return (
 *     <>
 *       <SystemMetricCard metric="cpu" telemetry={telemetry} />
 *       <SystemMetricCard metric="ram" telemetry={telemetry} />
 *     </>
 *   );
 * }
 * ```
 */
export function SystemMetricCard(props: SystemMetricCardProps): JSX.Element {
  const ui = usePelenUi();
  const t = () => ui.messages().system;
  const [local] = splitProps(props, ["metric", "telemetry", "snapshot", "history", "title", "class"]);
  const definition = () => METRICS[local.metric];
  const snap = createMemo(() => local.snapshot ?? local.telemetry?.snapshot());
  const reading = createMemo(() => {
    const s = snap();
    return s ? definition().read(s, t()) : undefined;
  });
  const series = createMemo(() => {
    const history = local.history ?? local.telemetry?.history() ?? [];
    const current = snap();
    const source = history.length > 0 ? history : current ? [current] : [];
    return source.map(definition().sample).filter((v): v is number => v !== undefined);
  });
  const tone = createMemo(() => resolveThresholdTone(reading()?.headline ?? 0));

  return (
    <section
      data-system-metric={local.metric}
      data-tone={tone()}
      class={cn(
        "flex flex-col gap-3 rounded-lg border border-border bg-card p-4 text-card-foreground shadow-sm",
        tone() === "critical" && "border-destructive/50",
        tone() === "warning" && "border-warning/50",
        local.class,
      )}
    >
      <div class="flex items-start justify-between gap-2">
        <div class="flex min-w-0 items-center gap-2">
          <span class="flex size-7 shrink-0 items-center justify-center rounded-md bg-muted text-muted-foreground" aria-hidden="true">
            <Dynamic component={definition().icon} size={15} />
          </span>
          <div class="min-w-0">
            <h3 class="truncate text-sm font-semibold text-foreground">{local.title ?? definition().title(t())}</h3>
            <Show when={reading()?.subtitle}>
              {(subtitle) => <p class="truncate text-xs text-muted-foreground">{subtitle()}</p>}
            </Show>
          </div>
        </div>
        <Show when={reading()?.badge}>
          {(badge) => (
            <Badge
              variant={tone() === "critical" ? "destructive" : tone() === "warning" ? "warning" : "secondary"}
              class="shrink-0 font-mono tabular-nums"
            >
              <span data-slot="badge" class={cn("inline-block", reading()?.badgeClass)}>{badge()}</span>
            </Badge>
          )}
        </Show>
      </div>
      <Show
        when={snap()}
        fallback={
          <div class="flex flex-col gap-2">
            <Skeleton class="h-7 w-20" />
            <Skeleton class="h-9 w-full" />
            <Skeleton class="h-3 w-full" />
          </div>
        }
      >
        {(s) => (
          <Show
            when={reading()}
            fallback={
              <p class="rounded-md border border-dashed border-border px-3 py-4 text-center text-xs text-muted-foreground">
                {definition().empty?.(t())}
              </p>
            }
          >
            {(metric) => (
              <>
                <div class="flex flex-wrap items-baseline justify-between gap-x-2">
                  <span
                    data-slot="headline"
                    class={cn("inline-block min-w-[6.5ch] font-mono text-2xl font-semibold tabular-nums", toneTextClass(tone()))}
                  >
                    {formatPercent(metric().headline)}
                  </span>
                  <span data-slot="caption" class="min-w-0 truncate font-mono text-xs tabular-nums text-muted-foreground">
                    {metric().caption}
                  </span>
                </div>
                <Show when={series().length > 0}>
                  <Sparkline values={series()} max={definition().sampleMax?.(series()) ?? 100} color={definition().color} />
                </Show>
                <Dynamic component={definition().details} snapshot={s()} />
              </>
            )}
          </Show>
        )}
      </Show>
    </section>
  );
}

import { createMemo, Show, splitProps, type JSX } from "solid-js";
import {
  formatBytesPerSec,
  formatGib,
  formatPercent,
  formatTempC,
  type SystemSnapshot,
} from "../../system/index.js";
import { cn } from "../cn.js";
import { usePelenUi } from "../i18n/index.js";
import { IconCpu, IconGpu, IconHardDrive, IconMemory } from "../icons.js";
import { Skeleton } from "../primitives/skeleton.js";
import type { SystemTelemetryController } from "./create-system-telemetry.js";
import {
  maxHardwareTone,
  ratioPercent,
  resolveThresholdTone,
  toneTextClass,
  type HardwareTone,
} from "./hardware-card.js";

/** Display density of {@link SystemStatusStrip}. */
export type SystemStatusStripVariant = "compact" | "bar";

/** Props for {@link SystemStatusStrip}. */
export interface SystemStatusStripProps {
  /** Reactive telemetry controller returned by {@link createSystemTelemetry}. */
  telemetry?: SystemTelemetryController;
  /** Direct {@link SystemSnapshot} (takes precedence over `telemetry` when provided). */
  snapshot?: SystemSnapshot;
  /** Visual presentation: full horizontal `"bar"` or dense `"compact"` strip. @default "bar" */
  variant?: SystemStatusStripVariant;
  /** Optional click handler; renders an accessible native `<button>` when provided. */
  onClick?: JSX.EventHandlerUnion<HTMLButtonElement, MouseEvent>;
  /** Additional classes merged onto the outer strip container. */
  class?: string;
}

/**
 * Renders a live compact or full-bar hardware telemetry strip showing CPU, RAM, optional GPU, and Disk I/O.
 *
 * @example
 * ```tsx
 * import { createSystemTelemetry, SystemStatusStrip } from "@pelen/kit/ui";
 *
 * function StatusBar(props: { onOpenDetails: () => void }) {
 *   const telemetry = createSystemTelemetry({ sseEndpoint: "https://example.com/api/system/stream" });
 *   return <SystemStatusStrip telemetry={telemetry} variant="compact" onClick={props.onOpenDetails} />;
 * }
 * ```
 */
export function SystemStatusStrip(props: SystemStatusStripProps): JSX.Element {
  const ui = usePelenUi();
  const t = () => ui.messages().system;
  const [local] = splitProps(props, ["telemetry", "snapshot", "variant", "onClick", "class"]);
  const variant = () => local.variant ?? "bar";
  const snap = createMemo(() => local.snapshot ?? local.telemetry?.snapshot());

  const metrics = createMemo(() => {
    const s = snap();
    if (!s) return undefined;
    const cpuPct = s.cpu.usagePercent;
    const ramPct = ratioPercent(s.memory.usedBytes, s.memory.totalBytes);
    const primaryGpu = s.gpus[0];
    const cpuTone = resolveThresholdTone(cpuPct);
    const ramTone = resolveThresholdTone(ramPct);
    const gpuTone: HardwareTone = primaryGpu
      ? resolveThresholdTone(primaryGpu.utilizationPercent)
      : "normal";

    let totalRead = 0;
    let totalWrite = 0;
    let hasDiskIo = false;
    for (const disk of s.disks) {
      if (disk.readBytesPerSec !== undefined) {
        totalRead += disk.readBytesPerSec;
        hasDiskIo = true;
      }
      if (disk.writeBytesPerSec !== undefined) {
        totalWrite += disk.writeBytesPerSec;
        hasDiskIo = true;
      }
    }

    return {
      snap: s,
      cpuPct,
      cpuTone,
      ramTone,
      primaryGpu,
      gpuTone,
      overallTone: maxHardwareTone(cpuTone, ramTone, gpuTone),
      diskIoBytesPerSec: totalRead + totalWrite,
      hasDiskIo,
    };
  });

  const stripClasses = () => {
    const tone = metrics()?.overallTone ?? "normal";
    return cn(
      variant() === "compact"
        ? "inline-flex flex-wrap items-center gap-x-3 gap-y-1 rounded-md border border-border bg-card/90 px-2.5 py-1 text-xs text-card-foreground"
        : "flex w-full flex-wrap items-center gap-x-4 gap-y-1.5 rounded-lg border border-border bg-card px-3 py-2 text-xs text-card-foreground shadow-xs",
      tone === "critical" && "border-destructive/50 bg-destructive/5",
      tone === "warning" && "border-warning/50 bg-warning/5",
      local.onClick &&
        "cursor-pointer text-left transition-colors hover:bg-muted/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
      local.class,
    );
  };

  const renderBody = (): JSX.Element => (
    <Show
      when={metrics()}
      fallback={
        <div class="flex items-center gap-3">
          <Skeleton class="h-3.5 w-14" />
          <Skeleton class="h-3.5 w-16" />
          <Skeleton class="h-3.5 w-14" />
        </div>
      }
    >
      {(m) => (
        <>
          <span
            data-metric="cpu"
            data-tone={m().cpuTone}
            class="inline-flex items-center gap-1.5 whitespace-nowrap"
          >
            <IconCpu size={13} class="shrink-0 text-muted-foreground" />
            <span class="text-muted-foreground">{t().cpu}</span>
            <span
              class={cn(
                "inline-block min-w-[6.5ch] text-right font-mono font-medium tabular-nums",
                toneTextClass(m().cpuTone),
              )}
            >
              {formatPercent(m().cpuPct)}
            </span>
          </span>

          <span
            data-metric="ram"
            data-tone={m().ramTone}
            class="inline-flex items-center gap-1.5 whitespace-nowrap"
          >
            <IconMemory size={13} class="shrink-0 text-muted-foreground" />
            <span class="text-muted-foreground">{t().ram}</span>
            <span
              class={cn(
                "inline-block min-w-[9.5ch] text-right font-mono font-medium tabular-nums",
                toneTextClass(m().ramTone),
              )}
            >
              {formatGib(m().snap.memory.usedBytes)}
            </span>
            <Show when={variant() === "bar"}>
              <span class="inline-block min-w-[11.5ch] text-left font-mono text-muted-foreground tabular-nums">
                / {formatGib(m().snap.memory.totalBytes)}
              </span>
            </Show>
          </span>

          <Show when={m().primaryGpu}>
            {(gpu) => (
              <span
                data-metric="gpu"
                data-tone={m().gpuTone}
                class="inline-flex items-center gap-1.5 whitespace-nowrap"
              >
                <IconGpu size={13} class="shrink-0 text-muted-foreground" />
                <span class="text-muted-foreground">{t().gpu}</span>
                <span
                  class={cn(
                    "inline-block min-w-[6.5ch] text-right font-mono font-medium tabular-nums",
                    toneTextClass(m().gpuTone),
                  )}
                >
                  {formatPercent(gpu().utilizationPercent)}
                </span>
                <Show when={gpu().temperatureC !== undefined}>
                  <span class="inline-block min-w-[5.5ch] text-right font-mono text-muted-foreground tabular-nums">
                    {formatTempC(gpu().temperatureC!)}
                  </span>
                </Show>
              </span>
            )}
          </Show>

          <Show when={m().hasDiskIo}>
            <span data-metric="disk" class="inline-flex items-center gap-1.5 whitespace-nowrap">
              <IconHardDrive size={13} class="shrink-0 text-muted-foreground" />
              <span class="text-muted-foreground">{t().disk}</span>
              <span class="inline-block min-w-[11.5ch] text-right font-mono font-medium tabular-nums text-foreground">
                {formatBytesPerSec(m().diskIoBytesPerSec)}
              </span>
            </span>
          </Show>
        </>
      )}
    </Show>
  );

  return (
    <Show
      when={local.onClick}
      fallback={
        <div
          data-variant={variant()}
          data-tone={metrics()?.overallTone ?? "normal"}
          class={stripClasses()}
        >
          {renderBody()}
        </div>
      }
    >
      <button
        type="button"
        aria-label={!metrics() ? t().loadingTelemetry : undefined}
        data-variant={variant()}
        data-tone={metrics()?.overallTone ?? "normal"}
        class={stripClasses()}
        onClick={(e) => {
          const handler = local.onClick;
          if (typeof handler === "function") {
            handler(e);
          } else if (Array.isArray(handler)) {
            handler[0](handler[1], e);
          }
        }}
      >
        {renderBody()}
      </button>
    </Show>
  );
}

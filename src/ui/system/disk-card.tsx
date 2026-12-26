import { createMemo, Index, Show, splitProps, type JSX } from "solid-js";
import {
  formatBytesPerSec,
  formatGib,
  formatPercent,
  type DiskTelemetry,
  type SystemSnapshot,
} from "../../system/index.js";
import { cn } from "../cn.js";
import { usePelenUi } from "../i18n/index.js";
import { IconHardDrive } from "../icons.js";
import { Badge } from "../primitives/badge.js";
import { Skeleton } from "../primitives/skeleton.js";
import type { SystemTelemetryController } from "./create-system-telemetry.js";
import {
  HardwareCard,
  maxHardwareTone,
  ratioPercent,
  resolveThresholdTone,
  toneBarClass,
} from "./hardware-card.js";

/** Props for {@link DiskCard}. */
export interface DiskCardProps {
  /** Reactive telemetry controller returned by {@link createSystemTelemetry}. */
  telemetry?: SystemTelemetryController;
  /** Direct {@link SystemSnapshot} (takes precedence over `telemetry`). */
  snapshot?: SystemSnapshot;
  /** Card title. @default "Storage" */
  title?: string;
  /** Additional classes merged onto the card container. */
  class?: string;
}

function diskUsedPercent(disk: DiskTelemetry): number {
  return ratioPercent(disk.usedBytes, disk.totalBytes);
}

/**
 * Renders a storage telemetry card with per-mount capacity bars, read/write throughput, and IOPS badges.
 *
 * @example
 * ```tsx
 * import { DiskCard, createSystemTelemetry } from "@pelen/kit/ui";
 *
 * function Panel() {
 *   const telemetry = createSystemTelemetry({ endpoint: "https://example.com/api/system" });
 *   return <DiskCard telemetry={telemetry} />;
 * }
 * ```
 */
export function DiskCard(props: DiskCardProps): JSX.Element {
  const ui = usePelenUi();
  const t = () => ui.messages().system;
  const [local] = splitProps(props, ["telemetry", "snapshot", "title", "class"]);
  const snap = createMemo(() => local.snapshot ?? local.telemetry?.snapshot());

  const overallTone = createMemo(() => {
    const disks = snap()?.disks ?? [];
    return maxHardwareTone(...disks.map((d) => resolveThresholdTone(diskUsedPercent(d))));
  });

  return (
    <HardwareCard
      title={local.title ?? t().storageTitle}
      icon={<IconHardDrive size={15} />}
      badge={snap() && snap()!.disks.length > 0 ? `${snap()!.disks.length}` : undefined}
      tone={overallTone()}
      class={local.class}
    >
      <Show
        when={snap()}
        fallback={
          <div class="flex flex-col gap-2">
            <Skeleton class="h-4 w-24" />
            <Skeleton class="h-2.5 w-full" />
            <Skeleton class="h-4 w-32" />
          </div>
        }
      >
        {(s) => (
          <Show
            when={s().disks.length > 0}
            fallback={
              <p class="rounded-md border border-dashed border-border px-3 py-4 text-center text-xs text-muted-foreground">
                {t().noStorageMounts}
              </p>
            }
          >
            <div class="flex flex-col gap-3.5">
              <Index each={s().disks}>
                {(disk) => {
                  const pct = () => Math.round(diskUsedPercent(disk()));
                  const barTone = () => resolveThresholdTone(pct());
                  return (
                    <div class="flex flex-col gap-1.5 border-b border-border/60 pb-3 last:border-b-0 last:pb-0">
                      <div class="flex items-baseline justify-between gap-2">
                        <div class="flex min-w-0 items-center gap-1.5">
                          <span class="truncate font-mono text-xs font-semibold text-foreground">
                            {disk().mount}
                          </span>
                          <Show when={disk().fsType}>
                            {(fs) => (
                              <span class="text-[11px] text-muted-foreground">{fs()}</span>
                            )}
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
                          class={cn(
                            "h-full rounded-full transition-all",
                            toneBarClass(barTone(), "bg-[var(--chart-3)]"),
                          )}
                          style={{ width: `${pct()}%` }}
                        />
                      </div>

                      <Show
                        when={
                          disk().readBytesPerSec !== undefined ||
                          disk().writeBytesPerSec !== undefined ||
                          disk().iops !== undefined
                        }
                      >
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
                              <span class="inline-block min-w-[5.5ch] text-right">
                                {Math.round(disk().iops ?? 0)}
                              </span>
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
          </Show>
        )}
      </Show>
    </HardwareCard>
  );
}

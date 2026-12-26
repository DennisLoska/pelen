import { createMemo, Show, splitProps, type JSX } from "solid-js";
import { formatGib, formatPercent, type SystemSnapshot } from "../../system/index.js";
import { cn } from "../cn.js";
import { usePelenUi } from "../i18n/index.js";
import { IconMemory } from "../icons.js";
import { Badge } from "../primitives/badge.js";
import { Skeleton } from "../primitives/skeleton.js";
import type { SystemTelemetryController } from "./create-system-telemetry.js";
import {
  HardwareCard,
  ratioPercent,
  resolveThresholdTone,
  Sparkline,
  toneBarClass,
  toneTextClass,
} from "./hardware-card.js";

/** Props for {@link RamCard}. */
export interface RamCardProps {
  /** Reactive telemetry controller returned by {@link createSystemTelemetry}. */
  telemetry?: SystemTelemetryController;
  /** Direct {@link SystemSnapshot} (takes precedence over `telemetry`). */
  snapshot?: SystemSnapshot;
  /** Optional historical snapshots for the RAM usage sparkline. */
  history?: readonly SystemSnapshot[];
  /** Card title. @default "Memory" */
  title?: string;
  /** Additional classes merged onto the card container. */
  class?: string;
}

function pctOf(part: number, total: number): number {
  return ratioPercent(part, total);
}

/**
 * Renders a memory telemetry card displaying used/cached/swap breakdown, stacked bar, GiB readouts, and sparkline.
 *
 * @example
 * ```tsx
 * import { RamCard, createSystemTelemetry } from "@pelen/kit/ui";
 *
 * function Panel() {
 *   const telemetry = createSystemTelemetry({ endpoint: "https://example.com/api/system" });
 *   return <RamCard telemetry={telemetry} />;
 * }
 * ```
 */
export function RamCard(props: RamCardProps): JSX.Element {
  const ui = usePelenUi();
  const t = () => ui.messages().system;
  const [local] = splitProps(props, ["telemetry", "snapshot", "history", "title", "class"]);
  const snap = createMemo(() => local.snapshot ?? local.telemetry?.snapshot());

  const usedPercent = createMemo(() => {
    const s = snap();
    return s ? pctOf(s.memory.usedBytes, s.memory.totalBytes) : 0;
  });

  const cachedPercent = createMemo(() => {
    const s = snap();
    if (!s) return 0;
    const raw = pctOf(s.memory.cachedBytes, s.memory.totalBytes);
    return Math.min(Math.max(0, 100 - usedPercent()), raw);
  });

  const swapPercent = createMemo(() => {
    const s = snap();
    return s ? pctOf(s.memory.swapUsedBytes, s.memory.swapTotalBytes) : 0;
  });

  const series = createMemo(() => {
    const hist = local.history ?? local.telemetry?.history() ?? [];
    if (hist.length > 0) return hist.map((s) => pctOf(s.memory.usedBytes, s.memory.totalBytes));
    const current = snap();
    return current ? [pctOf(current.memory.usedBytes, current.memory.totalBytes)] : [];
  });

  const tone = createMemo(() => (snap() ? resolveThresholdTone(usedPercent()) : "normal"));
  const hasSnap = createMemo(() => snap() !== undefined);

  return (
    <HardwareCard
      title={local.title ?? t().memoryTitle}
      icon={<IconMemory size={15} />}
      badge={
        hasSnap() ? (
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
            <span class="inline-block min-w-[6.5ch] text-right">
              {formatPercent(usedPercent())}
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
            <Skeleton class="h-7 w-36" />
            <Skeleton class="h-9 w-full" />
            <Skeleton class="h-3 w-full" />
          </div>
        }
      >
        {(s) => (
          <>
            <div class="flex items-baseline justify-between gap-2">
              <span class={cn("font-mono text-2xl font-semibold tabular-nums", toneTextClass(tone()))}>
                {formatPercent(usedPercent())}
              </span>
              <span class="text-xs text-muted-foreground">{t().ram}</span>
            </div>

            <Sparkline values={series()} color="var(--chart-2)" />

            <div class="flex flex-col gap-1.5">
              <div
                role="progressbar"
                aria-label={t().memoryUsageAria}
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={Math.round(usedPercent())}
                class="flex h-2.5 w-full overflow-hidden rounded-full bg-muted"
              >
                <div
                  class={cn("h-full transition-all", toneBarClass(tone(), "bg-[var(--chart-2)]"))}
                  style={{ width: `${usedPercent().toFixed(1)}%` }}
                />
                <Show when={cachedPercent() > 0}>
                  <div
                    class="h-full bg-[var(--chart-3)] opacity-65 transition-all"
                    style={{ width: `${cachedPercent().toFixed(1)}%` }}
                  />
                </Show>
              </div>

              <p class="flex flex-wrap items-center gap-x-3 gap-y-1 font-mono text-xs tabular-nums text-muted-foreground">
                <span class="inline-flex items-center gap-1 whitespace-nowrap">
                  <span class="inline-block min-w-[9.5ch] text-right">
                    {formatGib(s().memory.usedBytes)}
                  </span>
                  <span class="inline-block min-w-[11.5ch] text-left">
                    {`/ ${formatGib(s().memory.totalBytes)}`}
                  </span>
                </span>
                <span class="inline-flex items-center gap-1 whitespace-nowrap">
                  <span>{t().cached}</span>
                  <span class="inline-block min-w-[9.5ch] text-right">
                    {formatGib(s().memory.cachedBytes)}
                  </span>
                </span>
                <span class="inline-flex items-center gap-1 whitespace-nowrap">
                  <span>{t().free}</span>
                  <span class="inline-block min-w-[9.5ch] text-right">
                    {formatGib(s().memory.freeBytes)}
                  </span>
                </span>
              </p>
            </div>

            <Show when={s().memory.swapTotalBytes > 0}>
              <div class="flex flex-col gap-1 border-t border-border/60 pt-2">
                <div class="flex items-center justify-between text-xs">
                  <span class="text-muted-foreground">{t().swap}</span>
                  <span class="font-mono tabular-nums text-foreground">
                    {formatGib(s().memory.swapUsedBytes)} / {formatGib(s().memory.swapTotalBytes)}
                  </span>
                </div>
                <div
                  role="progressbar"
                  aria-label={t().swapUsageAria}
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-valuenow={Math.round(swapPercent())}
                  class="h-1.5 w-full overflow-hidden rounded-full bg-muted"
                >
                  <div
                    class="h-full rounded-full bg-[var(--chart-4)] transition-all"
                    style={{ width: `${swapPercent().toFixed(1)}%` }}
                  />
                </div>
              </div>
            </Show>
          </>
        )}
      </Show>
    </HardwareCard>
  );
}

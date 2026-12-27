import { For, Show, type JSX } from "solid-js";
import { cn } from "../cn.js";
import type { PelenUiDataMessages } from "../i18n/index.js";
import {
  IconAlert,
  IconCheck,
  IconClock,
  IconMinus,
  IconRefresh,
  IconX,
} from "../icons.js";
import { Spinner } from "../primitives/spinner.js";
import type {
  SequenceMetricChip,
  SequenceOrientation,
  SequenceSnapshot,
  SequenceStep,
  SequenceTone,
} from "./types.js";

export interface ToneStyle {
  node: string;
  rail: string;
  badge: string;
  border: string;
  bar: string;
  label: string;
}

export const TONE_STYLES: Record<SequenceTone, ToneStyle> = {
  pending: {
    node: "border-border bg-muted/60 text-muted-foreground",
    rail: "bg-border",
    badge: "border-border bg-muted/60 text-muted-foreground",
    border: "border-border/70",
    bar: "bg-muted-foreground/40",
    label: "Pending",
  },
  running: {
    node: "border-info bg-info/15 text-info",
    rail: "bg-info/60",
    badge: "border-info/40 bg-info/15 text-info",
    border: "border-info/40",
    bar: "bg-info",
    label: "Running",
  },
  ok: {
    node: "border-success bg-success/15 text-success",
    rail: "bg-success/60",
    badge: "border-success/40 bg-success/15 text-success",
    border: "border-success/40",
    bar: "bg-success",
    label: "OK",
  },
  resumed: {
    node: "border-info bg-info/10 text-info",
    rail: "bg-info/50",
    badge: "border-info/40 bg-info/10 text-info",
    border: "border-info/40",
    bar: "bg-info",
    label: "Resumed",
  },
  skipped: {
    node: "border-border bg-muted/30 text-muted-foreground",
    rail: "bg-border/70",
    badge: "border-border bg-muted/40 text-muted-foreground",
    border: "border-border/70",
    bar: "bg-muted-foreground/50",
    label: "Skipped",
  },
  warning: {
    node: "border-warning bg-warning/15 text-warning",
    rail: "bg-warning/60",
    badge: "border-warning/40 bg-warning/15 text-warning",
    border: "border-warning/40",
    bar: "bg-warning",
    label: "Warning",
  },
  failed: {
    node: "border-destructive bg-destructive/15 text-destructive",
    rail: "bg-destructive/60",
    badge: "border-destructive/40 bg-destructive/15 text-destructive",
    border: "border-destructive/40",
    bar: "bg-destructive",
    label: "Failed",
  },
  interrupted: {
    node: "border-warning bg-warning/10 text-warning",
    rail: "bg-warning/50",
    badge: "border-warning/40 bg-warning/10 text-warning",
    border: "border-warning/40",
    bar: "bg-warning",
    label: "Interrupted",
  },
};

export function toneLabel(tone: SequenceTone, messages: PelenUiDataMessages): string {
  switch (tone) {
    case "pending":
      return messages.sequencePending;
    case "running":
      return messages.sequenceRunning;
    case "ok":
      return messages.sequenceOk;
    case "resumed":
      return messages.sequenceResumed;
    case "skipped":
      return messages.sequenceSkipped;
    case "warning":
      return messages.sequenceWarning;
    case "failed":
      return messages.sequenceFailed;
    case "interrupted":
      return messages.sequenceInterrupted;
  }
}

export function renderDefaultToneIcon(tone: SequenceTone): JSX.Element {
  switch (tone) {
    case "running":
      return <Spinner size={12} aria-hidden="true" label="" />;
    case "ok":
      return <IconCheck size={12} />;
    case "resumed":
      return <IconRefresh size={12} />;
    case "skipped":
      return <IconMinus size={12} />;
    case "warning":
    case "interrupted":
      return <IconAlert size={12} />;
    case "failed":
      return <IconX size={12} />;
    case "pending":
    default:
      return <IconClock size={12} />;
  }
}

function formatMinutesOrHours(totalSeconds: number): string {
  if (totalSeconds >= 3600) {
    const hours = Math.floor(totalSeconds / 3600);
    const minutes = Math.floor((totalSeconds % 3600) / 60);
    const seconds = totalSeconds % 60;
    return `${hours}h ${String(minutes).padStart(2, "0")}m ${String(seconds).padStart(2, "0")}s`;
  }
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${minutes}m ${String(seconds).padStart(2, "0")}s`;
}

export function formatDurationMs(ms: number, live: boolean): string {
  const safe = Math.max(0, Number.isFinite(ms) ? ms : 0);
  if (!live) {
    const roundedMs = Math.round(safe);
    if (roundedMs < 1000) return `${roundedMs}ms`;
    const tenths = Math.round(safe / 100);
    if (tenths < 600) {
      if (safe % 1000 === 0) return `${Math.floor(safe / 1000)}s`;
      return `${(tenths / 10).toFixed(1)}s`;
    }
    const totalSeconds = Math.max(60, Math.floor(safe / 1000));
    return formatMinutesOrHours(totalSeconds);
  }
  const totalSeconds = Math.floor(safe / 1000);
  if (totalSeconds < 60) return `${totalSeconds}s`;
  return formatMinutesOrHours(totalSeconds);
}

export function resolveDuration(
  tone: SequenceTone,
  nowMs: number,
  durationMs?: number,
  startedAt?: number,
  endedAt?: number,
): string | undefined {
  if (tone === "running" && startedAt !== undefined) {
    return formatDurationMs(nowMs - startedAt, true);
  }
  if (durationMs !== undefined) return formatDurationMs(durationMs, false);
  if (startedAt !== undefined && endedAt !== undefined) {
    return formatDurationMs(endedAt - startedAt, false);
  }
  return undefined;
}

export function computeProgress(snapshot: SequenceSnapshot, allSteps: readonly SequenceStep[]): number {
  if (snapshot.progress !== undefined && Number.isFinite(snapshot.progress)) {
    return Math.min(100, Math.max(0, Math.round(snapshot.progress)));
  }
  if (allSteps.length === 0) {
    return snapshot.status === "ok" || snapshot.status === "resumed" ? 100 : 0;
  }
  let completed = 0;
  for (const step of allSteps) {
    if (step.tone === "running") completed += 0.5;
    else if (step.tone !== "pending") completed += 1;
  }
  return Math.round((completed / allSteps.length) * 100);
}

function MetricChips(props: { metrics?: readonly SequenceMetricChip[]; compact?: boolean }): JSX.Element {
  return (
    <Show when={props.metrics && props.metrics.length > 0}>
      <div class={cn("mt-1.5 flex flex-wrap items-center", props.compact ? "gap-1" : "gap-1.5")}>
        <For each={props.metrics}>
          {(chip) => {
            const toneStyle = () => (chip.tone ? TONE_STYLES[chip.tone] : undefined);
            return (
              <span
                data-tone={chip.tone}
                class={cn(
                  "inline-flex items-center gap-1 rounded border px-1.5 py-0.5 text-[11px]",
                  toneStyle() ? toneStyle()!.badge : "border-border bg-muted/50",
                )}
              >
                <span class={toneStyle() ? "opacity-80" : "text-muted-foreground"}>
                  {chip.label}
                </span>
                <span
                  class={cn(
                    "font-mono font-medium tabular-nums",
                    !toneStyle() && "text-foreground",
                  )}
                >
                  {chip.value}
                </span>
              </span>
            );
          }}
        </For>
      </div>
    </Show>
  );
}

export function SequenceStepList(props: {
  steps: readonly SequenceStep[];
  orientation: SequenceOrientation;
  now: number;
}): JSX.Element {
  return (
    <ol
      class={cn(
        props.orientation === "horizontal"
          ? "flex flex-row items-start gap-0 overflow-x-auto pb-1"
          : "flex flex-col",
      )}
    >
      <For each={props.steps}>
        {(step, index) => {
          const style = () => TONE_STYLES[step.tone];
          const isLast = () => index() === props.steps.length - 1;
          const elapsed = () =>
            resolveDuration(step.tone, props.now, step.durationMs, step.startedAt, step.endedAt);

          return (
            <li
              data-tone={step.tone}
              class={cn(
                props.orientation === "horizontal"
                  ? "flex min-w-[140px] flex-1 flex-col gap-2"
                  : "relative flex items-stretch gap-3",
              )}
            >
              <Show
                when={props.orientation === "horizontal"}
                fallback={
                  <>
                    <div class="relative flex flex-col items-center">
                      <span
                        data-sequence-node=""
                        class={cn(
                          "z-10 flex size-6 shrink-0 items-center justify-center rounded-full border",
                          style().node,
                        )}
                        aria-hidden="true"
                      >
                        <Show when={step.icon} fallback={renderDefaultToneIcon(step.tone)}>
                          {(customIcon) => <>{customIcon()}</>}
                        </Show>
                      </span>
                      <Show when={!isLast()}>
                        <span
                          data-sequence-rail=""
                          class={cn("min-h-3 w-0.5 flex-1", style().rail)}
                          aria-hidden="true"
                        />
                      </Show>
                    </div>
                    <div class={cn("min-w-0 flex-1 pt-0.5", !isLast() && "pb-3")}>
                      <div class="flex flex-wrap items-center justify-between gap-2">
                        <span class="text-sm font-medium text-foreground">{step.label}</span>
                        <Show when={elapsed()}>
                          {(text) => (
                            <span class="font-mono text-xs tabular-nums text-muted-foreground">
                              {text()}
                            </span>
                          )}
                        </Show>
                      </div>
                      <Show when={step.detail}>
                        {(detail) => <p class="mt-0.5 text-xs text-muted-foreground">{detail()}</p>}
                      </Show>
                      <MetricChips metrics={step.metrics} />
                    </div>
                  </>
                }
              >
                <div class="flex items-center">
                  <span
                    data-sequence-node=""
                    class={cn(
                      "z-10 flex size-6 shrink-0 items-center justify-center rounded-full border",
                      style().node,
                    )}
                    aria-hidden="true"
                  >
                    <Show when={step.icon} fallback={renderDefaultToneIcon(step.tone)}>
                      {(customIcon) => <>{customIcon()}</>}
                    </Show>
                  </span>
                  <Show when={!isLast()}>
                    <span
                      data-sequence-rail=""
                      class={cn("h-0.5 flex-1", style().rail)}
                      aria-hidden="true"
                    />
                  </Show>
                </div>
                <div class="pr-3">
                  <div class="flex items-center gap-1.5">
                    <span class="truncate text-xs font-medium text-foreground">{step.label}</span>
                    <Show when={elapsed()}>
                      {(text) => (
                        <span class="shrink-0 font-mono text-[11px] tabular-nums text-muted-foreground">
                          {text()}
                        </span>
                      )}
                    </Show>
                  </div>
                  <Show when={step.detail}>
                    {(detail) => (
                      <p class="mt-0.5 line-clamp-2 text-[11px] text-muted-foreground">{detail()}</p>
                    )}
                  </Show>
                  <MetricChips metrics={step.metrics} compact />
                </div>
              </Show>
            </li>
          );
        }}
      </For>
    </ol>
  );
}

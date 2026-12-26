import {
  createEffect,
  createMemo,
  createSignal,
  For,
  onCleanup,
  Show,
  splitProps,
  type JSX,
} from "solid-js";
import { cn } from "../cn.js";
import { usePelenUi } from "../i18n/index.js";
import { IconChevronDown, IconChevronRight } from "../icons.js";
import {
  computeProgress,
  resolveDuration,
  SequenceStepList,
  TONE_STYLES,
  toneLabel,
} from "./sequence-helpers.js";
import type {
  SequenceGroup,
  SequenceOrientation,
  SequenceSnapshot,
  SequenceStep,
} from "./types.js";

/** Props for {@link SequenceCard}. */
export interface SequenceCardProps extends JSX.HTMLAttributes<HTMLDivElement> {
  /** Snapshot describing the sequence status, progress, and steps or stage groups. */
  snapshot: SequenceSnapshot;
  /** Renders steps top-to-bottom (`"vertical"`) or left-to-right (`"horizontal"`). @default "vertical" */
  orientation?: SequenceOrientation;
  /** Additional classes merged onto the root card container. */
  class?: string;
}

/**
 * Vertical or horizontal pipeline / sequence card with 8 semantic tones and a single shared 1s live clock.
 *
 * @example
 * ```tsx
 * import { SequenceCard, type SequenceSnapshot } from "@pelen/kit/ui";
 *
 * const snapshot: SequenceSnapshot = {
 *   title: "Release pipeline",
 *   status: "running",
 *   startedAt: Date.now() - 20_000,
 *   groups: [
 *     {
 *       id: "verify",
 *       label: "Verify",
 *       collapsible: true,
 *       steps: [
 *         { id: "build", label: "Build package", tone: "ok", durationMs: 14_000, metrics: [{ label: "bundle", value: "18 KB" }] },
 *         { id: "test", label: "Run Vitest", tone: "running", startedAt: Date.now() - 6_000 },
 *       ],
 *     },
 *   ],
 * };
 *
 * export function Pipeline() {
 *   return <SequenceCard snapshot={snapshot} orientation="vertical" />;
 * }
 * ```
 */
export function SequenceCard(props: SequenceCardProps): JSX.Element {
  const ui = usePelenUi();
  const [local, rest] = splitProps(props, ["snapshot", "orientation", "class"]);
  const orientation = createMemo<SequenceOrientation>(() => local.orientation ?? "vertical");
  const [now, setNow] = createSignal(Date.now());
  const [collapsedMap, setCollapsedMap] = createSignal<Map<string, boolean>>(new Map());

  const allSteps = createMemo<readonly SequenceStep[]>(() => {
    if (local.snapshot.groups && local.snapshot.groups.length > 0) {
      return local.snapshot.groups.flatMap((g) => g.steps);
    }
    return local.snapshot.steps ?? [];
  });

  const hasRunning = createMemo(
    () =>
      local.snapshot.status === "running" ||
      allSteps().some((step) => step.tone === "running"),
  );

  createEffect(() => {
    if (!hasRunning()) return;
    setNow(Date.now());
    const id = globalThis.setInterval(() => setNow(Date.now()), 1000);
    onCleanup(() => globalThis.clearInterval(id));
  });

  const progress = createMemo(() => computeProgress(local.snapshot, allSteps()));
  const statusStyle = createMemo(() => TONE_STYLES[local.snapshot.status]);
  const totalDuration = createMemo(() =>
    resolveDuration(
      local.snapshot.status,
      now(),
      local.snapshot.durationMs,
      local.snapshot.startedAt,
      local.snapshot.endedAt,
    ),
  );

  const isGroupCollapsed = (group: SequenceGroup): boolean => {
    const map = collapsedMap();
    return map.has(group.id) ? Boolean(map.get(group.id)) : Boolean(group.defaultCollapsed);
  };

  const toggleGroup = (group: SequenceGroup): void => {
    const next = !isGroupCollapsed(group);
    setCollapsedMap((prev) => {
      const updated = new Map(prev);
      updated.set(group.id, next);
      return updated;
    });
  };

  return (
    <div
      data-orientation={orientation()}
      data-tone={local.snapshot.status}
      class={cn(
        "overflow-hidden rounded-lg border border-border bg-card text-card-foreground shadow-sm",
        local.class,
      )}
      {...rest}
    >
      <div
        role="progressbar"
        aria-label={ui.messages().data.sequenceProgress(local.snapshot.title)}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={progress()}
        class="h-1 w-full bg-muted"
      >
        <div
          class={cn("h-full transition-all duration-300", statusStyle().bar)}
          style={{ width: `${progress()}%` }}
        />
      </div>

      <div class="flex flex-col gap-3 p-4">
        <div class="flex flex-wrap items-start justify-between gap-2">
          <div class="min-w-0">
            <h3 class="text-sm font-semibold text-foreground">{local.snapshot.title}</h3>
            <Show when={local.snapshot.subtitle}>
              {(sub) => <p class="mt-0.5 text-xs text-muted-foreground">{sub()}</p>}
            </Show>
          </div>
          <div class="flex items-center gap-2">
            <Show when={totalDuration()}>
              {(text) => (
                <span class="font-mono text-xs tabular-nums text-muted-foreground">{text()}</span>
              )}
            </Show>
            <span
              class={cn(
                "inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[11px] font-medium",
                statusStyle().badge,
              )}
            >
              {toneLabel(local.snapshot.status, ui.messages().data)}
            </span>
          </div>
        </div>

        <Show
          when={local.snapshot.groups && local.snapshot.groups.length > 0}
          fallback={
            <SequenceStepList
              steps={local.snapshot.steps ?? []}
              orientation={orientation()}
              now={now()}
            />
          }
        >
          <div class="flex flex-col gap-3">
            <For each={local.snapshot.groups}>
              {(group) => {
                const collapsed = () => isGroupCollapsed(group);
                const groupToneStyle = () => (group.tone ? TONE_STYLES[group.tone] : undefined);
                return (
                  <div
                    data-tone={group.tone}
                    class={cn(
                      "rounded-md border border-border/70 bg-surface/40 p-3",
                      groupToneStyle()?.border,
                    )}
                  >
                    <Show
                      when={group.collapsible}
                      fallback={
                        <div class="mb-2 flex items-center justify-between gap-2 text-xs font-semibold text-muted-foreground">
                          <span class="inline-flex items-center gap-1.5">
                            <Show when={groupToneStyle()}>
                              {(style) => (
                                <span
                                  class={cn("size-2 shrink-0 rounded-full", style().bar)}
                                  aria-hidden="true"
                                />
                              )}
                            </Show>
                            <span>{group.label}</span>
                          </span>
                          <span class="inline-flex items-center gap-1.5">
                            <Show when={groupToneStyle()}>
                              {(style) => (
                                <span
                                  class={cn(
                                    "rounded border px-1.5 py-0.5 text-[10px] font-medium",
                                    style().badge,
                                  )}
                                >
                                  {toneLabel(group.tone!, ui.messages().data)}
                                </span>
                              )}
                            </Show>
                            <span class="font-mono tabular-nums">{group.steps.length}</span>
                          </span>
                        </div>
                      }
                    >
                      <button
                        type="button"
                        aria-expanded={collapsed() ? "false" : "true"}
                        onClick={() => toggleGroup(group)}
                        class="flex w-full cursor-pointer items-center justify-between gap-2 rounded-xs text-left text-xs font-semibold text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                      >
                        <span class="inline-flex items-center gap-1.5">
                          <Show when={collapsed()} fallback={<IconChevronDown size={14} />}>
                            <IconChevronRight size={14} />
                          </Show>
                          <Show when={groupToneStyle()}>
                            {(style) => (
                              <span
                                class={cn("size-2 shrink-0 rounded-full", style().bar)}
                                aria-hidden="true"
                              />
                            )}
                          </Show>
                          <span>{group.label}</span>
                        </span>
                        <span class="inline-flex items-center gap-1.5">
                          <Show when={groupToneStyle()}>
                            {(style) => (
                              <span
                                class={cn(
                                  "rounded border px-1.5 py-0.5 text-[10px] font-medium",
                                  style().badge,
                                )}
                              >
                                {style().label}
                              </span>
                            )}
                          </Show>
                          <span class="font-mono text-muted-foreground tabular-nums">
                            {group.steps.length}
                          </span>
                        </span>
                      </button>
                    </Show>
                    <Show when={!group.collapsible || !collapsed()}>
                      <div class={cn(group.collapsible && "mt-3")}>
                        <SequenceStepList
                          steps={group.steps}
                          orientation={orientation()}
                          now={now()}
                        />
                      </div>
                    </Show>
                  </div>
                );
              }}
            </For>
          </div>
        </Show>
      </div>
    </div>
  );
}

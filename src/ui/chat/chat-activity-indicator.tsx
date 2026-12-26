import { createMemo, createSignal, For, Show, type JSX } from "solid-js";
import type { ToolPart } from "../../chat/index.js";
import { cn } from "../cn.js";
import { usePelenUi } from "../i18n/index.js";
import { IconChevronRight } from "../icons.js";
import { ToolCallPill } from "./tool-call-pill.js";

/** Props for {@link ChatActivityIndicator}. */
export interface ChatActivityIndicatorProps {
  /** Whether the assistant turn is actively streaming. */
  streaming?: boolean;
  /** Live human-readable activity label (used when no tool step is actively running). */
  label?: string;
  /** Tool call steps associated with the assistant turn. */
  steps: readonly ToolPart[];
  /** Additional classes merged onto the root element. */
  class?: string;
}

function humanizeToolName(name: string, fallback: string): string {
  const cleaned = name
    .replace(/[_-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (cleaned.length === 0) {
    return fallback;
  }
  return `${cleaned.charAt(0).toUpperCase()}${cleaned.slice(1)}…`;
}

/**
 * Renders the calm live Activity Indicator for streaming assistant turns and a compact
 * disclosure for completed tool steps.
 *
 * @remarks While streaming, the label comes from the latest running step's `activityLabel`
 * (or its humanized tool name), then `label`, then `"Thinking…"`. Renders nothing when
 * not streaming and `steps` is empty.
 * @example
 * ```tsx
 * import { ChatActivityIndicator } from "@pelen/kit/ui";
 * import type { ToolPart } from "@pelen/kit/chat";
 *
 * declare const steps: ToolPart[];
 *
 * const view = <ChatActivityIndicator streaming label="Reading the docs…" steps={steps} />;
 * ```
 */
export function ChatActivityIndicator(props: ChatActivityIndicatorProps): JSX.Element {
  const ui = usePelenUi();
  const [expanded, setExpanded] = createSignal(false);

  const activeRunningStep = createMemo<ToolPart | undefined>(() => {
    for (let i = props.steps.length - 1; i >= 0; i -= 1) {
      const step = props.steps[i];
      if (step?.status === "running") {
        return step;
      }
    }
    return undefined;
  });

  const completedSteps = createMemo<readonly ToolPart[]>(() =>
    props.streaming ? props.steps.filter((step) => step.status !== "running") : props.steps,
  );

  const liveLabel = createMemo(() => {
    const t = ui.messages().chat;
    const running = activeRunningStep();
    if (running) {
      const runningLabel = running.activityLabel?.trim();
      return runningLabel || humanizeToolName(running.name, t.working);
    }
    const explicit = props.label?.trim();
    if (explicit) {
      return explicit;
    }
    return t.thinking;
  });

  const hasContent = createMemo(() => Boolean(props.streaming) || completedSteps().length > 0);

  return (
    <Show when={hasContent()}>
      <div class={cn("flex flex-col items-start gap-1", props.class)}>
        <Show when={props.streaming}>
          <div class="inline-flex items-center gap-2 py-0.5 text-xs text-muted-foreground">
            <span class="relative flex size-2 shrink-0" aria-hidden="true">
              <span class="absolute inline-flex h-full w-full rounded-full bg-primary/60 animate-[pelen-pulse-ring_1.4s_cubic-bezier(0,0,0.2,1)_infinite]" />
              <span class="relative inline-flex size-2 rounded-full bg-primary" />
            </span>
            <span class="bg-gradient-to-r from-muted-foreground via-foreground to-muted-foreground bg-[length:200%_100%] bg-clip-text font-medium text-transparent animate-[pelen-shimmer_2.2s_linear_infinite]">
              {liveLabel()}
            </span>
          </div>
        </Show>

        <Show when={completedSteps().length > 0}>
          <div class="flex w-full flex-col items-start gap-1">
            <button
              type="button"
              aria-expanded={expanded() ? "true" : "false"}
              onClick={() => setExpanded((v) => !v)}
              class="inline-flex cursor-pointer items-center gap-1 rounded-md px-1.5 py-0.5 text-xs text-muted-foreground transition-colors hover:bg-accent hover:text-accent-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <IconChevronRight
                size={12}
                class={cn("transition-transform duration-150", expanded() && "rotate-90")}
              />
              <span>{ui.messages().chat.stepCount(completedSteps().length)}</span>
            </button>

            <Show when={expanded()}>
              <div class="flex w-full flex-col gap-0.5 pl-3">
                <For each={completedSteps()}>
                  {(step) => <ToolCallPill part={step} />}
                </For>
              </div>
            </Show>
          </div>
        </Show>
      </div>
    </Show>
  );
}

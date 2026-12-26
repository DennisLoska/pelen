import { createSignal, Match, Show, Switch, type JSX } from "solid-js";
import type { ToolPart } from "../../chat/index.js";
import { cn } from "../cn.js";
import { usePelenUi } from "../i18n/index.js";
import { IconAlert, IconCheck, IconChevronDown } from "../icons.js";
import { Spinner } from "../primitives/spinner.js";

/** Props for {@link ToolCallPill}. */
export interface ToolCallPillProps {
  /** Tool part from an assistant message. */
  part: ToolPart;
  /** Additional classes merged onto the root element. */
  class?: string;
}

/** Stringifies a value, never throwing (null-prototype or hostile `toString`/`Symbol.toPrimitive`). */
function safeString(value: unknown): string {
  try {
    return String(value);
  } catch {
    return "[unserializable]";
  }
}

/** Pretty-prints tool arguments, tolerating circular or unserializable values. */
function formatArgs(args: unknown): string {
  try {
    const json = JSON.stringify(args, null, 2);
    return json === undefined ? safeString(args) : json;
  } catch {
    return safeString(args);
  }
}

/**
 * Renders a compact, expandable pill showing a tool call's status, name, arguments and summary.
 *
 * @example
 * ```tsx
 * import { ToolCallPill } from "@pelen/kit/ui";
 * import type { ToolPart } from "@pelen/kit/chat";
 *
 * const part: ToolPart = {
 *   type: "tool",
 *   id: "call-1",
 *   name: "search_docs",
 *   args: { query: "themes" },
 *   status: "done",
 *   summary: "3 results",
 * };
 *
 * const view = <ToolCallPill part={part} />;
 * ```
 */
export function ToolCallPill(props: ToolCallPillProps): JSX.Element {
  const ui = usePelenUi();
  const [expanded, setExpanded] = createSignal(false);
  const statusLabel = (status: ToolPart["status"]): string => {
    const t = ui.messages().chat;
    switch (status) {
      case "running":
        return t.toolRunning;
      case "done":
        return t.toolDone;
      case "failed":
        return t.toolFailed;
    }
  };
  return (
    <div class={cn("my-1 max-w-full text-xs", props.class)}>
      <button
        type="button"
        aria-expanded={expanded() ? "true" : "false"}
        onClick={() => setExpanded((v) => !v)}
        class="inline-flex max-w-full items-center gap-1.5 rounded-full border border-border bg-muted px-2.5 py-1 text-muted-foreground transition-colors hover:bg-accent hover:text-accent-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <Switch>
          <Match when={props.part.status === "running"}>
            <Spinner size={12} label={statusLabel("running")} />
          </Match>
          <Match when={props.part.status === "done"}>
            <IconCheck size={12} class="text-success" />
          </Match>
          <Match when={props.part.status === "failed"}>
            <IconAlert size={12} class="text-destructive" />
          </Match>
        </Switch>
        <span class="truncate font-mono">{props.part.name}</span>
        <Show when={props.part.status !== "running"}>
          <span class="sr-only">{statusLabel(props.part.status)}</span>
        </Show>
        <IconChevronDown size={12} class={cn("transition-transform", expanded() && "rotate-180")} />
      </button>
      <Show when={expanded()}>
        <div class="mt-1 space-y-1 rounded-md border border-border bg-card p-2">
          <pre class="overflow-x-auto whitespace-pre-wrap break-words font-mono text-[11px]">
            {formatArgs(props.part.args)}
          </pre>
          <Show when={props.part.summary}>
            {(summary) => <p class="text-muted-foreground">{summary()}</p>}
          </Show>
        </div>
      </Show>
    </div>
  );
}

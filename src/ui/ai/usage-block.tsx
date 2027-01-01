import { Match, Switch, type JSX } from "solid-js";
import type { UsageSnapshot } from "../../chat/index.js";
import { cn } from "../cn.js";
import { usePelenUi } from "../i18n/index.js";
import { Skeleton } from "../primitives/skeleton.js";
import type { UsageCostController } from "./create-usage-cost.js";
import { loadWhenIdle } from "./load-when-idle.js";

/** Props that every usage block accepts. */
export interface UsageBlockProps {
  /** Usage to show, from {@link createUsageCost}. Read once. The first block loads it. */
  usage: UsageCostController;
  /** Additional classes merged onto the root element. */
  class?: string;
}

/** Usage of one block. Loads it when nobody did. */
export function useBlockUsage(props: { readonly usage: UsageCostController }): UsageCostController {
  const usage = props.usage;
  loadWhenIdle(usage);
  return usage;
}

/** Root of a usage block: covers loading and load errors. */
export function UsageBlock(props: {
  usage: UsageCostController;
  label: string;
  class?: string;
  children: (snapshot: () => UsageSnapshot) => JSX.Element;
}): JSX.Element {
  const ui = usePelenUi();
  return (
    <div
      role="group"
      aria-label={props.label}
      aria-busy={props.usage.loading() || props.usage.refreshing() ? "true" : undefined}
      class={cn("@container grid min-w-0 grid-cols-1 content-start gap-3", props.class)}
    >
      <Switch>
        <Match when={props.usage.snapshot()}>{(snapshot) => props.children(snapshot)}</Match>
        <Match when={props.usage.error()}>
          <p class="text-sm text-muted-foreground">{ui.messages().usage.loadErrorTitle}</p>
        </Match>
        <Match when={true}>
          <Skeleton data-slot="skeleton" class="h-4 w-32" />
          <Skeleton data-slot="skeleton" class="h-16 w-full" />
        </Match>
      </Switch>
    </div>
  );
}

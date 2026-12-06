import { createMemo, For, Show, type JSX } from "solid-js";
import type { AiProviderStatus } from "../../chat/index.js";
import { cn } from "../cn.js";
import { IconRefresh } from "../icons.js";
import { Badge } from "../primitives/badge.js";
import { Button } from "../primitives/button.js";
import { Spinner } from "../primitives/spinner.js";

/** Props for {@link ProviderStatusList}. */
export interface ProviderStatusListProps {
  /** Provider readiness records reported by the AI Settings Snapshot. */
  providers: AiProviderStatus[];
  /** Provider ids in fallback Ladder order. */
  ladder: string[];
  /** Optional callback for the "Refresh" button. */
  onRefresh?: () => void | Promise<void>;
  /** Disables the refresh button and displays a spinner while refreshing. */
  refreshing?: boolean;
  /** Additional classes merged onto the root container. */
  class?: string;
}

/** Formats an ISO cooldown timestamp as local `HH:MM`, falling back to the raw string if invalid. */
export function formatCooldownTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return iso;
  }
  return new Intl.DateTimeFormat(undefined, {
    hour: "2-digit",
    minute: "2-digit",
  }).format(date);
}

/** Displays configured AI providers ordered by fallback Ladder with readiness and Cooldown badges. */
export function ProviderStatusList(props: ProviderStatusListProps): JSX.Element {
  const sortedProviders = createMemo(() => {
    const ladderOrder = new Map<string, number>();
    props.ladder.forEach((id, index) => {
      if (!ladderOrder.has(id)) {
        ladderOrder.set(id, index);
      }
    });
    return props.providers
      .map((provider, originalIndex) => ({
        provider,
        originalIndex,
        rank: ladderOrder.get(provider.id) ?? provider.ladderIndex ?? Number.POSITIVE_INFINITY,
      }))
      .sort((a, b) => (a.rank !== b.rank ? a.rank - b.rank : a.originalIndex - b.originalIndex))
      .map((entry) => entry.provider);
  });

  return (
    <div class={cn("flex flex-col gap-3", props.class)}>
      <Show when={props.onRefresh}>
        {(onRefresh) => (
          <div class="flex justify-end">
            <Button
              variant="outline"
              size="sm"
              aria-label="Refresh"
              disabled={props.refreshing}
              onClick={() => void onRefresh()()}
            >
              <Show when={props.refreshing} fallback={<IconRefresh size={14} />}>
                <Spinner size={14} label="Refreshing" />
              </Show>
              Refresh
            </Button>
          </div>
        )}
      </Show>

      <ul class="divide-y divide-border rounded-md border border-border">
        <For each={sortedProviders()}>
          {(provider) => (
            <li class="flex flex-wrap items-center justify-between gap-3 px-3 py-2.5 text-sm">
              <div class="flex min-w-0 flex-col">
                <span class="truncate font-medium text-foreground">
                  {provider.label ?? provider.id}
                </span>{" "}
                <Show when={provider.label && provider.label !== provider.id}>
                  <span class="truncate font-mono text-xs text-muted-foreground">
                    {provider.id}
                  </span>
                </Show>
              </div>
              <div class="flex flex-wrap items-center gap-2">
                <Show when={provider.state === "ready"}>
                  <Badge variant="success">ready</Badge>
                </Show>
                <Show when={provider.state === "cooldown"}>
                  <Badge variant="warning">cooldown</Badge>
                  <Show when={provider.cooldownUntil}>
                    {(until) => (
                      <span class="text-xs text-muted-foreground">
                        {"until "}
                        <time datetime={until()}>{formatCooldownTime(until())}</time>
                      </span>
                    )}
                  </Show>
                </Show>
                <Show when={provider.state === "unconfigured"}>
                  <Badge variant="outline">unconfigured</Badge>
                </Show>
              </div>
            </li>
          )}
        </For>
      </ul>
    </div>
  );
}

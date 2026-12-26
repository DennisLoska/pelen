import { For, Show, type JSX } from "solid-js";
import type { EvalScorerCheck } from "../../eval/index.js";
import { usePelenUi } from "../i18n/index.js";
import { Badge, type BadgeProps } from "../primitives/badge.js";

const STATUS: Record<EvalScorerCheck["status"], { label: string; variant: NonNullable<BadgeProps["variant"]> }> = {
  passed: { label: "Passed", variant: "success" },
  partial: { label: "Partial", variant: "warning" },
  failed: { label: "Failed", variant: "destructive" },
  skipped: { label: "Skipped", variant: "secondary" },
};

/** Per-rule Scorer Check rows shared by the scorer preview and the case inspector. @internal */
export function ScorerCheckList(props: { checks: readonly EvalScorerCheck[] }): JSX.Element {
  const ui = usePelenUi();
  return (
    <ul aria-label={ui.messages().eval.scorerChecks} class="flex flex-col divide-y divide-border/60 border-t border-border/60">
      <For each={props.checks}>
        {(check) => (
          <li class="flex flex-col gap-1 py-1.5 text-xs">
            <div class="flex flex-wrap items-center gap-1.5">
              <Badge variant={STATUS[check.status].variant} class="text-[10px]">{STATUS[check.status].label}</Badge>
              <span class="min-w-0 flex-1 break-words font-medium text-foreground">{check.label}</span>
              <Show when={check.required}>
                <Badge variant="outline" class="text-[10px]">Required</Badge>
              </Show>
              <Show when={check.score !== undefined}>
                <span class="font-mono text-muted-foreground tabular-nums">{check.score!.toFixed(2)}</span>
              </Show>
            </div>
            <Show when={check.reason}>
              <p class="break-words leading-relaxed text-muted-foreground">{check.reason}</p>
            </Show>
          </li>
        )}
      </For>
    </ul>
  );
}

import { createUniqueId, For, Show, type JSX } from "solid-js";
import type { EvalCustomScorerDescriptor } from "../../eval/index.js";
import { CodeBlock } from "../code/code-block.js";
import { Badge } from "../primitives/badge.js";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "../primitives/collapsible.js";

/** Read-only explanation of how a Custom Scorer grades. @internal */
export function ScorerInspector(props: { descriptor: EvalCustomScorerDescriptor }): JSX.Element {
  const titleId = createUniqueId();
  const totalWeight = () => props.descriptor.rules.reduce((sum, rule) => sum + rule.weight, 0);

  return (
    <section
      aria-labelledby={titleId}
      class="flex min-w-0 flex-col gap-3 rounded-lg border border-border p-3"
    >
      <h4 id={titleId} class="text-sm font-medium text-foreground">How this scorer grades</h4>
      <Show when={props.descriptor.description}>
        <p class="break-words text-sm text-muted-foreground">{props.descriptor.description}</p>
      </Show>
      <Show
        when={props.descriptor.rules.length > 0}
        fallback={
          <p class="break-words text-sm text-muted-foreground">
            {`"${props.descriptor.id}" is a plain function, so its rules are not visible here. Create it with defineCustomScorer to show its rules and tunable parameters.`}
          </p>
        }
      >
        <ul class="flex flex-col divide-y divide-border/60">
          <For each={props.descriptor.rules}>
            {(rule) => (
              <li class="flex flex-col gap-1 py-2 text-sm">
                <div class="flex flex-wrap items-center gap-2">
                  <span class="min-w-0 flex-1 break-words font-medium text-foreground">{rule.label}</span>
                  <Show when={rule.required}>
                    <Badge variant="outline" class="text-[10px]">Required</Badge>
                  </Show>
                  <span class="font-mono text-xs text-muted-foreground tabular-nums">
                    {`${Math.round((rule.weight / totalWeight()) * 100)}%`}
                  </span>
                </div>
                <Show when={rule.description}>
                  <p class="break-words text-xs leading-relaxed text-muted-foreground">{rule.description}</p>
                </Show>
              </li>
            )}
          </For>
        </ul>
        <p class="text-xs text-muted-foreground">
          Rules are defined in your server code. Parameters below can be changed here.
        </p>
      </Show>
      <Show when={props.descriptor.notes}>
        <p class="whitespace-pre-line break-words text-xs leading-relaxed text-muted-foreground">
          {props.descriptor.notes}
        </p>
      </Show>
      <Show when={props.descriptor.source}>
        {(source) => (
          <Collapsible>
            <CollapsibleTrigger
              type="button"
              class="cursor-pointer rounded-sm text-xs font-medium text-foreground underline underline-offset-4"
            >
              Source excerpt (provided by the author)
            </CollapsibleTrigger>
            <CollapsibleContent class="pt-2">
              <CodeBlock code={source().code} language={source().language} maxHeight={320} />
            </CollapsibleContent>
          </Collapsible>
        )}
      </Show>
    </section>
  );
}

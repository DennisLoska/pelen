import { createResource, createSignal, Show, type JSX } from "solid-js";
import type { EvalScorerSource } from "../../eval/index.js";
import { CodeBlock } from "../code/code-block.js";
import { usePelenUi } from "../i18n/index.js";
import { Badge } from "../primitives/badge.js";
import { Button } from "../primitives/button.js";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "../primitives/collapsible.js";
import { Skeleton } from "../primitives/skeleton.js";

/** Read-only source code of one scorer, fetched when it is first opened. @internal */
export function ScorerSourceView(props: {
  /** Names the scorer in the trigger's accessible label. */
  scorerName: string;
  /** Resolves to `undefined` or rejects when the source cannot be loaded. */
  load: () => Promise<EvalScorerSource | undefined>;
}): JSX.Element {
  const ui = usePelenUi();
  const messages = () => ui.messages().eval;
  const [opened, setOpened] = createSignal(false);
  const [source, { refetch }] = createResource(opened, () =>
    // Reading a failed resource throws, which would take down the whole inspector.
    props.load().catch(() => undefined),
  );

  return (
    <Collapsible onOpenChange={(open) => open && setOpened(true)}>
      <CollapsibleTrigger
        type="button"
        aria-label={messages().scorerSourceOf(props.scorerName)}
        class="cursor-pointer rounded-sm text-xs font-medium text-foreground underline underline-offset-4"
      >
        {messages().scorerSource}
      </CollapsibleTrigger>
      <CollapsibleContent class="pt-2">
        <Show when={!source.loading} fallback={<Skeleton class="h-40 w-full" />}>
          <Show
            when={source()}
            fallback={
              <div role="alert" class="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                <span>{messages().scorerSourceFailed}</span>
                <Button type="button" variant="outline" size="sm" onClick={() => void refetch()}>
                  {messages().scorerSourceRetry}
                </Button>
              </div>
            }
          >
            {(loaded) => (
              <div data-scorer-source={loaded().key} class="flex flex-col gap-2">
                <div class="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                  <Badge variant="outline" class="text-[10px]">
                    {loaded().origin === "builtin" ? messages().scorerSourceBuiltin : messages().scorerSourceApp}
                  </Badge>
                  <span>{messages().scorerSourceReadOnly}</span>
                </div>
                <CodeBlock
                  code={loaded().code}
                  language={loaded().language}
                  filename={loaded().filename}
                  showLineNumbers
                  maxHeight={480}
                />
              </div>
            )}
          </Show>
        </Show>
      </CollapsibleContent>
    </Collapsible>
  );
}

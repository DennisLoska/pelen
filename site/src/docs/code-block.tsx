import { tokenizeCode, type SyntaxTokenType } from "@pelen/kit/chat";
import { cn, IconButton, IconCheck, IconCopy } from "@pelen/kit/ui";
import { createMemo, For, Show, type JSX } from "solid-js";
import { createCopyFeedback } from "../lib/site.js";

export interface CodeBlockProps {
  /** Source code to display and copy. */
  code: string;
  /** Language label shown in the header, e.g. `tsx` or `bash`. */
  lang?: string;
  /** Optional file name or caption shown in the header. */
  title?: string;
  class?: string;
}

function tokenVar(type: SyntaxTokenType): string {
  return type === "plain" ? "var(--syn-fg)" : `var(--syn-${type})`;
}

/** Styled syntax-highlighted code snippet with a header and an icon copy button. */
export function CodeBlock(props: CodeBlockProps): JSX.Element {
  const { copied, copy } = createCopyFeedback();
  const tokens = createMemo(() => tokenizeCode(props.code, props.lang));

  return (
    <div
      class={cn("min-w-0 overflow-hidden rounded-xl border border-border", props.class)}
      style={{ "background-color": "var(--syn-bg)", color: "var(--syn-fg)" }}
    >
      <div class="flex h-10 items-center justify-between border-b border-border bg-muted/40 pl-4 pr-1.5">
        <span class="font-mono text-xs text-muted-foreground">{props.title ?? props.lang ?? "code"}</span>
        <IconButton
          label={copied() ? "Copied" : "Copy code"}
          variant="ghost"
          touchTarget="compact"
          class="size-7"
          onClick={() => void copy(props.code, "Code copied")}
        >
          <Show when={copied()} fallback={<IconCopy size={14} />}>
            <IconCheck size={14} />
          </Show>
        </IconButton>
      </div>
      <pre class="overflow-x-auto p-4 font-mono text-[13px] leading-relaxed">
        <code class="block whitespace-pre" data-lang={props.lang || undefined}>
          <For each={tokens()}>
            {(tok) => (
              <span
                class={`syn-${tok.type}`}
                data-token={tok.type}
                style={{ color: tokenVar(tok.type) }}
              >
                {tok.value}
              </span>
            )}
          </For>
        </code>
      </pre>
    </div>
  );
}

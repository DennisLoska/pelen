import { cn, IconButton, IconCheck, IconCopy } from "pelen/ui";
import { createSignal, Show, type JSX } from "solid-js";
import { copyText } from "../lib/site";

export interface CodeBlockProps {
  /** Source code to display and copy. */
  code: string;
  /** Language label shown in the header, e.g. `tsx` or `bash`. */
  lang?: string;
  /** Optional file name or caption shown in the header. */
  title?: string;
  class?: string;
}

/** Styled code snippet with a header and a copy button. */
export function CodeBlock(props: CodeBlockProps): JSX.Element {
  const [copied, setCopied] = createSignal(false);
  const copy = async () => {
    if (await copyText(props.code, "Code copied")) {
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    }
  };
  return (
    <div class={cn("overflow-hidden rounded-xl border border-border bg-surface", props.class)}>
      <div class="flex h-10 items-center justify-between border-b border-border bg-muted/40 pl-4 pr-1.5">
        <span class="font-mono text-xs text-muted-foreground">{props.title ?? props.lang ?? "code"}</span>
        <IconButton label={copied() ? "Copied" : "Copy code"} variant="ghost" class="size-7" onClick={() => void copy()}>
          <Show when={copied()} fallback={<IconCopy size={14} />}>
            <IconCheck size={14} />
          </Show>
        </IconButton>
      </div>
      <pre class="overflow-x-auto p-4 font-mono text-[13px] leading-relaxed text-foreground">
        <code>{props.code}</code>
      </pre>
    </div>
  );
}

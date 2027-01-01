import { createMemo, createSignal, For, onCleanup, Show, type JSX } from "solid-js";
import { tokenizeCode, type CodeToken, type SyntaxTokenType } from "../../chat/index.js";
import { cn } from "../cn.js";
import { usePelenUi } from "../i18n/index.js";
import { IconCheck, IconCopy } from "../icons.js";
import { IconButton } from "../primitives/icon-button.js";

/** Props for {@link CodeBlock}. */
export interface CodeBlockProps {
  /** Source code string to tokenize and display. */
  code: string;
  /** Language identifier for syntax highlighting and header display. */
  language?: string;
  /** Alias for `language`. */
  lang?: string;
  /** Optional filename displayed in the header bar. */
  filename?: string;
  /** Show 1-based line numbers beside each source line. @default false */
  showLineNumbers?: boolean;
  /** Optional vertical scroll cap (for example `"240px"` or `240`). */
  maxHeight?: string | number;
  /** Optional custom tokenizer override. Defaults to {@link tokenizeCode}. */
  highlight?: (code: string, lang?: string) => readonly CodeToken[];
  /** Additional classes merged onto the outer container. */
  class?: string;
}

const COPY_FEEDBACK_MS = 2000;

function tokenVar(type: SyntaxTokenType): string {
  return type === "plain" ? "var(--syn-fg)" : `var(--syn-${type})`;
}

function splitTokenLines(tokens: readonly CodeToken[]): CodeToken[][] {
  if (tokens.length === 0) {
    return [];
  }
  const lines: CodeToken[][] = [[]];
  for (const token of tokens) {
    const parts = token.value.split("\n");
    for (let i = 0; i < parts.length; i += 1) {
      if (i > 0) {
        lines.push([]);
      }
      const value = parts[i] ?? "";
      if (value.length > 0) {
        lines[lines.length - 1]!.push({ type: token.type, value });
      }
    }
  }
  return lines;
}

function normalizeMaxHeight(value: string | number | undefined): string | undefined {
  if (value === undefined) {
    return undefined;
  }
  return typeof value === "number" ? `${value}px` : value;
}

/**
 * Syntax-highlighted code block styled with `--syn-*` theme tokens and clipboard copy.
 *
 * @example
 * ```tsx
 * import { CodeBlock } from "@pelen/kit/ui";
 *
 * const source = `import { pelen } from "@pelen/kit/ai";
 *
 * export const router = pelen().build();`;
 *
 * export function Snippet() {
 *   return <CodeBlock language="ts" filename="router.ts" showLineNumbers maxHeight={240} code={source} />;
 * }
 * ```
 */
export function CodeBlock(props: CodeBlockProps): JSX.Element {
  const ui = usePelenUi();
  const [copied, setCopied] = createSignal(false);
  let resetTimer: ReturnType<typeof setTimeout> | undefined;
  let disposed = false;

  onCleanup(() => {
    disposed = true;
    if (resetTimer !== undefined) {
      clearTimeout(resetTimer);
      resetTimer = undefined;
    }
  });

  const resolvedLang = createMemo(() => props.language ?? props.lang);

  const tokens = createMemo<readonly CodeToken[]>(() => {
    const highlighter = props.highlight ?? tokenizeCode;
    return highlighter(props.code, resolvedLang());
  });

  const tokenLines = createMemo(() =>
    props.showLineNumbers ? splitTokenLines(tokens()) : [],
  );

  const maxHeightCss = createMemo(() => normalizeMaxHeight(props.maxHeight));

  const headerTitle = createMemo(
    () => props.filename ?? resolvedLang() ?? ui.messages().code.defaultTitle,
  );

  const handleCopy = async (): Promise<void> => {
    if (typeof navigator === "undefined" || !navigator.clipboard?.writeText) {
      return;
    }
    try {
      await navigator.clipboard.writeText(props.code);
      if (disposed) {
        return;
      }
      setCopied(true);
      if (resetTimer !== undefined) {
        clearTimeout(resetTimer);
      }
      resetTimer = setTimeout(() => {
        setCopied(false);
        resetTimer = undefined;
      }, COPY_FEEDBACK_MS);
    } catch {
      // Clipboard access can fail in restricted browser contexts; ignore silently.
    }
  };

  return (
    <div
      class={cn(
        "min-w-0 max-w-full overflow-hidden rounded-lg border border-border shadow-xs",
        props.class,
      )}
      style={{
        "background-color": "var(--syn-bg)",
        color: "var(--syn-fg)",
      }}
    >
      <div class="flex items-center justify-between gap-2 border-b border-border/70 bg-muted/30 px-3 py-1.5">
        <div class="flex min-w-0 items-center gap-2">
          <span class="truncate font-mono text-xs font-medium text-foreground">
            {headerTitle()}
          </span>
          <Show when={props.filename && resolvedLang()}>
            <span class="rounded bg-muted px-1.5 py-0.5 font-mono text-[10px] uppercase tracking-wide text-muted-foreground">
              {resolvedLang()}
            </span>
          </Show>
        </div>
        <IconButton
          type="button"
          variant="ghost"
          size="xs"
          label={copied() ? ui.messages().code.copiedCode : ui.messages().code.copyCode}
          onClick={() => {
            void handleCopy();
          }}
        >
          <Show when={copied()} fallback={<IconCopy size={14} />}>
            <IconCheck size={14} />
          </Show>
        </IconButton>
      </div>

      <pre
        // The code can overflow in both directions, so the keyboard must be able to scroll it.
        tabindex={0}
        role="group"
        aria-label={headerTitle()}
        class="m-0 overflow-auto p-3.5 font-mono text-xs leading-relaxed focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
        style={maxHeightCss() ? { "max-height": maxHeightCss() } : undefined}
      >
        <Show
          when={props.showLineNumbers}
          fallback={
            <code class="block whitespace-pre" data-lang={resolvedLang() || undefined}>
              <For each={tokens()}>
                {(tok) => (
                  <span data-token={tok.type} style={{ color: tokenVar(tok.type) }}>
                    {tok.value}
                  </span>
                )}
              </For>
            </code>
          }
        >
          <code class="table w-full whitespace-pre" data-lang={resolvedLang() || undefined}>
            <For each={tokenLines()}>
              {(line, index) => (
                <span class="table-row">
                  <span
                    data-line-number={index() + 1}
                    aria-hidden="true"
                    class="table-cell select-none pr-4 text-right text-muted-foreground tabular-nums"
                  >
                    {index() + 1}
                  </span>
                  <span class="table-cell min-h-[1.5em]">
                    <Show when={line.length > 0} fallback={"\n"}>
                      <For each={line}>
                        {(tok) => (
                          <span data-token={tok.type} style={{ color: tokenVar(tok.type) }}>
                            {tok.value}
                          </span>
                        )}
                      </For>
                    </Show>
                  </span>
                </span>
              )}
            </For>
          </code>
        </Show>
      </pre>
    </div>
  );
}

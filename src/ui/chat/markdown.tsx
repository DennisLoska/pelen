import type { JSX } from "solid-js";
import { Dynamic } from "solid-js/web";
import { cn } from "../cn.js";
import { CodeBlock, type CodeBlockProps } from "../code/code-block.js";
import {
  parseBlocks,
  parseInline,
  safeHref,
  type Block,
  type Inline,
  type TableAlign,
} from "./markdown-parser.js";
import { stripThinking } from "./strip-thinking.js";

export { safeHref };

/** Props for {@link Markdown}. */
export interface MarkdownProps {
  /** Markdown source. Raw HTML is never interpreted; it renders as plain text. */
  text: string;
  /** Added to the `#` count to pick the heading tag (clamped to h1..h6). @default 2 */
  headingOffset?: number;
  /** Text scale: `"sm"` for chat and dense panels, `"base"` for reports and long-form prose. @default "sm" */
  size?: "sm" | "base";
  /** Hides `<think>` and `<thinking>` reasoning, including a leading streaming block, while preserving tags inside fenced code and inline code. @default false */
  stripThinking?: boolean;
  /** Called when a rendered safe markdown image is clicked. */
  onImageClick?: (url: string, alt: string) => void;
  /** Optional custom syntax highlighter forwarded to fenced {@link CodeBlock}s. */
  highlight?: CodeBlockProps["highlight"];
  /** Additional classes merged onto the root element. */
  class?: string;
}

interface RenderContext {
  headingOffset: number;
  size: "sm" | "base";
  onImageClick?: ((url: string, alt: string) => void) | undefined;
  highlight?: CodeBlockProps["highlight"] | undefined;
  inLink?: boolean;
}

const HEADING_CLASSES: Record<"sm" | "base", readonly string[]> = {
  sm: [
    "text-lg font-semibold tracking-tight leading-tight",
    "text-base font-semibold tracking-tight leading-tight",
    "text-sm font-semibold leading-tight",
    "text-sm font-medium leading-tight",
    "text-xs font-semibold leading-tight",
    "text-xs font-medium leading-tight",
  ],
  base: [
    "text-2xl font-semibold tracking-tight leading-tight",
    "text-xl font-semibold tracking-tight leading-tight",
    "text-lg font-semibold leading-tight",
    "text-base font-semibold leading-tight",
    "text-sm font-semibold leading-tight",
    "text-xs font-semibold leading-tight",
  ],
};

function renderText(text: string): JSX.Element {
  const segments = text.split("\n");
  return segments.flatMap((segment, index) => (index === 0 ? [segment] : [<br />, segment]));
}

function alignClass(align: TableAlign): string | undefined {
  if (align === "right") {
    return "text-right";
  }
  if (align === "center") {
    return "text-center";
  }
  return undefined;
}

function renderInline(nodes: Inline[], ctx: RenderContext): JSX.Element {
  return nodes.map((node) => {
    switch (node.type) {
      case "text":
        return renderText(node.text);
      case "code":
        return <code class="rounded bg-muted px-1 py-0.5 font-mono text-[0.85em]">{node.text}</code>;
      case "strong":
        return <strong class="font-semibold">{renderInline(node.children, ctx)}</strong>;
      case "em":
        return <em>{renderInline(node.children, ctx)}</em>;
      case "del":
        return <del class="line-through text-muted-foreground">{renderInline(node.children, ctx)}</del>;
      case "link":
        return (
          <a
            href={node.href}
            target="_blank"
            rel="noopener noreferrer"
            class="text-primary underline underline-offset-2 hover:opacity-80"
          >
            {renderInline(node.children, { ...ctx, inLink: true })}
          </a>
        );
      case "image": {
        const renderImg = (extraClass?: string): JSX.Element => (
          <img
            src={node.src}
            alt={node.alt}
            loading="lazy"
            class={cn("block max-h-80 max-w-full rounded-lg object-contain", extraClass)}
          />
        );
        if (ctx.onImageClick && !ctx.inLink) {
          const onClick = ctx.onImageClick;
          return (
            <button
              type="button"
              aria-label={node.alt ? `View ${node.alt}` : "View image"}
              onClick={() => onClick(node.src, node.alt)}
              class="my-1 inline-block max-w-full cursor-zoom-in overflow-hidden rounded-lg border border-border transition-opacity hover:opacity-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              {renderImg()}
            </button>
          );
        }
        return renderImg("my-1 border border-border");
      }
    }
  });
}

/** Integer heading offset; fractional values truncate and non-finite ones fall back to 2. */
function normalizeHeadingOffset(raw: number | undefined): number {
  const offset = raw ?? 2;
  return Number.isFinite(offset) ? Math.trunc(offset) : 2;
}

function renderBlocks(blocks: Block[], ctx: RenderContext): JSX.Element {
  return blocks.map((block) => {
    switch (block.type) {
      case "heading": {
        const level = Math.min(6, Math.max(1, block.level + ctx.headingOffset));
        return (
          <Dynamic
            component={`h${level}`}
            class={HEADING_CLASSES[ctx.size][Math.min(6, Math.max(1, block.level)) - 1]}
          >
            {renderInline(parseInline(block.text), ctx)}
          </Dynamic>
        );
      }
      case "code":
        return (
          <CodeBlock
            code={block.code}
            {...(block.lang ? { language: block.lang } : {})}
            {...(ctx.highlight ? { highlight: ctx.highlight } : {})}
          />
        );
      case "table":
        return (
          <div class="overflow-x-auto rounded-lg border border-border">
            <table class={cn("w-full border-collapse text-left", ctx.size === "base" ? "text-sm" : "text-xs")}>
              <thead class="border-b border-border bg-muted/50">
                <tr>
                  {block.headers.map((cell, index) => {
                    const align = block.alignments[index];
                    return (
                      <th
                        scope="col"
                        class={cn("px-3 py-2 font-semibold text-foreground", alignClass(align))}
                        style={align ? { "text-align": align } : undefined}
                      >
                        {renderInline(parseInline(cell), ctx)}
                      </th>
                    );
                  })}
                </tr>
              </thead>
              <tbody class="divide-y divide-border/70">
                {block.rows.map((row) => (
                  <tr class="transition-colors hover:bg-muted/30">
                    {row.map((cell, index) => {
                      const align = block.alignments[index];
                      return (
                        <td
                          class={cn("px-3 py-2 text-foreground", alignClass(align))}
                          style={align ? { "text-align": align } : undefined}
                        >
                          {renderInline(parseInline(cell), ctx)}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        );
      case "list": {
        const items = block.items.map((item) => <li>{renderInline(parseInline(item), ctx)}</li>);
        return block.ordered ? (
          <ol class="list-decimal space-y-1 pl-5" start={block.start === 1 ? undefined : block.start}>
            {items}
          </ol>
        ) : (
          <ul class="list-disc space-y-1 pl-5">{items}</ul>
        );
      }
      case "quote":
        return (
          <blockquote class="border-l-2 border-border pl-3 text-muted-foreground">
            {renderBlocks(block.blocks, ctx)}
          </blockquote>
        );
      case "hr":
        return <hr class="border-border" />;
      case "p":
        return <p class="leading-relaxed">{renderInline(parseInline(block.text), ctx)}</p>;
    }
  });
}

/**
 * Renders a safe Markdown subset (headings, GFM tables, fenced syntax-highlighted
 * code blocks, lists, blockquotes, paragraphs, bold, italic, strikethrough,
 * inline code, safe images and links) as Solid JSX nodes.
 * Never uses `innerHTML`: raw HTML renders as text and only validated URLs become
 * links or images.
 *
 * @example
 * ```tsx
 * import { Markdown } from "@pelen/kit/ui";
 *
 * const source = "**Done.** See the [docs](https://example.com/docs).";
 * const view = <Markdown text={source} headingOffset={1} />;
 * ```
 */
export function Markdown(props: MarkdownProps): JSX.Element {
  const size = (): "sm" | "base" => (props.size === "base" ? "base" : "sm");
  return (
    <div
      class={cn(
        size() === "base" ? "space-y-3 break-words text-base" : "space-y-2 break-words text-sm",
        props.class,
      )}
    >
      {renderBlocks(parseBlocks(props.stripThinking ? stripThinking(props.text) : props.text), {
        headingOffset: normalizeHeadingOffset(props.headingOffset),
        size: size(),
        onImageClick: props.onImageClick,
        highlight: props.highlight,
      })}
    </div>
  );
}

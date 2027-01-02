import { createMemo, createUniqueId, For, Show, untrack, type JSX } from "solid-js";
import { Dynamic } from "solid-js/web";
import { cn } from "../cn.js";
import { CodeBlock, type CodeBlockProps } from "../code/code-block.js";
import { VideoPlayer } from "../media/video-player.js";
import {
  parseDocument,
  parseInline,
  safeHref,
  type Block,
  type Footnote,
  type Inline,
  type InlineRefs,
  type ListItem,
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
  refs: InlineRefs;
  /** The number of each footnote label. */
  notes: ReadonlyMap<string, number>;
  /** Keeps footnote ids apart between two documents on one page. */
  idPrefix: string;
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

const ALERT_CLASSES: Record<NonNullable<Extract<Block, { type: "quote" }>["alert"]>, string> = {
  note: "border-primary",
  tip: "border-success",
  important: "border-primary",
  warning: "border-warning",
  caution: "border-destructive",
};

function alignClass(align: TableAlign): string | undefined {
  if (align === "right") {
    return "text-right";
  }
  if (align === "center") {
    return "text-center";
  }
  return undefined;
}

/** Scrolls to a footnote without changing the address, which a router may own. */
function scrollTo(root: Element | null, selector: string): void {
  root?.querySelector(selector)?.scrollIntoView?.({ block: "nearest" });
}

function hasVideo(nodes: Inline[]): boolean {
  return nodes.some((node) => node.type === "video" || ("children" in node && hasVideo(node.children)));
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
            title={node.title}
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
            title={node.title}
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
      case "video":
        return (
          <VideoPlayer
            src={node.src}
            {...(node.label ? { title: node.label } : {})}
            {...(node.poster ? { poster: node.poster } : {})}
            maxHeight="20rem"
            class="my-1 max-w-lg"
          />
        );
      case "footnote": {
        const number = ctx.notes.get(node.label) ?? 0;
        const id = `${ctx.idPrefix}-note-${number}`;
        return (
          <sup data-footnote-ref={number}>
            <a
              href={`#${id}`}
              class="px-0.5 font-medium text-primary hover:underline"
              onClick={(event) => {
                event.preventDefault();
                scrollTo(event.currentTarget.closest("[data-markdown]"), `#${id}`);
              }}
            >
              {number}
            </a>
          </sup>
        );
      }
    }
  });
}

/** Integer heading offset; fractional values truncate and non-finite ones fall back to 2. */
function normalizeHeadingOffset(raw: number | undefined): number {
  const offset = raw ?? 2;
  return Number.isFinite(offset) ? Math.trunc(offset) : 2;
}

function renderLine(text: string, ctx: RenderContext): JSX.Element {
  return renderInline(parseInline(text, ctx.refs), ctx);
}

/** A paragraph, or a `div` around a player, which a paragraph cannot hold. */
function renderParagraph(text: string, ctx: RenderContext): JSX.Element {
  const nodes = parseInline(text, ctx.refs);
  return (
    <Dynamic component={hasVideo(nodes) ? "div" : "p"} class="leading-relaxed">
      {renderInline(nodes, ctx)}
    </Dynamic>
  );
}

/** A tight list shows its paragraphs as plain lines. */
function renderItemBlocks(blocks: Block[], tight: boolean, ctx: RenderContext): JSX.Element {
  return blocks.map((block) =>
    tight && block.type === "p" ? renderLine(block.text, ctx) : renderBlock(block, ctx),
  );
}

function renderItem(item: ListItem, tight: boolean, ctx: RenderContext): JSX.Element {
  if (item.task === undefined) {
    return <li class={tight ? undefined : "space-y-2"}>{renderItemBlocks(item.blocks, tight, ctx)}</li>;
  }
  const id = createUniqueId();
  const [first, ...rest] = item.blocks;
  const label = first?.type === "p" ? first : undefined;
  return (
    <li class="list-none">
      <input
        type="checkbox"
        checked={item.task}
        disabled
        class="-ml-5 mr-1.5 align-middle accent-primary"
        {...(label ? { "aria-labelledby": id } : { "aria-label": item.task ? "[x]" : "[ ]" })}
      />
      <Show when={label}>
        <span id={id}>{renderLine(label!.text, ctx)}</span>
      </Show>
      {renderItemBlocks(label ? rest : item.blocks, tight, ctx)}
    </li>
  );
}

function renderBlock(block: Block, ctx: RenderContext): JSX.Element {
  switch (block.type) {
    case "heading": {
      const level = Math.min(6, Math.max(1, block.level + ctx.headingOffset));
      // A heading cannot hold a player, so a video shows its label.
      const nodes = parseInline(block.text, ctx.refs).map(
        (node): Inline => (node.type === "video" ? { type: "text", text: node.label } : node),
      );
      return (
        <Dynamic
          component={`h${level}`}
          class={HEADING_CLASSES[ctx.size][Math.min(6, Math.max(1, block.level)) - 1]}
        >
          {renderInline(nodes, ctx)}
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
                      {renderLine(cell, ctx)}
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
                        {renderLine(cell, ctx)}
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
      const items = block.items.map((item) => renderItem(item, block.tight, ctx));
      const spacing = block.tight ? "space-y-1" : "space-y-2";
      return block.ordered ? (
        <ol class={cn("list-decimal pl-5", spacing)} start={block.start === 1 ? undefined : block.start}>
          {items}
        </ol>
      ) : (
        <ul class={cn("list-disc pl-5", spacing)}>{items}</ul>
      );
    }
    case "quote":
      return (
        <blockquote
          data-alert={block.alert}
          class={cn(
            "space-y-2 border-l-2 pl-3",
            block.alert ? ALERT_CLASSES[block.alert] : "border-border text-muted-foreground",
          )}
        >
          <Show when={block.alert}>
            {(alert) => <p class="font-semibold">{alert().charAt(0).toUpperCase() + alert().slice(1)}</p>}
          </Show>
          {block.blocks.map((inner) => renderBlock(inner, ctx))}
        </blockquote>
      );
    case "hr":
      return <hr class="border-border" />;
    case "p":
      return renderParagraph(block.text, ctx);
  }
}

function renderFootnotes(footnotes: Footnote[], ctx: RenderContext): JSX.Element {
  return (
    <section data-footnotes class="space-y-2 text-muted-foreground">
      <hr class="border-border" />
      <ol class="list-decimal space-y-1 pl-5">
        {footnotes.map((note, index) => {
          const number = index + 1;
          const last = note.blocks[note.blocks.length - 1];
          const back = (
            <button
              type="button"
              aria-label={`\u21a9 ${number}`}
              class="ml-1 cursor-pointer text-primary hover:underline"
              onClick={(event) =>
                scrollTo(event.currentTarget.closest("[data-markdown]"), `[data-footnote-ref="${number}"]`)
              }
            >
              {"\u21a9"}
            </button>
          );
          return (
            <li id={`${ctx.idPrefix}-note-${number}`} class="space-y-1">
              {(last?.type === "p" ? note.blocks.slice(0, -1) : note.blocks).map((block) =>
                renderBlock(block, ctx),
              )}
              <Show when={last?.type === "p"} fallback={back}>
                <p class="leading-relaxed">
                  {renderLine(last?.type === "p" ? last.text : "", ctx)}
                  {back}
                </p>
              </Show>
            </li>
          );
        })}
      </ol>
    </section>
  );
}

/**
 * Renders GitHub-flavored Markdown as Solid JSX nodes: headings, emphasis and strikethrough, nested
 * and task lists, tables, blockquotes and alerts, fenced and indented code, footnotes, links,
 * autolinks, images and videos. Every soft line break stays a line break.
 * Never uses `innerHTML`: raw HTML renders as text and only validated URLs become
 * links or media.
 *
 * @remarks Only `![alt](https://…)` loads from another site on its own. A video plays inline when its
 * address is a path on the page's own site, written as `![label](/clip.mp4)` or `[label](/clip.mp4)`.
 * Links are absolute `http:`, `https:` and `mailto:` URLs.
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
  const idPrefix = createUniqueId();
  const document = createMemo(() =>
    parseDocument(props.stripThinking ? stripThinking(props.text) : props.text),
  );
  // An unchanged block keeps its elements while a reply streams, so a video keeps playing.
  const blocks = createMemo<{ key: string; block: Block }[]>(
    (previous) =>
      document().blocks.map((block, index) => {
        const key = JSON.stringify(block);
        const old = previous[index];
        return old?.key === key ? old : { key, block };
      }),
    [],
  );
  // What every block depends on besides its own source.
  const refsKey = createMemo(() =>
    JSON.stringify([[...document().links], document().footnotes.map((note) => note.label)]),
  );
  const context = createMemo((): RenderContext => {
    refsKey();
    const { links, footnotes } = untrack(document);
    const notes = new Map(footnotes.map((note, index) => [note.label, index + 1]));
    return {
      headingOffset: normalizeHeadingOffset(props.headingOffset),
      size: size(),
      onImageClick: props.onImageClick,
      highlight: props.highlight,
      refs: { links, footnotes: new Set(notes.keys()) },
      notes,
      idPrefix,
    };
  });
  const footnoteKey = createMemo(() => {
    const { footnotes } = document();
    return footnotes.length > 0 && JSON.stringify(footnotes);
  });
  return (
    <div
      data-markdown
      class={cn(
        size() === "base" ? "space-y-3 break-words text-base" : "space-y-2 break-words text-sm",
        props.class,
      )}
    >
      <Show when={context()} keyed>
        {(ctx) => (
          <>
            <For each={blocks()}>{(entry) => renderBlock(entry.block, ctx)}</For>
            <Show when={footnoteKey()} keyed>
              {(key) => renderFootnotes(JSON.parse(key as string) as Footnote[], ctx)}
            </Show>
          </>
        )}
      </Show>
    </div>
  );
}

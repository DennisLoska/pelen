import type { JSX } from "solid-js";
import { Dynamic } from "solid-js/web";
import { cn } from "../cn.js";

/** Props for {@link Markdown}. */
export interface MarkdownProps {
  /** Markdown source. Raw HTML is never interpreted; it renders as plain text. */
  text: string;
  /** Added to the `#` count to pick the heading tag (clamped to h1..h6). @default 2 */
  headingOffset?: number;
  /** Additional classes merged onto the root element. */
  class?: string;
}

const SAFE_PROTOCOLS: ReadonlySet<string> = new Set(["http:", "https:", "mailto:"]);
// eslint-disable-next-line no-control-regex
const CONTROL_CHARS = /[\u0000-\u001f\u007f]/;
const MAX_DEPTH = 8;

/**
 * Returns the trimmed `href` when it is an absolute `http:`, `https:` or
 * `mailto:` URL, otherwise `null`. Rejects `javascript:`, `data:`, `vbscript:`,
 * relative URLs and anything containing control characters.
 */
export function safeHref(href: string): string | null {
  const trimmed = href.trim();
  if (trimmed.length === 0 || CONTROL_CHARS.test(trimmed)) {
    return null;
  }
  try {
    return SAFE_PROTOCOLS.has(new URL(trimmed).protocol) ? trimmed : null;
  } catch {
    return null;
  }
}

type Inline =
  | { type: "text"; text: string }
  | { type: "code"; text: string }
  | { type: "strong"; children: Inline[] }
  | { type: "em"; children: Inline[] }
  | { type: "link"; href: string; children: Inline[] };

type Block =
  | { type: "heading"; level: number; text: string }
  | { type: "code"; lang: string; code: string }
  | { type: "list"; ordered: boolean; start: number; items: string[] }
  | { type: "quote"; blocks: Block[] }
  | { type: "hr" }
  | { type: "p"; text: string };

const ESCAPABLE = "\\`*_[]()#>-+.!~";

/** Index of the bracket closing the one at `open`, honoring nesting, or -1. */
function findClosing(src: string, open: number, openCh: string, closeCh: string): number {
  let depth = 0;
  for (let i = open; i < src.length; i += 1) {
    const ch = src[i];
    if (ch === "\\") {
      i += 1;
    } else if (ch === openCh) {
      depth += 1;
    } else if (ch === closeCh) {
      depth -= 1;
      if (depth === 0) {
        return i;
      }
    }
  }
  return -1;
}

/** Index of the single `*` closing an emphasis opened at `start`, or -1. */
function findEmphasisEnd(src: string, start: number): number {
  for (let j = start; j < src.length; j += 1) {
    if (src[j] !== "*") {
      continue;
    }
    if (src[j + 1] === "*") {
      j += 1;
      continue;
    }
    if (src[j - 1] !== " ") {
      return j;
    }
  }
  return -1;
}

function parseInline(src: string, depth = 0): Inline[] {
  const out: Inline[] = [];
  let buf = "";
  const flush = (): void => {
    if (buf.length > 0) {
      out.push({ type: "text", text: buf });
      buf = "";
    }
  };
  const nested = depth < MAX_DEPTH;
  let i = 0;
  while (i < src.length) {
    const ch = src.charAt(i);
    const nextCh = src.charAt(i + 1);
    if (ch === "\\" && nextCh !== "" && ESCAPABLE.includes(nextCh)) {
      buf += nextCh;
      i += 2;
      continue;
    }
    if (ch === "`") {
      const end = src.indexOf("`", i + 1);
      if (end > i + 1) {
        flush();
        out.push({ type: "code", text: src.slice(i + 1, end) });
        i = end + 1;
        continue;
      }
    }
    if (nested && ch === "*" && nextCh === "*") {
      const end = src.indexOf("**", i + 2);
      if (end > i + 2) {
        flush();
        out.push({ type: "strong", children: parseInline(src.slice(i + 2, end), depth + 1) });
        i = end + 2;
        continue;
      }
    }
    if (nested && ch === "*" && nextCh !== "" && nextCh !== " " && nextCh !== "*") {
      const end = findEmphasisEnd(src, i + 2);
      if (end !== -1) {
        flush();
        out.push({ type: "em", children: parseInline(src.slice(i + 1, end), depth + 1) });
        i = end + 1;
        continue;
      }
    }
    if (ch === "[") {
      const labelEnd = findClosing(src, i, "[", "]");
      const hrefEnd = labelEnd !== -1 && src[labelEnd + 1] === "(" ? findClosing(src, labelEnd + 1, "(", ")") : -1;
      if (hrefEnd !== -1) {
        const href = safeHref(src.slice(labelEnd + 2, hrefEnd));
        if (href !== null && nested) {
          flush();
          out.push({ type: "link", href, children: parseInline(src.slice(i + 1, labelEnd), depth + 1) });
        } else {
          // Unsafe or unsupported target: keep the raw markdown visible as plain text.
          buf += src.slice(i, hrefEnd + 1);
        }
        i = hrefEnd + 1;
        continue;
      }
    }
    buf += ch;
    i += 1;
  }
  flush();
  return out;
}

const FENCE_RE = /^\s*(`{3,}|~{3,})\s*([^\s`~]*)/;
const HEADING_RE = /^\s{0,3}(#{1,6})\s+(.*?)(?:\s+#+)?\s*$/;
const HR_RE = /^\s{0,3}([-*_])(?:\s*\1){2,}\s*$/;
const QUOTE_RE = /^\s{0,3}>\s?(.*)$/;
const UL_RE = /^\s*[-*+]\s+(.*)$/;
const OL_RE = /^\s*(\d{1,9})[.)]\s+(.*)$/;

function startsBlock(line: string): boolean {
  return (
    FENCE_RE.test(line) ||
    HEADING_RE.test(line) ||
    HR_RE.test(line) ||
    QUOTE_RE.test(line) ||
    UL_RE.test(line) ||
    OL_RE.test(line)
  );
}

function isClosingFence(line: string, marker: string): boolean {
  const trimmed = line.trim();
  return trimmed.length >= marker.length && trimmed === marker.charAt(0).repeat(trimmed.length);
}

function parseBlocks(text: string, depth = 0): Block[] {
  const lines = text.replace(/\r\n?/g, "\n").split("\n");
  const blocks: Block[] = [];
  let i = 0;
  const at = (index: number): string => lines[index] ?? "";
  while (i < lines.length) {
    const line = at(i);
    if (line.trim() === "") {
      i += 1;
      continue;
    }

    const fence = FENCE_RE.exec(line);
    if (fence) {
      const marker = fence[1] ?? "```";
      const body: string[] = [];
      i += 1;
      while (i < lines.length && !isClosingFence(at(i), marker)) {
        body.push(at(i));
        i += 1;
      }
      i += 1;
      blocks.push({ type: "code", lang: fence[2] ?? "", code: body.join("\n") });
      continue;
    }

    const heading = HEADING_RE.exec(line);
    if (heading) {
      blocks.push({ type: "heading", level: (heading[1] ?? "#").length, text: heading[2] ?? "" });
      i += 1;
      continue;
    }

    if (HR_RE.test(line)) {
      blocks.push({ type: "hr" });
      i += 1;
      continue;
    }

    if (QUOTE_RE.test(line)) {
      const inner: string[] = [];
      let match: RegExpExecArray | null;
      while (i < lines.length && (match = QUOTE_RE.exec(at(i)))) {
        inner.push(match[1] ?? "");
        i += 1;
      }
      const joined = inner.join("\n");
      blocks.push({
        type: "quote",
        blocks: depth < MAX_DEPTH ? parseBlocks(joined, depth + 1) : [{ type: "p", text: joined }],
      });
      continue;
    }

    const ordered = OL_RE.exec(line);
    if (ordered || UL_RE.test(line)) {
      const re = ordered ? OL_RE : UL_RE;
      const items: string[] = [];
      while (i < lines.length) {
        const current = at(i);
        const item = re.exec(current);
        if (item) {
          items.push((ordered ? item[2] : item[1]) ?? "");
          i += 1;
          continue;
        }
        if (current.trim() === "") {
          // Loose list: keep going when the next non-blank line continues it.
          let j = i;
          while (j < lines.length && at(j).trim() === "") {
            j += 1;
          }
          if (j < lines.length && re.test(at(j))) {
            i = j;
            continue;
          }
          break;
        }
        if (/^\s+\S/.test(current) && !startsBlock(current)) {
          items[items.length - 1] += `\n${current.trim()}`;
          i += 1;
          continue;
        }
        break;
      }
      blocks.push({
        type: "list",
        ordered: ordered !== null,
        start: ordered ? Number(ordered[1]) : 1,
        items,
      });
      continue;
    }

    const para: string[] = [line.trim()];
    i += 1;
    while (i < lines.length && at(i).trim() !== "" && !startsBlock(at(i))) {
      para.push(at(i).trim());
      i += 1;
    }
    blocks.push({ type: "p", text: para.join("\n") });
  }
  return blocks;
}

function renderText(text: string): JSX.Element {
  const segments = text.split("\n");
  return segments.flatMap((segment, index) => (index === 0 ? [segment] : [<br />, segment]));
}

function renderInline(nodes: Inline[]): JSX.Element {
  return nodes.map((node) => {
    switch (node.type) {
      case "text":
        return renderText(node.text);
      case "code":
        return <code class="rounded bg-muted px-1 py-0.5 font-mono text-[0.85em]">{node.text}</code>;
      case "strong":
        return <strong class="font-semibold">{renderInline(node.children)}</strong>;
      case "em":
        return <em>{renderInline(node.children)}</em>;
      case "link":
        return (
          <a
            href={node.href}
            target="_blank"
            rel="noopener noreferrer"
            class="text-primary underline underline-offset-2 hover:opacity-80"
          >
            {renderInline(node.children)}
          </a>
        );
    }
  });
}

function renderBlocks(blocks: Block[], headingOffset: number): JSX.Element {
  return blocks.map((block) => {
    switch (block.type) {
      case "heading": {
        const level = Math.min(6, Math.max(1, block.level + headingOffset));
        return (
          <Dynamic component={`h${level}`} class="font-semibold leading-tight">
            {renderInline(parseInline(block.text))}
          </Dynamic>
        );
      }
      case "code":
        return (
          <pre class="overflow-x-auto rounded-md bg-muted p-3 text-xs">
            <code class="font-mono" data-lang={block.lang || undefined}>
              {block.code}
            </code>
          </pre>
        );
      case "list": {
        const items = block.items.map((item) => <li>{renderInline(parseInline(item))}</li>);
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
            {renderBlocks(block.blocks, headingOffset)}
          </blockquote>
        );
      case "hr":
        return <hr class="border-border" />;
      case "p":
        return <p class="leading-relaxed">{renderInline(parseInline(block.text))}</p>;
    }
  });
}

/**
 * Renders a safe Markdown subset (headings, fenced code, lists, blockquotes,
 * paragraphs, bold, italic, inline code and links) as Solid JSX nodes.
 * Never uses `innerHTML`: raw HTML renders as text and only `http:`,
 * `https:` and `mailto:` links become anchors.
 */
export function Markdown(props: MarkdownProps): JSX.Element {
  return (
    <div class={cn("space-y-2 break-words text-sm", props.class)}>
      {renderBlocks(parseBlocks(props.text), props.headingOffset ?? 2)}
    </div>
  );
}

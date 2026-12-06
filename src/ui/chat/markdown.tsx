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

/**
 * Whether the character at `index` is backslash-escaped. Escape status is a
 * local property: an odd run of backslashes right before it (`\\` always pairs).
 */
function isEscaped(src: string, index: number): boolean {
  let count = 0;
  for (let k = index - 1; k >= 0 && src.charCodeAt(k) === 92; k -= 1) {
    count += 1;
  }
  return count % 2 === 1;
}

function isWhitespace(ch: string): boolean {
  return ch === "" || /\s/.test(ch);
}

/**
 * Pairs every unescaped `openCh` with its nesting-aware `closeCh` in one pass,
 * so link detection stays linear even for thousands of unmatched brackets.
 */
function matchPairs(src: string, openCh: string, closeCh: string): Map<number, number> {
  const pairs = new Map<number, number>();
  const stack: number[] = [];
  for (let i = 0; i < src.length; i += 1) {
    const ch = src[i];
    if (ch === "\\") {
      i += 1;
    } else if (ch === openCh) {
      stack.push(i);
    } else if (ch === closeCh) {
      const open = stack.pop();
      if (open !== undefined) {
        pairs.set(open, i);
      }
    }
  }
  return pairs;
}

/** Length of the run of unescaped `*` starting at `start` (0 if none). */
function starRun(src: string, start: number): number {
  let end = start;
  while (src[end] === "*" && (end === start ? !isEscaped(src, end) : true)) {
    end += 1;
  }
  return end - start;
}

type Need = 1 | 2 | 3;

/**
 * Finds the closing delimiter for an emphasis of `need` stars searched from
 * `from`. Returns the index where the closing stars begin (the last `need`
 * stars of a closing run), or -1. Failed searches record a watermark: closer
 * validity never depends on the opener, so a search that fails from `p` also
 * fails from any later position, keeping parsing linear.
 */
function createCloserFinder(src: string): (from: number, need: Need) => number {
  const failedFrom: Record<Need, number> = { 1: Infinity, 2: Infinity, 3: Infinity };
  return (from, need) => {
    if (from >= failedFrom[need]) {
      return -1;
    }
    let j = from;
    while (j < src.length) {
      const ch = src[j];
      if (ch === "\\") {
        j += ESCAPABLE.includes(src.charAt(j + 1)) ? 2 : 1;
        continue;
      }
      if (ch !== "*") {
        j += 1;
        continue;
      }
      const run = starRun(src, j);
      const canClose = !isWhitespace(src.charAt(j - 1));
      if (canClose) {
        if (need === 1 && run !== 2) {
          return j + run - 1;
        }
        if (need === 2 && run >= 2) {
          return j + run - 2;
        }
        if (need === 3 && run >= 3) {
          return j + run - 3;
        }
      }
      j += run;
    }
    failedFrom[need] = Math.min(failedFrom[need], from);
    return -1;
  };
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
  const brackets = matchPairs(src, "[", "]");
  const parens = matchPairs(src, "(", ")");
  const findCloser = createCloserFinder(src);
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
    if (ch === "*") {
      // Never zero: an escaped `*` was already consumed by the escape branch above.
      const run = Math.max(1, starRun(src, i));
      const contentStart = i + run;
      if (nested && !isWhitespace(src.charAt(contentStart))) {
        let matched = false;
        // Try the widest emphasis first (`***` = strong + em), then narrower ones;
        // any surplus opening stars stay literal.
        for (let need = Math.min(run, 3); need >= 1; need -= 1) {
          const closer = findCloser(contentStart, need as Need);
          if (closer === -1) {
            continue;
          }
          buf += "*".repeat(run - need);
          flush();
          const children = parseInline(src.slice(contentStart, closer), depth + 1);
          if (need === 3) {
            out.push({ type: "strong", children: [{ type: "em", children }] });
          } else {
            out.push({ type: need === 2 ? "strong" : "em", children });
          }
          i = closer + need;
          matched = true;
          break;
        }
        if (matched) {
          continue;
        }
      }
      buf += "*".repeat(run);
      i = contentStart;
      continue;
    }
    if (ch === "[") {
      const labelEnd = brackets.get(i) ?? -1;
      const hrefEnd = labelEnd !== -1 && src[labelEnd + 1] === "(" ? (parens.get(labelEnd + 1) ?? -1) : -1;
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

// A complete opening fence line: backtick info strings may not contain backticks.
const FENCE_RE = /^\s*(?:(`{3,})([^`]*)|(~{3,})(.*))$/;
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
      const marker = fence[1] ?? fence[3] ?? "```";
      const lang = (fence[2] ?? fence[4] ?? "").trim().split(/\s+/)[0] ?? "";
      const body: string[] = [];
      i += 1;
      while (i < lines.length && !isClosingFence(at(i), marker)) {
        body.push(at(i));
        i += 1;
      }
      i += 1;
      blocks.push({ type: "code", lang, code: body.join("\n") });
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

/** Integer heading offset; fractional values truncate and non-finite ones fall back to 2. */
function normalizeHeadingOffset(raw: number | undefined): number {
  const offset = raw ?? 2;
  return Number.isFinite(offset) ? Math.trunc(offset) : 2;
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
      {renderBlocks(parseBlocks(props.text), normalizeHeadingOffset(props.headingOffset))}
    </div>
  );
}

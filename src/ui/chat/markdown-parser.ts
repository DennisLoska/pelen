import { safeMediaUrl } from "../../chat/index.js";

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

export type TableAlign = "left" | "center" | "right" | undefined;

export type Inline =
  | { type: "text"; text: string }
  | { type: "code"; text: string }
  | { type: "strong"; children: Inline[] }
  | { type: "em"; children: Inline[] }
  | { type: "del"; children: Inline[] }
  | { type: "link"; href: string; children: Inline[] }
  | { type: "image"; src: string; alt: string };

export type Block =
  | { type: "heading"; level: number; text: string }
  | { type: "code"; lang: string; code: string }
  | { type: "table"; headers: string[]; alignments: TableAlign[]; rows: string[][] }
  | { type: "list"; ordered: boolean; start: number; items: string[] }
  | { type: "quote"; blocks: Block[] }
  | { type: "hr" }
  | { type: "p"; text: string };

const ESCAPABLE = "\\`*_[]()#>-+.!~|";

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
 * so link and image detection stays linear even for thousands of unmatched brackets.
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
 * `from`. Failed searches record a watermark so parsing stays linear.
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

/**
 * Linear-time closer finder for GFM `~~strikethrough~~` delimiters.
 * Failed searches record a watermark so unmatched `~~` never goes quadratic.
 */
function createStrikeCloserFinder(src: string): (from: number) => number {
  let failedFrom = Infinity;
  return (from) => {
    if (from >= failedFrom) {
      return -1;
    }
    let j = from;
    while (j < src.length - 1) {
      const ch = src[j];
      if (ch === "\\") {
        j += ESCAPABLE.includes(src.charAt(j + 1)) ? 2 : 1;
        continue;
      }
      if (ch === "~" && src[j + 1] === "~" && !isWhitespace(src.charAt(j - 1))) {
        return j;
      }
      j += 1;
    }
    failedFrom = Math.min(failedFrom, from);
    return -1;
  };
}

function unescapeText(raw: string): string {
  let out = "";
  for (let i = 0; i < raw.length; i += 1) {
    const ch = raw.charAt(i);
    const next = raw.charAt(i + 1);
    if (ch === "\\" && next !== "" && ESCAPABLE.includes(next)) {
      out += next;
      i += 1;
    } else {
      out += ch;
    }
  }
  return out;
}

export function parseInline(src: string, depth = 0): Inline[] {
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
  const findStrikeCloser = createStrikeCloserFinder(src);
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
    if (ch === "~" && nextCh === "~") {
      const contentStart = i + 2;
      if (nested && !isWhitespace(src.charAt(contentStart))) {
        const closer = findStrikeCloser(contentStart);
        if (closer > contentStart) {
          flush();
          out.push({
            type: "del",
            children: parseInline(src.slice(contentStart, closer), depth + 1),
          });
          i = closer + 2;
          continue;
        }
      }
      buf += "~~";
      i = contentStart;
      continue;
    }
    if (ch === "*") {
      // Never zero: an escaped `*` was already consumed by the escape branch above.
      const run = Math.max(1, starRun(src, i));
      const contentStart = i + run;
      if (nested && !isWhitespace(src.charAt(contentStart))) {
        let matched = false;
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
    if (ch === "!" && nextCh === "[") {
      const altEnd = brackets.get(i + 1) ?? -1;
      const urlEnd =
        altEnd !== -1 && src[altEnd + 1] === "(" ? (parens.get(altEnd + 1) ?? -1) : -1;
      if (urlEnd !== -1) {
        const rawUrl = src.slice(altEnd + 2, urlEnd);
        const safeSrc = safeMediaUrl(rawUrl, { allowBlob: false });
        if (safeSrc !== null) {
          flush();
          out.push({
            type: "image",
            src: safeSrc,
            alt: unescapeText(src.slice(i + 2, altEnd)),
          });
        } else {
          buf += src.slice(i, urlEnd + 1);
        }
        i = urlEnd + 1;
        continue;
      }
    }
    if (ch === "[") {
      const labelEnd = brackets.get(i) ?? -1;
      const hrefEnd =
        labelEnd !== -1 && src[labelEnd + 1] === "(" ? (parens.get(labelEnd + 1) ?? -1) : -1;
      if (hrefEnd !== -1) {
        const href = safeHref(src.slice(labelEnd + 2, hrefEnd));
        if (href !== null && nested) {
          flush();
          out.push({
            type: "link",
            href,
            children: parseInline(src.slice(i + 1, labelEnd), depth + 1),
          });
        } else {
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
const TABLE_SEP_CELL_RE = /^:?-{1,}:?$/;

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

function splitTableRow(line: string): string[] {
  let trimmed = line.trim();
  if (trimmed.startsWith("|")) {
    trimmed = trimmed.slice(1);
  }
  if (trimmed.endsWith("|") && !isEscaped(trimmed, trimmed.length - 1)) {
    trimmed = trimmed.slice(0, -1);
  }
  const cells: string[] = [];
  let cur = "";
  for (let i = 0; i < trimmed.length; i += 1) {
    const ch = trimmed.charAt(i);
    if (ch === "\\" && trimmed.charAt(i + 1) === "|") {
      cur += "|";
      i += 1;
    } else if (ch === "|") {
      cells.push(cur.trim());
      cur = "";
    } else {
      cur += ch;
    }
  }
  cells.push(cur.trim());
  return cells;
}

function parseTableHeader(
  headerLine: string,
  separatorLine: string,
): { headers: string[]; alignments: TableAlign[] } | null {
  if (!headerLine.includes("|") || !separatorLine.includes("|")) {
    return null;
  }
  const headers = splitTableRow(headerLine);
  const sepCells = splitTableRow(separatorLine);
  if (headers.length === 0 || headers.length !== sepCells.length) {
    return null;
  }
  const alignments: TableAlign[] = [];
  for (const cell of sepCells) {
    if (!TABLE_SEP_CELL_RE.test(cell)) {
      return null;
    }
    const left = cell.startsWith(":");
    const right = cell.endsWith(":");
    alignments.push(left && right ? "center" : right ? "right" : left ? "left" : undefined);
  }
  return { headers, alignments };
}

function normalizeRow(cells: string[], width: number): string[] {
  if (cells.length === width) {
    return cells;
  }
  if (cells.length > width) {
    return cells.slice(0, width);
  }
  return [...cells, ...Array.from({ length: width - cells.length }, () => "")];
}

export function parseBlocks(text: string, depth = 0): Block[] {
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

    const tableHeader = i + 1 < lines.length ? parseTableHeader(line, at(i + 1)) : null;
    if (tableHeader) {
      i += 2;
      const rows: string[][] = [];
      while (i < lines.length) {
        const current = at(i);
        if (current.trim() === "" || startsBlock(current) || !current.includes("|")) {
          break;
        }
        rows.push(normalizeRow(splitTableRow(current), tableHeader.headers.length));
        i += 1;
      }
      blocks.push({
        type: "table",
        headers: tableHeader.headers,
        alignments: tableHeader.alignments,
        rows,
      });
      continue;
    }

    const para: string[] = [line.trim()];
    i += 1;
    while (
      i < lines.length &&
      at(i).trim() !== "" &&
      !startsBlock(at(i)) &&
      !(i + 1 < lines.length && parseTableHeader(at(i), at(i + 1)) !== null)
    ) {
      para.push(at(i).trim());
      i += 1;
    }
    blocks.push({ type: "p", text: para.join("\n") });
  }
  return blocks;
}

import {
  decodeText,
  isEscaped,
  isUsableTarget,
  MAX_DEPTH,
  normalizeLabel,
  type LinkTarget,
} from "./markdown-inline.js";

export type TableAlign = "left" | "center" | "right" | undefined;

export type AlertKind = "note" | "tip" | "important" | "warning" | "caution";

export interface ListItem {
  /** Set for a task list item: whether it is checked. */
  task?: boolean;
  blocks: Block[];
}

export type Block =
  | { type: "heading"; level: number; text: string }
  | { type: "code"; lang: string; code: string }
  | { type: "table"; headers: string[]; alignments: TableAlign[]; rows: string[][] }
  | { type: "list"; ordered: boolean; start: number; tight: boolean; items: ListItem[] }
  | { type: "quote"; alert?: AlertKind; blocks: Block[] }
  | { type: "hr" }
  | { type: "p"; text: string };

export interface Footnote {
  label: string;
  blocks: Block[];
}

export interface MarkdownDocument {
  blocks: Block[];
  /** Definitions of reference links, by normalized label. */
  links: Map<string, LinkTarget>;
  /** In the order of their first reference. */
  footnotes: Footnote[];
}

// A complete opening fence line: backtick info strings may not contain backticks.
export const FENCE_RE = /^\s*(?:(`{3,})([^`]*)|(~{3,})(.*))$/;
const HEADING_RE = /^\s{0,3}(#{1,6})\s+([\s\S]*)$/;
const SETEXT_RE = /^ {0,3}(=+|-{2,})[ \t]*$/;
const HR_RE = /^\s{0,3}([-*_])(?:\s*\1){2,}\s*$/;
const QUOTE_RE = /^\s{0,3}>\s?(.*)$/;
const ALERT_RE = /^\[!(note|tip|important|warning|caution)\]\s*$/i;
// A marker needs a space after it, then the text of the item. The last group never fails, so a line
// is not tried again at every length of that space.
const LIST_RE = /^([ \t]*)([-*+]|(\d{1,9})[.)])([ \t]+)([\s\S]*)$/;
const TASK_RE = /^\[([ xX])\](?:[ \t]+|$)/;
const LINK_DEFINITION_RE =
  /^ {0,3}\[((?:[^[\]\\]|\\.){1,999})\]:[ \t]*(<[^<>]*>|\S+)(?:[ \t]+("[^"]*"|'[^']*'|\([^()]*\)))?[ \t]*$/;
// The last group never fails, as in `LIST_RE`.
const FOOTNOTE_DEFINITION_RE = /^ {0,3}\[\^([^[\]\s]+)\]:[ \t]*([\s\S]*)$/;
// What can stand before a fence on its line: list markers, task boxes and footnote labels. Every
// repeat starts with a character that is no space, so the match is linear.
const MARKERS_RE = /^[ \t]*(?:(?:[-*+]|\d{1,9}[.)]|\[[ xX]\]|\[\^[^[\]\s]+\]:)[ \t]+)*/;
const FOOTNOTE_REFERENCE_RE = /\[\^([^[\]\s]+)\]/g;
const TABLE_SEP_CELL_RE = /^:?-{1,}:?$/;

interface Definitions {
  links: Map<string, LinkTarget>;
  footnotes: Map<string, Block[]>;
}

/** Columns of leading whitespace, with tab stops of four, and the characters they take. */
function indentOf(line: string, limit = Infinity): { columns: number; length: number } {
  let columns = 0;
  let length = 0;
  while (columns < limit) {
    const ch = line.charAt(length);
    if (ch === " ") columns += 1;
    else if (ch === "\t") columns += 4 - (columns % 4);
    else break;
    length += 1;
  }
  return { columns, length };
}

function stripColumns(line: string, count: number): string {
  const { columns, length } = indentOf(line, count);
  return " ".repeat(Math.max(0, columns - count)) + line.slice(length);
}

function isBlank(line: string): boolean {
  return line.trim() === "";
}

function startsBlock(line: string): boolean {
  return (
    FENCE_RE.test(line) ||
    HEADING_RE.test(line) ||
    HR_RE.test(line) ||
    QUOTE_RE.test(line) ||
    LIST_RE.test(line) ||
    FOOTNOTE_DEFINITION_RE.test(line)
  );
}

export function isClosingFence(line: string, marker: string): boolean {
  const trimmed = line.trim();
  return trimmed.length >= marker.length && trimmed === marker.charAt(0).repeat(trimmed.length);
}

/** The marker of the fence that is open after `line`, given the one open before it. */
function openFence(open: string | undefined, line: string): string | undefined {
  if (open) return isClosingFence(line, open) ? undefined : open;
  const fence = FENCE_RE.exec(line.replace(MARKERS_RE, ""));
  return fence?.[1] ?? fence?.[3];
}

/**
 * Whether `line` is a fence indented less than the content of a list item or footnote. As in CommonMark
 * it is then not part of it, and runs to its own closer whatever lines the code holds.
 */
function fenceOutside(line: string, content: number): boolean {
  return FENCE_RE.test(line) && indentOf(line).columns < content;
}

/**
 * The closing line of a fence that runs on in lines indented less than the fence itself, as agents
 * write them. `null` ends the list item or footnote before such a line, as in CommonMark: when the
 * next one starts first, when another fence with a language does, or when the fence never closes.
 */
function fenceEnd(
  lines: string[],
  from: number,
  marker: string,
  indent: number,
  footnote: boolean,
): number | null {
  for (let j = from; j < lines.length; j += 1) {
    const line = lines[j] ?? "";
    if (isClosingFence(line, marker)) return j;
    // A footnote may start up to three columns in. Stopping at each one also keeps this linear.
    if (footnote && FOOTNOTE_DEFINITION_RE.test(line)) return null;
    if (isBlank(line) || indentOf(line).columns >= indent) continue;
    if (LIST_RE.test(line) || FOOTNOTE_DEFINITION_RE.test(line)) return null;
    const opening = FENCE_RE.exec(line);
    const info = opening?.[2] ?? opening?.[4];
    if ((opening?.[1] ?? opening?.[3])?.startsWith(marker) && info?.trim()) return null;
  }
  return null;
}

/** Splits a GFM table row into trimmed cells, preserving `\\` pairs before `\|` escapes. */
export function splitTableRow(line: string): string[] {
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
    const next = trimmed.charAt(i + 1);
    if (ch === "\\" && next === "\\") {
      cur += "\\\\";
      i += 1;
    } else if (ch === "\\" && next === "|") {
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

/** The text of an ATX heading without its closing hashes. */
function headingText(raw: string): string {
  const text = raw.trim();
  let end = text.length;
  while (end > 0 && text.charAt(end - 1) === "#") end -= 1;
  if (end === 0) return "";
  return /\s/.test(text.charAt(end - 1)) ? text.slice(0, end).trim() : text;
}

/** Records `[label]: url` when the address can be used, so that no text gets lost. */
function addLinkDefinition(line: string, definitions: Definitions): boolean {
  const match = LINK_DEFINITION_RE.exec(line);
  const [, label = "", address = "", title] = match ?? [];
  if (!match || label.startsWith("^")) return false;
  const url = decodeText(address.startsWith("<") ? address.slice(1, -1) : address);
  if (!isUsableTarget(url)) return false;
  const key = normalizeLabel(label);
  if (!definitions.links.has(key)) {
    const text = title === undefined ? undefined : decodeText(title.slice(1, -1));
    definitions.links.set(key, { url, title: text });
  }
  return true;
}

/** The lines of one container (document, quote, list item or footnote) as blocks. */
function parseLines(
  lines: string[],
  depth: number,
  definitions: Definitions,
): { blocks: Block[]; spaced: boolean } {
  const blocks: Block[] = [];
  /** Whether a blank line separates two of the blocks. */
  let spaced = false;
  let blank = false;
  let i = 0;
  const at = (index: number): string => lines[index] ?? "";
  const push = (block: Block): void => {
    spaced ||= blank && blocks.length > 0;
    blank = false;
    blocks.push(block);
  };
  const nested = depth < MAX_DEPTH;

  while (i < lines.length) {
    const line = at(i);
    if (isBlank(line)) {
      blank = true;
      i += 1;
      continue;
    }

    const fence = FENCE_RE.exec(line);
    if (fence) {
      const marker = fence[1] ?? fence[3] ?? "```";
      const lang = (fence[2] ?? fence[4] ?? "").trim().split(/\s+/)[0] ?? "";
      const indent = indentOf(line).columns;
      const body: string[] = [];
      i += 1;
      while (i < lines.length && !isClosingFence(at(i), marker)) {
        body.push(stripColumns(at(i), indent));
        i += 1;
      }
      i += 1;
      push({ type: "code", lang, code: body.join("\n") });
      continue;
    }

    const list = nested && !HR_RE.test(line) ? LIST_RE.exec(line) : null;
    if (!list && indentOf(line).columns >= 4) {
      const body: string[] = [];
      while (i < lines.length && (isBlank(at(i)) || indentOf(at(i)).columns >= 4)) {
        body.push(stripColumns(at(i), 4));
        i += 1;
      }
      while (isBlank(body[body.length - 1] ?? "x")) {
        body.pop();
        i -= 1;
      }
      push({ type: "code", lang: "", code: body.join("\n") });
      continue;
    }

    const footnote = FOOTNOTE_DEFINITION_RE.exec(line);
    if (footnote && nested) {
      const body = [footnote[2] ?? ""];
      let open = openFence(undefined, body[0] ?? "");
      /** The columns cut from the line that opened the fence, and so from the lines inside it. */
      let cut = 4;
      i += 1;
      while (i < lines.length) {
        let next = i;
        while (next < lines.length && isBlank(at(next))) next += 1;
        if (next === lines.length || (!open && fenceOutside(at(next), 4))) break;
        if (indentOf(at(next)).columns < 2) {
          const end = open ? fenceEnd(lines, next, open, 2, true) : null;
          if (end === null) break;
          for (; i <= end; i += 1) body.push(stripColumns(at(i), cut));
          open = undefined;
          continue;
        }
        for (; i < next; i += 1) body.push("");
        const text = stripColumns(at(i), open ? cut : 4);
        body.push(text);
        const opened = !open;
        open = openFence(open, text);
        if (opened && open) cut = Math.min(4, indentOf(at(i)).columns);
        i += 1;
      }
      const label = footnote[1] ?? "";
      const parsed = parseLines(body, depth + 1, definitions).blocks;
      if (!definitions.footnotes.has(label)) definitions.footnotes.set(label, parsed);
      continue;
    }

    if (addLinkDefinition(line, definitions)) {
      i += 1;
      continue;
    }

    const heading = HEADING_RE.exec(line);
    if (heading) {
      const level = (heading[1] ?? "#").length;
      push({ type: "heading", level, text: headingText(heading[2] ?? "") });
      i += 1;
      continue;
    }

    if (HR_RE.test(line)) {
      push({ type: "hr" });
      i += 1;
      continue;
    }

    if (QUOTE_RE.test(line)) {
      const inner: string[] = [];
      /** The marker of a fence that is open inside the quote. */
      let open: string | undefined;
      while (i < lines.length) {
        const quoted = QUOTE_RE.exec(at(i));
        const text = quoted?.[1] ?? at(i).trim();
        if (!quoted) {
          // A line without `>` continues the paragraph above it.
          const previous = inner[inner.length - 1] ?? "";
          if (open || isBlank(text) || isBlank(previous) || startsBlock(previous)) break;
          if (startsBlock(at(i))) break;
        }
        open = openFence(open, text);
        inner.push(text);
        i += 1;
      }
      if (!nested) {
        push({ type: "quote", blocks: [{ type: "p", text: inner.join("\n") }] });
        continue;
      }
      const alert = ALERT_RE.exec(inner[0] ?? "")?.[1]?.toLowerCase() as AlertKind | undefined;
      const content = parseLines(alert ? inner.slice(1) : inner, depth + 1, definitions).blocks;
      push({ type: "quote", ...(alert ? { alert } : {}), blocks: content });
      continue;
    }

    if (list) {
      const ordered = list[3] !== undefined;
      const items: ListItem[] = [];
      let loose = false;
      let marker: RegExpExecArray | null = list;
      while (marker) {
        const [, indent = "", bullet = "", , space = "", first = ""] = marker;
        const column = indentOf(indent).columns;
        const content = column + bullet.length + (space.length <= 4 ? space.length : 1);
        const task = TASK_RE.exec(first);
        const body = [task ? first.slice(task[0].length) : first];
        let open = openFence(undefined, body[0] ?? "");
        /** The columns cut from the line that opened the fence, and so from the lines inside it. */
        let cut = content;
        i += 1;
        while (i < lines.length) {
          let next = i;
          while (next < lines.length && isBlank(at(next))) next += 1;
          if (next === lines.length || (!open && fenceOutside(at(next), content))) break;
          // Lenient, as agents often indent a nested list less than CommonMark asks for.
          // Inside a fence only the indent of the fence counts.
          const indented = open ? cut : Math.min(content, column + 2);
          if (indentOf(at(next)).columns >= indented) {
            for (; i < next; i += 1) body.push("");
            const text = stripColumns(at(i), open ? cut : content);
            body.push(text);
            const opened = !open;
            open = openFence(open, text);
            if (opened && open) cut = Math.min(content, indentOf(at(i)).columns);
          } else if (open) {
            const end = fenceEnd(lines, next, open, cut, false);
            if (end === null) break;
            for (; i <= end; i += 1) body.push(stripColumns(at(i), cut));
            open = undefined;
            continue;
          } else {
            const previous = body[body.length - 1] ?? "";
            if (next !== i || isBlank(previous) || startsBlock(previous) || startsBlock(at(i))) break;
            body.push(at(i).trim());
          }
          i += 1;
        }
        const parsed = parseLines(body, depth + 1, definitions);
        loose ||= parsed.spaced;
        items.push({ ...(task ? { task: task[1] !== " " } : {}), blocks: parsed.blocks });

        let next = i;
        while (next < lines.length && isBlank(at(next))) next += 1;
        const sibling = HR_RE.test(at(next)) ? null : LIST_RE.exec(at(next));
        marker = sibling && (sibling[3] !== undefined) === ordered ? sibling : null;
        if (marker) {
          loose ||= next !== i;
          i = next;
        }
      }
      const start = ordered ? Number(list[3]) : 1;
      push({ type: "list", ordered, start, tight: !loose, items });
      continue;
    }

    const tableHeader = i + 1 < lines.length ? parseTableHeader(line, at(i + 1)) : null;
    if (tableHeader) {
      i += 2;
      const rows: string[][] = [];
      while (i < lines.length) {
        const current = at(i);
        if (isBlank(current) || startsBlock(current) || !current.includes("|")) {
          break;
        }
        rows.push(normalizeRow(splitTableRow(current), tableHeader.headers.length));
        i += 1;
      }
      push({
        type: "table",
        headers: tableHeader.headers,
        alignments: tableHeader.alignments,
        rows,
      });
      continue;
    }

    const para: string[] = [line.trim()];
    let level = 0;
    i += 1;
    while (i < lines.length && !isBlank(at(i))) {
      const setext = SETEXT_RE.exec(at(i));
      if (setext) {
        level = setext[1]?.startsWith("=") ? 1 : 2;
        i += 1;
        break;
      }
      if (startsBlock(at(i))) break;
      if (i + 1 < lines.length && parseTableHeader(at(i), at(i + 1)) !== null) break;
      para.push(at(i).trim());
      i += 1;
    }
    const text = para.join("\n");
    push(level ? { type: "heading", level, text } : { type: "p", text });
  }
  return { blocks, spaced };
}

/** Splits Markdown source into blocks and collects its link and footnote definitions. */
export function parseDocument(source: string): MarkdownDocument {
  const text = source.replace(/\r\n?/g, "\n");
  const definitions: Definitions = { links: new Map(), footnotes: new Map() };
  const { blocks } = parseLines(text.split("\n"), 0, definitions);
  const order = new Set<string>();
  if (definitions.footnotes.size > 0) {
    for (const match of text.matchAll(FOOTNOTE_REFERENCE_RE)) {
      const label = match[1] ?? "";
      // The definition itself is no reference.
      const isDefinition = text.charAt(match.index + match[0].length) === ":";
      if (!isDefinition && definitions.footnotes.has(label)) order.add(label);
    }
    for (const label of definitions.footnotes.keys()) order.add(label);
  }
  const footnotes = [...order].map((label) => ({
    label,
    blocks: definitions.footnotes.get(label) ?? [],
  }));
  return { blocks, links: definitions.links, footnotes };
}

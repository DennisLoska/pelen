import { isEscaped, MAX_DEPTH } from "./markdown-inline.js";

export type TableAlign = "left" | "center" | "right" | undefined;

export type Block =
  | { type: "heading"; level: number; text: string }
  | { type: "code"; lang: string; code: string }
  | { type: "table"; headers: string[]; alignments: TableAlign[]; rows: string[][] }
  | { type: "list"; ordered: boolean; start: number; items: string[] }
  | { type: "quote"; blocks: Block[] }
  | { type: "hr" }
  | { type: "p"; text: string };

// A complete opening fence line: backtick info strings may not contain backticks.
export const FENCE_RE = /^\s*(?:(`{3,})([^`]*)|(~{3,})(.*))$/;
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

export function isClosingFence(line: string, marker: string): boolean {
  const trimmed = line.trim();
  return trimmed.length >= marker.length && trimmed === marker.charAt(0).repeat(trimmed.length);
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

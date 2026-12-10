// @ts-check
import { marked } from "marked";
import { DocsConfigError } from "./errors.mjs";

/** Fence languages the snippets gate type-checks. */
export const CHECKED_LANGS = new Set(["ts", "tsx", "js", "jsx"]);

const OPEN = /^( *)(`{3,}|~{3,})(.*)$/;
const CLOSE = /^ *(`{3,}|~{3,})\s*$/;

const QUOTE_LEVEL = /^ {0,3}> ?/;

/**
 * Strips up to `max` blockquote levels (`>` markers) from the start of `line`.
 * @param {string} line
 * @param {number} [max]
 */
function stripQuote(line, max = Infinity) {
  let rest = line;
  let depth = 0;
  for (let m = QUOTE_LEVEL.exec(rest); m && depth < max; m = QUOTE_LEVEL.exec(rest)) {
    rest = rest.slice(m[0].length);
    depth++;
  }
  return { rest, prefixLen: line.length - rest.length, depth };
}

/**
 * Line scanner for fenced code blocks (top level, list items, blockquotes, longer outer fences).
 * @param {string} text
 * @returns {import("./index.d.mts").FenceBlock[]}
 */
export function scanFences(text) {
  const lines = text.split(/\r?\n/);
  /** @type {import("./index.d.mts").FenceBlock[]} */ const blocks = [];
  /** @type {{ start: number; indent: number; quote: number; depth: number; char: string; len: number; info: string; body: string[] } | null} */
  let open = null;
  /** @param {NonNullable<typeof open>} o @param {number} endIdx */
  const finish = (o, endIdx) => ({
    info: o.info,
    fenceLine: o.start + 1,
    line: o.start + 2,
    endLine: endIdx + 1,
    indent: o.indent + o.quote,
    code: o.body.length ? `${o.body.join("\n")}\n` : "",
  });
  for (let i = 0; i < lines.length; i++) {
    const { rest, prefixLen, depth } = stripQuote(lines[i] ?? "", open ? open.depth : Infinity);
    if (!open) {
      const m = OPEN.exec(rest);
      if (!m) continue;
      const [, ws = "", fence = "", infoRaw = ""] = m;
      if (fence[0] === "`" && infoRaw.includes("`")) continue;
      open = { start: i, indent: ws.length, quote: prefixLen, depth, char: fence[0] ?? "`", len: fence.length, info: infoRaw.trim(), body: [] };
      continue;
    }
    const close = CLOSE.exec(rest);
    if (close && close[1]?.[0] === open.char && (close[1]?.length ?? 0) >= open.len) {
      blocks.push(finish(open, i));
      open = null;
      continue;
    }
    open.body.push(rest.replace(new RegExp(`^ {0,${open.indent}}`), ""));
  }
  if (open) blocks.push(finish(open, lines.length - 1));
  return blocks;
}

/**
 * marked's view of the same fences: `${info}\0${text}` per fenced code token in document order.
 * @param {string} text
 * @returns {string[]}
 */
export function markedFenceKeys(text) {
  /** @type {string[]} */ const keys = [];
  /** @param {any[] | undefined} tokens */
  const walk = (tokens) => {
    for (const t of tokens ?? []) {
      if (t.type === "code" && t.codeBlockStyle !== "indented") keys.push(`${(t.lang ?? "").trim()}\u0000${t.text}`);
      walk(t.tokens);
      if (t.type === "list") for (const item of t.items) walk(item.tokens);
    }
  };
  walk(marked.lexer(text));
  return keys;
}

/** Number of fenced code blocks marked finds. @param {string} text */
export const countMarkedFences = (text) => markedFenceKeys(text).length;

/**
 * Parses a fence info string into checking directives (implemented in T3).
 * @type {(info: string) => import("./index.d.mts").FenceInfo}
 */
export function parseFenceInfo() {
  throw new DocsConfigError("snippet chains are implemented in T3");
}

/**
 * Groups checked snippets into virtual modules (implemented in T3).
 * @type {(docs: readonly import("./index.d.mts").CorpusDocument[]) => { chains: import("./index.d.mts").SnippetChain[]; findings: import("./index.d.mts").DocsFinding[] }}
 */
export function buildSnippetChains() {
  throw new DocsConfigError("snippet chains are implemented in T3");
}

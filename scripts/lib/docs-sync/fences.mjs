// @ts-check
import { marked } from "marked";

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

const FIXES = Object.freeze({
  FENCE_NO_CHECK_REASON: "write why the fence cannot compile after the colon, e.g. `ts no-check: <reason>`.",
  FENCE_UNKNOWN_ATTR:
    "write the language exactly as `ts`, `tsx`, `js` or `jsx`, followed only by `continue` or `no-check: <reason>` (spelling matters: `no-check`, not `nocheck`).",
  FENCE_CONTINUE_INVALID: "remove `continue` (the fence then compiles on its own) or place it directly after a checked fence of the same language.",
});

/** Repeated-letter typos of a checked language (`tsss`, `tsxx`, `jss`, ...), matched lowercase. */
const REPEATED_LETTER_TYPO = /^(?:t+s+|j+s+)x*$/;

/** Long language ids of the checked languages (VS Code's `typescriptreact`/`javascriptreact` included), matched lowercase. */
const LONG_NAMES = new Set(["typescript", "javascript", "typescriptreact", "javascriptreact"]);

/**
 * A fence language that looks like TypeScript/JavaScript but is not exactly a checked language:
 * `typescript`/`javascript`/`typescriptreact`/`javascriptreact` in any case, case variants of
 * `ts`/`tsx`/`js`/`jsx` (`TS`, `Tsx`), those names with a comma, brace, colon or hyphen suffix
 * (`ts,ignore`, `tsx{1,3}`, `ts:app.ts`, `ts-nocheck`), and repeated-letter typos (`tsss`, `jss`).
 * Real languages that merely share a prefix (`tsv`, `tsql`, `jsp`, `jsdoc`, `json`, ...) are not lookalikes.
 * @param {string} lang
 */
const isCheckedLookalike = (lang) => {
  if (CHECKED_LANGS.has(lang)) return false;
  const name = (lang.split(/[,{:-]/)[0] ?? "").toLowerCase();
  return LONG_NAMES.has(name) || CHECKED_LANGS.has(name) || REPEATED_LETTER_TYPO.test(name);
};

/**
 * Parses a fence info string into Fence Directives (`continue`, `no-check: <reason>`).
 * Only checked languages (ts, tsx, js, jsx) carry directives. A lookalike of a checked language is
 * reported as FENCE_UNKNOWN_ATTR rather than silently skipped; other languages never report problems.
 * @param {string} info
 * @returns {import("./index.d.mts").FenceInfo}
 */
export function parseFenceInfo(info) {
  const trimmed = info.trim();
  const lang = trimmed.split(/\s+/)[0] ?? "";
  /** @type {import("./index.d.mts").FenceInfo} */
  const result = { lang, checked: CHECKED_LANGS.has(lang), continue: false, noCheck: undefined, problems: [] };
  if (!result.checked) {
    if (isCheckedLookalike(lang)) {
      result.problems.push({
        code: "FENCE_UNKNOWN_ATTR",
        message: `Fence language "${lang}" in \`${trimmed}\` looks like a checked language but is not \`ts\`, \`tsx\`, \`js\` or \`jsx\`, so the fence is never type-checked.`,
      });
    }
    return result;
  }
  let rest = trimmed.slice(lang.length).trim();
  while (rest) {
    if (/^no-check(?::|\s|$)/.test(rest)) {
      const reason = rest.startsWith("no-check:") ? rest.slice("no-check:".length).trim() : "";
      if (reason) result.noCheck = reason;
      else result.problems.push({ code: "FENCE_NO_CHECK_REASON", message: `\`${trimmed}\` has no reason: write \`${lang} no-check: <reason>\`.` });
      break;
    }
    const token = /^\S+/.exec(rest)?.[0] ?? rest;
    if (token === "continue" && !result.continue) result.continue = true;
    else result.problems.push({ code: "FENCE_UNKNOWN_ATTR", message: `Unknown Fence Directive "${token}" in \`${trimmed}\`.` });
    rest = rest.slice(token.length).trim();
  }
  return result;
}

/** @typedef {import("./index.d.mts").SnippetChain} SnippetChain */
/** @typedef {import("./index.d.mts").Snippet} Snippet */

/** @param {Snippet} snippet */
const segmentLines = (snippet) => (snippet.code === "" ? 0 : snippet.code.split("\n").length - 1);

/**
 * Joins checked snippets into Snippet Chains (virtual modules). Each checked fence is its own
 * module unless it carries `continue`, which appends it to the previous checked fence of the same
 * language; components.json usages (standalone) are always their own module.
 * @param {readonly import("./index.d.mts").CorpusDocument[]} docs
 * @returns {{ chains: SnippetChain[]; findings: import("./index.d.mts").DocsFinding[] }}
 */
export function buildSnippetChains(docs) {
  /** @type {SnippetChain[]} */ const chains = [];
  /** @type {import("./index.d.mts").DocsFinding[]} */ const findings = [];
  /** @type {Set<string>} */ const fileNames = new Set();
  /** @param {SnippetChain["docPath"]} docPath @param {string} label @param {SnippetChain["lang"]} lang @param {Snippet} snippet */
  const newChain = (docPath, label, lang, snippet) => {
    let fileName = `.docs-check/${docPath}/${label}.${lang}`;
    // Duplicate components.json slugs must not overwrite each other's virtual module.
    if (fileNames.has(fileName)) fileName = `.docs-check/${docPath}/${label}-${snippet.line}.${lang}`;
    fileNames.add(fileName);
    /** @type {SnippetChain} */
    const chain = { docPath, lang, fileName, segments: [{ snippet, startLine: 0, lineCount: segmentLines(snippet) }], source: "" };
    chains.push(chain);
    return chain;
  };
  /** @param {string} file @param {number} line @param {keyof typeof FIXES} code @param {string} message */
  const finding = (file, line, code, message) =>
    findings.push({ gate: "snippets", severity: "error", code, file, line, message, fix: FIXES[code] });

  for (const doc of docs) {
    if (!doc.flags.snippets) continue;
    /** @type {{ chain?: SnippetChain; lang: string; noCheck: boolean } | undefined} */
    let prev;
    for (const snippet of doc.snippets()) {
      if (snippet.standalone) {
        if (CHECKED_LANGS.has(snippet.lang)) {
          const lang = /** @type {SnippetChain["lang"]} */ (snippet.lang);
          newChain(doc.path, snippet.label ?? String(snippet.line), lang, snippet);
        }
        continue;
      }
      const info = parseFenceInfo(snippet.info);
      if (!info.checked) {
        if (info.problems.length > 0) {
          for (const p of info.problems) finding(doc.path, snippet.fenceLine, p.code, p.message);
          prev = { lang: info.lang, noCheck: true };
        }
        continue;
      }
      const lang = /** @type {SnippetChain["lang"]} */ (info.lang);
      if (info.problems.length > 0) {
        for (const p of info.problems) finding(doc.path, snippet.fenceLine, p.code, p.message);
        prev = { lang, noCheck: true };
        continue;
      }
      if (info.noCheck !== undefined) {
        prev = { lang, noCheck: true };
        continue;
      }
      if (info.continue) {
        const reason = !prev
          ? "it is the first checked fence in the document"
          : prev.noCheck || !prev.chain
            ? "the previous checked fence is not compiled (no-check or invalid directive)"
            : prev.lang !== lang
              ? `the previous checked fence is \`${prev.lang}\`, not \`${lang}\``
              : undefined;
        if (reason || !prev?.chain) {
          finding(doc.path, snippet.fenceLine, "FENCE_CONTINUE_INVALID", `\`continue\` is invalid here: ${reason}.`);
          prev = { lang, noCheck: true };
          continue;
        }
        const { segments } = prev.chain;
        const last = segments[segments.length - 1];
        const startLine = last ? last.startLine + last.lineCount : 0;
        segments.push({ snippet, startLine, lineCount: segmentLines(snippet) });
        continue;
      }
      prev = { chain: newChain(doc.path, String(snippet.fenceLine), lang, snippet), lang, noCheck: false };
    }
  }
  for (const chain of chains) chain.source = chain.segments.map((s) => s.snippet.code).join("");
  return { chains, findings };
}

// @ts-check
// API Reference renderer (#83): turns the API Model into one Markdown page per Entry Point plus an index.
//   - renderApiReferenceMarkdown: the page of one non-alias Entry Point (`site/generated/docs/api/<slug>.md`).
//   - renderApiIndexMarkdown: the overview page listing every Entry Point (`docs/api/index.md`).
//   - apiReferencePages: every page in `package.json#exports` order (alias entries have no own page).
// Heading anchors come from the model (`ApiSymbol.anchor`), which simulates DocProse heading ids; the renderer
// re-checks them after rendering and throws on drift instead of recomputing them.
import { marked } from "marked";
import { groupedHomeSymbols, headingSlug } from "./api-model.mjs";
import { ENTRY_POINTS, publicSpecifier } from "./entry-points.mjs";
import { codeCell } from "./site-docs.mjs";

/** @typedef {import("marked").Token} MarkedToken */
/** @typedef {import("./api-model.d.mts").ApiDoc} ApiDoc */
/** @typedef {import("./api-model.d.mts").ApiEntry} ApiEntry */
/** @typedef {import("./api-model.d.mts").ApiGroup} ApiGroup */
/** @typedef {import("./api-model.d.mts").ApiMember} ApiMember */
/** @typedef {import("./api-model.d.mts").ApiModel} ApiModel */
/** @typedef {import("./api-model.d.mts").ApiSymbol} ApiSymbol */
/** @typedef {import("./api-reference.d.mts").ApiReferencePage} ApiReferencePage */

const EM_DASH = "—";

// ---------------------------------------------------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------------------------------------------------

/**
 * One page per Entry Point in `package.json#exports` order; alias entries carry `aliasOf` and an empty `markdown`.
 * @param {ApiModel} model
 * @returns {ApiReferencePage[]}
 */
export function apiReferencePages(model) {
  return model.entries.map((entry) => {
    /** @type {ApiReferencePage} */
    const page = {
      slug: entry.slug,
      specifier: entry.specifier,
      title: entry.specifier,
      summary: entry.summary ?? "",
      markdown: entry.aliasOf ? "" : renderApiReferenceMarkdown(model, entry.slug),
    };
    if (entry.aliasOf) page.aliasOf = entry.aliasOf;
    return page;
  });
}

/**
 * Renders the API Reference page of one non-alias Entry Point.
 * @param {ApiModel} model
 * @param {string} slug
 * @returns {string}
 */
export function renderApiReferenceMarkdown(model, slug) {
  const entry = model.entries.find((candidate) => candidate.slug === slug);
  if (!entry) throw new Error(`api-reference: unknown entry ${slug}`);
  if (entry.aliasOf) throw new Error(`api-reference: ${slug} is an alias of ${entry.aliasOf}`);

  const groups = groupedHomeSymbols(model, slug);
  const reexports = entry.exports
    .filter((exp) => !exp.canonical)
    .sort((a, b) => compareNames(a.name, b.name));
  const ids = headingIds(groups, reexports.length > 0);

  /** @type {string[]} */
  const blocks = [`# \`${entry.specifier}\` API reference`];
  if (entry.summary) blocks.push(escapeProse(entry.summary));
  const manifestEntry = ENTRY_POINTS.find((item) => publicSpecifier(item) === entry.specifier);
  if (manifestEntry?.srcDir === "ui") {
    blocks.push(
      "**Runtimes:** Browser (SolidJS)",
      "Use the UI in browser apps. Keep SolidJS and UI dependencies out of server-only bundles. See the [Runtime guide](https://pelen.dev/runtimes).",
    );
  } else if (manifestEntry) {
    blocks.push("**Runtimes:** Node, Bun, Deno");
    if (manifestEntry.runtime === "web") {
      blocks.push("**Edge bundle:** See the [Runtime guide](https://pelen.dev/runtimes) for verification coverage.");
    }
  }
  blocks.push(generatedNotice(model));

  if (groups.length === 0 && reexports.length === 0) {
    blocks.push("This Entry Point has no exports.");
    return `${blocks.join("\n\n")}\n`;
  }

  blocks.push(
    "## Contents",
    [
      ...groups.map((group) => `- [${group.title}](#${ids.groups.get(group.title)}) (${group.symbols.length})`),
      ...(reexports.length > 0 ? [`- [Re-exports](#${ids.reexports}) (${reexports.length})`] : []),
    ].join("\n"),
  );

  for (const group of groups) {
    blocks.push(`## ${group.title}`);
    if (group.title === "Icons") {
      blocks.push(iconTable(group.symbols));
      continue;
    }
    for (const symbol of group.symbols) blocks.push(...symbolSection(symbol, model));
  }

  if (reexports.length > 0) {
    blocks.push("## Re-exports", reexportTable(model, reexports));
  }

  const markdown = `${blocks.join("\n\n")}\n`;
  assertAnchors(markdown, groups, ids, model, slug);
  return markdown;
}

/**
 * Renders the API Reference overview: every Entry Point with its summary.
 * @param {ApiModel} model
 * @returns {string}
 */
export function renderApiIndexMarkdown(model) {
  const rows = model.entries.map((entry) => {
    if (entry.aliasOf) {
      const target = model.entries.find((candidate) => candidate.slug === entry.aliasOf);
      const targetSpecifier = target?.specifier ?? entry.aliasOf;
      return `| [\`${entry.specifier}\`](/api/${entry.aliasOf}) | Alias of \`${targetSpecifier}\`. |`;
    }
    return `| [\`${entry.specifier}\`](/api/${entry.slug}) | ${markdownCell(entry.summary ?? "") || EM_DASH} |`;
  });
  return [
    "# API reference",
    "",
    `Every \`${model.packageName}\` Entry Point, generated from the published type declarations.`,
    "",
    generatedNotice(model),
    "",
    "| Entry Point | Summary |",
    "| --- | --- |",
    ...rows,
    "",
  ].join("\n");
}

// ---------------------------------------------------------------------------------------------------------------------
// Page parts
// ---------------------------------------------------------------------------------------------------------------------

/** @param {ApiModel} model */
function generatedNotice(model) {
  return `> Generated from the published type declarations of \`${model.packageName}\` v${model.version}. Do not edit.`;
}

/**
 * Heading ids of the page in render order, deduplicated like DocProse (same simulation as the model).
 * @param {ApiGroup[]} groups
 * @param {boolean} hasReexports
 */
function headingIds(groups, hasReexports) {
  const assign = createSlugger();
  assign("Contents");
  /** @type {Map<string, string>} */
  const groupIds = new Map();
  for (const group of groups) {
    groupIds.set(group.title, assign(group.title));
    if (group.title === "Icons") continue;
    for (const symbol of group.symbols) assign(`\`${symbol.name}\``);
  }
  return { groups: groupIds, reexports: hasReexports ? assign("Re-exports") : "" };
}

/** @returns {(text: string) => string} */
function createSlugger() {
  /** @type {Set<string>} */
  const used = new Set();
  return (text) => {
    const base = headingSlug(text) || "section";
    let slug = base;
    let n = 2;
    while (used.has(slug)) slug = `${base}-${n++}`;
    used.add(slug);
    return slug;
  };
}

/**
 * Re-checks the ids DocProse will generate for the rendered headings against the model's anchors.
 * @param {string} markdown
 * @param {ApiGroup[]} groups
 * @param {ReturnType<typeof headingIds>} ids
 * @param {ApiModel} model
 * @param {string} slug
 */
function assertAnchors(markdown, groups, ids, model, slug) {
  const assign = createSlugger();
  /** @type {Map<string, string>} */
  const byHeading = new Map();
  for (const heading of markdownHeadings(markdown)) {
    if (heading.depth === 1 && heading.startLine === 0 && heading.topLevel) continue;
    if (byHeading.has(heading.text)) throw new Error(`api-reference: duplicate heading ${heading.text} on ${slug}`);
    byHeading.set(heading.text, assign(heading.text));
  }
  for (const group of groups) {
    if (byHeading.get(group.title) !== ids.groups.get(group.title)) {
      throw new Error(`api-reference: anchor drift for group ${group.title} on ${slug}`);
    }
    for (const symbol of group.symbols) {
      const actual = group.title === "Icons" ? byHeading.get(group.title) : byHeading.get(`\`${symbol.name}\``);
      if (actual !== symbol.anchor) throw new Error(`api-reference: anchor drift for ${symbol.id}`);
    }
  }
  for (const symbol of Object.values(model.symbols)) {
    if (symbol.external && symbol.home === slug && byHeading.get("Re-exports") !== symbol.anchor) {
      throw new Error(`api-reference: anchor drift for ${symbol.id}`);
    }
  }
}

/** @param {ApiSymbol[]} icons */
function iconTable(icons) {
  return [
    "| Icon | Summary |",
    "| --- | --- |",
    ...icons.map((icon) => `| ${codeCell(icon.name)} | ${docCell(icon.doc)} |`),
  ].join("\n");
}

/**
 * @param {ApiModel} model
 * @param {ApiEntry["exports"]} reexports
 */
function reexportTable(model, reexports) {
  const rows = reexports.map((exp) => {
    const symbol = model.symbols[exp.symbolId];
    if (!symbol) throw new Error(`api-reference: unknown symbol ${exp.symbolId}`);
    if (symbol.external) return `| ${codeCell(exp.name)} | re-exported from \`${symbol.external}\` |`;
    const home = model.entries.find((candidate) => candidate.slug === symbol.home);
    const homeSpecifier = home?.specifier ?? symbol.home;
    const text = exp.name === symbol.name ? `\`${homeSpecifier}\`` : `\`${homeSpecifier}\` → \`${symbol.name}\``;
    return `| ${codeCell(exp.name)} | [${text}](/api/${symbol.home}#${symbol.anchor}) |`;
  });
  return ["| Export | Canonical home |", "| --- | --- |", ...rows].join("\n");
}

// ---------------------------------------------------------------------------------------------------------------------
// Symbol section
// ---------------------------------------------------------------------------------------------------------------------

/**
 * Blocks of one symbol's H3 section, in reading order.
 * @param {ApiSymbol} symbol
 * @param {ApiModel} model
 * @returns {string[]}
 */
function symbolSection(symbol, model) {
  const { doc } = symbol;
  /** @type {string[]} */
  const blocks = [`### \`${symbol.name}\``];
  if (symbol.signatures.length > 0) blocks.push(fenced("ts", symbol.signatures.join("\n")));
  if (doc.summary) blocks.push(escapeProse(doc.summary));
  if (doc.body) blocks.push(escapeProse(doc.body));
  if (doc.deprecated !== undefined) {
    const deprecated = doc.deprecated.trim();
    blocks.push(deprecated ? escapeProse(`**Deprecated** — ${deprecated}`) : "**Deprecated**");
  }
  if (doc.experimental) blocks.push("**Experimental** — this API may change in a minor release.");
  if (doc.internal) blocks.push("**Internal** — not covered by semantic versioning; avoid depending on it.");

  if (symbol.typeParams.some((param) => param.doc)) {
    blocks.push(
      "**Type parameters**",
      table(
        ["Name", "Description"],
        symbol.typeParams.map((param) => [codeCell(param.name), markdownCell(param.doc ?? "") || EM_DASH]),
      ),
    );
  }

  if (symbol.callable && symbol.kind !== "component" && symbol.params.length > 0) {
    blocks.push(
      "**Parameters**",
      table(
        ["Name", "Type", "Description"],
        symbol.params.map((param) => [
          `${codeCell(param.name)}${param.optional ? " (optional)" : ""}`,
          codeCell(param.type) || EM_DASH,
          markdownCell(param.doc ?? "") || EM_DASH,
        ]),
      ),
    );
  }

  const props = symbol.kind === "component" ? symbol.params[0] : undefined;
  if (props) blocks.push(`**Props** ${typeLink(model, props.type, symbol.home)}`);

  if (symbol.returnKind === "value" && symbol.returns) {
    const returnsText = (symbol.returns.doc ?? doc.returnsDoc)?.trim() ?? "";
    blocks.push(
      returnsText
        ? escapeProse(`**Returns** ${inlineCode(symbol.returns.type)} — ${returnsText}`)
        : `**Returns** ${inlineCode(symbol.returns.type)}`,
    );
  }

  if (doc.throws.length > 0) {
    blocks.push("**Throws**", bullets(doc.throws.map((entry) => entry.text)));
  }

  if (symbol.members.length > 0) {
    blocks.push(
      "**Members**",
      table(["Member", "Type", "Default", "Description"], symbol.members.map(memberRow)),
      ...symbol.members.flatMap(memberBlocks),
    );
  }

  if (doc.remarks) blocks.push("**Remarks**", escapeProse(doc.remarks));

  const examples = doc.examples.filter((example) => example.blocks.length > 0);
  examples.forEach((example, index) => {
    const label = examples.length > 1 ? `**Example ${index + 1}**` : "**Example**";
    blocks.push(example.title ? escapeProse(`${label} — ${oneLine(example.title)}`) : label);
    for (const block of example.blocks) blocks.push(fenced(block.lang, block.code));
  });

  if (doc.see.length > 0) blocks.push("**See also**", bullets(doc.see));
  return blocks;
}

/**
 * Code span for `type`, linked to its section when it names a documented export (generic arguments ignored).
 * @param {ApiModel} model
 * @param {string} type
 * @param {string} preferHome
 */
function typeLink(model, type, preferHome) {
  const name = /^([A-Za-z_$][\w$]*)(?:<.*>)?$/s.exec(type.trim())?.[1];
  const target =
    name === undefined
      ? undefined
      : (model.symbols[`${preferHome}#${name}`] ??
        Object.values(model.symbols).find((candidate) => candidate.name === name && !candidate.external));
  return target ? `[${inlineCode(type)}](/api/${target.home}#${target.anchor})` : inlineCode(type);
}

/**
 * Table row of one member; everything that fits on one line goes into the description cell.
 * @param {ApiMember} member
 * @returns {string[]}
 */
function memberRow(member) {
  const { doc } = member;
  const name = `${codeCell(member.path)}${member.optional || member.kind !== "property" ? "" : " (required)"}`;
  const description = [doc.summary, doc.body].filter(Boolean).join(" ");
  const notes = [];
  if (doc.deprecated !== undefined) {
    notes.push(doc.deprecated ? `**Deprecated** — ${doc.deprecated}` : "**Deprecated**.");
  }
  if (doc.experimental) notes.push("**Experimental**.");
  if (description) notes.push(description);
  const params = (member.params ?? []).filter((param) => param.doc);
  if (params.length > 0) {
    notes.push(`Parameters: ${params.map((param) => `\`${param.name}\` — ${stripPeriod(param.doc ?? "")}`).join("; ")}.`);
  }
  if (member.callable && doc.returnsDoc) notes.push(`**Returns** — ${oneLine(doc.returnsDoc)}`);
  if (doc.throws.length > 0) {
    notes.push(`**Throws** — ${doc.throws.map((entry) => stripPeriod(entry.text)).join("; ")}.`);
  }
  if (doc.remarks && !isBlockProse(doc.remarks)) notes.push(`**Remarks** — ${oneLine(doc.remarks)}`);
  if (doc.see.length > 0) notes.push(`**See also** — ${doc.see.map(oneLine).join("; ")}`);
  return [
    name,
    (member.signatures ?? [member.type]).map(codeCell).join("; ") || EM_DASH,
    defaultCell(doc.default),
    markdownCell(notes.join(" ")) || EM_DASH,
  ];
}

/**
 * Member docs that do not fit in a table cell (multi-paragraph remarks, examples), rendered below the members table
 * under bold labels naming the member. Never headings: only exports are page anchors.
 * @param {ApiMember} member
 * @returns {string[]}
 */
function memberBlocks(member) {
  const { doc } = member;
  const path = inlineCode(member.path);
  /** @type {string[]} */
  const blocks = [];
  if (doc.remarks && isBlockProse(doc.remarks)) blocks.push(`**Remarks · ${path}**`, escapeProse(doc.remarks));
  const examples = doc.examples.filter((example) => example.blocks.length > 0);
  examples.forEach((example, index) => {
    const label = `**${examples.length > 1 ? `Example ${index + 1}` : "Example"} · ${path}**`;
    blocks.push(example.title ? escapeProse(`${label} — ${oneLine(example.title)}`) : label);
    for (const block of example.blocks) blocks.push(fenced(block.lang, block.code));
  });
  return blocks;
}

/**
 * Prose that needs its own block: several paragraphs, fenced code, lists, GFM tables, or blockquotes.
 * @param {string} text
 * @returns {boolean}
 */
export function isBlockProse(text) {
  return /\n\s*\n|^ {0,3}(?:`{3,}|~{3,}|[-*+]\s+|\d+\.\s+|\||>)/m.test(text.trim());
}

/**
 * `@default` value as code, followed by the prose after the first ` — `.
 * @param {string | undefined} text
 */
function defaultCell(text) {
  if (text === undefined || text.trim() === "") return EM_DASH;
  const split = text.indexOf(" — ");
  let value = (split === -1 ? text : text.slice(0, split)).trim();
  const prose = split === -1 ? "" : text.slice(split + 3).trim();
  const wrapped = /^`([^`]+)`$/.exec(value);
  if (wrapped) value = wrapped[1] ?? value;
  const isLink = !wrapped && /^\[[^\]\n]+\]\((?:\/api\/|https?:\/\/)[^)\s]+\)$/.test(value);
  const rendered = isLink ? markdownCell(value) : codeCell(value);
  return `${rendered}${prose ? ` — ${markdownCell(prose)}` : ""}`;
}

/** @param {ApiDoc} doc */
function docCell(doc) {
  return markdownCell([doc.summary, doc.body].filter(Boolean).join(" ")) || EM_DASH;
}

// ---------------------------------------------------------------------------------------------------------------------
// Markdown utilities
// ---------------------------------------------------------------------------------------------------------------------

/**
 * @param {string[]} header
 * @param {string[][]} rows
 */
function table(header, rows) {
  return [
    `| ${header.join(" | ")} |`,
    `| ${header.map(() => "---").join(" | ")} |`,
    ...rows.map((row) => `| ${row.join(" | ")} |`),
  ].join("\n");
}

/** @param {string[]} items */
function bullets(items) {
  return escapeProse(
    items.map((item) => `- ${item.trim().replace(/\r\n?/g, "\n").replace(/\n/g, "\n  ")}`).join("\n"),
  );
}

/**
 * Fenced code block whose fence is longer than any backtick run inside `code`.
 * @param {string} lang
 * @param {string} code
 */
function fenced(lang, code) {
  const longest = Math.max(0, ...Array.from(code.matchAll(/`+/g), (match) => match[0].length));
  const fence = "`".repeat(Math.max(3, longest + 1));
  return `${fence}${lang}\n${code.replace(/\s+$/, "")}\n${fence}`;
}

/**
 * Inline code span outside tables (pipes stay literal).
 * @param {string} text
 */
function inlineCode(text) {
  const clean = oneLine(text);
  const longest = Math.max(0, ...Array.from(clean.matchAll(/`+/g), (match) => match[0].length));
  const fence = "`".repeat(longest + 1);
  const pad = clean.startsWith("`") || clean.endsWith("`") ? " " : "";
  return `${fence}${pad}${clean}${pad}${fence}`;
}

/** @param {string} text */
function oneLine(text) {
  return text.replace(/\s+/g, " ").trim();
}

/** @param {string} text */
function stripPeriod(text) {
  return oneLine(text).replace(/\.$/, "");
}

/**
 * Doc Markdown as one table cell: newlines collapse to spaces and every unescaped `|` is escaped (GFM splits cells
 * before parsing code spans, so pipes inside code spans need it too; an odd backslash run already escapes it).
 * Backslashes stay as written: in doc Markdown they are Markdown escapes or literal code-span content, unlike
 * `escapeTableCell` for plain text.
 * @param {string} text
 */
function markdownCell(text) {
  return text
    .replace(/\s*\r?\n\s*/g, " ")
    .replace(/(\\*)\|/g, (match, slashes) => (slashes.length % 2 === 1 ? match : `${slashes}\\|`))
    .trim();
}

const CONTAINER_PREFIX = /^[ \t]*(?:(?:>[ \t]*|(?:[-*+]|\d+[.)])[ \t]+(?=\S)))*/;

/**
 * Splits leading indentation and repeated blockquote/list prefixes from a Markdown line so heading and raw HTML
 * escaping can inspect nested content while keeping container prefixes verbatim.
 * @param {string} line
 */
function splitContainerPrefix(line) {
  const prefix = CONTAINER_PREFIX.exec(line)?.[0] ?? "";
  return { prefix, rest: line.slice(prefix.length) };
}

/**
 * Counts `\n` characters in `text`.
 * @param {string} text
 */
function countNewlines(text) {
  let count = 0;
  for (let i = 0; i < text.length; i++) {
    if (text.charCodeAt(i) === 10) count += 1;
  }
  return count;
}

/**
 * Normalizes horizontal whitespace on a line so `marked`'s tab-expanded blockquote tokens match raw source lines.
 * @param {string} line
 */
function normalizeQuoteLine(line) {
  return line.replace(/[ \t]+/g, " ").trim();
}

/**
 * Finds the first index `>= from` in `haystack` where `needle` matches line-for-line, or `-1`.
 * @param {readonly string[]} haystack
 * @param {readonly string[]} needle
 * @param {number} from
 */
function findLineSequence(haystack, needle, from) {
  const limit = haystack.length - needle.length;
  outer: for (let i = from; i <= limit; i++) {
    for (let j = 0; j < needle.length; j++) {
      if (haystack[i + j] !== needle[j]) continue outer;
    }
    return i;
  }
  return -1;
}

/**
 * Walks block tokens from `marked.lexer` with exact 0-based `[startLine, endLine]` coordinates in `normalized`
 * (including blocks nested inside blockquotes and list items).
 * @param {string} normalized
 * @param {(token: MarkedToken, startLine: number, endLine: number, topLevel: boolean) => void} visit
 */
function walkMarkdownTokens(normalized, visit) {
  /**
   * Aligns blockquote child tokens against `raw` line-by-line so lazy continuations and blank quote lines never drift.
   * @param {string} raw
   * @param {readonly MarkedToken[]} children
   * @param {number} tokenStart
   */
  function walkBlockquote(raw, children, tokenStart) {
    const bqLines = raw
      .replace(/\n+$/, "")
      .split("\n")
      .map((line) => normalizeQuoteLine(line.replace(/^ {0,3}>/, "")));
    let offset = 0;
    for (const child of children) {
      if (child.type === "space") continue;
      const needle = child.raw
        .replace(/\n+$/, "")
        .split("\n")
        .map(normalizeQuoteLine);
      const found = findLineSequence(bqLines, needle, offset);
      const childOffset = found >= 0 ? found : offset;
      walkToken(child, tokenStart + childOffset, false);
      offset = childOffset + needle.length;
    }
  }

  /**
   * @param {MarkedToken} token
   * @param {number} tokenStart
   * @param {boolean} topLevel
   */
  function walkToken(token, tokenStart, topLevel) {
    const trimmed = token.raw.replace(/\n+$/, "");
    const tokenEnd = tokenStart + countNewlines(trimmed);
    visit(token, tokenStart, tokenEnd, topLevel);
    if (token.type === "blockquote" && Array.isArray(token.tokens)) {
      walkBlockquote(token.raw, token.tokens, tokenStart);
      return;
    }
    if (token.type === "list" && Array.isArray(token.items)) {
      let itemCursor = 0;
      for (const item of token.items) {
        const itemRaw = typeof item.raw === "string" ? item.raw : "";
        const pos = itemRaw.length > 0 ? token.raw.indexOf(itemRaw, itemCursor) : -1;
        const itemStart = pos >= 0 ? tokenStart + countNewlines(token.raw.slice(0, pos)) : tokenStart;
        if (pos >= 0) itemCursor = pos + itemRaw.length;
        if (Array.isArray(item.tokens)) walkTokens(item.tokens, itemStart, false);
      }
    }
  }

  /**
   * @param {readonly MarkedToken[]} tokens
   * @param {number} startLine
   * @param {boolean} topLevel
   */
  function walkTokens(tokens, startLine, topLevel) {
    let line = startLine;
    for (const token of tokens) {
      walkToken(token, line, topLevel);
      line += countNewlines(token.raw);
    }
  }

  walkTokens(marked.lexer(normalized), 0, true);
}

/**
 * Lines of a Markdown document, flagged when inside a CommonMark code block (fenced or indented, including blocks
 * nested inside blockquotes or list items).
 * @param {string} markdown
 * @returns {{ line: string, inFence: boolean }[]}
 */
export function markdownLines(markdown) {
  const normalized = markdown.replace(/\r\n?/g, "\n");
  const lines = normalized.split("\n");
  /** @type {boolean[]} */
  const inFence = new Array(lines.length).fill(false);

  walkMarkdownTokens(normalized, (token, startLine, endLine) => {
    if (token.type !== "code") return;
    for (let i = startLine; i <= endLine && i < inFence.length; i++) inFence[i] = true;
  });

  return lines.map((line, index) => ({ line, inFence: inFence[index] ?? false }));
}

/**
 * Heading tokens of a Markdown document in document order, as lexed by `marked.lexer`
 * (including headings nested inside blockquotes or list items).
 * @param {string} markdown
 * @returns {{ depth: number, text: string, startLine: number, endLine: number, topLevel: boolean }[]}
 */
export function markdownHeadings(markdown) {
  const normalized = markdown.replace(/\r\n?/g, "\n");
  /** @type {{ depth: number, text: string, startLine: number, endLine: number, topLevel: boolean }[]} */
  const headings = [];

  walkMarkdownTokens(normalized, (token, startLine, endLine, topLevel) => {
    if (token.type !== "heading") return;
    headings.push({
      depth: token.depth,
      text: token.text,
      startLine,
      endLine,
      topLevel,
    });
  });

  return headings;
}

/**
 * Line-start openers of raw HTML blocks that only end at a matching terminator (CommonMark types 1-5: `<script`,
 * `<pre`, `<style`, `<textarea`, `<!--`, `<?`, `<!X`, `<![CDATA[`). Left alone, they swallow the rest of the page.
 */
const RAW_HTML_BLOCK_OPENER = /^<(?=(?:script|pre|style|textarea)(?:[\s>]|$)|!--|\?|![A-Za-z]|!\[CDATA\[)/i;

/**
 * Doc prose never adds headings to a page or swallows the ones after it: we repeatedly lex with `marked.lexer` until a
 * fixed point, escaping only lexed CommonMark type 1-5 raw HTML block openers and ATX/setext headings (including those
 * nested in blockquotes or lists) while leaving fenced code, indented code, and inline code spans untouched.
 * @param {string} text
 */
function escapeProse(text) {
  const lines = text.trim().replace(/\r\n?/g, "\n").split("\n");
  for (let pass = 0; pass <= lines.length; pass += 1) {
    let changed = false;
    walkMarkdownTokens(`${lines.join("\n")}\n`, (token, startLine, endLine) => {
      if (changed) return;
      if (token.type === "html") {
        const firstTokenLine = token.raw.split("\n", 1)[0]?.trimStart() ?? "";
        if (!RAW_HTML_BLOCK_OPENER.test(firstTokenLine)) return;
        const line = lines[startLine];
        if (line === undefined) return;
        const { prefix, rest } = splitContainerPrefix(line);
        if (!RAW_HTML_BLOCK_OPENER.test(rest)) return;
        const next = `${prefix}&lt;${rest.slice(1)}`;
        if (next !== line) {
          lines[startLine] = next;
          changed = true;
        }
        return;
      }
      if (token.type === "heading") {
        if (startLine === endLine) {
          const line = lines[startLine];
          if (line === undefined) return;
          const { prefix, rest } = splitContainerPrefix(line);
          if (!/^#{1,6}(?:\s|$)/.test(rest)) return;
          const next = `${prefix}${rest.replace(/#/, "\\#")}`;
          if (next !== line) {
            lines[startLine] = next;
            changed = true;
          }
          return;
        }
        const line = lines[endLine];
        if (line === undefined) return;
        const { prefix, rest } = splitContainerPrefix(line);
        if (!/^(=+|-+)\s*$/.test(rest)) return;
        const next = `${prefix}${rest.replace(/[=-]/, (ch) => `\\${ch}`)}`;
        if (next !== line) {
          lines[endLine] = next;
          changed = true;
        }
      }
    });
    if (!changed) break;
  }
  return lines.join("\n");
}

/**
 * Same order as the API Model's page groups.
 * @param {string} a
 * @param {string} b
 */
function compareNames(a, b) {
  return a.localeCompare(b, "en", { sensitivity: "base" }) || (a < b ? -1 : a > b ? 1 : 0);
}

// @ts-check
import { groupedHomeSymbols, loadApiModel, typesEntries } from "../api-model.mjs";
import { isBlockProse, markdownHeadings, markdownLines, renderApiReferenceMarkdown } from "../api-reference.mjs";
import { DocsConfigError } from "./errors.mjs";
import { markedFenceKeys, scanFences } from "./fences.mjs";
import { matchesAnyGlob } from "./glob.mjs";

/** @typedef {import("./index.d.mts").CorpusDocument} CorpusDocument */
/** @typedef {import("./index.d.mts").CorpusProvider} CorpusProvider */
/** @typedef {import("./index.d.mts").Published} Published */
/** @typedef {import("./index.d.mts").Snippet} Snippet */

/**
 * Snippets of one markdown document. Throws when the line scanner and marked disagree,
 * so every gate sees the same fences the site renderer does.
 * @param {string} path
 * @param {string} text
 * @returns {readonly Snippet[]}
 */
function markdownSnippets(path, text) {
  const blocks = scanFences(text);
  // Trailing newlines differ between the scanner and marked (blank lines before a closing fence),
  // so compare with all of them trimmed; each snippet's `code` keeps its exact body.
  const trim = (/** @type {string} */ key) => key.replace(/\n+$/, "");
  const ours = blocks.map((b) => trim(`${b.info}\u0000${b.code}`));
  const theirs = markedFenceKeys(text).map(trim);
  const n = Math.max(ours.length, theirs.length);
  for (let i = 0; i < n; i++) {
    if (ours[i] !== theirs[i]) {
      throw new DocsConfigError(
        `${path}: fence parsing mismatch at block ${i + 1} (line ${blocks[i]?.fenceLine ?? "EOF"}): put each fence on its own line (not on a list-marker line) and close every fence.`,
      );
    }
  }
  return Object.freeze(
    blocks.map((b) =>
      Object.freeze({
        docPath: path,
        lang: b.info.split(/\s+/)[0] ?? "",
        info: b.info,
        code: b.code,
        line: b.line,
        fenceLine: b.fenceLine,
        indent: b.indent,
        standalone: false,
      }),
    ),
  );
}

/**
 * Markdown Docs Corpus provider: every file matching `globs`.
 * @param {{ id: string; globs: readonly string[]; snippets?: boolean; documents?: boolean; published?: Published }} o
 * @returns {CorpusProvider}
 */
export function markdown({ id, globs, snippets = true, documents = true, published = false }) {
  return {
    id,
    async load(ctx) {
      return ctx.fs.glob(globs).map((path) => {
        const text = ctx.fs.read(path);
        const list = snippets ? markdownSnippets(path, text) : Object.freeze([]);
        return { path, providerId: id, kind: /** @type {const} */ ("markdown"), text, flags: { snippets, documents, published }, snippets: () => list };
      });
    },
  };
}

/**
 * components.json Docs Corpus provider: each entry's `usage` is a standalone tsx snippet.
 * @param {{ path: string; published?: Published }} o
 * @returns {CorpusProvider}
 */
export function componentsJson({ path, published = "site" }) {
  return {
    id: "components",
    async load(ctx) {
      if (!ctx.fs.exists(path)) return [];
      const text = ctx.fs.read(path);
      /** @type {unknown} */ let parsed;
      try {
        parsed = JSON.parse(text);
      } catch (error) {
        throw new DocsConfigError(`${path}: invalid JSON (${/** @type {Error} */ (error).message})`);
      }
      if (!Array.isArray(parsed)) throw new DocsConfigError(`${path}: expected a JSON array of component entries`);
      const usageLines = text
        .split(/\r?\n/)
        .flatMap((l, i) => (/^\s*"usage"\s*:/.test(l) ? [i + 1] : []));
      const entries = /** @type {{ slug?: unknown; usage?: unknown }[]} */ (parsed).filter((e) => e && typeof e.usage === "string");
      if (entries.length !== usageLines.length) {
        throw new DocsConfigError(
          `${path}: expected one "usage" key per entry on its own line (found ${usageLines.length} "usage" lines for ${entries.length} entries with a string usage).`,
        );
      }
      const list = Object.freeze(
        entries.map((e, i) => {
          const usage = /** @type {string} */ (e.usage);
          const line = usageLines[i] ?? 0;
          return Object.freeze({
            docPath: path,
            lang: "tsx",
            info: "tsx",
            code: usage.endsWith("\n") ? usage : `${usage}\n`,
            line,
            fenceLine: line,
            indent: 0,
            label: typeof e.slug === "string" ? e.slug : undefined,
            standalone: true,
          });
        }),
      );
      return [
        {
          path,
          providerId: "components",
          kind: /** @type {const} */ ("components-json"),
          text,
          flags: { snippets: true, documents: true, published },
          snippets: () => list,
        },
      ];
    },
  };
}

/**
 * Source Docs Corpus provider: code strings only (no snippets, not documentation).
 * @param {{ id: string; globs: readonly string[] }} o
 * @returns {CorpusProvider}
 */
export function source({ id, globs }) {
  return {
    id,
    async load(ctx) {
      return ctx.fs.glob(globs).map((path) => ({
        path,
        providerId: id,
        kind: /** @type {const} */ ("source"),
        text: ctx.fs.read(path),
        flags: { snippets: false, documents: false, published: /** @type {const} */ (false) },
        snippets: () => [],
      }));
    },
  };
}

/**
 * True when a declaration's source (or built `.d.ts`) path matches any `modelIds.exclude` glob.
 * @param {import("../api-model.d.mts").ApiLocation | undefined} loc
 * @param {readonly string[]} exclude
 * @returns {boolean}
 */
function isExcludedLocation(loc, exclude) {
  if (!loc || exclude.length === 0) return false;
  if (loc.src && matchesAnyGlob(loc.src, exclude)) return true;
  if (loc.dts && matchesAnyGlob(loc.dts, exclude)) return true;
  return false;
}

/**
 * Exact number of lines `memberBlocks(member)` adds after the members table in
 * `scripts/lib/api-reference.mjs` (including each block's leading blank separator line).
 * @param {import("../api-model.d.mts").ApiMember} member
 * @returns {number}
 */
function memberBlocksLineCount(member) {
  const { doc } = member;
  let count = 0;
  if (doc.remarks && isBlockProse(doc.remarks)) {
    count += 2;
    count += 1 + doc.remarks.trim().split("\n").length;
  }
  for (const example of doc.examples) {
    if (example.blocks.length === 0) continue;
    count += 2;
    for (const block of example.blocks) {
      count += 1 + block.code.replace(/\s+$/, "").split("\n").length + 2;
    }
  }
  return count;
}

/**
 * Replaces lines `[start, end)` with empty strings in place, preserving 1-based line numbers.
 * @param {string[]} lines
 * @param {number} start
 * @param {number} end
 */
function blankRange(lines, start, end) {
  const stop = Math.min(end, lines.length);
  for (let i = Math.max(0, start); i < stop; i++) lines[i] = "";
}

/**
 * Renders the real API Reference Markdown for one non-alias Entry Point and blanks out (with
 * empty lines, preserving exact 1-based line numbers) any entry summary, symbol section, icon row,
 * or member row/blocks whose source path is excluded by `ctx.config.modelIds.exclude`.
 * @param {import("../api-model.d.mts").ApiModel} model
 * @param {import("../api-model.d.mts").ApiEntry} entry
 * @param {readonly string[]} exclude
 * @returns {string}
 */
function generatedEntryText(model, entry, exclude) {
  const markdown = renderApiReferenceMarkdown(model, entry.slug);
  if (exclude.length === 0) return markdown;

  const summaryExcluded = Boolean(entry.summary && isExcludedLocation(entry.summaryLocation, exclude));
  const groups = groupedHomeSymbols(model, entry.slug);
  const hasExcludedSymbolOrMember = groups.some((group) =>
    group.symbols.some(
      (symbol) =>
        isExcludedLocation(symbol.location, exclude) ||
        symbol.members.some((member) => isExcludedLocation(member.location, exclude)),
    ),
  );
  if (!summaryExcluded && !hasExcludedSymbolOrMember) return markdown;

  const lines = markdown.split("\n");
  if (summaryExcluded && entry.summary) {
    blankRange(lines, 2, 2 + entry.summary.trim().split("\n").length);
  }

  /** @type {Set<number>} */ const fenced = new Set();
  markdownLines(markdown).forEach(({ inFence }, index) => {
    if (inFence) fenced.add(index + 1);
  });

  let iconsHeading = -1;
  /** @type {Map<string, { start: number; end: number }>} */ const sections = new Map();
  /** @type {{ name: string; start: number } | undefined} */ let openSection;
  for (const heading of markdownHeadings(markdown)) {
    if (!heading.topLevel) continue;
    const isH2 = heading.depth === 2;
    const h3 = heading.depth === 3 ? /^`(.+)`$/.exec(heading.text) : null;
    if (!isH2 && !h3) continue;
    if (openSection) {
      sections.set(openSection.name, { start: openSection.start, end: heading.startLine });
      openSection = undefined;
    }
    if (isH2 && heading.text === "Icons") {
      iconsHeading = heading.startLine;
    } else if (h3 && h3[1]) {
      openSection = { name: h3[1], start: heading.startLine };
    }
  }
  if (openSection) sections.set(openSection.name, { start: openSection.start, end: lines.length });

  for (const group of groups) {
    if (group.title === "Icons") {
      if (iconsHeading < 0) continue;
      const firstRow = iconsHeading + 4;
      group.symbols.forEach((icon, index) => {
        if (isExcludedLocation(icon.location, exclude)) blankRange(lines, firstRow + index, firstRow + index + 1);
      });
      continue;
    }
    for (const symbol of group.symbols) {
      const section = sections.get(symbol.name);
      if (!section) continue;
      if (isExcludedLocation(symbol.location, exclude)) {
        blankRange(lines, section.start, section.end);
        continue;
      }
      if (!symbol.members.some((member) => isExcludedLocation(member.location, exclude))) continue;
      let membersHeading = -1;
      for (let k = section.start; k < section.end - 3; k++) {
        if (
          !fenced.has(k + 1) &&
          lines[k] === "**Members**" &&
          lines[k + 1] === "" &&
          lines[k + 2] === "| Member | Type | Default | Description |" &&
          lines[k + 3] === "| --- | --- | --- | --- |"
        ) {
          membersHeading = k;
          break;
        }
      }
      if (membersHeading < 0) continue;
      const firstRow = membersHeading + 4;
      symbol.members.forEach((member, index) => {
        if (isExcludedLocation(member.location, exclude)) blankRange(lines, firstRow + index, firstRow + index + 1);
      });
      let cursor = firstRow + symbol.members.length;
      for (const member of symbol.members) {
        const span = memberBlocksLineCount(member);
        if (span > 0 && isExcludedLocation(member.location, exclude)) {
          blankRange(lines, cursor, Math.min(cursor + span, section.end));
        }
        cursor += span;
      }
    }
  }

  return lines.join("\n");
}

/**
 * Generated API Reference Docs Corpus provider (#83): loads the built-declaration API Model once
 * per context and emits one generated document per non-alias Entry Point. `documentedSymbols`
 * records every export documented by its API Reference page (own exports with a non-empty TSDoc
 * summary, plus external re-exports listed in the Re-exports table), while `text` carries the
 * rendered API Reference Markdown with excluded source sections blanked to empty lines so
 * `model-ids` and other corpus gates report exact 1-based line numbers against
 * `site/generated/docs/api/<slug>.md`.
 * @param {{ id?: string; published?: Published }} [o]
 * @returns {CorpusProvider}
 */
export function generatedApiReference({ id = "api-reference", published = "site" } = {}) {
  return {
    id,
    async load(ctx) {
      const entries = typesEntries(
        { name: ctx.packageJson.name ?? "@pelen/kit", exports: ctx.packageJson.exports },
        ctx.repoRoot,
      );
      if (entries.length === 0) return [];
      const model = ctx.cache("api-reference-model", () => {
        try {
          return loadApiModel({ packageRoot: ctx.repoRoot, entries });
        } catch (error) {
          throw new DocsConfigError(/** @type {Error} */ (error).message);
        }
      });
      const exclude = ctx.config.modelIds?.exclude ?? [];
      return model.entries
        .filter((entry) => !entry.aliasOf)
        .map((entry) => {
          /** @type {Set<string>} */
          const documentedSymbols = new Set();
          for (const exp of entry.exports) {
            const sym = model.symbols[exp.symbolId];
            if (sym && (sym.external || sym.doc.summary.trim().length > 0)) {
              documentedSymbols.add(exp.name);
            }
          }
          return {
            path: `site/generated/docs/api/${entry.slug}.md`,
            providerId: id,
            kind: /** @type {const} */ ("generated"),
            text: generatedEntryText(model, entry, exclude),
            flags: { snippets: false, documents: true, published },
            snippets: () => Object.freeze([]),
            documentedSymbols,
          };
        });
    },
  };
}

const HEADING = /^(#{1,6})\s+(.*?)\s*#*\s*$/;

/**
 * Section starting at the heading line `heading` (e.g. "## Entry Points") and running to the
 * next heading of the same or higher level. Headings inside fences are ignored.
 * @param {string} text
 * @param {string} heading
 * @returns {{ startLine: number; endLine: number; text: string } | undefined}
 */
export function findSection(text, heading) {
  const level = /^#*/.exec(heading)?.[0].length ?? 0;
  if (level === 0) throw new DocsConfigError(`findSection: heading "${heading}" must start with #`);
  const lines = text.split(/\r?\n/);
  if (lines.length > 1 && lines[lines.length - 1] === "") lines.pop();
  /** @type {Set<number>} */ const fenced = new Set();
  for (const b of scanFences(text)) for (let l = b.fenceLine; l <= b.endLine; l++) fenced.add(l);
  let start = 0;
  for (let i = 0; i < lines.length; i++) {
    const lineNo = i + 1;
    if (fenced.has(lineNo)) continue;
    const m = HEADING.exec(lines[i] ?? "");
    if (!m) continue;
    const hashes = m[1] ?? "";
    if (!start) {
      if (`${hashes} ${m[2] ?? ""}` === heading) start = lineNo;
    } else if (hashes.length <= level) {
      return { startLine: start, endLine: lineNo - 1, text: lines.slice(start - 1, lineNo - 1).join("\n") };
    }
  }
  if (!start) return undefined;
  return { startLine: start, endLine: lines.length, text: lines.slice(start - 1).join("\n") };
}

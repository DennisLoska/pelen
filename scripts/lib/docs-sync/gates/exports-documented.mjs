// @ts-check
import { scanFences } from "../fences.mjs";

/** @typedef {import("../index.d.mts").DocsFinding} DocsFinding */
/** @typedef {import("../index.d.mts").CorpusDocument} CorpusDocument */

const IDENT = /[A-Za-z_$][\w$]*/g;
const INLINE_CODE = /`([^`\n]+)`/g;
export const PRUNE_FIX = "run `npm run docs:check -- --prune-baseline` to shrink the baseline.";

/** @param {Set<string>} into @param {string} text */
const addIdentifiers = (into, text) => {
  for (const m of text.matchAll(IDENT)) into.add(m[0]);
};

/**
 * Collect names from `documents: true` Docs Corpus documents. Generated documents that provide
 * `documentedSymbols` use that set exclusively. Other documents contribute any `documentedSymbols`,
 * identifiers in components.json `export`/`propsInterface`/`usage` fields, or identifiers in markdown
 * fences and inline code spans, according to their kind.
 * @param {readonly CorpusDocument[]} docs
 * @returns {Set<string>}
 */
export function collectDocumentedNames(docs) {
  /** @type {Set<string>} */ const names = new Set();
  for (const doc of docs) {
    if (!doc.flags.documents) continue;
    for (const s of doc.documentedSymbols ?? []) names.add(s);
    if (doc.kind === "generated" && doc.documentedSymbols !== undefined) continue;
    if (doc.kind === "components-json") {
      const entries = /** @type {unknown} */ (JSON.parse(doc.text));
      if (!Array.isArray(entries)) continue;
      for (const e of entries) {
        if (!e || typeof e !== "object") continue;
        for (const key of ["export", "propsInterface", "usage"]) {
          const v = /** @type {Record<string, unknown>} */ (e)[key];
          if (typeof v === "string") addIdentifiers(names, v);
        }
      }
      continue;
    }
    if (doc.kind !== "markdown" && doc.kind !== "generated") continue;
    /** @type {Set<number>} */ const fenced = new Set();
    for (const block of scanFences(doc.text)) {
      addIdentifiers(names, block.code);
      for (let l = block.fenceLine; l <= block.endLine; l++) fenced.add(l);
    }
    const prose = doc.text
      .split(/\r?\n/)
      .filter((_, i) => !fenced.has(i + 1))
      .join("\n");
    for (const m of prose.matchAll(INLINE_CODE)) addIdentifiers(names, m[1] ?? "");
  }
  return names;
}

/**
 * 1-based line of `"${name}"` after the first line containing `anchor` in a baseline file, or undefined.
 * @param {readonly string[]} lines
 * @param {string} anchor
 * @param {string} name
 */
export function baselineLine(lines, anchor, name) {
  const start = lines.findIndex((l) => l.includes(anchor));
  if (start < 0) return undefined;
  const quoted = JSON.stringify(name);
  for (let i = start + 1; i < lines.length; i++) if (lines[i]?.includes(quoted)) return i + 1;
  return undefined;
}

/**
 * Docs Drift Gate `exports-documented` (ratchet): every public value export is mentioned in the
 * documentation or listed in the Docs Baseline (the tool only prunes it; additions are deliberate hand
 * edits justified in the PR); type-only exports produce notices until
 * `config.exports.enforceTypes` is on (#83). Baselined names that are now documented or no longer
 * exported are `BASELINE_STALE`.
 * @type {import("../index.d.mts").Gate}
 */
export const exportsDocumentedGate = {
  id: "exports-documented",
  defaultOn: true,
  async run(ctx) {
    const exports = await (await ctx.api()).exports();
    const documented = collectDocumentedNames(await ctx.corpus());
    const baseline = ctx.baseline()["exports-documented"];
    const { enforceTypes } = ctx.config.exports;
    const { baselinePath } = ctx.config;
    /** @type {Map<string, Set<string>>} */ const exported = new Map();
    /** @type {DocsFinding[]} */ const findings = [];

    for (const e of exports) {
      const { specifier, name, kind } = e;
      let names = exported.get(specifier);
      if (!names) exported.set(specifier, (names = new Set()));
      names.add(name);
      if (documented.has(name) || baseline[specifier]?.includes(name)) continue;
      /** @type {Pick<DocsFinding, "file" | "line">} */ const at = { file: e.file };
      if (e.line !== undefined) at.line = e.line;
      if (kind === "type" && !enforceTypes) {
        findings.push({
          gate: "exports-documented",
          severity: "notice",
          code: "EXPORT_TYPE_UNDOCUMENTED",
          ...at,
          message: `Type \`${name}\` (${specifier}) is not documented yet.`,
          fix: "document it, or leave it to the generated API reference (#83), which will make type exports enforced.",
          subject: specifier,
        });
        continue;
      }
      findings.push({
        gate: "exports-documented",
        severity: "error",
        code: "EXPORT_UNDOCUMENTED",
        ...at,
        message: `\`${name}\` (${kind} export of ${specifier}) is not mentioned in any documentation (site pages, skills, README, GLOSSARY, components.json).`,
        fix: `document \`${name}\` where readers of ${specifier} look (inline code or a snippet in site/content or skills/), or add it to ${baselinePath} → exports-documented["${specifier}"] by hand and justify it in the PR description.`,
        subject: `exports-documented:${specifier}:${name}`,
      });
    }

    const entries = Object.entries(baseline);
    if (entries.length > 0) {
      const lines = ctx.fs.exists(baselinePath) ? ctx.fs.read(baselinePath).split(/\r?\n/) : [];
      for (const [spec, names] of entries) {
        for (const name of names) {
          const gone = !exported.get(spec)?.has(name);
          if (!gone && !documented.has(name)) continue;
          /** @type {DocsFinding} */
          const finding = {
            gate: "exports-documented",
            severity: "error",
            code: "BASELINE_STALE",
            file: baselinePath,
            message: gone ? `Baselined \`${name}\` is no longer exported from ${spec}.` : `Baselined \`${name}\` (${spec}) is now documented.`,
            fix: PRUNE_FIX,
            subject: `exports-documented:${spec}:${name}`,
          };
          const line = baselineLine(lines, `${JSON.stringify(spec)}: [`, name);
          if (line !== undefined) finding.line = line;
          findings.push(finding);
        }
      }
    }
    return findings;
  },
};

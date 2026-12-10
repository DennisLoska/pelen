// @ts-check
import { findSection } from "../corpus.mjs";
import { baselineLine, PRUNE_FIX } from "./exports-documented.mjs";

/** @typedef {import("../index.d.mts").DocsFinding} DocsFinding */
/** @typedef {import("../index.d.mts").DocsSyncContext} DocsSyncContext */
/** @typedef {import("../index.d.mts").CoverageRule} CoverageRule */
/** @typedef {import("../index.d.mts").CoverageTarget} CoverageTarget */

/** @param {string} s */
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** @param {"quoted" | "token"} match @param {string} item */
const matcher = (match, item) =>
  match === "quoted" ? new RegExp(`[\`"']${esc(item)}[\`"']`) : new RegExp(`(?<![\\w-])${esc(item)}(?![\\w-])`);

/**
 * Text a coverage target scopes to, and the line findings report (undefined for whole-file targets).
 * @param {DocsSyncContext} ctx
 * @param {CoverageTarget} target
 * @returns {{ text: string; line?: number } | undefined}
 */
function scopeOf(ctx, target) {
  if (!ctx.fs.exists(target.file)) return undefined;
  const text = ctx.fs.read(target.file);
  if (target.section) {
    const section = findSection(text, target.section);
    return section && { text: section.text, line: section.startLine };
  }
  if (target.line) {
    const needle = target.line;
    const lines = text.split(/\r?\n/);
    const idx = lines.findIndex((l) => l.includes(needle));
    return idx < 0 ? undefined : { text: lines[idx] ?? "", line: idx + 1 };
  }
  return { text };
}

/**
 * @param {DocsSyncContext} ctx
 * @param {CoverageRule} rule
 * @returns {Promise<DocsFinding[]>}
 */
async function checkRule(ctx, rule) {
  const all = await rule.items(ctx);
  const items = rule.range ? [...new Set([all[0], all[all.length - 1]].filter((x) => x !== undefined))] : all;
  /** @type {DocsFinding[]} */ const findings = [];
  for (const target of rule.targets) {
    const { file, section } = target;
    const scope = scopeOf(ctx, target);
    if (!scope) {
      findings.push({
        gate: "coverage",
        severity: "error",
        code: "COVERAGE_TARGET_MISSING",
        file,
        message: `${file}${section ? ` § ${section}` : ""}${target.line ? ` (line containing "${target.line}")` : ""} was not found.`,
        fix: "restore it or update the coverage targets in scripts/lib/docs-sync/config.mjs.",
        subject: `${rule.id}:${file}`,
      });
      continue;
    }
    for (const item of items) {
      if (matcher(rule.match, item).test(scope.text)) continue;
      /** @type {DocsFinding} */
      const finding = {
        gate: "coverage",
        severity: "error",
        code: "COVERAGE_MISSING",
        file,
        message: `${rule.label} "${item}" (rule ${rule.id}) is not mentioned in ${file}${section ? ` § ${section}` : ""}.`,
        fix: `mention \`${item}\` in ${file}${file.startsWith("skills/") ? ", then run `npm run skills:write`" : ""}.`,
        subject: `${rule.id}:${item}`,
      };
      if (scope.line !== undefined) finding.line = scope.line;
      findings.push(finding);
    }
  }
  return findings;
}

/**
 * UI Primitive checks: every `@pelen/kit/ui` value export `N` with an exported `NProps` has a
 * components.json entry (or is a subpart prefixed by an entry's `export`, or is baselined); every
 * components.json `export`/`propsInterface` is exported; every entry `export` appears in the pelen-ui skill.
 * @param {DocsSyncContext} ctx
 * @returns {Promise<DocsFinding[]>}
 */
async function checkUiComponents(ctx) {
  const { specifier, componentsJson, skill } = ctx.config.uiComponents;
  const { baselinePath } = ctx.config;
  const api = await ctx.api();
  // Undeduplicated: a name @pelen/kit/ui re-exports from another Entry Point still counts for ui.
  const uiExports = api.exportsOf ? await api.exportsOf(specifier) : (await api.exports()).filter((e) => e.specifier === specifier);
  const exportedNames = new Set(uiExports.map((e) => e.name));
  const components = new Set(uiExports.filter((e) => e.kind === "value" && exportedNames.has(`${e.name}Props`)).map((e) => e.name));
  const text = ctx.fs.exists(componentsJson) ? ctx.fs.read(componentsJson) : "[]";
  const entries = /** @type {Record<string, unknown>[]} */ (JSON.parse(text)).filter((e) => e && typeof e === "object");
  const entryExports = entries.map((e) => e.export).filter((x) => typeof x === "string");
  /** @param {string} n */
  const covered = (n) => entryExports.some((x) => n === x || n.startsWith(x));
  const baselined = ctx.baseline()["ui-components"];
  /** @type {DocsFinding[]} */ const findings = [];

  for (const n of components) {
    if (covered(n) || baselined.includes(n)) continue;
    findings.push({
      gate: "coverage",
      severity: "error",
      code: "UI_COMPONENT_UNLISTED",
      file: componentsJson,
      message: `\`${n}\` is exported from ${specifier} with \`${n}Props\` but has no components.json entry.`,
      fix: `add a components.json entry for ${n} (slug, name, export, category, description, usage, propsInterface) so pelen.dev documents it, or, if it is a subpart, add "${n}" to ${baselinePath} → ui-components.`,
      subject: `ui-components::${n}`,
    });
  }

  const baselineLines = baselined.length > 0 && ctx.fs.exists(baselinePath) ? ctx.fs.read(baselinePath).split(/\r?\n/) : [];
  for (const n of baselined) {
    const gone = !components.has(n);
    if (!gone && !covered(n)) continue;
    /** @type {DocsFinding} */
    const finding = {
      gate: "coverage",
      severity: "error",
      code: "BASELINE_STALE",
      file: baselinePath,
      message: gone
        ? `Baselined UI component \`${n}\` is no longer exported with a Props type.`
        : `Baselined UI component \`${n}\` now has a components.json entry.`,
      fix: PRUNE_FIX,
      subject: `ui-components::${n}`,
    };
    const line = baselineLine(baselineLines, '"ui-components"', n);
    if (line !== undefined) finding.line = line;
    findings.push(finding);
  }

  const jsonLines = text.split(/\r?\n/);
  for (const e of entries) {
    const slug = typeof e.slug === "string" ? e.slug : String(e.export ?? "?");
    for (const key of ["export", "propsInterface"]) {
      const value = e[key];
      if (typeof value !== "string" || exportedNames.has(value)) continue;
      /** @type {DocsFinding} */
      const finding = {
        gate: "coverage",
        severity: "error",
        code: "COMPONENT_EXPORT_MISSING",
        file: componentsJson,
        message: `components.json entry "${slug}" names ${key} \`${value}\`, which ${specifier} does not export.`,
        fix: `fix the "${key}" value or export \`${value}\` from src/ui/index.ts.`,
        subject: `${slug}:${key}`,
      };
      const needle = `${JSON.stringify(key)}: ${JSON.stringify(value)}`;
      const idx = jsonLines.findIndex((l) => l.includes(needle));
      if (idx >= 0) finding.line = idx + 1;
      findings.push(finding);
    }
  }

  const skillText = ctx.fs.exists(skill) ? ctx.fs.read(skill) : undefined;
  if (skillText === undefined) {
    findings.push({
      gate: "coverage",
      severity: "error",
      code: "COVERAGE_TARGET_MISSING",
      file: skill,
      message: `${skill} was not found.`,
      fix: "restore it or update uiComponents.skill in scripts/lib/docs-sync/config.mjs.",
      subject: `ui-skill:${skill}`,
    });
  } else {
    for (const exp of entryExports) {
      if (matcher("token", exp).test(skillText)) continue;
      findings.push({
        gate: "coverage",
        severity: "error",
        code: "COVERAGE_MISSING",
        file: skill,
        message: `components.json component \`${exp}\` is not mentioned in ${skill}.`,
        fix: `mention \`${exp}\` in ${skill}, then run \`npm run skills:write\`.`,
        subject: `ui-skill:${exp}`,
      });
    }
  }
  return findings;
}

/**
 * Docs Drift Gate `coverage` (AGENTS.md rule 6, sets derived from code): every item of each
 * `config.coverage` rule (Chat Events, theme IDs, Semantic/Syntax/Chart Tokens) appears in each
 * target, plus the UI Primitive ↔ components.json ↔ pelen-ui skill consistency checks.
 * @type {import("../index.d.mts").Gate}
 */
export const coverageGate = {
  id: "coverage",
  defaultOn: true,
  async run(ctx) {
    /** @type {DocsFinding[]} */ const findings = [];
    for (const rule of ctx.config.coverage) findings.push(...(await checkRule(ctx, rule)));
    findings.push(...(await checkUiComponents(ctx)));
    return findings;
  },
};

// @ts-check
import { findSection } from "../corpus.mjs";
import { collectIgnores } from "../ignores.mjs";
import { entryPointsFromExports } from "../values.mjs";

/** @typedef {import("../index.d.mts").DocsFinding} DocsFinding */

const SITE_FIX = "restore the heading or update entryPointSites in scripts/lib/docs-sync/config.mjs.";
const SPECIFIER = /@pelen\/kit((?:\/[\w.-]+)*)(\/\*)?/g;

/**
 * Docs Drift Gate `entry-points`: every configured Entry Point site (file + heading) lists every
 * Entry Point derived from `package.json#exports`, and no Docs Corpus document mentions a
 * `@pelen/kit/...` specifier that is not published (glob mentions such as `@pelen/kit/x/*` and
 * filesystem paths such as `node_modules/@pelen/kit/...` are ignored).
 * @type {import("../index.d.mts").Gate}
 */
export const entryPointsGate = {
  id: "entry-points",
  defaultOn: true,
  async run(ctx) {
    const name = ctx.packageJson.name ?? "@pelen/kit";
    const exports = ctx.packageJson.exports;
    const eps = entryPointsFromExports(exports, name);
    /** @type {DocsFinding[]} */ const findings = [];

    for (const site of ctx.config.entryPointSites) {
      const { file, heading } = site;
      if (!ctx.fs.exists(file)) {
        findings.push({ gate: "entry-points", severity: "error", code: "ENTRY_POINT_SITE_MISSING", file, message: `${file} does not exist.`, fix: SITE_FIX });
        continue;
      }
      const section = findSection(ctx.fs.read(file), heading);
      if (!section) {
        findings.push({
          gate: "entry-points",
          severity: "error",
          code: "ENTRY_POINT_SITE_MISSING",
          file,
          message: `Heading "${heading}" was not found in ${file}.`,
          fix: SITE_FIX,
        });
        continue;
      }
      for (const kind of site.require) {
        for (const ep of eps[kind]) {
          if (section.text.includes(`\`${ep.specifier}\``)) continue;
          findings.push({
            gate: "entry-points",
            severity: "error",
            code: "ENTRY_POINT_MISSING",
            file,
            line: section.startLine,
            message: `\`${ep.specifier}\` (package.json#exports "${ep.key}") is not listed in ${file} § ${heading}.`,
            fix: `add \`${ep.specifier}\` (in backticks) to the "${heading}" section of ${file}${file.startsWith("skills/") ? ", then run `npm run skills:write`" : ""}.`,
            subject: ep.specifier,
          });
        }
      }
    }

    /** @type {Set<string>} */ const known = new Set([...eps.ts, ...eps.css].map((ep) => ep.specifier));
    if (exports && Object.hasOwn(exports, "./package.json")) known.add(`${name}/package.json`);
    const knownList = [...known].map((s) => `\`${s}\``).join(", ");

    for (const doc of await ctx.corpus()) {
      const { ignored, findings: ignoreFindings } = collectIgnores(doc, "entry-points");
      findings.push(...ignoreFindings);
      const lines = doc.text.split(/\r?\n/);
      for (let i = 0; i < lines.length; i++) {
        const line = i + 1;
        if (ignored.has(line)) continue;
        const text = lines[i] ?? "";
        for (const m of text.matchAll(SPECIFIER)) {
          if (m[2] || text.slice(0, m.index).endsWith("node_modules/")) continue;
          const spec = `@pelen/kit${(m[1] ?? "").replace(/\.+$/, "")}`;
          if (known.has(spec)) continue;
          findings.push({
            gate: "entry-points",
            severity: "error",
            code: "ENTRY_POINT_STALE",
            file: doc.path,
            line,
            column: (m.index ?? 0) + 1,
            message: `\`${spec}\` is not an Entry Point in package.json#exports.`,
            fix: `use a published specifier (${knownList}) or remove the mention; glob mentions such as \`@pelen/kit/x/*\` are ignored.`,
            subject: spec,
          });
        }
      }
    }
    return findings;
  },
};

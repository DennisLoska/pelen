// @ts-check
import { DocsConfigError } from "../errors.mjs";

/** @typedef {import("../index.d.mts").DocsFinding} DocsFinding */
/** @typedef {Extract<import("../index.d.mts").GeneratorConfig, { kind: "deterministic" }>} DeterministicGenerator */

/**
 * First run of a deterministic generator, memoized on the context so `site-live` reuses it.
 * @param {import("../index.d.mts").DocsSyncContext} ctx
 * @param {DeterministicGenerator} g
 * @returns {Promise<ReadonlyMap<string, string>>}
 */
export const getGeneratedArtifacts = (ctx, g) => ctx.cache(`generated:${g.id}`, () => g.generate(ctx));

/**
 * First differing file (sorted by path) and 1-based line between two artifact maps.
 * A file present in only one map differs at line 1.
 * @param {ReadonlyMap<string, string>} a
 * @param {ReadonlyMap<string, string>} b
 * @returns {{ path: string; line: number; a: string; b: string } | undefined}
 */
export function firstDifference(a, b) {
  for (const path of [...new Set([...a.keys(), ...b.keys()])].sort()) {
    const x = a.get(path);
    const y = b.get(path);
    if (x === y) continue;
    if (x === undefined || y === undefined) return { path, line: 1, a: x ?? "<missing>", b: y ?? "<missing>" };
    const la = x.split("\n");
    const lb = y.split("\n");
    for (let i = 0; i < Math.max(la.length, lb.length); i++) {
      if (la[i] !== lb[i]) return { path, line: i + 1, a: la[i] ?? "", b: lb[i] ?? "" };
    }
  }
  return undefined;
}

/** Fix text for `GENERATED_FAILED` (a deterministic generator threw). */
export const GENERATED_FAILED_FIX = "run `npm run site:build` locally to see the full error and fix the source it names.";

/** @param {string} s @param {number} [n] */
export const trunc = (s, n = 80) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

/**
 * Docs Drift Gate `generated`: `exec` generators must pass their `--check` command, and
 * `deterministic` generators must produce byte-identical output on two in-memory runs.
 * @type {import("../index.d.mts").Gate}
 */
export const generatedGate = {
  id: "generated",
  defaultOn: true,
  async run(ctx) {
    /** @type {DocsFinding[]} */ const findings = [];
    for (const g of ctx.config.generators) {
      if (g.kind === "exec") {
        if (!ctx.exec) throw new DocsConfigError("generated: this context cannot run commands");
        const r = await ctx.exec(g.command);
        if (r.code !== 0) {
          findings.push({
            gate: "generated",
            severity: "error",
            code: "GENERATED_OUT_OF_DATE",
            file: g.file,
            subject: g.id,
            message: `${g.id}: \`${g.command.join(" ")}\` exited ${r.code}: ${trunc((r.stderr || r.stdout || "no output").trim(), 500)}`,
            fix: g.fix,
          });
        }
        continue;
      }
      let a;
      let b;
      try {
        a = await getGeneratedArtifacts(ctx, g);
        b = await g.generate(ctx);
      } catch (error) {
        findings.push({
          gate: "generated",
          severity: "error",
          code: "GENERATED_FAILED",
          file: g.outDir,
          message: `${g.id}: generator threw: ${trunc(error instanceof Error ? error.message : String(error), 500)}`,
          fix: GENERATED_FAILED_FIX,
        });
        continue;
      }
      const diff = firstDifference(a, b);
      if (diff) {
        findings.push({
          gate: "generated",
          severity: "error",
          code: "GENERATED_NONDETERMINISTIC",
          file: `${g.outDir}/${diff.path}`,
          line: diff.line,
          subject: g.id,
          message: `${g.id} produced different output for ${diff.path} on two runs (line ${diff.line}: ${JSON.stringify(trunc(diff.a))} vs ${JSON.stringify(trunc(diff.b))}).`,
          fix: "remove timestamps, random values, absolute paths and unordered iteration from the generator so the same inputs give byte-identical output.",
        });
      }
    }
    return findings;
  },
};

// @ts-check
import { collectIgnores } from "../ignores.mjs";

/** @typedef {import("../index.d.mts").DocsFinding} DocsFinding */

/**
 * Docs Drift Gate `claims`: numeric Docs Claims in prose (e.g. "13 Entry Points", "64+ components")
 * must equal (`exact`) or not exceed (`atLeast`) a value derived from code. A claim's value is
 * computed lazily, only when some text matches its pattern; a `required` claim whose pattern
 * matches nothing is reported as dead.
 * @type {import("../index.d.mts").Gate}
 */
export const claimsGate = {
  id: "claims",
  defaultOn: true,
  async run(ctx) {
    /** @type {DocsFinding[]} */ const findings = [];
    const docs = [];
    for (const doc of await ctx.corpus()) {
      if (doc.kind === "source") continue;
      const { ignored, findings: ignoreFindings } = collectIgnores(doc, "claims");
      findings.push(...ignoreFindings);
      docs.push({ doc, ignored, lines: doc.text.split(/\r?\n/) });
    }

    for (const claim of ctx.config.claims) {
      const { flags } = claim.pattern;
      const re = new RegExp(claim.pattern.source, flags.includes("g") ? flags : `${flags}g`);
      /** @type {number | undefined} */ let value;
      let matched = false;
      for (const { doc, ignored, lines } of docs) {
        for (let i = 0; i < lines.length; i++) {
          const line = i + 1;
          if (ignored.has(line)) continue;
          for (const m of (lines[i] ?? "").matchAll(re)) {
            matched = true;
            value ??= await claim.value(ctx);
            const n = Number(m[1]);
            const ok = claim.mode === "exact" ? n === value : value >= n;
            if (ok) continue;
            findings.push({
              gate: "claims",
              severity: "error",
              code: "CLAIM_MISMATCH",
              file: doc.path,
              line,
              column: (m.index ?? 0) + 1,
              message: `Claims "${m[0]}"; ${claim.describe} is ${value}.`,
              fix: claim.mode === "exact" ? `change the number to ${value}.` : `lower the number to at most ${value} or add the missing entries.`,
              subject: claim.id,
            });
          }
        }
      }
      if (claim.required && !matched) {
        findings.push({
          gate: "claims",
          severity: "error",
          code: "CLAIM_PATTERN_DEAD",
          file: "scripts/lib/docs-sync/config.mjs",
          message: `Claim "${claim.id}" (${claim.pattern}) matched nothing in the Docs Corpus.`,
          fix: "restore the wording this claim checks, or update/remove the claim in scripts/lib/docs-sync/config.mjs.",
          subject: claim.id,
        });
      }
    }
    return findings;
  },
};

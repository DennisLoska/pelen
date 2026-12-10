// @ts-check
import { resolve } from "node:path";
import ts from "typescript";
import { getDocsProgram } from "../api-model.mjs";
import { DocsConfigError } from "../errors.mjs";

/**
 * A `@ts-nocheck` / `@ts-ignore` / `@ts-expect-error` directive comment (it would hide drift from the
 * Snippet Check). Matches every form TypeScript honors: line comments (`// @ts-ignore`), block and
 * JSDoc comments (`/* @ts-nocheck`, `/** @ts-ignore`) and block continuation lines (` * @ts-ignore`).
 */
const SUPPRESSION = /(?:\/\/+|\/\*+|^\s*\*+)\s*(@ts-(?:nocheck|ignore|expect-error))\b/g;

/**
 * `SNIPPET_SUPPRESSED` errors for TypeScript suppression comments inside checked snippets.
 * @param {import("../index.d.mts").SnippetChain} chain
 * @returns {import("../index.d.mts").DocsFinding[]}
 */
function suppressions(chain) {
  /** @type {import("../index.d.mts").DocsFinding[]} */ const out = [];
  for (const { snippet } of chain.segments) {
    snippet.code.split("\n").forEach((text, i) => {
      for (const m of text.matchAll(SUPPRESSION)) {
        out.push({
          gate: "snippets",
          severity: "error",
          code: "SNIPPET_SUPPRESSED",
          file: snippet.docPath,
          line: snippet.line + (snippet.standalone ? 0 : i),
          ...(snippet.standalone ? {} : { column: (m.index ?? 0) + 1 + snippet.indent }),
          message: `\`${m[1]}\` in a checked snippet hides type errors from the Snippet Check.`,
          fix: snippet.standalone
            ? `remove \`${m[1]}\` from the components.json usage and fix the usage so it compiles against the public API.`
            : `remove \`${m[1]}\` and fix the snippet, or mark the fence \`${chain.lang} no-check: <reason>\` if it is intentionally partial.`,
        });
      }
    });
  }
  return out;
}

/**
 * Docs Drift Gate `snippets` (Snippet Check): type-checks every ts/tsx/js/jsx fence and every
 * components.json usage against the built public types, mapping diagnostics to doc lines.
 * `@ts-nocheck` / `@ts-ignore` / `@ts-expect-error` in a checked snippet is a `SNIPPET_SUPPRESSED` error.
 * @type {import("../index.d.mts").Gate}
 */
export const snippetsGate = {
  id: "snippets",
  defaultOn: true,
  async run(ctx) {
    const { program, chains, directiveFindings } = await getDocsProgram(ctx);
    const findings = [...directiveFindings];
    for (const chain of chains) {
      const sf = program.getSourceFile(resolve(ctx.repoRoot, chain.fileName));
      if (!sf) throw new DocsConfigError(`snippet program lost ${chain.fileName}`);
      findings.push(...suppressions(chain));
      for (const d of [...program.getSyntacticDiagnostics(sf), ...program.getSemanticDiagnostics(sf)]) findings.push(toFinding(chain, sf, d));
    }
    return findings;
  },
};

/**
 * @param {import("../index.d.mts").SnippetChain} chain
 * @param {ts.SourceFile} sf
 * @param {ts.Diagnostic} d
 * @returns {import("../index.d.mts").DocsFinding}
 */
function toFinding(chain, sf, d) {
  const { line, character } = sf.getLineAndCharacterOfPosition(d.start ?? 0);
  const seg =
    chain.segments.find((s) => line >= s.startLine && line < s.startLine + s.lineCount) ??
    /** @type {import("../index.d.mts").SnippetSegment} */ (chain.segments[chain.segments.length - 1]);
  const { snippet } = seg;
  const message = ts.flattenDiagnosticMessageText(d.messageText, " ");
  const code = `TS${d.code}`;
  if (snippet.standalone) {
    return {
      gate: "snippets",
      severity: "error",
      code,
      file: snippet.docPath,
      line: snippet.line,
      message: `${message} (usage of "${snippet.label}", snippet line ${line + 1})`,
      fix: "update the usage snippet in components.json to match the public API (each usage compiles as its own .tsx module with its own imports).",
    };
  }
  const undeclared = d.code === 2304 || d.code === 2552;
  const declareHint = undeclared
    ? ` If it builds on an earlier fence on this page, start it with \`${chain.lang} continue\`; for host placeholders add a visible \`declare\` line.`
    : "";
  return {
    gate: "snippets",
    severity: "error",
    code,
    file: snippet.docPath,
    line: snippet.line + Math.min(Math.max(line - seg.startLine, 0), Math.max(seg.lineCount - 1, 0)),
    column: character + 1 + snippet.indent,
    message,
    fix: `update the snippet to match the public API, or mark the fence \`${chain.lang} no-check: <reason>\` if it is intentionally partial.${declareHint}`,
  };
}

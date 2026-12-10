import { describe, expect, it } from "vitest";
import {
  buildSnippetChains,
  createRepoContext,
  formatText,
  runDocsCheck,
} from "../../scripts/lib/docs-sync/index.mjs";

const DEFAULT_GATE_IDS = [
  "snippets",
  "model-ids",
  "entry-points",
  "claims",
  "exports-documented",
  "coverage",
  "generated",
];

describe("docs:check on the real repository", () => {
  it("passes every default Docs Drift Gate", async () => {
    const report = await runDocsCheck(createRepoContext(process.cwd()));
    expect(report.gates.map((gate) => gate.id)).toEqual(DEFAULT_GATE_IDS);
    expect(report.gates.filter((gate) => gate.errors > 0).map((gate) => gate.id), formatText(report)).toEqual([]);
    expect(report.summary.errors, formatText(report)).toBe(0);
    expect(report.summary.warnings, formatText(report)).toBe(0);
  }, 60_000);

  it("builds Snippet Chains from every documented source", async () => {
    const ctx = createRepoContext(process.cwd());
    const { chains } = buildSnippetChains(await ctx.corpus());
    const from = (predicate: (docPath: string) => boolean) =>
      chains.filter((chain) => predicate(chain.docPath)).length;
    const siteContent = from((path) => path.startsWith("site/content/") && path.endsWith(".md"));
    const skills = from((path) => path.startsWith("skills/") && path.endsWith("/SKILL.md"));
    const readme = from((path) => path === "README.md");
    const componentsJson = from((path) => path === "site/content/components.json");
    for (const [source, count] of [
      ["site content", siteContent],
      ["skills", skills],
      ["README", readme],
      ["components.json", componentsJson],
    ] as const) {
      expect(count, `expected the snippets gate to build Snippet Chains from ${source}`).toBeGreaterThan(0);
    }
  }, 120_000);
});

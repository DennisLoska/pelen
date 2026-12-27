import { describe, expect, it } from "vitest";
import {
  DOCS_SYNC_CONFIG,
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

// Pinned so Known Model lifecycle dates (e.g. a retiresOn) cannot turn unrelated PRs red. The
// `npm run docs:check` CI step keeps the real clock: a stale Known Models table should fail there.
const NOW = new Date("2026-12-10T00:00:00Z");

describe("docs:check on the real repository", () => {
  it("passes every default Docs Drift Gate with type-only exports enforced", async () => {
    expect(DOCS_SYNC_CONFIG.exports.enforceTypes).toBe(true);
    const report = await runDocsCheck(createRepoContext(process.cwd(), { now: NOW }));
    expect(report.gates.map((gate) => gate.id)).toEqual(DEFAULT_GATE_IDS);
    expect(report.gates.filter((gate) => gate.errors > 0).map((gate) => gate.id), formatText(report)).toEqual([]);
    expect(report.summary.errors, formatText(report)).toBe(0);
    expect(report.summary.warnings, formatText(report)).toBe(0);
    expect(report.summary.notices, formatText(report)).toBe(0);
  }, 120_000);

  it("ships an empty exports-documented baseline", () => {
    expect(createRepoContext(process.cwd(), { now: NOW }).baseline()["exports-documented"]).toEqual({});
  });

  it("builds Snippet Chains from every documented source", async () => {
    const ctx = createRepoContext(process.cwd(), { now: NOW });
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

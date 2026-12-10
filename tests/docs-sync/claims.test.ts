import { describe, expect, it } from "vitest";
import { DOCS_SYNC_CONFIG, DocsConfigError, markdown, type ClaimConfig } from "../../scripts/lib/docs-sync/index.mjs";
import { findingsOf, fixtureContext, md, pick } from "./helpers.js";

const ts13 = Object.fromEntries(
  [".", "./ai", "./themes", "./chat", "./chat/server", "./system", "./system/server", "./eval", "./eval/server", "./rpc", "./rpc/server", "./ui", "./skills"].map((k) => [k, { types: `./dist/${k}.d.ts`, import: `./dist/${k}.js` }]),
);
const EXPORTS = { ...ts13, "./themes/themes.css": "x", "./themes/tailwind.css": "x", "./ui/tailwind.css": "x", "./package.json": "./package.json" };
const corpus = [markdown({ id: "all", globs: ["README.md", "docs/**/*.md"] })];
const components = (n: number) => JSON.stringify(Array.from({ length: n }, (_, i) => ({ slug: `c${i}` })));
const check = (files: Record<string, string>, claims: readonly ClaimConfig[] = DOCS_SYNC_CONFIG.claims, extra: Record<string, unknown> = {}) =>
  findingsOf(
    "claims",
    fixtureContext(
      { "site/content/components.json": components(64), "src/ui/icons/catalog.tsx": 'export const ICON_CATALOG: readonly IconMeta[] = [icon("a"), icon("b")];\n', ...files },
      {
        packageJson: { exports: EXPORTS },
        imports: { themes: { THEME_IDS: Array.from({ length: 18 }, (_, i) => `t${i}`) } },
        api: { exports: async () => [], exportsOf: async () => [], unionLiterals: async () => ["session", "delta"] },
        config: { claims, corpus, claimFiles: [] },
        ...extra,
      },
    ),
  );
const WORDING = md([
  "`@pelen/kit` publishes 13 TypeScript/ESM Entry Points (plus 3 CSS subpaths).",
  "Choose one of the 13 Entry Points. Ships all 18 themes and 18 built-in themes.",
  "2 geometric icons, 2 icons. 64+ accessible components.",
]);

describe("claims gate", () => {
  it("passes when every numeric claim matches derived values", async () => {
    expect(await check({ "README.md": WORDING })).toEqual([]);
  });

  it("reports an exact mismatch with the derived value", async () => {
    const out = await check({ "README.md": WORDING.replace("13 TypeScript", "14 TypeScript") });
    expect(out.map(pick)).toEqual([{ gate: "claims", severity: "error", code: "CLAIM_MISMATCH", file: "README.md", line: 1, column: 24 }]);
    expect(out[0]!.message).toBe('Claims "14 TypeScript/ESM Entry Points"; the number of TypeScript Entry Points in package.json#exports (keys with a `types` condition) is 13.');
    expect(out[0]!.fix).toBe("change the number to 13.");
  });

  it("treats N+ claims as lower bounds", async () => {
    expect(await check({ "README.md": WORDING, "site/content/components.json": components(70) })).toEqual([]);
    const out = await check({ "README.md": WORDING, "site/content/components.json": components(60) });
    expect(out.map((f) => [f.code, f.line])).toEqual([["CLAIM_MISMATCH", 3]]);
    expect(out[0]!.fix).toBe("lower the number to at most 60 or add the missing entries.");
  });

  it("derives themes from @pelen/kit/themes and icons from ICON_CATALOG", async () => {
    const out = await check({ "README.md": WORDING.replace("all 18 themes", "all 19 themes").replace("2 icons", "3 icons") });
    expect(out.map((f) => [f.code, f.fix])).toEqual([
      ["CLAIM_MISMATCH", "change the number to 18."],
      ["CLAIM_MISMATCH", "change the number to 2."],
    ]);
  });

  it("checks Chat Event counts through the api model", async () => {
    expect((await check({ "README.md": `${WORDING}Streams 3 typed Chat Events.\n` })).map((f) => f.fix)).toEqual(["change the number to 2."]);
  });

  it("reports a required claim whose pattern matches nothing", async () => {
    const dead: ClaimConfig = { id: "unicorns", pattern: /\b(\d+) unicorns\b/g, mode: "exact", required: true, describe: "unicorns", value: async () => 1 };
    const out = await check({ "README.md": WORDING }, [dead]);
    expect(out.map(pick)).toEqual([{ gate: "claims", severity: "error", code: "CLAIM_PATTERN_DEAD", file: "scripts/lib/docs-sync/config.mjs", line: undefined, column: undefined }]);
    expect(out[0]!.message).toContain('Claim "unicorns"');
    expect(await check({ "README.md": WORDING }, [{ ...dead, required: false }])).toEqual([]);
  });

  it("counts palettes as themes and accepts \"N+ accessible SolidJS components\"", async () => {
    const text = `${WORDING}All 18 palettes, 18 built-in palettes. 64+ accessible SolidJS components.\n`;
    expect(await check({ "README.md": text })).toEqual([]);
    const out = await check({ "README.md": text.replace("18 built-in palettes", "17 built-in palettes").replace("64+ accessible SolidJS", "65+ accessible SolidJS") });
    expect(out.map((f) => [f.code, f.line, f.fix])).toEqual([
      ["CLAIM_MISMATCH", 4, "change the number to 18."],
      ["CLAIM_MISMATCH", 4, "lower the number to at most 64 or add the missing entries."],
    ]);
  });

  it("checks claims in claim files outside the Docs Corpus (site source, HTML, generator scripts)", async () => {
    const files = {
      "README.md": WORDING,
      "site/src/routes/home.tsx": 'const d = "19 built-in palettes (core, Omarchy, editorial)"; const u = "64+ accessible SolidJS components, 3 icons";\n',
      "site/index.html": '<meta name="description" content="pelen: 17 built-in themes, streaming chat." />\n',
      "scripts/lib/site-docs.mjs": '  "> kit: router, 20 themes (`@pelen/kit/themes`), chat.",\n',
    };
    const claimFiles = ["site/src/routes/home.tsx", "site/index.html", "scripts/lib/site-docs.mjs"];
    const out = await check(files, DOCS_SYNC_CONFIG.claims, { config: { claims: DOCS_SYNC_CONFIG.claims, corpus, claimFiles } });
    expect(out.map((f) => [f.code, f.file, f.line, f.fix])).toEqual([
      ["CLAIM_MISMATCH", "scripts/lib/site-docs.mjs", 1, "change the number to 18."],
      ["CLAIM_MISMATCH", "site/index.html", 1, "change the number to 18."],
      ["CLAIM_MISMATCH", "site/src/routes/home.tsx", 1, "change the number to 18."],
      ["CLAIM_MISMATCH", "site/src/routes/home.tsx", 1, "change the number to 2."],
    ]);
  });

  it("reports a missing claim file instead of skipping it", async () => {
    const out = await check({ "README.md": WORDING }, DOCS_SYNC_CONFIG.claims, { config: { claims: DOCS_SYNC_CONFIG.claims, corpus, claimFiles: ["site/index.html"] } });
    expect(out.map(pick)).toEqual([{ gate: "claims", severity: "error", code: "CLAIM_FILE_MISSING", file: "site/index.html", line: undefined, column: undefined }]);
  });

  it("checks the published site's hard-coded claims by default", () => {
    expect(DOCS_SYNC_CONFIG.claimFiles).toEqual(["site/src/routes/home.tsx", "site/index.html", "scripts/lib/site-docs.mjs"]);
  });

  it("does not evaluate a claim's value unless some text matches", async () => {
    const throwing: ClaimConfig = { id: "x", pattern: /\b(\d+) zebras\b/g, mode: "exact", required: false, describe: "x", value: async () => { throw new Error("evaluated"); } };
    expect(await check({ "README.md": WORDING }, [throwing])).toEqual([]);
  });
});

describe("DOCS_SYNC_CONFIG theme token coverage", () => {
  const rule = (id: string) => DOCS_SYNC_CONFIG.coverage.find((r) => r.id === id)!;
  const items = (id: string, themes: Record<string, readonly string[]>) =>
    rule(id).items(fixtureContext({}, { imports: { themes } }));

  it("throws DocsConfigError for a missing or empty theme token list instead of coercing it (H6)", async () => {
    await expect(items("semantic-tokens", {})).rejects.toThrow(DocsConfigError);
    await expect(items("semantic-tokens", { SEMANTIC_TOKENS: [] })).rejects.toThrow(DocsConfigError);
    await expect(items("syntax-tokens", { SYNTAX_TOKENS: [] })).rejects.toThrow(DocsConfigError);
    await expect(items("chart-tokens", { CHART_TOKENS: [] })).rejects.toThrow(DocsConfigError);
    await expect(items("theme-ids", {})).rejects.toThrow(DocsConfigError);
    await expect(items("theme-ids", { THEME_IDS: [] })).rejects.toThrow(DocsConfigError);
  });
});

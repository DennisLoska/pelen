import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  DocsConfigError,
  collectIgnores,
  computeFingerprint,
  countArrayLiteral,
  createMemoryContext,
  entryPointsFromExports,
  findSection,
  globToRegExp,
  matchesAnyGlob,
  pruneBaseline,
  runDocsCheck,
  scanFences,
  type DocsFinding,
} from "../../scripts/lib/docs-sync/index.mjs";
import { fixtureContext, md } from "./helpers.js";

const f = (o: Partial<DocsFinding> = {}): DocsFinding => ({
  gate: "model-ids", severity: "error", code: "MODEL_DEPRECATED", file: "a.md", line: 1, message: "m", fix: "x", ...o,
});

describe("globToRegExp", () => {
  it.each([
    ["site/**", "site/content/ai.md", true],
    ["site/**", "sites/x", false],
    ["scripts/lib/**", "scripts/lib/docs-sync/gates/snippets.mjs", true],
    ["scripts/build-*.mjs", "scripts/build-skills.mjs", true],
    ["scripts/build-*.mjs", "scripts/lib/build-x.mjs", false],
    ["tsconfig*.json", "tsconfig.build.json", true],
    ["demo/**/*.{ts,tsx}", "demo/server/settings.ts", true],
    ["demo/**/*.{ts,tsx}", "demo/app.tsx", true],
    ["demo/**/*.{ts,tsx}", "demo/app.js", false],
    ["skills/*/SKILL.md", "skills/pelen-ai/SKILL.md", true],
    ["skills/*/SKILL.md", "skills/a/b/SKILL.md", false],
    ["README.md", "README.md", true],
    ["docs/adr/**", "docs/adr/0014-x.md", true],
  ] as const)("%s ~ %s → %s", (glob, path, expected) => {
    expect(globToRegExp(glob).test(path)).toBe(expected);
  });
  it("matchesAnyGlob", () => {
    expect(matchesAnyGlob("tests/x.test.ts", ["src/**", "tests/**"])).toBe(true);
    expect(matchesAnyGlob("README.md", ["src/**"])).toBe(false);
  });
});

describe("scanFences", () => {
  it("finds fences at top level, in list items, in blockquotes, and nested longer fences", () => {
    const text = md([
      "# Title", "", "```ts continue", "const a = 1;", "```",
      "1. Step", "", "   ~~~tsx", "   <div />", "   ~~~",
      "> ```js", "> let b;", "> ```",
      "````md", "```ts", "````",
    ]);
    expect(scanFences(text)).toEqual([
      { info: "ts continue", fenceLine: 3, line: 4, endLine: 5, indent: 0, code: "const a = 1;\n" },
      { info: "tsx", fenceLine: 8, line: 9, endLine: 10, indent: 3, code: "<div />\n" },
      { info: "js", fenceLine: 11, line: 12, endLine: 13, indent: 2, code: "let b;\n" },
      { info: "md", fenceLine: 14, line: 15, endLine: 16, indent: 0, code: "```ts\n" },
    ]);
  });

  it("keeps `>` at the start of body lines of a fence not opened in a blockquote", () => {
    const text = md(["```tsx", "<Foo", "  bar", "  >", "> echo hi", ">", "```"]);
    expect(scanFences(text)).toEqual([
      { info: "tsx", fenceLine: 1, line: 2, endLine: 7, indent: 0, code: "<Foo\n  bar\n  >\n> echo hi\n>\n" },
    ]);
  });

  it("strips only the opening fence's blockquote depth from body lines", () => {
    const text = md(["> ```sh", "> > echo hi", "> plain", "> ```", "", "> > ```js", "> > let c;", "> > ```"]);
    expect(scanFences(text)).toEqual([
      { info: "sh", fenceLine: 1, line: 2, endLine: 4, indent: 2, code: "> echo hi\nplain\n" },
      { info: "js", fenceLine: 6, line: 7, endLine: 8, indent: 4, code: "let c;\n" },
    ]);
  });
});

describe("corpus providers", () => {
  it("exposes markdown snippets with 1-based doc lines", async () => {
    const ctx = fixtureContext({ "docs/a.md": md(["# A", "", "```tsx no-check: demo", "<A />", "```"]) });
    const [doc] = await ctx.corpus();
    expect(doc).toMatchObject({ path: "docs/a.md", kind: "markdown", providerId: "docs", flags: { snippets: true, documents: true, published: false } });
    expect(doc!.snippets()).toEqual([
      { docPath: "docs/a.md", lang: "tsx", info: "tsx no-check: demo", code: "<A />\n", line: 4, fenceLine: 3, indent: 0, standalone: false },
    ]);
  });

  it("loads fences whose body lines start with `>` without a parsing mismatch", async () => {
    const ctx = fixtureContext({ "docs/gt.md": md(["# GT", "", "```tsx", "<Foo", "  bar", "  >", "> echo hi", "```"]) });
    const [doc] = await ctx.corpus();
    expect(doc!.snippets().map((s) => s.code)).toEqual(["<Foo\n  bar\n  >\n> echo hi\n"]);
  });

  it("loads fences with trailing blank lines and blank-only fences", async () => {
    const ctx = fixtureContext({
      "docs/blank.md": md(["```ts", "const a = 1;", "", "```", "", "```ts", "", "```", "", "```ts", "", "", "```"]),
    });
    const [doc] = await ctx.corpus();
    expect(doc!.snippets().map((s) => s.code)).toEqual(["const a = 1;\n\n", "\n", "\n\n"]);
  });

  it("rejects a fence opened on a list-marker line (scanner and marked disagree)", async () => {
    const ctx = fixtureContext({ "docs/bad.md": md(["- ```ts", "  const x = 1;", "  ```"]) });
    await expect(ctx.corpus()).rejects.toThrow(DocsConfigError);
    await expect(fixtureContext({ "docs/bad.md": md(["- ```ts", "  const x = 1;", "  ```"]) }).corpus()).rejects.toThrow(/docs\/bad\.md/);
  });

  it("exposes each components.json usage as a standalone tsx snippet at its \"usage\" line", async () => {
    const json = JSON.stringify([{ slug: "a", usage: "<A />" }, { slug: "b", usage: "<B />\n" }], null, 2);
    const ctx = fixtureContext({ "docs/components.json": json });
    const [doc] = await ctx.corpus();
    expect(doc!.kind).toBe("components-json");
    expect(doc!.snippets().map((s) => [s.label, s.line, s.code, s.standalone])).toEqual([
      ["a", 4, "<A />\n", true],
      ["b", 8, "<B />\n", true],
    ]);
  });
});

describe("collectIgnores", () => {
  const text = md([
    "<!-- docs-check-ignore model-ids: historical example -->", "Use gpt-4o.", "Still ignored.", "",
    "Not ignored.", "<!-- docs-check-ignore model-ids -->", "x",
    "<!-- docs-check-ignore model-ids: fence -->", "```ts", "const m = 1;", "", "```",
    "// docs-check-ignore claims: code form", "13 Entry Points", "14 Entry Points",
  ]);
  const doc = { path: "docs/a.md", kind: "markdown" as const, text };
  it("ignores the next block for HTML markers and reports missing reasons", () => {
    const r = collectIgnores(doc, "model-ids");
    expect([...r.ignored].sort((a, b) => a - b)).toEqual([1, 2, 3, 6, 8, 9, 10, 11, 12]);
    expect(r.findings).toEqual([
      expect.objectContaining({ gate: "model-ids", severity: "error", code: "IGNORE_WITHOUT_REASON", file: "docs/a.md", line: 6 }),
    ]);
  });
  it("ignores only the next non-blank line for code markers and only for the named gate", () => {
    expect([...collectIgnores(doc, "claims").ignored].sort((a, b) => a - b)).toEqual([13, 14]);
    expect(collectIgnores(doc, "entry-points").ignored.size).toBe(0);
  });
});

describe("findSection", () => {
  const text = md(["# T", "## Entry Points", "a", "```md", "## not a heading", "```", "### Sub", "b", "## Next", "c"]);
  it("runs to the next heading of the same or higher level, ignoring fenced headings", () => {
    expect(findSection(text, "## Entry Points")).toEqual({
      startLine: 2, endLine: 8, text: "## Entry Points\na\n```md\n## not a heading\n```\n### Sub\nb",
    });
    expect(findSection(text, "### Sub")).toEqual({ startLine: 7, endLine: 8, text: "### Sub\nb" });
    expect(findSection(text, "## Missing")).toBeUndefined();
  });
});

describe("values", () => {
  it("derives Entry Points from package.json#exports only", () => {
    const pkg = JSON.parse(readFileSync("package.json", "utf8")) as { exports: Record<string, unknown> };
    const eps = entryPointsFromExports(pkg.exports);
    const typedKeys = Object.entries(pkg.exports)
      .filter(([, value]) => value !== null && typeof value === "object" && "types" in value && typeof value.types === "string")
      .map(([key]) => key);
    expect(eps.ts.map((e) => e.key)).toEqual(typedKeys);
    expect(typedKeys.length).toBeGreaterThanOrEqual(18);
    expect(eps.ts.map((e) => e.specifier)).toContain("@pelen/kit/testing");
    expect(eps.ts.map((e) => e.specifier)).toContain("@pelen/kit/server");
    expect(eps.css.map((e) => e.specifier)).toEqual([
      "@pelen/kit/themes/themes.css", "@pelen/kit/themes/tailwind.css", "@pelen/kit/ui/tailwind.css",
    ]);
    expect(eps.ts[0]).toEqual({ key: ".", specifier: "@pelen/kit", types: "./dist/index.d.ts", import: "./dist/index.js" });
    const withExtra = entryPointsFromExports({ ...pkg.exports, "./extra": { types: "./dist/extra/index.d.ts", import: "./dist/extra/index.js" } });
    expect(withExtra.ts.map((e) => e.specifier)).toContain("@pelen/kit/extra");
  });
  it("counts array literal elements and refuses spreads", () => {
    expect(countArrayLiteral('export const X: readonly string[] = ["a", "b", "c"];', "x.ts", "X")).toBe(3);
    expect(countArrayLiteral('export const X = ["a", "b"] as const;', "x.ts", "X")).toBe(2);
    expect(() => countArrayLiteral("export const X = [...A, 1];", "x.ts", "X")).toThrow(DocsConfigError);
    expect(() => countArrayLiteral("export const Y = [];", "x.ts", "X")).toThrow(/X/);
  });
});

describe("report helpers", () => {
  it("fingerprints errors and warnings by gate|code|file|message, ignoring lines and notices", () => {
    const a = computeFingerprint([f({ line: 1 }), f({ severity: "notice", code: "N", line: 3 })]);
    expect(a).toMatch(/^[0-9a-f]{64}$/);
    expect(computeFingerprint([f({ line: 99, column: 4 })])).toBe(a);
    expect(computeFingerprint([f({ message: "other" })])).not.toBe(a);
  });
  it("prunes only BASELINE_STALE subjects", () => {
    const baseline = { version: 1 as const, "exports-documented": { "@pelen/kit/ai": ["a", "b"], "@pelen/kit/x": ["c"] }, "ui-components": ["Z", "Y"] };
    const { baseline: next, removed } = pruneBaseline(baseline, [
      f({ code: "BASELINE_STALE", subject: "exports-documented:@pelen/kit/ai:a" }),
      f({ code: "BASELINE_STALE", subject: "exports-documented:@pelen/kit/x:c" }),
      f({ code: "BASELINE_STALE", subject: "ui-components::Z" }),
      f({ code: "EXPORT_UNDOCUMENTED", subject: "exports-documented:@pelen/kit/ai:b" }),
    ]);
    expect(next).toEqual({ version: 1, "exports-documented": { "@pelen/kit/ai": ["b"] }, "ui-components": ["Y"] });
    expect(removed.sort()).toEqual(["exports-documented:@pelen/kit/ai:a", "exports-documented:@pelen/kit/x:c", "ui-components::Z"]);
  });
  it("rejects unknown gates and missing fixture imports with DocsConfigError", async () => {
    const ctx = createMemoryContext({ files: {} });
    await expect(runDocsCheck(ctx, { gates: ["nope" as never] })).rejects.toThrow(/unknown gate "nope"/);
    await expect(ctx.importDist("themes")).rejects.toThrow(DocsConfigError);
    expect(ctx.baseline()).toEqual({ version: 1, "exports-documented": {}, "ui-components": [] });
  });
});

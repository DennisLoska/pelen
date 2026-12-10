import { describe, expect, it } from "vitest";
import { buildSnippetChains, parseFenceInfo } from "../../scripts/lib/docs-sync/index.mjs";
import { findingsOf, fixtureContext, md, pick } from "./helpers.js";

const FAKE_DTS = [
  "export interface Route { provider: string; model: string }",
  'export declare function route(provider: "openai" | "anthropic", model: string): Route;',
  "export declare const router: { complete(input: { prompt: string }): Promise<string> };",
  "",
].join("\n");
const PKG = { exports: { "./fake": { types: "./__fixtures__/dist/fake.d.ts", import: "./__fixtures__/dist/fake.js" } } };
const ctxFor = (files: Record<string, string>) =>
  fixtureContext({ "__fixtures__/dist/fake.d.ts": FAKE_DTS, ...files }, { packageJson: PKG });
const snippets = async (files: Record<string, string>) => findingsOf("snippets", ctxFor(files));

describe("snippets gate", { timeout: 30_000 }, () => {
  it("maps a type error to the Markdown line and column", async () => {
    const out = await snippets({ "docs/a.md": md(["# A", "", "```ts", 'import { route } from "@pelen/kit/fake";', 'route("x", "m");', "```"]) });
    expect(out.map(pick)).toEqual([{ gate: "snippets", severity: "error", code: "TS2345", file: "docs/a.md", line: 5, column: 7 }]);
    expect(out[0]!.message).toContain(`Argument of type '"x"' is not assignable to parameter of type '"openai" | "anthropic"'`);
    expect(out[0]!.fix).toContain("`ts no-check: <reason>`");
  });

  it("requires a reason for no-check and skips reasoned no-check fences", async () => {
    expect((await snippets({ "docs/a.md": md(["```ts no-check:", "nope(", "```"]) })).map(pick)).toEqual([
      { gate: "snippets", severity: "error", code: "FENCE_NO_CHECK_REASON", file: "docs/a.md", line: 1, column: undefined },
    ]);
    expect((await snippets({ "docs/a.md": md(["```ts no-check", "nope(", "```"]) })).map((f) => f.code)).toEqual(["FENCE_NO_CHECK_REASON"]);
    expect(await snippets({ "docs/a.md": md(["```ts no-check: partial signature listing", "nope(", "```"]) })).toEqual([]);
  });

  it("rejects unknown directives", async () => {
    const out = await snippets({ "docs/a.md": md(["```ts nocheck", "const a = 1;", "```"]) });
    expect(out.map(pick)).toEqual([{ gate: "snippets", severity: "error", code: "FENCE_UNKNOWN_ATTR", file: "docs/a.md", line: 1, column: undefined }]);
    expect(out[0]!.message).toContain('"nocheck"');
  });

  it("rejects continue on the first fence, after no-check, and across languages", async () => {
    const first = await snippets({ "docs/a.md": md(["```ts continue", "const a = 1;", "```"]) });
    expect(first.map((f) => [f.code, f.line])).toEqual([["FENCE_CONTINUE_INVALID", 1]]);
    expect(first[0]!.message).toContain("first checked fence");
    const afterNoCheck = await snippets({ "docs/a.md": md(["```ts no-check: placeholder", "x", "```", "", "```ts continue", "const a = 1;", "```"]) });
    expect(afterNoCheck.map((f) => [f.code, f.line])).toEqual([["FENCE_CONTINUE_INVALID", 5]]);
    const crossLang = await snippets({ "docs/a.md": md(["```ts", "const a = 1;", "```", "", "```tsx continue", "const b = a;", "```"]) });
    expect(crossLang.map((f) => [f.code, f.line])).toEqual([["FENCE_CONTINUE_INVALID", 5]]);
    expect(crossLang[0]!.message).toContain("`ts`, not `tsx`");
  });

  it("compiles a continue chain as one module and maps errors in later segments", async () => {
    const out = await snippets({
      "docs/a.md": md([
        "```ts", 'import { router } from "@pelen/kit/fake";', 'const prompt = "hi";', "```", "", "Then:", "",
        "```ts continue", "await router.complete({ prompt });", "const n: number = prompt;", "```",
      ]),
    });
    expect(out.map(pick)).toEqual([{ gate: "snippets", severity: "error", code: "TS2322", file: "docs/a.md", line: 10, column: 7 }]);
  });

  it("isolates fences so two fences may declare the same name", async () => {
    expect(
      await snippets({
        "docs/a.md": md([
          "```ts", 'import { router } from "@pelen/kit/fake";', 'await router.complete({ prompt: "a" });', "```", "",
          "```ts", "const router = 1;", "export const two = router + 1;", "```",
        ]),
      }),
    ).toEqual([]);
  });

  it("checks each components.json usage as its own tsx module, reported at the usage line", async () => {
    const json = JSON.stringify(
      [
        { slug: "good", name: "Good", export: "Good", category: "primitives", description: "d", usage: 'import { route } from "@pelen/kit/fake";\nroute("openai", "m");', propsInterface: "GoodProps" },
        { slug: "bad", name: "Bad", export: "Bad", category: "primitives", description: "d", usage: 'import { route } from "@pelen/kit/fake";\n\nroute("nope", "m");', propsInterface: "BadProps" },
      ],
      null,
      2,
    );
    const out = await snippets({ "docs/components.json": json });
    expect(out.map(pick)).toEqual([{ gate: "snippets", severity: "error", code: "TS2345", file: "docs/components.json", line: 17, column: undefined }]);
    expect(out[0]!.message).toMatch(/\(usage of "bad", snippet line 3\)$/);
  });

  it("type-checks js fences with checkJs", async () => {
    const out = await snippets({ "docs/a.md": md(["```js", "/** @type {number} */", 'const n = "x";', "```"]) });
    expect(out.map(pick)).toEqual([{ gate: "snippets", severity: "error", code: "TS2322", file: "docs/a.md", line: 3, column: 7 }]);
  });

  it("finds fences inside list items and maps the indented column", async () => {
    const out = await snippets({ "docs/a.md": md(["# Steps", "", "1. First:", "", "   ```ts", '   const n: number = "x";', "   ```"]) });
    expect(out.map(pick)).toEqual([{ gate: "snippets", severity: "error", code: "TS2322", file: "docs/a.md", line: 6, column: 10 }]);
  });

  it("flags TypeScript suppression comments in checked fences unless the fence is no-check", async () => {
    const nocheck = await snippets({ "docs/a.md": md(["```ts", "// @ts-nocheck", 'const n: number = "x";', "```"]) });
    expect(nocheck.map((f) => [f.severity, f.code, f.file])).toEqual([["error", "SNIPPET_SUPPRESSED", "docs/a.md"]]);
    const ignore = await snippets({ "docs/a.md": md(["```ts", "// @ts-ignore", 'const n: number = "x";', "```"]) });
    expect(ignore.map((f) => [f.severity, f.code, f.file])).toEqual([["error", "SNIPPET_SUPPRESSED", "docs/a.md"]]);
    expect(
      await snippets({ "docs/a.md": md(["```ts no-check: intentionally partial", "// @ts-nocheck", "export const partial: unknown = {};", "```"]) }),
    ).toEqual([]);
  });

  it.each([
    ["// @ts-expect-error"],
    ["/** @ts-ignore */"],
    ["/* @ts-nocheck */"],
    ["/* @ts-expect-error */"],
    ["/**\n * @ts-ignore */"],
    ["/*\n * @ts-expect-error\n */"],
  ])("flags the suppression comment form %j in a checked fence", async (comment) => {
    const out = await snippets({ "docs/a.md": md(["```ts", ...comment.split("\n"), 'const n: number = "x";', "```"]) });
    expect(out.map((f) => f.code)).toContain("SNIPPET_SUPPRESSED");
  });

  it.each([
    ["/*\n@ts-ignore */", 3],
    ["/*\n@ts-expect-error */", 3],
    ["/*\n  @ts-nocheck\n*/", 3],
    ["const a = 1; /* @ts-ignore */", 2],
  ])("flags a suppression on a bare block-comment line %j", async (comment, line) => {
    const out = await snippets({ "docs/a.md": md(["```ts", ...comment.split("\n"), 'const n: number = "x";', "```"]) });
    expect(out.filter((f) => f.code === "SNIPPET_SUPPRESSED").map((f) => f.line)).toEqual([line]);
  });

  it("does not flag suppression text in strings or mid-sentence comments", async () => {
    const out = await snippets({
      "docs/a.md": md(["```ts", 'export const tip = "// @ts-ignore hides errors";', "export const t = `/* @ts-nocheck */`;", "// never write @ts-ignore here", "```"]),
    });
    expect(out).toEqual([]);
  });

  it("does not flag suppression comment forms inside a reasoned no-check fence", async () => {
    expect(
      await snippets({
        "docs/a.md": md(["```ts no-check: intentionally partial", "// @ts-expect-error", "/** @ts-ignore */", " * @ts-ignore */", "export {};", "```"]),
      }),
    ).toEqual([]);
  });

  it("tells components.json usages to remove the directive, not to add a fence directive", async () => {
    const json = JSON.stringify(
      [{ slug: "sup", name: "Sup", export: "Sup", category: "primitives", description: "d", usage: '// @ts-ignore\nimport { route } from "@pelen/kit/fake";\nroute("openai", "m");', propsInterface: "SupProps" }],
      null,
      2,
    );
    const out = (await snippets({ "docs/components.json": json })).filter((f) => f.code === "SNIPPET_SUPPRESSED");
    expect(out).toHaveLength(1);
    expect(out[0]!.fix).toMatch(/remove/i);
    expect(out[0]!.fix).not.toMatch(/no-check|fence/i);
  });

  it("ignores other languages and resolves CSS side-effect imports", async () => {
    expect(
      await snippets({
        "docs/a.md": md(["```bash", "this is not ts (", "```", "", "```ts", 'import "@pelen/kit/themes/themes.css";', "export {};", "```"]),
      }),
    ).toEqual([]);
  });
});

describe("parseFenceInfo / buildSnippetChains", () => {
  it.each([
    ["ts", { lang: "ts", checked: true, continue: false, problems: [] }],
    ["ts continue", { continue: true, problems: [] }],
    ["tsx no-check: host placeholder", { noCheck: "host placeholder", problems: [] }],
    ["ts no-check:reason", { noCheck: "reason", problems: [] }],
    ["ts no-check", { problems: [{ code: "FENCE_NO_CHECK_REASON" }] }],
    ["ts nocheck", { problems: [{ code: "FENCE_UNKNOWN_ATTR" }] }],
    ["bash -x", { lang: "bash", checked: false, problems: [] }],
  ] as const)("parses %j", (info, expected) => {
    expect(parseFenceInfo(info)).toMatchObject(expected);
  });

  it("reports checked-language lookalikes instead of silently skipping them", () => {
    for (const info of ["TS", "typescript", "tsx,ignore", "ts,ignore", "tsss"]) {
      expect(
        parseFenceInfo(info).problems.map((p) => p.code),
        `expected parseFenceInfo(${JSON.stringify(info)}) to report a problem`,
      ).toContain("FENCE_UNKNOWN_ATTR");
    }
    for (const info of ["ts", "tsx", "js", "jsx", "bash", "python", "sh"]) {
      expect(parseFenceInfo(info).problems, `expected parseFenceInfo(${JSON.stringify(info)}) to stay clean`).toEqual([]);
    }
  });

  it("reports case variants, brace/comma suffixes and repeated-letter typos as lookalikes", () => {
    for (const info of ["Tsx", "JSX", "Js", "JavaScript", "TYPESCRIPT", "tsx{1,3}", "ts{2}", "js,ignore", "tsxx", "jss", "jsxx"]) {
      expect(
        parseFenceInfo(info).problems.map((p) => p.code),
        `expected parseFenceInfo(${JSON.stringify(info)}) to report a problem`,
      ).toContain("FENCE_UNKNOWN_ATTR");
    }
  });

  it("reports React language ids, colon suffixes and hyphenated ts-/js- info strings as lookalikes", () => {
    for (const info of [
      "typescriptreact",
      "javascriptreact",
      "TypeScriptReact",
      "ts:app.ts",
      "tsx:title=x",
      "js:index.js",
      "ts-nocheck",
      "ts-ignore",
      "tsx-ignore",
      "js-nocheck",
    ]) {
      expect(
        parseFenceInfo(info).problems.map((p) => p.code),
        `expected parseFenceInfo(${JSON.stringify(info)}) to report a problem`,
      ).toEqual(["FENCE_UNKNOWN_ATTR"]);
    }
  });

  it("keeps real languages that merely start with ts/js clean", () => {
    for (const info of ["tsv", "tsql", "jsp", "jsdoc", "jsh", "tsconfig", "jsonnet", "TSV"]) {
      expect(parseFenceInfo(info).problems, `expected parseFenceInfo(${JSON.stringify(info)}) to stay clean`).toEqual([]);
    }
  });

  it("keeps JSON fences clean and reports a lookalike fence from buildSnippetChains (C3)", async () => {
    for (const info of ["json", "jsonc", "json5", "jsonl", "JSON"]) {
      expect(parseFenceInfo(info).problems, `expected parseFenceInfo(${JSON.stringify(info)}) to stay clean`).toEqual([]);
    }
    const ctx = ctxFor({ "docs/a.md": md(["```typescript", 'const n: number = "x";', "```", "```json", "{}", "```"]) });
    const { chains, findings } = buildSnippetChains(await ctx.corpus());
    expect(chains).toEqual([]);
    expect(findings.map((f) => [f.code, f.file, f.line])).toEqual([["FENCE_UNKNOWN_ATTR", "docs/a.md", 1]]);
  });

  it("builds chains with virtual file names and segment tables", async () => {
    const ctx = ctxFor({ "docs/a.md": md(["```ts", "const a = 1;", "```", "```ts continue", "const b = a;", "const c = b;", "```"]) });
    const { chains, findings } = buildSnippetChains(await ctx.corpus());
    expect(findings).toEqual([]);
    expect(chains).toHaveLength(1);
    expect(chains[0]).toMatchObject({ docPath: "docs/a.md", lang: "ts", fileName: ".docs-check/docs/a.md/1.ts", source: "const a = 1;\nconst b = a;\nconst c = b;\n" });
    expect(chains[0]!.segments.map((s) => [s.startLine, s.lineCount, s.snippet.line])).toEqual([[0, 1, 2], [1, 2, 5]]);
  });
});

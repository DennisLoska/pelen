import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { loadApiModel, typesEntries } from "../../scripts/lib/api-model.mjs";
import { renderApiReferenceMarkdown } from "../../scripts/lib/api-reference.mjs";
import {
  DOCS_SYNC_CONFIG,
  DocsConfigError,
  createApiModel,
  createMemoryContext,
  createRepoContext,
  entryPointsFromExports,
  generatedApiReference,
  markdown,
  type ApiModel,
  type CorpusProvider,
  type PublicExport,
} from "../../scripts/lib/docs-sync/index.mjs";
import { FIXTURE_CORPUS, findingsOf, fixtureContext, md, pick } from "./helpers.js";

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../..");

const api = (exports: PublicExport[]): ApiModel => ({
  exports: async () => exports,
  exportsOf: async (specifier) => exports.filter((e) => e.specifier === specifier),
  unionLiterals: async () => [],
});
const E = (name: string, kind: "value" | "type" = "value"): PublicExport => ({ specifier: "@pelen/kit/fake", name, kind, file: "src/fake/index.ts", line: 1 });
const BASELINE_PATH = DOCS_SYNC_CONFIG.baselinePath;
const BASELINE = `${JSON.stringify({ version: 1, "exports-documented": { "@pelen/kit/fake": ["baselinedFn", "goneFn"] }, "ui-components": [] }, null, 2)}\n`;
const DOC = md(["# Fake", "", "Call `documentedFn()` first.", "", "```ts", 'import { fencedFn } from "@pelen/kit/fake";', "```"]);
const run = (exports: PublicExport[], files: Record<string, string> = {}, config: Record<string, unknown> = {}) =>
  findingsOf("exports-documented", fixtureContext({ "docs/fake.md": DOC, [BASELINE_PATH]: BASELINE, ...files }, { api: api(exports), config }));

describe("exports-documented gate", () => {
  it("passes documented, fenced and baselined values", async () => {
    expect(await run([E("documentedFn"), E("fencedFn"), E("baselinedFn"), E("goneFn")])).toEqual([]);
  });

  it("errors on a new undocumented value export", async () => {
    const out = await run([E("goneFn"), E("baselinedFn"), E("newFn")]);
    expect(out.map(pick)).toEqual([{ gate: "exports-documented", severity: "error", code: "EXPORT_UNDOCUMENTED", file: "src/fake/index.ts", line: 1, column: undefined }]);
    expect(out[0]!.subject).toBe("exports-documented:@pelen/kit/fake:newFn");
    expect(out[0]!.fix).toContain(BASELINE_PATH);
  });

  it("emits a notice for type-only exports unless enforceTypes is on", async () => {
    const base = [E("goneFn"), E("baselinedFn"), E("NewType", "type")];
    expect((await run(base, {}, { exports: { enforceTypes: false } })).map((f) => [f.severity, f.code, f.subject])).toEqual([["notice", "EXPORT_TYPE_UNDOCUMENTED", "@pelen/kit/fake"]]);
    expect((await run(base)).map((f) => [f.severity, f.code])).toEqual([["error", "EXPORT_UNDOCUMENTED"]]);
  });

  it("reports stale baseline entries (no longer exported, or now documented)", async () => {
    const gone = await run([E("baselinedFn")]);
    expect(gone.map(pick)).toEqual([{ gate: "exports-documented", severity: "error", code: "BASELINE_STALE", file: BASELINE_PATH, line: 6, column: undefined }]);
    expect(gone[0]!.message).toBe("Baselined `goneFn` is no longer exported from @pelen/kit/fake.");
    expect(gone[0]!.fix).toBe("run `npm run docs:check -- --prune-baseline` to shrink the baseline.");
    const documented = await run([E("baselinedFn"), E("goneFn")], { "docs/more.md": md(["Use `baselinedFn`."]) });
    expect(documented.map((f) => [f.code, f.subject])).toEqual([["BASELINE_STALE", "exports-documented:@pelen/kit/fake:baselinedFn"]]);
  });

  it("accepts documentedSymbols from a generated provider and ignores documents:false docs", async () => {
    const reference: CorpusProvider = {
      id: "reference",
      load: async () => [{ path: "site/generated/reference/fake.md", providerId: "reference", kind: "generated", text: "", flags: { snippets: false, documents: true, published: "site" }, snippets: () => [], documentedSymbols: new Set(["newFn"]) }],
    };
    expect(await run([E("goneFn"), E("baselinedFn"), E("newFn")], {}, { corpus: [...FIXTURE_CORPUS, reference] })).toEqual([]);
    const agents = markdown({ id: "agents", globs: ["AGENTS.md"], snippets: false, documents: false });
    const out = await run([E("goneFn"), E("baselinedFn"), E("newFn")], { "AGENTS.md": "Use `newFn`.\n" }, { corpus: [...FIXTURE_CORPUS, agents] });
    expect(out.map((f) => f.code)).toEqual(["EXPORT_UNDOCUMENTED"]);
  });

  it.each([
    ["inline fence markers", "See `undocumentedFn` and ```ts\nundocumentedFenceFn()\n```\n"],
    ["a fenced code block", "See `undocumentedFn` and:\n\n```ts\nundocumentedFenceFn()\n```\n"],
  ])("uses only documentedSymbols for a generated document containing %s", async (_label, text) => {
    const reference: CorpusProvider = {
      id: "reference",
      load: async () => [{
        path: "site/generated/reference/fake.md",
        providerId: "reference",
        kind: "generated",
        text,
        flags: { snippets: false, documents: true, published: "site" },
        snippets: () => [],
        documentedSymbols: new Set(["documentedFn"]),
      }],
    };
    const ctx = fixtureContext({}, {
      api: api([E("documentedFn"), E("undocumentedFn"), E("undocumentedFenceFn")]),
      config: { corpus: [reference] },
    });
    const out = await findingsOf("exports-documented", ctx);
    expect(out.map(({ code, subject }) => [code, subject]).sort()).toEqual([
      ["EXPORT_UNDOCUMENTED", "exports-documented:@pelen/kit/fake:undocumentedFenceFn"],
      ["EXPORT_UNDOCUMENTED", "exports-documented:@pelen/kit/fake:undocumentedFn"],
    ]);
  });
});

describe("api model", { timeout: 30_000 }, () => {
  const files = {
    "__fixtures__/dist/index.d.ts": 'export * from "./ai/index.js";\n',
    "__fixtures__/dist/ai/index.d.ts": [
      "export declare function createThing(): void;",
      "export declare const VALUE: 1;",
      "export interface ThingOptions { a: string }",
      'export type ChatEvent = { type: "session" } | { type: "delta"; text: string } | { type: "done" };',
      "export declare class Widget {}",
      "",
    ].join("\n"),
  };
  const packageJson = { exports: { ".": { types: "./__fixtures__/dist/index.d.ts" }, "./ai": { types: "./__fixtures__/dist/ai/index.d.ts" } } };

  it("lists exports once (root re-exports are attributed to the specific Entry Point)", async () => {
    const model = createApiModel(fixtureContext(files, { packageJson }));
    const list = [...(await model.exports())].sort((a, b) => (a.name < b.name ? -1 : 1));
    expect(list.map((e) => [e.specifier, e.name, e.kind, e.file])).toEqual([
      ["@pelen/kit/ai", "ChatEvent", "type", "__fixtures__/dist/ai/index.d.ts"],
      ["@pelen/kit/ai", "ThingOptions", "type", "__fixtures__/dist/ai/index.d.ts"],
      ["@pelen/kit/ai", "VALUE", "value", "__fixtures__/dist/ai/index.d.ts"],
      ["@pelen/kit/ai", "Widget", "value", "__fixtures__/dist/ai/index.d.ts"],
      ["@pelen/kit/ai", "createThing", "value", "__fixtures__/dist/ai/index.d.ts"],
    ]);
  });

  it("reads union discriminants", async () => {
    const model = createApiModel(fixtureContext(files, { packageJson }));
    expect(await model.unionLiterals("@pelen/kit/ai", "ChatEvent", "type")).toEqual(["session", "delta", "done"]);
  });

  it("expands literal-union discriminants and rejects members without one (H7)", async () => {
    const unionFiles = {
      "__fixtures__/dist/index.d.ts": 'export * from "./ai/index.js";\n',
      "__fixtures__/dist/ai/index.d.ts": [
        'export type Signal = { type: "ping" | "pong" } | { type: "close"; code: number };',
        'export type Broken = { type: "ok" } | { kind: "nope" };',
        "",
      ].join("\n"),
    };
    const model = createApiModel(fixtureContext(unionFiles, { packageJson }));
    expect(await model.unionLiterals("@pelen/kit/ai", "Signal", "type")).toEqual(["ping", "pong", "close"]);
    await expect(model.unionLiterals("@pelen/kit/ai", "Broken", "type")).rejects.toThrow(DocsConfigError);
  });
});

describe("generated API reference corpus provider", { timeout: 60_000 }, () => {
  // tests/fixtures/api-model/review has two real Entry Points and both documented
  // (`punctuationSummary`, `HandlerOptions`) and summary-less (`renamedFn`, `renamedValue`) exports.
  const ctx = createRepoContext(resolve(repoRoot, "tests/fixtures/api-model/review"), { now: new Date("2026-12-10T00:00:00Z") });
  const load = () => generatedApiReference({ id: "api-reference" }).load(ctx);

  it("returns one generated document per Entry Point", async () => {
    const docs = await load();
    const entryPoints = entryPointsFromExports(ctx.packageJson.exports, ctx.packageJson.name).ts;
    expect(entryPoints).toHaveLength(2);
    expect(docs).toHaveLength(entryPoints.length);
    expect(new Set(docs.map((doc) => doc.path)).size).toBe(docs.length);
    for (const doc of docs) {
      expect(doc.kind).toBe("generated");
      expect(doc.providerId).toBe("api-reference");
      expect(doc.flags).toEqual({ snippets: false, documents: true, published: "site" });
      expect(doc.snippets()).toEqual([]);
      expect(doc.text.length).toBeGreaterThan(0);
    }
  });

  it("documents only the exports whose TSDoc summary is non-empty", async () => {
    const names = new Set((await load()).flatMap((doc) => [...(doc.documentedSymbols ?? [])]));
    expect(names.has("punctuationSummary")).toBe(true);
    expect(names.has("HandlerOptions")).toBe(true);
    expect(names.has("renamedFn")).toBe(false);
    expect(names.has("renamedValue")).toBe(false);
  });

  it("wraps missing built declarations in DocsConfigError", async () => {
    const missingCtx = createMemoryContext({
      files: {},
      repoRoot: resolve(repoRoot, "tests/fixtures/api-model/review"),
      packageJson: { name: "@fixture/missing", exports: { ".": { types: "./does-not-exist.d.ts" } } },
    });
    await expect(generatedApiReference().load(missingCtx)).rejects.toThrow(DocsConfigError);
  });

  it("skips alias Entry Points and emits TSDoc prose and examples for non-alias entries", async () => {
    // tests/fixtures/api-model has `.` as an alias of `./core`, plus `./core`, `./extra`, `./ui`.
    const aliasCtx = createRepoContext(resolve(repoRoot, "tests/fixtures/api-model"), { now: new Date("2026-12-10T00:00:00Z") });
    const docs = await generatedApiReference({ id: "api-reference" }).load(aliasCtx);
    expect(docs.map((doc) => doc.path)).toEqual([
      "site/generated/docs/api/core.md",
      "site/generated/docs/api/extra.md",
      "site/generated/docs/api/ui.md",
    ]);
    const core = docs.find((doc) => doc.path === "site/generated/docs/api/core.md")!;
    expect(core.text).toContain("Creates a widget.");
    expect(core.text).toContain('createWidget({ name: "a" })');
    const fixtureRoot = resolve(repoRoot, "tests/fixtures/api-model");
    const entries = typesEntries(
      { name: aliasCtx.packageJson.name ?? "@pelen/kit", exports: aliasCtx.packageJson.exports },
      fixtureRoot,
    );
    const model = loadApiModel({ packageRoot: fixtureRoot, entries });
    expect(core.text).toBe(renderApiReferenceMarkdown(model, "core"));
  });
});

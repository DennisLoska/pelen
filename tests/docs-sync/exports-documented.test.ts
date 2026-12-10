import { describe, expect, it } from "vitest";
import {
  DOCS_SYNC_CONFIG,
  DocsConfigError,
  createApiModel,
  markdown,
  type ApiModel,
  type CorpusProvider,
  type PublicExport,
} from "../../scripts/lib/docs-sync/index.mjs";
import { FIXTURE_CORPUS, findingsOf, fixtureContext, md, pick } from "./helpers.js";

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
    expect((await run(base)).map((f) => [f.severity, f.code, f.subject])).toEqual([["notice", "EXPORT_TYPE_UNDOCUMENTED", "@pelen/kit/fake"]]);
    expect((await run(base, {}, { exports: { enforceTypes: true } })).map((f) => [f.severity, f.code])).toEqual([["error", "EXPORT_UNDOCUMENTED"]]);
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

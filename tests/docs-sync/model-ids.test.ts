import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { KNOWN_MODEL_PATTERNS, findKnownModels, listKnownModels } from "../../src/ai/models.js";
import { createMemoryContext } from "../../scripts/lib/docs-sync/index.mjs";
import { findingsOf, fixtureContext, md, pick } from "./helpers.js";

const registry = { patterns: Object.values(KNOWN_MODEL_PATTERNS).flat(), find: findKnownModels, list: () => listKnownModels() };
const modelIds = { exclude: ["src/ai/models.ts", "docs/adr/**", "tests/**"], tablePath: "src/ai/models.ts", registry: async () => registry };
const scan = (files: Record<string, string>, now = new Date("2026-12-10T00:00:00Z")) =>
  findingsOf("model-ids", fixtureContext(files, { now, config: { modelIds } }));

describe("model-ids gate", () => {
  it("flags a deprecated ID in prose with its replacement", async () => {
    const out = await scan({ "docs/a.md": md(["# AI", "", "Use gpt-4o-mini for cheap calls."]) });
    expect(out.map(pick)).toEqual([{ gate: "model-ids", severity: "error", code: "MODEL_DEPRECATED", file: "docs/a.md", line: 3, column: 5 }]);
    expect(out[0]!.message).toBe("`gpt-4o-mini` is a deprecated openai model in KNOWN_MODELS.");
    expect(out[0]!.fix).toBe("replace with `gpt-6-luna` (src/ai/models.ts lists current IDs).");
  });

  it("flags a retired ID inside a JSON string", async () => {
    const json = JSON.stringify([{ slug: "x", usage: 'route({ model: "claude-3-5-sonnet-latest" })' }], null, 2);
    const out = await scan({ "docs/components.json": json });
    expect(out.map((f) => [f.code, f.file, f.line])).toEqual([["MODEL_RETIRED", "docs/components.json", 4]]);
    expect(out[0]!.fix).toContain("`claude-sonnet-5-5`");
  });

  it("reports unknown model-shaped IDs with a family suggestion", async () => {
    const out = await scan({ "docs/a.md": md(["Try gpt-9-x today."]) });
    expect(out.map((f) => [f.code, f.line, f.column])).toEqual([["MODEL_UNKNOWN", 1, 5]]);
    expect(out[0]!.fix).toBe("add it to KNOWN_MODELS in src/ai/models.ts (with its lifecycle) or use `gpt-6.2-sol`.");
    expect((await scan({ "docs/a.md": md(["claude-3-7-sonnet-20250219"]) }))[0]!.fix).toContain("`claude-sonnet-5-5`");
  });

  it("accepts current, proxied, prefixed and custom IDs", async () => {
    expect(
      await scan({
        "docs/a.md": md([
          "Serve qwen via vLLM, or opencode-go/glm-5.4, or gpt-6-luna.",
          "opencodeGo can route claude-sonnet-5-5 too; local-model and claude-code are not model IDs.",
        ]),
      }),
    ).toEqual([]);
  });

  it("honours reasoned ignore markers and rejects reasonless ones", async () => {
    expect(await scan({ "docs/a.md": md(["<!-- docs-check-ignore model-ids: migration guide names the old ID gpt-4o -->", "Replace gpt-4o-mini with gpt-6-luna."]) })).toEqual([]);
    const out = await scan({ "docs/a.md": md(["<!-- docs-check-ignore model-ids -->", "Replace gpt-4o-mini."]) });
    expect(out.map((f) => [f.code, f.line])).toEqual([["IGNORE_WITHOUT_REASON", 1], ["MODEL_DEPRECATED", 2]]);
  });

  it("scans source strings, honours code ignore markers, and skips excluded files", async () => {
    const hint = `const hint = 'e.g. {"model":"gpt-4o-mini"}';`;
    expect((await scan({ "src/ui/x.tsx": `${hint}\n` })).map((f) => [f.code, f.file, f.line])).toEqual([["MODEL_DEPRECATED", "src/ui/x.tsx", 1]]);
    expect(await scan({ "src/ui/x.tsx": `// docs-check-ignore model-ids: fixture\n${hint}\n` })).toEqual([]);
    expect(await scan({ "src/ai/models.ts": '"gpt-4o": {}\n' })).toEqual([]);
  });

  it("scans the docs site's own TypeScript sources for deprecated IDs (C4)", async () => {
    const out = await findingsOf(
      "model-ids",
      createMemoryContext({
        files: { "site/src/registry/demo.ts": 'export const demo = { model: "glm-5" };\n' },
        now: new Date("2026-12-10T00:00:00Z"),
        config: { modelIds },
      }),
    );
    expect(out.map((f) => [f.code, f.file, f.line])).toEqual([["MODEL_DEPRECATED", "site/src/registry/demo.ts", 1]]);
    expect(out[0]!.fix).toContain("`glm-5.4`");
  });

  it("reports every ID on a line with its own column", async () => {
    const out = await scan({ "docs/a.md": md(["gpt-4o and o3-mini"]) });
    expect(out.map((f) => [f.code, f.column])).toEqual([["MODEL_DEPRECATED", 1], ["MODEL_DEPRECATED", 12]]);
  });

  it("flags deprecated entries whose retiresOn has passed (KNOWN_MODELS_STALE)", async () => {
    const table = readFileSync("src/ai/models.ts", "utf8");
    const expectedLine = table.split("\n").findIndex((l) => /^\s*"claude-opus-4-5"\s*:\s*\{/.test(l)) + 1;
    const out = await scan({ "src/ai/models.ts": table }, new Date("2027-01-22T00:00:00Z"));
    expect(out.map(pick)).toEqual([{ gate: "model-ids", severity: "error", code: "KNOWN_MODELS_STALE", file: "src/ai/models.ts", line: expectedLine, column: undefined }]);
    expect(out[0]!.subject).toBe("anthropic/claude-opus-4-5");
    expect(out[0]!.fix).toContain('lifecycle: "retired"');
    expect(await scan({ "src/ai/models.ts": table }, new Date("2027-01-21T00:00:00Z"))).toEqual([]);
  });

  it("locates a stale entry in its own provider block and names that provider in the fix (H1)", async () => {
    const table = [
      "export const KNOWN_MODELS = {",
      "  openai: {",
      '    "gpt-6-luna": { lifecycle: "current", label: "GPT-6 Luna" },',
      "  },",
      '  "opencode-go": {',
      '    "gpt-6-luna": { lifecycle: "deprecated", label: "GPT-6 Luna (via OpenCode Go)", retiresOn: "2026-01-01" },',
      "  },",
      "};",
      "",
    ].join("\n");
    const stale = { provider: "opencode-go", id: "gpt-6-luna", lifecycle: "deprecated" as const, replacement: "glm-5.4", retiresOn: "2026-01-01" };
    const out = await findingsOf(
      "model-ids",
      fixtureContext(
        { "src/ai/models.ts": table },
        {
          now: new Date("2027-02-01T00:00:00Z"),
          config: {
            modelIds: {
              exclude: ["src/ai/models.ts", "tests/**"],
              tablePath: "src/ai/models.ts",
              registry: async () => ({ patterns: [], find: () => [], list: () => [stale] }),
            },
          },
        },
      ),
    );
    expect(out.map((f) => [f.code, f.line])).toEqual([["KNOWN_MODELS_STALE", 6]]);
    expect(out[0]!.fix).toContain("opencode-go");
  });

  it("locates a duplicate ID in its own const provider block, and omits the line when no block matches (A5)", async () => {
    const table = [
      "const OPENAI: OpenAIKnownModels = {",
      '  "gpt-6-luna": { lifecycle: "current", label: "GPT-6 Luna" },',
      "};",
      "",
      "const OPENCODE_GO: OpenCodeGoKnownModels = {",
      '  "gpt-6-luna": { lifecycle: "deprecated", label: "GPT-6 Luna (via OpenCode Go)", retiresOn: "2026-01-01" },',
      "};",
      "",
    ].join("\n");
    const stale = (provider: string) => ({ provider, id: "gpt-6-luna", lifecycle: "deprecated" as const, replacement: "glm-5.4", retiresOn: "2026-01-01" });
    const run = (provider: string) =>
      findingsOf(
        "model-ids",
        fixtureContext(
          { "src/ai/models.ts": table },
          {
            now: new Date("2027-02-01T00:00:00Z"),
            config: {
              modelIds: {
                exclude: ["src/ai/models.ts"],
                tablePath: "src/ai/models.ts",
                registry: async () => ({ patterns: [], find: () => [], list: () => [stale(provider)] }),
              },
            },
          },
        ),
      );
    expect((await run("opencode-go")).map((f) => [f.code, f.line])).toEqual([["KNOWN_MODELS_STALE", 6]]);
    const orphan = await run("anthropic");
    expect(orphan.map((f) => f.code)).toEqual(["KNOWN_MODELS_STALE"]);
    expect(orphan[0]!.line).toBeUndefined();
  });

  it("keeps the KNOWN_MODELS_STALE message date-free so fingerprints are stable (H2)", async () => {
    const table = readFileSync("src/ai/models.ts", "utf8");
    const feb1 = await scan({ "src/ai/models.ts": table }, new Date("2027-02-01T00:00:00Z"));
    const feb8 = await scan({ "src/ai/models.ts": table }, new Date("2027-02-08T00:00:00Z"));
    expect(feb1.map((f) => f.message)).toEqual(feb8.map((f) => f.message));
    expect(feb1[0]!.message).not.toContain("today is");
  });
});

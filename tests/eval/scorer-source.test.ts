import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

import { createEvalClient, scorerSourceKey, type EvalScorerSource, type EvalScorerSpec } from "../../src/eval/index.js";
import {
  createDefaultScorerRegistry,
  createEvalEngine,
  createEvalHandler,
  createPassthroughTarget,
  DETERMINISTIC_SCORERS,
  MEDIA_TECHNICAL_SCORERS,
  memoryEvalStore,
  type EvalScorerFn,
  type EvalScorerRegistry,
} from "../../src/eval/server/index.js";

const pass: EvalScorerFn = ({ spec }) => ({
  scorerId: spec.id, scorerName: spec.name, kind: spec.kind, score: 1, passed: true, hardFail: false, reason: "ok", latencyMs: 0,
});
const sourceOf = (key: string, code = `// ${key}\n`): EvalScorerSource => ({
  key, filename: `${key}.ts`, language: "ts", code, sha256: createHash("sha256").update(code).digest("hex"), origin: "app",
});
const spec = (id: string, patch: Partial<EvalScorerSpec> = {}): EvalScorerSpec => ({
  id, name: id, kind: "custom", weight: 1, threshold: 0.5, hardFail: false, enabled: true, config: {}, ...patch,
});
const engineWith = (scorerRegistry: EvalScorerRegistry, store = memoryEvalStore()) =>
  createEvalEngine({ store, scorerRegistry, targets: [createPassthroughTarget({ id: "pass", name: "Pass" })] });
type Engine = ReturnType<typeof engineWith>;
async function runOnce(engine: Engine, datasetId: string, scorerIds?: string[]) {
  const run = await engine.startRun({ datasetId, targetId: "pass", ...(scorerIds ? { scorerIds } : {}) });
  await new Promise<void>((resolve) => engine.subscribeRun(run.id, (event) => event.type === "run_done" && resolve()));
  return run;
}

describe("built-in scorer sources", () => {
  it("shows the real code of all 15 kinds", async () => {
    const registry = createDefaultScorerRegistry();
    const kinds = registry.listKinds();
    expect(kinds).toHaveLength(15);
    for (const kind of kinds) {
      const source = (await registry.getSource!(kind))!;
      expect(source, kind).toMatchObject({ key: kind, origin: "builtin", language: "ts" });
      expect(source.sha256).toBe(createHash("sha256").update(source.code).digest("hex"));
      const file = readFileSync(new URL(`../../src/eval/server/scorers/${source.filename}`, import.meta.url), "utf8");
      for (const part of source.code.trimEnd().split(/\n\n(?=(?:export |async )*(?:function|const) )/)) {
        expect(file.includes(part), `${kind}: ${part.slice(0, 60)}`).toBe(true);
      }
    }
    const latency = (await registry.getSource!("latency_budget"))!;
    expect(latency.code).toMatch(/^export const scoreLatencyBudget/);
    expect(Object.keys({ ...DETERMINISTIC_SCORERS, ...MEDIA_TECHNICAL_SCORERS })).toHaveLength(13);
  });

  it("includes the helpers a scorer uses from its file, and only those", async () => {
    const { code } = (await createDefaultScorerRegistry().getSource!("json_field_match"))!;
    expect(code).toContain("function getByDotPath(");
    expect(code).not.toContain("detectRefusalFromText");
  });
});

describe("registry sources", () => {
  it("lists metadata without code and never falls back to replaced built-in code", async () => {
    const registry = createDefaultScorerRegistry({
      customScorers: { mine: pass, plain: pass, contains: pass },
      sources: [sourceOf("mine"), sourceOf("unregistered")],
    });
    const [mine, plain] = registry.listCustom!();
    expect(mine?.source).toEqual({ key: "mine", filename: "mine.ts", language: "ts", sha256: sourceOf("mine").sha256, origin: "app" });
    expect(plain).not.toHaveProperty("source");
    expect(await registry.getSource!("contains")).toBeUndefined();
    expect(await registry.getSource!("unregistered")).toBeUndefined();
    for (const key of ["constructor", "__proto__", "toString", "", "custom"]) expect(await registry.getSource!(key)).toBeUndefined();
  });

  it("drops the source when another function is registered under the key", async () => {
    const registry = createDefaultScorerRegistry({ customScorers: { mine: pass }, sources: [sourceOf("mine")] });
    registry.register("mine", pass);
    expect(await registry.getSource!("mine")).toBeUndefined();
    expect(registry.listCustom!()[0]).not.toHaveProperty("source");
  });
});

describe("scorerSourceKey", () => {
  const descriptors = createDefaultScorerRegistry({
    customScorers: { mine: pass, plain: pass, regex: pass }, sources: [sourceOf("mine"), sourceOf("regex")],
  }).listCustom!();
  it.each([
    ["the registration key for a spec id", spec("mine"), "mine"],
    ["the customId", spec("s", { config: { customId: "mine" } }), "mine"],
    ["the override of a kind", spec("s", { kind: "regex" }), "regex"],
    ["the built-in kind", spec("s", { kind: "contains" }), "contains"],
    ["nothing for a scorer without source", spec("plain", { kind: "contains" }), undefined],
    ["nothing for an unregistered scorer", spec("s"), undefined],
  ])("returns %s", (_label, item, expected) => {
    expect(scorerSourceKey(item, descriptors)).toBe(expected);
  });

  it("returns nothing while the Custom Scorers are unknown", () => {
    expect(scorerSourceKey(spec("s", { kind: "contains" }), undefined)).toBeUndefined();
  });
});

describe("GET /scorer-sources/:key", () => {
  const code = "\uFEFFconst x = 1;\r\n\tconst y = '\u2713';\n";
  const engine = engineWith(createDefaultScorerRegistry({ customScorers: { mine: pass, plain: pass }, sources: [sourceOf("mine", code)] }));
  const handler = createEvalHandler({ engine, authorize: (req) => req.headers.get("x-deny") === null });
  const client = createEvalClient({ baseUrl: "http://local/api/eval", fetch: (input, init) => handler(new Request(input, init)) });
  const request = (path: string, init?: RequestInit) => handler(new Request(`http://local/api/eval/scorer-sources${path}`, init));

  it("returns custom code unchanged and built-in code by kind", async () => {
    expect(await client.getScorerSource("mine")).toEqual(sourceOf("mine", code));
    expect((await client.getScorerSource("llm_judge")).code).toContain("createLlmJudgeScorer");
  });

  it.each(["plain", "nope", "constructor", "mine.ts", "..%2Fmine", "..%2F..%2Fetc%2Fpasswd", "%2Fetc%2Fpasswd", "_shared%2Fx"])(
    "answers 404 for %s",
    async (key) => {
      const response = await request(`/${key}`);
      expect(response.status).toBe(404);
      expect(await response.json()).toMatchObject({ error: { code: "not_found" } });
    },
  );

  it("is read-only and sits behind authorize", async () => {
    for (const method of ["POST", "PUT", "PATCH", "DELETE"]) {
      const response = await request("/mine", { method });
      expect([response.status, response.headers.get("allow")]).toEqual([405, "GET"]);
    }
    expect((await request("")).status).toBe(404);
    expect([401, 403]).toContain((await request("/mine", { headers: { "x-deny": "1" } })).status);
  });
});

describe("run scorer versions", () => {
  const registry = (code: string) =>
    createDefaultScorerRegistry({ customScorers: { mine: pass, plain: pass }, sources: [sourceOf("mine", code)] });

  it("records hashes and reports scorers whose source changed later", async () => {
    const store = memoryEvalStore();
    const before = engineWith(registry("v1"), store);
    for (const item of [spec("mine"), spec("plain"), spec("fast", { kind: "latency_budget", config: { maxLatencyMs: 1 } })]) await before.saveScorer(item);
    const dataset = await before.createDataset({ name: "D" });
    const run = await runOnce(before, dataset.id);
    expect(run.scorerVersions).toEqual({
      mine: sourceOf("mine", "v1").sha256,
      fast: (await before.getScorerSource("latency_budget")).sha256,
    });
    expect(await before.getRun(run.id)).not.toHaveProperty("changedScorerIds");

    const after = engineWith(registry("v2"), store);
    expect((await after.getRun(run.id)).changedScorerIds).toEqual(["mine"]);
    await after.deleteScorer("mine");
    expect(await after.getRun(run.id)).not.toHaveProperty("changedScorerIds");
  });

  it("records nothing for a registry without sources", async () => {
    const bare = registry("v1");
    delete bare.getSource;
    const engine = engineWith(bare);
    await engine.saveScorer(spec("mine"));
    const dataset = await engine.createDataset({ name: "D" });
    expect(await runOnce(engine, dataset.id)).not.toHaveProperty("scorerVersions");
    await expect(engine.getScorerSource("mine")).rejects.toMatchObject({ code: "not_found" });
  });
});

describe("dataset scorers", () => {
  it("applies the request, then the dataset, then every enabled scorer", async () => {
    const engine = engineWith(createDefaultScorerRegistry({ customScorers: { a: pass, b: pass, off: pass } }));
    for (const item of [spec("a"), spec("b"), spec("off", { enabled: false })]) await engine.saveScorer(item);
    const { id } = await engine.createDataset({ name: "D", scorerIds: ["b", "off"] });
    const applied = async (ids?: string[]) => (await runOnce(engine, id, ids)).scorerIds;
    expect(await applied(["off", "a"])).toEqual(["off", "a"]);
    expect(await applied()).toEqual(["b"]);

    expect((await engine.updateDataset(id, { name: "E" })).scorerIds).toEqual(["b", "off"]);
    // A run that grades nothing passes every case, so a list without enabled scorers counts as no list.
    await engine.updateDataset(id, { scorerIds: ["off"] });
    expect(await applied()).toEqual(["a", "b"]);
    await engine.updateDataset(id, { scorerIds: ["gone"] });
    await expect(engine.startRun({ datasetId: id, targetId: "pass" })).rejects.toMatchObject({ code: "not_found", message: 'Scorer "gone" not found.' });
    expect(await engine.updateDataset(id, { scorerIds: [] })).not.toHaveProperty("scorerIds");
    expect(await applied()).toEqual(["a", "b"]);
    await expect(engine.updateDataset(id, { scorerIds: "a" as never })).rejects.toMatchObject({ code: "bad_request" });
  });
});

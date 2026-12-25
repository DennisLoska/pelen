import { describe, expect, expectTypeOf, it } from "vitest";
import type { EvalScorerSpec } from "../../src/eval/index.js";
import {
  createDefaultScorerRegistry,
  defineCustomScorer,
  type EvalScorerCheckOutcome,
  type EvalScorerContext,
  type EvalScorerFn,
  type InferScorerConfig,
} from "../../src/eval/server/index.js";

const at = "2026-12-25T00:00:00.000Z";
function ctx(spec: Partial<EvalScorerSpec> = {}): EvalScorerContext {
  return {
    evalCase: { id: "c", datasetId: "d", input: { prompt: "hi" }, createdAt: at, updatedAt: at },
    output: { text: "out", latencyMs: 1 },
    spec: {
      id: "s", name: "Spec name", kind: "custom", weight: 1, threshold: 0.7,
      hardFail: false, enabled: true, config: {}, ...spec,
    },
    signal: new AbortController().signal,
  };
}
const rules = {
  must: { label: "Must hold", required: true, weight: 2 },
  nice: { label: "Nice to have" },
} as const;
const grading = (must: EvalScorerCheckOutcome, nice: EvalScorerCheckOutcome) =>
  defineCustomScorer({ name: "G", rules, grade: () => ({ checks: { must, nice } }) });

describe("defineCustomScorer grading", () => {
  it("weights outcomes and reports checks", async () => {
    const result = await grading(true, { score: 0.25, reason: "Short." })(ctx({ hardFail: true }));
    expect(result).toMatchObject({
      scorerId: "s", scorerName: "Spec name", kind: "custom", hardFail: true, score: 0.75, passed: true,
      reason: "1 of 2 checks passed. Partial: Nice to have.",
    });
    expect(result.checks).toEqual([
      { rule: "must", label: "Must hold", weight: 2, required: true, status: "passed", score: 1 },
      { rule: "nice", label: "Nice to have", weight: 1, required: false, status: "partial", score: 0.25, reason: "Short." },
    ]);
  });

  it("forces score 0 when a required rule fails, even at threshold 0", async () => {
    expect(await grading(false, true)(ctx({ threshold: 0 }))).toMatchObject({
      score: 0, passed: false, reason: "1 of 2 checks passed. Failed: Must hold.",
    });
  });

  it("excludes skipped rules and passes when none applied", async () => {
    const one = await grading(null, 0.8)(ctx());
    expect(one.score).toBeCloseTo(0.8);
    expect(one.checks?.[0]).toEqual({ rule: "must", label: "Must hold", weight: 2, required: true, status: "skipped" });
    expect(await grading(null, null)(ctx({ threshold: 1 }))).toMatchObject({
      score: 1, passed: true, reason: "No rule applied to this case.",
    });
  });

  it("clamps finite numbers", async () => {
    expect((await grading(7, -3)(ctx())).checks?.map((check) => check.status)).toEqual(["passed", "failed"]);
  });

  it("rejects non-finite, missing and unknown outcomes", async () => {
    await expect(grading(Number.NaN, true)(ctx())).rejects.toThrow(/invalid score for rule "must"/);
    const broken = (checks: unknown) =>
      defineCustomScorer({ name: "B", rules, grade: () => ({ checks }) as never })(ctx());
    await expect(broken({ must: true })).rejects.toThrow(/no outcome for rule "nice"/);
    await expect(broken({ must: true, nice: true, extra: true })).rejects.toThrow(/unknown rule "extra"/);
    await expect(broken(undefined)).rejects.toThrow(/must return/);
  });

  it("resolves config, snapshots it in details and rejects invalid values", async () => {
    const scorer = defineCustomScorer({
      name: "P",
      parameters: {
        limit: { type: "number", label: "Limit", default: 3, min: 1 },
        mode: { type: "enum", label: "Mode", default: "a", options: [{ value: "a" }, { value: "b" }] },
      },
      rules: { ok: { label: "OK" } },
      grade: ({ config }) => {
        expectTypeOf(config.limit).toEqualTypeOf<number>();
        expectTypeOf(config.mode).toEqualTypeOf<"a" | "b">();
        return { checks: { ok: config.limit === 5 && config.mode === "a" }, details: { seen: 1, config: "x" }, reason: "Mine." };
      },
    });
    expectTypeOf<InferScorerConfig<typeof scorer>>().toEqualTypeOf<{ readonly limit: number; readonly mode: "a" | "b" }>();
    expect(await scorer(ctx({ config: { limit: 5, legacy: true } }))).toMatchObject({
      score: 1, reason: "Mine.", details: { seen: 1, config: { limit: 5, mode: "a" } },
    });
    await expect(scorer(ctx({ config: { limit: 0 } }))).rejects.toMatchObject({
      code: "bad_request", status: 400,
      message: 'Scorer "Spec name" (s) has invalid parameters. limit: Must be at least 1.',
    });
    expect(scorer.defaults).toEqual({ limit: 3, mode: "a" });
    expectTypeOf(scorer).toMatchTypeOf<EvalScorerFn>();
  });
});

describe("defineCustomScorer definition checks", () => {
  const base = { name: "N", rules: { ok: { label: "OK" } }, grade: () => ({ checks: { ok: true } }) };
  it.each<[string, Record<string, unknown>]>([
    ["empty name", { name: " " }],
    ["long name", { name: "n".repeat(201) }],
    ["no rules", { rules: {} }],
    ["zero weight", { rules: { ok: { label: "OK", weight: 0 } } }],
    ["bad rule key", { rules: { "1x": { label: "X" } } }],
    ["reserved parameter key", { parameters: { customId: { type: "string", label: "X", default: "" } } }],
    ["default out of range", { parameters: { a: { type: "number", label: "A", default: 9, max: 5 } } }],
    ["non-integer default", { parameters: { a: { type: "number", label: "A", default: 1.5, integer: true } } }],
    ["inverted bounds", { parameters: { a: { type: "number", label: "A", default: 5, min: 9, max: 1 } } }],
    ["unknown enum default", { parameters: { a: { type: "enum", label: "A", default: "z", options: [{ value: "y" }] } } }],
    ["empty options", { parameters: { a: { type: "enum", label: "A", default: "", options: [] } } }],
    ["duplicate options", { parameters: { a: { type: "enum", label: "A", default: "y", options: [{ value: "y" }, { value: "y" }] } } }],
    ["unknown type", { parameters: { a: { type: "regex", label: "A", default: "" } } }],
    ["long notes", { notes: "n".repeat(4_001) }],
    ["long source", { source: { code: "c".repeat(20_001) } }],
    ["non-JSON example", { example: { outputJson: () => 1 } }],
    ["BigInt example", { example: { outputJson: 1n } }],
    ["missing grade", { grade: undefined }],
    ["missing list default", { parameters: { a: { type: "string_list", label: "A" } } }],
    ["missing number default", { parameters: { a: { type: "number", label: "A" } } }],
    ["non-finite bound", { parameters: { a: { type: "number", label: "A", default: 1, max: Infinity } } }],
    ["null parameter", { parameters: { a: null } }],
    ["null rule", { rules: { ok: null } }],
    ["non-boolean required", { rules: { ok: { label: "OK", required: "yes" } } }],
    ["null example", { example: null }],
  ])("throws bad_request for %s", (_label, patch) => {
    expect(() => defineCustomScorer({ ...base, ...patch } as never)).toThrow(
      expect.objectContaining({ code: "bad_request" }),
    );
  });

  it("infers config types from a declared parameters record", () => {
    const parameters = {
      on: { type: "boolean", label: "On", default: true },
      words: { type: "string_list", label: "Words", default: ["a"] },
      mode: { type: "enum", label: "Mode", default: "a", options: [{ value: "a" }, { value: "b" }] },
      prefix: { type: "string", label: "Prefix", default: "", multiline: true },
    } as const;
    expectTypeOf<InferScorerConfig<typeof parameters>>().toEqualTypeOf<{
      readonly on: boolean; readonly words: readonly string[]; readonly mode: "a" | "b"; readonly prefix: string;
    }>();
    const { defaults, descriptor } = defineCustomScorer({ ...base, parameters });
    expect(defaults).toEqual({ on: true, words: ["a"], mode: "a", prefix: "" });
    expect(Object.isFrozen(defaults.words)).toBe(true);
    expect(descriptor.parameters).toEqual(Object.entries(parameters).map(([key, spec]) => ({ key, ...spec })));
  });

  it("copies notes, source and example instead of keeping author references", () => {
    const outputJson = { tasks: ["a"] };
    const { descriptor } = defineCustomScorer({
      ...base, notes: "Note.", source: { code: "x", language: "ts" }, example: { prompt: "p", outputJson },
    });
    outputJson.tasks.push("b");
    expect(descriptor).toMatchObject({
      notes: "Note.", source: { code: "x", language: "ts" }, example: { prompt: "p", outputJson: { tasks: ["a"] } },
    });
    expect(Object.isFrozen(outputJson)).toBe(false);
  });

  it("projects a frozen descriptor without stray properties", () => {
    const { descriptor } = defineCustomScorer({
      ...base,
      rules: { ok: { label: "OK", secret: "x" } as { label: string } },
    });
    expect(descriptor).toEqual({
      name: "N", rules: [{ key: "ok", label: "OK", weight: 1, required: false }], parameters: [],
    });
    expect(Object.isFrozen(descriptor.rules[0])).toBe(true);
  });
});

describe("registry.listCustom", () => {
  it("lists described and plain scorers as independent copies", () => {
    const plain: EvalScorerFn = ({ spec }) => ({
      scorerId: spec.id, scorerName: spec.name, kind: spec.kind, score: 1, passed: true,
      hardFail: false, reason: "", latencyMs: 0,
    });
    const registry = createDefaultScorerRegistry({ customScorers: { plain } });
    registry.register("described", grading(true, true));
    const listed = registry.listCustom!();
    expect(listed.map(({ id, name, rules: r }) => [id, name, r.length])).toEqual([["plain", "plain", 0], ["described", "G", 2]]);
    expect(Object.isFrozen(listed[1])).toBe(false);
    expect(registry.listCustom!()[1]).not.toBe(listed[1]);
  });
});

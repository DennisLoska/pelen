import { describe, expect, it } from "vitest";

import { PelenError, RoutesExhaustedError } from "../../src/ai/errors.js";
import type { StructuredSchema } from "../../src/ai/types.js";
import type { EvalCase, EvalScorerSpec } from "../../src/eval/types.js";
import type { EvalScorerContext } from "../../src/eval/server/scorers/types.js";
import { PelenScriptError } from "../../src/testing/errors.js";
import { scriptedJudge, scriptedScorer } from "../../src/testing/eval.js";
import { fail, reply } from "../../src/testing/outcomes.js";

const spec: EvalScorerSpec = {
  id: "tone",
  name: "Tone",
  kind: "llm_judge",
  weight: 1,
  threshold: 0.7,
  hardFail: true,
  enabled: true,
  config: {},
};
const evalCase: EvalCase = {
  id: "case-1",
  datasetId: "dataset-1",
  input: { prompt: "Say hi" },
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
};
function context(): EvalScorerContext {
  return { evalCase, output: { text: "hi", latencyMs: 1 }, spec, signal: new AbortController().signal };
}

const verdictSchema: StructuredSchema<{ score: number }> = {
  name: "verdict",
  jsonSchema: { type: "object" },
  validate(value) {
    if (typeof value === "object" && value !== null && typeof (value as { score?: unknown }).score === "number") {
      return value as { score: number };
    }
    throw new Error("expected { score: number }");
  },
};
const judgeRequest = { messages: [{ role: "user" as const, content: "judge" }], schema: verdictSchema };

describe("scriptedScorer", () => {
  it("turns numbers into results using the spec threshold and repeats the last entry", async () => {
    const scorer = scriptedScorer([0.9, 0.5]);
    await expect(scorer(context())).resolves.toEqual({
      scorerId: "tone",
      scorerName: "Tone",
      kind: "llm_judge",
      score: 0.9,
      passed: true,
      hardFail: false,
      reason: "Scripted score.",
      latencyMs: 0,
    });
    await expect(scorer(context())).resolves.toMatchObject({ score: 0.5, passed: false, hardFail: true });
    await expect(scorer(context())).resolves.toMatchObject({ score: 0.5 });
    expect(scorer.calls.map((call) => call.evalCase.id)).toEqual(["case-1", "case-1", "case-1"]);
    expect(scorer.calls[0]).not.toHaveProperty("signal");
  });

  it("merges partial results, throws scripted errors, and supports functions", async () => {
    const scorer = scriptedScorer([{ score: 0.2, reason: "Too curt." }, new Error("judge offline")], { whenExhausted: "throw" });
    await expect(scorer(context())).resolves.toMatchObject({ score: 0.2, passed: false, reason: "Too curt." });
    await expect(scorer(context())).rejects.toThrow("judge offline");
    await expect(scorer(context())).rejects.toBeInstanceOf(PelenScriptError);
    const byCase = scriptedScorer((ctx) => (ctx.output.text === "hi" ? 1 : 0));
    await expect(byCase(context())).resolves.toMatchObject({ score: 1, passed: true });
    expect(() => scriptedScorer([Number.NaN])).toThrow(RangeError);
  });

  it("keeps computed defaults for partial keys explicitly set to undefined", async () => {
    const scorer = scriptedScorer([{ score: 0.9, passed: undefined, reason: undefined }]);
    await expect(scorer(context())).resolves.toEqual({
      scorerId: "tone",
      scorerName: "Tone",
      kind: "llm_judge",
      score: 0.9,
      passed: true,
      hardFail: false,
      reason: "Scripted score.",
      latencyMs: 0,
    });
  });

  it("rejects undefined script entries at construction", () => {
    expect(() => scriptedScorer([1, undefined as never])).toThrow(new TypeError("scriptedScorer: script entry #2 is undefined; script a value, an outcome or an Error instead"));
  });
});

describe("scriptedJudge", () => {
  it("validates plain values through the caller's schema and records calls", async () => {
    const judge = scriptedJudge([{ score: 0.8 }]);
    const result = await judge.completeObject(judgeRequest);
    expect(result).toEqual({
      value: { score: 0.8 },
      mode: "json_schema",
      completion: { route: { provider: "scripted-judge", model: "test-judge" }, text: '{"score":0.8}', toolCalls: [], finishReason: "stop" },
    });
    expect(judge.calls).toHaveLength(1);
    expect(judge.calls[0]).toMatchObject({ index: 0, route: { provider: "scripted-judge", model: "test-judge" }, outcome: "value", schemaName: "verdict" });
    expect(judge.calls[0]?.request).not.toHaveProperty("schema");
  });

  it("raises invalid_output for malformed or schema-rejected judge output", async () => {
    const judge = scriptedJudge([reply.invalidJson(), { verdict: "great" }], { route: { provider: "openai", model: "gpt-4o-mini" } });
    await expect(judge.completeObject(judgeRequest)).rejects.toMatchObject({ code: "invalid_output", route: { provider: "openai", model: "gpt-4o-mini" } });
    const rejected = await judge.completeObject(judgeRequest).catch((error: unknown) => error);
    expect(rejected).toBeInstanceOf(PelenError);
    expect(rejected).toMatchObject({ code: "invalid_output" });
  });

  it("replays reply.object and fail.* outcomes and honours request routes and modes", async () => {
    const judge = scriptedJudge([reply.object({ score: 1 }, { usage: { inputTokens: 5, outputTokens: 1 } }), fail.rateLimited()]);
    const result = await judge.completeObject({ ...judgeRequest, provider: "anthropic", model: "judge-model", modes: ["prompt"] });
    expect(result.mode).toBe("prompt");
    expect(result.completion).toMatchObject({ route: { provider: "anthropic", model: "judge-model" }, usage: { inputTokens: 5, outputTokens: 1 } });
    await expect(judge.completeObject(judgeRequest)).rejects.toMatchObject({
      code: "routes_exhausted",
      attempts: [{ route: { provider: "scripted-judge", model: "test-judge" }, outcome: "failed", code: "rate_limited" }],
    });
    await expect(judge.completeObject(judgeRequest)).rejects.toBeInstanceOf(RoutesExhaustedError);
    expect(judge.calls.map((call) => call.outcome)).toEqual(["reply.object", "fail.rateLimited", "fail.rateLimited"]);
  });

  it.each([
    ["rate_limited", fail.rateLimited()],
    ["provider_unavailable", fail.unavailable()],
    ["timeout", fail.timeout()],
  ] as const)("wraps fallback-eligible scripted failures (%s)", async (code, outcome) => {
    const judge = scriptedJudge([outcome]);
    const request = { ...judgeRequest, provider: "custom-judge", model: "judge-model" };

    const error = await judge.completeObject(request).catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(RoutesExhaustedError);
    expect(error).toMatchObject({
      code: "routes_exhausted",
      attempts: [{ route: { provider: "custom-judge", model: "judge-model" }, outcome: "failed", code }],
    });
    expect(judge.calls[0]?.outcome).toBe(outcome.kind);
  });

  it.each([
    ["policy", fail.policy()],
    ["invalid_output", fail.invalidOutput()],
  ] as const)("preserves terminal scripted failures (%s)", async (code, outcome) => {
    const judge = scriptedJudge([outcome]);
    await expect(judge.completeObject(judgeRequest)).rejects.toMatchObject({ code });
  });

  it("wraps unpinned fail.auth() in RoutesExhaustedError and keeps pinned fail.auth() terminal", async () => {
    const unpinned = scriptedJudge([fail.auth({ status: 403 })]);
    const unpinnedError = await unpinned.completeObject(judgeRequest).catch((caught: unknown) => caught);
    expect(unpinnedError).toBeInstanceOf(RoutesExhaustedError);
    expect(unpinnedError).toMatchObject({
      code: "routes_exhausted",
      attempts: [{ route: { provider: "scripted-judge", model: "test-judge" }, outcome: "failed", code: "auth" }],
    });

    const unpinnedExplicit = scriptedJudge([fail.auth({ status: 403 })]);
    const unpinnedExplicitError = await unpinnedExplicit
      .completeObject({ ...judgeRequest, provider: "custom-judge", fallback: true })
      .catch((caught: unknown) => caught);
    expect(unpinnedExplicitError).toBeInstanceOf(RoutesExhaustedError);
    expect(unpinnedExplicitError).toMatchObject({
      code: "routes_exhausted",
      attempts: [{ route: { provider: "custom-judge", model: "test-judge" }, outcome: "failed", code: "auth" }],
    });

    for (const pinnedRequest of [
      { ...judgeRequest, provider: "custom-judge" },
      { ...judgeRequest, model: "judge-model" },
      { ...judgeRequest, fallback: false },
    ]) {
      const pinned = scriptedJudge([fail.auth({ status: 403 })]);
      const pinnedError = await pinned.completeObject(pinnedRequest).catch((caught: unknown) => caught);
      expect(pinnedError).toBeInstanceOf(PelenError);
      expect(pinnedError).not.toBeInstanceOf(RoutesExhaustedError);
      expect(pinnedError).toMatchObject({ code: "auth", status: 403 });
    }
  });

  it("propagates an explicit Error entry unchanged", async () => {
    const error = new PelenError("rate_limited");
    const judge = scriptedJudge([error]);
    await expect(judge.completeObject(judgeRequest)).rejects.toBe(error);
  });

  it("asks script functions per call", async () => {
    const judge = scriptedJudge((request, index) => ({ score: index, messages: request.messages.length }));
    await expect(judge.completeObject(judgeRequest)).resolves.toMatchObject({ value: { score: 0, messages: 1 } });
  });

  it("allocates distinct call indexes to concurrent calls", async () => {
    const judge = scriptedJudge(async (_request, index) => {
      await new Promise((resolve) => setTimeout(resolve, 3 - index));
      return { score: index };
    });
    const results = await Promise.all([judge.completeObject(judgeRequest), judge.completeObject(judgeRequest), judge.completeObject(judgeRequest)]);
    expect(results.map((result) => result.value.score)).toEqual([0, 1, 2]);
    expect(judge.calls.map((call) => call.index)).toEqual([0, 1, 2]);
    expect(judge.calls.map((call) => call.outcome)).toEqual(["value", "value", "value"]);
    expect(Object.isFrozen(judge.calls[0])).toBe(true);
  });

  it("records calls whose script rejects and moves on to the next index", async () => {
    const judge = scriptedJudge((_request, index) => {
      if (index === 0) return Promise.reject(new Error("script broke"));
      return { score: index };
    });
    await expect(judge.completeObject(judgeRequest)).rejects.toThrow("script broke");
    await expect(judge.completeObject(judgeRequest)).resolves.toMatchObject({ value: { score: 1 } });
    expect(judge.calls.map((call) => [call.index, call.outcome])).toEqual([
      [0, "error"],
      [1, "value"],
    ]);
  });

  it("unwraps a fenced JSON answer like the Router's extractJson", async () => {
    const judge = scriptedJudge([reply.text('```json\n{"score":0.6}\n```'), reply.text("```json\n{\"score\":1}")]);
    await expect(judge.completeObject(judgeRequest)).resolves.toMatchObject({ value: { score: 0.6 } });
    await expect(judge.completeObject(judgeRequest)).rejects.toMatchObject({ code: "invalid_output" });
  });

  it("rejects an already-aborted request with aborted and keeps the entry", async () => {
    const judge = scriptedJudge([{ score: 1 }], { route: { provider: "openai", model: "judge" } });
    const controller = new AbortController();
    controller.abort();
    const error = await judge.completeObject({ ...judgeRequest, signal: controller.signal }).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(PelenError);
    expect(error).toMatchObject({ code: "aborted", route: { provider: "openai", model: "judge" } });
    expect(judge.remaining).toBe(1);
    expect(judge.calls.map((call) => call.outcome)).toEqual(["error"]);
  });

  it("maps an abort of a pending fail.hang() to aborted instead of a raw AbortError", async () => {
    const judge = scriptedJudge([fail.hang()]);
    const controller = new AbortController();
    const pending = judge.completeObject({ ...judgeRequest, signal: controller.signal }).catch((caught: unknown) => caught);
    controller.abort();
    const error = await pending;
    expect(error).toBeInstanceOf(PelenError);
    expect(error).toMatchObject({ code: "aborted", route: { provider: "scripted-judge", model: "test-judge" } });
    expect(judge.calls.map((call) => call.outcome)).toEqual(["fail.hang"]);
  });

  it("settles a hang with timeout after request.timeoutMs of real time", async () => {
    const judge = scriptedJudge([fail.hang()]);
    const started = performance.now();
    const error = await judge.completeObject({ ...judgeRequest, timeoutMs: 20 }).catch((caught: unknown) => caught);
    expect(performance.now() - started).toBeGreaterThanOrEqual(15);
    expect(error).toBeInstanceOf(PelenError);
    expect(error).toMatchObject({ code: "timeout", route: { provider: "scripted-judge", model: "test-judge" } });

    const slow = scriptedJudge(() => new Promise(() => undefined));
    await expect(slow.completeObject({ ...judgeRequest, timeoutMs: 20 })).rejects.toMatchObject({ code: "timeout" });
    expect(slow.calls.map((call) => call.outcome)).toEqual(["error"]);
    await expect(judge.completeObject({ ...judgeRequest, timeoutMs: 0 })).rejects.toMatchObject({ code: "invalid_request" });
  });

  it("answers within timeoutMs normally", async () => {
    const judge = scriptedJudge([{ score: 0.5 }]);
    await expect(judge.completeObject({ ...judgeRequest, timeoutMs: 1_000 })).resolves.toMatchObject({ value: { score: 0.5 } });
  });

  it("clamps a huge timeoutMs like the Router instead of timing out at once", async () => {
    const slowSchema: StructuredSchema<{ score: number }> = {
      ...verdictSchema,
      async validate(value) {
        await new Promise((resolve) => setTimeout(resolve, 20));
        return verdictSchema.validate(value);
      },
    };
    for (const timeoutMs of [2_147_483_648, Number.MAX_SAFE_INTEGER]) {
      const judge = scriptedJudge([{ score: 0.5 }]);
      await expect(judge.completeObject({ ...judgeRequest, schema: slowSchema, timeoutMs })).resolves.toMatchObject({ value: { score: 0.5 } });
    }
  });

  it("stops a timed-out call: a late script answer never records an outcome or runs validate", async () => {
    let validated = 0;
    const countingSchema: StructuredSchema<{ score: number }> = {
      ...verdictSchema,
      validate(value) {
        validated += 1;
        return verdictSchema.validate(value);
      },
    };
    const judge = scriptedJudge(() => new Promise((resolve) => setTimeout(() => resolve({ score: 1 }), 30)));
    await expect(judge.completeObject({ ...judgeRequest, schema: countingSchema, timeoutMs: 5 })).rejects.toMatchObject({ code: "timeout" });
    expect(judge.calls.map((call) => call.outcome)).toEqual(["error"]);
    await new Promise((resolve) => setTimeout(resolve, 60));
    expect(judge.calls.map((call) => call.outcome)).toEqual(["error"]);
    expect(validated).toBe(0);
  });

  it("rejects invalid modes with invalid_request like the Router, without consuming an entry", async () => {
    const judge = scriptedJudge([{ score: 1 }]);
    await expect(judge.completeObject({ ...judgeRequest, modes: [] })).rejects.toMatchObject({ code: "invalid_request" });
    await expect(judge.completeObject({ ...judgeRequest, modes: ["xml" as never] })).rejects.toMatchObject({ code: "invalid_request" });
    expect(judge.remaining).toBe(1);
    expect(judge.calls.map((call) => call.outcome)).toEqual(["error", "error"]);
  });

  it("throws Error entries and rejects undefined entries at construction", async () => {
    const boom = new Error("judge offline");
    const judge = scriptedJudge([boom, { score: 1 }]);
    await expect(judge.completeObject(judgeRequest)).rejects.toBe(boom);
    await expect(judge.completeObject(judgeRequest)).resolves.toMatchObject({ value: { score: 1 } });
    expect(judge.calls.map((call) => call.outcome)).toEqual(["error", "value"]);
    const byFunction = scriptedJudge(() => boom);
    await expect(byFunction.completeObject(judgeRequest)).rejects.toBe(boom);
    expect(() => scriptedJudge([{ score: 1 }, undefined])).toThrow(new TypeError("scriptedJudge: script entry #2 is undefined; script a value, an outcome or an Error instead"));
  });

  it("records calls that find the array script exhausted", async () => {
    const judge = scriptedJudge([{ score: 1 }], { whenExhausted: "throw" });
    await judge.completeObject(judgeRequest);
    await expect(judge.completeObject(judgeRequest)).rejects.toBeInstanceOf(PelenScriptError);
    expect(judge.calls.map((call) => [call.index, call.outcome])).toEqual([
      [0, "value"],
      [1, "error"],
    ]);
  });
});

import { describe, expect, it } from "vitest";

import { RoutesExhaustedError } from "../../src/ai/errors.js";
import { createRouter } from "../../src/ai/router/router.js";
import type { CompletionRequest, ProviderConfig, StructuredSchema } from "../../src/ai/types.js";
import { TEST_EPOCH_MS, testClock } from "../../src/testing/clock.js";
import { PelenAssertionError } from "../../src/testing/errors.js";
import { fail, reply } from "../../src/testing/outcomes.js";
import { scriptedProvider } from "../../src/testing/provider.js";
import {
  attemptRecorder,
  collectStream,
  cooldownDurations,
  isCallTrace,
  syntheticTrace,
  traceOf,
  traceRouter,
} from "../../src/testing/trace.js";

const ask: CompletionRequest = { messages: [{ role: "user", content: "hi" }] };
const primaryRoute = { provider: "primary", model: "test-model" };
const backupRoute = { provider: "backup", model: "test-model" };

const okSchema: StructuredSchema<{ ok: boolean }> = {
  name: "ok",
  jsonSchema: { type: "object" },
  validate(value) {
    if (typeof value === "object" && value !== null && typeof (value as { ok?: unknown }).ok === "boolean") {
      return value as { ok: boolean };
    }
    throw new Error("expected { ok: boolean }");
  },
};

function setup(...providers: ProviderConfig[]) {
  const clock = testClock();
  const recorder = attemptRecorder({ now: clock.now });
  const router = traceRouter(createRouter({ providers, clock, hooks: recorder.hooks }), recorder);
  return { clock, recorder, router };
}

describe("attemptRecorder + traceRouter", () => {
  it("records a fallback ladder on the trace registered for the Completion", async () => {
    const { clock, recorder, router } = setup(
      scriptedProvider("primary", [fail.rateLimited({ retryAfterMs: 5_000 })]),
      scriptedProvider("backup", [reply.text("ok")]),
    );
    const completion = await router.complete(ask);
    const trace = traceOf(completion);
    expect(trace).toBe(recorder.last());
    expect(trace).toMatchObject({ id: 1, method: "complete", status: "succeeded", concurrent: false, startedAt: clock.now() });
    expect(trace?.attempts).toEqual([
      { route: primaryRoute, outcome: "failed", code: "rate_limited", attempt: 1 },
      { route: backupRoute, outcome: "succeeded", attempt: 2 },
    ]);
    expect(trace?.cooldowns).toEqual([{ key: "primary", provider: "primary", until: TEST_EPOCH_MS + 5_000, reason: "rate_limited" }]);
    expect(cooldownDurations(trace!)).toEqual([5_000]);
    expect(trace?.fallbacks).toEqual([{ from: primaryRoute, to: backupRoute, reason: "rate_limited" }]);
    expect(trace?.events.map((event) => event.type)).toEqual([
      "attempt-start",
      "attempt-failed",
      "cooldown-set",
      "fallback",
      "attempt-start",
    ]);
    expect(recorder.unattributed).toEqual([]);
  });

  it("registers thrown errors and records cooldown skips until the Test Clock passes expiry", async () => {
    const { clock, router } = setup(
      scriptedProvider("primary", [fail.unavailable(), reply.text("back")]),
      scriptedProvider("backup", [fail.unavailable()]),
    );
    const exhausted = await router.complete(ask).catch((error: unknown) => error);
    expect(exhausted).toBeInstanceOf(RoutesExhaustedError);
    expect(traceOf(exhausted)).toMatchObject({ status: "failed", error: { code: "routes_exhausted" } });
    expect(traceOf(exhausted)?.attempts).toEqual([
      { route: primaryRoute, outcome: "failed", code: "provider_unavailable", attempt: 1 },
      { route: backupRoute, outcome: "failed", code: "provider_unavailable", attempt: 2 },
    ]);
    clock.advance(59_999);
    const skipped = await router.complete(ask).catch((error: unknown) => error);
    expect(traceOf(skipped)?.attempts).toEqual([
      { route: primaryRoute, outcome: "skipped", reason: "cooldown" },
      { route: backupRoute, outcome: "skipped", reason: "cooldown" },
    ]);
    clock.advance(1);
    const recovered = await router.complete(ask);
    expect(traceOf(recovered)?.attempts).toEqual([{ route: primaryRoute, outcome: "succeeded", attempt: 1 }]);
  });

  it("traces completeObject downgrades and records invalid output on the final attempt", async () => {
    const { router } = setup(scriptedProvider("primary", [fail.error("unsupported_capability"), reply.object({ ok: true })]));
    const result = await router.completeObject({ ...ask, schema: okSchema });
    expect(result.mode).toBe("json_object");
    const trace = traceOf(result);
    expect(traceOf(result.completion)).toBe(trace);
    expect(trace?.method).toBe("completeObject");
    expect(trace?.attempts).toEqual([
      { route: primaryRoute, outcome: "failed", code: "unsupported_capability", attempt: 1 },
      { route: primaryRoute, outcome: "succeeded", attempt: 2 },
    ]);

    const invalid = setup(scriptedProvider("primary", [reply.invalidJson()]));
    const error = await invalid.router.completeObject({ ...ask, schema: okSchema }).catch((caught: unknown) => caught);
    expect(traceOf(error)?.error).toEqual({ code: "invalid_output" });
    expect(traceOf(error)?.attempts).toEqual([{ route: primaryRoute, outcome: "failed", code: "invalid_output", attempt: 1 }]);
  });

  it("opens stream traces at call time and settles them through collectStream", async () => {
    const { recorder, router } = setup(scriptedProvider("primary", [fail.streamCut([])]), scriptedProvider("backup", [reply.text("streamed")]));
    const stream = router.stream(ask);
    expect(recorder.last().status).toBe("pending");
    const collected = await collectStream(stream);
    expect(collected).toMatchObject({ text: "streamed", route: backupRoute, finish: { type: "finish", reason: "stop" } });
    expect("error" in collected).toBe(false);
    const trace = traceOf(collected);
    expect(traceOf(stream)).toBe(trace);
    expect(traceOf(collected.finish)).toBe(trace);
    expect(trace?.attempts).toEqual([
      { route: primaryRoute, outcome: "failed", code: "provider_unavailable", attempt: 1 },
      { route: backupRoute, outcome: "succeeded", attempt: 2 },
    ]);
  });

  it("captures committed stream cuts as an error on the collected result", async () => {
    const { router } = setup(scriptedProvider("primary", [fail.streamCut("par")]), scriptedProvider("backup", [reply.text("unused")]));
    const collected = await collectStream(router.stream(ask));
    expect(collected.text).toBe("par");
    expect(collected.error).toMatchObject({ code: "provider_unavailable" });
    expect(traceOf(collected.error)).toBe(traceOf(collected));
    expect(traceOf(collected)?.attempts).toEqual([{ route: primaryRoute, outcome: "failed", code: "provider_unavailable", attempt: 1 }]);
  });

  it("marks abandoned streams aborted and refuses a second iteration", async () => {
    const { router } = setup(scriptedProvider("primary", [reply.stream(["a", "b"])]));
    const stream = router.stream(ask);
    for await (const event of stream) {
      if (event.type === "text-delta") break;
    }
    expect(traceOf(stream)).toMatchObject({ status: "failed", error: { code: "aborted" } });
    expect(traceOf(stream)?.attempts).toEqual([{ route: primaryRoute, outcome: "failed", code: "aborted", attempt: 1 }]);
    expect(() => stream[Symbol.asyncIterator]()).toThrow(TypeError);
  });

  it("marks overlapping calls concurrent and keeps their events unattributed", async () => {
    const { recorder, router } = setup(
      scriptedProvider("primary", [fail.rateLimited(), fail.rateLimited()]),
      scriptedProvider("backup", [reply.text("a"), reply.text("b")]),
    );
    const [first, second] = await Promise.all([router.complete(ask), router.complete(ask)]);
    expect(traceOf(first)?.concurrent).toBe(true);
    expect(traceOf(second)?.concurrent).toBe(true);
    expect(recorder.unattributed.length).toBeGreaterThan(0);
  });

  it("chains user hooks, collects untraced events, and supports last()/clear()", async () => {
    const seen: string[] = [];
    const fallbacks: unknown[] = [];
    const recorder = attemptRecorder({
      hooks: {
        onEvent: (event) => {
          seen.push(event.type);
        },
        onFallback: (event) => {
          fallbacks.push(event);
        },
      },
    });
    expect(() => recorder.last()).toThrow(PelenAssertionError);
    const raw = createRouter({
      providers: [scriptedProvider("primary", [fail.timeout()]), scriptedProvider("backup", [reply.text("x")])],
      hooks: recorder.hooks,
    });
    await raw.complete(ask);
    expect(recorder.calls).toEqual([]);
    expect(recorder.unattributed.map((event) => event.type)).toEqual(["attempt-start", "attempt-failed", "fallback", "attempt-start"]);
    expect(seen).toEqual(["attempt-start", "attempt-failed", "fallback", "attempt-start"]);
    expect(fallbacks).toHaveLength(1);
    recorder.clear();
    expect(recorder.unattributed).toEqual([]);
    expect(() => traceRouter(raw, {} as never)).toThrow(TypeError);
  });
});

describe("synthetic traces and the registry", () => {
  it("builds a trace from RoutesExhaustedError.attempts with sequential attempt numbers", () => {
    const error = new RoutesExhaustedError([
      { route: primaryRoute, outcome: "failed", code: "timeout" },
      { route: backupRoute, outcome: "skipped", reason: "budget" },
    ]);
    const trace = syntheticTrace(error.attempts);
    expect(trace?.attempts).toEqual([
      { route: primaryRoute, outcome: "failed", code: "timeout", attempt: 1 },
      { route: backupRoute, outcome: "skipped", reason: "budget" },
    ]);
    expect(trace).toMatchObject({ status: "failed", error: { code: "routes_exhausted" }, concurrent: false });
    expect(isCallTrace(trace)).toBe(true);
    expect(isCallTrace({})).toBe(false);
    expect(syntheticTrace([{ nope: true }] as never)).toBeUndefined();
    expect(traceOf({})).toBeUndefined();
    expect(traceOf("text")).toBeUndefined();
  });
});

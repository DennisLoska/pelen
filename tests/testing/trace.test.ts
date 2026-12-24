import { afterEach, describe, expect, it, vi } from "vitest";

import { PelenError, RoutesExhaustedError } from "../../src/ai/errors.js";
import { createRouter } from "../../src/ai/router/router.js";
import type { CompletionRequest, ProviderConfig, RoutingPolicy, StructuredSchema } from "../../src/ai/types.js";
import { expectRoutes } from "../../src/testing/assert.js";
import { TEST_EPOCH_MS, testClock } from "../../src/testing/clock.js";
import { PelenAssertionError, PelenScriptError } from "../../src/testing/errors.js";
import { fail, reply } from "../../src/testing/outcomes.js";
import { scriptedProvider } from "../../src/testing/provider.js";
import {
  attemptRecorder,
  collectStream,
  cooldownDurations,
  instrumentRouter,
  isCallTrace,
  overlappingCalls,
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

  it("keeps a return() queued behind a pending next() attributed until the Router finishes", async () => {
    const primary = scriptedProvider("primary", [fail.hang()]);
    const { recorder, router } = setup(primary);
    const controller = new AbortController();
    const stream = router.stream({ ...ask, signal: controller.signal });
    const iterator = stream[Symbol.asyncIterator]();
    const next = iterator.next().catch((error: unknown) => error);
    const returned = iterator.return!();
    while (primary.calls.length === 0) await new Promise((resolve) => setTimeout(resolve, 0));
    expect(traceOf(stream)?.status).toBe("pending");
    controller.abort();
    expect(await next).toMatchObject({ code: "aborted" });
    await returned;
    expect(traceOf(stream)).toMatchObject({ status: "failed", error: { code: "aborted" }, concurrent: false });
    expect(traceOf(stream)?.attempts).toEqual([{ route: primaryRoute, outcome: "failed", code: "aborted", attempt: 1 }]);
    expect(recorder.unattributed).toEqual([]);
  });

  it("names a stream left open by manual next() as the overlapping call", async () => {
    const { router } = setup(scriptedProvider("primary", [reply.stream(["a", "b"]), reply.text("later")]));
    const stream = router.stream(ask);
    await stream[Symbol.asyncIterator]().next();
    const completion = await router.complete(ask);
    expect(overlappingCalls(traceOf(completion)!)).toEqual([{ id: 1, method: "stream", status: "pending" }]);
    expect(overlappingCalls(traceOf(stream)!)).toEqual([{ id: 2, method: "complete", status: "succeeded" }]);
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

  it("isolates late pre-clear events from the next visible call", async () => {
    const { recorder, router } = setup(scriptedProvider("primary", [reply.stream(["old"]), reply.stream(["new"])]));

    const oldStream = router.stream(ask);
    const oldIterator = oldStream[Symbol.asyncIterator]();
    await oldIterator.next();

    recorder.clear();
    expect(recorder.calls).toEqual([]);
    expect(recorder.unattributed).toEqual([]);

    const newStream = router.stream(ask);
    const newIterator = newStream[Symbol.asyncIterator]();

    recorder.hooks.onEvent?.({
      type: "attempt-failed",
      route: { provider: "retired", model: "old-model" },
      code: "timeout",
    });

    expect(recorder.calls).toHaveLength(1);
    expect(recorder.last().events).toEqual([]);
    expect(recorder.unattributed).toEqual([]);

    await oldIterator.return!();
    await newIterator.next();
    await newIterator.return!();

    expect(recorder.last().events.some((event) => "route" in event && event.route.provider === "retired")).toBe(false);
  });

  it("keeps an unstarted pre-clear stream isolated when iteration begins later", async () => {
    const { recorder, router } = setup(scriptedProvider("primary", [reply.stream(["old"]), reply.text("new")]));

    const oldStream = router.stream(ask);
    recorder.clear();

    const iterator = oldStream[Symbol.asyncIterator]();
    await iterator.next();
    await iterator.return!();

    expect(recorder.calls).toEqual([]);
    expect(recorder.unattributed).toEqual([]);

    const result = await router.complete(ask);
    expect(traceOf(result)?.status).toBe("succeeded");
    expect(recorder.calls).toHaveLength(1);
    expect(recorder.last().concurrent).toBe(false);
  });

  it("marks post-clear calls concurrent while an unclosed pre-clear stream remains open", async () => {
    const { recorder, router } = setup(
      scriptedProvider("primary", [reply.stream(["old"]), fail.rateLimited()]),
      scriptedProvider("backup", [reply.text("fallback")]),
    );

    const oldStream = router.stream(ask);
    const oldIterator = oldStream[Symbol.asyncIterator]();
    await oldIterator.next();

    recorder.clear();

    const result = await router.complete(ask);
    const trace = traceOf(result)!;
    expect(trace.concurrent).toBe(true);
    expect(trace.events).toEqual([]);
    expect(overlappingCalls(trace)).toEqual([{ id: 1, method: "stream", status: "pending" }]);
    expect(() => expectRoutes(trace).not.toHaveFailedWith("primary", "rate_limited")).toThrow(PelenAssertionError);
    expect(() => expectRoutes(result).not.toHaveFailedWith("primary", "rate_limited")).toThrow(/overlapped other router calls.*#1 stream \[still open\]/);

    await oldIterator.return!();
  });

  it("marks an in-flight post-clear call concurrent when an unstarted pre-clear stream begins iterating", async () => {
    const { recorder, router } = setup(scriptedProvider("primary", [reply.stream(["post-a", "post-b"]), reply.stream(["pre-late"])]));

    const oldStream = router.stream(ask);
    recorder.clear();

    const postStream = router.stream(ask);
    const postIterator = postStream[Symbol.asyncIterator]();
    await postIterator.next();
    expect(traceOf(postStream)?.concurrent).toBe(false);

    const oldIterator = oldStream[Symbol.asyncIterator]();
    expect(traceOf(postStream)?.concurrent).toBe(true);
    expect(overlappingCalls(traceOf(postStream)!)).toEqual([{ id: 1, method: "stream", status: "pending" }]);

    await oldIterator.next();
    await oldIterator.return!();
    await postIterator.return!();

    expect(traceOf(postStream)?.concurrent).toBe(true);
    expect(() => expectRoutes(postStream)).toThrow(PelenAssertionError);
  });

  it("rejects retired unstarted pre-clear streams in expectRoutes after collectStream", async () => {
    const { recorder, router } = setup(
      scriptedProvider("primary", [fail.rateLimited()]),
      scriptedProvider("backup", [reply.stream(["from-backup"])]),
    );

    const oldStream = router.stream(ask);
    recorder.clear();

    const collected = await collectStream(oldStream);
    expect(collected.text).toBe("from-backup");
    expect(traceOf(collected)?.status).toBe("succeeded");
    expect(traceOf(collected)?.attempts).toEqual([]);
    expect(() => expectRoutes(collected).toHaveAttempted([])).toThrow(PelenAssertionError);
    expect(() => expectRoutes(collected).not.toHaveFailedWith("primary", "rate_limited")).toThrow(PelenAssertionError);
    expect(() => expectRoutes(oldStream)).toThrow(PelenAssertionError);
  });

  it("clears pending state on retired in-flight calls so failover never fabricates a primary success", async () => {
    const clock = testClock();
    const recorder = attemptRecorder({ now: clock.now });
    const router = traceRouter(
      createRouter({
        providers: [
          scriptedProvider("primary", () => {
            recorder.clear();
            return fail.rateLimited();
          }),
          scriptedProvider("backup", [reply.text("from-backup")]),
        ],
        clock,
        hooks: recorder.hooks,
      }),
      recorder,
    );

    const result = await router.complete(ask);
    expect(result.text).toBe("from-backup");
    expect(traceOf(result)?.status).toBe("succeeded");
    expect(traceOf(result)?.attempts).toEqual([]);
    expect(() => expectRoutes(result).toHaveSucceededOn("primary")).toThrow(PelenAssertionError);
    expect(() => expectRoutes(result).toHaveSucceededOn("backup")).toThrow(PelenAssertionError);
  });

  it("clears pending state on retired in-flight calls that fail after clear()", async () => {
    const clock = testClock();
    const recorder = attemptRecorder({ now: clock.now });
    const router = traceRouter(
      createRouter({
        providers: [
          scriptedProvider("primary", () => {
            recorder.clear();
            return fail.rateLimited();
          }),
          scriptedProvider("backup", [fail.error("invalid_request")]),
        ],
        clock,
        hooks: recorder.hooks,
      }),
      recorder,
    );

    const error = await router.complete(ask).catch((caught: unknown) => caught);
    expect(traceOf(error)?.status).toBe("failed");
    expect(traceOf(error)?.attempts).toEqual([]);
    expect(() => expectRoutes(error).toHaveFailedWith("primary", "invalid_request")).toThrow(PelenAssertionError);
  });

  it("links two concurrent retired pre-clear streams to each other", async () => {
    const { recorder, router } = setup(scriptedProvider("primary", [reply.stream(["a"]), reply.stream(["b"])]));

    const firstStream = router.stream(ask);
    const secondStream = router.stream(ask);
    recorder.clear();

    const firstIterator = firstStream[Symbol.asyncIterator]();
    const secondIterator = secondStream[Symbol.asyncIterator]();

    expect(traceOf(firstStream)?.concurrent).toBe(true);
    expect(traceOf(secondStream)?.concurrent).toBe(true);
    expect(overlappingCalls(traceOf(firstStream)!)).toEqual([{ id: 2, method: "stream", status: "pending" }]);
    expect(overlappingCalls(traceOf(secondStream)!)).toEqual([{ id: 1, method: "stream", status: "pending" }]);

    await firstIterator.return!();
    await secondIterator.return!();

    expect(() => expectRoutes(firstStream)).toThrow(PelenAssertionError);
    expect(() => expectRoutes(secondStream)).toThrow(PelenAssertionError);
  });

  it("keeps calls settled before clear() assertable via expectRoutes", async () => {
    const { recorder, router } = setup(scriptedProvider("primary", [reply.text("before-clear")]));

    const beforeClearResult = await router.complete(ask);
    recorder.clear();

    expect(recorder.calls).toEqual([]);
    expectRoutes(beforeClearResult).toHaveAttempted(["primary"]).toHaveSucceededOn("primary");
  });

  it("preserves same-generation ambiguity after clear", async () => {
    const { recorder, router } = setup(scriptedProvider("primary", [reply.stream(["one"]), reply.stream(["two"])]));

    recorder.clear();

    const first = router.stream(ask)[Symbol.asyncIterator]();
    const second = router.stream(ask)[Symbol.asyncIterator]();

    recorder.hooks.onEvent?.({
      type: "attempt-start",
      route: primaryRoute,
      attempt: 1,
    });

    expect(recorder.unattributed).toHaveLength(1);
    expect(recorder.calls.every((call) => call.concurrent)).toBe(true);

    await first.return!();
    await second.return!();
  });

  it("links overlapping calls in linear time per call so large fan-outs stay fast", async () => {
    const count = 1_000;
    const { router } = setup(scriptedProvider("primary", [reply.text("ok")], { whenExhausted: "repeat-last" }));
    const started = performance.now();
    const results = await Promise.all(Array.from({ length: count }, () => router.complete(ask)));
    const elapsed = performance.now() - started;
    expect(results).toHaveLength(count);
    expect(results.every((completion) => traceOf(completion)?.status === "succeeded")).toBe(true);
    expect(traceOf(results[0])?.concurrent).toBe(true);
    expect(overlappingCalls(traceOf(results[0])!)).toHaveLength(count - 1);
    expect(elapsed).toBeLessThan(2_000);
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

  it("keeps production semantics when a user hook throws or rejects, and still records", async () => {
    const recorder = attemptRecorder({
      hooks: {
        onEvent: (event) => {
          if (event.type === "attempt-start") throw new Error("hook exploded");
          return Promise.reject(new Error("async hook exploded"));
        },
        onFallback: () => {
          throw new Error("fallback hook exploded");
        },
      },
    });
    const router = traceRouter(
      createRouter({ providers: [scriptedProvider("primary", [fail.timeout()]), scriptedProvider("backup", [reply.text("ok")])], hooks: recorder.hooks }),
      recorder,
    );
    const completion = await router.complete(ask);
    expect(completion.text).toBe("ok");
    expect(traceOf(completion)).toMatchObject({ status: "succeeded", concurrent: false });
    expect(traceOf(completion)?.attempts).toEqual([
      { route: primaryRoute, outcome: "failed", code: "timeout", attempt: 1 },
      { route: backupRoute, outcome: "succeeded", attempt: 2 },
    ]);
    expect(traceOf(completion)?.fallbacks).toEqual([{ from: primaryRoute, to: backupRoute, reason: "timeout" }]);
  });
});

describe("instrumentRouter violation surfacing", () => {
  const otherRoute = { provider: "other", model: "test-model" };

  function strict(
    providers: ProviderConfig[],
    violations: () => readonly PelenScriptError[],
    policy?: Partial<RoutingPolicy>,
  ) {
    const recorder = attemptRecorder();
    const base = createRouter({ providers, hooks: recorder.hooks, ...(policy !== undefined ? { policy } : {}) });
    return instrumentRouter(base, recorder, { violations });
  }

  it("replaces a masked internal error only with a new violation on the failed route", async () => {
    const primary = scriptedProvider("primary", []);
    const foreign = new PelenScriptError("foreign", { providerId: "other", route: otherRoute });
    let reads = 0;
    const router = strict([primary], () => (++reads > 1 ? [foreign, ...primary.violations] : [...primary.violations]));
    const error = await router.complete(ask).catch((caught: unknown) => caught);
    expect(error).toBe(primary.violations[0]);
    expect(traceOf(error)).toMatchObject({ status: "failed", error: { code: "internal" } });
  });

  it("keeps a masked error when the only new violation belongs to another route", async () => {
    const foreign = new PelenScriptError("foreign", { providerId: "other", route: otherRoute });
    let reads = 0;
    const router = strict([scriptedProvider("primary", [])], () => (++reads > 1 ? [foreign] : []));
    const error = await router.complete(ask).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(PelenError);
    expect(error).toMatchObject({ code: "internal" });
  });

  it("never replaces an unmasked error, even when a new violation exists", async () => {
    const foreign = new PelenScriptError("foreign", { providerId: "primary", route: primaryRoute });
    let reads = 0;
    const router = strict([scriptedProvider("primary", [fail.rateLimited()])], () => (++reads > 1 ? [foreign] : []));
    const error = await router.complete(ask).catch((caught: unknown) => caught);
    expect(error).not.toBe(foreign);
    expect(error).toBeInstanceOf(PelenError);
  });

  it("resurfaces a violation behind routes_exhausted only when an internal attempt hit its route", async () => {
    const primary = scriptedProvider("primary", []);
    const router = strict([primary, scriptedProvider("backup", [reply.text("unused")])], () => primary.violations, {
      fallbackOn: ["internal"],
      maxAttempts: 1,
    });
    const error = await router.complete(ask).catch((caught: unknown) => caught);
    expect(error).toBe(primary.violations[0]);
    expect(traceOf(error)).toMatchObject({ error: { code: "routes_exhausted" } });
    expect(traceOf(error)?.attempts).toEqual([{ route: primaryRoute, outcome: "failed", code: "internal", attempt: 1 }]);

    const timeout = scriptedProvider("primary", [fail.timeout()]);
    const foreign = new PelenScriptError("foreign", { providerId: "primary", route: primaryRoute });
    let reads = 0;
    const unmasked = strict([timeout, scriptedProvider("backup", [reply.text("unused")])], () => (++reads > 1 ? [foreign] : []), {
      fallbackOn: ["internal", "timeout"],
      maxAttempts: 1,
    });
    const exhausted = await unmasked.complete(ask).catch((caught: unknown) => caught);
    expect(exhausted).toBeInstanceOf(RoutesExhaustedError);
  });

  it("matches violations on URL-like model ids against the Router's sanitized error route", async () => {
    const primary = scriptedProvider("primary", [], { defaultModel: "hf://org/model" });
    const router = strict([primary], () => primary.violations);
    const error = await router.complete(ask).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(PelenScriptError);
    expect(error).toBe(primary.violations[0]);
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

describe("attemptRecorder default clock", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("reads Date.now on every use so a clock patched after construction applies", async () => {
    const recorder = attemptRecorder();
    const router = traceRouter(createRouter({ providers: [scriptedProvider("primary", [reply.text("ok")])], hooks: recorder.hooks }), recorder);
    const patched = Date.UTC(2040, 0, 1);
    vi.spyOn(Date, "now").mockReturnValue(patched);

    await router.complete(ask);

    expect(recorder.last()?.startedAt).toBe(patched);
  });
});

describe("traceRouter settings", () => {
  it("forwards ladderSettings and modelSettings", () => {
    const clock = testClock();
    const recorder = attemptRecorder({ now: clock.now });
    const base = createRouter({ providers: [scriptedProvider("primary", [])], clock, hooks: recorder.hooks });
    const traced = traceRouter(base, recorder);
    expect(base.modelSettings).toBeDefined();
    expect(traced.modelSettings).toBe(base.modelSettings);
    expect(traced.ladderSettings).toBe(base.ladderSettings);
  });

  it("omits both when the wrapped Router has neither", () => {
    const clock = testClock();
    const recorder = attemptRecorder({ now: clock.now });
    const base = createRouter({ providers: [scriptedProvider("primary", [])], clock, hooks: recorder.hooks });
    const traced = traceRouter({ ...base, ladderSettings: undefined, modelSettings: undefined }, recorder);
    expect(traced).not.toHaveProperty("ladderSettings");
    expect(traced).not.toHaveProperty("modelSettings");
  });
});

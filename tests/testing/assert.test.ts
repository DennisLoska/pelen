import { describe, expect, it } from "vitest";

import { RoutesExhaustedError } from "../../src/ai/errors.js";
import { createRouter } from "../../src/ai/router/router.js";
import type { CompletionRequest, ProviderConfig } from "../../src/ai/types.js";
import { expectRoutes, formatTrace } from "../../src/testing/assert.js";
import { testClock } from "../../src/testing/clock.js";
import { PelenAssertionError } from "../../src/testing/errors.js";
import { fail, reply } from "../../src/testing/outcomes.js";
import { scriptedProvider } from "../../src/testing/provider.js";
import { attemptRecorder, traceOf, traceRouter } from "../../src/testing/trace.js";

const ask: CompletionRequest = { messages: [{ role: "user", content: "hi" }] };
const primaryRoute = { provider: "primary", model: "test-model" };
const backupRoute = { provider: "backup", model: "test-model" };

function setup(...providers: ProviderConfig[]) {
  const clock = testClock();
  const recorder = attemptRecorder({ now: clock.now });
  return traceRouter(createRouter({ providers, clock, hooks: recorder.hooks }), recorder);
}

function fallbackCompletion() {
  const router = setup(scriptedProvider("primary", [fail.rateLimited({ retryAfterMs: 5_000 })]), scriptedProvider("backup", [reply.text("ok")]));
  return router.complete(ask);
}

function failure(run: () => unknown): PelenAssertionError {
  try {
    run();
  } catch (error) {
    if (error instanceof PelenAssertionError) return error;
    throw error;
  }
  throw new Error("expected a PelenAssertionError");
}

function headline(run: () => unknown): string {
  return failure(run).message.split("\n")[0] ?? "";
}

describe("expectRoutes", () => {
  it("chains passing positive and negated matchers", async () => {
    const completion = await fallbackCompletion();
    const assertions = expectRoutes(completion)
      .toHaveAttempted(["primary", "backup/test-model"])
      .toHaveAttemptedTimes("primary", 1)
      .toHaveFailedWith(primaryRoute, "rate_limited")
      .toHaveSucceededOn("backup")
      .toHaveSetCooldown("primary", { reason: "rate_limited", forMs: 5_000 });
    expect(assertions.trace.attempts).toHaveLength(2);
    assertions.not
      .toHaveSkipped("primary")
      .not.toHaveSucceededOn("primary")
      .not.toHaveSucceededOn("backup/other-model")
      .not.toHaveFailedWith("backup", "rate_limited")
      .not.toHaveSetCooldown("backup")
      .not.toHaveAttempted(["backup"]);
  });

  it("explains failures with expected vs actual and a numbered trace table", async () => {
    const completion = await fallbackCompletion();
    const error = failure(() => expectRoutes(completion).toHaveSucceededOn("primary"));
    expect(error.message).toBe(
      [
        "toHaveSucceededOn failed: expected success on primary but got success on backup/test-model",
        "",
        "call #1 complete (succeeded)",
        "  1. primary/test-model    failed     rate_limited (attempt 1)",
        "  2. backup/test-model     succeeded  (attempt 2)",
        "  cooldown: primary rate_limited for 5000ms",
      ].join("\n"),
    );
    expect(error).toMatchObject({ operator: "toHaveSucceededOn", expected: "primary", actual: "backup/test-model", showDiff: true });
    expect(error.trace).toBe(traceOf(completion));
  });

  it("phrases every matcher failure consistently", async () => {
    const completion = await fallbackCompletion();
    const routes = expectRoutes(completion);
    expect(headline(() => routes.toHaveAttempted(["backup"]))).toBe(
      "toHaveAttempted failed: expected [backup] but got [primary/test-model, backup/test-model]",
    );
    expect(headline(() => routes.toHaveAttemptedTimes("primary", 2))).toBe(
      "toHaveAttemptedTimes failed: expected primary attempted 2 time(s) but got primary attempted 1 time(s)",
    );
    expect(headline(() => routes.toHaveSkipped("primary", "cooldown"))).toBe(
      "toHaveSkipped failed: expected primary skipped (cooldown) but got no skips",
    );
    expect(headline(() => routes.toHaveFailedWith("backup", "timeout"))).toBe(
      "toHaveFailedWith failed: expected backup failed with timeout but got [primary/test-model: rate_limited]",
    );
    expect(headline(() => routes.toHaveSetCooldown("primary", { forMs: 1 }))).toBe(
      "toHaveSetCooldown failed: expected a cooldown for primary of 1ms but got [primary rate_limited 5000ms]",
    );
    expect(headline(() => routes.toHaveExhaustedRoutes())).toBe(
      "toHaveExhaustedRoutes failed: expected routes_exhausted but got call succeeded",
    );
    expect(headline(() => routes.not.toHaveSucceededOn("backup"))).toBe(
      "not.toHaveSucceededOn failed: expected not success on backup but got success on backup/test-model",
    );
  });

  it("reads RoutesExhaustedError from an untraced Router and attempt arrays", async () => {
    const plain = createRouter({ providers: [scriptedProvider("primary", [fail.unavailable()]), scriptedProvider("backup", [fail.timeout()])] });
    const error = await plain.complete(ask).catch((caught: unknown) => caught);
    const routes = expectRoutes(error).toHaveExhaustedRoutes().toHaveFailedWith("backup", "timeout").toHaveAttempted(["primary", "backup"]);
    expect(formatTrace(routes.trace)).toBe(
      [
        "attempt list (failed: routes_exhausted)",
        "  1. primary/test-model    failed     provider_unavailable (attempt 1)",
        "  2. backup/test-model     failed     timeout (attempt 2)",
      ].join("\n"),
    );
    expectRoutes([
      { route: primaryRoute, outcome: "skipped", reason: "budget" },
      { route: backupRoute, outcome: "succeeded", attempt: 1 },
    ])
      .toHaveSkipped("primary", "budget")
      .toHaveSucceededOn("backup/test-model")
      .not.toHaveSkipped("primary", "cooldown");
  });

  it("refuses unknown values and overlapping calls with guidance", async () => {
    expect(failure(() => expectRoutes({ text: "hi" })).message).toBe(
      "no attempt trace recorded for this value; use createTestRouter() or traceRouter()",
    );
    const router = setup(scriptedProvider("primary", [reply.text("a"), reply.text("b")]));
    const [first] = await Promise.all([router.complete(ask), router.complete(ask)]);
    expect(failure(() => expectRoutes(first)).message).toContain("overlapped other router calls");
  });

  it("names streams left open by manual next() when a later call is flagged concurrent", async () => {
    const router = setup(scriptedProvider("primary", [reply.stream(["a", "b"]), reply.text("later")]));
    await router.stream(ask)[Symbol.asyncIterator]().next();
    const completion = await router.complete(ask);
    const message = failure(() => expectRoutes(completion)).message;
    expect(message).toBe(
      "call #2 complete overlapped other router calls (#1 stream [still open]), so its attempts cannot be attributed. " +
        "A traced call stays open until it settles: drain #1 stream (e.g. with collectStream) or call return() on its iterator " +
        "before starting the next call. Await router calls sequentially, or assert on scriptedProvider(...).calls or " +
        "RoutesExhaustedError.attempts instead.",
    );
  });

  it("names the asserted stream itself as still open when it overlapped a later call", async () => {
    const router = setup(scriptedProvider("primary", [reply.stream(["a", "b"]), reply.text("later")]));
    const stream = router.stream(ask);
    await stream[Symbol.asyncIterator]().next();
    await router.complete(ask);
    expect(failure(() => expectRoutes(stream)).message).toBe(
      "call #1 stream [still open] overlapped other router calls (#2 complete), so its attempts cannot be attributed. " +
        "A traced call stays open until it settles: drain #1 stream (e.g. with collectStream) or call return() on its iterator " +
        "before starting the next call. Await router calls sequentially, or assert on scriptedProvider(...).calls or " +
        "RoutesExhaustedError.attempts instead.",
    );
  });

  it("refuses pending traces so negated matchers cannot pass vacuously", () => {
    const router = setup(scriptedProvider("primary", [reply.text("never read")]));
    const stream = router.stream(ask);
    const error = failure(() => expectRoutes(stream).not.toHaveAttempted(["primary"]));
    expect(error.message).toBe(
      "call #1 stream is still pending, so its attempts are incomplete. Consume the stream (e.g. collectStream) or await the call before asserting.",
    );
    expect(error).toMatchObject({ operator: "expectRoutes", actual: "pending" });
  });

  it("refuses empty attempt lists but accepts a RoutesExhaustedError without attempts", () => {
    expect(failure(() => expectRoutes([]).toHaveAttempted([])).message).toContain("empty attempt list");
    expectRoutes(new RoutesExhaustedError([])).toHaveExhaustedRoutes().toHaveAttempted([]);
  });

  it("refuses toHaveExhaustedRoutes on plain attempt lists, which carry no call outcome", () => {
    const routes = expectRoutes([{ route: primaryRoute, outcome: "failed", code: "timeout" }]).toHaveFailedWith("primary", "timeout");
    expect(formatTrace(routes.trace).split("\n")[0]).toBe("attempt list (failed)");
    expect(headline(() => routes.toHaveExhaustedRoutes())).toBe(
      "toHaveExhaustedRoutes failed: an attempt list carries no call outcome; pass the thrown RoutesExhaustedError (or a traced call's result) instead",
    );
  });

  it("refuses cooldown matchers on traces built without a recorder", async () => {
    const plain = createRouter({
      providers: [scriptedProvider("primary", [fail.rateLimited()]), scriptedProvider("backup", [fail.timeout()])],
      clock: testClock(),
    });
    const exhausted = await plain.complete(ask).catch((caught: unknown) => caught);
    expect(exhausted).toBeInstanceOf(RoutesExhaustedError);
    const routes = expectRoutes(exhausted).toHaveFailedWith("primary", "rate_limited");
    expect(headline(() => routes.not.toHaveSetCooldown("primary"))).toBe(
      "not.toHaveSetCooldown failed: a RoutesExhaustedError from an untraced Router carries no cooldowns; " +
        "build the Router with traceRouter() or createTestRouter() to assert on cooldowns",
    );
    expect(failure(() => routes.toHaveSetCooldown("primary"))).toMatchObject({ operator: "toHaveSetCooldown", actual: "exhausted-error" });
    const list = expectRoutes([{ route: primaryRoute, outcome: "failed", code: "rate_limited" }]);
    expect(headline(() => list.not.toHaveSetCooldown("primary"))).toContain("an attempt list carries no cooldowns");
  });

  it("collapses same-route retries in toHaveAttempted and counts them in toHaveAttemptedTimes", async () => {
    const clock = testClock();
    const recorder = attemptRecorder({ now: clock.now });
    const router = traceRouter(
      createRouter({
        providers: [scriptedProvider("primary", [fail.unavailable(), reply.text("ok")]), scriptedProvider("backup", [reply.text("unused")])],
        clock,
        hooks: recorder.hooks,
        policy: { cooldownOn: [], retry: { maxRetries: 1, baseDelayMs: 10, maxDelayMs: 10 } },
      }),
      recorder,
    );
    expectRoutes(await router.complete(ask))
      .toHaveAttempted(["primary"])
      .toHaveAttemptedTimes("primary", 2)
      .toHaveAttemptedTimes("backup", 0)
      .toHaveFailedWith("primary", "provider_unavailable")
      .toHaveSucceededOn("primary")
      .not.toHaveSetCooldown("primary");
  });

  it("validates matchers and counts", async () => {
    const routes = expectRoutes(await fallbackCompletion());
    expect(() => routes.toHaveAttempted(["/model"])).toThrow(TypeError);
    expect(() => routes.toHaveSucceededOn("primary/")).toThrow(TypeError);
    expect(() => routes.toHaveAttemptedTimes("primary", -1)).toThrow(RangeError);
  });
});

import { afterEach, describe, expect, it, vi } from "vitest";

import {
  createRouter,
  custom,
  PelenError,
  memoryCooldownStore,
  openai,
  RoutesExhaustedError,
} from "../../../src/ai/index.js";
import type { CooldownStore, RouterEvent } from "../../../src/ai/types.js";
import { createRecordingFetch } from "../helpers/fetch.js";
import { fakeTransport } from "../helpers/fake-transport.js";
import type { FakeCompletionStep, FakeTransport } from "../helpers/fake-transport.js";
import {
  captureRejection,
  failingCooldownStore,
  installCleanCredentialEnv,
  providerFor,
} from "../helpers/router.js";
import {
  TEST_EPOCH_MS,
  createTestRouter,
  expectRoutes,
  fail,
  inspectableCooldownStore,
  reply,
  scriptedProvider,
  testClock,
} from "../../../src/testing/index.js";

const REQUEST = { messages: [{ role: "user" as const, content: "hello" }] };
const capture = captureRejection;
const failingStore = failingCooldownStore;

installCleanCredentialEnv();

afterEach(() => {
  vi.useRealTimers();
});

function pair(
  primaryCompletions: readonly FakeCompletionStep[],
  secondaryCompletions: readonly FakeCompletionStep[] = [{ text: "unused" }],
  routerOptions: Omit<Parameters<typeof createRouter>[0], "providers"> = {},
): { router: ReturnType<typeof createRouter>; primary: FakeTransport; secondary: FakeTransport } {
  const primary = fakeTransport({ completions: primaryCompletions });
  const secondary = fakeTransport({ completions: secondaryCompletions });
  const router = createRouter({
    providers: [providerFor("primary", primary), providerFor("secondary", secondary)],
    ...routerOptions,
  });
  return { router, primary, secondary };
}

describe("router.complete", () => {
  it("performs a single attempt against the primary route on success", async () => {
    const { router, primary, secondary } = pair([{ text: "primary-ok" }], [{ text: "secondary-ok" }]);

    const completion = await router.complete(REQUEST);

    expect(completion.route).toEqual({ provider: "primary", model: "primary-default" });
    expect(completion.text).toBe("primary-ok");
    expect(primary.completionRequests).toHaveLength(1);
    expect(secondary.completionRequests).toHaveLength(0);
  });

  it("skips an unconfigured provider and selects the next eligible provider", async () => {
    const secondary = fakeTransport({ completions: [{ text: "fallback-ok" }] });
    const router = createRouter({
      providers: [
        openai({ id: "cloud", defaultModel: "gpt-test" }),
        providerFor("secondary", secondary),
      ],
    });

    const completion = await router.complete(REQUEST);

    expect(completion.route).toEqual({ provider: "secondary", model: "secondary-default" });
    expect(completion.text).toBe("fallback-ok");
    expect(secondary.completionRequests).toHaveLength(1);
  });

  it("throws auth for a pinned unconfigured provider without falling back", async () => {
    const secondary = fakeTransport({ completions: [{ text: "unused" }] });
    const router = createRouter({
      providers: [
        openai({ id: "cloud", defaultModel: "gpt-test" }),
        providerFor("secondary", secondary),
      ],
    });

    const error = await capture(router.complete({ ...REQUEST, provider: "cloud" }));

    expect(error).toBeInstanceOf(PelenError);
    expect((error as PelenError).code).toBe("auth");
    expect(secondary.completionRequests).toHaveLength(0);
  });

  it("skips a provider with an active cooldown", async () => {
    const clock = testClock();
    const t = createTestRouter({
      clock,
      cooldowns: inspectableCooldownStore({
        now: clock.now,
        seed: [{ key: "primary", provider: "primary", until: TEST_EPOCH_MS + 60_000, reason: "rate_limited" }],
      }),
      providers: [scriptedProvider("primary", [reply.text("unused")]), scriptedProvider("secondary", [reply.text("secondary-ok")])],
    });

    const completion = await t.router.complete(REQUEST);

    expect(completion.route.provider).toBe("secondary");
    expectRoutes(completion).toHaveSkipped("primary", "cooldown").toHaveAttempted(["secondary"]);
    expect(t.provider("primary").calls).toHaveLength(0);
    expect(t.provider("primary").remaining).toBe(1);
  });

  it("records a rate-limit cooldown honoring retryAfterMs and falls back", async () => {
    const t = createTestRouter({
      providers: [
        scriptedProvider("primary", [fail.rateLimited({ retryAfterMs: 5_000 })]),
        scriptedProvider("secondary", [reply.text("secondary-ok"), reply.text("secondary-ok")]),
      ],
    });

    const completion = await t.router.complete(REQUEST);

    expect(completion.route.provider).toBe("secondary");
    expectRoutes(completion)
      .toHaveFailedWith("primary", "rate_limited")
      .toHaveSetCooldown("primary", { reason: "rate_limited", forMs: 5_000 });
    await expect(t.cooldowns.active()).resolves.toEqual([
      { key: "primary", provider: "primary", until: TEST_EPOCH_MS + 5_000, reason: "rate_limited" },
    ]);

    expectRoutes(await t.router.complete(REQUEST)).toHaveSkipped("primary", "cooldown").toHaveSucceededOn("secondary");
    expect(t.provider("primary").calls).toHaveLength(1);
    expect(t.provider("secondary").calls).toHaveLength(2);
    t.verify();
  });

  it("clamps provider retry hints to maxCooldownMs", async () => {
    const t = createTestRouter({
      providers: [
        scriptedProvider("primary", [fail.rateLimited({ retryAfterMs: 86_400_000 })]),
        scriptedProvider("secondary", [reply.text("secondary-ok")]),
      ],
      policy: { maxCooldownMs: 1_000 },
    });

    expectRoutes(await t.router.complete(REQUEST)).toHaveSetCooldown("primary", { reason: "rate_limited", forMs: 1_000 });
    expect(t.cooldowns.writes.map((entry) => entry.until)).toEqual([TEST_EPOCH_MS + 1_000]);
    t.verify();
  });

  it("uses the default cooldown for provider_unavailable and falls back", async () => {
    const t = createTestRouter({
      providers: [scriptedProvider("primary", [fail.unavailable()]), scriptedProvider("secondary", [reply.text("secondary-ok")])],
      policy: { defaultCooldownMs: 2_000 },
    });

    const completion = await t.router.complete(REQUEST);

    expect(completion.route.provider).toBe("secondary");
    expectRoutes(completion).toHaveSetCooldown("primary", { reason: "provider_unavailable", forMs: 2_000 });
    expect(t.cooldowns.writes).toEqual([
      { key: "primary", provider: "primary", until: TEST_EPOCH_MS + 2_000, reason: "provider_unavailable" },
    ]);
    t.verify();
  });

  it("falls back on a timeout while the global deadline has remaining budget", async () => {
    const cooldowns = memoryCooldownStore();
    const { router, primary } = pair(
      [{ error: new PelenError("timeout") }],
      [{ text: "secondary-ok" }],
      { cooldowns },
    );

    const completion = await router.complete(REQUEST);

    expect(completion.route.provider).toBe("secondary");
    expect(primary.completionRequests).toHaveLength(1);
    expect(await cooldowns.list()).toHaveLength(0);
  });

  it("uses a shorter provider timeout without resetting the global deadline", async () => {
    vi.useFakeTimers();
    const primary = fakeTransport({ completions: [{ type: "wait-for-abort" }] });
    const secondary = fakeTransport({ completions: [{ type: "wait-for-abort" }] });
    const router = createRouter({
      providers: [
        custom({ id: "primary", defaultModel: "primary-default", transport: primary, timeoutMs: 20 }),
        providerFor("secondary", secondary),
      ],
      timeoutMs: 50,
    });
    const pending = router.complete(REQUEST);
    const rejection = expect(pending).rejects.toMatchObject({ code: "timeout" });
    await vi.advanceTimersByTimeAsync(20);
    expect(secondary.completionRequests).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(30);
    await rejection;
    expect(primary.completionRequests[0]?.signal.aborted).toBe(true);
    expect(secondary.completionRequests[0]?.signal.aborted).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("cancels retry backoff on caller abort without another generation", async () => {
    vi.useFakeTimers();
    const caller = new AbortController();
    const { router, primary, secondary } = pair(
      [{ error: new PelenError("timeout") }],
      [{ text: "unused" }],
      { policy: { retry: { maxRetries: 2, baseDelayMs: 100, maxDelayMs: 100 } } },
    );
    const pending = router.complete({ ...REQUEST, signal: caller.signal });
    const rejection = expect(pending).rejects.toMatchObject({ code: "aborted" });
    await vi.advanceTimersByTimeAsync(10);
    expect(primary.completionRequests).toHaveLength(1);
    caller.abort();
    await rejection;
    expect(primary.completionRequests).toHaveLength(1);
    expect(secondary.completionRequests).toHaveLength(0);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("does not fall back when an explicitly pinned provider is cooling down", async () => {
    const clock = testClock();
    const cooldowns = inspectableCooldownStore({
      now: clock.now,
      seed: [{ key: "primary", provider: "primary", until: TEST_EPOCH_MS + 60_000, reason: "rate_limited" }],
    });
    const { router, primary, secondary } = pair([], [{ text: "unused" }], { cooldowns, clock });
    const error = await capture(router.complete({ ...REQUEST, provider: "primary" }));
    expect(error).toBeInstanceOf(RoutesExhaustedError);
    expect((error as RoutesExhaustedError).attempts).toEqual([
      { route: { provider: "primary", model: "primary-default" }, outcome: "skipped", reason: "cooldown" },
    ]);
    expect(primary.requests).toHaveLength(0);
    expect(secondary.requests).toHaveLength(0);
  });

  it("does not fall back once the global deadline is exhausted", async () => {
    vi.useFakeTimers();

    const { router, secondary } = pair(
      [{ type: "wait-for-abort" }],
      [{ text: "unused" }],
      { timeoutMs: 25 },
    );

    const pending = router.complete(REQUEST);
    const rejection = expect(pending).rejects.toMatchObject({ code: "timeout" });

    await vi.advanceTimersByTimeAsync(25);
    await rejection;

    expect(secondary.completionRequests).toHaveLength(0);
  });

  it.each([
    "policy",
    "invalid_request",
    "aborted",
    "model_not_allowed",
  ] as const)("never falls back on a %s failure", async (code) => {
    const { router, primary, secondary } = pair([{ error: new PelenError(code) }]);

    const error = await capture(router.complete(REQUEST));

    expect(error).toBeInstanceOf(PelenError);
    expect((error as PelenError).code).toBe(code);
    expect(primary.completionRequests).toHaveLength(1);
    expect(secondary.completionRequests).toHaveLength(0);
  });

  it("falls back on auth for unpinned ladders without writing a cooldown or retrying", async () => {
    const cooldowns = memoryCooldownStore();
    const events: RouterEvent[] = [];
    const fallbacks: unknown[] = [];
    const { router, primary, secondary } = pair(
      [{ error: new PelenError("auth", { status: 403 }) }],
      [{ text: "fallback-ok" }],
      {
        cooldowns,
        policy: { retry: { maxRetries: 2, baseDelayMs: 0, maxDelayMs: 0 } },
        hooks: {
          onEvent: (event) => events.push(event),
          onFallback: (event) => fallbacks.push(event),
        },
      },
    );

    const completion = await router.complete(REQUEST);

    expect(completion.text).toBe("fallback-ok");
    expect(completion.route.provider).toBe("secondary");
    expect(primary.completionRequests).toHaveLength(1);
    expect(secondary.completionRequests).toHaveLength(1);
    expect(await cooldowns.list()).toEqual([]);
    expect(events).toContainEqual({
      type: "attempt-failed",
      route: { provider: "primary", model: "primary-default" },
      code: "auth",
    });
    expect(fallbacks).toContainEqual({
      from: { provider: "primary", model: "primary-default" },
      to: { provider: "secondary", model: "secondary-default" },
      reason: "auth",
    });
  });

  it("keeps auth terminal on Pinned Routes and preserves status and hint", async () => {
    const { router, secondary } = pair([
      { error: new PelenError("auth", { status: 403, hint: "Set PRIMARY_API_KEY." }) },
      { error: new PelenError("auth", { status: 401, hint: "Set PRIMARY_API_KEY." }) },
    ]);

    const pinnedProvider = await capture(router.complete({ ...REQUEST, provider: "primary" }));
    expect(pinnedProvider).toBeInstanceOf(PelenError);
    expect(pinnedProvider).toMatchObject({
      code: "auth",
      status: 403,
      hint: "Set PRIMARY_API_KEY.",
      route: { provider: "primary", model: "primary-default" },
    });

    const pinnedFlag = await capture(router.complete({ ...REQUEST, fallback: false }));
    expect(pinnedFlag).toBeInstanceOf(PelenError);
    expect(pinnedFlag).toMatchObject({
      code: "auth",
      status: 401,
      hint: "Set PRIMARY_API_KEY.",
      route: { provider: "primary", model: "primary-default" },
    });
    expect(secondary.completionRequests).toHaveLength(0);
  });

  it("falls back on auth when fallback: true unpins a provider choice", async () => {
    const { router } = pair(
      [{ error: new PelenError("auth", { status: 403 }) }],
      [{ text: "secondary-ok" }],
    );

    const completion = await router.complete({ ...REQUEST, provider: "primary", fallback: true });

    expect(completion.text).toBe("secondary-ok");
    expect(completion.route.provider).toBe("secondary");
  });

  it("honors explicit policy.fallbackOn omitting auth on unpinned ladders", async () => {
    const { router, secondary } = pair(
      [{ error: new PelenError("auth", { status: 403 }) }],
      [{ text: "unused" }],
      { policy: { fallbackOn: ["rate_limited", "provider_unavailable", "timeout"] } },
    );

    const error = await capture(router.complete(REQUEST));

    expect(error).toBeInstanceOf(PelenError);
    expect((error as PelenError).code).toBe("auth");
    expect(secondary.completionRequests).toHaveLength(0);
  });

  it("throws RoutesExhaustedError when all unpinned routes fail with auth", async () => {
    const { router } = pair(
      [{ error: new PelenError("auth", { status: 403 }) }],
      [{ error: new PelenError("auth", { status: 401 }) }],
    );

    const error = await capture(router.complete(REQUEST));

    expect(error).toBeInstanceOf(RoutesExhaustedError);
    expect((error as RoutesExhaustedError).attempts).toEqual([
      { route: { provider: "primary", model: "primary-default" }, outcome: "failed", code: "auth" },
      { route: { provider: "secondary", model: "secondary-default" }, outcome: "failed", code: "auth" },
    ]);
  });

  it("falls back on auth for unpinned completeObject requests", async () => {
    const { router, primary, secondary } = pair(
      [{ error: new PelenError("auth", { status: 403 }) }],
      [{ text: '{"ok":true}' }],
    );

    const result = await router.completeObject({
      ...REQUEST,
      schema: {
        name: "status",
        jsonSchema: { type: "object", properties: { ok: { type: "boolean" } }, required: ["ok"] },
        validate(value) {
          if (typeof value === "object" && value !== null && (value as { ok?: unknown }).ok === true) {
            return { ok: true };
          }
          throw new Error("expected { ok: true }");
        },
      },
    });

    expect(result.value).toEqual({ ok: true });
    expect(result.completion.route.provider).toBe("secondary");
    expect(primary.completionRequests).toHaveLength(1);
    expect(secondary.completionRequests).toHaveLength(1);
  });

  it("throws RoutesExhaustedError with ordered sanitized attempts", async () => {
    const { router } = pair(
      [{ error: new PelenError("rate_limited") }],
      [{ error: new PelenError("rate_limited") }],
    );

    const error = await capture(router.complete(REQUEST));

    expect(error).toBeInstanceOf(RoutesExhaustedError);
    const exhausted = error as RoutesExhaustedError;
    expect(exhausted.code).toBe("routes_exhausted");
    expect(exhausted.attempts.map((attempt) => attempt.outcome)).toEqual(["failed", "failed"]);
    expect(exhausted.attempts.map((attempt) => attempt.route.provider)).toEqual([
      "primary",
      "secondary",
    ]);
    expect(exhausted.attempts.map((attempt) => ("code" in attempt ? attempt.code : undefined))).toEqual(
      ["rate_limited", "rate_limited"],
    );
    expect(JSON.stringify(exhausted.attempts)).not.toContain("authorization");
  });

  it("retries retryable failures up to the configured retry budget", async () => {
    const t = createTestRouter({
      providers: [
        scriptedProvider("primary", [fail.timeout(), fail.timeout(), reply.text("retry-ok")]),
        scriptedProvider("secondary", [reply.text("unused")]),
      ],
      policy: { retry: { maxRetries: 2, baseDelayMs: 1, maxDelayMs: 2 } },
    });

    const completion = await t.router.complete(REQUEST);

    expect(completion.route.provider).toBe("primary");
    expect(completion.text).toBe("retry-ok");
    expectRoutes(completion).toHaveAttempted(["primary"]).toHaveAttemptedTimes("primary", 3).toHaveSucceededOn("primary");
    expect(t.provider("primary").calls).toHaveLength(3);
    expect(t.clock.sleeps).toEqual([1, 2]);
    expect(t.provider("secondary").calls).toHaveLength(0);
  });

  it("never retries a quota-limited route while its cooldown is active", async () => {
    const { router, primary, secondary } = pair(
      [{ error: new PelenError("rate_limited", { retryAfterMs: 60_000 }) }],
      [{ text: "secondary-ok" }],
      { policy: { retry: { maxRetries: 2, baseDelayMs: 1, maxDelayMs: 2 } } },
    );

    const completion = await router.complete(REQUEST);

    expect(completion.route.provider).toBe("secondary");
    expect(primary.completionRequests).toHaveLength(1);
    expect(secondary.completionRequests).toHaveLength(1);
  });

  it("limits generation attempts to the configured maxAttempts", async () => {
    const primary = fakeTransport({ completions: [{ error: new PelenError("rate_limited") }] });
    const secondary = fakeTransport({ completions: [{ error: new PelenError("rate_limited") }] });
    const tertiary = fakeTransport({ completions: [{ text: "unused" }] });
    const router = createRouter({
      providers: [
        providerFor("primary", primary),
        providerFor("secondary", secondary),
        providerFor("tertiary", tertiary),
      ],
      policy: { maxAttempts: 2 },
    });

    const error = await capture(router.complete(REQUEST));

    expect(error).toBeInstanceOf(RoutesExhaustedError);
    const exhausted = error as RoutesExhaustedError;
    expect(exhausted.attempts.filter((attempt) => attempt.outcome === "failed")).toHaveLength(2);
    expect(tertiary.completionRequests).toHaveLength(0);
  });

  it("shares a custom quota scope across related routes", async () => {
    const primary = fakeTransport({ completions: [{ error: new PelenError("rate_limited") }] });
    const secondary = fakeTransport({ completions: [{ text: "unused" }] });
    const router = createRouter({
      providers: [
        providerFor("primary", primary, { quotaScope: () => "shared" }),
        providerFor("secondary", secondary, { quotaScope: () => "shared" }),
      ],
    });

    const error = await capture(router.complete(REQUEST));

    expect(error).toBeInstanceOf(RoutesExhaustedError);
    const exhausted = error as RoutesExhaustedError;
    expect(secondary.completionRequests).toHaveLength(0);
    expect(exhausted.attempts).toContainEqual({
      route: { provider: "secondary", model: "secondary-default" },
      outcome: "skipped",
      reason: "cooldown",
    });
  });

  it("emits cooldown-store-error and keeps process-local cooldown protection", async () => {
    const events: RouterEvent[] = [];
    const { router, primary, secondary } = pair(
      [{ error: new PelenError("rate_limited") }],
      [{ text: "secondary-ok" }, { text: "secondary-ok" }],
      { cooldowns: failingStore(), hooks: { onEvent: (event) => events.push(event) } },
    );

    const first = await router.complete(REQUEST);
    const second = await router.complete(REQUEST);

    expect(first.route.provider).toBe("secondary");
    expect(second.route.provider).toBe("secondary");
    expect(primary.completionRequests).toHaveLength(1);
    expect(secondary.completionRequests).toHaveLength(2);
    expect(events.some((event) => event.type === "cooldown-store-error")).toBe(true);
  });

  it("applies header precedence and strips reserved request headers", async () => {
    const primary = fakeTransport({ completions: [{ text: "ok" }] });
    const router = createRouter({
      providers: [
        providerFor("primary", primary, {
          headers: { "x-default": "provider", "x-provider": "provider" },
        }),
      ],
      headers: { "x-default": "router", "x-router": "router" },
    });

    await router.complete({
      ...REQUEST,
      headers: {
        "x-default": "request",
        "x-request": "request",
        authorization: "Bearer request-evil",
        "x-api-key": "request-evil",
      },
    });

    const headers = primary.completionRequests[0]?.headers;
    expect(headers).toMatchObject({
      "x-default": "request",
      "x-provider": "provider",
      "x-request": "request",
      "x-router": "router",
    });
    expect(headers?.authorization).toBeUndefined();
    expect(headers?.["x-api-key"]).toBeUndefined();
  });

  it("never carries auth or session headers across fallback attempts", async () => {
    const recording = createRecordingFetch([
      {
        status: 429,
        headers: { "retry-after": "1" },
        json: { error: { message: "slow down", type: "rate_limit_error" } },
      },
    ]);
    const secondary = fakeTransport({ completions: [{ text: "secondary-ok" }] });
    const router = createRouter({
      providers: [
        openai({
          id: "primary",
          defaultModel: "gpt-test",
          apiKey: "primary-secret",
          fetch: recording.fetch,
        }),
        providerFor("secondary", secondary),
      ],
    });

    const completion = await router.complete({
      ...REQUEST,
      headers: { authorization: "Bearer request-evil", "x-opencode-session": "request-session" },
    });

    expect(completion.route.provider).toBe("secondary");
    expect(recording.requests[0]?.headers["authorization"]).toBe("Bearer primary-secret");
    expect(recording.requests[0]?.headers["authorization"]).not.toContain("request-evil");

    const fallbackHeaders = secondary.completionRequests[0]?.headers;
    expect(fallbackHeaders?.authorization).toBeUndefined();
    expect(fallbackHeaders?.["x-api-key"]).toBeUndefined();
    expect(fallbackHeaders?.["x-opencode-session"]).toBeUndefined();
    expect(JSON.stringify(fallbackHeaders)).not.toContain("primary-secret");
  });

  it("does not write a cooldown or emit cooldown-set when cooldown duration is zero", async () => {
    const baseStore = memoryCooldownStore();
    const setSpy = vi.fn(baseStore.set);
    const spyStore: CooldownStore = {
      get: baseStore.get,
      set: setSpy,
      list: baseStore.list,
    };
    const events: RouterEvent[] = [];
    const { router } = pair(
      [
        { error: new PelenError("rate_limited", { retryAfterMs: 0 }) },
        { error: new PelenError("provider_unavailable") },
      ],
      [{ text: "secondary-1" }, { text: "secondary-2" }],
      {
        cooldowns: spyStore,
        policy: { defaultCooldownMs: 0 },
        hooks: { onEvent: (event) => events.push(event) },
      },
    );

    const first = await router.complete(REQUEST);
    const second = await router.complete(REQUEST);

    expect(first.text).toBe("secondary-1");
    expect(second.text).toBe("secondary-2");
    expect(setSpy).not.toHaveBeenCalled();
    expect(events.some((event) => event.type === "cooldown-set")).toBe(false);
  });

  it("does not fall back when fallback is false with no provider or model override", async () => {
    const { router, primary, secondary } = pair([{ error: new PelenError("rate_limited") }]);

    const error = await capture(router.complete({ ...REQUEST, fallback: false }));

    expect(error).toBeInstanceOf(RoutesExhaustedError);
    expect(primary.completionRequests).toHaveLength(1);
    expect(secondary.completionRequests).toHaveLength(0);
  });

  it("throws auth without falling back when primary is unconfigured and fallback is false", async () => {
    const secondary = fakeTransport({ completions: [{ text: "unused" }] });
    const router = createRouter({
      providers: [
        openai({ id: "cloud", defaultModel: "gpt-test" }),
        providerFor("secondary", secondary),
      ],
    });

    const error = await capture(router.complete({ ...REQUEST, fallback: false }));

    expect(error).toBeInstanceOf(PelenError);
    expect((error as PelenError).code).toBe("auth");
    expect(secondary.completionRequests).toHaveLength(0);
  });

  it("uses the edited request ladder order and selected models", async () => {
    const alpha = fakeTransport({ completions: [{ text: "alpha-ok" }] });
    const beta = fakeTransport({ completions: [{ text: "beta-ok" }] });
    const router = createRouter({
      providers: [providerFor("alpha", alpha), providerFor("beta", beta)],
    });

    const completion = await router.complete({
      ...REQUEST,
      ladder: [
        { provider: "beta", model: "vendor/fast" },
        { provider: "alpha", model: "alpha-new" },
      ],
    });

    expect(completion.route).toEqual({ provider: "beta", model: "vendor/fast" });
    expect(completion.text).toBe("beta-ok");
    expect(beta.completionRequests).toHaveLength(1);
    expect(beta.completionRequests[0]?.route).toEqual({ provider: "beta", model: "vendor/fast" });
    expect(alpha.completionRequests).toHaveLength(0);
  });

  it("falls over to the edited second route on a fallback-eligible failure", async () => {
    const alpha = fakeTransport({ completions: [{ error: new PelenError("rate_limited") }] });
    const beta = fakeTransport({ completions: [{ text: "beta-ok" }] });
    const router = createRouter({
      providers: [providerFor("alpha", alpha), providerFor("beta", beta)],
    });

    const completion = await router.complete({
      ...REQUEST,
      ladder: [
        { provider: "alpha", model: "alpha-legacy" },
        { provider: "beta", model: "vendor/fast" },
      ],
    });

    expect(completion.route).toEqual({ provider: "beta", model: "vendor/fast" });
    expect(completion.text).toBe("beta-ok");
    expect(alpha.completionRequests[0]?.route).toEqual({ provider: "alpha", model: "alpha-legacy" });
    expect(beta.completionRequests).toHaveLength(1);
    expect(beta.completionRequests[0]?.route).toEqual({ provider: "beta", model: "vendor/fast" });
  });

  it("rejects an invalid request ladder with invalid_request and no upstream attempts", async () => {
    const { router, primary, secondary } = pair([{ text: "unused" }]);

    const error = await capture(router.complete({ ...REQUEST, ladder: [] }));

    expect(error).toBeInstanceOf(PelenError);
    expect((error as PelenError).code).toBe("invalid_request");
    expect(primary.requests).toHaveLength(0);
    expect(secondary.requests).toHaveLength(0);
  });
});

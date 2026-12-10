import { describe, expect, it } from "vitest";

import { createRouter, custom, memoryCooldownStore, pelen, PelenError } from "../../../src/ai/index.js";
import type { Clock, Cooldown, CooldownStore, RouterEvent, UsageLedger, UsageRecord } from "../../../src/ai/index.js";
import { createRuntimeProvider } from "../../../src/ai/providers/index.js";
import { buildStatus, routeCooldowns } from "../../../src/ai/status.js";
import { fakeTransport } from "../helpers/fake-transport.js";

const REQUEST = { messages: [{ role: "user" as const, content: "hello" }] };
const START = 1_000_000;

function manualClock(start = START) {
  let current = start;
  const sleeps: number[] = [];
  return {
    sleeps,
    now: (): number => current,
    advance(ms: number): void {
      current += ms;
    },
    async sleep(ms: number): Promise<void> {
      sleeps.push(ms);
      current += ms;
    },
  };
}

describe("Router clock seam", () => {
  it("expires router cooldowns on the injected clock instead of wall time", async () => {
    const clock = manualClock();
    const primary = fakeTransport({
      completions: [{ error: new PelenError("rate_limited", { retryAfterMs: 30_000 }) }, { text: "primary-back" }],
    });
    const secondary = fakeTransport({ completions: [{ text: "s1" }, { text: "s2" }] });
    const router = createRouter({
      providers: [
        custom({ id: "primary", defaultModel: "m", transport: primary }),
        custom({ id: "secondary", defaultModel: "m", transport: secondary }),
      ],
      clock,
    });

    expect((await router.complete(REQUEST)).route.provider).toBe("secondary");
    clock.advance(29_999);
    expect((await router.complete(REQUEST)).text).toBe("s2");
    expect(primary.completionRequests).toHaveLength(1);
    clock.advance(1);
    expect((await router.complete(REQUEST)).text).toBe("primary-back");
  });

  it("writes Cooldown.until from clock.now() and lets memoryCooldownStore share the clock", async () => {
    const clock = manualClock();
    const cooldowns = memoryCooldownStore({ now: clock.now });
    const router = createRouter({
      providers: [
        custom({ id: "primary", defaultModel: "m", transport: fakeTransport({ completions: [{ error: new PelenError("provider_unavailable") }] }) }),
        custom({ id: "secondary", defaultModel: "m", transport: fakeTransport({ completions: [{ text: "ok" }] }) }),
      ],
      cooldowns,
      clock,
      policy: { defaultCooldownMs: 2_000 },
    });

    await router.complete(REQUEST);
    expect(await cooldowns.list()).toEqual([
      { key: "primary", provider: "primary", until: START + 2_000, reason: "provider_unavailable" },
    ]);
    clock.advance(2_000);
    expect(await cooldowns.list()).toEqual([]);
  });

  it("filters router.status() cooldowns with the injected clock", async () => {
    const clock = manualClock();
    const router = createRouter({
      providers: [
        custom({ id: "primary", defaultModel: "m", transport: fakeTransport({ completions: [{ error: new PelenError("rate_limited", { retryAfterMs: 5_000 }) }] }) }),
        custom({ id: "secondary", defaultModel: "m", transport: fakeTransport({ completions: [{ text: "ok" }] }) }),
      ],
      clock,
    });

    await router.complete(REQUEST);
    const cooling = await router.status();
    expect(cooling.providers.find((entry) => entry.provider === "primary")?.cooldowns).toEqual([
      { key: "primary", provider: "primary", until: START + 5_000, reason: "rate_limited" },
    ]);
    clock.advance(5_000);
    const recovered = await router.status();
    expect(recovered.providers.find((entry) => entry.provider === "primary")?.cooldowns).toEqual([]);
  });

  it("uses telemetry.now in buildStatus and routeCooldowns", async () => {
    const providers = [createRuntimeProvider(custom({ id: "alpha", defaultModel: "m", transport: fakeTransport({}) }))];
    const stale: CooldownStore = {
      async get() {
        return undefined;
      },
      async set() {
        return undefined;
      },
      async list() {
        return [{ key: "alpha", provider: "alpha", until: 2_000, reason: "rate_limited" as const }];
      },
    };

    const live = await buildStatus(providers, stale, {}, undefined, { now: () => 1_999 });
    expect(live.providers[0]?.cooldowns).toHaveLength(1);
    expect(routeCooldowns(live, live.providers[0]!, "m")).toHaveLength(1);
    const expired = await buildStatus(providers, stale, {}, undefined, { now: () => 2_000 });
    expect(expired.providers[0]?.cooldowns).toEqual([]);
    expect(routeCooldowns(expired, expired.providers[0]!, "m")).toEqual([]);
  });

  it("stamps usage records with clock.now()", async () => {
    const clock = manualClock();
    const records: UsageRecord[] = [];
    const usage: UsageLedger = {
      async record(entry) {
        records.push(entry);
      },
      async summary() {
        return { requests: 0, inputTokens: 0, outputTokens: 0, estimatedCostUsd: 0 };
      },
    };
    const router = createRouter({
      providers: [custom({ id: "p", defaultModel: "m", transport: fakeTransport({ completions: [{ text: "ok", usage: { inputTokens: 1, outputTokens: 1 } }] }) })],
      usage,
      clock,
    });

    await router.complete(REQUEST);
    expect(records.map((record) => record.timestamp)).toEqual([START]);
  });

  it("awaits clock.sleep for retry backoff with the request deadline signal", async () => {
    const calls: Array<{ ms: number; signal: AbortSignal }> = [];
    const clock: Clock = {
      now: () => START,
      async sleep(ms, signal) {
        calls.push({ ms, signal });
      },
    };
    const primary = fakeTransport({
      completions: [{ error: new PelenError("timeout") }, { error: new PelenError("timeout") }, { text: "retry-ok" }],
    });
    const router = createRouter({
      providers: [custom({ id: "p", defaultModel: "m", transport: primary })],
      clock,
      policy: { retry: { maxRetries: 2, baseDelayMs: 100, maxDelayMs: 1_000 } },
    });

    await expect(router.complete(REQUEST)).resolves.toMatchObject({ text: "retry-ok" });
    expect(calls.map((call) => call.ms)).toEqual([100, 200]);
    expect(calls[0]?.signal).toBeInstanceOf(AbortSignal);
    expect(primary.completionRequests).toHaveLength(3);
  });

  it("accepts a clock through the fluent builder", async () => {
    const clock = manualClock();
    const cooldowns = memoryCooldownStore({ now: clock.now });
    const router = pelen()
      .use(custom({ id: "primary", defaultModel: "m", transport: fakeTransport({ completions: [{ error: new PelenError("rate_limited", { retryAfterMs: 1_000 }) }] }) }))
      .use(custom({ id: "secondary", defaultModel: "m", transport: fakeTransport({ completions: [{ text: "ok" }] }) }))
      .cooldowns(cooldowns)
      .clock(clock)
      .build();

    await router.complete(REQUEST);
    expect((await cooldowns.list())[0]?.until).toBe(START + 1_000);
  });

  it("reads the clock once when merging cooldown lists so status() never sees undefined entries", async () => {
    let current = START;
    const clock: Clock = { now: () => current++ };
    const boundary: CooldownStore = {
      async get() {
        return undefined;
      },
      async set() {
        return undefined;
      },
      async list() {
        return [{ key: "primary", provider: "primary", until: current + 1, reason: "rate_limited" as const }];
      },
    };
    const router = createRouter({
      providers: [custom({ id: "primary", defaultModel: "m", transport: fakeTransport({}) })],
      cooldowns: boundary,
      clock,
    });

    const status = await router.status();
    const cooldowns = status.providers.flatMap((entry) => entry.cooldowns);
    expect(cooldowns).not.toContain(undefined);
    expect(cooldowns.every((entry) => typeof entry.until === "number")).toBe(true);
  });

  it("skips malformed external cooldown entries in status() and reports one list store error", async () => {
    const clock = manualClock();
    const valid = { key: "primary", provider: "primary", until: START + 5_000, reason: "rate_limited" as const };
    const events: RouterEvent[] = [];
    const boundary: CooldownStore = {
      async get() {
        return undefined;
      },
      async set() {
        return undefined;
      },
      async list() {
        return [undefined, null, valid] as unknown as Cooldown[];
      },
    };
    const router = createRouter({
      providers: [custom({ id: "primary", defaultModel: "m", transport: fakeTransport({}) })],
      cooldowns: boundary,
      clock,
      hooks: { onEvent: (event) => events.push(event) },
    });

    const status = await router.status();
    expect(status.providers.flatMap((entry) => entry.cooldowns)).toEqual([valid]);
    expect(events.filter((event) => event.type === "cooldown-store-error")).toEqual([
      { type: "cooldown-store-error", operation: "list" },
    ]);
  });

  it.each([
    [
      "empty",
      {
        async get() {
          return undefined;
        },
        async set() {
          return undefined;
        },
        async list() {
          return [];
        },
      },
    ],
    [
      "throwing",
      {
        async get(): Promise<undefined> {
          throw new Error("get down");
        },
        async set(): Promise<void> {
          throw new Error("set down");
        },
        async list(): Promise<[]> {
          throw new Error("list down");
        },
      },
    ],
  ] as Array<[string, CooldownStore]>)(
    "expires protected local cooldown memory on the injected clock when the external store is %s",
    async (_label, external) => {
      const clock = manualClock();
      const primary = fakeTransport({
        completions: [{ error: new PelenError("rate_limited", { retryAfterMs: 1_000 }) }, { text: "primary-back" }],
      });
      const secondary = fakeTransport({ completions: [{ text: "s1" }, { text: "s2" }] });
      const router = createRouter({
        providers: [
          custom({ id: "primary", defaultModel: "m", transport: primary }),
          custom({ id: "secondary", defaultModel: "m", transport: secondary }),
        ],
        cooldowns: external,
        clock,
      });

      expect((await router.complete(REQUEST)).text).toBe("s1");
      clock.advance(999);
      expect((await router.complete(REQUEST)).text).toBe("s2");
      expect(primary.completionRequests).toHaveLength(1);
      clock.advance(1);
      expect((await router.complete(REQUEST)).text).toBe("primary-back");
      expect(primary.completionRequests).toHaveLength(2);
    },
  );

  it("rejects with aborted when the caller aborts during a clock.sleep that ignores the signal", async () => {
    let sleeping!: () => void;
    const asleep = new Promise<void>((resolve) => {
      sleeping = resolve;
    });
    const clock: Clock = {
      now: () => START,
      sleep() {
        sleeping();
        return new Promise<void>(() => undefined);
      },
    };
    const router = createRouter({
      providers: [custom({ id: "p", defaultModel: "m", transport: fakeTransport({ completions: [{ error: new PelenError("timeout") }, { text: "never" }] }) })],
      clock,
      policy: { retry: { maxRetries: 1, baseDelayMs: 100, maxDelayMs: 1_000 } },
    });
    const controller = new AbortController();

    const pending = router.complete({ ...REQUEST, signal: controller.signal });
    await asleep;
    controller.abort();
    await expect(pending).rejects.toBeInstanceOf(PelenError);
    await expect(pending).rejects.toMatchObject({ code: "aborted" });
  });

  it.each([
    ["missing now", {}],
    ["non-function now", { now: 5 }],
    ["non-function sleep", { now: () => 0, sleep: "soon" }],
    ["null", null],
  ])("rejects an invalid clock (%s) with a configuration error", (_label, clock) => {
    const providers = [custom({ id: "p", defaultModel: "m", transport: fakeTransport({}) })];
    let caught: unknown;
    try {
      createRouter({ providers, clock: clock as unknown as Clock });
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(PelenError);
    expect(caught).toMatchObject({ code: "configuration" });
  });
});

describe("memoryCooldownStore now option", () => {
  it("decides liveness with the injected time source", async () => {
    let now = 10_000;
    const store = memoryCooldownStore({ now: () => now });
    await store.set({ key: "k", provider: "p", until: 10_500, reason: "timeout" });
    expect(await store.get("k")).toMatchObject({ until: 10_500 });
    now = 10_500;
    expect(await store.get("k")).toBeUndefined();
    expect(await store.list()).toEqual([]);
    expect(() => memoryCooldownStore({ now: 5 as unknown as () => number })).toThrow(TypeError);
  });
});

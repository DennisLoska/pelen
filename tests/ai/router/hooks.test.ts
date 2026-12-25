import { beforeEach, describe, expect, it } from "vitest";

import { createRouter, custom, PelenError, memoryCooldownStore } from "../../../src/ai/index.js";
import type {
  CooldownStore,
  FallbackEvent,
  Route,
  RouterEvent,
  Transport,
} from "../../../src/ai/types.js";
import { fakeTransport } from "../helpers/fake-transport.js";

const REQUEST = { messages: [{ role: "user" as const, content: "hello" }] };

const CREDENTIAL_ENV_KEYS = [
  "ANTHROPIC_API_KEY",
  "OPENAI_API_KEY",
  "OPENCODE_API_KEY",
] as const;

const savedEnv = new Map<string, string | undefined>();

beforeEach(() => {
  savedEnv.clear();
  for (const key of CREDENTIAL_ENV_KEYS) {
    savedEnv.set(key, process.env[key]);
    delete process.env[key];
  }
});

function providerFor(id: string, transport: Transport): ReturnType<typeof custom> {
  return custom({ id, defaultModel: `${id}-default`, transport });
}

function failingStore(): CooldownStore {
  return {
    async get(): Promise<undefined> {
      throw new Error("disk get failed");
    },
    async set(): Promise<void> {
      throw new Error("disk set failed");
    },
    async list() {
      throw new Error("disk list failed");
    },
  };
}

function storeReturning(value: unknown, listed: readonly unknown[] = []): CooldownStore {
  return {
    get: async () => value as never,
    set: async () => undefined,
    list: async () => listed as never,
  };
}

function recordHooks(): {
  events: RouterEvent[];
  fallbacks: FallbackEvent[];
  hooks: { onEvent: (event: RouterEvent) => void; onFallback: (event: FallbackEvent) => void };
} {
  const events: RouterEvent[] = [];
  const fallbacks: FallbackEvent[] = [];
  return {
    events,
    fallbacks,
    hooks: {
      onEvent: (event) => events.push(event),
      onFallback: (event) => fallbacks.push(event),
    },
  };
}

describe("router hooks", () => {
  it("emits attempt, failure, cooldown, fallback, and retry events in order", async () => {
    const primary = fakeTransport({
      completions: [{ error: new PelenError("rate_limited", { retryAfterMs: 1_000 }) }],
    });
    const secondary = fakeTransport({ completions: [{ text: "secondary-ok" }] });
    const recorded = recordHooks();
    const router = createRouter({
      providers: [providerFor("primary", primary), providerFor("secondary", secondary)],
      hooks: recorded.hooks,
    });

    await router.complete(REQUEST);

    expect(recorded.events.map((event) => event.type)).toEqual([
      "attempt-start",
      "attempt-failed",
      "cooldown-set",
      "fallback",
      "attempt-start",
    ]);
    expect(recorded.events[0]).toMatchObject({
      type: "attempt-start",
      route: { provider: "primary", model: "primary-default" },
    });
    expect(recorded.events[1]).toMatchObject({
      type: "attempt-failed",
      route: { provider: "primary", model: "primary-default" },
      code: "rate_limited",
    });
    expect(recorded.events[3]).toMatchObject({
      type: "fallback",
      event: {
        from: { provider: "primary", model: "primary-default" },
        to: { provider: "secondary", model: "secondary-default" },
        reason: "rate_limited",
      },
    });
    expect(recorded.events[4]).toMatchObject({
      type: "attempt-start",
      route: { provider: "secondary", model: "secondary-default" },
    });
  });

  it("emits route-skipped and onFallback when moving past a cooling-down primary", async () => {
    const primary = fakeTransport({ completions: [{ text: "unused" }] });
    const secondary = fakeTransport({ completions: [{ text: "secondary-ok" }] });
    const cooldowns = memoryCooldownStore();
    await cooldowns.set({
      key: "primary",
      provider: "primary",
      until: Date.now() + 60_000,
      reason: "rate_limited",
    });
    const recorded = recordHooks();
    const router = createRouter({
      providers: [providerFor("primary", primary), providerFor("secondary", secondary)],
      cooldowns,
      hooks: recorded.hooks,
    });

    await router.complete(REQUEST);

    expect(recorded.events.map((event) => event.type)).toEqual([
      "route-skipped",
      "fallback",
      "attempt-start",
    ]);
    expect(recorded.events[0]).toMatchObject({
      type: "route-skipped",
      route: { provider: "primary", model: "primary-default" },
      reason: "cooldown",
    });
    expect(recorded.fallbacks).toEqual([
      {
        from: { provider: "primary", model: "primary-default" },
        to: { provider: "secondary", model: "secondary-default" },
        reason: "cooldown",
      },
    ]);
  });

  it("reports the required fallback event shape", async () => {
    const primary = fakeTransport({
      completions: [{ error: new PelenError("provider_unavailable") }],
    });
    const secondary = fakeTransport({ completions: [{ text: "secondary-ok" }] });
    const recorded = recordHooks();
    const router = createRouter({
      providers: [providerFor("primary", primary), providerFor("secondary", secondary)],
      hooks: recorded.hooks,
    });

    await router.complete(REQUEST);

    expect(recorded.fallbacks).toEqual([
      {
        from: { provider: "primary", model: "primary-default" },
        to: { provider: "secondary", model: "secondary-default" },
        reason: "provider_unavailable",
      },
    ]);
  });

  it("emits cooldown-store-error when the persistent store fails", async () => {
    const primary = fakeTransport({ completions: [{ error: new PelenError("rate_limited") }] });
    const secondary = fakeTransport({ completions: [{ text: "secondary-ok" }] });
    const recorded = recordHooks();
    const router = createRouter({
      providers: [providerFor("primary", primary), providerFor("secondary", secondary)],
      cooldowns: failingStore(),
      hooks: recorded.hooks,
    });

    await router.complete(REQUEST);

    const storeErrors = recorded.events.filter((event) => event.type === "cooldown-store-error");
    expect(storeErrors).toEqual([
      { type: "cooldown-store-error", operation: "get" },
      { type: "cooldown-store-error", operation: "set" },
      { type: "cooldown-store-error", operation: "get" },
    ]);
  });

  it("swallows throwing and rejecting hooks without breaking generation", async () => {
    const primary = fakeTransport({
      completions: [{ error: new PelenError("rate_limited") }],
    });
    const secondary = fakeTransport({ completions: [{ text: "secondary-ok" }] });
    const unhandled: unknown[] = [];
    const onUnhandled = (reason: unknown): void => {
      unhandled.push(reason);
    };
    process.on("unhandledRejection", onUnhandled);

    try {
      const router = createRouter({
        providers: [providerFor("primary", primary), providerFor("secondary", secondary)],
        hooks: {
          onEvent: () => {
            throw new Error("sync hook failure");
          },
          onFallback: () => Promise.reject(new Error("async hook failure")),
        },
      });

      const completion = await router.complete(REQUEST);
      expect(completion.route.provider).toBe("secondary");
      expect(completion.text).toBe("secondary-ok");

      await new Promise<void>((resolve) => {
        setTimeout(resolve, 20);
      });

      expect(unhandled).toEqual([]);
    } finally {
      process.off("unhandledRejection", onUnhandled);
    }
  });

  it("never exposes credentials, headers, or generated text in hook payloads", async () => {
    const primary = fakeTransport({
      completions: [{ error: new PelenError("rate_limited") }],
    });
    const secondary = fakeTransport({ completions: [{ text: "generated-plaintext" }] });
    const recorded = recordHooks();
    const router = createRouter({
      providers: [providerFor("primary", primary), providerFor("secondary", secondary)],
      headers: { "x-secret": "hunter2", authorization: "Bearer router-secret" },
      hooks: recorded.hooks,
    });

    await router.complete({
      ...REQUEST,
      headers: { "x-request-secret": "request-hunter2" },
    });

    const serialized = JSON.stringify({
      events: recorded.events,
      fallbacks: recorded.fallbacks,
    });

    expect(serialized).not.toContain("hunter2");
    expect(serialized).not.toContain("router-secret");
    expect(serialized).not.toContain("generated-plaintext");
    expect(serialized).not.toContain("authorization");
    expect(serialized).not.toContain("Bearer");
  });

  it("invokes prototype methods on a class-instance hooks object with this bound", async () => {
    class ClassHooks {
      readonly events: RouterEvent[] = [];
      readonly fallbacks: FallbackEvent[] = [];

      onEvent(event: RouterEvent): void {
        this.events.push(event);
      }

      onFallback(event: FallbackEvent): void {
        this.fallbacks.push(event);
      }
    }

    const primary = fakeTransport({
      completions: [{ error: new PelenError("rate_limited", { retryAfterMs: 1_000 }) }],
    });
    const secondary = fakeTransport({ completions: [{ text: "secondary-ok" }] });
    const hooks = new ClassHooks();
    const router = createRouter({
      providers: [providerFor("primary", primary), providerFor("secondary", secondary)],
      hooks,
    });

    await router.complete(REQUEST);

    expect(hooks.events.map((event) => event.type)).toEqual([
      "attempt-start",
      "attempt-failed",
      "cooldown-set",
      "fallback",
      "attempt-start",
    ]);
    expect(hooks.fallbacks).toHaveLength(1);
    expect(hooks.fallbacks[0]?.to.provider).toBe("secondary");
  });

  it("preserves this binding for object-literal hook methods", async () => {
    const primary = fakeTransport({
      completions: [{ error: new PelenError("provider_unavailable") }],
    });
    const secondary = fakeTransport({ completions: [{ text: "secondary-ok" }] });
    const hooks = {
      events: [] as RouterEvent[],
      fallbacks: [] as FallbackEvent[],
      onEvent(event: RouterEvent) {
        this.events.push(event);
      },
      onFallback(event: FallbackEvent) {
        this.fallbacks.push(event);
      },
    };
    const router = createRouter({
      providers: [providerFor("primary", primary), providerFor("secondary", secondary)],
      hooks,
    });

    await router.complete(REQUEST);

    expect(hooks.events.map((event) => event.type)).toEqual([
      "attempt-start",
      "attempt-failed",
      "cooldown-set",
      "fallback",
      "attempt-start",
    ]);
    expect(hooks.fallbacks).toHaveLength(1);
    expect(hooks.fallbacks[0]?.reason).toBe("provider_unavailable");
  });
});

describe("router cooldown store resilience", () => {
  const futureUntil = (): number => Date.now() + 60_000;

  it.each<[string, unknown]>([
    ["null", null],
    ["false", false],
    ["number", 42],
    ["string", "bad"],
    ["empty object", {}],
    ["bad key", { key: 12 }],
    ["empty key", { key: "", provider: "primary", until: futureUntil(), reason: "rate_limited" }],
    [
      "wrong key",
      { key: "other", provider: "primary", until: futureUntil(), reason: "rate_limited" },
    ],
    ["missing provider and reason", { key: "primary", until: futureUntil() }],
    ["missing provider", { key: "primary", until: futureUntil(), reason: "rate_limited" }],
    [
      "empty provider",
      { key: "primary", provider: "", until: futureUntil(), reason: "rate_limited" },
    ],
    [
      "non-string provider",
      { key: "primary", provider: 123, until: futureUntil(), reason: "rate_limited" },
    ],
    ["missing reason", { key: "primary", provider: "primary", until: futureUntil() }],
    [
      "invalid reason",
      { key: "primary", provider: "primary", until: futureUntil(), reason: "auth" },
    ],
    [
      "non-finite until (NaN)",
      { key: "primary", provider: "primary", until: Number.NaN, reason: "rate_limited" },
    ],
    [
      "non-finite until (Infinity)",
      {
        key: "primary",
        provider: "primary",
        until: Number.POSITIVE_INFINITY,
        reason: "rate_limited",
      },
    ],
    [
      "non-numeric until",
      { key: "primary", provider: "primary", until: "9999999999999", reason: "rate_limited" },
    ],
  ])("ignores a malformed external Cooldown entry in get() (%s)", async (_label, value) => {
    const primary = fakeTransport({ completions: [{ text: "ok" }] });
    const recorded = recordHooks();
    const router = createRouter({
      providers: [providerFor("primary", primary)],
      cooldowns: storeReturning(value),
      hooks: recorded.hooks,
    });

    const completion = await router.complete(REQUEST);

    expect(completion.text).toBe("ok");
    expect(primary.completionRequests).toHaveLength(1);
    expect(recorded.events).not.toContainEqual(expect.objectContaining({ type: "route-skipped" }));
    expect(recorded.events).toContainEqual({ type: "cooldown-store-error", operation: "get" });
  });

  it.each<[string, unknown]>([
    ["missing provider and reason", { key: "primary", until: futureUntil() }],
    ["missing provider", { key: "primary", until: futureUntil(), reason: "rate_limited" }],
    [
      "empty provider",
      { key: "primary", provider: "", until: futureUntil(), reason: "rate_limited" },
    ],
    [
      "non-string provider",
      { key: "primary", provider: 123, until: futureUntil(), reason: "rate_limited" },
    ],
    ["missing reason", { key: "primary", provider: "primary", until: futureUntil() }],
    [
      "invalid reason",
      { key: "primary", provider: "primary", until: futureUntil(), reason: "auth" },
    ],
    [
      "non-finite until (NaN)",
      { key: "primary", provider: "primary", until: Number.NaN, reason: "rate_limited" },
    ],
    [
      "non-finite until (Infinity)",
      {
        key: "primary",
        provider: "primary",
        until: Number.POSITIVE_INFINITY,
        reason: "rate_limited",
      },
    ],
    ["empty key", { key: "", provider: "primary", until: futureUntil(), reason: "rate_limited" }],
  ])("rejects a malformed external Cooldown entry in list() (%s)", async (_label, value) => {
    const valid = {
      key: "secondary",
      provider: "secondary",
      until: Date.now() + 60_000,
      reason: "timeout" as const,
    };
    const recorded = recordHooks();
    const router = createRouter({
      providers: [
        providerFor("primary", fakeTransport({})),
        providerFor("secondary", fakeTransport({})),
      ],
      cooldowns: storeReturning(undefined, [value, valid]),
      hooks: recorded.hooks,
    });

    const status = await router.status();

    expect(status.providers.flatMap((entry) => entry.cooldowns)).toEqual([valid]);
    expect(recorded.events).toContainEqual({ type: "cooldown-store-error", operation: "list" });
  });

  it("preserves a valid local cooldown when the external store returns null", async () => {
    const primary = fakeTransport({ completions: [{ error: new PelenError("rate_limited") }] });
    const secondary = fakeTransport({
      completions: [{ text: "first" }, { text: "second" }],
    });
    const router = createRouter({
      providers: [providerFor("primary", primary), providerFor("secondary", secondary)],
      cooldowns: storeReturning(null),
    });

    await expect(router.complete(REQUEST)).resolves.toMatchObject({ text: "first" });
    await expect(router.complete(REQUEST)).resolves.toMatchObject({ text: "second" });

    expect(primary.completionRequests).toHaveLength(1);
    expect(secondary.completionRequests).toHaveLength(2);
  });
});

describe("repeated provider cooldowns", () => {
  function repeatedRouter(quotaScope?: (route: Route) => string) {
    const recorded = recordHooks();
    const router = createRouter({
      providers: [
        custom({
          id: "primary",
          defaultModel: "model-a",
          transport: fakeTransport({ completions: [{ error: new PelenError("rate_limited") }, { text: "model-b-ok" }] }),
          ...(quotaScope !== undefined ? { quotaScope } : {}),
        }),
        providerFor("secondary", fakeTransport({ completions: [{ text: "secondary-ok" }] })),
      ],
      fallback: ["primary", { provider: "primary", model: "model-b" }, "secondary"],
      hooks: recorded.hooks,
    });
    return { router, recorded };
  }

  it("skips the provider's later steps under the default Quota Scope", async () => {
    const { router, recorded } = repeatedRouter();
    expect((await router.complete(REQUEST)).text).toBe("secondary-ok");
    expect(recorded.events).toContainEqual({
      type: "route-skipped",
      route: { provider: "primary", model: "model-b" },
      reason: "cooldown",
    });
  });

  it("tries the provider's next model under a per-model Quota Scope", async () => {
    const { router, recorded } = repeatedRouter(({ provider, model }) => `${provider}/${model}`);
    expect((await router.complete(REQUEST)).text).toBe("model-b-ok");
    expect(recorded.events.some((event) => event.type === "route-skipped")).toBe(false);
  });
});

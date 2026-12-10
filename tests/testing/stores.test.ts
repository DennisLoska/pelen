import { describe, expect, it } from "vitest";

import { createRouter } from "../../src/ai/router/router.js";
import type { CompletionRequest, Cooldown } from "../../src/ai/types.js";
import { memoryEvalStore } from "../../src/eval/server/stores/memory.js";
import { TEST_EPOCH_MS, testClock } from "../../src/testing/clock.js";
import { fail, reply } from "../../src/testing/outcomes.js";
import { scriptedProvider } from "../../src/testing/provider.js";
import {
  inspectableCooldownStore,
  recordingEvalStore,
  recordingUsageLedger,
  sequentialIds,
  testSessionStore,
} from "../../src/testing/stores.js";

const ask: CompletionRequest = { messages: [{ role: "user", content: "hi" }] };

describe("inspectableCooldownStore", () => {
  it("records writes and expires entries on the injected clock", async () => {
    const clock = testClock();
    const store = inspectableCooldownStore({ now: clock.now });
    const cooldown: Cooldown = { key: "openai", provider: "openai", until: TEST_EPOCH_MS + 1_000, reason: "rate_limited" };
    await store.set(cooldown);
    expect(store.writes).toEqual([cooldown]);
    await expect(store.get("openai")).resolves.toEqual(cooldown);
    await expect(store.active()).resolves.toEqual([cooldown]);
    clock.advance(1_000);
    await expect(store.get("openai")).resolves.toBeUndefined();
    await expect(store.active()).resolves.toEqual([]);
    expect(store.writes).toHaveLength(1);
    store.clear();
    expect(store.writes).toEqual([]);
  });

  it("seeds live cooldowns that make the Router skip a route", async () => {
    const clock = testClock();
    const cooldowns = inspectableCooldownStore({
      now: clock.now,
      seed: [{ key: "primary", provider: "primary", until: TEST_EPOCH_MS + 60_000, reason: "provider_unavailable" }],
    });
    const primary = scriptedProvider("primary", [reply.text("unused")]);
    const router = createRouter({ providers: [primary, scriptedProvider("backup", [reply.text("backup")])], clock, cooldowns });
    await expect(router.complete(ask)).resolves.toMatchObject({ text: "backup" });
    expect(primary.calls).toHaveLength(0);
    expect(cooldowns.writes).toEqual([]);
  });

  it("injects store failures that the Router survives and reports", async () => {
    const events: string[] = [];
    const cooldowns = inspectableCooldownStore({ failOn: { set: true } });
    await expect(cooldowns.set({ key: "x", provider: "x", until: Date.now() + 1_000, reason: "timeout" })).rejects.toThrow(
      "inspectableCooldownStore: injected set() failure",
    );
    const router = createRouter({
      providers: [scriptedProvider("primary", [fail.rateLimited()]), scriptedProvider("backup", [reply.text("ok")])],
      cooldowns,
      hooks: {
        onEvent: (event) => {
          events.push(event.type);
        },
      },
    });
    await expect(router.complete(ask)).resolves.toMatchObject({ text: "ok" });
    expect(events).toContain("cooldown-store-error");
    expect(cooldowns.writes).toEqual([]);
    cooldowns.failOn.set = false;
    cooldowns.failOn.get = true;
    await expect(cooldowns.get("x")).rejects.toThrow("inspectableCooldownStore: injected get() failure");
    expect(() => inspectableCooldownStore({ now: 5 as never })).toThrow(TypeError);
  });
});

describe("recordingUsageLedger", () => {
  it("records Router usage with Test Clock timestamps and filters by provider", async () => {
    const clock = testClock();
    const usage = recordingUsageLedger();
    const router = createRouter({
      providers: [scriptedProvider("primary", [reply.text("a", { usage: { inputTokens: 3, outputTokens: 2 } })])],
      clock,
      usage,
    });
    await router.complete(ask);
    expect(usage.records).toHaveLength(1);
    expect(usage.records[0]).toMatchObject({ provider: "primary", model: "test-model", inputTokens: 3, outputTokens: 2, timestamp: TEST_EPOCH_MS });
    expect(usage.forProvider("primary")).toHaveLength(1);
    expect(usage.forProvider("backup")).toEqual([]);
    await expect(usage.summary()).resolves.toMatchObject({ requests: 1, inputTokens: 3, outputTokens: 2 });
    usage.clear();
    expect(usage.records).toEqual([]);
    await expect(usage.summary()).resolves.toMatchObject({ requests: 0 });
  });

  it("keeps only the newest maxEntries records", async () => {
    const usage = recordingUsageLedger({ maxEntries: 2 });
    for (const inputTokens of [1, 2, 3]) {
      await usage.record({ provider: "p", model: "m", inputTokens, outputTokens: 0, estimatedCostUsd: 0, timestamp: inputTokens });
    }
    expect(usage.records.map((record) => record.inputTokens)).toEqual([2, 3]);
    expect(() => recordingUsageLedger({ maxEntries: 0 })).toThrow(RangeError);
  });
});

describe("testSessionStore and sequentialIds", () => {
  it("is the real memory session store with sequential ids", async () => {
    const store = testSessionStore();
    await expect(store.create(undefined)).resolves.toEqual({ id: "session-1" });
    await expect(store.create(undefined, { title: "Second" })).resolves.toEqual({ id: "session-2" });
    const ids = (await store.list(undefined)).map((session) => session.id);
    expect(ids).toEqual(expect.arrayContaining(["session-1", "session-2"]));

    const scoped = testSessionStore<{ user: string }>({ principal: (ctx) => ctx.user, idPrefix: "chat" });
    await expect(scoped.create({ user: "a" })).resolves.toEqual({ id: "chat-1" });
    await expect(scoped.list({ user: "b" })).resolves.toEqual([]);
  });

  it("generates prefixed, 1-based ids", () => {
    const next = sequentialIds("run");
    expect([next(), next()]).toEqual(["run-1", "run-2"]);
    expect(sequentialIds()()).toBe("id-1");
    expect(() => sequentialIds("")).toThrow(TypeError);
  });
});

describe("recordingEvalStore", () => {
  it("records every method call on the wrapped store and passes results through", async () => {
    const store = recordingEvalStore(memoryEvalStore());
    await store.listDatasets();
    await expect(store.getRun("missing")).resolves.toBeNull();
    expect(store.calls).toEqual([
      { method: "listDatasets", args: [] },
      { method: "getRun", args: ["missing"] },
    ]);
    store.resetCalls();
    expect(store.calls).toEqual([]);
    expect(() => recordingEvalStore(undefined as never)).toThrow(TypeError);
  });

  it("wraps frozen stores without tripping Proxy invariants", async () => {
    const store = recordingEvalStore(Object.freeze({ ...memoryEvalStore() }));
    await expect(store.listDatasets()).resolves.toEqual([]);
    expect(store.calls).toEqual([{ method: "listDatasets", args: [] }]);
    expect("listDatasets" in store).toBe(true);
  });
});

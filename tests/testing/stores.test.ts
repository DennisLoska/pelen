import { describe, expect, it, vi } from "vitest";

import { createRouter } from "../../src/ai/router/router.js";
import type { CompletionRequest, Cooldown } from "../../src/ai/types.js";
import { memoryEvalStore } from "../../src/eval/server/stores/memory.js";
import type { EvalStore } from "../../src/eval/server/stores/types.js";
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

  it("injects list() failures while active() still reads the store", async () => {
    const live: Cooldown = { key: "openai", provider: "openai", until: Date.now() + 60_000, reason: "rate_limited" };
    const cooldowns = inspectableCooldownStore({ seed: [live], failOn: { list: true } });
    await expect(cooldowns.list()).rejects.toThrow("inspectableCooldownStore: injected list() failure");
    await expect(cooldowns.active()).resolves.toEqual([live]);
    cooldowns.failOn.list = false;
    await expect(cooldowns.list()).resolves.toEqual([live]);
  });

  it("clear() drops seeded and written cooldowns that are still live", async () => {
    const clock = testClock();
    const seeded: Cooldown = { key: "primary", provider: "primary", until: TEST_EPOCH_MS + 60_000, reason: "provider_unavailable" };
    const written: Cooldown = { key: "backup", provider: "backup", until: TEST_EPOCH_MS + 60_000, reason: "rate_limited" };
    const cooldowns = inspectableCooldownStore({ now: clock.now, seed: [seeded] });
    await cooldowns.set(written);
    await expect(cooldowns.active()).resolves.toHaveLength(2);
    cooldowns.clear();
    expect(clock.now()).toBeLessThan(seeded.until);
    await expect(cooldowns.active()).resolves.toEqual([]);
    await expect(cooldowns.get("primary")).resolves.toBeUndefined();
    await expect(cooldowns.get("backup")).resolves.toBeUndefined();
    expect(cooldowns.writes).toEqual([]);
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

  it("passes now and maxSessions through to the memory session store", async () => {
    const clock = testClock();
    const store = testSessionStore({ now: clock.now, maxSessions: 2 });
    await store.create(undefined);
    clock.advance(1_000);
    await store.create(undefined);
    clock.advance(1_000);
    await store.create(undefined);
    const sessions = await store.list(undefined);
    expect(sessions.map((session) => session.id).sort()).toEqual(["session-2", "session-3"]);
    expect(sessions.map((session) => session.updatedAt).sort()).toEqual([TEST_EPOCH_MS + 1_000, TEST_EPOCH_MS + 2_000]);
    await expect(store.load(undefined, "session-1")).resolves.toBeNull();
  });

  it("generates prefixed, 1-based ids", () => {
    const next = sequentialIds("run");
    expect([next(), next()]).toEqual(["run-1", "run-2"]);
    expect(sequentialIds()()).toBe("id-1");
    expect(() => sequentialIds("")).toThrow(TypeError);
  });
});

const EVAL_STORE_ARGS = {
  listDatasets: [],
  getDataset: ["d-1"],
  saveDataset: [{ id: "d-1" }],
  deleteDataset: ["d-1"],
  listCases: ["d-1", { limit: 1 }],
  getCase: ["d-1", "c-1"],
  upsertCases: ["d-1", []],
  deleteCase: ["d-1", "c-1"],
  listScorers: [],
  getScorer: ["s-1"],
  saveScorer: [{ id: "s-1" }],
  deleteScorer: ["s-1"],
  listRuns: ["d-1"],
  getRun: ["r-1"],
  saveRun: [{ id: "r-1" }],
  deleteRun: ["r-1"],
  listCaseResults: ["r-1"],
  saveCaseResult: [{ id: "cr-1" }],
  listHumanReviews: ["r-1"],
  saveHumanReview: [{ id: "h-1" }],
} as const satisfies Record<keyof EvalStore, readonly unknown[]>;
const EVAL_STORE_METHOD_NAMES = Object.keys(EVAL_STORE_ARGS) as (keyof EvalStore)[];

/** A class-based store with #private state whose methods only work with the instance as `this`. */
class ClassStore {
  readonly #inner = memoryEvalStore();
  static {
    for (const method of EVAL_STORE_METHOD_NAMES) {
      Object.defineProperty(ClassStore.prototype, method, {
        configurable: true,
        writable: true,
        value(this: ClassStore, ...args: unknown[]): unknown {
          return (this.#inner[method] as (...a: unknown[]) => unknown)(...args);
        },
      });
    }
  }
  /** Calls another method through `this`; only the outer call should be recorded. */
  async getDataset(datasetId: string): ReturnType<EvalStore["getDataset"]> {
    const datasets = await (this as unknown as EvalStore).listDatasets();
    return datasets.find((dataset) => dataset.id === datasetId) ?? null;
  }
}

describe("recordingEvalStore", () => {
  it("records every EvalStore method with its arguments and forwards to inner as this", async () => {
    const seenThis: unknown[] = [];
    const inner = Object.fromEntries(
      EVAL_STORE_METHOD_NAMES.map((method) => [
        method,
        vi.fn(function (this: unknown) {
          seenThis.push(this);
          return Promise.resolve(method);
        }),
      ]),
    ) as unknown as EvalStore;
    const store = recordingEvalStore(inner);
    for (const method of EVAL_STORE_METHOD_NAMES) {
      const args = EVAL_STORE_ARGS[method];
      await expect((store[method] as (...a: unknown[]) => Promise<unknown>)(...args)).resolves.toBe(method);
      expect(inner[method]).toHaveBeenCalledWith(...args);
    }
    expect(store.calls).toEqual(EVAL_STORE_METHOD_NAMES.map((method) => ({ method, args: EVAL_STORE_ARGS[method] })));
    expect(seenThis.every((self) => self === inner)).toBe(true);
    expect(Object.isFrozen(store.calls)).toBe(true);
    store.resetCalls();
    expect(store.calls).toEqual([]);
  });

  it("copies recorded arguments and throws TypeError for a missing or incomplete inner store", async () => {
    const store = recordingEvalStore(memoryEvalStore());
    const args: unknown[] = ["missing"];
    await (store.getRun as (...a: unknown[]) => Promise<unknown>)(...args);
    args.push("later");
    expect(store.calls).toEqual([{ method: "getRun", args: ["missing"] }]);

    expect(() => recordingEvalStore(undefined as never)).toThrow(TypeError);
    const incomplete: Partial<EvalStore> = { ...memoryEvalStore() };
    delete incomplete.saveHumanReview;
    expect(() => recordingEvalStore(incomplete as unknown as EvalStore)).toThrow(
      new TypeError("recordingEvalStore: inner store is missing method saveHumanReview()"),
    );
  });

  it("wraps frozen stores", async () => {
    const store = recordingEvalStore(Object.freeze({ ...memoryEvalStore() }));
    await expect(store.listDatasets()).resolves.toEqual([]);
    expect(store.calls).toEqual([{ method: "listDatasets", args: [] }]);
    expect("listDatasets" in store).toBe(true);
  });

  it("exposes the recorded methods to spread and Object.keys", async () => {
    const inner = memoryEvalStore();
    const store = recordingEvalStore(inner);
    expect(Object.keys(store).sort()).toEqual(Object.keys(inner).sort());
    const copy = { ...store };
    expect(Object.keys(copy).sort()).toEqual(Object.keys(inner).sort());
    await copy.listDatasets();
    expect(store.calls).toEqual([{ method: "listDatasets", args: [] }]);
    expect(Object.getOwnPropertyNames(store)).toEqual(expect.arrayContaining(["calls", "resetCalls"]));
    expect(store.listDatasets).toBe(store.listDatasets);
  });

  it("uses an assigned override without recording it, and records once per call after a manual restore", async () => {
    const store = recordingEvalStore(memoryEvalStore());
    const fakeRun = { id: "run-1" } as unknown as Awaited<ReturnType<EvalStore["getRun"]>>;
    const original = store.getRun;
    store.getRun = async () => fakeRun;
    await expect(store.getRun("run-1")).resolves.toBe(fakeRun);
    expect(store.calls).toEqual([]);

    store.getRun = original;
    await expect(store.getRun("run-1")).resolves.toBeNull();
    expect(store.calls).toEqual([{ method: "getRun", args: ["run-1"] }]);
  });

  it("uses vi.spyOn mocks (recorded by the spy, not calls) and records again after mockRestore", async () => {
    const store = recordingEvalStore(memoryEvalStore());
    const dataset = { id: "d-1" } as unknown as Awaited<ReturnType<EvalStore["listDatasets"]>>[number];
    const spy = vi.spyOn(store, "listDatasets").mockResolvedValue([dataset]);
    await expect(store.listDatasets()).resolves.toEqual([dataset]);
    expect(spy).toHaveBeenCalledOnce();
    expect(store.calls).toEqual([]);

    spy.mockRestore();
    await expect(store.listDatasets()).resolves.toEqual([]);
    expect(store.calls).toEqual([{ method: "listDatasets", args: [] }]);
  });

  it("records a spy's call-through once", async () => {
    const store = recordingEvalStore(memoryEvalStore());
    const spy = vi.spyOn(store, "listDatasets");
    await expect(store.listDatasets()).resolves.toEqual([]);
    expect(spy).toHaveBeenCalledOnce();
    expect(store.calls).toEqual([{ method: "listDatasets", args: [] }]);
  });

  it("keeps instanceof, #private access and spy call-through for class-based stores", async () => {
    const classStore = recordingEvalStore(new ClassStore() as unknown as EvalStore);
    expect(classStore).toBeInstanceOf(ClassStore);
    await expect(classStore.listDatasets()).resolves.toEqual([]);
    const spy = vi.spyOn(classStore, "listRuns");
    await expect(classStore.listRuns()).resolves.toEqual([]);
    expect(spy).toHaveBeenCalledOnce();
    await expect(classStore.getDataset("d-1")).resolves.toBeNull();
    expect(classStore.calls).toEqual([
      { method: "listDatasets", args: [] },
      { method: "listRuns", args: [] },
      { method: "getDataset", args: ["d-1"] },
    ]);
  });

  it("accepts overrides on a frozen inner store without touching it", async () => {
    const inner = Object.freeze({ ...memoryEvalStore() });
    const store = recordingEvalStore(inner);
    expect(() => {
      store.getRun = async () => null;
    }).not.toThrow();
    const spy = vi.spyOn(store, "listDatasets").mockResolvedValue([]);
    await store.listDatasets();
    await store.getRun("x");
    await store.listRuns();
    expect(spy).toHaveBeenCalledOnce();
    expect(store.calls).toEqual([{ method: "listRuns", args: [] }]);
    expect(Object.isFrozen(inner)).toBe(true);
    expect(inner.getRun).not.toBe(store.getRun);
    spy.mockRestore();
  });
});

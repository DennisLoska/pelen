import { describe, expect, it } from "vitest";
import type { AiRoute } from "../../../src/chat/protocol.js";
import { memoryAiSettingsStore } from "../../../src/chat/server/index.js";
import { alice, ALL_CAPABILITIES, bob, principalStore } from "./capability-fixtures.js";

const routeA = { provider: "alpha", model: "alpha-1" };
const routeB = { provider: "beta", model: "beta-1" };
const write = { capability: "chat", expectedRevision: "0", routes: [routeA] } as const;

describe("memoryAiSettingsStore ladders", () => {
  it.each(ALL_CAPABILITIES)("keeps the %s ladder apart from the others", async (capability) => {
    const store = memoryAiSettingsStore();
    expect(await store.readLadder(undefined, capability)).toEqual({ revision: "0", routes: null });
    expect(await store.saveLadder(undefined, { capability, expectedRevision: "0", routes: [routeA, routeB] }))
      .toEqual({ ok: true, value: { revision: "1", routes: [routeA, routeB] } });
    for (const other of ALL_CAPABILITIES) {
      expect(await store.readLadder(undefined, other)).toEqual(
        other === capability ? { revision: "1", routes: [routeA, routeB] } : { revision: "0", routes: null },
      );
    }
    // A reset also advances the revision.
    expect(await store.saveLadder(undefined, { capability, expectedRevision: "1", routes: null }))
      .toEqual({ ok: true, value: { revision: "2", routes: null } });
  });

  it("rejects a stale revision without changing the ladder", async () => {
    const store = memoryAiSettingsStore();
    await store.saveLadder(undefined, write);
    expect(await store.saveLadder(undefined, { ...write, routes: [routeB] })).toEqual({ ok: false });
    expect(await store.readLadder(undefined, "chat")).toEqual({ revision: "1", routes: [routeA] });
  });

  it("lets exactly one of several competing writes win", async () => {
    const store = memoryAiSettingsStore();
    const results = await Promise.all(Array.from({ length: 5 }, async (_, index) =>
      store.saveLadder(undefined, { ...write, routes: [{ provider: `p${index}`, model: "m" }] })));
    const winners = results.filter((result) => result.ok);
    expect(winners).toHaveLength(1);
    expect(winners[0]).toEqual({ ok: true, value: await store.readLadder(undefined, "chat") });
  });

  it("copies routes on every read and write", async () => {
    const store = memoryAiSettingsStore();
    const input = [{ ...routeA }];
    const written = await store.saveLadder(undefined, { ...write, routes: input });
    const read = await store.readLadder(undefined, "chat");
    input[0]!.model = "changed";
    (read.routes as AiRoute[])[0]!.model = "changed";
    if (!written.ok) throw new Error("expected an accepted write");
    (written.value.routes as AiRoute[])[0]!.model = "changed";
    expect(await store.readLadder(undefined, "chat")).toEqual({ revision: "1", routes: [routeA] });
  });
});

describe("memoryAiSettingsStore Disabled Models", () => {
  it("disables and re-enables models idempotently", async () => {
    const store = memoryAiSettingsStore();
    await store.setModelDisabled(undefined, routeA, true);
    await store.setModelDisabled(undefined, routeA, true);
    expect(await store.listDisabledModels(undefined)).toEqual([routeA]);
    await store.setModelDisabled(undefined, routeA, false);
    await store.setModelDisabled(undefined, routeA, false);
    expect(await store.listDisabledModels(undefined)).toEqual([]);
  });

  it("does not expose its internal state", async () => {
    const store = memoryAiSettingsStore();
    await store.setModelDisabled(undefined, routeA, true);
    ((await store.listDisabledModels(undefined))[0] as { model: string }).model = "changed";
    expect(await store.listDisabledModels(undefined)).toEqual([routeA]);
  });
});

it("a store keyed by the principal isolates users", async () => {
  const { store } = principalStore();
  await store.saveLadder(alice, write);
  await store.setModelDisabled(alice, routeB, true);
  // Another context object of the same user shares the state.
  expect(await store.readLadder({ ...alice }, "chat")).toEqual({ revision: "1", routes: [routeA] });
  expect(await store.saveLadder({ ...alice }, write)).toEqual({ ok: false });
  expect(await store.readLadder(bob, "chat")).toEqual({ revision: "0", routes: null });
  expect(await store.listDisabledModels(bob)).toEqual([]);
});

import { describe, expect, it } from "vitest";
import {
  memoryLadderStore,
  type AiLadderStore,
} from "../../../src/chat/server/index.js";

interface UserCtx {
  userId: string;
}

const routeA = { provider: "alpha", model: "alpha-1" };
const routeB = { provider: "beta", model: "beta-1" };

describe("memoryLadderStore", () => {
  it("starts empty with revision \"0\"", async () => {
    const store = memoryLadderStore();
    expect(await store.read(undefined)).toEqual({ revision: "0", routes: null });
  });

  it("advances the revision on an accepted write and on reset", async () => {
    const store = memoryLadderStore();

    const written = await store.compareAndSet(undefined, {
      expectedRevision: "0",
      routes: [routeA, routeB],
    });
    expect(written).toEqual({
      ok: true,
      value: { revision: "1", routes: [routeA, routeB] },
    });
    expect(await store.read(undefined)).toEqual({
      revision: "1",
      routes: [routeA, routeB],
    });

    const reset = await store.compareAndSet(undefined, {
      expectedRevision: "1",
      routes: null,
    });
    expect(reset).toEqual({ ok: true, value: { revision: "2", routes: null } });
    expect(await store.read(undefined)).toEqual({ revision: "2", routes: null });
  });

  it("rejects a stale revision without mutating the stored state", async () => {
    const store = memoryLadderStore();
    await store.compareAndSet(undefined, { expectedRevision: "0", routes: [routeA] });

    const stale = await store.compareAndSet(undefined, {
      expectedRevision: "0",
      routes: [routeB],
    });
    expect(stale).toEqual({ ok: false });
    expect(await store.read(undefined)).toEqual({
      revision: "1",
      routes: [routeA],
    });
  });

  it("lets exactly one of several competing writes at the same revision win", async () => {
    const store = memoryLadderStore();
    const contenders = Array.from({ length: 5 }, (_, index) =>
      store.compareAndSet(undefined, {
        expectedRevision: "0",
        routes: [{ provider: `p${index}`, model: `m${index}` }],
      }),
    );

    const results = await Promise.all(contenders);
    const winners = results.filter((result) => result.ok === true);
    expect(winners).toHaveLength(1);
    expect(results.filter((result) => result.ok === false)).toHaveLength(4);

    const stored = await store.read(undefined);
    expect(stored.revision).toBe("1");
    expect(stored.routes).toHaveLength(1);
    const winner = winners[0]!;
    expect(winner.ok ? winner.value.routes : null).toEqual(stored.routes);
  });

  it("returns defensive copies so callers cannot mutate stored routes", async () => {
    const store = memoryLadderStore();
    const input = [{ provider: "alpha", model: "alpha-1" }];
    const written = await store.compareAndSet(undefined, {
      expectedRevision: "0",
      routes: input,
    });
    expect(written.ok).toBe(true);

    // Mutating the caller's input after the write must not affect storage.
    input[0]!.model = "mutated-input";
    input.push({ provider: "beta", model: "beta-1" });
    expect(await store.read(undefined)).toEqual({
      revision: "1",
      routes: [{ provider: "alpha", model: "alpha-1" }],
    });

    // Mutating a read result must not affect storage.
    const readBack = await store.read(undefined);
    const mutableRead = readBack.routes as Array<{ provider: string; model: string }>;
    mutableRead[0]!.model = "mutated-read";
    mutableRead.push({ provider: "gamma", model: "gamma-1" });
    expect(await store.read(undefined)).toEqual({
      revision: "1",
      routes: [{ provider: "alpha", model: "alpha-1" }],
    });

    // Mutating the compareAndSet value must not affect storage either.
    if (written.ok) {
      const mutableValue = written.value.routes as Array<{ provider: string; model: string }>;
      mutableValue[0]!.provider = "mutated-value";
    }
    expect(await store.read(undefined)).toEqual({
      revision: "1",
      routes: [{ provider: "alpha", model: "alpha-1" }],
    });
  });

  it("isolates principals through a custom keyed store and shares state across contexts with the same user ID", async () => {
    // A database-agnostic deployment persists one Ladder per principal by wrapping the
    // in-memory default for each key.
    const byPrincipal = new Map<string, AiLadderStore<UserCtx>>();
    const principalStore: AiLadderStore<UserCtx> = {
      read: (ctx) => {
        let inner = byPrincipal.get(ctx.userId);
        if (inner === undefined) {
          inner = memoryLadderStore<UserCtx>();
          byPrincipal.set(ctx.userId, inner);
        }
        return inner.read(ctx);
      },
      compareAndSet: (ctx, input) => {
        let inner = byPrincipal.get(ctx.userId);
        if (inner === undefined) {
          inner = memoryLadderStore<UserCtx>();
          byPrincipal.set(ctx.userId, inner);
        }
        return inner.compareAndSet(ctx, input);
      },
    };

    const alice: UserCtx = { userId: "alice" };
    const aliceAgain: UserCtx = { userId: "alice" };
    const bob: UserCtx = { userId: "bob" };

    expect(await principalStore.read(alice)).toEqual({ revision: "0", routes: null });
    expect(await principalStore.compareAndSet(alice, {
      expectedRevision: "0",
      routes: [routeA],
    })).toMatchObject({ ok: true });

    // A distinct context object with the same user ID shares Alice's state.
    expect(await principalStore.read(aliceAgain)).toEqual({
      revision: "1",
      routes: [routeA],
    });

    // Bob is isolated from Alice.
    expect(await principalStore.read(bob)).toEqual({ revision: "0", routes: null });
    expect(await principalStore.compareAndSet(bob, {
      expectedRevision: "0",
      routes: [routeB],
    })).toMatchObject({ ok: true });
    expect(await principalStore.read(aliceAgain)).toEqual({
      revision: "1",
      routes: [routeA],
    });
    expect(await principalStore.read(bob)).toEqual({
      revision: "1",
      routes: [routeB],
    });

    // A stale write on the shared principal is rejected, proving the state is genuinely shared.
    expect(await principalStore.compareAndSet(aliceAgain, {
      expectedRevision: "0",
      routes: [routeB],
    })).toEqual({ ok: false });
  });
});

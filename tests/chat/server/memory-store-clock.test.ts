import { afterEach, describe, expect, it, vi } from "vitest";

import { memorySessionStore } from "../../../src/chat/server/stores/memory.js";

describe("memorySessionStore now option", () => {
  it("stamps created and touched sessions with the injected clock", async () => {
    let now = 5_000;
    const store = memorySessionStore({ now: () => now, idFactory: () => "s1" });
    const { id } = await store.create(undefined);
    expect((await store.list(undefined))[0]?.updatedAt).toBe(5_000);

    now = 9_000;
    await store.append(undefined, id, [{ id: "m1", role: "user", content: "hi", createdAt: 9_000 }]);
    expect((await store.list(undefined))[0]?.updatedAt).toBe(9_000);
  });
});

describe("memorySessionStore default clock", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("reads Date.now on every use so a clock patched after construction applies", async () => {
    const store = memorySessionStore({ idFactory: () => "s1" });
    const patched = Date.UTC(2040, 0, 1);
    vi.spyOn(Date, "now").mockReturnValue(patched);

    await store.create(undefined);

    expect((await store.list(undefined))[0]?.updatedAt).toBe(patched);
  });
});

import { describe, expect, it } from "vitest";
import { ChatSessionNotFoundError } from "../../../src/chat/server/types.js";
import { memorySessionStore } from "../../../src/chat/server/stores/memory.js";
import type { StoredChatMessage } from "../../../src/chat/server/types.js";
const msg = (id: string, role: StoredChatMessage["role"], content: string, createdAt = 1): StoredChatMessage => ({ id, role, content, createdAt });
describe("memorySessionStore", () => {
  it("creates, appends in order and lists a derived summary", async () => {
    const store = memorySessionStore({ idFactory: () => "s" }); const { id } = await store.create(undefined);
    expect(await store.load(undefined, id)).toEqual([]); await store.append(undefined, id, [msg("1", "user", "Hello"), msg("2", "assistant", "Hi", 2)]);
    expect(await store.load(undefined, id)).toHaveLength(2); expect(await store.list(undefined)).toEqual([{ id, title: "Hello", messageCount: 2, updatedAt: expect.any(Number) }]);
  });
  it("scopes sessions by principal", async () => {
    const store = memorySessionStore({ principal: (ctx: string) => ctx, idFactory: () => "id" }); const { id } = await store.create("a");
    expect(await store.load("b", id)).toBeNull(); expect(await store.list("b")).toEqual([]); await expect(store.append("b", id, [])).rejects.toBeInstanceOf(ChatSessionNotFoundError);
  });
  it("truncates to a prefix and returns copies", async () => {
    const store = memorySessionStore({ idFactory: () => "s" }); const { id } = await store.create(undefined); await store.append(undefined, id, [msg("1", "user", "a"), msg("2", "assistant", "b"), msg("3", "user", "c")]);
    const loaded = await store.load(undefined, id); loaded!.pop(); expect(await store.load(undefined, id)).toHaveLength(3); await store.truncate(undefined, id, 2); expect(await store.load(undefined, id)).toHaveLength(2);
  });
  it("evicts the least recently updated session per principal", async () => {
    let id = 0; const store = memorySessionStore({ maxSessions: 2, principal: (x: string) => x, idFactory: () => `s${++id}` }); const a = await store.create("a"); const b = await store.create("a"); await store.append("a", b.id, [msg("m", "user", "new")]); const c = await store.create("a");
    expect(await store.load("a", a.id)).toBeNull(); expect(await store.load("a", b.id)).not.toBeNull(); expect(await store.load("a", c.id)).not.toBeNull();
  });
  it("rejects non-string and empty-string contexts unless principal is provided", async () => {
    const store = memorySessionStore<unknown>();
    const anon = await store.create(null);
    expect(await store.load(undefined, anon.id)).toEqual([]);
    await expect(store.create("")).rejects.toBeInstanceOf(TypeError);
    await expect(store.create({ userId: "alice" })).rejects.toThrow(
      new TypeError("memorySessionStore requires an explicit principal function for non-string contexts"),
    );
    await expect(store.load({ userId: "bob" }, anon.id)).rejects.toBeInstanceOf(TypeError);
    await expect(store.create(42)).rejects.toBeInstanceOf(TypeError);
  });
});

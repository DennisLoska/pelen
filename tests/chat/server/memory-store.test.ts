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
  it("persists an explicit title supplied at creation", async () => {
    let seq = 0; const store = memorySessionStore({ idFactory: () => `s${++seq}` });
    const { id } = await store.create(undefined, { title: "Quarterly planning" });
    expect(await store.list(undefined)).toEqual([{ id, title: "Quarterly planning", messageCount: 0, updatedAt: expect.any(Number) }]);
    await store.append(undefined, id, [msg("1", "user", "Something else entirely")]);
    expect((await store.list(undefined))[0]!.title).toBe("Quarterly planning");
  });
  it("derives the title from the first user message when no title is supplied", async () => {
    let seq = 0; const store = memorySessionStore({ idFactory: () => `s${++seq}` });
    const a = await store.create(undefined, {}); const b = await store.create(undefined);
    await store.append(undefined, a.id, [msg("1", "assistant", "Welcome"), msg("2", "user", "First question")]);
    await store.append(undefined, b.id, [msg("3", "user", "x".repeat(80))]);
    const titles = Object.fromEntries((await store.list(undefined)).map((s) => [s.id, s.title]));
    expect(titles[a.id]).toBe("First question");
    expect(titles[b.id]).toHaveLength(60);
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
  it("isolates anonymous undefined/null sessions from string principal 'anonymous'", async () => {
    let seq = 0;
    const store = memorySessionStore<string | null | undefined>({ idFactory: () => `s${++seq}` });

    const anonSession = await store.create(undefined);
    await store.append(undefined, anonSession.id, [msg("m1", "user", "Unauthenticated")]);

    expect(await store.load("anonymous", anonSession.id)).toBeNull();
    expect(await store.list("anonymous")).toEqual([]);
    await expect(store.append("anonymous", anonSession.id, [])).rejects.toBeInstanceOf(
      ChatSessionNotFoundError,
    );

    const userSession = await store.create("anonymous");
    await store.append("anonymous", userSession.id, [msg("m2", "user", "Authenticated user")]);

    expect(await store.load(undefined, userSession.id)).toBeNull();
    expect(await store.load(null, userSession.id)).toBeNull();
    expect(await store.list(undefined)).toEqual([
      { id: anonSession.id, title: "Unauthenticated", messageCount: 1, updatedAt: expect.any(Number) },
    ]);
    expect(await store.list("anonymous")).toEqual([
      { id: userSession.id, title: "Authenticated user", messageCount: 1, updatedAt: expect.any(Number) },
    ]);
    await expect(store.append(undefined, userSession.id, [])).rejects.toBeInstanceOf(
      ChatSessionNotFoundError,
    );
  });

  it("renames without changing updatedAt, list order or eviction order", async () => {
    let seq = 0;
    let time = 1_000;
    const store = memorySessionStore({ idFactory: () => `s${++seq}`, maxSessions: 2, now: () => (time += 1) });
    const a = await store.create(undefined);
    const b = await store.create(undefined);
    const before = await store.list(undefined);

    expect(await store.rename!(undefined, a.id, "Renamed")).toBe(true);
    const after = await store.list(undefined);
    expect(after.map((s) => s.id)).toEqual([b.id, a.id]);
    expect(after.map((s) => s.updatedAt)).toEqual(before.map((s) => s.updatedAt));
    expect(after[1]!.title).toBe("Renamed");

    await store.create(undefined);
    expect(await store.load(undefined, a.id)).toBeNull();
    expect(await store.load(undefined, b.id)).not.toBeNull();
  });

  it("keeps an explicit title across append and truncate", async () => {
    const store = memorySessionStore({ idFactory: () => "s" });
    const { id } = await store.create(undefined);
    await store.append(undefined, id, [msg("1", "user", "Derived title")]);
    await store.rename!(undefined, id, "Explicit title");
    await store.append(undefined, id, [msg("2", "assistant", "Reply")]);
    await store.truncate(undefined, id, 0);
    expect((await store.list(undefined))[0]!.title).toBe("Explicit title");
  });

  it("returns false when renaming an unknown or foreign session", async () => {
    const store = memorySessionStore({ principal: (ctx: string) => ctx, idFactory: () => "id" });
    const { id } = await store.create("alice", { title: "Private" });
    expect(await store.rename!("bob", id, "Taken over")).toBe(false);
    expect(await store.rename!("alice", "missing", "Nope")).toBe(false);
    expect((await store.list("alice"))[0]!.title).toBe("Private");
  });
});

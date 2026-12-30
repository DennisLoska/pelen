import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createAiSettingsService } from "@pelen/kit/chat/server";
import { createLocalDemoProvider } from "../../demo/server/ai/local-provider.ts";
import { buildRouter } from "../../demo/server/ai/router.ts";
import { openDatabase } from "../../demo/server/db/database.ts";
import {
  createSqliteCapabilityLadderStore, createSqliteChatSessionStore, createSqliteCooldownStore, createSqliteDisabledModelStore, createSqliteEvalStore,
  createSqliteLadderStore, createSqliteOverrideStore, createSqliteUsageLedger, createSqliteVoiceOverrideStore,
} from "../../demo/server/db/pelen-stores.ts";
import { createTodoRepo } from "../../demo/server/db/todo-repo.ts";
import { createRedactor } from "../../demo/server/security/redact.ts";

let dir: string;
let path: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "pelen-integration-"));
  path = join(dir, "pelenloth.db");
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

/** Opens the database, runs `use`, and always closes it: each call is one server lifetime. */
async function session<T>(use: (db: Awaited<ReturnType<typeof openDatabase>>) => T | Promise<T>): Promise<T> {
  const db = await openDatabase(path);
  try {
    return await use(db);
  } finally {
    db.close();
  }
}

describe("workspace tasks", () => {
  it("round-trips a task across a reopen", async () => {
    const created = await session((db) =>
      createTodoRepo(db).createTodo({ title: "Persist me", tags: ["a", "b"], priority: "p1", estimateMinutes: 25 }));
    await session((db) => createTodoRepo(db).updateTodo(created.id, { status: "done" }));
    const reopened = await session((db) => createTodoRepo(db).getTodo(created.id));
    expect(reopened).toMatchObject({ title: "Persist me", tags: ["a", "b"], priority: "p1", status: "done" });
    expect(reopened?.completedAt).toEqual(expect.any(Number));
  });

  it("seeds once", async () => {
    const count = () => session((db) => [createTodoRepo(db).listProjects().length, createTodoRepo(db).listTodos().length]);
    expect(await count()).toEqual([4, 12]);
    expect(await count()).toEqual([4, 12]);
  });

  it("keeps a deliberately emptied workspace empty", async () => {
    await session((db) => db.exec("DELETE FROM todos; DELETE FROM projects;"));
    expect(await session((db) => createTodoRepo(db).listTodos())).toEqual([]);
  });

  it("does not seed when user_version is preset (the `empty` Seed Scenario)", async () => {
    const raw = new DatabaseSync(path);
    raw.exec("PRAGMA user_version = 1");
    raw.close();
    expect(await session((db) => createTodoRepo(db).listTodos())).toEqual([]);
  });
});

describe("kit store seams", () => {
  it("keeps chat history, and cascades its deletion", async () => {
    const id = await session(async (db) => {
      const store = createSqliteChatSessionStore<undefined>(db);
      const { id } = await store.create(undefined);
      await store.append(undefined, id, [
        { id: "m1", role: "user", content: "Hello there", createdAt: 1 },
        { id: "m2", role: "assistant", content: "Hi", createdAt: 2 },
      ]);
      return id;
    });
    await session(async (db) => {
      const store = createSqliteChatSessionStore<undefined>(db);
      expect((await store.load(undefined, id))?.map((message) => message.content)).toEqual(["Hello there", "Hi"]);
      expect(await store.list(undefined)).toMatchObject([{ id, title: "Hello there", messageCount: 2 }]);
      await store.truncate(undefined, id, 1);
      expect(await store.load(undefined, id)).toHaveLength(1);
      expect(await store.delete(undefined, id)).toBe(true);
      expect(db.prepare("SELECT * FROM chat_messages").all()).toEqual([]);
    });
  });

  it("keeps cooldowns, usage, the ladder and the override", async () => {
    const until = Date.now() + 60_000;
    await session(async (db) => {
      await createSqliteCooldownStore(db).set({ key: "k", provider: "openai", until, reason: "rate_limited" });
      await createSqliteUsageLedger(db).record({
        provider: "openai", model: "m", timestamp: Date.now(), inputTokens: 3, outputTokens: 4, estimatedCostUsd: 0.5,
      });
      const ladder = createSqliteLadderStore<undefined>(db);
      const saved = await ladder.compareAndSet(undefined, { expectedRevision: "0", routes: [{ provider: "a", model: "b" }] });
      expect(saved.ok).toBe(true);
      expect((await ladder.compareAndSet(undefined, { expectedRevision: "0", routes: null })).ok).toBe(false);
      createSqliteOverrideStore<undefined>(db).setOverride(undefined, { provider: "a", model: "b" });
    });
    await session(async (db) => {
      expect(await createSqliteCooldownStore(db).get("k")).toMatchObject({ provider: "openai", until });
      expect(await createSqliteUsageLedger(db).summary()).toMatchObject({ requests: 1, inputTokens: 3, outputTokens: 4 });
      expect((await createSqliteLadderStore<undefined>(db).read(undefined)).routes).toEqual([{ provider: "a", model: "b" }]);
      expect(createSqliteOverrideStore<undefined>(db).getOverride(undefined)).toEqual({ provider: "a", model: "b" });
    });
  });

  it("upserts eval cases by external id", async () => {
    const at = new Date(0).toISOString();
    await session(async (db) => {
      const store = createSqliteEvalStore(db);
      await store.saveDataset({ id: "d", name: "Set", revision: 1, createdAt: at, updatedAt: at });
      await store.upsertCases("d", [{ externalId: "e", input: { prompt: "one" } }]);
      await store.upsertCases("d", [{ externalId: "e", input: { prompt: "two" } }]);
    });
    const cases = await session((db) => createSqliteEvalStore(db).listCases("d"));
    expect(cases.map((item) => item.input.prompt)).toEqual(["two"]);
  });

  it("keeps Disabled Models per principal across a reopen", async () => {
    const route = { provider: "a", model: "b" };
    const storeOf = (db: Awaited<ReturnType<typeof openDatabase>>) =>
      createSqliteDisabledModelStore<{ user: string }>(db, { principal: (ctx) => ctx.user });
    await session(async (db) => {
      await storeOf(db).setDisabled({ user: "alice" }, route, true);
      await storeOf(db).setDisabled({ user: "alice" }, route, true);
    });
    await session(async (db) => {
      expect(await storeOf(db).list({ user: "alice" })).toEqual([route]);
      expect(await storeOf(db).list({ user: "bob" })).toEqual([]);
      await storeOf(db).setDisabled({ user: "alice" }, route, false);
    });
    expect(await session((db) => storeOf(db).list({ user: "alice" }))).toEqual([]);
  });

  it("adds Disabled Models to a database created before the table existed", async () => {
    const override = { provider: "a", model: "b" };
    await session((db) => createSqliteOverrideStore<undefined>(db).setOverride(undefined, override));
    const raw = new DatabaseSync(path);
    raw.exec("DROP TABLE ai_disabled_models");
    raw.close();
    await session(async (db) => {
      const store = createSqliteDisabledModelStore<undefined>(db);
      expect(await store.list(undefined)).toEqual([]);
      await store.setDisabled(undefined, override, true);
      expect(await store.list(undefined)).toEqual([override]);
      expect(createSqliteOverrideStore<undefined>(db).getOverride(undefined)).toEqual(override);
      expect(createTodoRepo(db).listTodos()).toHaveLength(12);
    });
  });

  it("keeps Voice Overrides per principal across a reopen and adds the table on upgrade", async () => {
    const voiceRoute = { provider: "pelenloth-local", model: "pelenloth-stt-accurate" };
    const storeOf = (db: Awaited<ReturnType<typeof openDatabase>>) =>
      createSqliteVoiceOverrideStore<{ user: string }>(db, { principal: (ctx) => ctx.user });
    await session((db) => {
      storeOf(db).setOverride({ user: "alice" }, voiceRoute);
    });
    await session((db) => {
      expect(storeOf(db).getOverride({ user: "alice" })).toEqual(voiceRoute);
      expect(storeOf(db).getOverride({ user: "bob" })).toBeNull();
      storeOf(db).setOverride({ user: "alice" }, null);
    });
    expect(await session((db) => storeOf(db).getOverride({ user: "alice" }))).toBeNull();

    // Simulate an older DB created before ai_voice_overrides existed
    const raw = new DatabaseSync(path);
    raw.exec("DROP TABLE ai_voice_overrides");
    raw.close();
    await session(async (db) => {
      const { router } = buildRouter(db, {});
      const voiceStore = createSqliteVoiceOverrideStore<undefined>(db);
      const service = createAiSettingsService<undefined>({
        router,
        getVoiceOverride: voiceStore.getOverride,
        setVoiceOverride: voiceStore.setOverride,
      });
      expect((await service.get(undefined)).voiceSettings?.source).toBe("defaults");
      const saved = await service.voice!.setOverride(undefined, voiceRoute);
      expect(saved.voiceSettings?.source).toBe("override");
      expect(saved.voiceSettings?.override).toEqual(voiceRoute);
    });
    await session((db) => {
      expect(createSqliteVoiceOverrideStore<undefined>(db).getOverride(undefined)).toEqual(voiceRoute);
    });
  });

  it("keeps Capability Ladders per principal and capability across a reopen and adds the table on upgrade", async () => {
    type Ctx = { user: string };
    const image = [{ provider: "pelenloth-local", model: "pelenloth-image-detailed" }];
    const embedding = [{ provider: "pelenloth-local", model: "pelenloth-embed-small-q8" }];
    const storeOf = (db: Awaited<ReturnType<typeof openDatabase>>, capability: "embedding" | "image") =>
      createSqliteCapabilityLadderStore<Ctx>(db, capability, { principal: (ctx) => ctx.user });
    const alice = { user: "alice" };
    const revision = await session(async (db) => {
      const saved = await storeOf(db, "image").compareAndSet(alice, { expectedRevision: "0", routes: image });
      if (!saved.ok) throw new Error("not saved");
      expect((await storeOf(db, "image").compareAndSet(alice, { expectedRevision: "0", routes: null })).ok).toBe(false);
      return saved.value.revision;
    });
    await session(async (db) => {
      expect(await storeOf(db, "image").read(alice)).toEqual({ revision, routes: image });
      expect(await storeOf(db, "embedding").read(alice)).toEqual({ revision: "0", routes: null });
      expect(await storeOf(db, "image").read({ user: "bob" })).toEqual({ revision: "0", routes: null });
      expect((await storeOf(db, "embedding").compareAndSet(alice, { expectedRevision: "0", routes: embedding })).ok).toBe(true);
      expect((await storeOf(db, "image").compareAndSet(alice, { expectedRevision: revision, routes: null })).ok).toBe(true);
    });
    await session(async (db) => {
      expect((await storeOf(db, "image").read(alice)).routes).toBeNull();
      expect((await storeOf(db, "embedding").read(alice)).routes).toEqual(embedding);
      createSqliteOverrideStore<undefined>(db).setOverride(undefined, embedding[0]);
    });

    // Simulate an older DB created before ai_capability_ladders existed
    const raw = new DatabaseSync(path);
    raw.exec("DROP TABLE ai_capability_ladders");
    raw.close();
    for (const pass of [1, 2]) {
      await session(async (db) => {
        expect(createSqliteOverrideStore<undefined>(db).getOverride(undefined)).toEqual(embedding[0]);
        const store = storeOf(db, "embedding");
        const { revision: current, routes } = await store.read(alice);
        expect(routes).toEqual(pass === 1 ? null : embedding);
        expect((await store.compareAndSet(alice, { expectedRevision: current, routes: embedding })).ok).toBe(true);
      });
    }
  });

  it("serves embeddings offline through a saved Capability Ladder", async () => {
    await session(async (db) => {
      const { router } = buildRouter(db, {});
      const service = createAiSettingsService<undefined>({
        router,
        capabilityLadders: {
          embedding: createSqliteCapabilityLadderStore<undefined>(db, "embedding"),
          image: createSqliteCapabilityLadderStore<undefined>(db, "image"),
        },
      });
      const q8 = { provider: "pelenloth-local", model: "pelenloth-embed-small-q8" };
      const small = { ...q8, model: "pelenloth-embed-small" };
      const saved = await service.capabilities!.save(undefined, {
        capability: "embedding", expectedRevision: "0", routes: [q8, small],
      });
      expect(saved.capabilities?.embedding?.effective).toEqual(q8);
      expect(saved.capabilities?.image?.effective?.model).toBe("pelenloth-image-fast");
      const result = await router.embed({
        input: ["review the launch copy", "review launch copy", "water the plants"],
        routes: await service.capabilities!.resolveRoutes(undefined, "embedding"),
      });
      expect(result).toMatchObject({ route: q8, dimensions: 64, space: small.model });
      const dot = (x: readonly number[], y: readonly number[]) => x.reduce((sum, value, i) => sum + value * y[i], 0);
      const [query, near, far] = result.embeddings;
      expect(dot(query, near)).toBeGreaterThan(dot(query, far));
    });
  });

  it("renames a chat per principal, redacts it, and keeps it across a reopen", async () => {
    type Ctx = { user: string };
    const storeOf = (db: Awaited<ReturnType<typeof openDatabase>>) =>
      createSqliteChatSessionStore<Ctx>(db, {
        principal: (ctx) => ctx.user,
        redactor: createRedactor({ DEMO_SECRET: "correct-horse-battery" }),
      });
    const alice = { user: "alice" };
    const { older, before } = await session(async (db) => {
      const store = storeOf(db);
      const older = (await store.create(alice)).id;
      await store.append(alice, older, [{ id: "m1", role: "user", content: "Derived", createdAt: 1 }]);
      await store.create(alice, { title: "Newer" });
      return { older, before: await store.list(alice) };
    });
    await session(async (db) => {
      const store = storeOf(db);
      expect(await store.rename!({ user: "bob" }, older, "Stolen")).toBe(false);
      expect(await store.rename!(alice, "missing", "Nope")).toBe(false);
      expect(await store.rename!(alice, older, "Plan correct-horse-battery")).toBe(true);
    });
    await session(async (db) => {
      const after = await storeOf(db).list(alice);
      expect(after.map(({ id, updatedAt }) => ({ id, updatedAt })))
        .toEqual(before.map(({ id, updatedAt }) => ({ id, updatedAt })));
      expect(after.find(({ id }) => id === older)?.title).toBe("Plan [redacted]");
    });
  });

  it("renames a row that an earlier version stored without a title", async () => {
    await session(() => undefined);
    const raw = new DatabaseSync(path);
    raw.prepare("INSERT INTO chat_sessions (id,principal,title,updatedAt) VALUES (?,?,NULL,?)").run("old", "", 5);
    raw.close();
    await session(async (db) => {
      const store = createSqliteChatSessionStore<undefined>(db);
      expect(await store.list(undefined)).toMatchObject([{ id: "old", title: "New chat" }]);
      expect(await store.rename!(undefined, "old", "Named")).toBe(true);
    });
    expect(await session((db) => createSqliteChatSessionStore<undefined>(db).list(undefined)))
      .toMatchObject([{ id: "old", title: "Named", updatedAt: 5 }]);
  });
});

describe("repeated providers", () => {
  const smart = { provider: "pelenloth-local", model: "pelenloth-smart-v1" };
  const fast = { provider: "pelenloth-local", model: "pelenloth-fast-v1" };

  it("keeps a repeated ladder across a reopen and still loads an older one", async () => {
    await session(async (db) => {
      const store = createSqliteLadderStore<undefined>(db);
      const saved = await store.compareAndSet(undefined, { expectedRevision: "0", routes: [fast, smart] });
      expect(saved.ok).toBe(true);
    });

    await session(async (db) => {
      const { router } = buildRouter(db, {});
      const service = createAiSettingsService<undefined>({
        router,
        ladderStore: createSqliteLadderStore<undefined>(db),
      });
      const snapshot = await service.get(undefined);
      expect(snapshot.ladderSettings).toMatchObject({ saved: [fast, smart], invalid: false });
      expect(snapshot.ladderRoutes).toEqual([
        { ...fast, state: "ready" },
        { ...smart, state: "ready" },
      ]);
    });

    const raw = new DatabaseSync(path);
    raw.prepare("UPDATE ai_ladders SET routes = ?").run(JSON.stringify([fast]));
    raw.close();

    await session(async (db) => {
      const { router } = buildRouter(db, {});
      const service = createAiSettingsService<undefined>({
        router,
        ladderStore: createSqliteLadderStore<undefined>(db),
      });
      const snapshot = await service.get(undefined);
      expect(snapshot.ladderSettings).toMatchObject({ saved: [fast], invalid: false });
      expect(snapshot.ladderRoutes).toEqual([{ ...fast, state: "ready" }]);
    });
  });

  it.each(["pelenloth-local", "opencode-go"])("cools down one %s model at a time", async (provider) => {
    const ladder = [
      { provider, model: "pelenloth-smart-v1" },
      { provider, model: "pelenloth-fast-v1" },
    ];
    await session(async (db) => {
      const go = provider === "opencode-go"
        ? { ...createLocalDemoProvider(), id: "opencode-go" }
        : undefined;
      const { router, cooldowns } = buildRouter(db, {}, go);
      await cooldowns.set({
        key: `${provider}/pelenloth-smart-v1`,
        provider,
        until: Date.now() + 60_000,
        reason: "rate_limited",
      });
      const result = await router.complete({ messages: [{ role: "user", content: "hello" }], ladder });
      expect(result.route).toEqual(ladder[1]);
    });
  });
});

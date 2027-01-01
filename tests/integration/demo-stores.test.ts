import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { EvalStore } from "@pelen/kit/eval/server";
import { createAiSettingsService } from "@pelen/kit/chat/server";
import { createLocalDemoProvider } from "../../demo/server/ai/local-provider.ts";
import { buildRouter } from "../../demo/server/ai/router.ts";
import { openDatabase } from "../../demo/server/db/database.ts";
import {
  createSqliteAiSettingsStore, createSqliteChatSessionStore, createSqliteCooldownStore, createSqliteEvalStore, createSqliteUsageLedger,
} from "../../demo/server/db/pelen-stores.ts";
import type { SqliteDatabase } from "../../demo/server/db/sqlite.ts";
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

  it("keeps cooldowns and usage", async () => {
    const until = Date.now() + 60_000;
    await session(async (db) => {
      await createSqliteCooldownStore(db).set({ key: "k", provider: "openai", until, reason: "rate_limited" });
      await createSqliteUsageLedger(db).record({
        provider: "openai", model: "m", timestamp: Date.now(), inputTokens: 3, outputTokens: 4, estimatedCostUsd: 0.5,
      });
    });
    await session(async (db) => {
      expect(await createSqliteCooldownStore(db).get("k")).toMatchObject({ provider: "openai", until });
      expect(await createSqliteUsageLedger(db).summary()).toMatchObject({ requests: 1, inputTokens: 3, outputTokens: 4 });
    });
  });

  it("upserts eval cases by external id", async () => {
    const at = new Date(0).toISOString();
    await session(async (db) => {
      const store = createSqliteEvalStore(db, { scope: "local" });
      await store.saveDataset({ id: "d", name: "Set", revision: 1, createdAt: at, updatedAt: at });
      await store.upsertCases("d", [{ externalId: "e", input: { prompt: "one" } }]);
      await store.upsertCases("d", [{ externalId: "e", input: { prompt: "two" } }]);
    });
    const cases = await session((db) => createSqliteEvalStore(db, { scope: "local" }).listCases("d"));
    expect(cases.map((item) => item.input.prompt)).toEqual(["two"]);
  });

  it("keeps equal eval ids of two scopes apart across a reopen", async () => {
    const at = new Date(0).toISOString();
    const scopes = ["alice", "bob"];
    const stores = (db: SqliteDatabase) => scopes.map((scope) => createSqliteEvalStore(db, { scope }));
    await session(async (db) => {
      for (const [i, store] of stores(db).entries()) {
        const name = scopes[i]!;
        await store.saveDataset({ id: "d", name, revision: 1, baselineRunId: "r", createdAt: at, updatedAt: at });
        await store.upsertCases("d", [{ id: "c", externalId: "e", input: { prompt: name } }]);
        await store.saveScorer({ id: "s", name, kind: "exact_match", weight: 1, threshold: 1, hardFail: false, enabled: true, config: {} });
        await store.saveRun({
          id: "r", datasetId: "d", datasetRevision: 1, targetId: "t", scorerIds: [], status: "completed", label: name,
          config: { concurrency: 1, passThreshold: 1, caseTimeoutMs: 1_000 }, createdAt: at,
        });
        await store.saveCaseResult({
          runId: "r", caseId: "c", status: "passed", score: i, hardFailed: false, scorerResults: [], latencyMs: 1, completedAt: at,
        });
        await store.saveHumanReview({ id: name, runId: "r", caseId: "c", reviewerId: "x", verdict: "pass", createdAt: at });
      }
    });
    const read = async (store: EvalStore) => ({
      datasets: (await store.listDatasets()).map((item) => item.name),
      dataset: (await store.getDataset("d"))?.name,
      baseline: (await store.getDataset("d"))?.baselineRunId,
      cases: (await store.listCases("d", { caseIds: ["c"] })).map((item) => item.input.prompt),
      case: (await store.getCase("d", "c"))?.input.prompt,
      scorers: (await store.listScorers()).map((item) => item.name),
      scorer: (await store.getScorer("s"))?.name,
      runs: [...(await store.listRuns()), ...(await store.listRuns("d"))].map((item) => item.label),
      run: (await store.getRun("r"))?.label,
      results: (await store.listCaseResults("r")).map((item) => item.score),
      reviews: (await store.listHumanReviews("r")).map((item) => item.id),
    });
    await session(async (db) => {
      const [alice, bob] = stores(db) as [EvalStore, EvalStore];
      const before = await read(bob);
      expect(before).toEqual({
        datasets: ["bob"], dataset: "bob", baseline: "r", cases: ["bob"], case: "bob", scorers: ["bob"], scorer: "bob",
        runs: ["bob", "bob"], run: "bob", results: [1], reviews: ["bob"],
      });
      await alice.deleteRun("r");
      await alice.deleteCase("d", "c");
      await alice.deleteScorer("s");
      expect(await read(alice)).toEqual({
        datasets: ["alice"], dataset: "alice", baseline: null, cases: [], case: undefined, scorers: [], scorer: undefined,
        runs: [], run: undefined, results: [], reviews: [],
      });
      await alice.deleteDataset("d");
      expect(await read(bob)).toEqual(before);
    });
  });

  it("keeps Disabled Models per principal across a reopen", async () => {
    const route = { provider: "a", model: "b" };
    const storeOf = (db: Awaited<ReturnType<typeof openDatabase>>) =>
      createSqliteAiSettingsStore<{ user: string }>(db, { principal: (ctx) => ctx.user });
    await session(async (db) => {
      await storeOf(db).setModelDisabled({ user: "alice" }, route, true);
      await storeOf(db).setModelDisabled({ user: "alice" }, route, true);
    });
    await session(async (db) => {
      expect(await storeOf(db).listDisabledModels({ user: "alice" })).toEqual([route]);
      expect(await storeOf(db).listDisabledModels({ user: "bob" })).toEqual([]);
      await storeOf(db).setModelDisabled({ user: "alice" }, route, false);
    });
    expect(await session((db) => storeOf(db).listDisabledModels({ user: "alice" }))).toEqual([]);
  });

  it("keeps ladders per principal and capability across a reopen", async () => {
    type Ctx = { user: string };
    const image = [{ provider: "pelenloth-local", model: "pelenloth-image-detailed" }];
    const embedding = [{ provider: "pelenloth-local", model: "pelenloth-embed-small-q8" }];
    const storeOf = (db: Awaited<ReturnType<typeof openDatabase>>) =>
      createSqliteAiSettingsStore<Ctx>(db, { principal: (ctx) => ctx.user });
    const alice = { user: "alice" };
    const unsaved = { revision: "0", routes: null };
    const revision = await session(async (db) => {
      const store = storeOf(db);
      const saved = await store.saveLadder(alice, { capability: "image", expectedRevision: "0", routes: image });
      if (!saved.ok) throw new Error("not saved");
      expect((await store.saveLadder(alice, { capability: "image", expectedRevision: "0", routes: null })).ok).toBe(false);
      return saved.value.revision;
    });
    await session(async (db) => {
      const store = storeOf(db);
      expect(await store.readLadder(alice, "image")).toEqual({ revision, routes: image });
      for (const capability of ["chat", "embedding", "transcription"] as const) {
        expect(await store.readLadder(alice, capability)).toEqual(unsaved);
      }
      expect(await store.readLadder({ user: "bob" }, "image")).toEqual(unsaved);
      expect((await store.saveLadder(alice, { capability: "embedding", expectedRevision: "0", routes: embedding })).ok).toBe(true);
      expect((await store.saveLadder(alice, { capability: "image", expectedRevision: revision, routes: null })).ok).toBe(true);
    });
    await session(async (db) => {
      const reset = await storeOf(db).readLadder(alice, "image");
      expect(reset.routes).toBeNull();
      // A reset advances the revision, so an older tab cannot overwrite it.
      expect(reset.revision).not.toBe("0");
      expect((await storeOf(db).readLadder(alice, "embedding")).routes).toEqual(embedding);
    });
  });

  it("serves embeddings offline through a saved Capability Ladder", async () => {
    await session(async (db) => {
      const { router } = buildRouter(db, {});
      const service = createAiSettingsService<undefined>({
        router,
        store: createSqliteAiSettingsStore<undefined>(db),
        capabilities: ["embedding", "image"],
      });
      const q8 = { provider: "pelenloth-local", model: "pelenloth-embed-small-q8" };
      const small = { ...q8, model: "pelenloth-embed-small" };
      const saved = await service.saveLadder(undefined, {
        capability: "embedding", expectedRevision: "0", routes: [q8, small],
      });
      expect(saved.capabilities.embedding?.effective).toEqual(q8);
      expect(saved.capabilities.image?.effective?.model).toBe("pelenloth-image-fast");
      const result = await router.embed({
        input: ["review the launch copy", "review launch copy", "water the plants"],
        routes: await service.routes(undefined, "embedding"),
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
      const store = createSqliteAiSettingsStore<undefined>(db);
      const saved = await store.saveLadder(undefined, { capability: "chat", expectedRevision: "0", routes: [fast, smart] });
      expect(saved.ok).toBe(true);
    });

    await session(async (db) => {
      const { router } = buildRouter(db, {});
      const service = createAiSettingsService<undefined>({
        router,
        store: createSqliteAiSettingsStore<undefined>(db),
      });
      const { chat } = (await service.get(undefined)).capabilities;
      expect(chat?.ladder).toMatchObject({ saved: [fast, smart], invalid: false });
      expect(chat?.routes).toEqual([
        { ...fast, state: "ready" },
        { ...smart, state: "ready" },
      ]);
    });

    const raw = new DatabaseSync(path);
    raw.prepare("UPDATE ai_capability_ladders SET routes = ? WHERE capability = 'chat'").run(JSON.stringify([fast]));
    raw.close();

    await session(async (db) => {
      const { router } = buildRouter(db, {});
      const service = createAiSettingsService<undefined>({
        router,
        store: createSqliteAiSettingsStore<undefined>(db),
      });
      const { chat } = (await service.get(undefined)).capabilities;
      expect(chat?.ladder).toMatchObject({ saved: [fast], invalid: false });
      expect(chat?.routes).toEqual([{ ...fast, state: "ready" }]);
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

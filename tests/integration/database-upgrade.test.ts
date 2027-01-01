import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";
import { openDatabase } from "../../demo/server/db/database.ts";
import { createSqliteAiSettingsStore, createSqliteChatSessionStore } from "../../demo/server/db/pelen-stores.ts";
import type { SqliteDatabase } from "../../demo/server/db/sqlite.ts";
import { createTodoRepo } from "../../demo/server/db/todo-repo.ts";
import { createDatabaseV1 } from "./fixtures/database-v1.ts";
import { createDatabaseV2, V2_CHAT_LADDER, V2_IMAGE_LADDER } from "./fixtures/database-v2.ts";

// Upgrade pattern: every historical schema gets a frozen fixture. Never edit a fixture to match a new
// schema; add a migration to openDatabase() instead. Add database-v<n>.ts when a schema ships.
const HISTORY = [["v1 (0.3.1)", createDatabaseV1], ["v2 (0.15.0)", createDatabaseV2]] as const;

let dir: string;
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), "pelen-upgrade-")); });
afterEach(() => rmSync(dir, { recursive: true, force: true }));

it.each(HISTORY)("upgrades a %s database without losing data", async (_label, create) => {
  const path = join(dir, "old.db");
  create(path);
  // Open twice: a migration must also be safe to run again.
  for (const pass of [1, 2]) {
    const db = await openDatabase(path);
    try {
      const repo = createTodoRepo(db);
      expect(repo.listProjects().map((project) => project.name)).toEqual(["Legacy project"]);
      expect(repo.getTodo("legacy-todo")).toMatchObject({ title: "Legacy task", tags: ["old"], projectId: "legacy-project" });
      const added = repo.createTodo({ title: `Added after upgrade ${pass}` });
      expect(repo.updateTodo(added.id, { status: "done", priority: "p0" })).toMatchObject({ status: "done", priority: "p0" });
      expect(repo.updateTodo("legacy-todo", { description: `pass ${pass}` }).description).toBe(`pass ${pass}`);
      expect(repo.getAnalytics().total).toBe(1 + pass);
      const chat = createSqliteChatSessionStore<undefined>(db);
      expect((await chat.load(undefined, "legacy-session"))?.[0]?.content).toBe("Old question");
    } finally {
      db.close();
    }
  }
});

it("keeps saved ladders and Disabled Models of a v2 database and drops the tables they replace", async () => {
  const path = join(dir, "old.db");
  createDatabaseV2(path);
  for (const pass of [1, 2]) {
    const db = await openDatabase(path);
    try {
      const store = createSqliteAiSettingsStore<undefined>(db);
      const chat = await store.readLadder(undefined, "chat");
      expect(chat.routes).toEqual(V2_CHAT_LADDER);
      if (pass === 1) expect(chat.revision).toBe("chat-revision");
      expect(await store.readLadder(undefined, "image")).toEqual({ revision: "image-revision", routes: V2_IMAGE_LADDER });
      expect(await store.readLadder(undefined, "transcription")).toEqual({ revision: "0", routes: null });
      expect(await store.listDisabledModels(undefined)).toEqual([
        { provider: "pelenloth-local", model: "pelenloth-reasoning-v1" },
      ]);
      const old = "SELECT name FROM sqlite_master WHERE name IN ('ai_ladders','ai_overrides','ai_voice_overrides')";
      expect(db.prepare(old).all()).toEqual([]);
      // Written after the upgrade, so the second pass proves that the migration does not run over it.
      const write = { capability: "chat", expectedRevision: chat.revision, routes: V2_CHAT_LADDER } as const;
      expect((await store.saveLadder(undefined, write)).ok).toBe(true);
    } finally {
      db.close();
    }
  }
});

type ColumnShape = { type: string; notnull: number; dflt_value: unknown; pk: number };

function schemaShape(db: SqliteDatabase): { columns: Record<string, ColumnShape>; indexes: string[] } {
  const tables = db
    .prepare<{ name: string }>(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name",
    )
    .all();
  const columns: Record<string, ColumnShape> = {};
  for (const { name } of tables) {
    const tableColumns = db
      .prepare<{ name: string; type: string; notnull: number; dflt_value: unknown; pk: number }>(
        `PRAGMA table_info("${name.replaceAll('"', '""')}")`,
      )
      .all()
      .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    for (const column of tableColumns) {
      columns[`${name}.${column.name}`] = {
        type: column.type,
        notnull: column.notnull,
        dflt_value: column.dflt_value,
        pk: column.pk,
      };
    }
  }
  const indexes = db
    .prepare<{ name: string }>(
      "SELECT name FROM sqlite_master WHERE type = 'index' AND name NOT LIKE 'sqlite_%' ORDER BY name",
    )
    .all()
    .map((index) => index.name);
  return { columns, indexes };
}

it.each(HISTORY)("gives an upgraded %s database the same tables and columns as a fresh one", async (_label, create) => {
  const upgradedPath = join(dir, "old.db");
  create(upgradedPath);
  const upgraded = await openDatabase(upgradedPath);
  let upgradedShape: ReturnType<typeof schemaShape>;
  try {
    upgradedShape = schemaShape(upgraded);
  } finally {
    upgraded.close();
  }
  const fresh = await openDatabase(join(dir, "fresh.db"));
  let freshShape: ReturnType<typeof schemaShape>;
  try {
    freshShape = schemaShape(fresh);
  } finally {
    fresh.close();
  }
  expect(upgradedShape).toEqual(freshShape);
});

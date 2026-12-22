import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";
import { openDatabase } from "../../demo/server/db/database.ts";
import { createSqliteChatSessionStore } from "../../demo/server/db/pelen-stores.ts";
import { createTodoRepo } from "../../demo/server/db/todo-repo.ts";
import { createDatabaseV1 } from "./fixtures/database-v1.ts";

// Upgrade pattern: every historical schema gets a frozen fixture. Never edit a fixture to match a new
// schema; add a migration to openDatabase() instead. Add database-v<n>.ts when a schema ships.
const HISTORY = [["v1 (0.3.1)", createDatabaseV1]] as const;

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

import { statSync } from "node:fs";
import {
  AiTriageChangeSchema,
  ProjectCreateInputSchema,
  TodoActivitySchema,
  TodoCreateInputSchema,
  TodoFilterInputSchema,
  TodoUpdateInputSchema,
  type AiTriageChange,
  type DbStats,
  type Project,
  type ProjectCreateInput,
  type Todo,
  type TodoActivity,
  type TodoAnalytics,
  type TodoCreateInput,
  type TodoFilterInput,
  type TodoUpdateInput,
} from "../../shared/types.ts";
import type { Redactor } from "../security/redact.ts";
import type { SqliteDatabase, SqlValue } from "./sqlite.ts";

// Due dates are calendar days in the local workspace, independent of UTC offsets and DST.
export function localDate(time: number, offset = 0): string {
  const date = new Date(time);
  date.setDate(date.getDate() + offset);
  return [date.getFullYear(), date.getMonth() + 1, date.getDate()]
    .map((part) => String(part).padStart(2, "0"))
    .join("-");
}

type TodoRow = Omit<Todo, "tags" | "aiPlan"> & { tags: string; aiPlan: string };
type ActivityRow = Omit<TodoActivity, "before" | "after"> & { before: string | null; after: string | null };
type ActivityInput = Omit<TodoActivity, "id" | "createdAt"> & { createdAt?: number };

function decodeTodo(row: TodoRow): Todo {
  return { ...row, tags: JSON.parse(row.tags) as Todo["tags"], aiPlan: JSON.parse(row.aiPlan) as Todo["aiPlan"] };
}

export function insertTodo(db: SqliteDatabase, todo: Todo): void {
  db.prepare(`INSERT INTO todos (
    id, title, description, status, priority, tags, dueDate, estimateMinutes, energyLevel,
    projectId, parentId, position, aiSummary, aiPlan, createdAt, updatedAt, completedAt
  ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
    todo.id,
    todo.title,
    todo.description,
    todo.status,
    todo.priority,
    JSON.stringify(todo.tags),
    todo.dueDate,
    todo.estimateMinutes,
    todo.energyLevel,
    todo.projectId,
    todo.parentId,
    todo.position,
    todo.aiSummary,
    JSON.stringify(todo.aiPlan),
    todo.createdAt,
    todo.updatedAt,
    todo.completedAt,
  );
}

function isOverdue(todo: Pick<Todo, "status" | "dueDate">, today: string): boolean {
  return todo.dueDate !== null && todo.dueDate < today && todo.status !== "done" && todo.status !== "archived";
}

export interface TodoRepoOptions {
  redactor?: Redactor;
}

export function createTodoRepo(db: SqliteDatabase, options: TodoRepoOptions = {}) {
  const redactor = options.redactor;

  const listProjects = (): Project[] =>
    db.prepare<Project>("SELECT * FROM projects ORDER BY createdAt, rowid").all();

  const getProject = (id: string): Project | null =>
    db.prepare<Project>("SELECT * FROM projects WHERE id=?").get(id) ?? null;

  const createProject = (input: ProjectCreateInput): Project =>
    db.transaction(() => {
      const { name, description = "", colorToken = "--chart-0" } = ProjectCreateInputSchema.parse(input);
      const base = name.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-|-$/g, "") || "project";
      let slug = base;
      const exists = db.prepare("SELECT 1 FROM projects WHERE slug=?");
      for (let suffix = 2; exists.get(slug); suffix++) slug = `${base}-${suffix}`;
      const project: Project = {
        id: crypto.randomUUID(),
        name,
        slug,
        colorToken,
        description,
        createdAt: Date.now(),
      };
      db.prepare(`INSERT INTO projects (id,name,slug,colorToken,description,createdAt)
        VALUES (?,?,?,?,?,?)`).run(
        project.id,
        project.name,
        project.slug,
        project.colorToken,
        project.description,
        project.createdAt,
      );
      return project;
    });

  const deleteProject = (id: string): boolean =>
    db.prepare("DELETE FROM projects WHERE id=?").run(id).changes > 0;

  function recordActivity(input: ActivityInput): TodoActivity {
    const entry = TodoActivitySchema.parse({
      ...input,
      id: crypto.randomUUID(),
      createdAt: input.createdAt ?? Date.now(),
    });
    const scrubbedBefore = entry.before && redactor ? redactor.redactUnknown(entry.before) : entry.before;
    const scrubbedAfter = entry.after && redactor ? redactor.redactUnknown(entry.after) : entry.after;
    const scrubbedNote = entry.note !== null && redactor ? redactor.redact(entry.note) : entry.note;
    const stored: TodoActivity = {
      ...entry,
      before: scrubbedBefore,
      after: scrubbedAfter,
      note: scrubbedNote,
    };
    db.prepare(`INSERT INTO todo_activity (id,todoId,actor,action,before,after,note,createdAt)
      VALUES (?,?,?,?,?,?,?,?)`).run(
      stored.id,
      stored.todoId,
      stored.actor,
      stored.action,
      stored.before ? JSON.stringify(stored.before) : null,
      stored.after ? JSON.stringify(stored.after) : null,
      stored.note,
      stored.createdAt,
    );
    return stored;
  }

  function listActivity(opts: { todoId?: string; limit?: number } = {}): TodoActivity[] {
    const { todoId, limit = 50 } = opts;
    const where = todoId === undefined ? "" : "WHERE todoId = ?";
    const args: SqlValue[] = todoId === undefined ? [Math.max(0, Math.floor(limit))] : [todoId, Math.max(0, Math.floor(limit))];
    return db
      .prepare<ActivityRow>(`SELECT * FROM todo_activity ${where} ORDER BY createdAt DESC, rowid DESC LIMIT ?`)
      .all(...args)
      .map((row) => ({
        ...row,
        before: row.before === null ? null : (JSON.parse(row.before) as Record<string, unknown>),
        after: row.after === null ? null : (JSON.parse(row.after) as Record<string, unknown>),
      }));
  }

  function getTodo(id: string): Todo | null {
    const row = db.prepare<TodoRow>("SELECT * FROM todos WHERE id=?").get(id);
    return row ? decodeTodo(row) : null;
  }

  function listTodos(filter: TodoFilterInput = {}): Todo[] {
    const f = TodoFilterInputSchema.parse(filter);
    const conditions: string[] = [];
    const args: SqlValue[] = [];
    for (const field of ["projectId", "parentId", "energyLevel"] as const) {
      if (f[field] !== undefined) {
        conditions.push(`${field} IS ?`);
        args.push(f[field]);
      }
    }
    for (const field of ["status", "priority"] as const) {
      const value = f[field];
      if (value !== undefined) {
        conditions.push(`${field} IN (SELECT value FROM json_each(?))`);
        args.push(JSON.stringify(Array.isArray(value) ? value : [value]));
      }
    }
    if (f.dueFrom) {
      conditions.push("dueDate >= ?");
      args.push(f.dueFrom);
    }
    if (f.dueTo) {
      conditions.push("dueDate <= ?");
      args.push(f.dueTo);
    }
    if (f.overdue !== undefined) {
      conditions.push(`${f.overdue ? "" : "NOT"} (dueDate IS NOT NULL AND dueDate < ? AND status NOT IN ('done','archived'))`);
      args.push(localDate(Date.now()));
    }
    if (f.tags?.length) {
      conditions.push("NOT EXISTS (SELECT 1 FROM json_each(?) t WHERE t.value NOT IN (SELECT value FROM json_each(todos.tags)))");
      args.push(JSON.stringify(f.tags));
    }
    const where = conditions.length ? "WHERE " + conditions.join(" AND ") : "";
    const needle = f.search?.toLowerCase();
    const todos: Todo[] = [];
    if (f.limit === 0) return todos;
    const stmt = db.prepare<TodoRow>(`SELECT * FROM todos ${where} ORDER BY position, rowid`);
    for (const row of stmt.iterate(...args)) {
      const todo = decodeTodo(row);
      if (needle && ![todo.title, todo.description, ...todo.tags].some((s) => s.toLowerCase().includes(needle))) {
        continue;
      }
      todos.push(todo);
      if (todos.length === f.limit) break;
    }
    return todos;
  }

  const createTodo = (input: TodoCreateInput, actor: TodoActivity["actor"] = "user"): Todo =>
    db.transaction(() => {
      const data = TodoCreateInputSchema.parse(input);
      const now = Date.now();
      const nextPos = db.prepare<{ next: number }>("SELECT coalesce(max(position)+1,0) AS next FROM todos").get()?.next ?? 0;
      const todo: Todo = {
        id: crypto.randomUUID(),
        title: data.title,
        description: data.description ?? "",
        status: data.status ?? "inbox",
        priority: data.priority ?? "p2",
        tags: data.tags ?? [],
        dueDate: data.dueDate ?? null,
        estimateMinutes: data.estimateMinutes ?? null,
        energyLevel: data.energyLevel ?? "medium",
        projectId: data.projectId ?? null,
        parentId: data.parentId ?? null,
        position: data.position ?? nextPos,
        aiSummary: data.aiSummary ?? null,
        aiPlan: data.aiPlan ?? [],
        createdAt: now,
        updatedAt: now,
        completedAt: data.status === "done" ? now : null,
      };
      insertTodo(db, todo);
      recordActivity({ todoId: todo.id, actor, action: "created", before: null, after: todo, note: null });
      return todo;
    });

  function applyUpdate(
    id: string,
    patch: TodoUpdateInput,
    actor: TodoActivity["actor"],
    note: string | null,
    action?: string,
  ): Todo {
    const before = getTodo(id);
    if (!before) throw new Error("Todo not found");
    const changes = TodoUpdateInputSchema.parse(patch);
    if (
      changes.parentId &&
      db
        .prepare(`
          WITH RECURSIVE ancestors(id, parentId) AS (
            SELECT id, parentId FROM todos WHERE id=?
            UNION SELECT t.id, t.parentId FROM todos t JOIN ancestors a ON t.id=a.parentId
          ) SELECT 1 FROM ancestors WHERE id=?`)
        .get(changes.parentId, id)
    ) {
      throw new Error("A task cannot be its own ancestor");
    }
    const now = Date.now();
    // Optional form fields can be undefined. Only explicit null clears a stored value.
    const defined = Object.fromEntries(Object.entries(changes).filter(([, value]) => value !== undefined));
    const todo: Todo = { ...before, ...defined, updatedAt: now };
    if (todo.status !== before.status) {
      if (todo.status === "done") todo.completedAt = now;
      else if (todo.status !== "archived") todo.completedAt = null;
    }
    db.prepare(`UPDATE todos SET title=?, description=?, status=?, priority=?,
      tags=?, dueDate=?, estimateMinutes=?, energyLevel=?,
      projectId=?, parentId=?, position=?, aiSummary=?, aiPlan=?,
      updatedAt=?, completedAt=? WHERE id=?`).run(
      todo.title,
      todo.description,
      todo.status,
      todo.priority,
      JSON.stringify(todo.tags),
      todo.dueDate,
      todo.estimateMinutes,
      todo.energyLevel,
      todo.projectId,
      todo.parentId,
      todo.position,
      todo.aiSummary,
      JSON.stringify(todo.aiPlan),
      todo.updatedAt,
      todo.completedAt,
      todo.id,
    );
    action ??= changes.aiPlan ? "breakdown" : todo.status === "done" && before.status !== "done" ? "completed" : "updated";
    recordActivity({ todoId: id, actor, action, before, after: todo, note, createdAt: now });
    return todo;
  }

  const updateTodo = (
    id: string,
    patch: TodoUpdateInput,
    actor: TodoActivity["actor"] = "user",
    note: string | null = null,
  ): Todo => db.transaction(() => applyUpdate(id, patch, actor, note));

  const bulkApplyTriage = (changes: readonly AiTriageChange[], note?: string): Todo[] =>
    db.transaction(() =>
      changes.map((change) => {
        const { todoId, patch, reason } = AiTriageChangeSchema.parse(change);
        return applyUpdate(todoId, patch, "ai", note ?? reason, "triage");
      }),
    );

  const deleteTodo = (id: string): boolean =>
    db.transaction(() => {
      const before = getTodo(id);
      if (!before) return false;
      db.prepare("DELETE FROM todos WHERE id=?").run(id);
      recordActivity({ todoId: id, action: "deleted", actor: "user", before, after: null, note: null });
      return true;
    });

  function computeAnalytics(): TodoAnalytics {
    const now = Date.now();
    const today = localDate(now);
    const byStatus = { inbox: 0, todo: 0, in_progress: 0, review: 0, done: 0, archived: 0 };
    const byPriority = { p0: 0, p1: 0, p2: 0, p3: 0 };
    const projects = new Map<string | null, TodoAnalytics["byProject"][number]>();
    for (const { id, name } of listProjects()) projects.set(id, { projectId: id, name, total: 0, completed: 0 });
    const dailyVelocity = Array.from({ length: 14 }, (_, i) => ({ date: localDate(now, i - 13), completed: 0 }));
    let total = 0;
    let overdueCount = 0;
    let totalEstimateMinutes = 0;
    let estimated = 0;
    type StatsRow = Pick<Todo, "status" | "priority" | "projectId" | "dueDate" | "estimateMinutes" | "completedAt">;
    const stmt = db.prepare<StatsRow>("SELECT status, priority, projectId, dueDate, estimateMinutes, completedAt FROM todos");
    for (const row of stmt.iterate()) {
      total++;
      byStatus[row.status]++;
      byPriority[row.priority]++;
      if (isOverdue(row, today)) overdueCount++;
      if (row.estimateMinutes !== null) {
        totalEstimateMinutes += row.estimateMinutes;
        estimated++;
      }
      if (!projects.has(row.projectId)) {
        projects.set(null, { projectId: null, name: "Unassigned", total: 0, completed: 0 });
      }
      const project = projects.get(row.projectId)!;
      project.total++;
      if (row.status === "done") project.completed++;
      if (row.completedAt !== null) {
        const date = localDate(row.completedAt);
        const bucket = dailyVelocity.find((day) => day.date === date);
        if (bucket) bucket.completed++;
      }
    }
    const visible = total - byStatus.archived;
    return {
      total,
      completed: byStatus.done,
      active: visible - byStatus.done,
      completionRate: visible ? byStatus.done / visible : 0,
      byStatus,
      byPriority,
      byProject: [...projects.values()],
      dailyVelocity,
      overdueCount,
      totalEstimateMinutes,
      avgEstimateMinutes: estimated ? totalEstimateMinutes / estimated : 0,
      recentActivity: listActivity({ limit: 12 }),
    };
  }

  const getAnalytics = (): TodoAnalytics => db.transaction(computeAnalytics);

  function getDbStats(dbPath = db.filename): DbStats {
    const names = db
      .prepare<{ name: string }>(
        "SELECT name FROM sqlite_schema WHERE type='table' AND name NOT GLOB 'sqlite_*' ORDER BY name",
      )
      .all();
    const tables = names.map(({ name }) => {
      const sql = `SELECT count(*) AS rowCount FROM "${name.replaceAll('"', '""')}"`;
      return { name, rowCount: db.prepare<{ rowCount: number }>(sql).get()?.rowCount ?? 0 };
    });
    const fileSizeBytes = dbPath === ":memory:" ? 0 : statSync(dbPath, { throwIfNoEntry: false })?.size ?? 0;
    return { dbPath, fileSizeBytes, tables };
  }

  return {
    listProjects,
    getProject,
    createProject,
    deleteProject,
    listTodos,
    getTodo,
    createTodo,
    updateTodo,
    deleteTodo,
    bulkApplyTriage,
    listActivity,
    recordActivity,
    getAnalytics,
    getDbStats,
  };
}

export type TodoRepo = ReturnType<typeof createTodoRepo>;

import { resolve } from "node:path";
import type { AiPlanStep, Todo, TodoCreateInput } from "../../shared/types.ts";
import { openSqlite, type SqliteDatabase } from "./sqlite.ts";
import { createTodoRepo, insertTodo, localDate } from "./todo-repo.ts";

const DEFAULT_DB_PATH = resolve(import.meta.dirname, "../../data/pelenloth.db");

const schema = `
  CREATE TABLE IF NOT EXISTS projects (
    id TEXT PRIMARY KEY, name TEXT NOT NULL, slug TEXT NOT NULL UNIQUE,
    colorToken TEXT NOT NULL, description TEXT NOT NULL, createdAt INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS todos (
    id TEXT PRIMARY KEY, title TEXT NOT NULL, description TEXT NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('inbox','todo','in_progress','review','done','archived')),
    priority TEXT NOT NULL CHECK (priority IN ('p0','p1','p2','p3')),
    tags TEXT NOT NULL CHECK (json_valid(tags)), dueDate TEXT, estimateMinutes INTEGER,
    energyLevel TEXT NOT NULL CHECK (energyLevel IN ('low','medium','high')),
    projectId TEXT REFERENCES projects(id) ON DELETE SET NULL,
    parentId TEXT REFERENCES todos(id) ON DELETE SET NULL,
    position REAL NOT NULL, aiSummary TEXT, aiPlan TEXT NOT NULL CHECK (json_valid(aiPlan)),
    createdAt INTEGER NOT NULL, updatedAt INTEGER NOT NULL, completedAt INTEGER
  );
  CREATE INDEX IF NOT EXISTS todos_project ON todos(projectId);
  CREATE INDEX IF NOT EXISTS todos_parent ON todos(parentId);
  CREATE INDEX IF NOT EXISTS todos_position ON todos(position);
  -- Retain the audit trail (including the final snapshot) after a task is deleted.
  CREATE TABLE IF NOT EXISTS todo_activity (
    id TEXT PRIMARY KEY, todoId TEXT NOT NULL, actor TEXT NOT NULL CHECK (actor IN ('ai','user')),
    action TEXT NOT NULL, before TEXT, after TEXT, note TEXT, createdAt INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS activity_time ON todo_activity(createdAt);
  CREATE INDEX IF NOT EXISTS activity_todo ON todo_activity(todoId, createdAt);

  CREATE TABLE IF NOT EXISTS ai_cooldowns (
    key TEXT PRIMARY KEY, provider TEXT NOT NULL, until INTEGER NOT NULL, reason TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS ai_usage (
    provider TEXT NOT NULL, model TEXT NOT NULL, timestamp INTEGER NOT NULL,
    inputTokens INTEGER NOT NULL, outputTokens INTEGER NOT NULL, cachedInputTokens INTEGER,
    estimatedCostUsd REAL NOT NULL, pricingKnown INTEGER, tokensReported INTEGER,
    scope TEXT, sessionId TEXT, tags TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS usage_time ON ai_usage(timestamp);
  CREATE INDEX IF NOT EXISTS usage_provider_time ON ai_usage(provider, timestamp);
  CREATE INDEX IF NOT EXISTS usage_session ON ai_usage(sessionId);
  CREATE TABLE IF NOT EXISTS chat_sessions (
    id TEXT PRIMARY KEY, principal TEXT NOT NULL, title TEXT, updatedAt INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS sessions_owner ON chat_sessions(principal, updatedAt);
  CREATE TABLE IF NOT EXISTS chat_messages (
    sessionId TEXT NOT NULL REFERENCES chat_sessions(id) ON DELETE CASCADE,
    position INTEGER NOT NULL, message TEXT NOT NULL, PRIMARY KEY (sessionId, position)
  );
  CREATE TABLE IF NOT EXISTS ai_capability_ladders (
    principal TEXT NOT NULL, capability TEXT NOT NULL, revision TEXT NOT NULL, routes TEXT,
    PRIMARY KEY (principal, capability)
  );
  CREATE TABLE IF NOT EXISTS ai_disabled_models (
    principal TEXT NOT NULL, provider TEXT NOT NULL, model TEXT NOT NULL,
    PRIMARY KEY (principal, provider, model)
  );
`;

// Every key starts with the scope that owns the row, so equal ids in two scopes never collide.
const evalSchema = `
  CREATE TABLE IF NOT EXISTS eval_datasets (
    scope TEXT NOT NULL, id TEXT NOT NULL, data TEXT NOT NULL, PRIMARY KEY (scope, id)
  );
  CREATE TABLE IF NOT EXISTS eval_cases (
    scope TEXT NOT NULL, datasetId TEXT NOT NULL, id TEXT NOT NULL, externalId TEXT, data TEXT NOT NULL,
    PRIMARY KEY (scope, datasetId, id), UNIQUE (scope, datasetId, externalId),
    FOREIGN KEY (scope, datasetId) REFERENCES eval_datasets(scope, id) ON DELETE CASCADE
  );
  CREATE TABLE IF NOT EXISTS eval_scorers (
    scope TEXT NOT NULL, id TEXT NOT NULL, data TEXT NOT NULL, PRIMARY KEY (scope, id)
  );
  CREATE TABLE IF NOT EXISTS eval_runs (
    scope TEXT NOT NULL, id TEXT NOT NULL, datasetId TEXT NOT NULL, data TEXT NOT NULL,
    PRIMARY KEY (scope, id),
    FOREIGN KEY (scope, datasetId) REFERENCES eval_datasets(scope, id) ON DELETE CASCADE
  );
  CREATE INDEX IF NOT EXISTS runs_dataset ON eval_runs(scope, datasetId);
  CREATE TABLE IF NOT EXISTS eval_case_results (
    scope TEXT NOT NULL, runId TEXT NOT NULL, caseId TEXT NOT NULL, data TEXT NOT NULL,
    PRIMARY KEY (scope, runId, caseId),
    FOREIGN KEY (scope, runId) REFERENCES eval_runs(scope, id) ON DELETE CASCADE
  );
  CREATE TABLE IF NOT EXISTS eval_human_reviews (
    scope TEXT NOT NULL, runId TEXT NOT NULL, caseId TEXT NOT NULL, reviewerId TEXT NOT NULL, data TEXT NOT NULL,
    PRIMARY KEY (scope, runId, caseId, reviewerId),
    FOREIGN KEY (scope, runId) REFERENCES eval_runs(scope, id) ON DELETE CASCADE
  );
`;

/** Moves the chat ladder of an older database next to the other ladders and drops the tables it replaces. */
function mergeLadders(db: SqliteDatabase): void {
  if (db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='ai_ladders'").get()) {
    db.exec(`INSERT OR IGNORE INTO ai_capability_ladders (principal,capability,revision,routes)
      SELECT principal,'chat',revision,routes FROM ai_ladders`);
  }
  db.exec(`DROP TABLE IF EXISTS ai_ladders;
    DROP TABLE IF EXISTS ai_overrides;
    DROP TABLE IF EXISTS ai_voice_overrides;`);
}

/** Scope of the demo's only user, which also owns the eval data written before scopes existed. */
export const LOCAL_SCOPE = "local";

/** Parents first. */
const EVAL_TABLES = [
  "eval_datasets",
  "eval_cases",
  "eval_scorers",
  "eval_runs",
  "eval_case_results",
  "eval_human_reviews",
];

function columnsOf(db: SqliteDatabase, table: string): string[] {
  return db.prepare<{ name: string }>(`PRAGMA table_info(${table})`).all().map((column) => column.name);
}

/** SQLite cannot change a primary key, so older eval tables are rebuilt and their rows move to the local scope. */
function createEvalTables(db: SqliteDatabase): void {
  const old = columnsOf(db, "eval_datasets");
  if (old.length === 0 || old.includes("scope")) {
    db.exec(evalSchema);
    return;
  }
  db.exec("DROP INDEX IF EXISTS runs_dataset");
  for (const table of EVAL_TABLES) db.exec(`ALTER TABLE ${table} RENAME TO old_${table}`);
  db.exec(evalSchema);
  // Reviews had no principal. Keep them editable by the local user instead of adding a second reviewer.
  db.exec(`UPDATE OR IGNORE old_eval_human_reviews
    SET reviewerId='${LOCAL_SCOPE}', data=json_set(data,'$.reviewerId','${LOCAL_SCOPE}') WHERE reviewerId='anonymous'`);
  for (const table of EVAL_TABLES) {
    const columns = columnsOf(db, `old_${table}`).join(",");
    db.exec(`INSERT INTO ${table} (scope,${columns}) SELECT '${LOCAL_SCOPE}',${columns} FROM old_${table} ORDER BY rowid`);
  }
  for (const table of [...EVAL_TABLES].reverse()) db.exec(`DROP TABLE old_${table}`);
}

export async function openDatabase(dbPath?: string): Promise<SqliteDatabase> {
  const resolvedPath = dbPath?.trim() || DEFAULT_DB_PATH;
  const db = await openSqlite(resolvedPath);
  try {
    db.transaction(() => {
      db.exec(schema);
      mergeLadders(db);
      createEvalTables(db);
      // A deliberately emptied workspace must stay empty across restarts.
      const version = db.prepare<{ user_version: number }>("PRAGMA user_version").get();
      if ((version?.user_version ?? 0) === 0) {
        if (!db.prepare("SELECT 1 FROM projects LIMIT 1").get()) seed(db);
        db.exec("PRAGMA user_version = 1");
      }
    });
    return db;
  } catch (error) {
    db.close();
    throw error;
  }
}

function seed(db: SqliteDatabase): void {
  const repo = createTodoRepo(db);
  const projects = [
    ["Core Product", "Polish the workspace and remove friction from everyday planning."],
    ["AI & Evals", "Measure the quality, reliability and cost of task suggestions."],
    ["Growth & Launch", "Coordinate the private beta and collect feedback from early teams."],
    ["Personal Focus", "Make time for deep work, reading and reflection."],
  ].map(([name, description], i) => repo.createProject({ name, description, colorToken: `--chart-${i}` }));
  const [core, ai, launch, personal] = projects;
  const now = Date.now();
  const day = 86_400_000;
  const due = (offset: number) => localDate(now, offset);
  const plan = (...steps: [string, string, number, AiPlanStep["tone"]][]): AiPlanStep[] =>
    steps.map(([label, detail, estimateMinutes, tone]) => ({
      id: crypto.randomUUID(),
      label,
      detail,
      estimateMinutes,
      tone,
    }));
  const tasks: TodoCreateInput[] = [
    {
      title: "Sort feedback from the first five teams",
      projectId: launch.id,
      description: "Pull recurring problems and direct quotes out of the beta call notes.",
      tags: ["research", "beta"],
      priority: "p2",
      energyLevel: "medium",
      estimateMinutes: 35,
    },
    {
      title: "Explore a shortcut for quick capture",
      projectId: core.id,
      description: "Check collisions with browser and operating system shortcuts before choosing a key.",
      tags: ["keyboard", "ux"],
      priority: "p3",
      energyLevel: "low",
      estimateMinutes: 15,
    },
    {
      title: "Send the beta access links",
      projectId: launch.id,
      status: "todo",
      description: "Confirm the invited workspace owners and send each team its onboarding link.",
      priority: "p0",
      tags: ["launch", "email"],
      dueDate: due(-1),
      estimateMinutes: 20,
      energyLevel: "low",
      aiSummary: "Overdue and blocking onboarding. Clear this before the first focus block.",
      aiPlan: plan(
        ["Check recipients", "Match each address to the invite list.", 5, "pending"],
        ["Send invites", "Include the feedback form and office hours.", 15, "pending"],
      ),
    },
    {
      title: "Calibrate the triage scorer",
      projectId: ai.id,
      status: "in_progress",
      description: "Compare priority predictions with human labels on ambiguous support requests.",
      priority: "p0",
      tags: ["eval", "triage"],
      dueDate: due(0),
      estimateMinutes: 90,
      energyLevel: "high",
      aiSummary: "Inspect false positives before raising the pass threshold.",
      aiPlan: plan(
        ["Select edge cases", "Include vague deadlines and blocked tasks.", 20, "success"],
        ["Review mismatches", "Compare each prediction with the human rubric.", 45, "running"],
        ["Pin a baseline", "Record the accepted run and its cost.", 25, "pending"],
      ),
    },
    {
      title: "Refine the board’s empty states",
      projectId: core.id,
      status: "in_progress",
      description: "Show a useful next action for empty columns, including filtered views.",
      priority: "p1",
      tags: ["design", "board"],
      dueDate: due(1),
      estimateMinutes: 60,
      energyLevel: "medium",
      aiSummary: "Keep copy concise and distinguish an empty list from a filter with no matches.",
      aiPlan: plan(
        ["Draft copy", "Write one action for each state.", 15, "success"],
        ["Wire up actions", "Clear filters or focus the new task field.", 30, "running"],
        ["Check narrow screens", "Review wrapped labels and tab order.", 15, "pending"],
      ),
    },
    {
      title: "Review launch page copy",
      projectId: launch.id,
      status: "review",
      description: "Check the pricing paragraph against the beta terms and sign off on the FAQ.",
      priority: "p1",
      tags: ["copy", "launch"],
      dueDate: due(0),
      estimateMinutes: 25,
      energyLevel: "low",
    },
    {
      title: "Plan two distraction-free mornings",
      projectId: personal.id,
      status: "todo",
      description: "Block the calendar and move short meetings into a single afternoon.",
      priority: "p2",
      tags: ["planning"],
      dueDate: due(2),
      estimateMinutes: 15,
      energyLevel: "low",
    },
    {
      title: "Compare cost per successful capture",
      projectId: ai.id,
      status: "todo",
      description: "Break down recent usage by model and flag routes with missing pricing.",
      priority: "p1",
      tags: ["cost", "eval"],
      dueDate: due(3),
      estimateMinutes: 50,
      energyLevel: "high",
    },
    {
      title: "Walk through the keyboard navigation flow",
      projectId: core.id,
      status: "review",
      description: "Confirm focus returns to the edited card after the detail panel closes.",
      priority: "p2",
      tags: ["accessibility"],
      dueDate: due(1),
      estimateMinutes: 25,
      energyLevel: "medium",
    },
    {
      title: "Share the weekly progress note",
      projectId: launch.id,
      status: "done",
      description: "Summarize beta signups and the top three requests in the team update.",
      priority: "p2",
      tags: ["beta"],
      dueDate: due(0),
      estimateMinutes: 20,
      energyLevel: "low",
    },
    {
      title: "Label the first capture dataset",
      projectId: ai.id,
      status: "done",
      description: "Annotate project, priority and due date for twenty natural-language examples.",
      priority: "p1",
      tags: ["eval", "capture"],
      estimateMinutes: 75,
      energyLevel: "high",
    },
    {
      title: "Archive last month’s reading notes",
      projectId: personal.id,
      status: "done",
      description: "Move finished articles to the reference folder and keep the open questions.",
      priority: "p3",
      tags: ["reading"],
      estimateMinutes: 15,
      energyLevel: "low",
    },
  ];
  const todos = tasks.map((task, position) => {
    const updatedAt = now - (task.status === "done" ? (position - 9) * day + 3_600_000 : (position + 1) * 600_000);
    const todo: Todo = {
      description: "",
      status: "inbox",
      priority: "p2",
      tags: [],
      dueDate: null,
      estimateMinutes: null,
      energyLevel: "medium",
      projectId: null,
      parentId: null,
      aiSummary: null,
      aiPlan: [],
      ...task,
      id: crypto.randomUUID(),
      position,
      createdAt: now - (position + 3) * day,
      updatedAt,
      completedAt: task.status === "done" ? updatedAt : null,
    };
    insertTodo(db, todo);
    return todo;
  });

  function activity(index: number, actor: "ai" | "user", action: string, before: Partial<Todo> | null, note: string) {
    const todo = todos[index];
    repo.recordActivity({
      todoId: todo.id,
      actor,
      action,
      before: before && { ...todo, ...before },
      after: todo,
      note,
      createdAt: todo.updatedAt,
    });
  }
  activity(10, "user", "completed", { status: "review", completedAt: null }, "All twenty examples are labeled.");
  activity(9, "user", "completed", { status: "todo", completedAt: null }, "Shared with the beta team.");
  activity(5, "user", "updated", { status: "in_progress" }, "Ready for editorial review.");
  activity(4, "ai", "breakdown", { aiSummary: null, aiPlan: [] }, "Split the design pass into three small steps.");
  activity(
    3,
    "ai",
    "triage",
    { priority: "p2", estimateMinutes: null, aiSummary: null, dueDate: null },
    "A reliable baseline is needed before the next rollout.",
  );
  activity(0, "user", "created", null, "Captured after the final interview.");
}

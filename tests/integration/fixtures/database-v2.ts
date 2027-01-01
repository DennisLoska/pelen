// Frozen copy of the 0.15.0 demo schema, the last one with separate ladder and override tables. Never edit.
import { DatabaseSync } from "node:sqlite";

const SCHEMA_V2 = `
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
  CREATE TABLE IF NOT EXISTS ai_ladders (
    principal TEXT PRIMARY KEY, revision TEXT NOT NULL, routes TEXT
  );
  CREATE TABLE IF NOT EXISTS ai_capability_ladders (
    principal TEXT NOT NULL, capability TEXT NOT NULL, revision TEXT NOT NULL, routes TEXT,
    PRIMARY KEY (principal, capability)
  );
  CREATE TABLE IF NOT EXISTS ai_overrides (principal TEXT PRIMARY KEY, modelOverride TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS ai_voice_overrides (principal TEXT PRIMARY KEY, voiceOverride TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS ai_disabled_models (
    principal TEXT NOT NULL, provider TEXT NOT NULL, model TEXT NOT NULL,
    PRIMARY KEY (principal, provider, model)
  );

  CREATE TABLE IF NOT EXISTS eval_datasets (id TEXT PRIMARY KEY, data TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS eval_cases (
    datasetId TEXT NOT NULL REFERENCES eval_datasets(id) ON DELETE CASCADE,
    id TEXT NOT NULL, externalId TEXT, data TEXT NOT NULL,
    PRIMARY KEY (datasetId, id), UNIQUE (datasetId, externalId)
  );
  CREATE TABLE IF NOT EXISTS eval_scorers (id TEXT PRIMARY KEY, data TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS eval_runs (
    id TEXT PRIMARY KEY, datasetId TEXT NOT NULL REFERENCES eval_datasets(id) ON DELETE CASCADE,
    data TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS runs_dataset ON eval_runs(datasetId);
  CREATE TABLE IF NOT EXISTS eval_case_results (
    runId TEXT NOT NULL REFERENCES eval_runs(id) ON DELETE CASCADE,
    caseId TEXT NOT NULL, data TEXT NOT NULL, PRIMARY KEY (runId, caseId)
  );
  CREATE TABLE IF NOT EXISTS eval_human_reviews (
    runId TEXT NOT NULL REFERENCES eval_runs(id) ON DELETE CASCADE,
    caseId TEXT NOT NULL, reviewerId TEXT NOT NULL, data TEXT NOT NULL,
    PRIMARY KEY (runId, caseId, reviewerId)
  );
`;

export const V2_CHAT_LADDER = [
  { provider: "pelenloth-local", model: "pelenloth-fast-v1" },
  { provider: "pelenloth-local", model: "pelenloth-smart-v1" },
];
export const V2_IMAGE_LADDER = [{ provider: "pelenloth-local", model: "pelenloth-image-detailed" }];

export function createDatabaseV2(path: string): void {
  const db = new DatabaseSync(path);
  db.exec(SCHEMA_V2);
  db.exec(`
    INSERT INTO projects VALUES ('legacy-project','Legacy project','legacy-project','--chart-0','',1);
    INSERT INTO todos (id,title,description,status,priority,tags,energyLevel,projectId,position,aiPlan,createdAt,updatedAt)
      VALUES ('legacy-todo','Legacy task','','todo','p2','["old"]','medium','legacy-project',0,'[]',1,1);
    INSERT INTO chat_sessions VALUES ('legacy-session','',NULL,1);
    INSERT INTO chat_messages VALUES ('legacy-session',0,'{"id":"m1","role":"user","content":"Old question","createdAt":1}');
    INSERT INTO ai_overrides VALUES ('','{"provider":"pelenloth-local","model":"pelenloth-reasoning-v1"}');
    INSERT INTO ai_voice_overrides VALUES ('','{"provider":"pelenloth-local","model":"pelenloth-stt-accurate"}');
    INSERT INTO ai_disabled_models VALUES ('','pelenloth-local','pelenloth-reasoning-v1');
    PRAGMA user_version = 1;
  `);
  db.prepare("INSERT INTO ai_ladders VALUES ('','chat-revision',?)").run(JSON.stringify(V2_CHAT_LADDER));
  db.prepare("INSERT INTO ai_capability_ladders VALUES ('','image','image-revision',?)").run(JSON.stringify(V2_IMAGE_LADDER));
  db.close();
}

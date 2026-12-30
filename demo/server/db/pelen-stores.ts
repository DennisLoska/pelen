import type {
  Cooldown,
  CooldownStore,
  QueryableUsageLedger,
  UsageAttribution,
  UsageBreakdownRow,
  UsageQuery,
  UsageSummary,
  UsageTotals,
} from "@pelen/kit/ai";
import type { AiLadderCapability, AiModelOverride, AiVoiceOverride, ChatUsage, StoredChatMessage } from "@pelen/kit/chat";
import {
  ChatSessionNotFoundError,
  type AiDisabledModelStore,
  type AiLadderStore,
  type ChatSessionStore,
  type StoredAiLadder,
} from "@pelen/kit/chat/server";
import type {
  EvalCase,
  EvalCaseResult,
  EvalDataset,
  EvalHumanReview,
  EvalRun,
  EvalScorerSpec,
} from "@pelen/kit/eval";
import type { EvalCaseListFilter, EvalStore } from "@pelen/kit/eval/server";
import type { AiSettingsFeatureOptions } from "@pelen/kit/server";
import type { Redactor } from "../security/redact.ts";
import type { SqliteDatabase, SqlValue } from "./sqlite.ts";

export function createSqliteCooldownStore(
  db: SqliteDatabase,
  options: { redactor?: Redactor } = {},
): CooldownStore {
  const redactor = options.redactor;
  return {
    async get(key) {
      return db.prepare<Cooldown>("SELECT * FROM ai_cooldowns WHERE key=? AND until>?").get(key, Date.now());
    },
    async set({ key, provider, until, reason }) {
      if (!Number.isFinite(until) || until <= Date.now()) return;
      const safeReason = redactor ? redactor.redact(reason) : reason;
      db.prepare(`INSERT INTO ai_cooldowns (key,provider,until,reason) VALUES (?,?,?,?)
        ON CONFLICT(key) DO UPDATE SET provider=excluded.provider, until=excluded.until, reason=excluded.reason
        WHERE excluded.until > ai_cooldowns.until`).run(key, provider, until, safeReason);
    },
    async list() {
      const now = Date.now();
      db.prepare("DELETE FROM ai_cooldowns WHERE until<=?").run(now);
      return db.prepare<Cooldown>("SELECT * FROM ai_cooldowns WHERE until>? ORDER BY until").all(now);
    },
  };
}

function bounded(value: string | undefined, max: number): string | null {
  const clean = value?.trim();
  return clean && clean.length <= max ? clean : null;
}

function usageTags(tags: UsageAttribution["tags"]): string {
  const result = new Map<string, string>();
  for (const [raw, value] of Object.entries(tags ?? {})) {
    const key = bounded(raw, 64);
    const val = bounded(value, 256);
    if (key && val && !["__proto__", "constructor", "prototype"].includes(key)) result.set(key, val);
    if (result.size === 16) break;
  }
  return JSON.stringify(Object.fromEntries(result));
}

function usageFilter(filter: UsageQuery): { where: string; args: SqlValue[] } {
  const clauses: string[] = [];
  const args: SqlValue[] = [];
  for (const field of ["provider", "model", "scope", "sessionId"] as const) {
    if (filter[field] !== undefined) {
      clauses.push(`${field} = ?`);
      args.push(filter[field]);
    }
  }
  if (filter.since !== undefined) {
    clauses.push("timestamp >= ?");
    args.push(filter.since);
  }
  if (filter.until !== undefined) {
    clauses.push("timestamp < ?");
    args.push(filter.until);
  }
  if (filter.tags) {
    // Match every requested pair literally, including tag keys with dots or quotes.
    clauses.push(`NOT EXISTS (
      SELECT 1 FROM json_each(?) wanted WHERE NOT EXISTS (
        SELECT 1 FROM json_each(ai_usage.tags) actual
        WHERE actual.key=wanted.key AND actual.value=wanted.value
      )
    )`);
    args.push(JSON.stringify(filter.tags));
  }
  return { where: clauses.length ? "WHERE " + clauses.join(" AND ") : "", args };
}

const usageSummary = `count(*) AS requests, total(inputTokens) AS inputTokens,
  total(outputTokens) AS outputTokens, total(estimatedCostUsd) AS estimatedCostUsd`;
const usageTotals = `${usageSummary}, sum(cachedInputTokens) AS cachedInputTokens,
  total(inputTokens) + total(outputTokens) AS totalTokens,
  count(*) FILTER (WHERE pricingKnown=0) AS unpricedRequests,
  count(*) FILTER (WHERE tokensReported=0) AS unreportedRequests`;

type UsageRow = Omit<UsageTotals, "cachedInputTokens"> & { cachedInputTokens: number | null };
function totals({ cachedInputTokens, ...rest }: UsageRow): UsageTotals {
  return cachedInputTokens === null ? rest : { ...rest, cachedInputTokens };
}

function nonnegative(value: number): number {
  return Number.isFinite(value) && value >= 0 ? value : 0;
}

function boolToSql(value: boolean | undefined): 0 | 1 | null {
  return value === undefined ? null : value ? 1 : 0;
}

export function createSqliteUsageLedger(db: SqliteDatabase): QueryableUsageLedger {
  const report = (filter: UsageQuery) =>
    db.transaction(() => {
      const { where, args } = usageFilter(filter);
      function breakdown(field: "provider" | "model" | "scope"): UsageBreakdownRow[] {
        const rows = db
          .prepare<UsageRow & { key: string | null }>(
            `SELECT ${field} AS key, ${usageTotals} FROM ai_usage ${where}
              GROUP BY ${field} ORDER BY estimatedCostUsd DESC, requests DESC, key ASC NULLS LAST`,
          )
          .all(...args);
        return rows.map(({ key, ...row }) => ({ key, ...totals(row) }));
      }
      const row = db.prepare<UsageRow>(`SELECT ${usageTotals} FROM ai_usage ${where}`).get(...args)!;
      return {
        totals: totals(row),
        byProvider: breakdown("provider"),
        byModel: breakdown("model"),
        byScope: breakdown("scope"),
      };
    });

  return {
    async record(entry) {
      const { attribution, cachedInputTokens } = entry;
      db.prepare(`INSERT INTO ai_usage (provider,model,timestamp,inputTokens,outputTokens,cachedInputTokens,
        estimatedCostUsd,pricingKnown,tokensReported,scope,sessionId,tags) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`).run(
        entry.provider,
        entry.model,
        Number.isFinite(entry.timestamp) ? entry.timestamp : Date.now(),
        nonnegative(entry.inputTokens),
        nonnegative(entry.outputTokens),
        cachedInputTokens === undefined ? null : nonnegative(cachedInputTokens),
        nonnegative(entry.estimatedCostUsd),
        boolToSql(entry.pricingKnown),
        boolToSql(entry.tokensReported),
        bounded(attribution?.scope, 64),
        bounded(attribution?.sessionId, 256),
        usageTags(attribution?.tags),
      );
    },
    async summary(filter = {}) {
      const { where, args } = usageFilter(filter);
      return db.prepare<UsageSummary>(`SELECT ${usageSummary} FROM ai_usage ${where}`).get(...args)!;
    },
    async query(filter = {}) {
      return report(filter);
    },
  };
}

type PrincipalOptions<Ctx> = { principal?: (ctx: Ctx) => string; redactor?: Redactor };

function principalOf<Ctx>(opts: PrincipalOptions<Ctx>) {
  return (ctx: Ctx): string => {
    if (!opts.principal && ctx == null) return "";
    const key = opts.principal ? opts.principal(ctx) : ctx;
    if (typeof key !== "string" || !key.length) {
      throw new TypeError("Provide a non-empty principal for this context");
    }
    return key;
  };
}

function chatUsage(turns: ChatUsage[]): ChatUsage | undefined {
  const result: ChatUsage = {};
  let total = 0;
  let missingCost = false;
  let explicitTotal = false;
  for (const turn of turns) {
    const tokens = turn.totalTokens ?? (turn.inputTokens ?? 0) + (turn.outputTokens ?? 0);
    explicitTotal ||= turn.totalTokens !== undefined;
    total += tokens;
    missingCost ||= turn.estimatedCostUsd === undefined && (tokens > 0 || (turn.cachedInputTokens ?? 0) > 0);
    if (turn.costIncomplete) result.costIncomplete = true;
    for (const key of ["inputTokens", "outputTokens", "cachedInputTokens", "estimatedCostUsd"] as const) {
      if (turn[key] !== undefined) result[key] = (result[key] ?? 0) + turn[key];
    }
  }
  if (explicitTotal) result.totalTokens = total;
  if (missingCost && result.estimatedCostUsd !== undefined) result.costIncomplete = true;
  return Object.keys(result).length ? result : undefined;
}

export function createSqliteChatSessionStore<Ctx = unknown>(
  db: SqliteDatabase,
  opts: PrincipalOptions<Ctx> = {},
): ChatSessionStore<Ctx> {
  const principal = principalOf(opts);
  const redactor = opts.redactor;

  function touch(ctx: Ctx, id: string): void {
    const result = db
      .prepare("UPDATE chat_sessions SET updatedAt=? WHERE id=? AND principal=?")
      .run(Date.now(), id, principal(ctx));
    if (!result.changes) throw new ChatSessionNotFoundError();
  }

  type SessionRow = {
    id: string;
    updatedAt: number;
    title: string | null;
    messageCount: number;
    firstText: string | null;
    turns: string;
  };

  return {
    principal,
    async create(ctx, init) {
      const id = crypto.randomUUID();
      const safeTitle = init?.title !== undefined && redactor ? redactor.redact(init.title) : (init?.title ?? null);
      db.prepare("INSERT INTO chat_sessions (id,principal,title,updatedAt) VALUES (?,?,?,?)").run(
        id,
        principal(ctx),
        safeTitle,
        Date.now(),
      );
      return { id };
    },
    async load(ctx, id) {
      const rows = db
        .prepare<{ message: string | null }>(`
          SELECT m.message FROM chat_sessions s LEFT JOIN chat_messages m ON m.sessionId=s.id
          WHERE s.id=? AND s.principal=? ORDER BY m.position`)
        .all(id, principal(ctx));
      return rows.length
        ? rows.flatMap((row) => (row.message ? [JSON.parse(row.message) as StoredChatMessage] : []))
        : null;
    },
    async append(ctx, id, messages) {
      db.transaction(() => {
        touch(ctx, id);
        let position =
          db
            .prepare<{ position: number }>(
              "SELECT coalesce(max(position)+1,0) AS position FROM chat_messages WHERE sessionId=?",
            )
            .get(id)?.position ?? 0;
        const insert = db.prepare("INSERT INTO chat_messages (sessionId,position,message) VALUES (?,?,?)");
        for (const message of messages) {
          const safeMessage = redactor ? redactor.redactUnknown(message) : message;
          insert.run(id, position++, JSON.stringify(safeMessage));
        }
      });
    },
    async truncate(ctx, id, count) {
      db.transaction(() => {
        touch(ctx, id);
        db.prepare("DELETE FROM chat_messages WHERE sessionId=? AND position>=?").run(
          id,
          Math.max(0, Math.floor(count)),
        );
      });
    },
    async list(ctx) {
      const rows = db
        .prepare<SessionRow>(`
          SELECT s.id, s.title, s.updatedAt, count(m.position) AS messageCount,
            (SELECT message ->> 'content' FROM chat_messages WHERE sessionId=s.id
              AND message ->> 'role'='user' ORDER BY position LIMIT 1) AS firstText,
            json_group_array(m.message -> 'usage') FILTER (
              WHERE m.message ->> 'role'='assistant' AND m.message ->> 'usage' IS NOT NULL
            ) AS turns
          FROM chat_sessions s LEFT JOIN chat_messages m ON m.sessionId=s.id
          WHERE s.principal=? GROUP BY s.id ORDER BY s.updatedAt DESC, s.rowid DESC`)
        .all(principal(ctx));
      return rows.map(({ title, firstText, turns, ...session }) => {
        const text = firstText?.trim().replace(/\s+/g, " ") || "New chat";
        const usage = chatUsage(JSON.parse(turns) as ChatUsage[]);
        return {
          ...session,
          title: title ?? (text.length > 60 ? text.slice(0, 59) + "…" : text),
          ...(usage ? { usage } : {}),
        };
      });
    },
    async delete(ctx, id) {
      return db.prepare("DELETE FROM chat_sessions WHERE id=? AND principal=?").run(id, principal(ctx)).changes > 0;
    },
    async rename(ctx, id, title) {
      return db
        .prepare("UPDATE chat_sessions SET title=? WHERE id=? AND principal=?")
        .run(redactor ? redactor.redact(title) : title, id, principal(ctx)).changes > 0;
    },
  };
}

export function createSqliteLadderStore<Ctx = unknown>(
  db: SqliteDatabase,
  opts: PrincipalOptions<Ctx> = {},
): AiLadderStore<Ctx> {
  const principal = principalOf(opts);
  function read(key: string): StoredAiLadder {
    const row = db
      .prepare<{ revision: string; routes: string | null }>("SELECT revision,routes FROM ai_ladders WHERE principal=?")
      .get(key);
    return {
      revision: row?.revision ?? "0",
      routes: row?.routes ? (JSON.parse(row.routes) as StoredAiLadder["routes"]) : null,
    };
  }
  return {
    read(ctx) {
      return read(principal(ctx));
    },
    compareAndSet(ctx, { expectedRevision, routes }) {
      const key = principal(ctx);
      return db.transaction(() => {
        if (read(key).revision !== expectedRevision) return { ok: false } as const;
        db.prepare(`INSERT INTO ai_ladders (principal,revision,routes) VALUES (?,?,?)
          ON CONFLICT(principal) DO UPDATE SET revision=excluded.revision, routes=excluded.routes`).run(
          key,
          crypto.randomUUID(),
          routes ? JSON.stringify(routes) : null,
        );
        return { ok: true, value: read(key) } as const;
      });
    },
  };
}

/** One store per capability: each instance reads and writes only its own rows. */
export function createSqliteCapabilityLadderStore<Ctx = unknown>(
  db: SqliteDatabase,
  capability: AiLadderCapability,
  opts: PrincipalOptions<Ctx> = {},
): AiLadderStore<Ctx> {
  const principal = principalOf(opts);
  function read(key: string): StoredAiLadder {
    const row = db
      .prepare<{ revision: string; routes: string | null }>(
        "SELECT revision,routes FROM ai_capability_ladders WHERE principal=? AND capability=?",
      )
      .get(key, capability);
    return {
      revision: row?.revision ?? "0",
      routes: row?.routes ? (JSON.parse(row.routes) as StoredAiLadder["routes"]) : null,
    };
  }
  return {
    read(ctx) {
      return read(principal(ctx));
    },
    compareAndSet(ctx, { expectedRevision, routes }) {
      const key = principal(ctx);
      return db.transaction(() => {
        if (read(key).revision !== expectedRevision) return { ok: false } as const;
        db.prepare(`INSERT INTO ai_capability_ladders (principal,capability,revision,routes) VALUES (?,?,?,?)
          ON CONFLICT(principal,capability) DO UPDATE SET revision=excluded.revision, routes=excluded.routes`).run(
          key,
          capability,
          crypto.randomUUID(),
          routes ? JSON.stringify(routes) : null,
        );
        return { ok: true, value: read(key) } as const;
      });
    },
  };
}

export function createSqliteOverrideStore<Ctx = unknown>(
  db: SqliteDatabase,
  opts: PrincipalOptions<Ctx> = {},
) {
  const principal = principalOf(opts);
  return {
    getOverride(ctx: Ctx): AiModelOverride | null {
      const row = db
        .prepare<{ modelOverride: string }>("SELECT modelOverride FROM ai_overrides WHERE principal=?")
        .get(principal(ctx));
      return row ? (JSON.parse(row.modelOverride) as AiModelOverride) : null;
    },
    setOverride(ctx: Ctx, override: AiModelOverride | null) {
      if (override === null) {
        db.prepare("DELETE FROM ai_overrides WHERE principal=?").run(principal(ctx));
      } else {
        db.prepare(`INSERT INTO ai_overrides (principal,modelOverride) VALUES (?,?)
          ON CONFLICT(principal) DO UPDATE SET modelOverride=excluded.modelOverride`).run(
          principal(ctx),
          JSON.stringify(override),
        );
      }
    },
  } satisfies AiSettingsFeatureOptions<Ctx>;
}

export function createSqliteVoiceOverrideStore<Ctx = unknown>(
  db: SqliteDatabase,
  opts: PrincipalOptions<Ctx> = {},
) {
  const principal = principalOf(opts);
  return {
    getOverride(ctx: Ctx): AiVoiceOverride | null {
      const row = db
        .prepare<{ voiceOverride: string }>("SELECT voiceOverride FROM ai_voice_overrides WHERE principal=?")
        .get(principal(ctx));
      return row ? (JSON.parse(row.voiceOverride) as AiVoiceOverride) : null;
    },
    setOverride(ctx: Ctx, override: AiVoiceOverride | null) {
      if (override === null) {
        db.prepare("DELETE FROM ai_voice_overrides WHERE principal=?").run(principal(ctx));
      } else {
        db.prepare(`INSERT INTO ai_voice_overrides (principal,voiceOverride) VALUES (?,?)
          ON CONFLICT(principal) DO UPDATE SET voiceOverride=excluded.voiceOverride`).run(
          principal(ctx),
          JSON.stringify(override),
        );
      }
    },
  };
}

export function createSqliteDisabledModelStore<Ctx = unknown>(
  db: SqliteDatabase,
  opts: PrincipalOptions<Ctx> = {},
): AiDisabledModelStore<Ctx> {
  const principal = principalOf(opts);
  return {
    list(ctx) {
      return db
        .prepare<AiModelOverride>(
          "SELECT provider,model FROM ai_disabled_models WHERE principal=? ORDER BY provider,model",
        )
        .all(principal(ctx))
        .map(({ provider, model }) => ({ provider, model }));
    },
    setDisabled(ctx, { provider, model }, disabled) {
      db.prepare(
        disabled
          ? "INSERT OR IGNORE INTO ai_disabled_models (principal,provider,model) VALUES (?,?,?)"
          : "DELETE FROM ai_disabled_models WHERE principal=? AND provider=? AND model=?",
      ).run(principal(ctx), provider, model);
    },
  };
}

function matchesCase(item: EvalCase, filter: EvalCaseListFilter, search: string | undefined): boolean {
  if (filter.tags?.some((tag) => !item.tags?.includes(tag))) return false;
  const { input, expected } = item;
  if (filter.modality) {
    const artifacts = [...(input.artifacts ?? []), ...(expected?.artifacts ?? [])];
    if (artifacts.length ? !artifacts.some((a) => a.kind === filter.modality) : filter.modality !== "text") {
      return false;
    }
  }
  if (!search) return true;
  return [
    item.id,
    item.externalId,
    input.prompt,
    input.systemPrompt,
    expected?.text,
    expected?.label,
    expected?.rubric,
    ...(input.messages?.map((m) => m.content) ?? []),
    ...(item.tags ?? []),
  ].some((text) => text?.toLowerCase().includes(search));
}

// Keep complete SDK records as JSON, with relational keys for indexed lookups, upserts and cascades.
// The Eval Engine manages dataset revisions, case counts and baseline selection via saveDataset.
export function createSqliteEvalStore(
  db: SqliteDatabase,
  options: { redactor?: Redactor } = {},
): EvalStore {
  const redactor = options.redactor;
  type JsonRow = { data: string };
  function get<T>(sql: string, ...args: SqlValue[]): T | null {
    const row = db.prepare<JsonRow>(sql).get(...args);
    return row ? (JSON.parse(row.data) as T) : null;
  }
  function list<T>(sql: string, ...args: SqlValue[]): T[] {
    return db.prepare<JsonRow>(sql).all(...args).map((row) => JSON.parse(row.data) as T);
  }
  function save<T>(sql: string, value: T, ...keys: SqlValue[]): T {
    const scrubbed = redactor ? redactor.redactUnknown(value) : value;
    const data = JSON.stringify(scrubbed);
    db.prepare(sql).run(...keys, data);
    return JSON.parse(data) as T;
  }
  const getCase = (datasetId: string, id: string) =>
    get<EvalCase>("SELECT data FROM eval_cases WHERE datasetId=? AND id=?", datasetId, id);

  return {
    async listDatasets() {
      return list<EvalDataset>("SELECT data FROM eval_datasets ORDER BY rowid");
    },
    async getDataset(id) {
      return get<EvalDataset>("SELECT data FROM eval_datasets WHERE id=?", id);
    },
    async saveDataset(dataset) {
      return save(
        `INSERT INTO eval_datasets (id,data) VALUES (?,?)
        ON CONFLICT(id) DO UPDATE SET data=excluded.data`,
        dataset,
        dataset.id,
      );
    },
    async deleteDataset(id) {
      db.prepare("DELETE FROM eval_datasets WHERE id=?").run(id);
    },

    async listCases(datasetId, filter = {}) {
      const result: EvalCase[] = [];
      const limit =
        filter.limit !== undefined && Number.isFinite(filter.limit) ? Math.floor(filter.limit) : Infinity;
      if (limit <= 0 || filter.caseIds?.length === 0) return result;
      const search = filter.search?.trim().toLowerCase();
      const byId = filter.caseIds ? "AND id IN (SELECT value FROM json_each(?))" : "";
      const args: SqlValue[] = filter.caseIds ? [datasetId, JSON.stringify(filter.caseIds)] : [datasetId];
      const stmt = db.prepare<JsonRow>(`SELECT data FROM eval_cases WHERE datasetId=? ${byId} ORDER BY rowid`);
      for (const row of stmt.iterate(...args)) {
        const item = JSON.parse(row.data) as EvalCase;
        if (matchesCase(item, filter, search)) result.push(item);
        if (result.length >= limit) break;
      }
      return result;
    },
    async getCase(datasetId, id) {
      return getCase(datasetId, id);
    },
    async upsertCases(datasetId, drafts) {
      return db.transaction(() => {
        const now = new Date().toISOString();
        const results = new Map<string, EvalCase>();
        for (const draft of drafts) {
          const safeDraftExternalId =
            draft.externalId !== undefined && redactor ? redactor.redact(draft.externalId) : draft.externalId;
          let prior: EvalCase | null = null;
          if (safeDraftExternalId !== undefined) {
            prior = get<EvalCase>(
              "SELECT data FROM eval_cases WHERE datasetId=? AND externalId=?",
              datasetId,
              safeDraftExternalId,
            );
          }
          if (!prior && draft.id !== undefined) prior = getCase(datasetId, draft.id);
          const item: EvalCase = {
            ...draft,
            datasetId,
            id: prior?.id ?? draft.id ?? crypto.randomUUID(),
            externalId: safeDraftExternalId ?? prior?.externalId,
            createdAt: prior?.createdAt ?? now,
            updatedAt: now,
          };
          const saved = save(
            `INSERT INTO eval_cases (datasetId,id,externalId,data) VALUES (?,?,?,?)
            ON CONFLICT(datasetId,id) DO UPDATE SET externalId=excluded.externalId, data=excluded.data`,
            item,
            datasetId,
            item.id,
            item.externalId ?? null,
          );
          results.set(saved.id, saved);
        }
        return [...results.values()];
      });
    },
    async deleteCase(datasetId, id) {
      db.prepare("DELETE FROM eval_cases WHERE datasetId=? AND id=?").run(datasetId, id);
    },

    async listScorers() {
      return list<EvalScorerSpec>("SELECT data FROM eval_scorers ORDER BY rowid");
    },
    async getScorer(id) {
      return get<EvalScorerSpec>("SELECT data FROM eval_scorers WHERE id=?", id);
    },
    async saveScorer(scorer) {
      return save(
        `INSERT INTO eval_scorers (id,data) VALUES (?,?)
        ON CONFLICT(id) DO UPDATE SET data=excluded.data`,
        scorer,
        scorer.id,
      );
    },
    async deleteScorer(id) {
      db.prepare("DELETE FROM eval_scorers WHERE id=?").run(id);
    },

    async listRuns(datasetId) {
      return datasetId === undefined
        ? list<EvalRun>("SELECT data FROM eval_runs ORDER BY rowid")
        : list<EvalRun>("SELECT data FROM eval_runs WHERE datasetId=? ORDER BY rowid", datasetId);
    },
    async getRun(id) {
      return get<EvalRun>("SELECT data FROM eval_runs WHERE id=?", id);
    },
    async saveRun(run) {
      return save(
        `INSERT INTO eval_runs (id,datasetId,data) VALUES (?,?,?)
        ON CONFLICT(id) DO UPDATE SET datasetId=excluded.datasetId, data=excluded.data`,
        run,
        run.id,
        run.datasetId,
      );
    },
    async deleteRun(id) {
      db.transaction(() => {
        db.prepare(`UPDATE eval_datasets SET data=json_set(data,'$.baselineRunId',NULL)
          WHERE id=(SELECT datasetId FROM eval_runs WHERE id=?) AND data ->> 'baselineRunId'=?`).run(id, id);
        db.prepare("DELETE FROM eval_runs WHERE id=?").run(id);
      });
    },
    async listCaseResults(runId) {
      return list<EvalCaseResult>("SELECT data FROM eval_case_results WHERE runId=? ORDER BY rowid", runId);
    },
    async saveCaseResult(result) {
      return save(
        `INSERT INTO eval_case_results (runId,caseId,data) VALUES (?,?,?)
        ON CONFLICT(runId,caseId) DO UPDATE SET data=excluded.data`,
        result,
        result.runId,
        result.caseId,
      );
    },
    async listHumanReviews(runId) {
      return list<EvalHumanReview>("SELECT data FROM eval_human_reviews WHERE runId=? ORDER BY rowid", runId);
    },
    async saveHumanReview(review) {
      return save(
        `INSERT INTO eval_human_reviews (runId,caseId,reviewerId,data) VALUES (?,?,?,?)
        ON CONFLICT(runId,caseId,reviewerId) DO UPDATE SET data=excluded.data`,
        review,
        review.runId,
        review.caseId,
        review.reviewerId,
      );
    },
  };
}

import {
  createEvalEngine,
  evalEngineControls,
  type CreateEvalEngineOptions,
  type EvalEngine,
  type EvalEngineControls,
} from "./engine.js";
import { EvalEngineError } from "./errors.js";
import type { EvalStore } from "./stores/types.js";

const DEFAULT_MAX_ACTIVE_RUNS_TOTAL = 16;
const DEFAULT_MAX_OPEN_WORKSPACES = 100;

/**
 * Options for {@link createEvalWorkspaces}: every {@link createEvalEngine} option except `store`, shared by all
 * workspaces, plus the options that separate them.
 *
 * @typeParam Ctx - Principal type resolved by the host, for example `{ userId }`.
 */
export interface CreateEvalWorkspacesOptions<Ctx = undefined>
  extends Omit<CreateEvalEngineOptions, "store"> {
  /**
   * Returns the scope that owns the principal's data, for example a user or team id.
   *
   * Principals with the same scope share one workspace. A value that is not a non-blank string fails the
   * request with `unauthorized`.
   */
  scopeOf: (ctx: Ctx) => string;
  /**
   * Opens the Eval Store of one scope; it must never return records of another scope.
   *
   * It is called again after an idle workspace was closed, so it must return the same data each time. For
   * in-memory data keep the stores in a `Map`.
   */
  store: (scope: string) => EvalStore;
  /**
   * Returns the reviewer id recorded on the principal's Human Reviews; the id sent by a client is ignored.
   *
   * @default undefined
   * The scope is recorded.
   */
  reviewerIdOf?: (ctx: Ctx) => string;
  /**
   * Prepares a workspace each time it is opened, before its first request is answered.
   *
   * Check the store first, because a workspace is opened again after a restart and after it was closed as idle.
   * When it rejects, the request fails and the next one runs it again. Runs it starts count against
   * `maxActiveRunsTotal`, so a full server rejects them with `rate_limited`: start them last, or not at all.
   *
   * @default undefined
   * New workspaces are empty.
   */
  seed?: (engine: EvalEngine, scope: string) => void | Promise<void>;
  /**
   * Maximum number of Eval Runs executing at once across all workspaces; `maxActiveRuns` still limits each one.
   *
   * @default 16
   */
  maxActiveRunsTotal?: number;
  /**
   * Number of workspaces kept open. Beyond it the least recently used idle ones are closed; a workspace with an
   * active run, a subscriber or a request in progress stays open.
   *
   * @default 100
   */
  maxOpenWorkspaces?: number;
}

/**
 * Eval Workspaces of a host: one Eval Engine and one Eval Store per scope, created by {@link createEvalWorkspaces}.
 *
 * @typeParam Ctx - Principal type resolved by the host.
 */
export interface EvalWorkspaces<Ctx = undefined> {
  /**
   * Returns the Eval Engine of the principal's workspace.
   *
   * It stays valid while the workspace is closed and opened again. It throws an {@link EvalEngineError} with code
   * `unauthorized` when the principal is missing or has no scope or reviewer id. Its `getRun` names the
   * reviewer id of the principal in {@link EvalRunDetail.reviewerId}.
   */
  readonly for: (ctx: Ctx) => EvalEngine;
}

interface Workspace {
  engine: EvalEngine;
  controls: EvalEngineControls;
  /** Calls that have not settled yet. */
  pending: number;
  ready?: Promise<void>;
}

type AsyncMethod = {
  [K in keyof EvalEngine]: EvalEngine[K] extends (...args: never[]) => Promise<unknown> ? K : never;
}[keyof EvalEngine];

function positiveInteger(value: number | undefined, fallback: number, name: string): number {
  if (value === undefined) return fallback;
  if (!Number.isSafeInteger(value) || value <= 0) {
    throw new TypeError(`createEvalWorkspaces: ${name} must be a positive integer.`);
  }
  return value;
}

/** Fails closed: a principal without an id must not end up in a shared `"undefined"` workspace. */
function requireId(value: unknown): string {
  if (typeof value !== "string" || value.trim().length === 0) {
    throw new EvalEngineError({ code: "unauthorized", status: 401, message: "Unauthorized." });
  }
  return value;
}

/** A missing principal is unauthorized, not a crash in a host callback that reads it. */
function principalId<Ctx>(read: (ctx: Ctx) => string, ctx: Ctx): string {
  try {
    return requireId(read(ctx));
  } catch (err) {
    if (ctx === undefined || ctx === null) return requireId(undefined);
    throw err;
  }
}

/**
 * Creates Eval Workspaces, which give each principal their own datasets, scorer specs, runs, baselines and Human Reviews.
 *
 * @typeParam Ctx - Principal type resolved by the host.
 * @param options - Scope and store per principal, optional seed and limits, and the shared Eval Engine options.
 * @returns {@link EvalWorkspaces} for `evalFeature`, `createEvalTrpcRouter` and {@link createEvalCopilotAgent}.
 * @remarks Every engine sees only the store of its scope, so the id of another principal's record answers `not_found`
 * like an unknown id. Targets, adapters, Custom Scorers and their source code are shared, because they are host code.
 * They do not learn which principal started a run, so never let them return the data of one user. Throws a
 * `TypeError` for an invalid limit.
 * @example
 * ```ts
 * import { createEvalWorkspaces } from "@pelen/kit/eval/server";
 * import { fileEvalStore } from "@pelen/kit/eval/fs";
 * import { createPelenServer, evalFeature } from "@pelen/kit/server";
 *
 * interface User {
 *   userId: string;
 * }
 * declare function readSession(req: Request): Promise<User | null>;
 *
 * const workspaces = createEvalWorkspaces<User>({
 *   scopeOf: (user) => user.userId,
 *   store: (scope) => fileEvalStore({ dir: "./data/evals", scope }),
 * });
 *
 * export const server = createPelenServer<User>({
 *   authorize: readSession,
 *   eval: evalFeature({ workspaces }),
 * });
 * ```
 */
export function createEvalWorkspaces<Ctx = undefined>(
  options: CreateEvalWorkspacesOptions<Ctx>,
): EvalWorkspaces<Ctx> {
  const { scopeOf, store, reviewerIdOf, seed, maxActiveRunsTotal, maxOpenWorkspaces, ...engineOptions } = options;
  const maxRuns = positiveInteger(maxActiveRunsTotal, DEFAULT_MAX_ACTIVE_RUNS_TOTAL, "maxActiveRunsTotal");
  const maxOpen = positiveInteger(maxOpenWorkspaces, DEFAULT_MAX_OPEN_WORKSPACES, "maxOpenWorkspaces");
  /** Least recently used first. */
  const open = new Map<string, Workspace>();

  function assertRunSlot(): void {
    let active = 0;
    for (const workspace of open.values()) active += workspace.controls.activeRuns();
    if (active >= maxRuns) {
      throw new EvalEngineError({
        code: "rate_limited",
        status: 429,
        message: "The server is already running its maximum number of evaluation runs.",
        retryable: true,
      });
    }
  }

  /** Only active runs accept subscribers, so a workspace without runs has none either. */
  function closeIdle(): void {
    for (const [scope, { pending, controls }] of open) {
      if (open.size < maxOpen) return;
      if (pending === 0 && !controls.busy()) open.delete(scope);
    }
  }

  function workspaceOf(scope: string): Workspace {
    let workspace = open.get(scope);
    if (workspace === undefined) {
      closeIdle();
      const engine = createEvalEngine({ ...engineOptions, store: store(scope) });
      workspace = {
        engine: {
          ...engine,
          async startRun(request) {
            // No await before the engine reserves its slot, so parallel starts cannot pass the total.
            assertRunSlot();
            return engine.startRun(request);
          },
        },
        controls: evalEngineControls(engine),
        pending: 0,
      };
    } else {
      open.delete(scope);
    }
    open.set(scope, workspace);
    return workspace;
  }

  async function prepare(workspace: Workspace, scope: string): Promise<void> {
    workspace.ready ??= Promise.resolve(seed?.(workspace.engine, scope));
    const { ready } = workspace;
    try {
      await ready;
    } catch (err) {
      if (workspace.ready === ready) workspace.ready = undefined;
      throw err;
    }
  }

  async function use<T>(scope: string, fn: (engine: EvalEngine) => Promise<T>): Promise<T> {
    const workspace = workspaceOf(scope);
    workspace.pending += 1;
    try {
      await prepare(workspace, scope);
      return await fn(workspace.engine);
    } finally {
      workspace.pending -= 1;
    }
  }

  return {
    for(ctx) {
      const scope = principalId(scopeOf, ctx);
      const reviewerId = reviewerIdOf === undefined ? scope : principalId(reviewerIdOf, ctx);
      // Looks the workspace up on every call: a kept engine could miss runs started after a reopen.
      const call = <K extends AsyncMethod>(method: K): EvalEngine[K] =>
        ((...args: unknown[]) =>
          use(scope, (engine) =>
            (engine[method] as (...args: unknown[]) => Promise<unknown>)(...args),
          )) as EvalEngine[K];
      return {
        listDatasets: call("listDatasets"),
        getDataset: call("getDataset"),
        createDataset: call("createDataset"),
        updateDataset: call("updateDataset"),
        deleteDataset: call("deleteDataset"),
        listCases: call("listCases"),
        upsertCases: call("upsertCases"),
        deleteCase: call("deleteCase"),
        importJsonl: call("importJsonl"),
        exportJsonl: call("exportJsonl"),
        ingest: call("ingest"),
        listScorers: call("listScorers"),
        getScorer: call("getScorer"),
        saveScorer: call("saveScorer"),
        deleteScorer: call("deleteScorer"),
        previewScorer: call("previewScorer"),
        getScorerSource: call("getScorerSource"),
        listRuns: call("listRuns"),
        getRun: (runId) => use(scope, async (engine) => ({ ...(await engine.getRun(runId)), reviewerId })),
        startRun: call("startRun"),
        cancelRun: call("cancelRun"),
        deleteRun: call("deleteRun"),
        pinBaseline: call("pinBaseline"),
        compareRuns: call("compareRuns"),
        listReviews: call("listReviews"),
        getConcordance: call("getConcordance"),
        submitReview: (runId, review) =>
          use(scope, (engine) => engine.submitReview(runId, { ...review, reviewerId })),
        listCustomScorers: () => workspaceOf(scope).engine.listCustomScorers(),
        listTargets: () => workspaceOf(scope).engine.listTargets(),
        listAdapters: () => workspaceOf(scope).engine.listAdapters(),
        subscribeRun: (runId, listener, signal) =>
          workspaceOf(scope).engine.subscribeRun(runId, listener, signal),
      };
    },
  };
}

import {
  compareRuns as compareEvalRuns,
  computeConcordance,
  computeRunMetrics,
  parseEvalDatasetJsonl,
  serializeEvalDatasetJsonl,
  type CompareRunsOptions,
  type EvalBaselineComparison,
  type EvalCase,
  type EvalCaseDraft,
  type EvalConcordanceMetrics,
  type EvalDataset,
  type EvalDatasetInput,
  type EvalHumanReview,
  type EvalHumanReviewInput,
  type EvalIngestionSummary,
  type EvalRun,
  type EvalRunConfig,
  type EvalRunDetail,
  type EvalScorerPreviewRequest,
  type EvalScorerPreviewResult,
  type EvalScorerSpec,
  type EvalStartRunRequest,
  type EvalTargetDescriptor,
} from "../index.js";
import { EvalEngineError } from "./errors.js";
import type { EvalIngestionAdapter } from "./ingestion.js";
import {
  clampConcurrency,
  clampUnit,
  executeEvalRun,
  resolvePositiveTimeout,
  type ActiveRunState,
} from "./run-executor.js";
import {
  createRunStreamHub,
  isTerminalRunStatus,
  type EvalEventListener,
} from "./run-streams.js";
import { createDefaultScorerRegistry } from "./scorers/registry.js";
import type { EvalJudgeRouter, EvalScorerRegistry } from "./scorers/types.js";
import { memoryEvalStore } from "./stores/memory.js";
import type { EvalCaseListFilter, EvalStore } from "./stores/types.js";
import type { EvalTarget } from "./targets.js";
import {
  validateCaseDraft,
  validateDatasetInput,
  validateDatasetPatch,
  validateHumanReviewInput,
  validateScorerPreviewRequest,
  validateScorerSpec,
} from "./validation.js";

const DEFAULT_CONCURRENCY = 4;
const DEFAULT_PASS_THRESHOLD = 0.7;
const DEFAULT_CASE_TIMEOUT_MS = 30_000;
const DEFAULT_MAX_ACTIVE_RUNS = 4;

export type { EvalEventListener };

export interface EvalAdapterDescriptor {
  id: string;
  name: string;
  description?: string;
}

export interface CreateEvalEngineOptions {
  store?: EvalStore;
  targets?: readonly EvalTarget[];
  adapters?: readonly EvalIngestionAdapter[];
  scorerRegistry?: EvalScorerRegistry;
  router?: EvalJudgeRouter;
  defaultConcurrency?: number;
  defaultPassThreshold?: number;
  defaultCaseTimeoutMs?: number;
  maxActiveRuns?: number;
  /** When `true` (default), skip LLM/panel judge scorers after a deterministic hard-fail. */
  skipJudgesOnHardFail?: boolean;
  onError?: (err: unknown) => void;
}

export interface EvalEngine {
  listDatasets(): Promise<EvalDataset[]>;
  getDataset(datasetId: string): Promise<EvalDataset>;
  createDataset(input: EvalDatasetInput): Promise<EvalDataset>;
  updateDataset(datasetId: string, patch: Partial<EvalDatasetInput>): Promise<EvalDataset>;
  deleteDataset(datasetId: string): Promise<void>;

  listCases(datasetId: string, filter?: EvalCaseListFilter): Promise<EvalCase[]>;
  upsertCases(datasetId: string, drafts: readonly EvalCaseDraft[]): Promise<EvalCase[]>;
  deleteCase(datasetId: string, caseId: string): Promise<void>;
  importJsonl(
    datasetId: string,
    jsonl: string,
  ): Promise<{ dataset: EvalDataset; imported: number }>;
  exportJsonl(datasetId: string): Promise<string>;
  ingest(
    datasetId: string,
    adapterId: string,
    source: unknown,
    signal?: AbortSignal,
  ): Promise<EvalIngestionSummary>;

  listScorers(): Promise<EvalScorerSpec[]>;
  getScorer(scorerId: string): Promise<EvalScorerSpec>;
  saveScorer(scorer: EvalScorerSpec): Promise<EvalScorerSpec>;
  deleteScorer(scorerId: string): Promise<void>;
  previewScorer(
    request: EvalScorerPreviewRequest,
    signal?: AbortSignal,
  ): Promise<EvalScorerPreviewResult>;

  listTargets(): EvalTargetDescriptor[];
  listAdapters(): EvalAdapterDescriptor[];

  listRuns(datasetId?: string): Promise<EvalRun[]>;
  getRun(runId: string): Promise<EvalRunDetail>;
  startRun(request: EvalStartRunRequest): Promise<EvalRun>;
  cancelRun(runId: string): Promise<EvalRun>;
  deleteRun(runId: string): Promise<void>;
  subscribeRun(
    runId: string,
    listener: EvalEventListener,
    signal?: AbortSignal,
  ): () => void;

  pinBaseline(datasetId: string, runId: string | null): Promise<EvalDataset>;
  compareRuns(
    baselineRunId: string,
    candidateRunId: string,
    options?: CompareRunsOptions,
  ): Promise<EvalBaselineComparison>;

  listReviews(runId: string): Promise<EvalHumanReview[]>;
  submitReview(runId: string, review: EvalHumanReviewInput): Promise<EvalHumanReview>;
  getConcordance(runId: string): Promise<EvalConcordanceMetrics>;
}

/**
 * Creates a transport-agnostic evaluation engine coordinating dataset versioning,
 * bounded concurrent target execution, deterministic-first scoring with the Hard-Fail Invariant,
 * live event streaming with replay, baseline comparison, human review concordance, and ingestion.
 */
export function createEvalEngine(options: CreateEvalEngineOptions = {}): EvalEngine {
  const store = options.store ?? memoryEvalStore();
  const scorerRegistry =
    options.scorerRegistry ?? createDefaultScorerRegistry({ router: options.router });
  const defaultConcurrency = clampConcurrency(options.defaultConcurrency, DEFAULT_CONCURRENCY);
  const defaultPassThreshold = clampUnit(options.defaultPassThreshold, DEFAULT_PASS_THRESHOLD);
  const defaultCaseTimeoutMs = resolvePositiveTimeout(
    options.defaultCaseTimeoutMs,
    DEFAULT_CASE_TIMEOUT_MS,
  );
  const maxActiveRuns =
    options.maxActiveRuns !== undefined &&
    Number.isFinite(options.maxActiveRuns) &&
    options.maxActiveRuns >= 1
      ? Math.floor(options.maxActiveRuns)
      : DEFAULT_MAX_ACTIVE_RUNS;
  const skipJudgesOnHardFail = options.skipJudgesOnHardFail !== false;

  const targetsById = new Map<string, EvalTarget>();
  for (const target of options.targets ?? []) {
    targetsById.set(target.descriptor.id, target);
  }

  const adaptersById = new Map<string, EvalIngestionAdapter>();
  for (const adapter of options.adapters ?? []) {
    adaptersById.set(adapter.id, adapter);
  }

  const activeRuns = new Map<string, ActiveRunState>();
  const streams = createRunStreamHub({
    isRunActive: (runId) => activeRuns.has(runId),
    ...(options.onError !== undefined ? { onError: options.onError } : {}),
  });
  const datasetQueues = new Map<string, Promise<unknown>>();
  let pendingStarts = 0;

  function serializeDatasetMutation<T>(datasetId: string, fn: () => Promise<T>): Promise<T> {
    const prev = datasetQueues.get(datasetId) ?? Promise.resolve();
    const next = prev.then(fn, fn);
    const tail = next.then(
      () => undefined,
      () => undefined,
    );
    datasetQueues.set(datasetId, tail);
    void tail.finally(() => {
      if (datasetQueues.get(datasetId) === tail) {
        datasetQueues.delete(datasetId);
      }
    });
    return next;
  }

  async function requireDataset(datasetId: string): Promise<EvalDataset> {
    const dataset = await store.getDataset(datasetId);
    if (dataset === null) {
      throw new EvalEngineError({
        code: "not_found",
        status: 404,
        message: `Dataset "${datasetId}" not found.`,
      });
    }
    return dataset;
  }

  async function requireRun(runId: string): Promise<EvalRun> {
    const run = await store.getRun(runId);
    if (run === null) {
      throw new EvalEngineError({
        code: "not_found",
        status: 404,
        message: `Run "${runId}" not found.`,
      });
    }
    return run;
  }

  async function bumpDatasetRevisionUnlocked(datasetId: string): Promise<EvalDataset> {
    const allCases = await store.listCases(datasetId);
    const latest = await requireDataset(datasetId);
    const updated: EvalDataset = {
      ...latest,
      revision: latest.revision + 1,
      caseCount: allCases.length,
      updatedAt: new Date().toISOString(),
    };
    return store.saveDataset(updated);
  }

  async function abortActiveRun(active: ActiveRunState, reason: string): Promise<void> {
    active.cancelled = true;
    active.finalized = true;
    active.abortController.abort(new DOMException(reason, "AbortError"));
    streams.emit(active.stream, {
      type: "run_aborted",
      runId: active.run.id,
      reason,
      completedAt: new Date().toISOString(),
    });
    if (activeRuns.get(active.run.id) === active) {
      activeRuns.delete(active.run.id);
    }
    await active.executionPromise?.catch(() => {});
  }

  return {
    async listDatasets(): Promise<EvalDataset[]> {
      return store.listDatasets();
    },

    async getDataset(datasetId: string): Promise<EvalDataset> {
      return requireDataset(datasetId);
    },

    async createDataset(input: EvalDatasetInput): Promise<EvalDataset> {
      const validated = validateDatasetInput(input);
      const now = new Date().toISOString();
      const dataset: EvalDataset = {
        id: globalThis.crypto.randomUUID(),
        name: validated.name,
        ...(validated.description !== undefined ? { description: validated.description } : {}),
        revision: 1,
        caseCount: 0,
        ...(validated.tags !== undefined ? { tags: [...validated.tags] } : {}),
        ...(validated.metadata !== undefined ? { metadata: structuredClone(validated.metadata) } : {}),
        baselineRunId: null,
        createdAt: now,
        updatedAt: now,
      };
      return store.saveDataset(dataset);
    },

    async updateDataset(
      datasetId: string,
      patch: Partial<EvalDatasetInput>,
    ): Promise<EvalDataset> {
      const validated = validateDatasetPatch(patch);
      return serializeDatasetMutation(datasetId, async () => {
        const latest = await requireDataset(datasetId);
        const updated: EvalDataset = {
          ...latest,
          ...(validated.name !== undefined ? { name: validated.name } : {}),
          ...(validated.description !== undefined ? { description: validated.description } : {}),
          ...(validated.tags !== undefined ? { tags: [...validated.tags] } : {}),
          ...(validated.metadata !== undefined
            ? { metadata: structuredClone(validated.metadata) }
            : {}),
          updatedAt: new Date().toISOString(),
        };
        return store.saveDataset(updated);
      });
    },

    async deleteDataset(datasetId: string): Promise<void> {
      await serializeDatasetMutation(datasetId, async () => {
        await requireDataset(datasetId);
        for (const active of [...activeRuns.values()]) {
          if (active.run.datasetId === datasetId) {
            await abortActiveRun(active, "Dataset deleted.");
            streams.delete(active.run.id);
          }
        }
        await store.deleteDataset(datasetId);
      });
    },

    async listCases(datasetId: string, filter?: EvalCaseListFilter): Promise<EvalCase[]> {
      await requireDataset(datasetId);
      return store.listCases(datasetId, filter);
    },

    async upsertCases(datasetId: string, drafts: readonly EvalCaseDraft[]): Promise<EvalCase[]> {
      return serializeDatasetMutation(datasetId, async () => {
        await requireDataset(datasetId);
        if (!Array.isArray(drafts)) {
          throw new EvalEngineError({
            code: "bad_request",
            status: 400,
            message: "Cases payload must be an array.",
          });
        }
        const validated = drafts.map((draft, index) => validateCaseDraft(draft, `cases[${index}]`));
        const upserted = await store.upsertCases(datasetId, validated);
        if (validated.length > 0) {
          await bumpDatasetRevisionUnlocked(datasetId);
        }
        return upserted;
      });
    },

    async deleteCase(datasetId: string, caseId: string): Promise<void> {
      await serializeDatasetMutation(datasetId, async () => {
        await requireDataset(datasetId);
        const existing = await store.getCase(datasetId, caseId);
        if (existing === null) {
          throw new EvalEngineError({
            code: "not_found",
            status: 404,
            message: `Case "${caseId}" not found in dataset "${datasetId}".`,
          });
        }
        await store.deleteCase(datasetId, caseId);
        await bumpDatasetRevisionUnlocked(datasetId);
      });
    },

    async importJsonl(
      datasetId: string,
      jsonl: string,
    ): Promise<{ dataset: EvalDataset; imported: number }> {
      return serializeDatasetMutation(datasetId, async () => {
        const dataset = await requireDataset(datasetId);
        if (typeof jsonl !== "string") {
          throw new EvalEngineError({
            code: "bad_request",
            status: 400,
            message: "JSONL payload must be a string.",
          });
        }
        let drafts: EvalCaseDraft[];
        try {
          drafts = parseEvalDatasetJsonl(jsonl);
        } catch (err) {
          throw new EvalEngineError({
            code: "bad_request",
            status: 400,
            message: err instanceof Error ? err.message : "Invalid JSONL payload.",
            cause: err,
          });
        }
        if (drafts.length === 0) {
          return { dataset, imported: 0 };
        }
        const validated = drafts.map((draft, index) => validateCaseDraft(draft, `cases[${index}]`));
        const upserted = await store.upsertCases(datasetId, validated);
        const updatedDataset = await bumpDatasetRevisionUnlocked(datasetId);
        return { dataset: updatedDataset, imported: upserted.length };
      });
    },

    async exportJsonl(datasetId: string): Promise<string> {
      await requireDataset(datasetId);
      const cases = await store.listCases(datasetId);
      const drafts: EvalCaseDraft[] = cases.map((item) => ({
        id: item.id,
        ...(item.externalId !== undefined ? { externalId: item.externalId } : {}),
        input: item.input,
        ...(item.expected !== undefined ? { expected: item.expected } : {}),
        ...(item.tags !== undefined ? { tags: item.tags } : {}),
        ...(item.metadata !== undefined ? { metadata: item.metadata } : {}),
      }));
      return serializeEvalDatasetJsonl(drafts);
    },

    async ingest(
      datasetId: string,
      adapterId: string,
      source: unknown,
      signal?: AbortSignal,
    ): Promise<EvalIngestionSummary> {
      await requireDataset(datasetId);
      const adapter = adaptersById.get(adapterId);
      if (adapter === undefined) {
        throw new EvalEngineError({
          code: "not_found",
          status: 404,
          message: `Ingestion adapter "${adapterId}" not found.`,
        });
      }

      const items = await adapter.ingest(source, {
        datasetId,
        ...(signal !== undefined ? { signal } : {}),
      });

      const validatedDrafts = items.map((item, index) =>
        validateCaseDraft(
          {
            externalId: item.externalId,
            input: item.input,
            ...(item.expected !== undefined ? { expected: item.expected } : {}),
            ...(item.tags !== undefined ? { tags: item.tags } : {}),
            ...(item.metadata !== undefined ? { metadata: item.metadata } : {}),
          },
          `ingest[${index}]`,
        ),
      );

      return serializeDatasetMutation(datasetId, async () => {
        const dataset = await requireDataset(datasetId);
        const existingCases = await store.listCases(datasetId);
        const existingExternalIds = new Set<string>();
        for (const existing of existingCases) {
          if (existing.externalId !== undefined) {
            existingExternalIds.add(existing.externalId);
          }
        }

        let inserted = 0;
        let updated = 0;
        for (const draft of validatedDrafts) {
          const extId = draft.externalId;
          if (extId !== undefined && existingExternalIds.has(extId)) {
            updated += 1;
          } else {
            inserted += 1;
            if (extId !== undefined) {
              existingExternalIds.add(extId);
            }
          }
        }

        let finalRevision = dataset.revision;
        if (validatedDrafts.length > 0) {
          await store.upsertCases(datasetId, validatedDrafts);
          const updatedDataset = await bumpDatasetRevisionUnlocked(datasetId);
          finalRevision = updatedDataset.revision;
        }

        return {
          datasetId,
          adapterId: adapter.id,
          inserted,
          updated,
          skipped: 0,
          total: inserted + updated,
          datasetRevision: finalRevision,
        };
      });
    },

    async listScorers(): Promise<EvalScorerSpec[]> {
      return store.listScorers();
    },

    async getScorer(scorerId: string): Promise<EvalScorerSpec> {
      const scorer = await store.getScorer(scorerId);
      if (scorer === null) {
        throw new EvalEngineError({
          code: "not_found",
          status: 404,
          message: `Scorer "${scorerId}" not found.`,
        });
      }
      return scorer;
    },

    async saveScorer(scorer: EvalScorerSpec): Promise<EvalScorerSpec> {
      const validated = validateScorerSpec(scorer);
      const existing = await store.getScorer(validated.id);
      const now = new Date().toISOString();
      return store.saveScorer({
        ...validated,
        createdAt: existing?.createdAt ?? validated.createdAt ?? now,
        updatedAt: now,
      });
    },

    async deleteScorer(scorerId: string): Promise<void> {
      const existing = await store.getScorer(scorerId);
      if (existing === null) {
        throw new EvalEngineError({
          code: "not_found",
          status: 404,
          message: `Scorer "${scorerId}" not found.`,
        });
      }
      await store.deleteScorer(scorerId);
    },

    async previewScorer(
      request: EvalScorerPreviewRequest,
      signal?: AbortSignal,
    ): Promise<EvalScorerPreviewResult> {
      const validated = validateScorerPreviewRequest(request);
      const fn = scorerRegistry.resolve(validated.scorer);
      const now = new Date().toISOString();
      const syntheticCase: EvalCase = {
        id: validated.caseDraft.id ?? "preview-case",
        datasetId: "preview-dataset",
        ...(validated.caseDraft.externalId !== undefined
          ? { externalId: validated.caseDraft.externalId }
          : {}),
        input: structuredClone(validated.caseDraft.input),
        ...(validated.caseDraft.expected !== undefined
          ? { expected: structuredClone(validated.caseDraft.expected) }
          : {}),
        ...(validated.caseDraft.tags !== undefined ? { tags: [...validated.caseDraft.tags] } : {}),
        ...(validated.caseDraft.metadata !== undefined
          ? { metadata: structuredClone(validated.caseDraft.metadata) }
          : {}),
        createdAt: now,
        updatedAt: now,
      };
      const effectiveSignal = signal ?? new AbortController().signal;
      const result = await fn({
        evalCase: syntheticCase,
        output: structuredClone(validated.output),
        spec: validated.scorer,
        signal: effectiveSignal,
        ...(options.router !== undefined ? { router: options.router } : {}),
      });
      return { result };
    },

    listTargets(): EvalTargetDescriptor[] {
      return Array.from(targetsById.values(), (target) => structuredClone(target.descriptor));
    },

    listAdapters(): EvalAdapterDescriptor[] {
      return Array.from(adaptersById.values(), (adapter) => ({
        id: adapter.id,
        name: adapter.name,
        ...(adapter.description !== undefined ? { description: adapter.description } : {}),
      }));
    },

    async listRuns(datasetId?: string): Promise<EvalRun[]> {
      return store.listRuns(datasetId);
    },

    async getRun(runId: string): Promise<EvalRunDetail> {
      const run = await requireRun(runId);
      const [results, reviews] = await Promise.all([
        store.listCaseResults(runId),
        store.listHumanReviews(runId),
      ]);
      const concordance = computeConcordance(results, reviews);
      return {
        run,
        results,
        reviews,
        concordance,
      };
    },

    async startRun(request: EvalStartRunRequest): Promise<EvalRun> {
      if (activeRuns.size + pendingStarts >= maxActiveRuns) {
        throw new EvalEngineError({
          code: "rate_limited",
          status: 429,
          message: `Maximum concurrent evaluation runs (${maxActiveRuns}) reached.`,
          retryable: true,
        });
      }

      pendingStarts += 1;
      let slotReserved = true;
      try {
        const dataset = await requireDataset(request.datasetId);
        const target = targetsById.get(request.targetId);
        if (target === undefined) {
          throw new EvalEngineError({
            code: "not_found",
            status: 404,
            message: `Evaluation target "${request.targetId}" not found.`,
          });
        }

        let resolvedScorers: EvalScorerSpec[];
        if (request.scorerIds !== undefined) {
          resolvedScorers = [];
          for (const scorerId of request.scorerIds) {
            const spec = await store.getScorer(scorerId);
            if (spec === null) {
              throw new EvalEngineError({
                code: "not_found",
                status: 404,
                message: `Scorer "${scorerId}" not found.`,
              });
            }
            resolvedScorers.push(spec);
          }
        } else {
          const allScorers = await store.listScorers();
          resolvedScorers = allScorers.filter((s) => s.enabled);
        }

        const rawConfig = request.config ?? {};
        const config: EvalRunConfig = {
          concurrency: clampConcurrency(rawConfig.concurrency, defaultConcurrency),
          passThreshold: clampUnit(rawConfig.passThreshold, defaultPassThreshold),
          caseTimeoutMs: resolvePositiveTimeout(rawConfig.caseTimeoutMs, defaultCaseTimeoutMs),
          ...(rawConfig.caseIds !== undefined ? { caseIds: [...rawConfig.caseIds] } : {}),
          ...(rawConfig.tags !== undefined ? { tags: [...rawConfig.tags] } : {}),
          ...(rawConfig.limit !== undefined && Number.isFinite(rawConfig.limit)
            ? { limit: Math.max(0, Math.floor(rawConfig.limit)) }
            : {}),
          ...(rawConfig.targetParams !== undefined
            ? { targetParams: structuredClone(rawConfig.targetParams) }
            : {}),
          ...(rawConfig.metadata !== undefined
            ? { metadata: structuredClone(rawConfig.metadata) }
            : {}),
        };

        // Snapshot cases at startRun time so subsequent dataset mutations cannot affect this run.
        const cases = await store.listCases(dataset.id, {
          ...(config.caseIds !== undefined ? { caseIds: config.caseIds } : {}),
          ...(config.tags !== undefined ? { tags: config.tags } : {}),
          ...(config.limit !== undefined ? { limit: config.limit } : {}),
        });

        const now = new Date().toISOString();
        const run: EvalRun = {
          id: globalThis.crypto.randomUUID(),
          datasetId: dataset.id,
          datasetRevision: dataset.revision,
          targetId: target.descriptor.id,
          scorerIds: resolvedScorers.map((s) => s.id),
          status: "running",
          config,
          ...(request.label !== undefined ? { label: request.label } : {}),
          ...(request.metadata !== undefined
            ? { metadata: structuredClone(request.metadata) }
            : {}),
          createdAt: now,
          startedAt: now,
        };

        const persistedRun = await store.saveRun(run);
        const stream = streams.create(persistedRun.id);
        const active: ActiveRunState = {
          run: persistedRun,
          abortController: new AbortController(),
          cancelled: false,
          finalized: false,
          results: [],
          scorers: structuredClone(resolvedScorers),
          totalCases: cases.length,
          stream,
        };

        activeRuns.set(persistedRun.id, active);
        pendingStarts -= 1;
        slotReserved = false;

        streams.emit(stream, {
          type: "eval_run_start",
          runId: persistedRun.id,
          datasetId: dataset.id,
          datasetRevision: dataset.revision,
          totalCases: cases.length,
          startedAt: now,
        });

        // Kick off bounded concurrent execution asynchronously.
        active.executionPromise = executeEvalRun(
          {
            store,
            scorerRegistry,
            ...(options.router !== undefined ? { router: options.router } : {}),
            skipJudgesOnHardFail,
            ...(options.onError !== undefined ? { onError: options.onError } : {}),
            emitEvent: streams.emit,
            releaseActiveRun: (id, state) => {
              if (activeRuns.get(id) === state) {
                activeRuns.delete(id);
              }
            },
          },
          active,
          target,
          cases,
        );

        return structuredClone(persistedRun);
      } finally {
        if (slotReserved) {
          pendingStarts -= 1;
        }
      }
    },

    async cancelRun(runId: string): Promise<EvalRun> {
      const active = activeRuns.get(runId);
      if (active !== undefined) {
        if (active.cancelled || active.finalized || isTerminalRunStatus(active.run.status)) {
          return structuredClone(active.run);
        }

        active.cancelled = true;
        active.finalized = true;
        active.abortController.abort(new DOMException("Evaluation run cancelled", "AbortError"));

        const completedAt = new Date().toISOString();
        const metrics = computeRunMetrics(
          active.results,
          active.scorers,
          active.run.config.passThreshold,
          active.totalCases,
        );
        const cancelledRun: EvalRun = {
          ...active.run,
          status: "cancelled",
          metrics,
          completedAt,
        };
        active.run = cancelledRun;

        try {
          return await store.saveRun(cancelledRun);
        } finally {
          streams.emit(active.stream, {
            type: "run_aborted",
            runId,
            reason: "Cancelled by user.",
            completedAt,
          });
          if (activeRuns.get(runId) === active) {
            activeRuns.delete(runId);
          }
        }
      }

      const existing = await requireRun(runId);
      if (isTerminalRunStatus(existing.status)) {
        return existing;
      }
      const completedAt = new Date().toISOString();
      const cancelled: EvalRun = {
        ...existing,
        status: "cancelled",
        completedAt,
      };
      return store.saveRun(cancelled);
    },

    async deleteRun(runId: string): Promise<void> {
      const active = activeRuns.get(runId);
      let datasetId: string;
      if (active === undefined) {
        const existing = await requireRun(runId);
        datasetId = existing.datasetId;
      } else {
        datasetId = active.run.datasetId;
        await abortActiveRun(active, "Run deleted.");
      }
      streams.delete(runId);
      await serializeDatasetMutation(datasetId, async () => {
        const dataset = await store.getDataset(datasetId);
        if (dataset !== null && dataset.baselineRunId === runId) {
          await store.saveDataset({
            ...dataset,
            baselineRunId: null,
            updatedAt: new Date().toISOString(),
          });
        }
        await store.deleteRun(runId);
      });
    },

    subscribeRun(
      runId: string,
      listener: EvalEventListener,
      signal?: AbortSignal,
    ): () => void {
      return streams.subscribe(runId, listener, signal);
    },

    async pinBaseline(datasetId: string, runId: string | null): Promise<EvalDataset> {
      return serializeDatasetMutation(datasetId, async () => {
        const latest = await requireDataset(datasetId);
        if (runId !== null) {
          const run = await requireRun(runId);
          if (run.datasetId !== datasetId) {
            throw new EvalEngineError({
              code: "bad_request",
              status: 400,
              message: `Run "${runId}" does not belong to dataset "${datasetId}".`,
            });
          }
        }
        const updated: EvalDataset = {
          ...latest,
          baselineRunId: runId,
          updatedAt: new Date().toISOString(),
        };
        return store.saveDataset(updated);
      });
    },

    async compareRuns(
      baselineRunId: string,
      candidateRunId: string,
      compareOptions?: CompareRunsOptions,
    ): Promise<EvalBaselineComparison> {
      const [baselineRun, candidateRun] = await Promise.all([
        requireRun(baselineRunId),
        requireRun(candidateRunId),
      ]);
      const [baselineResults, candidateResults] = await Promise.all([
        store.listCaseResults(baselineRunId),
        store.listCaseResults(candidateRunId),
      ]);
      return compareEvalRuns(
        { run: baselineRun, results: baselineResults },
        { run: candidateRun, results: candidateResults },
        compareOptions,
      );
    },

    async listReviews(runId: string): Promise<EvalHumanReview[]> {
      await requireRun(runId);
      return store.listHumanReviews(runId);
    },

    async submitReview(runId: string, input: EvalHumanReviewInput): Promise<EvalHumanReview> {
      await requireRun(runId);
      const validated = validateHumanReviewInput(input);
      const caseId = validated.caseId;
      const reviewerId =
        typeof validated.reviewerId === "string" && validated.reviewerId.trim().length > 0
          ? validated.reviewerId.trim()
          : "anonymous";
      const existingReviews = await store.listHumanReviews(runId);
      const existing = existingReviews.find(
        (r) => r.caseId === caseId && r.reviewerId === reviewerId,
      );
      const now = new Date().toISOString();

      const review: EvalHumanReview = {
        id: existing?.id ?? globalThis.crypto.randomUUID(),
        runId,
        caseId,
        reviewerId,
        verdict: validated.verdict,
        ...(validated.score !== undefined ? { score: validated.score } : {}),
        ...(validated.defectTags !== undefined ? { defectTags: [...validated.defectTags] } : {}),
        ...(validated.notes !== undefined ? { notes: validated.notes } : {}),
        createdAt: existing?.createdAt ?? now,
        updatedAt: now,
      };
      return store.saveHumanReview(review);
    },

    async getConcordance(runId: string): Promise<EvalConcordanceMetrics> {
      await requireRun(runId);
      const [results, reviews] = await Promise.all([
        store.listCaseResults(runId),
        store.listHumanReviews(runId),
      ]);
      return computeConcordance(results, reviews);
    },
  };
}

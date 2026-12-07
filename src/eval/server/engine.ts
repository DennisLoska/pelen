import { randomUUID } from "node:crypto";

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
  type EvalCaseResult,
  type EvalConcordanceMetrics,
  type EvalDataset,
  type EvalDatasetInput,
  type EvalEvent,
  type EvalHumanReview,
  type EvalHumanReviewInput,
  type EvalHumanVerdict,
  type EvalIngestionSummary,
  type EvalRun,
  type EvalRunConfig,
  type EvalRunDetail,
  type EvalScorerKind,
  type EvalScorerPreviewRequest,
  type EvalScorerPreviewResult,
  type EvalScorerResult,
  type EvalScorerSpec,
  type EvalStartRunRequest,
  type EvalTargetDescriptor,
  type EvalTargetOutput,
} from "../index.js";
import { EvalEngineError, sanitizeEvalError } from "./errors.js";
import type { EvalIngestionAdapter } from "./ingestion.js";
import { createDefaultScorerRegistry } from "./scorers/registry.js";
import type { EvalJudgeRouter, EvalScorerRegistry } from "./scorers/types.js";
import type { EvalCaseListFilter, EvalStore } from "./stores/types.js";
import type { EvalTarget } from "./targets.js";

const MIN_CONCURRENCY = 1;
const MAX_CONCURRENCY = 16;
const DEFAULT_CONCURRENCY = 4;
const DEFAULT_PASS_THRESHOLD = 0.7;
const DEFAULT_CASE_TIMEOUT_MS = 30_000;
const DEFAULT_MAX_ACTIVE_RUNS = 4;
const MAX_RETAINED_RUN_STREAMS = 200;

const VALID_SCORER_KINDS: ReadonlySet<EvalScorerKind> = new Set([
  "exact_match",
  "contains",
  "regex",
  "json_schema",
  "json_field_match",
  "numeric_range",
  "label_match",
  "guardrail_compliance",
  "latency_budget",
  "cost_budget",
  "image_technical",
  "audio_technical",
  "video_transition",
  "llm_judge",
  "judge_panel",
  "custom",
]);

const VALID_HUMAN_VERDICTS: ReadonlySet<EvalHumanVerdict> = new Set(["pass", "fail", "skip"]);

export type EvalEventListener = (event: EvalEvent) => void;

export interface EvalAdapterDescriptor {
  id: string;
  name: string;
  description?: string;
}

export interface CreateEvalEngineOptions {
  store: EvalStore;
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

interface RunStreamState {
  events: EvalEvent[];
  listeners: Set<EvalEventListener>;
  done: boolean;
}

interface ActiveRunState {
  run: EvalRun;
  abortController: AbortController;
  cancelled: boolean;
  finalized: boolean;
  results: EvalCaseResult[];
  scorers: readonly EvalScorerSpec[];
  totalCases: number;
  stream: RunStreamState;
}

function reportSafe(onError: ((err: unknown) => void) | undefined, err: unknown): void {
  try {
    onError?.(err);
  } catch {
    // Error callback failures must never break engine execution.
  }
}

function clampConcurrency(value: number | undefined, fallback: number): number {
  const candidate = value !== undefined && Number.isFinite(value) ? Math.floor(value) : fallback;
  return Math.min(MAX_CONCURRENCY, Math.max(MIN_CONCURRENCY, candidate));
}

function clampUnit(value: number | undefined, fallback: number): number {
  const candidate = value !== undefined && Number.isFinite(value) ? value : fallback;
  return Math.min(1, Math.max(0, candidate));
}

function resolvePositiveTimeout(value: number | undefined, fallback: number): number {
  if (value !== undefined && Number.isFinite(value) && value > 0) {
    return Math.floor(value);
  }
  return fallback;
}

function isJudgeScorer(spec: EvalScorerSpec): boolean {
  return spec.kind === "llm_judge" || spec.kind === "judge_panel";
}

function isTerminalEvent(event: EvalEvent): boolean {
  return (
    event.type === "run_done" || event.type === "run_aborted" || event.type === "run_error"
  );
}

function isTerminalRunStatus(status: EvalRun["status"]): boolean {
  return status === "completed" || status === "failed" || status === "cancelled";
}

async function raceWithSignal<T>(
  work: () => Promise<T> | T,
  signal: AbortSignal,
): Promise<T> {
  if (signal.aborted) {
    throw signal.reason ?? new DOMException("Aborted", "AbortError");
  }

  let onAbort: (() => void) | undefined;
  const abortPromise = new Promise<never>((_resolve, reject) => {
    onAbort = () => {
      reject(signal.reason ?? new DOMException("Aborted", "AbortError"));
    };
    signal.addEventListener("abort", onAbort, { once: true });
  });

  let workPromise: Promise<T>;
  try {
    workPromise = Promise.resolve(work());
  } catch (err) {
    if (onAbort !== undefined) {
      signal.removeEventListener("abort", onAbort);
    }
    throw err;
  }
  workPromise.catch(() => {});

  try {
    const result = await Promise.race([workPromise, abortPromise]);
    if (signal.aborted) {
      throw signal.reason ?? new DOMException("Aborted", "AbortError");
    }
    return result;
  } finally {
    if (onAbort !== undefined) {
      signal.removeEventListener("abort", onAbort);
    }
  }
}

function computeWeightedScore(
  results: readonly EvalScorerResult[],
  specsById: ReadonlyMap<string, EvalScorerSpec>,
): number {
  if (results.length === 0) {
    return 1;
  }

  let weightedSum = 0;
  let totalWeight = 0;
  for (const res of results) {
    const spec = specsById.get(res.scorerId);
    const weight =
      spec !== undefined && Number.isFinite(spec.weight) && spec.weight >= 0 ? spec.weight : 1;
    weightedSum += res.score * weight;
    totalWeight += weight;
  }

  if (totalWeight <= 0) {
    const sum = results.reduce((acc, item) => acc + item.score, 0);
    return clampUnit(sum / results.length, 0);
  }

  return clampUnit(weightedSum / totalWeight, 0);
}

function validateScorerSpec(spec: EvalScorerSpec): EvalScorerSpec {
  if (typeof spec.id !== "string" || spec.id.trim().length === 0) {
    throw new EvalEngineError({
      code: "bad_request",
      status: 400,
      message: "Scorer id must be a non-empty string.",
    });
  }
  if (typeof spec.name !== "string" || spec.name.trim().length === 0) {
    throw new EvalEngineError({
      code: "bad_request",
      status: 400,
      message: "Scorer name must be a non-empty string.",
    });
  }
  if (typeof spec.kind !== "string" || !VALID_SCORER_KINDS.has(spec.kind)) {
    throw new EvalEngineError({
      code: "bad_request",
      status: 400,
      message: `Unsupported scorer kind "${String(spec.kind)}".`,
    });
  }
  if (typeof spec.weight !== "number" || !Number.isFinite(spec.weight) || spec.weight < 0) {
    throw new EvalEngineError({
      code: "bad_request",
      status: 400,
      message: "Scorer weight must be a non-negative finite number.",
    });
  }
  if (
    typeof spec.threshold !== "number" ||
    !Number.isFinite(spec.threshold) ||
    spec.threshold < 0 ||
    spec.threshold > 1
  ) {
    throw new EvalEngineError({
      code: "bad_request",
      status: 400,
      message: "Scorer threshold must be a finite number between 0 and 1.",
    });
  }
  if (typeof spec.hardFail !== "boolean") {
    throw new EvalEngineError({
      code: "bad_request",
      status: 400,
      message: "Scorer hardFail must be a boolean.",
    });
  }
  if (typeof spec.enabled !== "boolean") {
    throw new EvalEngineError({
      code: "bad_request",
      status: 400,
      message: "Scorer enabled must be a boolean.",
    });
  }
  if (typeof spec.config !== "object" || spec.config === null || Array.isArray(spec.config)) {
    throw new EvalEngineError({
      code: "bad_request",
      status: 400,
      message: "Scorer config must be an object.",
    });
  }

  return {
    ...structuredClone(spec),
    id: spec.id.trim(),
    name: spec.name.trim(),
  };
}

/**
 * Creates a transport-agnostic evaluation engine coordinating dataset versioning,
 * bounded concurrent target execution, deterministic-first scoring with the Hard-Fail Invariant,
 * live event streaming with replay, baseline comparison, human review concordance, and ingestion.
 */
export function createEvalEngine(options: CreateEvalEngineOptions): EvalEngine {
  const { store } = options;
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
  const runStreams = new Map<string, RunStreamState>();
  let pendingStarts = 0;

  function pruneRetainedStreams(): void {
    if (runStreams.size <= MAX_RETAINED_RUN_STREAMS) {
      return;
    }
    for (const [runId, stream] of runStreams) {
      if (runStreams.size <= MAX_RETAINED_RUN_STREAMS) {
        break;
      }
      if (stream.done && !activeRuns.has(runId)) {
        runStreams.delete(runId);
      }
    }
  }

  function emitEvent(stream: RunStreamState, event: EvalEvent): void {
    if (stream.done) {
      return;
    }
    const copy = structuredClone(event);
    stream.events.push(copy);
    if (isTerminalEvent(copy)) {
      stream.done = true;
    }
    for (const listener of [...stream.listeners]) {
      try {
        listener(structuredClone(copy));
      } catch (err) {
        reportSafe(options.onError, err);
      }
    }
    if (stream.done) {
      stream.listeners.clear();
      pruneRetainedStreams();
    }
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

  async function bumpDatasetRevision(datasetId: string): Promise<EvalDataset> {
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

  async function executeScorerSafely(
    spec: EvalScorerSpec,
    evalCase: EvalCase,
    output: EvalTargetOutput,
    signal: AbortSignal,
  ): Promise<EvalScorerResult> {
    const start = performance.now();
    try {
      const fn = scorerRegistry.resolve(spec);
      const raw = await raceWithSignal(
        () =>
          fn({
            evalCase,
            output,
            spec,
            signal,
            ...(options.router !== undefined ? { router: options.router } : {}),
          }),
        signal,
      );
      if (signal.aborted) {
        throw signal.reason ?? new DOMException("Aborted", "AbortError");
      }
      return {
        ...raw,
        scorerId: raw.scorerId || spec.id,
        scorerName: raw.scorerName || spec.name,
        kind: raw.kind || spec.kind,
        score: clampUnit(raw.score, 0),
        hardFail: spec.hardFail || raw.hardFail,
        latencyMs:
          Number.isFinite(raw.latencyMs) && raw.latencyMs >= 0
            ? raw.latencyMs
            : Math.max(0, Math.round(performance.now() - start)),
      };
    } catch (err) {
      if (signal.aborted) {
        throw err;
      }
      reportSafe(options.onError, err);
      const safe = sanitizeEvalError(err);
      return {
        scorerId: spec.id,
        scorerName: spec.name,
        kind: spec.kind,
        score: 0,
        passed: false,
        hardFail: spec.hardFail,
        reason: safe.message,
        latencyMs: Math.max(0, Math.round(performance.now() - start)),
      };
    }
  }

  async function runSingleCase(
    active: ActiveRunState,
    target: EvalTarget,
    evalCase: EvalCase,
    caseIndex: number,
    deterministicScorers: readonly EvalScorerSpec[],
    judgeScorers: readonly EvalScorerSpec[],
    specsById: ReadonlyMap<string, EvalScorerSpec>,
  ): Promise<EvalCaseResult | null> {
    const runSignal = active.abortController.signal;
    if (active.cancelled || runSignal.aborted) {
      return null;
    }

    const runId = active.run.id;
    const { config } = active.run;
    emitEvent(active.stream, {
      type: "case_start",
      runId,
      caseId: evalCase.id,
      caseIndex,
    });

    const start = performance.now();
    const timeoutAc = new AbortController();
    const timeoutTimer = setTimeout(() => {
      timeoutAc.abort(new DOMException("Case execution timed out", "TimeoutError"));
    }, config.caseTimeoutMs);
    const caseSignal = AbortSignal.any([runSignal, timeoutAc.signal]);

    try {
      let output: EvalTargetOutput;
      try {
        output = await raceWithSignal(
          () =>
            target.execute(evalCase, {
              signal: caseSignal,
              runId,
              datasetId: active.run.datasetId,
              caseId: evalCase.id,
              caseIndex,
              ...(config.targetParams !== undefined ? { targetParams: config.targetParams } : {}),
            }),
          caseSignal,
        );
        if (timeoutAc.signal.aborted) {
          throw (
            timeoutAc.signal.reason ?? new DOMException("Case execution timed out", "TimeoutError")
          );
        }
      } catch (err) {
        if (active.cancelled || runSignal.aborted) {
          return null;
        }
        const elapsed = Math.max(0, Math.round(performance.now() - start));
        const errorMessage = timeoutAc.signal.aborted
          ? `Case execution timed out after ${config.caseTimeoutMs}ms.`
          : err instanceof EvalEngineError
            ? err.message
            : "Target execution failed.";
        if (!(err instanceof EvalEngineError) && !timeoutAc.signal.aborted) {
          reportSafe(options.onError, err);
        }

        const errResult: EvalCaseResult = {
          runId,
          caseId: evalCase.id,
          ...(evalCase.externalId !== undefined ? { externalId: evalCase.externalId } : {}),
          status: "error",
          score: 0,
          hardFailed: false,
          scorerResults: [],
          latencyMs: elapsed,
          error: errorMessage,
          completedAt: new Date().toISOString(),
        };
        await store.saveCaseResult(errResult);
        emitEvent(active.stream, { type: "case_result", runId, result: errResult });
        return errResult;
      }

      if (active.cancelled || runSignal.aborted) {
        return null;
      }
      if (timeoutAc.signal.aborted) {
        throw (
          timeoutAc.signal.reason ?? new DOMException("Case execution timed out", "TimeoutError")
        );
      }

      const scorerResults: EvalScorerResult[] = [];
      let deterministicHardFailed = false;
      let anyHardFailed = false;

      // 1. Deterministic scorers always execute first regardless of listing order.
      for (const spec of deterministicScorers) {
        if (active.cancelled || runSignal.aborted) {
          return null;
        }
        if (timeoutAc.signal.aborted) {
          throw (
            timeoutAc.signal.reason ?? new DOMException("Case execution timed out", "TimeoutError")
          );
        }
        const sr = await executeScorerSafely(spec, evalCase, output, caseSignal);
        if (active.cancelled || runSignal.aborted) {
          return null;
        }
        if (timeoutAc.signal.aborted) {
          throw (
            timeoutAc.signal.reason ?? new DOMException("Case execution timed out", "TimeoutError")
          );
        }
        scorerResults.push(sr);
        emitEvent(active.stream, {
          type: "scorer_result",
          runId,
          caseId: evalCase.id,
          result: sr,
        });
        if ((spec.hardFail || sr.hardFail) && !sr.passed) {
          deterministicHardFailed = true;
          anyHardFailed = true;
        }
      }

      // 2. LLM/VLM judge scorers run next unless skipped due to a deterministic hard-fail.
      const shouldRunJudges = !(deterministicHardFailed && skipJudgesOnHardFail);
      if (shouldRunJudges) {
        for (const spec of judgeScorers) {
          if (active.cancelled || runSignal.aborted) {
            return null;
          }
          if (timeoutAc.signal.aborted) {
            throw (
              timeoutAc.signal.reason ?? new DOMException("Case execution timed out", "TimeoutError")
            );
          }
          const sr = await executeScorerSafely(spec, evalCase, output, caseSignal);
          if (active.cancelled || runSignal.aborted) {
            return null;
          }
          if (timeoutAc.signal.aborted) {
            throw (
              timeoutAc.signal.reason ?? new DOMException("Case execution timed out", "TimeoutError")
            );
          }
          scorerResults.push(sr);
          emitEvent(active.stream, {
            type: "scorer_result",
            runId,
            caseId: evalCase.id,
            result: sr,
          });
          if ((spec.hardFail || sr.hardFail) && !sr.passed) {
            anyHardFailed = true;
          }
        }
      }

      if (active.cancelled || runSignal.aborted) {
        return null;
      }
      if (timeoutAc.signal.aborted) {
        throw (
          timeoutAc.signal.reason ?? new DOMException("Case execution timed out", "TimeoutError")
        );
      }

      // 3. Hard-Fail Invariant: deterministic hard-fail forces status="failed" & score=0
      //    regardless of any judge scores or weighted average.
      const score = anyHardFailed ? 0 : computeWeightedScore(scorerResults, specsById);
      const status = anyHardFailed
        ? "failed"
        : score >= config.passThreshold
          ? "passed"
          : "failed";
      const elapsed = Math.max(0, Math.round(performance.now() - start));

      const caseResult: EvalCaseResult = {
        runId,
        caseId: evalCase.id,
        ...(evalCase.externalId !== undefined ? { externalId: evalCase.externalId } : {}),
        status,
        score,
        hardFailed: anyHardFailed,
        output,
        scorerResults,
        latencyMs: Number.isFinite(output.latencyMs) && output.latencyMs >= 0 ? output.latencyMs : elapsed,
        completedAt: new Date().toISOString(),
      };

      await store.saveCaseResult(caseResult);
      emitEvent(active.stream, { type: "case_result", runId, result: caseResult });
      return caseResult;
    } catch (err) {
      if (active.cancelled || runSignal.aborted) {
        return null;
      }
      const elapsed = Math.max(0, Math.round(performance.now() - start));
      const errorMessage = timeoutAc.signal.aborted
        ? `Case execution timed out after ${config.caseTimeoutMs}ms.`
        : sanitizeEvalError(err).message;
      if (!timeoutAc.signal.aborted) {
        reportSafe(options.onError, err);
      }

      const errResult: EvalCaseResult = {
        runId,
        caseId: evalCase.id,
        ...(evalCase.externalId !== undefined ? { externalId: evalCase.externalId } : {}),
        status: "error",
        score: 0,
        hardFailed: false,
        scorerResults: [],
        latencyMs: elapsed,
        error: errorMessage,
        completedAt: new Date().toISOString(),
      };
      await store.saveCaseResult(errResult);
      emitEvent(active.stream, { type: "case_result", runId, result: errResult });
      return errResult;
    } finally {
      clearTimeout(timeoutTimer);
    }
  }

  async function executeRun(
    active: ActiveRunState,
    target: EvalTarget,
    cases: readonly EvalCase[],
  ): Promise<void> {
    const runId = active.run.id;
    const { config } = active.run;
    const activeScorers = active.scorers.filter((spec) => spec.enabled);
    const deterministicScorers = activeScorers.filter((spec) => !isJudgeScorer(spec));
    const judgeScorers = activeScorers.filter((spec) => isJudgeScorer(spec));
    const specsById = new Map<string, EvalScorerSpec>();
    for (const spec of activeScorers) {
      specsById.set(spec.id, spec);
    }

    try {
      let nextIndex = 0;
      const workerCount = Math.min(config.concurrency, Math.max(1, cases.length));

      const runWorker = async (): Promise<void> => {
        while (!active.cancelled && !active.abortController.signal.aborted) {
          const index = nextIndex;
          if (index >= cases.length) {
            return;
          }
          nextIndex += 1;
          const evalCase = cases[index]!;
          const result = await runSingleCase(
            active,
            target,
            evalCase,
            index,
            deterministicScorers,
            judgeScorers,
            specsById,
          );
          if (result !== null) {
            active.results.push(result);
          }
        }
      };

      await Promise.all(Array.from({ length: workerCount }, () => runWorker()));

      if (active.cancelled || active.finalized || active.abortController.signal.aborted) {
        return;
      }

      const completedAt = new Date().toISOString();
      const metrics = computeRunMetrics(
        active.results,
        activeScorers,
        config.passThreshold,
        cases.length,
      );
      const completedRun: EvalRun = {
        ...active.run,
        status: "completed",
        metrics,
        completedAt,
      };
      active.finalized = true;
      active.run = completedRun;
      await store.saveRun(completedRun);

      emitEvent(active.stream, { type: "run_summary", runId, metrics });
      emitEvent(active.stream, {
        type: "run_done",
        runId,
        status: "completed",
        completedAt,
        metrics,
      });
    } catch (err) {
      if (active.cancelled || active.abortController.signal.aborted) {
        return;
      }
      reportSafe(options.onError, err);
      const safe = sanitizeEvalError(err);
      const completedAt = new Date().toISOString();
      const failedRun: EvalRun = {
        ...active.run,
        status: "failed",
        error: safe.message,
        completedAt,
      };
      active.finalized = true;
      active.run = failedRun;
      await store.saveRun(failedRun).catch((saveErr) => reportSafe(options.onError, saveErr));
      emitEvent(active.stream, {
        type: "run_error",
        runId,
        code: safe.code,
        message: safe.message,
        retryable: safe.retryable,
      });
    } finally {
      if (activeRuns.get(runId) === active && !active.cancelled) {
        activeRuns.delete(runId);
      }
    }
  }

  return {
    async listDatasets(): Promise<EvalDataset[]> {
      return store.listDatasets();
    },

    async getDataset(datasetId: string): Promise<EvalDataset> {
      return requireDataset(datasetId);
    },

    async createDataset(input: EvalDatasetInput): Promise<EvalDataset> {
      if (typeof input.name !== "string" || input.name.trim().length === 0) {
        throw new EvalEngineError({
          code: "bad_request",
          status: 400,
          message: "Dataset name must be a non-empty string.",
        });
      }
      const now = new Date().toISOString();
      const dataset: EvalDataset = {
        id: randomUUID(),
        name: input.name.trim(),
        ...(input.description !== undefined ? { description: input.description } : {}),
        revision: 1,
        caseCount: 0,
        ...(input.tags !== undefined ? { tags: [...input.tags] } : {}),
        ...(input.metadata !== undefined ? { metadata: structuredClone(input.metadata) } : {}),
        baselineRunId: null,
        createdAt: now,
        updatedAt: now,
      };
      return store.saveDataset(dataset);
    },

    async deleteDataset(datasetId: string): Promise<void> {
      await requireDataset(datasetId);
      for (const active of [...activeRuns.values()]) {
        if (active.run.datasetId === datasetId) {
          active.cancelled = true;
          active.finalized = true;
          active.abortController.abort(new DOMException("Dataset deleted", "AbortError"));
          emitEvent(active.stream, {
            type: "run_aborted",
            runId: active.run.id,
            reason: "Dataset deleted.",
            completedAt: new Date().toISOString(),
          });
          activeRuns.delete(active.run.id);
        }
      }
      await store.deleteDataset(datasetId);
    },

    async listCases(datasetId: string, filter?: EvalCaseListFilter): Promise<EvalCase[]> {
      await requireDataset(datasetId);
      return store.listCases(datasetId, filter);
    },

    async upsertCases(datasetId: string, drafts: readonly EvalCaseDraft[]): Promise<EvalCase[]> {
      await requireDataset(datasetId);
      if (!Array.isArray(drafts)) {
        throw new EvalEngineError({
          code: "bad_request",
          status: 400,
          message: "Cases payload must be an array.",
        });
      }
      const upserted = await store.upsertCases(datasetId, drafts);
      if (drafts.length > 0) {
        await bumpDatasetRevision(datasetId);
      }
      return upserted;
    },

    async deleteCase(datasetId: string, caseId: string): Promise<void> {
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
      await bumpDatasetRevision(datasetId);
    },

    async importJsonl(
      datasetId: string,
      jsonl: string,
    ): Promise<{ dataset: EvalDataset; imported: number }> {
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
      const upserted = await store.upsertCases(datasetId, drafts);
      const updatedDataset = await bumpDatasetRevision(datasetId);
      return { dataset: updatedDataset, imported: upserted.length };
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
      const dataset = await requireDataset(datasetId);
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

      const existingCases = await store.listCases(datasetId);
      const existingExternalIds = new Set<string>();
      for (const existing of existingCases) {
        if (existing.externalId !== undefined) {
          existingExternalIds.add(existing.externalId);
        }
      }

      let inserted = 0;
      let updated = 0;
      const drafts: EvalCaseDraft[] = [];
      for (const item of items) {
        if (existingExternalIds.has(item.externalId)) {
          updated += 1;
        } else {
          inserted += 1;
          existingExternalIds.add(item.externalId);
        }
        drafts.push({
          externalId: item.externalId,
          input: item.input,
          ...(item.expected !== undefined ? { expected: item.expected } : {}),
          ...(item.tags !== undefined ? { tags: item.tags } : {}),
          ...(item.metadata !== undefined ? { metadata: item.metadata } : {}),
        });
      }

      let finalRevision = dataset.revision;
      if (drafts.length > 0) {
        await store.upsertCases(datasetId, drafts);
        const updatedDataset = await bumpDatasetRevision(datasetId);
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
      const spec = validateScorerSpec(request.scorer);
      if (
        typeof request.caseDraft !== "object" ||
        request.caseDraft === null ||
        typeof request.caseDraft.input !== "object" ||
        request.caseDraft.input === null
      ) {
        throw new EvalEngineError({
          code: "bad_request",
          status: 400,
          message: "previewScorer requires a valid caseDraft with an input object.",
        });
      }
      if (typeof request.output !== "object" || request.output === null) {
        throw new EvalEngineError({
          code: "bad_request",
          status: 400,
          message: "previewScorer requires an output object.",
        });
      }

      const fn = scorerRegistry.resolve(spec);
      const now = new Date().toISOString();
      const syntheticCase: EvalCase = {
        id: request.caseDraft.id ?? "preview-case",
        datasetId: "preview-dataset",
        ...(request.caseDraft.externalId !== undefined
          ? { externalId: request.caseDraft.externalId }
          : {}),
        input: structuredClone(request.caseDraft.input),
        ...(request.caseDraft.expected !== undefined
          ? { expected: structuredClone(request.caseDraft.expected) }
          : {}),
        ...(request.caseDraft.tags !== undefined ? { tags: [...request.caseDraft.tags] } : {}),
        ...(request.caseDraft.metadata !== undefined
          ? { metadata: structuredClone(request.caseDraft.metadata) }
          : {}),
        createdAt: now,
        updatedAt: now,
      };
      const effectiveSignal = signal ?? new AbortController().signal;
      const result = await fn({
        evalCase: syntheticCase,
        output: structuredClone(request.output),
        spec,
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
          id: randomUUID(),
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
        const stream: RunStreamState = {
          events: [],
          listeners: new Set(),
          done: false,
        };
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

        runStreams.set(persistedRun.id, stream);
        activeRuns.set(persistedRun.id, active);
        pendingStarts -= 1;
        slotReserved = false;

        emitEvent(stream, {
          type: "eval_run_start",
          runId: persistedRun.id,
          datasetId: dataset.id,
          datasetRevision: dataset.revision,
          totalCases: cases.length,
          startedAt: now,
        });

        // Kick off bounded concurrent execution asynchronously.
        void executeRun(active, target, cases);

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
          const saved = await store.saveRun(cancelledRun);
          emitEvent(active.stream, {
            type: "run_aborted",
            runId,
            reason: "Cancelled by user.",
            completedAt,
          });

          return saved;
        } finally {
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

    subscribeRun(
      runId: string,
      listener: EvalEventListener,
      signal?: AbortSignal,
    ): () => void {
      if (signal?.aborted) {
        return () => {};
      }

      const stream = runStreams.get(runId);
      if (stream === undefined) {
        return () => {};
      }

      // Synchronously replay buffered events in order so both live and late subscribers
      // observe the complete timeline.
      for (const buffered of stream.events) {
        if (signal?.aborted) {
          return () => {};
        }
        listener(structuredClone(buffered));
      }

      if (stream.done || signal?.aborted) {
        return () => {};
      }

      stream.listeners.add(listener);

      let unsubscribed = false;
      const unsubscribe = (): void => {
        if (unsubscribed) {
          return;
        }
        unsubscribed = true;
        stream.listeners.delete(listener);
        signal?.removeEventListener("abort", unsubscribe);
      };

      if (signal !== undefined) {
        signal.addEventListener("abort", unsubscribe, { once: true });
      }

      return unsubscribe;
    },

    async pinBaseline(datasetId: string, runId: string | null): Promise<EvalDataset> {
      await requireDataset(datasetId);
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
      const latest = await requireDataset(datasetId);
      const updated: EvalDataset = {
        ...latest,
        baselineRunId: runId,
        updatedAt: new Date().toISOString(),
      };
      return store.saveDataset(updated);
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
      if (typeof input.caseId !== "string" || input.caseId.trim().length === 0) {
        throw new EvalEngineError({
          code: "bad_request",
          status: 400,
          message: "Review caseId must be a non-empty string.",
        });
      }
      if (typeof input.verdict !== "string" || !VALID_HUMAN_VERDICTS.has(input.verdict)) {
        throw new EvalEngineError({
          code: "bad_request",
          status: 400,
          message: 'Review verdict must be "pass", "fail", or "skip".',
        });
      }
      if (
        input.score !== undefined &&
        (typeof input.score !== "number" ||
          !Number.isFinite(input.score) ||
          input.score < 0 ||
          input.score > 1)
      ) {
        throw new EvalEngineError({
          code: "bad_request",
          status: 400,
          message: "Review score must be a finite number between 0 and 1.",
        });
      }

      const reviewerId =
        typeof input.reviewerId === "string" && input.reviewerId.trim().length > 0
          ? input.reviewerId.trim()
          : "anonymous";
      const existingReviews = await store.listHumanReviews(runId);
      const existing = existingReviews.find(
        (r) => r.caseId === input.caseId && r.reviewerId === reviewerId,
      );
      const now = new Date().toISOString();

      const review: EvalHumanReview = {
        id: existing?.id ?? randomUUID(),
        runId,
        caseId: input.caseId.trim(),
        reviewerId,
        verdict: input.verdict,
        ...(input.score !== undefined ? { score: input.score } : {}),
        ...(input.defectTags !== undefined ? { defectTags: [...input.defectTags] } : {}),
        ...(input.notes !== undefined ? { notes: input.notes } : {}),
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

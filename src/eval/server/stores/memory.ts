import type {
  EvalCase,
  EvalCaseDraft,
  EvalCaseResult,
  EvalDataset,
  EvalHumanReview,
  EvalRun,
  EvalScorerSpec,
} from "../../index.js";
import { applyCaseFilter, mergeUpsertedCases } from "./helpers.js";
import type { EvalCaseListFilter, EvalStore } from "./types.js";

/**
 * Records loaded into a {@link memoryEvalStore} before first use.
 */
export interface MemoryEvalStoreSeed {
  /** Eval Datasets to preload. */
  datasets?: readonly EvalDataset[];
  /** Eval Cases to preload, grouped by their `datasetId`. */
  cases?: readonly EvalCase[];
  /** Eval Scorer specs to preload. */
  scorers?: readonly EvalScorerSpec[];
  /** Eval Runs to preload. */
  runs?: readonly EvalRun[];
  /** Per-case results to preload, grouped by their `runId`. */
  caseResults?: readonly EvalCaseResult[];
  /** Human Reviews to preload, keyed by run, case and reviewer. */
  humanReviews?: readonly EvalHumanReview[];
}

function reviewKey(caseId: string, reviewerId: string): string {
  return `${caseId}\0${reviewerId}`;
}

/**
 * Creates an in-memory Eval Store, optionally seeded with datasets, cases, scorers, runs and reviews.
 *
 * @param seed - Records loaded before first use; they are cloned, so later changes to the seed objects have no effect.
 * @returns An {@link EvalStore} for {@link createEvalEngine}.
 * @remarks Every read and write goes through `structuredClone`, deleting a dataset or run cascades to its children, and case and Human Review upserts are idempotent. Data is lost on restart; use {@link fileEvalStore} or your own {@link EvalStore} for persistence. New case IDs use Web Crypto.
 * @example
 * ```ts
 * import { createEvalEngine, memoryEvalStore } from "@pelen/kit/eval/server";
 *
 * const engine = createEvalEngine({ store: memoryEvalStore() });
 * const dataset = await engine.createDataset({ name: "Support answers" });
 * ```
 */
export function memoryEvalStore(seed?: MemoryEvalStoreSeed): EvalStore {
  const datasets = new Map<string, EvalDataset>();
  const casesByDataset = new Map<string, Map<string, EvalCase>>();
  const scorers = new Map<string, EvalScorerSpec>();
  const runs = new Map<string, EvalRun>();
  const caseResultsByRun = new Map<string, Map<string, EvalCaseResult>>();
  const reviewsByRun = new Map<string, Map<string, EvalHumanReview>>();

  if (seed?.datasets) {
    for (const ds of seed.datasets) {
      datasets.set(ds.id, structuredClone(ds));
    }
  }
  if (seed?.cases) {
    for (const evalCase of seed.cases) {
      let dsCases = casesByDataset.get(evalCase.datasetId);
      if (!dsCases) {
        dsCases = new Map();
        casesByDataset.set(evalCase.datasetId, dsCases);
      }
      dsCases.set(evalCase.id, structuredClone(evalCase));
    }
  }
  if (seed?.scorers) {
    for (const scorer of seed.scorers) {
      scorers.set(scorer.id, structuredClone(scorer));
    }
  }
  if (seed?.runs) {
    for (const run of seed.runs) {
      runs.set(run.id, structuredClone(run));
    }
  }
  if (seed?.caseResults) {
    for (const result of seed.caseResults) {
      let runResults = caseResultsByRun.get(result.runId);
      if (!runResults) {
        runResults = new Map();
        caseResultsByRun.set(result.runId, runResults);
      }
      runResults.set(result.caseId, structuredClone(result));
    }
  }
  if (seed?.humanReviews) {
    for (const review of seed.humanReviews) {
      let runReviews = reviewsByRun.get(review.runId);
      if (!runReviews) {
        runReviews = new Map();
        reviewsByRun.set(review.runId, runReviews);
      }
      runReviews.set(reviewKey(review.caseId, review.reviewerId), structuredClone(review));
    }
  }

  return {
    async listDatasets(): Promise<EvalDataset[]> {
      return Array.from(datasets.values(), (ds) => structuredClone(ds));
    },

    async getDataset(datasetId: string): Promise<EvalDataset | null> {
      const ds = datasets.get(datasetId);
      return ds ? structuredClone(ds) : null;
    },

    async saveDataset(dataset: EvalDataset): Promise<EvalDataset> {
      const copy = structuredClone(dataset);
      datasets.set(copy.id, copy);
      return structuredClone(copy);
    },

    async deleteDataset(datasetId: string): Promise<void> {
      datasets.delete(datasetId);
      casesByDataset.delete(datasetId);

      for (const [runId, run] of runs) {
        if (run.datasetId === datasetId) {
          runs.delete(runId);
          caseResultsByRun.delete(runId);
          reviewsByRun.delete(runId);
        }
      }
    },

    async listCases(datasetId: string, filter?: EvalCaseListFilter): Promise<EvalCase[]> {
      const dsCases = casesByDataset.get(datasetId);
      if (!dsCases) {
        return [];
      }
      return applyCaseFilter(Array.from(dsCases.values()), filter).map((item) =>
        structuredClone(item),
      );
    },

    async getCase(datasetId: string, caseId: string): Promise<EvalCase | null> {
      const item = casesByDataset.get(datasetId)?.get(caseId);
      return item ? structuredClone(item) : null;
    },

    async upsertCases(datasetId: string, drafts: readonly EvalCaseDraft[]): Promise<EvalCase[]> {
      let dsCases = casesByDataset.get(datasetId);
      if (!dsCases) {
        dsCases = new Map();
        casesByDataset.set(datasetId, dsCases);
      }

      return mergeUpsertedCases(dsCases, datasetId, drafts);
    },

    async deleteCase(datasetId: string, caseId: string): Promise<void> {
      casesByDataset.get(datasetId)?.delete(caseId);
    },

    async listScorers(): Promise<EvalScorerSpec[]> {
      return Array.from(scorers.values(), (scorer) => structuredClone(scorer));
    },

    async getScorer(scorerId: string): Promise<EvalScorerSpec | null> {
      const scorer = scorers.get(scorerId);
      return scorer ? structuredClone(scorer) : null;
    },

    async saveScorer(scorer: EvalScorerSpec): Promise<EvalScorerSpec> {
      const copy = structuredClone(scorer);
      scorers.set(copy.id, copy);
      return structuredClone(copy);
    },

    async deleteScorer(scorerId: string): Promise<void> {
      scorers.delete(scorerId);
    },

    async listRuns(datasetId?: string): Promise<EvalRun[]> {
      const result: EvalRun[] = [];
      for (const run of runs.values()) {
        if (datasetId === undefined || run.datasetId === datasetId) {
          result.push(structuredClone(run));
        }
      }
      return result;
    },

    async getRun(runId: string): Promise<EvalRun | null> {
      const run = runs.get(runId);
      return run ? structuredClone(run) : null;
    },

    async saveRun(run: EvalRun): Promise<EvalRun> {
      const copy = structuredClone(run);
      runs.set(copy.id, copy);
      return structuredClone(copy);
    },

    async deleteRun(runId: string): Promise<void> {
      runs.delete(runId);
      caseResultsByRun.delete(runId);
      reviewsByRun.delete(runId);
    },

    async listCaseResults(runId: string): Promise<EvalCaseResult[]> {
      const runResults = caseResultsByRun.get(runId);
      if (!runResults) {
        return [];
      }
      return Array.from(runResults.values(), (result) => structuredClone(result));
    },

    async saveCaseResult(result: EvalCaseResult): Promise<EvalCaseResult> {
      let runResults = caseResultsByRun.get(result.runId);
      if (!runResults) {
        runResults = new Map();
        caseResultsByRun.set(result.runId, runResults);
      }
      const copy = structuredClone(result);
      runResults.set(copy.caseId, copy);
      return structuredClone(copy);
    },

    async listHumanReviews(runId: string): Promise<EvalHumanReview[]> {
      const runReviews = reviewsByRun.get(runId);
      if (!runReviews) {
        return [];
      }
      return Array.from(runReviews.values(), (review) => structuredClone(review));
    },

    async saveHumanReview(review: EvalHumanReview): Promise<EvalHumanReview> {
      let runReviews = reviewsByRun.get(review.runId);
      if (!runReviews) {
        runReviews = new Map();
        reviewsByRun.set(review.runId, runReviews);
      }
      const copy = structuredClone(review);
      runReviews.set(reviewKey(copy.caseId, copy.reviewerId), copy);
      return structuredClone(copy);
    },
  };
}

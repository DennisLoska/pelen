import { randomUUID } from "node:crypto";

import type {
  EvalCase,
  EvalCaseDraft,
  EvalCaseResult,
  EvalDataset,
  EvalHumanReview,
  EvalModality,
  EvalRun,
  EvalScorerSpec,
} from "../../index.js";
import type { EvalCaseListFilter, EvalStore } from "./types.js";

export interface MemoryEvalStoreSeed {
  datasets?: readonly EvalDataset[];
  cases?: readonly EvalCase[];
  scorers?: readonly EvalScorerSpec[];
  runs?: readonly EvalRun[];
  caseResults?: readonly EvalCaseResult[];
  humanReviews?: readonly EvalHumanReview[];
}

function caseMatchesModality(evalCase: EvalCase, modality: EvalModality): boolean {
  const inputArtifacts = evalCase.input.artifacts ?? [];
  const expectedArtifacts = evalCase.expected?.artifacts ?? [];
  const totalArtifacts = inputArtifacts.length + expectedArtifacts.length;
  if (totalArtifacts === 0) {
    return modality === "text";
  }
  return (
    inputArtifacts.some((artifact) => artifact.kind === modality) ||
    expectedArtifacts.some((artifact) => artifact.kind === modality)
  );
}

function caseMatchesSearch(evalCase: EvalCase, needle: string): boolean {
  const haystacks: Array<string | undefined> = [
    evalCase.id,
    evalCase.externalId,
    evalCase.input.prompt,
    evalCase.input.systemPrompt,
    evalCase.expected?.text,
    evalCase.expected?.label,
    evalCase.expected?.rubric,
  ];
  if (evalCase.input.messages) {
    for (const msg of evalCase.input.messages) {
      haystacks.push(msg.content);
    }
  }
  if (evalCase.tags) {
    for (const tag of evalCase.tags) {
      haystacks.push(tag);
    }
  }
  return haystacks.some((value) => value !== undefined && value.toLowerCase().includes(needle));
}

function applyCaseFilter(cases: readonly EvalCase[], filter?: EvalCaseListFilter): EvalCase[] {
  let filtered = [...cases];
  if (!filter) {
    return filtered;
  }

  if (filter.caseIds && filter.caseIds.length > 0) {
    const allowed = new Set(filter.caseIds);
    filtered = filtered.filter((item) => allowed.has(item.id));
  }

  if (filter.tags && filter.tags.length > 0) {
    const requiredTags = filter.tags;
    filtered = filtered.filter((item) => {
      const itemTags = item.tags ?? [];
      return requiredTags.every((tag) => itemTags.includes(tag));
    });
  }

  if (filter.modality !== undefined) {
    const targetModality = filter.modality;
    filtered = filtered.filter((item) => caseMatchesModality(item, targetModality));
  }

  if (filter.search !== undefined) {
    const needle = filter.search.trim().toLowerCase();
    if (needle.length > 0) {
      filtered = filtered.filter((item) => caseMatchesSearch(item, needle));
    }
  }

  if (filter.limit !== undefined && Number.isFinite(filter.limit)) {
    filtered = filtered.slice(0, Math.max(0, Math.floor(filter.limit)));
  }

  return filtered;
}

function reviewKey(caseId: string, reviewerId: string): string {
  return `${caseId}\0${reviewerId}`;
}

/**
 * In-memory `EvalStore` implementation with full `structuredClone` isolation,
 * cascading dataset/run deletes, and idempotent case & human review upserts.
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

      const now = new Date().toISOString();
      const upserted: EvalCase[] = [];

      for (const draft of drafts) {
        let existing: EvalCase | undefined;
        if (draft.externalId !== undefined) {
          for (const candidate of dsCases.values()) {
            if (candidate.externalId === draft.externalId) {
              existing = candidate;
              break;
            }
          }
        }
        if (!existing && draft.id !== undefined) {
          existing = dsCases.get(draft.id);
        }

        const id = existing?.id ?? draft.id ?? randomUUID();
        const externalId = draft.externalId ?? existing?.externalId;
        const nextCase: EvalCase = {
          id,
          datasetId,
          ...(externalId !== undefined ? { externalId } : {}),
          input: structuredClone(draft.input),
          ...(draft.expected !== undefined ? { expected: structuredClone(draft.expected) } : {}),
          ...(draft.tags !== undefined ? { tags: [...draft.tags] } : {}),
          ...(draft.metadata !== undefined ? { metadata: structuredClone(draft.metadata) } : {}),
          createdAt: existing?.createdAt ?? now,
          updatedAt: now,
        };

        dsCases.set(id, nextCase);
        upserted.push(structuredClone(nextCase));
      }

      return upserted;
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

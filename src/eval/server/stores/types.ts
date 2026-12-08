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

export interface EvalCaseListFilter {
  tags?: readonly string[];
  modality?: EvalModality;
  search?: string;
  caseIds?: readonly string[];
  limit?: number;
}

export interface EvalStore {
  listDatasets(): Promise<EvalDataset[]>;
  getDataset(datasetId: string): Promise<EvalDataset | null>;
  saveDataset(dataset: EvalDataset): Promise<EvalDataset>;
  deleteDataset(datasetId: string): Promise<void>;

  listCases(datasetId: string, filter?: EvalCaseListFilter): Promise<EvalCase[]>;
  getCase(datasetId: string, caseId: string): Promise<EvalCase | null>;
  upsertCases(datasetId: string, drafts: readonly EvalCaseDraft[]): Promise<EvalCase[]>;
  deleteCase(datasetId: string, caseId: string): Promise<void>;

  listScorers(): Promise<EvalScorerSpec[]>;
  getScorer(scorerId: string): Promise<EvalScorerSpec | null>;
  saveScorer(scorer: EvalScorerSpec): Promise<EvalScorerSpec>;
  deleteScorer(scorerId: string): Promise<void>;

  listRuns(datasetId?: string): Promise<EvalRun[]>;
  getRun(runId: string): Promise<EvalRun | null>;
  saveRun(run: EvalRun): Promise<EvalRun>;
  deleteRun(runId: string): Promise<void>;

  listCaseResults(runId: string): Promise<EvalCaseResult[]>;
  saveCaseResult(result: EvalCaseResult): Promise<EvalCaseResult>;

  listHumanReviews(runId: string): Promise<EvalHumanReview[]>;
  saveHumanReview(review: EvalHumanReview): Promise<EvalHumanReview>;
}

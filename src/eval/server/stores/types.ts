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

/**
 * Filter applied by {@link EvalStore.listCases}; every field narrows the result further.
 */
export interface EvalCaseListFilter {
  /** Tags that every returned Eval Case must carry. */
  tags?: readonly string[];
  /** Artifact modality that an input or expected artifact must have; cases without artifacts count as `text`. */
  modality?: EvalModality;
  /** Case-insensitive substring matched against ids, prompts, messages, expected text, labels, rubrics and tags. */
  search?: string;
  /** Case ids to keep; an empty array returns no cases. */
  caseIds?: readonly string[];
  /** Maximum number of cases returned after all other filters. */
  limit?: number;
}

/**
 * Database-agnostic persistence boundary for Eval Datasets, Eval Cases, Eval Scorers, Eval Runs, case results and Human Reviews.
 *
 * @remarks Implement it over your own database and pass it to {@link createEvalEngine}; {@link memoryEvalStore} and {@link fileEvalStore} are the built-in defaults. Implementations should return copies so callers cannot mutate stored records.
 */
export interface EvalStore {
  /** Resolves to every stored Eval Dataset. */
  listDatasets(): Promise<EvalDataset[]>;
  /** Resolves to one Eval Dataset, or `null` when it does not exist. */
  getDataset(datasetId: string): Promise<EvalDataset | null>;
  /** Creates or replaces an Eval Dataset and resolves to the stored copy. */
  saveDataset(dataset: EvalDataset): Promise<EvalDataset>;
  /** Deletes an Eval Dataset together with its cases and every Eval Run that targets it. */
  deleteDataset(datasetId: string): Promise<void>;

  /** Resolves to the Eval Cases of a dataset that match the optional filter. */
  listCases(datasetId: string, filter?: EvalCaseListFilter): Promise<EvalCase[]>;
  /** Resolves to one Eval Case, or `null` when it does not exist. */
  getCase(datasetId: string, caseId: string): Promise<EvalCase | null>;
  /** Inserts or updates Eval Cases (matched by `externalId`, then `id`) and resolves to the stored cases. */
  upsertCases(datasetId: string, drafts: readonly EvalCaseDraft[]): Promise<EvalCase[]>;
  /** Deletes one Eval Case from a dataset. */
  deleteCase(datasetId: string, caseId: string): Promise<void>;

  /** Resolves to every stored Eval Scorer spec. */
  listScorers(): Promise<EvalScorerSpec[]>;
  /** Resolves to one Eval Scorer spec, or `null` when it does not exist. */
  getScorer(scorerId: string): Promise<EvalScorerSpec | null>;
  /** Creates or replaces an Eval Scorer spec and resolves to the stored copy. */
  saveScorer(scorer: EvalScorerSpec): Promise<EvalScorerSpec>;
  /** Deletes one Eval Scorer spec. */
  deleteScorer(scorerId: string): Promise<void>;

  /** Resolves to every Eval Run, optionally only those of one dataset. */
  listRuns(datasetId?: string): Promise<EvalRun[]>;
  /** Resolves to one Eval Run, or `null` when it does not exist. */
  getRun(runId: string): Promise<EvalRun | null>;
  /** Creates or replaces an Eval Run and resolves to the stored copy. */
  saveRun(run: EvalRun): Promise<EvalRun>;
  /** Deletes an Eval Run together with its case results and Human Reviews. */
  deleteRun(runId: string): Promise<void>;

  /** Resolves to the per-case results of an Eval Run. */
  listCaseResults(runId: string): Promise<EvalCaseResult[]>;
  /** Creates or replaces the result of one case in an Eval Run and resolves to the stored copy. */
  saveCaseResult(result: EvalCaseResult): Promise<EvalCaseResult>;

  /** Resolves to the Human Reviews recorded for an Eval Run. */
  listHumanReviews(runId: string): Promise<EvalHumanReview[]>;
  /** Creates or replaces a Human Review (one per case and reviewer) and resolves to the stored copy. */
  saveHumanReview(review: EvalHumanReview): Promise<EvalHumanReview>;
}

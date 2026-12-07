export type EvalModality =
  | "text"
  | "image"
  | "audio"
  | "video"
  | "transition"
  | "json"
  | "trace";

export interface EvalTraceSpan {
  id: string;
  name: string;
  parentId?: string;
  kind?: "llm" | "tool" | "retrieval" | "guardrail" | "custom";
  startMs?: number;
  durationMs?: number;
  status?: "ok" | "error";
  error?: string;
  input?: unknown;
  output?: unknown;
  attributes?: Record<string, unknown>;
}

export interface EvalTextArtifact {
  kind: "text";
  text: string;
  label?: string;
  mimeType?: string;
  metadata?: Record<string, unknown>;
}

export interface EvalImageArtifact {
  kind: "image";
  url: string;
  alt?: string;
  label?: string;
  mimeType?: string;
  width?: number;
  height?: number;
  aspectRatio?: number;
  hasTextOverlay?: boolean;
  metadata?: Record<string, unknown>;
}

export interface EvalAudioArtifact {
  kind: "audio";
  url: string;
  label?: string;
  mimeType?: string;
  durationSec?: number;
  lufs?: number;
  truePeakDbfs?: number;
  deadAirSec?: number;
  sampleRateHz?: number;
  channels?: number;
  metadata?: Record<string, unknown>;
}

export interface EvalVideoArtifact {
  kind: "video";
  url: string;
  label?: string;
  mimeType?: string;
  posterUrl?: string;
  width?: number;
  height?: number;
  durationSec?: number;
  fps?: number;
  lufs?: number;
  truePeakDbfs?: number;
  metadata?: Record<string, unknown>;
}

export interface EvalTransitionArtifact {
  kind: "transition";
  transitionKind: string;
  durationMs?: number;
  fromFrame?: EvalImageArtifact;
  toFrame?: EvalImageArtifact;
  clipUrl?: string;
  continuityScoreHint?: number;
  label?: string;
  metadata?: Record<string, unknown>;
}

export interface EvalJsonArtifact {
  kind: "json";
  value: unknown;
  label?: string;
  schemaName?: string;
  metadata?: Record<string, unknown>;
}

export interface EvalTraceArtifact {
  kind: "trace";
  spans: readonly EvalTraceSpan[];
  label?: string;
  totalDurationMs?: number;
  metadata?: Record<string, unknown>;
}

export type EvalArtifact =
  | EvalTextArtifact
  | EvalImageArtifact
  | EvalAudioArtifact
  | EvalVideoArtifact
  | EvalTransitionArtifact
  | EvalJsonArtifact
  | EvalTraceArtifact;

export interface EvalCaseMessage {
  role: "system" | "user" | "assistant" | "tool";
  content: string;
}

export interface EvalCaseInput {
  prompt?: string;
  systemPrompt?: string;
  messages?: readonly EvalCaseMessage[];
  variables?: Record<string, unknown>;
  artifacts?: readonly EvalArtifact[];
  metadata?: Record<string, unknown>;
}

export interface EvalCaseExpected {
  text?: string;
  label?: string;
  json?: unknown;
  shouldRefuse?: boolean;
  requiredSubstrings?: readonly string[];
  forbiddenSubstrings?: readonly string[];
  regex?: string;
  maxLatencyMs?: number;
  maxCostUsd?: number;
  artifacts?: readonly EvalArtifact[];
  rubric?: string;
  metadata?: Record<string, unknown>;
}

export interface EvalDataset {
  id: string;
  name: string;
  description?: string;
  revision: number;
  caseCount?: number;
  tags?: readonly string[];
  metadata?: Record<string, unknown>;
  baselineRunId?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface EvalDatasetInput {
  name: string;
  description?: string;
  tags?: readonly string[];
  metadata?: Record<string, unknown>;
}

export interface EvalCaseDraft {
  id?: string;
  externalId?: string;
  input: EvalCaseInput;
  expected?: EvalCaseExpected;
  tags?: readonly string[];
  metadata?: Record<string, unknown>;
}

export interface EvalCase {
  id: string;
  datasetId: string;
  externalId?: string;
  input: EvalCaseInput;
  expected?: EvalCaseExpected;
  tags?: readonly string[];
  metadata?: Record<string, unknown>;
  createdAt: string;
  updatedAt: string;
}

export type EvalScorerKind =
  | "exact_match"
  | "contains"
  | "regex"
  | "json_schema"
  | "json_field_match"
  | "numeric_range"
  | "label_match"
  | "guardrail_compliance"
  | "latency_budget"
  | "cost_budget"
  | "image_technical"
  | "audio_technical"
  | "video_transition"
  | "llm_judge"
  | "judge_panel"
  | "custom";

export interface EvalScorerSpec {
  id: string;
  name: string;
  description?: string;
  kind: EvalScorerKind;
  weight: number;
  threshold: number;
  hardFail: boolean;
  enabled: boolean;
  config: Record<string, unknown>;
  createdAt?: string;
  updatedAt?: string;
}

export interface EvalScorerPanelVote {
  provider: string;
  model: string;
  score: number;
  passed: boolean;
  reason?: string;
  latencyMs?: number;
  error?: string;
}

export interface EvalScorerResult {
  scorerId: string;
  scorerName: string;
  kind: EvalScorerKind;
  score: number;
  passed: boolean;
  hardFail: boolean;
  reason: string;
  latencyMs: number;
  panelVotes?: readonly EvalScorerPanelVote[];
  panelSpread?: number;
  panelAgreement?: number;
  details?: Readonly<Record<string, unknown>>;
  metadata?: Record<string, unknown>;
}

export interface EvalTargetDescriptor {
  id: string;
  name: string;
  description?: string;
  modalities?: readonly EvalModality[];
  provider?: string;
  model?: string;
  metadata?: Record<string, unknown>;
}

export interface EvalTargetToolCall {
  id?: string;
  name: string;
  args: unknown;
  result?: unknown;
  ok?: boolean;
}

export interface EvalTargetOutput {
  text?: string;
  json?: unknown;
  artifacts?: readonly EvalArtifact[];
  toolCalls?: readonly EvalTargetToolCall[];
  refused?: boolean;
  latencyMs: number;
  inputTokens?: number;
  outputTokens?: number;
  costUsd?: number;
  provider?: string;
  model?: string;
  metadata?: Record<string, unknown>;
}

export type EvalRunStatus = "queued" | "running" | "completed" | "failed" | "cancelled";

export type EvalCaseStatus = "pending" | "running" | "passed" | "failed" | "error" | "skipped";

export interface EvalRunConfig {
  concurrency: number;
  passThreshold: number;
  caseTimeoutMs: number;
  caseIds?: readonly string[];
  tags?: readonly string[];
  limit?: number;
  targetParams?: Record<string, unknown>;
  metadata?: Record<string, unknown>;
}

export interface WilsonInterval {
  lower: number;
  upper: number;
}

export interface EvalScorerMetricSummary {
  scorerId: string;
  scorerName: string;
  kind: EvalScorerKind;
  passCount: number;
  failCount: number;
  passRate: number;
  averageScore: number;
}

export interface EvalRunMetrics {
  totalCases: number;
  passCount: number;
  failCount: number;
  errorCount: number;
  passRate: number;
  wilson95: WilsonInterval;
  averageScore: number;
  latencyMs: {
    p50: number;
    p95: number;
    mean: number;
  };
  tokens: {
    input: number;
    output: number;
    total: number;
  };
  costUsd: number;
  byScorer: Record<string, EvalScorerMetricSummary>;
}

export interface EvalCaseResult {
  runId: string;
  caseId: string;
  status: EvalCaseStatus;
  score: number;
  hardFailed: boolean;
  output?: EvalTargetOutput;
  scorerResults: readonly EvalScorerResult[];
  latencyMs: number;
  error?: string;
  completedAt: string;
}

export interface EvalRun {
  id: string;
  datasetId: string;
  datasetRevision: number;
  targetId: string;
  scorerIds: readonly string[];
  status: EvalRunStatus;
  config: EvalRunConfig;
  metrics?: EvalRunMetrics;
  error?: string;
  label?: string;
  metadata?: Record<string, unknown>;
  createdAt: string;
  startedAt?: string;
  completedAt?: string;
}

export type EvalHumanVerdict = "pass" | "fail" | "skip";

export interface EvalHumanReview {
  id: string;
  runId: string;
  caseId: string;
  reviewerId: string;
  verdict: EvalHumanVerdict;
  score?: number;
  defectTags?: readonly string[];
  notes?: string;
  createdAt: string;
  updatedAt?: string;
}

export interface EvalHumanReviewInput {
  caseId: string;
  reviewerId?: string;
  verdict: EvalHumanVerdict;
  score?: number;
  defectTags?: readonly string[];
  notes?: string;
}

export interface EvalConcordanceMetrics {
  totalReviewed: number;
  agreementRate: number;
  cohensKappa: number;
  precision: number;
  recall: number;
  truePositives: number;
  trueNegatives: number;
  falsePositives: number;
  falseNegatives: number;
}

export type EvalCaseDeltaClassification = "regression" | "improvement" | "unchanged";

export interface EvalCaseDelta {
  caseId: string;
  baselineStatus: EvalCaseStatus;
  candidateStatus: EvalCaseStatus;
  baselineScore: number;
  candidateScore: number;
  scoreDelta: number;
  latencyDeltaMs: number;
  classification: EvalCaseDeltaClassification;
}

export interface EvalScorerDelta {
  scorerId: string;
  scorerName: string;
  kind: EvalScorerKind;
  baselinePassRate: number;
  candidatePassRate: number;
  passRateDelta: number;
  baselineAverageScore: number;
  candidateAverageScore: number;
  averageScoreDelta: number;
}

export interface EvalBaselineComparison {
  baselineRunId: string;
  candidateRunId: string;
  passRateDelta: number;
  averageScoreDelta: number;
  latencyP50DeltaMs: number;
  costUsdDelta: number;
  regressions: readonly EvalCaseDelta[];
  improvements: readonly EvalCaseDelta[];
  unchanged: readonly EvalCaseDelta[];
  onlyInBaseline: readonly string[];
  onlyInCandidate: readonly string[];
  scorerDeltas: readonly EvalScorerDelta[];
}

export interface EvalIngestionSummary {
  datasetId: string;
  adapterId?: string;
  inserted: number;
  updated: number;
  skipped: number;
  total: number;
  datasetRevision: number;
  errors?: readonly string[];
}

export interface EvalScorerPreviewRequest {
  scorer: EvalScorerSpec;
  caseDraft: EvalCaseDraft;
  output: EvalTargetOutput;
}

export interface EvalScorerPreviewResult {
  result: EvalScorerResult;
}

export interface EvalStartRunRequest {
  datasetId: string;
  targetId: string;
  scorerIds?: readonly string[];
  config?: Partial<EvalRunConfig>;
  label?: string;
  metadata?: Record<string, unknown>;
}

export interface EvalRunDetail {
  run: EvalRun;
  results: readonly EvalCaseResult[];
  reviews?: readonly EvalHumanReview[];
  concordance?: EvalConcordanceMetrics;
}

export type EvalEvent =
  | {
      type: "eval_run_start";
      runId: string;
      datasetId: string;
      datasetRevision: number;
      totalCases: number;
      startedAt: string;
    }
  | {
      type: "case_start";
      runId: string;
      caseId: string;
      caseIndex: number;
    }
  | {
      type: "scorer_result";
      runId: string;
      caseId: string;
      result: EvalScorerResult;
    }
  | {
      type: "case_result";
      runId: string;
      result: EvalCaseResult;
    }
  | {
      type: "run_summary";
      runId: string;
      metrics: EvalRunMetrics;
    }
  | {
      type: "run_done";
      runId: string;
      status: "completed" | "failed" | "cancelled";
      completedAt: string;
      metrics?: EvalRunMetrics;
    }
  | {
      type: "run_aborted";
      runId: string;
      reason?: string;
      completedAt: string;
    }
  | {
      type: "run_error";
      runId: string;
      code: string;
      message: string;
      retryable: boolean;
    };

export interface EvalClient {
  listDatasets(signal?: AbortSignal): Promise<EvalDataset[]>;
  getDataset(datasetId: string, signal?: AbortSignal): Promise<EvalDataset>;
  createDataset(input: EvalDatasetInput, signal?: AbortSignal): Promise<EvalDataset>;
  deleteDataset(datasetId: string, signal?: AbortSignal): Promise<void>;
  listCases(datasetId: string, signal?: AbortSignal): Promise<EvalCase[]>;
  upsertCases(
    datasetId: string,
    cases: readonly EvalCaseDraft[],
    signal?: AbortSignal,
  ): Promise<EvalCase[]>;
  deleteCase(datasetId: string, caseId: string, signal?: AbortSignal): Promise<void>;
  importJsonl(
    datasetId: string,
    jsonl: string,
    signal?: AbortSignal,
  ): Promise<{ dataset: EvalDataset; imported: number }>;
  exportJsonl(datasetId: string, signal?: AbortSignal): Promise<string>;
  ingest(
    datasetId: string,
    adapterId: string,
    source: unknown,
    signal?: AbortSignal,
  ): Promise<EvalIngestionSummary>;
  listScorers(signal?: AbortSignal): Promise<EvalScorerSpec[]>;
  saveScorer(scorer: EvalScorerSpec, signal?: AbortSignal): Promise<EvalScorerSpec>;
  deleteScorer(scorerId: string, signal?: AbortSignal): Promise<void>;
  previewScorer(
    request: EvalScorerPreviewRequest,
    signal?: AbortSignal,
  ): Promise<EvalScorerPreviewResult>;
  listTargets(signal?: AbortSignal): Promise<EvalTargetDescriptor[]>;
  listRuns(datasetId?: string, signal?: AbortSignal): Promise<EvalRun[]>;
  getRun(runId: string, signal?: AbortSignal): Promise<EvalRunDetail>;
  startRun(request: EvalStartRunRequest, signal?: AbortSignal): Promise<EvalRun>;
  cancelRun(runId: string, signal?: AbortSignal): Promise<EvalRun>;
  streamRun(runId: string, signal?: AbortSignal): AsyncIterable<EvalEvent>;
  compareRuns(
    baselineRunId: string,
    candidateRunId: string,
    signal?: AbortSignal,
  ): Promise<EvalBaselineComparison>;
  pinBaseline(
    datasetId: string,
    runId: string | null,
    signal?: AbortSignal,
  ): Promise<EvalDataset>;
  listReviews(runId: string, signal?: AbortSignal): Promise<EvalHumanReview[]>;
  submitReview(
    runId: string,
    review: EvalHumanReviewInput,
    signal?: AbortSignal,
  ): Promise<EvalHumanReview>;
  getConcordance(runId: string, signal?: AbortSignal): Promise<EvalConcordanceMetrics>;
}

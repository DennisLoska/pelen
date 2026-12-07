import { computeRunMetrics } from "./stats.js";
import type {
  EvalBaselineComparison,
  EvalCaseDelta,
  EvalCaseDeltaClassification,
  EvalCaseResult,
  EvalRun,
  EvalScorerDelta,
} from "./types.js";

export interface EvalRunComparisonInput {
  run: EvalRun;
  results: readonly EvalCaseResult[];
}

export interface CompareRunsOptions {
  /** Minimum absolute score delta treated as a regression/improvement when pass/fail status is unchanged. Default: 0.05. */
  scoreEpsilon?: number;
}

const DEFAULT_SCORE_EPSILON = 0.05;

function classifyDelta(
  baseline: EvalCaseResult,
  candidate: EvalCaseResult,
  scoreDelta: number,
  epsilon: number,
): EvalCaseDeltaClassification {
  const basePassed = baseline.status === "passed";
  const candPassed = candidate.status === "passed";

  if (basePassed && !candPassed) {
    return "regression";
  }
  if (!basePassed && candPassed) {
    return "improvement";
  }
  const safeEpsilon = Math.max(0, epsilon);
  if (scoreDelta < -safeEpsilon) {
    return "regression";
  }
  if (scoreDelta > safeEpsilon) {
    return "improvement";
  }
  return "unchanged";
}

/**
 * Compares a baseline Eval Run against a candidate Eval Run, classifying per-case
 * regressions, improvements, unchanged cases, added/removed cases, and metric/scorer deltas.
 */
export function compareRuns(
  baseline: EvalRunComparisonInput,
  candidate: EvalRunComparisonInput,
  options?: CompareRunsOptions,
): EvalBaselineComparison {
  const rawEpsilon = options?.scoreEpsilon ?? DEFAULT_SCORE_EPSILON;
  const epsilon = Number.isFinite(rawEpsilon) ? Math.max(0, rawEpsilon) : DEFAULT_SCORE_EPSILON;
  const baselineMetrics = baseline.run.metrics ?? computeRunMetrics(baseline.results);
  const candidateMetrics = candidate.run.metrics ?? computeRunMetrics(candidate.results);

  const baselineByCase = new Map<string, EvalCaseResult>();
  for (const res of baseline.results) {
    baselineByCase.set(res.caseId, res);
  }

  const candidateByCase = new Map<string, EvalCaseResult>();
  for (const res of candidate.results) {
    candidateByCase.set(res.caseId, res);
  }

  const regressions: EvalCaseDelta[] = [];
  const improvements: EvalCaseDelta[] = [];
  const unchanged: EvalCaseDelta[] = [];
  const onlyInBaseline: string[] = [];
  const onlyInCandidate: string[] = [];

  for (const baseRes of baseline.results) {
    const candRes = candidateByCase.get(baseRes.caseId);
    if (candRes === undefined) {
      onlyInBaseline.push(baseRes.caseId);
      continue;
    }

    const scoreDelta = candRes.score - baseRes.score;
    const latencyDeltaMs = candRes.latencyMs - baseRes.latencyMs;
    const classification = classifyDelta(baseRes, candRes, scoreDelta, epsilon);

    const delta: EvalCaseDelta = {
      caseId: baseRes.caseId,
      baselineStatus: baseRes.status,
      candidateStatus: candRes.status,
      baselineScore: baseRes.score,
      candidateScore: candRes.score,
      scoreDelta,
      latencyDeltaMs,
      classification,
    };

    if (classification === "regression") {
      regressions.push(delta);
    } else if (classification === "improvement") {
      improvements.push(delta);
    } else {
      unchanged.push(delta);
    }
  }

  for (const candRes of candidate.results) {
    if (!baselineByCase.has(candRes.caseId)) {
      onlyInCandidate.push(candRes.caseId);
    }
  }

  const scorerIds = new Set<string>([
    ...Object.keys(baselineMetrics.byScorer),
    ...Object.keys(candidateMetrics.byScorer),
  ]);

  const scorerDeltas: EvalScorerDelta[] = [];
  for (const scorerId of scorerIds) {
    const baseS = baselineMetrics.byScorer[scorerId];
    const candS = candidateMetrics.byScorer[scorerId];
    const baselinePassRate = baseS?.passRate ?? 0;
    const candidatePassRate = candS?.passRate ?? 0;
    const baselineAverageScore = baseS?.averageScore ?? 0;
    const candidateAverageScore = candS?.averageScore ?? 0;

    scorerDeltas.push({
      scorerId,
      scorerName: candS?.scorerName ?? baseS?.scorerName ?? scorerId,
      kind: candS?.kind ?? baseS?.kind ?? "custom",
      baselinePassRate,
      candidatePassRate,
      passRateDelta: candidatePassRate - baselinePassRate,
      baselineAverageScore,
      candidateAverageScore,
      averageScoreDelta: candidateAverageScore - baselineAverageScore,
    });
  }

  return {
    baselineRunId: baseline.run.id,
    candidateRunId: candidate.run.id,
    passRateDelta: candidateMetrics.passRate - baselineMetrics.passRate,
    averageScoreDelta: candidateMetrics.averageScore - baselineMetrics.averageScore,
    latencyP50DeltaMs: candidateMetrics.latencyMs.p50 - baselineMetrics.latencyMs.p50,
    costUsdDelta: candidateMetrics.costUsd - baselineMetrics.costUsd,
    regressions,
    improvements,
    unchanged,
    onlyInBaseline,
    onlyInCandidate,
    scorerDeltas,
  };
}

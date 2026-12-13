import { computeRunMetrics } from "./stats.js";
import type {
  EvalBaselineComparison,
  EvalCaseDelta,
  EvalCaseDeltaClassification,
  EvalCaseResult,
  EvalRun,
  EvalScorerDelta,
} from "./types.js";

/**
 * One side of a {@link compareRuns} comparison: an Eval Run and its per-case results.
 *
 * {@link EvalRunDetail} satisfies this shape.
 */
export interface EvalRunComparisonInput {
  /** Eval Run record; its `metrics` are used when present. */
  run: EvalRun;
  /** Per-case results of the run. */
  results: readonly EvalCaseResult[];
}

/**
 * Options for {@link compareRuns}.
 */
export interface CompareRunsOptions {
  /**
   * Minimum absolute score change that counts as a regression or improvement when the pass/fail status is unchanged.
   * @default 0.05
   */
  scoreDeltaThreshold?: number;
}

const DEFAULT_SCORE_DELTA_THRESHOLD = 0.05;

function classifyDelta(
  baseline: EvalCaseResult,
  candidate: EvalCaseResult,
  scoreDelta: number,
  threshold: number,
): EvalCaseDeltaClassification {
  const basePassed = baseline.status === "passed";
  const candPassed = candidate.status === "passed";

  if (basePassed && !candPassed) {
    return "regression";
  }
  if (!basePassed && candPassed) {
    return "improvement";
  }
  const safeThreshold = Math.max(0, threshold);
  if (scoreDelta < -safeThreshold) {
    return "regression";
  }
  if (scoreDelta > safeThreshold) {
    return "improvement";
  }
  return "unchanged";
}

/**
 * Compares a candidate Eval Run against an Eval Baseline, classifying every case and computing metric and scorer deltas.
 *
 * Cases are matched by `caseId`, then by `externalId`. A pass-to-fail change is a regression and a
 * fail-to-pass change an improvement; otherwise the score change must exceed
 * {@link CompareRunsOptions.scoreDeltaThreshold} to count. Unmatched cases land in `onlyInBaseline`
 * and `onlyInCandidate`. Run metrics come from `run.metrics`, or are computed with {@link computeRunMetrics}.
 *
 * @param baseline - Eval Baseline run and results.
 * @param candidate - Candidate run and results.
 * @param options - Score delta threshold.
 * @returns The {@link EvalBaselineComparison}, with every delta as candidate minus baseline.
 * @remarks A negative or non-finite `scoreDeltaThreshold` falls back to `0` or `0.05` respectively.
 * @example
 * ```ts
 * import { compareRuns } from "@pelen/kit/eval";
 * import type { EvalRunDetail } from "@pelen/kit/eval";
 *
 * declare const baseline: EvalRunDetail;
 * declare const candidate: EvalRunDetail;
 *
 * const comparison = compareRuns(baseline, candidate, { scoreDeltaThreshold: 0.1 });
 * if (comparison.regressions.length > 0) {
 *   console.error(`${comparison.regressions.length} regressions`, comparison.passRateDelta);
 * }
 * ```
 */
export function compareRuns(
  baseline: EvalRunComparisonInput,
  candidate: EvalRunComparisonInput,
  options?: CompareRunsOptions,
): EvalBaselineComparison {
  const rawThreshold = options?.scoreDeltaThreshold ?? DEFAULT_SCORE_DELTA_THRESHOLD;
  const threshold = Number.isFinite(rawThreshold)
    ? Math.max(0, rawThreshold)
    : DEFAULT_SCORE_DELTA_THRESHOLD;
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

  const candidateByExternalId = new Map<string, EvalCaseResult>();
  for (const candRes of candidateByCase.values()) {
    if (
      !baselineByCase.has(candRes.caseId) &&
      candRes.externalId !== undefined &&
      candRes.externalId.length > 0
    ) {
      candidateByExternalId.set(candRes.externalId, candRes);
    }
  }

  const regressions: EvalCaseDelta[] = [];
  const improvements: EvalCaseDelta[] = [];
  const unchanged: EvalCaseDelta[] = [];
  const onlyInBaseline: string[] = [];
  const onlyInCandidate: string[] = [];
  const matchedCandidateCaseIds = new Set<string>();

  for (const [caseId, baseRes] of baselineByCase.entries()) {
    let candRes = candidateByCase.get(caseId);
    if (
      candRes === undefined &&
      baseRes.externalId !== undefined &&
      baseRes.externalId.length > 0
    ) {
      const fallback = candidateByExternalId.get(baseRes.externalId);
      if (fallback !== undefined && !matchedCandidateCaseIds.has(fallback.caseId)) {
        candRes = fallback;
      }
    }
    if (candRes === undefined) {
      onlyInBaseline.push(caseId);
      continue;
    }

    matchedCandidateCaseIds.add(candRes.caseId);

    const scoreDelta = candRes.score - baseRes.score;
    const latencyDeltaMs = candRes.latencyMs - baseRes.latencyMs;
    const classification = classifyDelta(baseRes, candRes, scoreDelta, threshold);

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

  for (const candCaseId of candidateByCase.keys()) {
    if (!matchedCandidateCaseIds.has(candCaseId)) {
      onlyInCandidate.push(candCaseId);
    }
  }

  const scorerIds = new Set<string>([
    ...Object.keys(baselineMetrics.byScorer),
    ...Object.keys(candidateMetrics.byScorer),
  ]);

  const scorerDeltas: EvalScorerDelta[] = [];
  for (const scorerId of scorerIds) {
    const baseS = Object.hasOwn(baselineMetrics.byScorer, scorerId)
      ? baselineMetrics.byScorer[scorerId]
      : undefined;
    const candS = Object.hasOwn(candidateMetrics.byScorer, scorerId)
      ? candidateMetrics.byScorer[scorerId]
      : undefined;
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

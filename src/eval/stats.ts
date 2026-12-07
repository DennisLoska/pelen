import type {
  EvalCaseResult,
  EvalConcordanceMetrics,
  EvalHumanReview,
  EvalRunMetrics,
  EvalScorerKind,
  EvalScorerMetricSummary,
  EvalScorerSpec,
  WilsonInterval,
} from "./types.js";

export type { WilsonInterval } from "./types.js";

const WILSON_Z_95 = 1.959963984540054;

/**
 * Computes the two-sided 95% Wilson score confidence interval for a binomial proportion.
 */
export function wilsonInterval95(passed: number, total: number): WilsonInterval {
  if (!Number.isFinite(passed) || !Number.isFinite(total) || total <= 0) {
    return { lower: 0, upper: 0 };
  }

  const clampedPassed = Math.min(total, Math.max(0, passed));
  const p = clampedPassed / total;
  const z2 = WILSON_Z_95 * WILSON_Z_95;
  const denom = 1 + z2 / total;
  const center = (p + z2 / (2 * total)) / denom;
  const margin =
    (WILSON_Z_95 * Math.sqrt((p * (1 - p)) / total + z2 / (4 * total * total))) / denom;

  const lower = clampedPassed <= 0 ? 0 : Math.max(0, center - margin);
  const upper = clampedPassed >= total ? 1 : Math.min(1, center + margin);

  return { lower, upper };
}

/**
 * Computes the nearest-rank percentile (`p` in `0..100`) without mutating `values`.
 */
export function percentile(values: readonly number[], p: number): number {
  if (!Number.isFinite(p) || values.length === 0) {
    return 0;
  }

  const finite = values.filter((v) => Number.isFinite(v));
  if (finite.length === 0) {
    return 0;
  }

  const sorted = finite.sort((a, b) => a - b);
  const clampedP = Math.min(100, Math.max(0, p));
  if (clampedP <= 0) {
    return sorted[0] ?? 0;
  }

  const rank = Math.ceil((clampedP / 100) * sorted.length);
  const index = Math.min(sorted.length - 1, Math.max(0, rank - 1));
  return sorted[index] ?? 0;
}

interface ScorerAccumulator {
  scorerId: string;
  scorerName: string;
  kind: EvalScorerKind;
  passCount: number;
  failCount: number;
  scoreSum: number;
  count: number;
}

/**
 * Aggregates per-case evaluation results into `EvalRunMetrics`.
 */
export function computeRunMetrics(
  results: readonly EvalCaseResult[],
  scorers?: readonly EvalScorerSpec[],
  _passThreshold?: number,
  totalCases?: number,
): EvalRunMetrics {
  void _passThreshold;
  const evaluatedCount = results.length;
  const resolvedTotalCases =
    totalCases !== undefined && Number.isFinite(totalCases)
      ? Math.max(evaluatedCount, Math.trunc(totalCases))
      : evaluatedCount;
  let passCount = 0;
  let failCount = 0;
  let errorCount = 0;
  let scoreSum = 0;
  let latencySum = 0;
  let inputTokens = 0;
  let outputTokens = 0;
  let costUsd = 0;

  const latencies: number[] = [];
  const scorerMap = new Map<string, ScorerAccumulator>();

  if (scorers !== undefined) {
    for (const spec of scorers) {
      scorerMap.set(spec.id, {
        scorerId: spec.id,
        scorerName: spec.name,
        kind: spec.kind,
        passCount: 0,
        failCount: 0,
        scoreSum: 0,
        count: 0,
      });
    }
  }

  for (const result of results) {
    if (result.status === "passed") {
      passCount += 1;
    } else if (result.status === "failed") {
      failCount += 1;
    } else if (result.status === "error") {
      errorCount += 1;
    }

    scoreSum += result.score;
    latencies.push(result.latencyMs);
    latencySum += result.latencyMs;

    if (result.output !== undefined) {
      inputTokens += result.output.inputTokens ?? 0;
      outputTokens += result.output.outputTokens ?? 0;
      costUsd += result.output.costUsd ?? 0;
    }

    for (const sr of result.scorerResults) {
      let acc = scorerMap.get(sr.scorerId);
      if (acc === undefined) {
        acc = {
          scorerId: sr.scorerId,
          scorerName: sr.scorerName,
          kind: sr.kind,
          passCount: 0,
          failCount: 0,
          scoreSum: 0,
          count: 0,
        };
        scorerMap.set(sr.scorerId, acc);
      }
      if (sr.passed) {
        acc.passCount += 1;
      } else {
        acc.failCount += 1;
      }
      acc.scoreSum += sr.score;
      acc.count += 1;
    }
  }

  const byScorer: Record<string, EvalScorerMetricSummary> = Object.fromEntries(
    Array.from(scorerMap.entries(), ([id, acc]): [string, EvalScorerMetricSummary] => [
      id,
      {
        scorerId: acc.scorerId,
        scorerName: acc.scorerName,
        kind: acc.kind,
        passCount: acc.passCount,
        failCount: acc.failCount,
        passRate: acc.count > 0 ? acc.passCount / acc.count : 0,
        averageScore: acc.count > 0 ? acc.scoreSum / acc.count : 0,
      },
    ]),
  );

  const passRate = evaluatedCount > 0 ? passCount / evaluatedCount : 0;

  return {
    totalCases: resolvedTotalCases,
    passCount,
    failCount,
    errorCount,
    passRate,
    wilson95: wilsonInterval95(passCount, evaluatedCount),
    averageScore: evaluatedCount > 0 ? scoreSum / evaluatedCount : 0,
    latencyMs: {
      p50: percentile(latencies, 50),
      p95: percentile(latencies, 95),
      mean: latencies.length > 0 ? latencySum / latencies.length : 0,
    },
    tokens: {
      input: inputTokens,
      output: outputTokens,
      total: inputTokens + outputTokens,
    },
    costUsd,
    byScorer,
  };
}

/**
 * Computes automated-judge vs. human-review concordance metrics (agreement, Cohen's kappa,
 * precision, recall, and confusion matrix counts). Reviews with verdict `"skip"` are ignored.
 */
export function computeConcordance(
  results: readonly EvalCaseResult[],
  reviews: readonly EvalHumanReview[],
): EvalConcordanceMetrics {
  const resultsByCaseId = new Map<string, EvalCaseResult>();
  for (const result of results) {
    resultsByCaseId.set(result.caseId, result);
  }

  let truePositives = 0;
  let trueNegatives = 0;
  let falsePositives = 0;
  let falseNegatives = 0;

  for (const review of reviews) {
    if (review.verdict === "skip") {
      continue;
    }
    const caseResult = resultsByCaseId.get(review.caseId);
    if (caseResult === undefined) {
      continue;
    }
    const autoPass = caseResult.status === "passed";
    const humanPass = review.verdict === "pass";

    if (autoPass && humanPass) {
      truePositives += 1;
    } else if (!autoPass && !humanPass) {
      trueNegatives += 1;
    } else if (autoPass && !humanPass) {
      falsePositives += 1;
    } else {
      falseNegatives += 1;
    }
  }

  const totalReviewed = truePositives + trueNegatives + falsePositives + falseNegatives;
  if (totalReviewed === 0) {
    return {
      totalReviewed: 0,
      agreementRate: 0,
      cohensKappa: 0,
      precision: 0,
      recall: 0,
      truePositives: 0,
      trueNegatives: 0,
      falsePositives: 0,
      falseNegatives: 0,
    };
  }

  const agreementRate = (truePositives + trueNegatives) / totalReviewed;
  const precision =
    truePositives + falsePositives > 0
      ? truePositives / (truePositives + falsePositives)
      : 0;
  const recall =
    truePositives + falseNegatives > 0
      ? truePositives / (truePositives + falseNegatives)
      : 0;

  const pAutoPass = (truePositives + falsePositives) / totalReviewed;
  const pAutoFail = (trueNegatives + falseNegatives) / totalReviewed;
  const pHumanPass = (truePositives + falseNegatives) / totalReviewed;
  const pHumanFail = (trueNegatives + falsePositives) / totalReviewed;
  const pExpected = pAutoPass * pHumanPass + pAutoFail * pHumanFail;

  let cohensKappa: number;
  if (Math.abs(1 - pExpected) < 1e-12) {
    cohensKappa = agreementRate === 1 ? 1 : 0;
  } else {
    cohensKappa = (agreementRate - pExpected) / (1 - pExpected);
  }

  return {
    totalReviewed,
    agreementRate,
    cohensKappa,
    precision,
    recall,
    truePositives,
    trueNegatives,
    falsePositives,
    falseNegatives,
  };
}

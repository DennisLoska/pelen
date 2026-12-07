import type {
  EvalCaseResult,
  EvalEvent,
  EvalRunMetrics,
  EvalRunStatus,
  EvalScorerResult,
} from "./types.js";

export interface EvalRunStreamState {
  readonly runId: string;
  readonly datasetId?: string;
  readonly datasetRevision?: number;
  readonly status: EvalRunStatus;
  readonly totalCases: number;
  readonly completedCases: number;
  readonly activeCaseIds: readonly string[];
  readonly caseResultsById: Readonly<Record<string, EvalCaseResult>>;
  readonly partialScorersByCaseId: Readonly<Record<string, readonly EvalScorerResult[]>>;
  readonly liveMetrics?: EvalRunMetrics;
  readonly startedAt?: string;
  readonly completedAt?: string;
  readonly error?: string;
  readonly errorCode?: string;
  readonly abortReason?: string;
}

export function initialEvalRunStreamState(runId = ""): EvalRunStreamState {
  return {
    runId,
    status: "queued",
    totalCases: 0,
    completedCases: 0,
    activeCaseIds: [],
    caseResultsById: {},
    partialScorersByCaseId: {},
  };
}

export function reduceEvalRun(
  state: EvalRunStreamState,
  event: EvalEvent,
): EvalRunStreamState {
  if (state.runId !== "" && event.runId !== state.runId) {
    return state;
  }

  const baseState: EvalRunStreamState =
    state.runId === "" ? { ...state, runId: event.runId } : state;

  switch (event.type) {
    case "eval_run_start":
      return {
        ...baseState,
        datasetId: event.datasetId,
        datasetRevision: event.datasetRevision,
        status: "running",
        totalCases: event.totalCases,
        startedAt: event.startedAt,
      };

    case "case_start": {
      const alreadyActive = baseState.activeCaseIds.includes(event.caseId);
      const nextActiveCaseIds = alreadyActive
        ? [...baseState.activeCaseIds]
        : [...baseState.activeCaseIds, event.caseId];
      return {
        ...baseState,
        status: baseState.status === "queued" ? "running" : baseState.status,
        activeCaseIds: nextActiveCaseIds,
      };
    }

    case "scorer_result": {
      const existing = Object.hasOwn(baseState.partialScorersByCaseId, event.caseId)
        ? (baseState.partialScorersByCaseId[event.caseId] ?? [])
        : [];
      const idx = existing.findIndex((item) => item.scorerId === event.result.scorerId);
      const nextScorers =
        idx === -1
          ? [...existing, event.result]
          : existing.map((item, i) => (i === idx ? event.result : item));
      return {
        ...baseState,
        partialScorersByCaseId: {
          ...baseState.partialScorersByCaseId,
          [event.caseId]: nextScorers,
        },
      };
    }

    case "case_result": {
      const { caseId } = event.result;
      const alreadyRecorded = Object.hasOwn(baseState.caseResultsById, caseId);
      const nextCaseResultsById: Record<string, EvalCaseResult> = {
        ...baseState.caseResultsById,
        [caseId]: event.result,
      };
      const nextActiveCaseIds = baseState.activeCaseIds.filter((id) => id !== caseId);
      const nextPartialScorersByCaseId: Record<string, readonly EvalScorerResult[]> =
        Object.fromEntries(
          Object.entries(baseState.partialScorersByCaseId).filter(([key]) => key !== caseId),
        );
      return {
        ...baseState,
        completedCases: alreadyRecorded ? baseState.completedCases : baseState.completedCases + 1,
        activeCaseIds: nextActiveCaseIds,
        caseResultsById: nextCaseResultsById,
        partialScorersByCaseId: nextPartialScorersByCaseId,
      };
    }

    case "run_summary":
      return {
        ...baseState,
        liveMetrics: event.metrics,
      };

    case "run_done":
      return {
        ...baseState,
        status: event.status,
        activeCaseIds: [],
        completedAt: event.completedAt,
        ...(event.metrics !== undefined ? { liveMetrics: event.metrics } : {}),
      };

    case "run_aborted":
      return {
        ...baseState,
        status: "cancelled",
        activeCaseIds: [],
        completedAt: event.completedAt,
        ...(event.reason !== undefined ? { abortReason: event.reason } : {}),
      };

    case "run_error":
      return {
        ...baseState,
        status: "failed",
        activeCaseIds: [],
        error: event.message,
        errorCode: event.code,
      };
  }
}

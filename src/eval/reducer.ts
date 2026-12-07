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

export function initialEvalRunStreamState(runId: string): EvalRunStreamState {
  return {
    runId,
    status: "pending",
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
  if (event.runId !== state.runId) {
    return state;
  }

  switch (event.type) {
    case "eval_run_start":
      return {
        ...state,
        datasetId: event.datasetId,
        datasetRevision: event.datasetRevision,
        status: "running",
        totalCases: event.totalCases,
        startedAt: event.startedAt,
      };

    case "case_start": {
      const alreadyActive = state.activeCaseIds.includes(event.caseId);
      const nextActiveCaseIds = alreadyActive
        ? [...state.activeCaseIds]
        : [...state.activeCaseIds, event.caseId];
      return {
        ...state,
        status: state.status === "pending" ? "running" : state.status,
        activeCaseIds: nextActiveCaseIds,
      };
    }

    case "scorer_result": {
      const existing = state.partialScorersByCaseId[event.caseId] ?? [];
      const idx = existing.findIndex((item) => item.scorerId === event.result.scorerId);
      const nextScorers =
        idx === -1
          ? [...existing, event.result]
          : existing.map((item, i) => (i === idx ? event.result : item));
      return {
        ...state,
        partialScorersByCaseId: {
          ...state.partialScorersByCaseId,
          [event.caseId]: nextScorers,
        },
      };
    }

    case "case_result": {
      const { caseId } = event.result;
      const alreadyRecorded = Object.hasOwn(state.caseResultsById, caseId);
      const nextCaseResultsById: Record<string, EvalCaseResult> = {
        ...state.caseResultsById,
        [caseId]: event.result,
      };
      const nextActiveCaseIds = state.activeCaseIds.filter((id) => id !== caseId);
      const nextPartialScorersByCaseId: Record<string, readonly EvalScorerResult[]> = {};
      for (const [key, value] of Object.entries(state.partialScorersByCaseId)) {
        if (key !== caseId) {
          nextPartialScorersByCaseId[key] = value;
        }
      }
      return {
        ...state,
        completedCases: alreadyRecorded ? state.completedCases : state.completedCases + 1,
        activeCaseIds: nextActiveCaseIds,
        caseResultsById: nextCaseResultsById,
        partialScorersByCaseId: nextPartialScorersByCaseId,
      };
    }

    case "run_summary":
      return {
        ...state,
        liveMetrics: event.metrics,
      };

    case "run_done":
      return {
        ...state,
        status: event.status,
        activeCaseIds: [],
        completedAt: event.completedAt,
        ...(event.metrics !== undefined ? { liveMetrics: event.metrics } : {}),
      };

    case "run_aborted":
      return {
        ...state,
        status: "cancelled",
        activeCaseIds: [],
        completedAt: event.completedAt,
        ...(event.reason !== undefined ? { abortReason: event.reason } : {}),
      };

    case "run_error":
      return {
        ...state,
        status: "failed",
        activeCaseIds: [],
        error: event.message,
        errorCode: event.code,
      };
  }
}

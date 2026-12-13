import type {
  EvalCaseResult,
  EvalEvent,
  EvalRunMetrics,
  EvalRunStatus,
  EvalScorerResult,
} from "./types.js";

/**
 * Immutable live state of one Eval Run, folded from Eval Events by {@link reduceEvalRun}.
 */
export interface EvalRunStreamState {
  /** Identifier of the tracked Eval Run; `""` until the first event adopts its `runId`. */
  readonly runId: string;
  /** Identifier of the evaluated Eval Dataset, known after `eval_run_start`. */
  readonly datasetId?: string;
  /** Eval Dataset revision pinned by the run, known after `eval_run_start`. */
  readonly datasetRevision?: number;
  /** Lifecycle status derived from the events seen so far. */
  readonly status: EvalRunStatus;
  /** Number of Eval Cases the run will execute. */
  readonly totalCases: number;
  /** Number of distinct Eval Cases with a final result. */
  readonly completedCases: number;
  /** Identifiers of Eval Cases that started but have no final result yet. */
  readonly activeCaseIds: readonly string[];
  /** Final case results keyed by case identifier. */
  readonly caseResultsById: Readonly<Record<string, EvalCaseResult>>;
  /** Scorer results of in-flight cases keyed by case identifier, cleared when the case result arrives. */
  readonly partialScorersByCaseId: Readonly<Record<string, readonly EvalScorerResult[]>>;
  /** Latest aggregate metrics from `run_summary` or `run_done`. */
  readonly liveMetrics?: EvalRunMetrics;
  /** ISO 8601 start timestamp. */
  readonly startedAt?: string;
  /** ISO 8601 completion or abort timestamp. */
  readonly completedAt?: string;
  /** Error message from a `run_error` event. */
  readonly error?: string;
  /** Error code from a `run_error` event. */
  readonly errorCode?: string;
  /** Reason from a `run_aborted` event. */
  readonly abortReason?: string;
}

/**
 * Creates the empty {@link EvalRunStreamState} that {@link reduceEvalRun} starts from.
 *
 * @param runId - Eval Run to track; leave it empty to adopt the `runId` of the first event.
 * @returns A `"queued"` state with no cases.
 * @example
 * ```ts
 * import { initialEvalRunStreamState } from "@pelen/kit/eval";
 *
 * const state = initialEvalRunStreamState("run-1");
 * console.log(state.status, state.completedCases); // "queued" 0
 * ```
 */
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

/**
 * Folds one Eval Event into the live state of an Eval Run without mutating it.
 *
 * Events for another `runId` are ignored. Repeated `case_result` events for the same case replace the
 * stored result without double-counting `completedCases`. `run_done`, `run_aborted` and `run_error`
 * clear `activeCaseIds` and set the terminal status (`run_aborted` maps to `"cancelled"`, `run_error` to `"failed"`).
 *
 * @param state - Current state, initially from {@link initialEvalRunStreamState}.
 * @param event - Eval Event to apply.
 * @returns The next state, or `state` itself when the event belongs to another run.
 * @remarks Pure and framework-agnostic: use it with any store, signal or `useReducer`.
 * @example
 * ```ts
 * import { createEvalClient, initialEvalRunStreamState, reduceEvalRun } from "@pelen/kit/eval";
 *
 * const client = createEvalClient({ baseUrl: "https://example.com/api/eval" });
 * let state = initialEvalRunStreamState("run-1");
 *
 * for await (const event of client.streamRun("run-1")) {
 *   state = reduceEvalRun(state, event);
 *   console.log(`${state.completedCases}/${state.totalCases}`, state.status);
 * }
 * ```
 */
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

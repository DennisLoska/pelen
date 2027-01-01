import { createSignal, getOwner, onCleanup, type Accessor } from "solid-js";
import {
  initialEvalRunStreamState,
  reduceEvalRun,
  type EvalBaselineComparison,
  type EvalCase,
  type EvalCaseDraft,
  type EvalCaseResult,
  type EvalClient,
  type EvalConcordanceMetrics,
  type EvalCustomScorerDescriptor,
  type EvalDataset,
  type EvalDatasetInput,
  type EvalHumanReview,
  type EvalHumanReviewInput,
  type EvalRun,
  type EvalRunStreamState,
  type EvalScorerPreviewRequest,
  type EvalScorerPreviewResult,
  type EvalScorerSource,
  type EvalScorerSpec,
  type EvalStartRunRequest,
  type EvalTargetDescriptor,
} from "../../eval/index.js";

/** Primary navigation tabs supported by the Evaluation Lab workspace. */
export type EvalLabTab = "overview" | "datasets" | "scorers" | "runs" | "compare";

/** Configuration options for {@link createEvalLab}. */
export interface CreateEvalLabOptions {
  /** Isomorphic evaluation client (`createEvalClient` or `trpcEvalClient`). */
  client: EvalClient;
  /** Initial active lab tab. @default "overview" */
  initialTab?: EvalLabTab;
  /**
   * Initial selected Eval Dataset ID; {@link EvalLabController.refresh} loads its Eval Cases and Eval Runs.
   *
   * @default undefined — no Eval Dataset is selected. Only `<EvalLab client={…}>`, which creates its own
   * controller, then auto-selects one after its first refresh (see {@link EvalLab}).
   */
  initialDatasetId?: string;
  /**
   * Initial selected Eval Run ID; call {@link EvalLabController.selectRun} to load its case results and Human Reviews.
   *
   * @default undefined — no Eval Run is selected. Only `<EvalLab client={…}>`, which creates its own controller,
   * then auto-selects the pinned Eval Baseline or the latest completed Eval Run (see {@link EvalLab}).
   */
  initialRunId?: string;
}

/** Reactive Evaluation Lab state controller returned by {@link createEvalLab}. */
export interface EvalLabController {
  /** Active workspace tab. */
  activeTab: Accessor<EvalLabTab>;
  /** Switches the active workspace tab. */
  setActiveTab: (tab: EvalLabTab) => void;
  /** All loaded datasets. */
  datasets: Accessor<readonly EvalDataset[]>;
  /** Currently selected dataset ID, if any. */
  selectedDatasetId: Accessor<string | undefined>;
  /** Cases belonging to the currently selected dataset. */
  cases: Accessor<readonly EvalCase[]>;
  /** Configured evaluation scorers. */
  scorers: Accessor<readonly EvalScorerSpec[]>;
  /** Custom Scorers registered on the server, or `undefined` while the catalog is unknown (older server or failed request). */
  customScorers: Accessor<readonly EvalCustomScorerDescriptor[] | undefined>;
  /** Registered evaluation targets. */
  targets: Accessor<readonly EvalTargetDescriptor[]>;
  /** Loaded evaluation runs (filtered by selected dataset when set). */
  runs: Accessor<readonly EvalRun[]>;
  /** Currently selected run ID, if any. */
  selectedRunId: Accessor<string | undefined>;
  /** Case results for the selected or streaming run. */
  caseResults: Accessor<readonly EvalCaseResult[]>;
  /** Currently inspected case ID, if any. */
  selectedCaseId: Accessor<string | undefined>;
  /** Updates the currently inspected case ID. */
  setSelectedCaseId: (caseId: string | undefined) => void;
  /** Live SSE run stream state reduced via `reduceEvalRun`. */
  streamState: Accessor<EvalRunStreamState | undefined>;
  /** Human reviews associated with the selected run. */
  reviews: Accessor<readonly EvalHumanReview[]>;
  /** Judge-Human Concordance metrics for the selected run. */
  concordance: Accessor<EvalConcordanceMetrics | undefined>;
  /** Identifiers of Eval Scorers whose source changed since the selected run. */
  changedScorerIds: Accessor<readonly string[]>;
  /** Reviewer id of the caller on the selected run, when the server reports it. */
  reviewerId: Accessor<string | undefined>;
  /** Selected baseline run ID for side-by-side comparison. */
  baselineRunId: Accessor<string | undefined>;
  /** Sets the baseline run ID for comparison. */
  setBaselineRunId: (runId: string | undefined) => void;
  /** Selected candidate run ID for side-by-side comparison. */
  candidateRunId: Accessor<string | undefined>;
  /** Sets the candidate run ID for comparison. */
  setCandidateRunId: (runId: string | undefined) => void;
  /** Latest baseline vs. candidate comparison result. */
  comparison: Accessor<EvalBaselineComparison | undefined>;
  /** `true` while a top-level load/refresh request is in flight. */
  loading: Accessor<boolean>;
  /** Latest user-facing error message, or `undefined` when healthy. */
  error: Accessor<string | undefined>;
  /** Clears the current error banner message. */
  clearError: () => void;

  /** Reloads datasets, scorers, targets, runs, and active dataset cases. */
  refresh(): Promise<void>;
  /** Selects a dataset and loads its cases and filtered runs. */
  selectDataset(datasetId: string | undefined): Promise<void>;
  /** Selects a run and loads its case results, reviews, and concordance. */
  selectRun(runId: string | undefined): Promise<void>;
  /** Launches an evaluation run, streams live events, and refreshes persisted detail on completion. */
  launchRun(input: EvalStartRunRequest): Promise<EvalRun | undefined>;
  /** Aborts the active run stream and requests server-side cancellation. */
  cancelActiveRun(): Promise<void>;
  /** Pins or unpins a dataset's baseline run. */
  pinBaseline(datasetId: string, runId: string | null): Promise<EvalDataset | undefined>;
  /** Submits a human review for the selected run and refreshes concordance. */
  submitHumanReview(input: EvalHumanReviewInput): Promise<EvalHumanReview | undefined>;
  /** Compares a baseline run against a candidate run. */
  compareSelectedRuns(
    baselineId?: string,
    candidateId?: string,
  ): Promise<EvalBaselineComparison | undefined>;

  /** Creates a dataset and selects it. */
  createDataset(input: EvalDatasetInput): Promise<EvalDataset | undefined>;
  /** Deletes a dataset and updates local state. */
  deleteDataset(datasetId: string): Promise<void>;
  /** Upserts cases into a dataset and updates local state if selected. */
  upsertCases(
    datasetId: string,
    drafts: readonly EvalCaseDraft[],
  ): Promise<readonly EvalCase[] | undefined>;
  /** Deletes a single case from a dataset. */
  deleteCase(datasetId: string, caseId: string): Promise<void>;
  /** Imports JSONL cases into a dataset and refreshes cases when selected. */
  importJsonl(
    datasetId: string,
    jsonl: string,
  ): Promise<{ dataset: EvalDataset; imported: number } | undefined>;
  /** Exports a dataset's cases as JSONL. */
  exportJsonl(datasetId: string): Promise<string | undefined>;
  /** Creates or updates an evaluation scorer spec. */
  saveScorer(scorer: EvalScorerSpec): Promise<EvalScorerSpec | undefined>;
  /** Deletes an evaluation scorer spec. */
  deleteScorer(scorerId: string): Promise<void>;
  /** Dry-runs a scorer spec against a sample case draft and output. */
  previewScorer(request: EvalScorerPreviewRequest): Promise<EvalScorerPreviewResult | undefined>;
  /** Loads the read-only source of one scorer by registry key (see `scorerSourceKey`). */
  getScorerSource(key: string): Promise<EvalScorerSource | undefined>;
  /** Disposes the controller and aborts all in-flight requests and streams. */
  dispose(): void;
}

function isAbortError(err: unknown): boolean {
  return err instanceof Error && err.name === "AbortError";
}

function toErrorMessage(err: unknown): string {
  if (err instanceof Error && err.message.trim().length > 0) {
    return err.message;
  }
  return "An unexpected evaluation error occurred.";
}

function upsertById<T extends { id: string }>(list: readonly T[], item: T): T[] {
  const index = list.findIndex((existing) => existing.id === item.id);
  return index === -1
    ? [item, ...list]
    : list.map((existing, idx) => (idx === index ? item : existing));
}

function upsertCaseResult(
  list: readonly EvalCaseResult[],
  result: EvalCaseResult,
): EvalCaseResult[] {
  const index = list.findIndex((existing) => existing.caseId === result.caseId);
  return index === -1
    ? [...list, result]
    : list.map((existing, idx) => (idx === index ? result : existing));
}

function mergeCases(existing: readonly EvalCase[], upserted: readonly EvalCase[]): EvalCase[] {
  const byId = new Map<string, EvalCase>();
  for (const item of existing) byId.set(item.id, item);
  for (const item of upserted) byId.set(item.id, item);
  return Array.from(byId.values());
}

/** Picks the first dataset in catalog order that has at least one run, else the first dataset. @internal */
export function pickDefaultDatasetId(
  datasets: readonly EvalDataset[],
  runs: readonly EvalRun[],
): string | undefined {
  const withRuns = new Set(runs.map((r) => r.datasetId));
  return datasets.find((d) => withRuns.has(d.id))?.id ?? datasets[0]?.id;
}

/**
 * Creates the reactive Eval Lab controller that loads Eval Datasets, Eval Runs and Human Reviews through an Eval Client.
 *
 * @param options - Eval Client plus the initial tab, Eval Dataset and Eval Run selection.
 * @returns The controller consumed by {@link EvalLab} and the Eval Lab workspace components.
 * @remarks
 * The controller loads nothing on creation: call {@link EvalLabController.refresh}, then
 * {@link EvalLabController.selectDataset} and {@link EvalLabController.selectRun} as needed.
 * {@link EvalLabController.launchRun} streams Eval Events over SSE and folds them with `reduceEvalRun`.
 * Overlapping {@link EvalLabController.refresh}, {@link EvalLabController.selectDataset},
 * {@link EvalLabController.selectRun}, {@link EvalLabController.launchRun} and
 * {@link EvalLabController.compareSelectedRuns} requests are race-guarded so only the latest response updates
 * state; mutations such as {@link EvalLabController.saveScorer}, {@link EvalLabController.upsertCases} and
 * {@link EvalLabController.deleteScorer} apply every successful response. Eval Cases load only for the selected
 * Eval Dataset (via `initialDatasetId`, {@link EvalLabController.refresh} or
 * {@link EvalLabController.selectDataset}); {@link EvalLabController.selectRun} loads results but no Eval Cases.
 * Failed requests never reject and their message appears in {@link EvalLabController.error}, except the
 * Eval Dataset summary reload after {@link EvalLabController.upsertCases} or
 * {@link EvalLabController.deleteCase}, which fails silently. When a method's primary request fails,
 * it resolves to `undefined` (or without a value). A failed follow-up request keeps the primary result:
 * {@link EvalLabController.launchRun} still resolves to the created Eval Run when its SSE stream or detail
 * reload fails, and {@link EvalLabController.importJsonl} and {@link EvalLabController.submitHumanReview}
 * still return their result when the Eval Case reload or concordance refresh fails.
 * Created inside a reactive owner (a component body or `createRoot`), the controller disposes itself on
 * cleanup; otherwise call {@link EvalLabController.dispose} to abort in-flight requests and streams.
 * @example
 * ```tsx
 * import { onMount } from "solid-js";
 * import { createEvalClient } from "@pelen/kit/eval";
 * import { createEvalLab, EvalLab } from "@pelen/kit/ui";
 *
 * export function EvalPage() {
 *   const lab = createEvalLab({
 *     client: createEvalClient({ baseUrl: "https://example.com/api/eval" }),
 *     initialTab: "runs",
 *   });
 *   onMount(() => void lab.refresh());
 *   return <EvalLab controller={lab} />;
 * }
 * ```
 */
export function createEvalLab(options: CreateEvalLabOptions): EvalLabController {
  const { client } = options;

  const [activeTab, setActiveTab] = createSignal<EvalLabTab>(options.initialTab ?? "overview");
  const [datasets, setDatasets] = createSignal<readonly EvalDataset[]>([]);
  const [selectedDatasetId, setSelectedDatasetId] = createSignal<string | undefined>(
    options.initialDatasetId,
  );
  const [cases, setCases] = createSignal<readonly EvalCase[]>([]);
  const [scorers, setScorers] = createSignal<readonly EvalScorerSpec[]>([]);
  const [customScorers, setCustomScorers] = createSignal<
    readonly EvalCustomScorerDescriptor[] | undefined
  >(undefined);
  const [targets, setTargets] = createSignal<readonly EvalTargetDescriptor[]>([]);
  const [runs, setRuns] = createSignal<readonly EvalRun[]>([]);
  const [selectedRunId, setSelectedRunId] = createSignal<string | undefined>(
    options.initialRunId,
  );
  const [caseResults, setCaseResults] = createSignal<readonly EvalCaseResult[]>([]);
  const [selectedCaseId, setSelectedCaseId] = createSignal<string | undefined>(undefined);
  const [streamState, setStreamState] = createSignal<EvalRunStreamState | undefined>(undefined);
  const [reviews, setReviews] = createSignal<readonly EvalHumanReview[]>([]);
  const [concordance, setConcordance] = createSignal<EvalConcordanceMetrics | undefined>(undefined);
  const [changedScorerIds, setChangedScorerIds] = createSignal<readonly string[]>([]);
  const [reviewerId, setReviewerId] = createSignal<string | undefined>(undefined);
  const [baselineRunId, setBaselineRunId] = createSignal<string | undefined>(undefined);
  const [candidateRunId, setCandidateRunId] = createSignal<string | undefined>(undefined);
  const [comparison, setComparison] = createSignal<EvalBaselineComparison | undefined>(undefined);
  const [loading, setLoading] = createSignal(false);
  const [error, setError] = createSignal<string | undefined>(undefined);

  let disposed = false;

  // Monotonic request sequence counters to discard stale out-of-order responses.
  let refreshSeq = 0;
  let datasetSeq = 0;
  let runSeq = 0;
  let streamSeq = 0;
  let compareSeq = 0;
  let reviewSeq = 0;
  const summarySeqByDataset = new Map<string, number>();

  const bumpDatasetSummarySeq = (datasetId: string): number => {
    const next = (summarySeqByDataset.get(datasetId) ?? 0) + 1;
    summarySeqByDataset.set(datasetId, next);
    return next;
  };

  let refreshController: AbortController | undefined;
  let datasetController: AbortController | undefined;
  let runController: AbortController | undefined;
  let streamController: AbortController | undefined;
  let compareController: AbortController | undefined;
  let activeStreamRunId: string | undefined;
  let activeStreamDatasetId: string | undefined;
  const deletedDatasetIds = new Set<string>();
  const activeControllers = new Set<AbortController>();

  const trackController = (): AbortController => {
    const controller = new AbortController();
    activeControllers.add(controller);
    return controller;
  };

  const releaseController = (controller: AbortController): void => {
    activeControllers.delete(controller);
  };

  const clearRunSelectionState = (): void => {
    runSeq += 1;
    runController?.abort();
    runController = undefined;
    setSelectedRunId(undefined);
    setCaseResults([]);
    setSelectedCaseId(undefined);
    setReviews([]);
    setConcordance(undefined);
    setChangedScorerIds([]);
    setReviewerId(undefined);
  };

  const patchRun = (runId: string, patch: Partial<EvalRun>): void => {
    setRuns((prev) => {
      const index = prev.findIndex((item) => item.id === runId);
      if (index === -1) return prev;
      return prev.map((item, idx) => (idx === index ? { ...item, ...patch } : item));
    });
  };

  const abortActiveStreamController = (): void => {
    if (streamController) {
      streamController.abort();
      releaseController(streamController);
      streamController = undefined;
    }
    activeStreamRunId = undefined;
    activeStreamDatasetId = undefined;
  };

  const abortStream = (): void => {
    streamSeq += 1;
    abortActiveStreamController();
  };

  const dispose = (): void => {
    disposed = true;
    refreshSeq += 1;
    datasetSeq += 1;
    runSeq += 1;
    compareSeq += 1;
    reviewSeq += 1;
    summarySeqByDataset.clear();
    abortStream();
    for (const controller of activeControllers) {
      controller.abort();
    }
    activeControllers.clear();
    refreshController = undefined;
    datasetController = undefined;
    runController = undefined;
    compareController = undefined;
  };

  if (getOwner()) {
    onCleanup(dispose);
  }

  const clearError = (): void => {
    setError(undefined);
  };

  const runAction = async <T>(
    fn: (signal: AbortSignal) => Promise<T>,
  ): Promise<T | undefined> => {
    if (disposed) return undefined;
    const controller = trackController();
    setError(undefined);
    try {
      const value = await fn(controller.signal);
      return disposed ? undefined : value;
    } catch (err) {
      if (!disposed && !isAbortError(err)) {
        setError(toErrorMessage(err));
      }
      return undefined;
    } finally {
      releaseController(controller);
    }
  };

  const loadRunDetail = async (runId: string, expectedRunSeq: number): Promise<void> => {
    runController?.abort();
    const controller = trackController();
    runController = controller;

    try {
      const detail = await client.getRun(runId, controller.signal);
      if (disposed || expectedRunSeq !== runSeq || selectedRunId() !== runId) return;
      setRuns((prev) => upsertById(prev, detail.run));
      setCaseResults([...detail.results]);
      setReviews(detail.reviews ? [...detail.reviews] : []);
      setConcordance(detail.concordance);
      setChangedScorerIds(detail.changedScorerIds ?? []);
      setReviewerId(detail.reviewerId);
      setSelectedCaseId((prev) =>
        prev && detail.results.some((r) => r.caseId === prev)
          ? prev
          : (detail.results.find((r) => r.status !== "passed") ?? detail.results[0])?.caseId,
      );
    } catch (err) {
      if (!disposed && expectedRunSeq === runSeq && !isAbortError(err)) {
        setError(toErrorMessage(err));
      }
    } finally {
      releaseController(controller);
      if (runController === controller) {
        runController = undefined;
      }
    }
  };

  // An older server or a custom client must never break refresh().
  const loadCustomScorers = async (signal: AbortSignal) => {
    try {
      const list = await client.listCustomScorers?.(signal);
      return Array.isArray(list) ? list : undefined;
    } catch {
      return undefined;
    }
  };

  const refresh = async (): Promise<void> => {
    if (disposed) return;

    refreshController?.abort();
    const controller = trackController();
    refreshController = controller;
    const mySeq = ++refreshSeq;
    for (const id of Array.from(summarySeqByDataset.keys())) {
      summarySeqByDataset.set(id, (summarySeqByDataset.get(id) ?? 0) + 1);
    }
    const myDatasetSeq = datasetSeq;

    setLoading(true);
    setError(undefined);

    const activeDatasetId = selectedDatasetId();

    try {
      const [nextDatasets, nextScorers, nextCustomScorers, nextTargets, nextRuns, nextCases] =
        await Promise.all([
          client.listDatasets(controller.signal),
          client.listScorers(controller.signal),
          loadCustomScorers(controller.signal),
          client.listTargets(controller.signal),
          client.listRuns(activeDatasetId, controller.signal),
          activeDatasetId
            ? client.listCases(activeDatasetId, controller.signal)
            : Promise.resolve<EvalCase[]>([]),
        ]);

      if (disposed || mySeq !== refreshSeq) return;

      for (const ds of nextDatasets) {
        deletedDatasetIds.delete(ds.id);
      }
      setDatasets([...nextDatasets]);
      setScorers([...nextScorers]);
      setCustomScorers(nextCustomScorers);
      setTargets([...nextTargets]);
      if (
        mySeq === refreshSeq &&
        myDatasetSeq === datasetSeq &&
        selectedDatasetId() === activeDatasetId
      ) {
        setRuns([...nextRuns]);
        if (activeDatasetId) {
          setCases([...nextCases]);
          const ds = nextDatasets.find((item) => item.id === activeDatasetId);
          if (ds?.baselineRunId && !baselineRunId()) {
            setBaselineRunId(ds.baselineRunId);
          }
        }
      }
    } catch (err) {
      if (!disposed && mySeq === refreshSeq && !isAbortError(err)) {
        setError(toErrorMessage(err));
      }
    } finally {
      releaseController(controller);
      if (refreshController === controller) {
        refreshController = undefined;
      }
      if (!disposed && mySeq === refreshSeq) {
        setLoading(false);
      }
    }
  };

  const selectDataset = async (datasetId: string | undefined): Promise<void> => {
    if (disposed) return;

    datasetController?.abort();
    const controller = trackController();
    datasetController = controller;
    const mySeq = ++datasetSeq;

    setSelectedDatasetId(datasetId);
    setError(undefined);

    try {
      const [nextCases, nextRuns] = await Promise.all([
        datasetId
          ? client.listCases(datasetId, controller.signal)
          : Promise.resolve<EvalCase[]>([]),
        client.listRuns(datasetId, controller.signal),
      ]);

      if (disposed || mySeq !== datasetSeq) return;

      setCases([...nextCases]);
      setRuns([...nextRuns]);

      if (!datasetId) {
        setBaselineRunId(undefined);
        setSelectedCaseId(undefined);
        return;
      }

      const ds = datasets().find((item) => item.id === datasetId);
      setBaselineRunId(ds?.baselineRunId ?? undefined);

      const currentRun = selectedRunId();
      if (currentRun && !nextRuns.some((r) => r.id === currentRun)) {
        clearRunSelectionState();
      }
    } catch (err) {
      if (!disposed && mySeq === datasetSeq && !isAbortError(err)) {
        setError(toErrorMessage(err));
      }
    } finally {
      releaseController(controller);
      if (datasetController === controller) {
        datasetController = undefined;
      }
    }
  };

  const selectRun = async (runId: string | undefined): Promise<void> => {
    if (disposed) return;

    const mySeq = ++runSeq;
    setError(undefined);

    if (!runId) {
      runController?.abort();
      runController = undefined;
      clearRunSelectionState();
      return;
    }

    setSelectedRunId(runId);
    await loadRunDetail(runId, mySeq);
  };

  const launchRun = async (input: EvalStartRunRequest): Promise<EvalRun | undefined> => {
    if (disposed) return undefined;

    const myLaunchSeq = ++streamSeq;
    abortActiveStreamController();
    const createdRun = await runAction((signal) => client.startRun(input, signal));
    if (!createdRun || disposed || myLaunchSeq !== streamSeq) return undefined;

    const myStreamSeq = myLaunchSeq;
    const myRunSeq = ++runSeq;
    runController?.abort();
    runController = undefined;
    abortActiveStreamController();
    const nextStreamController = trackController();
    streamController = nextStreamController;
    activeStreamRunId = createdRun.id;
    activeStreamDatasetId = createdRun.datasetId;

    setRuns((prev) => upsertById(prev, createdRun));
    setSelectedRunId(createdRun.id);
    setCaseResults([]);
    setSelectedCaseId(undefined);
    setReviews([]);
    setConcordance(undefined);
    setChangedScorerIds([]);
    setReviewerId(undefined);
    setStreamState({
      ...initialEvalRunStreamState(createdRun.id),
      datasetId: createdRun.datasetId,
      datasetRevision: createdRun.datasetRevision,
      status: createdRun.status,
      startedAt: createdRun.startedAt,
    });

    let sawRunDone = false;

    try {
      for await (const event of client.streamRun(createdRun.id, nextStreamController.signal)) {
        if (disposed || myStreamSeq !== streamSeq || nextStreamController.signal.aborted) {
          break;
        }
        setStreamState((prev) =>
          reduceEvalRun(prev ?? initialEvalRunStreamState(createdRun.id), event),
        );
        if (event.type === "case_result") {
          if (myRunSeq === runSeq && selectedRunId() === createdRun.id) {
            setCaseResults((prev) => upsertCaseResult(prev, event.result));
          }
        } else if (event.type === "run_summary") {
          if (event.runId === createdRun.id) {
            patchRun(createdRun.id, { metrics: event.metrics });
          }
        } else if (event.type === "run_done") {
          sawRunDone = true;
          if (event.runId === createdRun.id) {
            patchRun(createdRun.id, {
              status: event.status,
              completedAt: event.completedAt,
              ...(event.metrics !== undefined ? { metrics: event.metrics } : {}),
            });
          }
        } else if (event.type === "run_aborted") {
          if (event.runId === createdRun.id) {
            patchRun(createdRun.id, {
              status: "cancelled",
              completedAt: event.completedAt,
              ...(event.reason !== undefined ? { error: event.reason } : {}),
            });
          }
        } else if (event.type === "run_error") {
          if (event.runId === createdRun.id) {
            patchRun(createdRun.id, {
              status: "failed",
              error: event.message,
            });
          }
        }
      }
    } catch (err) {
      if (!disposed && myStreamSeq === streamSeq && !isAbortError(err)) {
        setError(toErrorMessage(err));
      }
    } finally {
      releaseController(nextStreamController);
      if (streamController === nextStreamController) {
        streamController = undefined;
      }
      if (activeStreamRunId === createdRun.id) {
        activeStreamRunId = undefined;
        activeStreamDatasetId = undefined;
      }
    }

    if (
      !disposed &&
      myStreamSeq === streamSeq &&
      !nextStreamController.signal.aborted &&
      sawRunDone &&
      myRunSeq === runSeq &&
      selectedRunId() === createdRun.id
    ) {
      await loadRunDetail(createdRun.id, myRunSeq);
    }

    return createdRun;
  };

  const cancelActiveRun = async (): Promise<void> => {
    if (disposed) return;

    const targetRunId = activeStreamRunId ?? selectedRunId();
    abortStream();
    if (!targetRunId) return;

    setStreamState((prev) =>
      prev && prev.runId === targetRunId ? { ...prev, status: "cancelled" } : prev,
    );

    const cancelled = await runAction((signal) => client.cancelRun(targetRunId, signal));
    if (cancelled) {
      setRuns((prev) => upsertById(prev, cancelled));
    }
  };

  const pinBaseline = async (
    datasetId: string,
    runId: string | null,
  ): Promise<EvalDataset | undefined> => {
    const updated = await runAction((signal) => client.pinBaseline(datasetId, runId, signal));
    if (!updated) return undefined;
    bumpDatasetSummarySeq(datasetId);
    setDatasets((prev) => upsertById(prev, updated));
    if (selectedDatasetId() === datasetId) {
      setBaselineRunId(updated.baselineRunId ?? undefined);
    }
    return updated;
  };

  const submitHumanReview = async (
    input: EvalHumanReviewInput,
  ): Promise<EvalHumanReview | undefined> => {
    if (disposed) return undefined;

    const runId = selectedRunId();
    if (!runId) {
      setError("Select a run before submitting a human review.");
      return undefined;
    }

    const mySeq = ++reviewSeq;
    const saved = await runAction((signal) => client.submitReview(runId, input, signal));
    if (!saved) {
      return undefined;
    }

    if (!disposed && selectedRunId() === runId) {
      setReviews((prev) => upsertById(prev, saved));
    }

    if (disposed || mySeq !== reviewSeq || selectedRunId() !== runId) {
      return saved;
    }

    const nextConcordance = await runAction((signal) => client.getConcordance(runId, signal));
    if (!disposed && nextConcordance && mySeq === reviewSeq && selectedRunId() === runId) {
      setConcordance(nextConcordance);
    }
    return saved;
  };

  const compareSelectedRuns = async (
    baselineId?: string,
    candidateId?: string,
  ): Promise<EvalBaselineComparison | undefined> => {
    if (disposed) return undefined;

    if (baselineId !== undefined) setBaselineRunId(baselineId);
    if (candidateId !== undefined) setCandidateRunId(candidateId);

    const baseId = baselineId ?? baselineRunId();
    const candId = candidateId ?? candidateRunId();
    if (!baseId || !candId) {
      compareSeq += 1;
      compareController?.abort();
      compareController = undefined;
      setComparison(undefined);
      return undefined;
    }

    compareController?.abort();
    const controller = trackController();
    compareController = controller;
    const mySeq = ++compareSeq;
    setError(undefined);

    try {
      const result = await client.compareRuns(baseId, candId, controller.signal);
      if (disposed || mySeq !== compareSeq) return undefined;
      setComparison(result);
      return result;
    } catch (err) {
      if (!disposed && mySeq === compareSeq && !isAbortError(err)) {
        setError(toErrorMessage(err));
      }
      return undefined;
    } finally {
      releaseController(controller);
      if (compareController === controller) {
        compareController = undefined;
      }
    }
  };

  const refreshDatasetSummary = async (datasetId: string): Promise<void> => {
    if (disposed || deletedDatasetIds.has(datasetId)) return;
    const mySeq = bumpDatasetSummarySeq(datasetId);
    const wasInList = datasets().some((item) => item.id === datasetId);
    const controller = trackController();
    try {
      const updated = await client.getDataset(datasetId, controller.signal);
      if (
        !disposed &&
        updated &&
        summarySeqByDataset.get(datasetId) === mySeq &&
        !deletedDatasetIds.has(datasetId) &&
        (!wasInList || datasets().some((item) => item.id === datasetId))
      ) {
        setDatasets((prev) => {
          const existing = prev.find((item) => item.id === datasetId);
          if (existing && updated.revision < existing.revision) {
            return prev;
          }
          return upsertById(prev, updated);
        });
      }
    } catch {
      // Non-fatal: the case mutation already succeeded; avoid clobbering state on summary refresh failure.
    } finally {
      releaseController(controller);
    }
  };

  const createDataset = async (input: EvalDatasetInput): Promise<EvalDataset | undefined> => {
    const created = await runAction((signal) => client.createDataset(input, signal));
    if (!created) return undefined;
    deletedDatasetIds.delete(created.id);
    bumpDatasetSummarySeq(created.id);
    datasetSeq += 1;
    datasetController?.abort();
    datasetController = undefined;
    setBaselineRunId(undefined);
    clearRunSelectionState();
    setDatasets((prev) => upsertById(prev, created));
    setSelectedDatasetId(created.id);
    setCases([]);
    setRuns([]);
    return created;
  };

  const deleteDataset = async (datasetId: string): Promise<void> => {
    const ok = await runAction(async (signal) => {
      await client.deleteDataset(datasetId, signal);
      return true;
    });
    if (!ok) return;
    deletedDatasetIds.add(datasetId);
    bumpDatasetSummarySeq(datasetId);
    const currentStream = streamState();
    const streamBelongsToDeletedDataset =
      activeStreamDatasetId === datasetId ||
      currentStream?.datasetId === datasetId ||
      (currentStream !== undefined &&
        runs().some((r) => r.id === currentStream.runId && r.datasetId === datasetId));
    if (streamBelongsToDeletedDataset) {
      abortStream();
      setStreamState(undefined);
    }
    setDatasets((prev) => prev.filter((item) => item.id !== datasetId));
    if (selectedDatasetId() === datasetId) {
      datasetSeq += 1;
      datasetController?.abort();
      datasetController = undefined;
      setSelectedDatasetId(undefined);
      setBaselineRunId(undefined);
      setCases([]);
      setRuns([]);
      clearRunSelectionState();
    }
  };

  const upsertCases = async (
    datasetId: string,
    drafts: readonly EvalCaseDraft[],
  ): Promise<readonly EvalCase[] | undefined> => {
    const saved = await runAction((signal) => client.upsertCases(datasetId, drafts, signal));
    if (!saved) return undefined;
    if (selectedDatasetId() === datasetId) {
      setCases((prev) => mergeCases(prev, saved));
    }
    await refreshDatasetSummary(datasetId);
    return saved;
  };

  const deleteCase = async (datasetId: string, caseId: string): Promise<void> => {
    const ok = await runAction(async (signal) => {
      await client.deleteCase(datasetId, caseId, signal);
      return true;
    });
    if (!ok) return;
    if (selectedDatasetId() === datasetId) {
      setCases((prev) => prev.filter((item) => item.id !== caseId));
    }
    if (selectedCaseId() === caseId) {
      setSelectedCaseId(undefined);
    }
    await refreshDatasetSummary(datasetId);
  };

  const importJsonl = async (
    datasetId: string,
    jsonl: string,
  ): Promise<{ dataset: EvalDataset; imported: number } | undefined> => {
    const result = await runAction((signal) => client.importJsonl(datasetId, jsonl, signal));
    if (!result) return undefined;
    bumpDatasetSummarySeq(datasetId);
    setDatasets((prev) => upsertById(prev, result.dataset));
    if (selectedDatasetId() === datasetId) {
      const refreshed = await runAction((signal) => client.listCases(datasetId, signal));
      if (refreshed && selectedDatasetId() === datasetId) {
        setCases([...refreshed]);
      }
    }
    return result;
  };

  const exportJsonl = async (datasetId: string): Promise<string | undefined> =>
    runAction((signal) => client.exportJsonl(datasetId, signal));

  const saveScorer = async (scorer: EvalScorerSpec): Promise<EvalScorerSpec | undefined> => {
    const saved = await runAction((signal) => client.saveScorer(scorer, signal));
    if (!saved) return undefined;
    setScorers((prev) => upsertById(prev, saved));
    return saved;
  };

  const deleteScorer = async (scorerId: string): Promise<void> => {
    const ok = await runAction(async (signal) => {
      await client.deleteScorer(scorerId, signal);
      return true;
    });
    if (!ok) return;
    setScorers((prev) => prev.filter((item) => item.id !== scorerId));
  };

  const previewScorer = async (
    request: EvalScorerPreviewRequest,
  ): Promise<EvalScorerPreviewResult | undefined> =>
    runAction((signal) => client.previewScorer(request, signal));

  const getScorerSource = async (key: string): Promise<EvalScorerSource | undefined> =>
    runAction((signal) => client.getScorerSource(key, signal));

  return {
    activeTab,
    setActiveTab,
    datasets,
    selectedDatasetId,
    cases,
    scorers,
    customScorers,
    targets,
    runs,
    selectedRunId,
    caseResults,
    selectedCaseId,
    setSelectedCaseId,
    streamState,
    reviews,
    concordance,
    changedScorerIds,
    reviewerId,
    baselineRunId,
    setBaselineRunId,
    candidateRunId,
    setCandidateRunId,
    comparison,
    loading,
    error,
    clearError,
    refresh,
    selectDataset,
    selectRun,
    launchRun,
    cancelActiveRun,
    pinBaseline,
    submitHumanReview,
    compareSelectedRuns,
    createDataset,
    deleteDataset,
    upsertCases,
    deleteCase,
    importJsonl,
    exportJsonl,
    saveScorer,
    deleteScorer,
    previewScorer,
    getScorerSource,
    dispose,
  };
}

import { createEffect, createMemo, createSignal, For, on, Show, type JSX } from "solid-js";
import type {
  EvalCase,
  EvalCaseResult,
  EvalCaseStatus,
  EvalHumanReview,
  EvalRun,
  EvalRunStatus,
} from "../../eval/index.js";
import { cn } from "../cn.js";
import { DataTable, type DataTableColumn } from "../data/data-table.js";
import { IconPin, IconPlay, IconSquare } from "../icons.js";
import { Badge, type BadgeProps } from "../primitives/badge.js";
import { Button } from "../primitives/button.js";
import { Card, CardContent, CardHeader, CardTitle } from "../primitives/card.js";
import { EmptyState } from "../primitives/empty-state.js";
import { ProgressBar } from "../primitives/progress-bar.js";
import type { EvalLabController } from "./create-eval-lab.js";
import { EvalCaseInspector } from "./eval-case-inspector.js";
import { EvalRunLaunchDialog } from "./eval-run-launch-dialog.js";

/** Props for {@link EvalRunWorkspace}. */
export interface EvalRunWorkspaceProps {
  /** Reactive Evaluation Lab controller managing runs, live streams, case results, and human reviews. */
  controller: EvalLabController;
  /** Optional handler wired to the case inspector's "Diagnose failure" action (for example Eval Copilot). */
  onDiagnose?: (result: EvalCaseResult) => void;
  /** Additional classes merged onto the root container. */
  class?: string;
}

type StatusFilter = "all" | EvalCaseStatus;

function runStatusVariant(status: EvalRunStatus): BadgeProps["variant"] {
  switch (status) {
    case "completed":
      return "success";
    case "failed":
      return "destructive";
    case "running":
    case "queued":
      return "info";
    case "cancelled":
      return "warning";
  }
}

function caseStatusVariant(status: EvalCaseStatus): BadgeProps["variant"] {
  if (status === "passed") return "success";
  return "destructive";
}

function formatPercent(ratio: number | undefined): string {
  if (ratio === undefined || !Number.isFinite(ratio)) return "—";
  return `${(ratio * 100).toFixed(1)}%`;
}

/** Run history, live SSE progress tracking, status filter chips, split case results table, and case inspector. */
export function EvalRunWorkspace(props: EvalRunWorkspaceProps): JSX.Element {
  const [statusFilter, setStatusFilter] = createSignal<StatusFilter>("all");
  const [launchOpen, setLaunchOpen] = createSignal(false);
  const [pinning, setPinning] = createSignal(false);
  const [cancelling, setCancelling] = createSignal(false);
  const [inspectorActive, setInspectorActive] = createSignal(false);

  createEffect(
    on(
      () => props.controller.selectedRunId(),
      () => {
        setInspectorActive(false);
        setStatusFilter("all");
      },
      { defer: true },
    ),
  );

  const selectedRun = createMemo<EvalRun | undefined>(() => {
    const id = props.controller.selectedRunId();
    return props.controller.runs().find((r) => r.id === id);
  });

  const activeDataset = createMemo(() => {
    const dsId = selectedRun()?.datasetId ?? props.controller.selectedDatasetId();
    return props.controller.datasets().find((d) => d.id === dsId);
  });

  const isSelectedRunBaseline = createMemo(() => {
    const run = selectedRun();
    const ds = activeDataset();
    return Boolean(run && ds && ds.baselineRunId === run.id);
  });

  const activeStream = createMemo(() => {
    const stream = props.controller.streamState();
    return stream && (stream.status === "running" || stream.status === "queued")
      ? stream
      : undefined;
  });

  const isStreaming = createMemo(() => {
    const run = selectedRun();
    const runActive = Boolean(run && (run.status === "running" || run.status === "queued"));
    return Boolean(activeStream()) || runActive;
  });

  const streamingRunLabel = createMemo(() => {
    const stream = activeStream();
    return (
      props.controller.runs().find((r) => r.id === stream?.runId)?.label ??
      stream?.runId ??
      selectedRun()?.label ??
      "Active run"
    );
  });

  const streamProgress = createMemo(() => {
    const stream = activeStream();
    if (stream) {
      return {
        value: stream.completedCases,
        max: Math.max(1, stream.totalCases),
      };
    }
    const run = selectedRun();
    const metrics = run?.metrics;
    const runResultCount = run
      ? props.controller.caseResults().filter((r) => r.runId === run.id).length
      : 0;
    const completed = metrics
      ? metrics.passCount + metrics.failCount + metrics.errorCount
      : runResultCount;
    const rawTotal =
      metrics?.totalCases ??
      run?.config.caseIds?.length ??
      activeDataset()?.caseCount ??
      runResultCount;
    return {
      value: completed,
      max: Math.max(1, completed, rawTotal),
    };
  });

  const statusCounts = createMemo(() => {
    const list = props.controller.caseResults();
    let passed = 0;
    let failed = 0;
    let error = 0;
    for (const item of list) {
      if (item.status === "passed") passed += 1;
      else if (item.status === "failed") failed += 1;
      else error += 1;
    }
    return { all: list.length, passed, failed, error };
  });

  const filteredResults = createMemo<EvalCaseResult[]>(() => {
    const filter = statusFilter();
    const all = props.controller.caseResults();
    if (filter === "all") return [...all];
    return all.filter((item) => item.status === filter);
  });

  const selectedResult = createMemo<EvalCaseResult | undefined>(() => {
    const id = props.controller.selectedCaseId();
    if (!id) return undefined;
    return props.controller.caseResults().find((r) => r.caseId === id);
  });

  const selectedCase = createMemo<EvalCase | undefined>(() => {
    const id = props.controller.selectedCaseId();
    if (!id) return undefined;
    return props.controller.cases().find((c) => c.id === id);
  });

  const selectedReview = createMemo<EvalHumanReview | undefined>(() => {
    const id = props.controller.selectedCaseId();
    if (!id) return undefined;
    return props.controller.reviews().find((r) => r.caseId === id);
  });

  const handlePinBaseline = async (): Promise<void> => {
    const run = selectedRun();
    if (!run || pinning()) return;
    setPinning(true);
    try {
      await props.controller.pinBaseline(
        run.datasetId,
        isSelectedRunBaseline() ? null : run.id,
      );
    } finally {
      setPinning(false);
    }
  };

  const handleCancelRun = async (): Promise<void> => {
    if (cancelling()) return;
    setCancelling(true);
    try {
      await props.controller.cancelActiveRun();
    } finally {
      setCancelling(false);
    }
  };

  const resultColumns: readonly DataTableColumn<EvalCaseResult>[] = [
    {
      key: "caseId",
      header: "Case",
      sortable: true,
      accessor: (row) => row.externalId ?? row.caseId,
      cell: (row) => (
        <span
          class={cn(
            "font-mono text-xs",
            props.controller.selectedCaseId() === row.caseId
              ? "font-semibold text-primary"
              : "font-medium text-foreground",
          )}
        >
          {row.externalId ?? row.caseId}
        </span>
      ),
    },
    {
      key: "status",
      header: "Status",
      sortable: true,
      accessor: (row) => row.status,
      cell: (row) => (
        <div class="flex items-center gap-1">
          <Badge variant={caseStatusVariant(row.status)} class="text-[10px]">
            {row.status}
          </Badge>
          <Show when={row.hardFailed}>
            <Badge variant="destructive" class="text-[10px]">
              Hard
            </Badge>
          </Show>
        </div>
      ),
    },
    {
      key: "score",
      header: "Score",
      sortable: true,
      align: "right",
      accessor: (row) => row.score,
      cell: (row) => (
        <span class="font-mono text-xs text-foreground tabular-nums">
          {row.score.toFixed(2)}
        </span>
      ),
    },
    {
      key: "latencyMs",
      header: "Latency",
      sortable: true,
      align: "right",
      accessor: (row) => row.latencyMs,
      cell: (row) => (
        <span class="font-mono text-xs text-muted-foreground tabular-nums">
          {`${Math.round(row.latencyMs)} ms`}
        </span>
      ),
    },
  ];

  const filterChips: readonly { value: StatusFilter; label: string; count: () => number }[] = [
    { value: "all", label: "All", count: () => statusCounts().all },
    { value: "passed", label: "Passed", count: () => statusCounts().passed },
    { value: "failed", label: "Failed", count: () => statusCounts().failed },
    { value: "error", label: "Error", count: () => statusCounts().error },
  ];

  return (
    <div class={cn("flex flex-col gap-4", props.class)}>
      {/* Top bar: run selection & actions */}
      <div class="grid grid-cols-1 gap-4 lg:grid-cols-12">
        <Card class="flex flex-col lg:col-span-4">
          <CardHeader class="flex flex-row items-center justify-between gap-2 p-4 pb-2">
            <CardTitle class="text-sm">Runs</CardTitle>
            <Button size="sm" onClick={() => setLaunchOpen(true)}>
              <IconPlay size={14} />
              <span>New Run</span>
            </Button>
          </CardHeader>

          <CardContent class="flex max-h-80 flex-col gap-1.5 overflow-y-auto p-4 pt-2">
            <Show
              when={props.controller.runs().length > 0}
              fallback={
                <EmptyState
                  title="No runs yet"
                  description="Use New Run to launch an evaluation and stream live case results."
                />
              }
            >
              <For each={props.controller.runs()}>
                {(run) => {
                  const isSelected = () => props.controller.selectedRunId() === run.id;
                  const isBaseline = () => {
                    const ds = props.controller.datasets().find((d) => d.id === run.datasetId);
                    return ds?.baselineRunId === run.id;
                  };
                  return (
                    <button
                      type="button"
                      aria-current={isSelected() ? "true" : undefined}
                      onClick={() => void props.controller.selectRun(run.id)}
                      class={cn(
                        "flex w-full cursor-pointer items-center justify-between gap-2 rounded-lg border px-3 py-2 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                        isSelected()
                          ? "border-primary bg-primary/10 text-foreground"
                          : "border-border/80 bg-background text-foreground hover:bg-accent/50",
                      )}
                    >
                      <div class="flex min-w-0 flex-col gap-0.5">
                        <div class="flex items-center gap-1.5">
                          <span class="truncate text-xs font-semibold text-foreground">
                            {run.label ?? run.id}
                          </span>
                          <Show when={isBaseline()}>
                            <Badge variant="outline" class="text-[10px]">
                              Baseline
                            </Badge>
                          </Show>
                        </div>
                        <span class="truncate font-mono text-[11px] text-muted-foreground">
                          {`v${run.datasetRevision} · ${run.targetId}`}
                        </span>
                      </div>

                      <div class="flex shrink-0 items-center gap-1.5">
                        <Show when={run.metrics}>
                          {(m) => (
                            <span class="font-mono text-xs font-medium text-foreground tabular-nums">
                              {formatPercent(m().passRate)}
                            </span>
                          )}
                        </Show>
                        <Badge variant={runStatusVariant(run.status)} class="text-[10px]">
                          {run.status}
                        </Badge>
                      </div>
                    </button>
                  );
                }}
              </For>
            </Show>
          </CardContent>
        </Card>

        {/* Active run controls + live progress + case results table */}
        <div class="flex flex-col gap-4 lg:col-span-8">
          <Show when={isStreaming()}>
            <Card class="p-4">
              <div class="flex flex-col gap-3">
                <div class="flex flex-wrap items-center justify-between gap-2">
                  <div class="flex items-center gap-2">
                    <Badge variant="info">
                      {activeStream()?.status ?? selectedRun()?.status ?? "running"}
                    </Badge>
                    <span class="text-xs font-medium text-foreground">
                      {streamingRunLabel()}
                    </span>
                  </div>
                  <Button
                    variant="destructive"
                    size="sm"
                    loading={cancelling()}
                    onClick={() => void handleCancelRun()}
                  >
                    <IconSquare size={12} />
                    <span>Cancel Run</span>
                  </Button>
                </div>
                <ProgressBar
                  label="Live Run Progress"
                  value={streamProgress().value}
                  max={streamProgress().max}
                  showValue
                  tone="primary"
                  formatValue={(val, max) => `${val} / ${max} cases`}
                />
              </div>
            </Card>
          </Show>

          <Show
            when={selectedRun()}
            fallback={
              <EmptyState
                title="Select a run"
                description="Choose a run from the list or use New Run to inspect case outcomes."
              />
            }
          >
            {(run) => (
              <Card>
                <CardContent class="flex flex-col gap-3 p-4">
                  <div class="flex flex-wrap items-center justify-between gap-2">
                    <div class="flex min-w-0 flex-wrap items-center gap-2">
                      <h3 class="text-sm font-semibold text-foreground">Selected Run</h3>
                      <Badge variant="outline" class="font-mono text-[11px]">
                        {run().id}
                      </Badge>
                      <Badge variant={runStatusVariant(run().status)}>{run().status}</Badge>
                      <Show when={isSelectedRunBaseline()}>
                        <Badge variant="info">Pinned Baseline</Badge>
                      </Show>
                      <Show when={run().metrics}>
                        {(m) => (
                          <span class="font-mono text-xs text-muted-foreground tabular-nums">
                            {`Pass rate ${formatPercent(m().passRate)} · p50 ${Math.round(m().latencyMs.p50)} ms`}
                          </span>
                        )}
                      </Show>
                    </div>

                    <div class="flex items-center gap-2">
                      <Button
                        variant="outline"
                        size="sm"
                        loading={pinning()}
                        onClick={() => void handlePinBaseline()}
                      >
                        <IconPin size={14} />
                        <span>
                          {isSelectedRunBaseline() ? "Unpin Baseline" : "Pin as Baseline"}
                        </span>
                      </Button>
                    </div>
                  </div>

                  {/* Status filter chips */}
                  <div
                    role="group"
                    aria-label="Filter case results by status"
                    class="flex flex-wrap items-center gap-1.5 border-t border-border/70 pt-3"
                  >
                    <For each={filterChips}>
                      {(chip) => {
                        const active = () => statusFilter() === chip.value;
                        return (
                          <button
                            type="button"
                            aria-pressed={active()}
                            onClick={() => setStatusFilter(chip.value)}
                            class={cn(
                              "inline-flex cursor-pointer items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                              active()
                                ? "border-primary bg-primary text-primary-foreground"
                                : "border-border bg-background text-muted-foreground hover:bg-accent hover:text-accent-foreground",
                            )}
                          >
                            <span>{chip.label}</span>
                            <span class="font-mono text-[11px] tabular-nums opacity-80">
                              {chip.count()}
                            </span>
                          </button>
                        );
                      }}
                    </For>
                  </div>
                </CardContent>
              </Card>
            )}
          </Show>
        </div>
      </div>

      {/* Split case results table & case inspector */}
      <Show when={selectedRun() || props.controller.caseResults().length > 0}>
        <div class="grid grid-cols-1 gap-4 xl:grid-cols-12">
          <div class="xl:col-span-5">
            <DataTable
              rows={filteredResults()}
              columns={resultColumns}
              getRowId={(row) => row.caseId}
              density="compact"
              onRowClick={(row) => {
                props.controller.setSelectedCaseId(row.caseId);
                setInspectorActive(true);
              }}
              emptyState={
                <EmptyState
                  title="No matching case results"
                  description="No case results match the active status filter."
                />
              }
            />
          </div>

          <div class="xl:col-span-7">
            <EvalCaseInspector
              evalCase={inspectorActive() ? selectedCase() : undefined}
              result={inspectorActive() ? selectedResult() : undefined}
              review={inspectorActive() ? selectedReview() : undefined}
              onSubmitReview={async (input) => {
                const saved = await props.controller.submitHumanReview(input);
                if (!saved) {
                  throw new Error(props.controller.error() ?? "Failed to save human review.");
                }
              }}
              onDiagnose={props.onDiagnose}
            />
          </div>
        </div>
      </Show>

      <EvalRunLaunchDialog
        open={launchOpen()}
        onOpenChange={setLaunchOpen}
        datasets={props.controller.datasets()}
        targets={props.controller.targets()}
        scorers={props.controller.scorers()}
        defaultDatasetId={props.controller.selectedDatasetId()}
        onLaunch={(request) => {
          void props.controller.launchRun(request);
        }}
      />
    </div>
  );
}

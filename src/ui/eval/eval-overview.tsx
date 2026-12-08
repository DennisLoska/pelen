import { createMemo, For, Show, type JSX } from "solid-js";
import type {
  EvalConcordanceMetrics,
  EvalDataset,
  EvalRun,
  EvalRunStatus,
  EvalRunStreamState,
} from "../../eval/index.js";
import { cn } from "../cn.js";
import { BarChart, type BarChartItem } from "../data/bar-chart.js";
import { MetricCard } from "../data/metric-card.js";
import { Badge, type BadgeProps } from "../primitives/badge.js";
import { Button } from "../primitives/button.js";
import { Card, CardContent, CardHeader, CardTitle } from "../primitives/card.js";
import { EmptyState } from "../primitives/empty-state.js";
import { ProgressBar, type ProgressSegment } from "../primitives/progress-bar.js";
import type { HardwareTone } from "../system/hardware-card.js";

/** Props for {@link EvalOverview}. */
export interface EvalOverviewProps {
  /** Evaluation runs to summarize. */
  runs: readonly EvalRun[];
  /** Focused evaluation run whose metrics populate the KPI cards and scorer chart. */
  selectedRun?: EvalRun;
  /** Optional dataset catalog used to resolve dataset names and baseline pins. */
  datasets?: readonly EvalDataset[];
  /** Optional Judge-Human Concordance summary for the focused run. */
  concordance?: EvalConcordanceMetrics;
  /** Optional active stream state for live run progress display. */
  streamState?: EvalRunStreamState;
  /** Invoked when a run in the recent runs list is selected. */
  onSelectRun?: (runId: string) => void;
  /** Optional action callback for launching a new evaluation run. */
  onLaunchRun?: () => void;
  /** Additional classes merged onto the root container. */
  class?: string;
}

function formatPercent(ratio: number | undefined): string {
  if (ratio === undefined || !Number.isFinite(ratio)) return "—";
  return `${(ratio * 100).toFixed(1)}%`;
}

function formatMs(ms: number | undefined): string {
  if (ms === undefined || !Number.isFinite(ms)) return "—";
  return `${Math.round(ms)} ms`;
}

function formatUsd(costUsd: number | undefined): string {
  if (costUsd === undefined || !Number.isFinite(costUsd)) return "—";
  if (costUsd === 0) return "$0.00";
  if (costUsd < 0.01) return `$${costUsd.toFixed(4)}`;
  if (costUsd < 1) return `$${costUsd.toFixed(3)}`;
  return `$${costUsd.toFixed(2)}`;
}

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

function passRateTone(passRate: number | undefined, threshold: number): HardwareTone {
  if (passRate === undefined || !Number.isFinite(passRate)) return "normal";
  if (passRate >= threshold) return "normal";
  if (passRate >= threshold - 0.15) return "warning";
  return "critical";
}

/** Evaluation Lab overview dashboard composing KPI `MetricCard`s, outcome `ProgressBar`, scorer `BarChart`, and recent runs list. */
export function EvalOverview(props: EvalOverviewProps): JSX.Element {
  const focusRun = createMemo<EvalRun | undefined>(() => props.selectedRun ?? props.runs[0]);

  const metrics = createMemo(() => {
    const stream = props.streamState;
    const focus = focusRun();
    if (stream && focus && stream.runId === focus.id && stream.liveMetrics) {
      return stream.liveMetrics;
    }
    return focus?.metrics;
  });

  const thresholdRatio = createMemo(() => {
    const raw = focusRun()?.config.passThreshold;
    return raw !== undefined && Number.isFinite(raw) ? Math.min(1, Math.max(0, raw)) : 0.85;
  });

  const datasetMap = createMemo(() => {
    const map = new Map<string, EvalDataset>();
    for (const ds of props.datasets ?? []) {
      map.set(ds.id, ds);
    }
    return map;
  });

  const passRateSubtitle = createMemo(() => {
    const m = metrics();
    if (!m) return "No completed cases yet";
    return `95% CI ${formatPercent(m.wilson95.lower)} – ${formatPercent(m.wilson95.upper)}`;
  });

  const passRateTrend = createMemo<readonly number[] | undefined>(() => {
    const focus = focusRun();
    const candidates = props.runs
      .filter((r) => (!focus || r.datasetId === focus.datasetId) && r.metrics !== undefined)
      .sort((a, b) => {
        const ta = Date.parse(a.createdAt);
        const tb = Date.parse(b.createdAt);
        if (Number.isFinite(ta) && Number.isFinite(tb) && ta !== tb) {
          return ta - tb;
        }
        return a.createdAt.localeCompare(b.createdAt);
      })
      .map((r) => r.metrics!.passRate * 100)
      .filter((v) => Number.isFinite(v));
    return candidates.length >= 2 ? candidates : undefined;
  });

  const latencySubtitle = createMemo(() => {
    const m = metrics();
    if (!m) return "Awaiting telemetry";
    return `p95 ${formatMs(m.latencyMs.p95)} · mean ${formatMs(m.latencyMs.mean)}`;
  });

  const costSubtitle = createMemo(() => {
    const m = metrics();
    if (!m) return "No token usage recorded";
    const total = Number.isFinite(m.tokens.total) ? m.tokens.total : 0;
    return `${total.toLocaleString()} total tokens`;
  });

  const concordanceValue = createMemo(() => {
    const c = props.concordance;
    if (!c || c.totalReviewed <= 0 || !Number.isFinite(c.agreementRate)) return "—";
    return formatPercent(c.agreementRate);
  });

  const concordanceSubtitle = createMemo(() => {
    const c = props.concordance;
    if (!c || c.totalReviewed <= 0) return "No human reviews yet";
    const kappa = Number.isFinite(c.cohensKappa) ? c.cohensKappa.toFixed(2) : "—";
    return `κ ${kappa} · ${c.totalReviewed} reviewed`;
  });

  const scorerChartData = createMemo<BarChartItem[]>(() => {
    const m = metrics();
    if (!m) return [];
    const threshold = thresholdRatio();
    return Object.values(m.byScorer).map((summary, idx) => ({
      id: summary.scorerId,
      label: summary.scorerName,
      value: Number.isFinite(summary.passRate) ? summary.passRate * 100 : 0,
      color:
        Number.isFinite(summary.passRate) && summary.passRate < threshold
          ? "var(--destructive)"
          : `var(--chart-${idx % 8})`,
    }));
  });

  const outcomeSegments = createMemo<ProgressSegment[]>(() => {
    const m = metrics();
    if (!m || m.totalCases <= 0) return [];
    const segments: ProgressSegment[] = [
      { label: "Passed", value: m.passCount, tone: "success" },
      { label: "Failed", value: m.failCount, tone: "destructive" },
    ];
    if (m.errorCount > 0) {
      segments.push({ label: "Error", value: m.errorCount, tone: "warning" });
    }
    return segments;
  });

  const isStreamingActive = createMemo(() => {
    const s = props.streamState;
    const focus = focusRun();
    return Boolean(
      s && focus && s.runId === focus.id && (s.status === "running" || s.status === "queued"),
    );
  });

  return (
    <Show
      when={props.runs.length > 0 || props.selectedRun !== undefined}
      fallback={
        <EmptyState
          title="No evaluation runs yet"
          description="Launch an evaluation run to inspect pass rates, Wilson 95% confidence intervals, latency percentiles, and scorer breakdowns."
          action={
            props.onLaunchRun ? (
              <Button size="sm" onClick={() => props.onLaunchRun?.()}>
                Launch run
              </Button>
            ) : undefined
          }
          class={props.class}
        />
      }
    >
      <div class={cn("flex flex-col gap-4", props.class)}>
        {/* KPI Metric Cards */}
        <div class="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <MetricCard
            label="Pass Rate"
            value={formatPercent(metrics()?.passRate)}
            subtitle={passRateSubtitle()}
            tone={passRateTone(metrics()?.passRate, thresholdRatio())}
            trend={passRateTrend()}
          />
          <MetricCard
            label="Latency (p50)"
            value={formatMs(metrics()?.latencyMs.p50)}
            subtitle={latencySubtitle()}
          />
          <MetricCard
            label="Total Cost"
            value={formatUsd(metrics()?.costUsd)}
            subtitle={costSubtitle()}
          />
          <MetricCard
            label="Concordance"
            value={concordanceValue()}
            subtitle={concordanceSubtitle()}
          />
        </div>

        {/* Live run progress or completed case outcome breakdown */}
        <Show
          when={isStreamingActive()}
          fallback={
            <Show when={outcomeSegments().length > 0}>
              <Card class="p-4">
                <ProgressBar
                  label="Case Outcomes"
                  showValue
                  segments={outcomeSegments()}
                />
              </Card>
            </Show>
          }
        >
          <Card class="p-4">
            <ProgressBar
              label="Active Run Progress"
              value={props.streamState?.completedCases ?? 0}
              max={Math.max(1, props.streamState?.totalCases ?? 1)}
              showValue
              tone="primary"
              formatValue={(val, max) => `${val} / ${max} cases`}
            />
          </Card>
        </Show>

        {/* Scorer Pass-Rate BarChart & Recent Runs */}
        <div class="grid grid-cols-1 gap-4 lg:grid-cols-5">
          <div class="lg:col-span-3">
            <Show
              when={scorerChartData().length > 0}
              fallback={
                <Card class="flex h-full items-center justify-center p-6 text-sm text-muted-foreground">
                  No per-scorer metrics available for this run.
                </Card>
              }
            >
              <BarChart
                title="Scorer Performance"
                ariaLabel="Scorer performance"
                data={scorerChartData()}
                maxValue={100}
                thresholdLine={{
                  value: thresholdRatio() * 100,
                  label: `Threshold ${Math.round(thresholdRatio() * 100)}%`,
                }}
                formatValue={(value) => `${Math.round(value)}%`}
              />
            </Show>
          </div>

          <Card class="flex flex-col lg:col-span-2">
            <CardHeader class="p-4 pb-2">
              <CardTitle class="text-sm">Recent Runs</CardTitle>
            </CardHeader>
            <CardContent class="flex flex-col gap-1.5 p-4 pt-2">
              <For each={props.runs}>
                {(run) => {
                  const isSelected = () => focusRun()?.id === run.id;
                  const dataset = () => datasetMap().get(run.datasetId);
                  const isBaseline = () => dataset()?.baselineRunId === run.id;

                  return (
                    <button
                      type="button"
                      onClick={() => props.onSelectRun?.(run.id)}
                      aria-current={isSelected() ? "true" : undefined}
                      class={cn(
                        "flex w-full cursor-pointer items-center justify-between gap-2 rounded-lg border px-3 py-2 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                        isSelected()
                          ? "border-primary bg-primary/10 text-foreground"
                          : "border-border/70 bg-background text-foreground hover:bg-accent/50",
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
                        <span class="truncate text-[11px] text-muted-foreground">
                          {dataset()?.name ?? run.datasetId}
                        </span>
                      </div>

                      <div class="flex shrink-0 items-center gap-2">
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
            </CardContent>
          </Card>
        </div>
      </div>
    </Show>
  );
}

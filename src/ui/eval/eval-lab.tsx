import {
  createEffect,
  createMemo,
  createSignal,
  onCleanup,
  onMount,
  Show,
  type JSX,
} from "solid-js";
import { Dynamic } from "solid-js/web";
import type { ChatTransport } from "../../chat/index.js";
import type {
  EvalCaseResult,
  EvalClient,
  EvalDataset,
  EvalRun,
} from "../../eval/index.js";
import { ChatLauncher } from "../chat/chat-launcher.js";
import { ChatPanel } from "../chat/chat-panel.js";
import { ChatSidebar } from "../chat/chat-sidebar.js";
import { createPelenChat, type PelenChat } from "../chat/create-pelen-chat.js";
import { cn } from "../cn.js";
import { IconRefresh, IconSparkles } from "../icons.js";
import { Alert, AlertDescription } from "../primitives/alert.js";
import { Badge } from "../primitives/badge.js";
import { Button } from "../primitives/button.js";
import { Select, type SelectOption } from "../primitives/select.js";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "../primitives/tabs.js";
import {
  createEvalLab,
  pickDefaultDatasetId,
  type EvalLabController,
  type EvalLabTab,
} from "./create-eval-lab.js";
import { EvalCompareView } from "./eval-compare-view.js";
import { EvalDatasetWorkspace } from "./eval-dataset-workspace.js";
import { shortId } from "./eval-format.js";
import { EvalOverview } from "./eval-overview.js";
import { EvalRunWorkspace } from "./eval-run-workspace.js";
import { EvalScorerStudio } from "./eval-scorer-studio.js";

/** Props for {@link EvalLab}. */
export interface EvalLabProps {
  /** Isomorphic evaluation client (`createEvalClient` or `trpcEvalClient`). Required unless `controller` is passed. */
  client?: EvalClient;
  /** Pre-created reactive Evaluation Lab controller (overrides `client` when provided). */
  controller?: EvalLabController;
  /** Optional `ChatTransport` enabling the embedded Eval Copilot (`ChatLauncher` + `ChatSidebar` + `ChatPanel`). */
  copilotTransport?: ChatTransport;
  /** Heading rendered in the Evaluation Lab header. @default "Evaluation Lab" */
  title?: string;
  /** Semantic heading level for the lab title; use 2 or 3 when embedding under an existing page heading. @default 1 */
  headingLevel?: 1 | 2 | 3;
  /** Optional description rendered beneath the header title. */
  description?: string;
  /** Initial active tab when creating an internal controller. @default "overview" */
  initialTab?: EvalLabTab;
  /** Initial selected dataset ID when creating an internal controller. */
  initialDatasetId?: string;
  /** Initial selected run ID when creating an internal controller. */
  initialRunId?: string;
  /** Optional async loader used by the Compare tab to fetch run case results (defaults to `client.getRun(runId)` when `client` is passed). */
  loadRunResults?: (runId: string) => Promise<readonly EvalCaseResult[]>;
  /** Title rendered in the Eval Copilot sidebar header. @default "Eval Copilot" */
  copilotTitle?: string;
  /** Prompt suggestion chips shown in the Eval Copilot empty state. */
  copilotSuggestions?: string[];
  /** Additional classes merged onto the root container. */
  class?: string;
}

const DEFAULT_COPILOT_SUGGESTIONS: readonly string[] = [
  "Audit dataset coverage for adversarial edge cases",
  "Summarize the top failure clusters in the latest run",
  "Suggest scorer weights and hard-fail gates",
];

function buildDatasetCurationPrompt(dataset: EvalDataset | undefined, caseCount: number): string {
  if (!dataset) {
    return "Help me design and curate a high-signal evaluation dataset with clear rubrics and adversarial edge cases.";
  }
  return `Help me curate evaluation dataset "${dataset.name}" (${dataset.id}, v${dataset.revision}, ${caseCount} cases). Suggest missing edge cases, adversarial prompts, and tag coverage gaps.`;
}

function buildFailureDiagnosisPrompt(result: EvalCaseResult, run: EvalRun | undefined): string {
  const caseRef = result.externalId ? `${result.externalId} (${result.caseId})` : result.caseId;
  const runRef = run?.label ? `"${run.label}" (${result.runId})` : result.runId;
  const failedScorers = result.scorerResults
    .filter((s) => !s.passed)
    .map((s) => `${s.scorerName}: ${s.reason}`)
    .join("; ");
  const detail = failedScorers
    ? ` Failed scorers: ${failedScorers}.`
    : result.error
      ? ` Error: ${result.error}.`
      : "";
  return `Diagnose failure for case ${caseRef} in run ${runRef} (status: ${result.status}, score: ${result.score.toFixed(2)}).${detail} Identify the root cause and propose concrete prompt or scorer fixes.`;
}

function pickDefaultRunId(
  runs: readonly EvalRun[],
  dataset: EvalDataset | undefined,
): string | undefined {
  if (runs.length === 0) return undefined;
  if (dataset?.baselineRunId && runs.some((r) => r.id === dataset.baselineRunId)) {
    return dataset.baselineRunId;
  }
  const completed = runs.filter((r) => r.status === "completed");
  if (completed.length === 0) return undefined;
  const sorted = [...completed].sort((a, b) => {
    const aTs = a.completedAt ?? a.createdAt;
    const bTs = b.completedAt ?? b.createdAt;
    const aMs = Date.parse(aTs);
    const bMs = Date.parse(bTs);
    if (Number.isFinite(aMs) && Number.isFinite(bMs) && bMs !== aMs) {
      return bMs - aMs;
    }
    return bTs.localeCompare(aTs);
  });
  return sorted[0]?.id;
}

/**
 * Complete Eval Lab workspace combining Overview, Datasets, Scorers, Runs, Compare, and the optional Eval Copilot.
 *
 * @remarks
 * Pass `client` or `controller`; rendering with neither throws a plain `Error`. With `client`, the lab creates
 * its own controller ({@link createEvalLab}), refreshes on mount, then selects an Eval Dataset: `initialDatasetId`,
 * else the Eval Dataset of the `initialRunId` run, else the first Eval Dataset with at least one Eval Run, else
 * the first Eval Dataset. It then selects `initialRunId`, else the pinned Eval Baseline or the latest completed
 * Eval Run of that Eval Dataset. With an external `controller`, the caller owns loading and must call
 * {@link EvalLabController.refresh}, {@link EvalLabController.selectDataset} and
 * {@link EvalLabController.selectRun} itself; Eval Cases (the inspector's Input and Expected Reference) load
 * only for a selected Eval Dataset. The Eval Copilot sidebar
 * only renders when `copilotTransport` is set.
 * @example
 * ```tsx
 * import { sseTransport } from "@pelen/kit/chat";
 * import { createEvalClient } from "@pelen/kit/eval";
 * import { EvalLab } from "@pelen/kit/ui";
 *
 * const client = createEvalClient({ baseUrl: "https://example.com/api/eval" });
 *
 * export function EvalPage() {
 *   return (
 *     <EvalLab
 *       client={client}
 *       headingLevel={2}
 *       copilotTransport={sseTransport({ url: "https://example.com/api/eval/copilot" })}
 *     />
 *   );
 * }
 * ```
 */
export function EvalLab(props: EvalLabProps): JSX.Element {
  if (!props.controller && !props.client) {
    throw new Error("EvalLab requires either a `client` or a `controller` prop.");
  }

  const controller: EvalLabController =
    props.controller ??
    createEvalLab({
      client: props.client!,
      initialTab: props.initialTab,
      initialDatasetId: props.initialDatasetId,
      initialRunId: props.initialRunId,
    });

  const [copilotOpen, setCopilotOpen] = createSignal(false);
  const [copilotDraft, setCopilotDraft] = createSignal("");

  const copilotChat = createMemo<PelenChat | undefined>(() => {
    const transport = props.copilotTransport;
    if (!transport) return undefined;
    return createPelenChat({ transport });
  });

  const hasCopilot = createMemo(() => copilotChat() !== undefined);

  const [initialHydrationDone, setInitialHydrationDone] = createSignal(false);
  let lastAutoHydratedDatasetId: string | undefined;

  let mounted = true;
  onCleanup(() => {
    mounted = false;
  });

  const activeDataset = createMemo<EvalDataset | undefined>(() => {
    const id = controller.selectedDatasetId();
    if (!id) return undefined;
    return controller.datasets().find((d) => d.id === id);
  });

  const selectedRun = createMemo<EvalRun | undefined>(() => {
    const id = controller.selectedRunId();
    return controller.runs().find((r) => r.id === id);
  });

  const datasetOptions = createMemo<SelectOption[]>(() =>
    controller.datasets().map((ds) => ({
      value: ds.id,
      label: `${ds.name} · v${ds.revision}`,
      description: ds.caseCount !== undefined ? `${ds.caseCount} cases` : undefined,
    })),
  );

  const headingTag = (): "h1" | "h2" | "h3" => `h${props.headingLevel ?? 1}` as "h1" | "h2" | "h3";

  onMount(() => {
    if (!props.controller) {
      void (async () => {
        await controller.refresh();
        if (!mounted) return;

        const initialRunId = props.initialRunId;
        if (initialRunId && controller.selectedRunId() === initialRunId) {
          const matchedRun = controller.runs().find((r) => r.id === initialRunId);
          if (matchedRun) {
            if (!controller.selectedDatasetId()) {
              await controller.selectDataset(matchedRun.datasetId);
              if (!mounted) return;
              if (controller.selectedRunId() !== initialRunId) {
                lastAutoHydratedDatasetId = controller.selectedDatasetId();
                setInitialHydrationDone(true);
                return;
              }
            }
            await controller.selectRun(initialRunId);
            if (!mounted) return;
            lastAutoHydratedDatasetId = controller.selectedDatasetId();
            setInitialHydrationDone(true);
            return;
          }

          await controller.selectRun(initialRunId);
          if (!mounted) return;
          const hydratedRun = controller.runs().find((r) => r.id === initialRunId);
          if (!controller.selectedDatasetId()) {
            const targetDatasetId =
              hydratedRun?.datasetId ??
              pickDefaultDatasetId(controller.datasets(), controller.runs());
            if (targetDatasetId) {
              await controller.selectDataset(targetDatasetId);
              if (!mounted) return;
            }
          }
          lastAutoHydratedDatasetId = controller.selectedDatasetId();
          setInitialHydrationDone(true);
          return;
        }

        if (!controller.selectedDatasetId() && controller.datasets().length > 0) {
          const defaultDatasetId = pickDefaultDatasetId(controller.datasets(), controller.runs());
          if (defaultDatasetId) {
            await controller.selectDataset(defaultDatasetId);
            if (!mounted) return;
          }
        }

        if (controller.selectedRunId()) {
          lastAutoHydratedDatasetId = controller.selectedDatasetId();
        } else {
          const dsId = controller.selectedDatasetId();
          const ds = dsId ? controller.datasets().find((d) => d.id === dsId) : undefined;
          const datasetRuns = dsId
            ? controller.runs().filter((r) => r.datasetId === dsId)
            : controller.runs();
          if (datasetRuns.length > 0) {
            const defaultRunId = pickDefaultRunId(datasetRuns, ds);
            lastAutoHydratedDatasetId = dsId;
            if (defaultRunId) {
              await controller.selectRun(defaultRunId);
              if (!mounted) return;
            }
          }
        }

        setInitialHydrationDone(true);
      })();
    }
  });

  if (!props.controller) {
    createEffect(() => {
      const hydrated = initialHydrationDone();
      const dsId = controller.selectedDatasetId();
      const runs = controller.runs();
      const currentRunId = controller.selectedRunId();
      const ds = activeDataset();

      if (!hydrated || !mounted) return;
      if (!dsId) {
        lastAutoHydratedDatasetId = undefined;
        return;
      }
      if (dsId !== lastAutoHydratedDatasetId) {
        lastAutoHydratedDatasetId = undefined;
      }
      if (currentRunId) {
        if (runs.some((r) => r.id === currentRunId && r.datasetId === dsId)) {
          lastAutoHydratedDatasetId = dsId;
        }
        return;
      }
      if (dsId === lastAutoHydratedDatasetId) return;

      const datasetRuns = runs.filter((r) => r.datasetId === dsId);
      if (datasetRuns.length === 0) return;

      const defaultRunId = pickDefaultRunId(datasetRuns, ds);
      lastAutoHydratedDatasetId = dsId;
      if (defaultRunId) {
        void controller.selectRun(defaultRunId);
      }
    });
  }

  const openCopilotWithPrompt = (prompt: string): void => {
    if (!hasCopilot()) return;
    setCopilotDraft(prompt);
    setCopilotOpen(true);
  };

  const handleCurateWithAi = (dataset?: EvalDataset): void => {
    const targetDataset = dataset ?? activeDataset();
    const count = targetDataset?.caseCount ?? controller.cases().length;
    openCopilotWithPrompt(buildDatasetCurationPrompt(targetDataset, count));
  };

  const handleDiagnoseFailure = (result: EvalCaseResult): void => {
    const run = controller.runs().find((r) => r.id === result.runId) ?? selectedRun();
    openCopilotWithPrompt(buildFailureDiagnosisPrompt(result, run));
  };

  const loadRunResults = createMemo<
    ((runId: string) => Promise<readonly EvalCaseResult[]>) | undefined
  >(() => {
    if (props.loadRunResults) {
      return props.loadRunResults;
    }
    const client = props.client;
    if (!client) {
      return undefined;
    }
    return async (runId: string): Promise<readonly EvalCaseResult[]> => {
      const detail = await client.getRun(runId);
      return detail.results;
    };
  });

  return (
    <div class={cn("flex flex-col gap-5", hasCopilot() && "pb-20 sm:pb-6", props.class)}>
      {/* Header */}
      <header class="flex flex-wrap items-start justify-between gap-3 border-b border-border pb-4">
        <div class="flex min-w-0 flex-col gap-1">
          <div class="flex flex-wrap items-center gap-2">
            <Dynamic
              component={headingTag()}
              class="truncate text-xl font-semibold tracking-tight text-foreground"
            >
              {props.title ?? "Evaluation Lab"}
            </Dynamic>
            <Show
              when={controller.datasets().length > 1}
              fallback={
                <Show when={activeDataset()}>
                  {(ds) => (
                    <Badge variant="outline" class="font-mono text-xs">
                      {`${ds().name} · v${ds().revision}`}
                    </Badge>
                  )}
                </Show>
              }
            >
              <Select
                ariaLabel="Active dataset"
                class="w-64 max-w-full"
                options={datasetOptions()}
                value={controller.selectedDatasetId() ?? ""}
                placeholder="Select dataset"
                onChange={(next) => {
                  if (next !== controller.selectedDatasetId()) void controller.selectDataset(next);
                }}
              />
            </Show>
            <Show when={selectedRun()}>
              {(run) => (
                <Badge
                  variant="secondary"
                  class="max-w-full truncate font-mono text-xs"
                  title={run().id}
                >
                  {`Run · ${run().label ?? shortId(run().id)}`}
                </Badge>
              )}
            </Show>
          </div>
          <Show when={props.description}>
            <p class="text-sm text-muted-foreground">{props.description}</p>
          </Show>
        </div>

        <div class="flex items-center gap-2">
          <Button
            variant="outline"
            size="sm"
            loading={controller.loading()}
            onClick={() => void controller.refresh()}
          >
            <IconRefresh size={14} />
            <span>Refresh</span>
          </Button>
          <Show when={hasCopilot()}>
            <Button
              variant="secondary"
              size="sm"
              onClick={() => setCopilotOpen(true)}
            >
              <IconSparkles size={14} />
              <span>{props.copilotTitle ?? "Eval Copilot"}</span>
            </Button>
          </Show>
        </div>
      </header>

      {/* Error banner */}
      <Show when={controller.error()}>
        {(err) => (
          <Alert variant="destructive" class="flex-row items-center justify-between gap-3">
            <AlertDescription>{err()}</AlertDescription>
            <Button
              variant="ghost"
              size="sm"
              onClick={() => controller.clearError()}
              class="shrink-0"
            >
              Dismiss
            </Button>
          </Alert>
        )}
      </Show>

      {/* 5-tab Evaluation Lab workspace */}
      <Tabs
        value={controller.activeTab()}
        onChange={(next) => controller.setActiveTab(next as EvalLabTab)}
      >
        <TabsList>
          <TabsTrigger value="overview">Overview</TabsTrigger>
          <TabsTrigger value="datasets">Datasets</TabsTrigger>
          <TabsTrigger value="scorers">Scorers</TabsTrigger>
          <TabsTrigger value="runs">Runs</TabsTrigger>
          <TabsTrigger value="compare">Compare</TabsTrigger>
        </TabsList>

        <TabsContent value="overview">
          <EvalOverview
            runs={controller.runs()}
            selectedRun={selectedRun()}
            datasets={controller.datasets()}
            concordance={controller.concordance()}
            streamState={controller.streamState()}
            onSelectRun={(runId) => {
              void controller.selectRun(runId);
              controller.setActiveTab("runs");
            }}
            onLaunchRun={() => controller.setActiveTab("runs")}
          />
        </TabsContent>

        <TabsContent value="datasets">
          <EvalDatasetWorkspace
            controller={controller}
            onOpenCopilot={hasCopilot() ? handleCurateWithAi : undefined}
          />
        </TabsContent>

        <TabsContent value="scorers">
          <EvalScorerStudio controller={controller} />
        </TabsContent>

        <TabsContent value="runs">
          <EvalRunWorkspace
            controller={controller}
            onDiagnose={hasCopilot() ? handleDiagnoseFailure : undefined}
          />
        </TabsContent>

        <TabsContent value="compare">
          <EvalCompareView
            controller={controller}
            loadRunResults={loadRunResults()}
          />
        </TabsContent>
      </Tabs>

      {/* Optional embedded Eval Copilot */}
      <Show when={copilotChat()}>
        {(chat) => (
          <>
            <ChatLauncher
              open={copilotOpen()}
              onOpen={() => setCopilotOpen(true)}
              label={`Open ${props.copilotTitle ?? "Eval Copilot"}`}
            />
            <ChatSidebar
              open={copilotOpen()}
              onClose={() => setCopilotOpen(false)}
              title={props.copilotTitle ?? "Eval Copilot"}
              onNewChat={() => {
                chat().reset();
                setCopilotDraft("");
              }}
            >
              <ChatPanel
                chat={chat()}
                variant="drawer"
                suggestions={[...(props.copilotSuggestions ?? DEFAULT_COPILOT_SUGGESTIONS)]}
                composer={{
                  value: copilotDraft(),
                  onInput: setCopilotDraft,
                  placeholder: "Ask Eval Copilot about datasets, scorers, or run failures…",
                }}
                onSend={(text, attachments) => {
                  setCopilotDraft("");
                  void chat().send(text, attachments);
                }}
              />
            </ChatSidebar>
          </>
        )}
      </Show>
    </div>
  );
}

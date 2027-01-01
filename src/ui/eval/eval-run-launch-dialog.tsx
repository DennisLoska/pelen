import {
  createEffect,
  createMemo,
  createSignal,
  createUniqueId,
  For,
  on,
  Show,
  type JSX,
} from "solid-js";
import type {
  EvalDataset,
  EvalScorerSpec,
  EvalStartRunRequest,
  EvalTargetDescriptor,
} from "../../eval/index.js";
import { cn } from "../cn.js";
import { Badge } from "../primitives/badge.js";
import { Button } from "../primitives/button.js";
import { Checkbox } from "../primitives/checkbox.js";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "../primitives/dialog.js";
import { Input } from "../primitives/input.js";
import { Label } from "../primitives/label.js";
import { Select, type SelectOption } from "../primitives/select.js";

/** Props for {@link EvalRunLaunchDialog}. */
export interface EvalRunLaunchDialogProps {
  /** Controlled open state of the modal dialog. */
  open: boolean;
  /** Called when the dialog opens or closes. */
  onOpenChange: (open: boolean) => void;
  /** Available evaluation datasets. */
  datasets: readonly EvalDataset[];
  /** Registered evaluation targets. */
  targets: readonly EvalTargetDescriptor[];
  /** Available evaluation scorers. */
  scorers: readonly EvalScorerSpec[];
  /** Preselected dataset ID when opening the dialog. */
  defaultDatasetId?: string;
  /** Preselected target ID when opening the dialog. */
  defaultTargetId?: string;
  /** Initial concurrency value (`1..16`). @default 4 */
  defaultConcurrency?: number;
  /** Invoked with the validated {@link EvalStartRunRequest} on launch. */
  onLaunch: (request: EvalStartRunRequest) => void | Promise<void>;
  /** Additional classes merged onto the dialog surface. */
  class?: string;
}

const MIN_CONCURRENCY = 1;
const MAX_CONCURRENCY = 16;
const DEFAULT_CONCURRENCY = 4;

function clampConcurrency(raw: string | number | undefined, fallback = DEFAULT_CONCURRENCY): number {
  const safeFallback = Number.isFinite(fallback) ? fallback : DEFAULT_CONCURRENCY;
  const num = typeof raw === "number" ? raw : Number.parseInt(String(raw ?? "").trim(), 10);
  if (!Number.isFinite(num)) {
    return Math.min(MAX_CONCURRENCY, Math.max(MIN_CONCURRENCY, Math.trunc(safeFallback)));
  }
  return Math.min(MAX_CONCURRENCY, Math.max(MIN_CONCURRENCY, Math.trunc(num)));
}

function defaultSelectedScorerIds(
  scorers: readonly EvalScorerSpec[],
  dataset: EvalDataset | undefined,
): string[] {
  const enabled = scorers.filter((s) => s.enabled);
  // Same rule as the engine: the dataset's enabled scorers, or every enabled one when it has none.
  const own = enabled.filter((s) => dataset?.scorerIds?.includes(s.id));
  const selected = own.length > 0 ? own : enabled.length > 0 ? enabled : scorers;
  return selected.map((s) => s.id);
}

/**
 * Modal dialog for configuring and launching an Eval Run.
 *
 * @example
 * ```tsx
 * import { createSignal, onMount } from "solid-js";
 * import type { EvalClient } from "@pelen/kit/eval";
 * import { createEvalLab, EvalRunLaunchDialog } from "@pelen/kit/ui";
 *
 * declare const client: EvalClient;
 *
 * export function LaunchRun() {
 *   const lab = createEvalLab({ client });
 *   const [open, setOpen] = createSignal(true);
 *   onMount(() => void lab.refresh());
 *   return (
 *     <EvalRunLaunchDialog
 *       open={open()}
 *       onOpenChange={setOpen}
 *       datasets={lab.datasets()}
 *       targets={lab.targets()}
 *       scorers={lab.scorers()}
 *       onLaunch={(request) => {
 *         void lab.launchRun(request);
 *       }}
 *     />
 *   );
 * }
 * ```
 */
export function EvalRunLaunchDialog(props: EvalRunLaunchDialogProps): JSX.Element {
  const concurrencyFieldId = createUniqueId();
  const labelFieldId = createUniqueId();

  const datasetOptions = createMemo<SelectOption[]>(() =>
    props.datasets.map((ds) => ({ value: ds.id, label: ds.name })),
  );

  const targetOptions = createMemo<SelectOption[]>(() =>
    props.targets.map((target) => ({ value: target.id, label: target.name })),
  );

  const resolveInitialDataset = (): string => {
    if (props.defaultDatasetId && props.datasets.some((d) => d.id === props.defaultDatasetId)) {
      return props.defaultDatasetId;
    }
    return props.datasets[0]?.id ?? "";
  };

  const resolveInitialTarget = (): string => {
    if (props.defaultTargetId && props.targets.some((t) => t.id === props.defaultTargetId)) {
      return props.defaultTargetId;
    }
    return props.targets[0]?.id ?? "";
  };

  const [datasetId, setDatasetId] = createSignal(resolveInitialDataset());
  const [targetId, setTargetId] = createSignal(resolveInitialTarget());
  const defaultScorers = (): string[] =>
    defaultSelectedScorerIds(
      props.scorers,
      props.datasets.find((d) => d.id === datasetId()),
    );
  const [selectedScorerIds, setSelectedScorerIds] = createSignal<string[]>(
    defaultScorers(),
  );
  let initializedForOpen = props.open && props.scorers.length > 0;
  const [concurrencyText, setConcurrencyText] = createSignal<string>(
    String(clampConcurrency(props.defaultConcurrency)),
  );
  const [label, setLabel] = createSignal("");
  const [launching, setLaunching] = createSignal(false);
  const [launchError, setLaunchError] = createSignal<string | undefined>(undefined);

  const selectDataset = (id: string): void => {
    if (id === datasetId()) return;
    setDatasetId(id);
    setSelectedScorerIds(defaultScorers());
  };

  createEffect(
    on(
      () => props.open,
      (isOpen) => {
        if (!isOpen) {
          initializedForOpen = false;
          return;
        }
        setDatasetId(resolveInitialDataset());
        setTargetId(resolveInitialTarget());
        setSelectedScorerIds(defaultScorers());
        initializedForOpen = props.scorers.length > 0;
        setConcurrencyText(String(clampConcurrency(props.defaultConcurrency)));
        setLabel("");
        setLaunchError(undefined);
      },
      { defer: true },
    ),
  );

  createEffect(
    on(
      () => [props.datasets, props.targets, props.scorers] as const,
      ([datasets, targets, scorers]) => {
        if (!props.open) return;
        if (datasetId().length === 0 || !datasets.some((d) => d.id === datasetId())) {
          selectDataset(resolveInitialDataset());
        }
        if (targetId().length === 0 || !targets.some((t) => t.id === targetId())) {
          setTargetId(resolveInitialTarget());
        }
        if (!initializedForOpen && scorers.length > 0) {
          setSelectedScorerIds(defaultScorers());
          initializedForOpen = true;
        } else {
          const validIds = new Set(scorers.map((s) => s.id));
          setSelectedScorerIds((prev) => {
            const next = prev.filter((id) => validIds.has(id));
            return next.length === prev.length ? prev : next;
          });
        }
      },
      { defer: true },
    ),
  );

  const toggleScorer = (scorerId: string, checked: boolean): void => {
    initializedForOpen = true;
    setSelectedScorerIds((prev) => {
      if (checked) {
        return prev.includes(scorerId) ? prev : [...prev, scorerId];
      }
      return prev.filter((id) => id !== scorerId);
    });
  };

  const selectAllScorers = (): void => {
    initializedForOpen = true;
    setSelectedScorerIds(props.scorers.map((s) => s.id));
  };

  const clearScorers = (): void => {
    initializedForOpen = true;
    setSelectedScorerIds([]);
  };

  const canSubmit = createMemo(
    () =>
      !launching() &&
      datasetId().length > 0 &&
      targetId().length > 0 &&
      selectedScorerIds().length > 0,
  );

  const handleSubmit = async (event: SubmitEvent): Promise<void> => {
    event.preventDefault();
    if (!canSubmit()) return;

    const clampedConcurrency = clampConcurrency(concurrencyText(), props.defaultConcurrency);
    const trimmedLabel = label().trim();

    const payload: EvalStartRunRequest = {
      datasetId: datasetId(),
      targetId: targetId(),
      scorerIds: [...selectedScorerIds()],
      config: {
        concurrency: clampedConcurrency,
      },
      ...(trimmedLabel.length > 0 ? { label: trimmedLabel } : {}),
    };

    setLaunching(true);
    setLaunchError(undefined);

    try {
      await props.onLaunch(payload);
      props.onOpenChange(false);
    } catch (err) {
      setLaunchError(
        err instanceof Error && err.message.trim().length > 0
          ? err.message
          : "Failed to launch evaluation run.",
      );
    } finally {
      setLaunching(false);
    }
  };

  return (
    <Dialog open={props.open} onOpenChange={props.onOpenChange}>
      <DialogContent class={cn("max-w-2xl", props.class)}>
        <DialogHeader>
          <DialogTitle>Launch Evaluation Run</DialogTitle>
          <DialogDescription>
            Choose a dataset snapshot, target configuration, and scorer suite to execute.
          </DialogDescription>
        </DialogHeader>

        <form
          noValidate
          onSubmit={(e) => {
            void handleSubmit(e);
          }}
          class="mt-4 flex flex-col gap-4"
        >
          <div class="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Select
              label="Dataset"
              options={datasetOptions()}
              value={datasetId()}
              disabled={launching() || props.datasets.length === 0}
              onChange={selectDataset}
              placeholder="No datasets available"
            />

            <Select
              label="Target"
              options={targetOptions()}
              value={targetId()}
              disabled={launching() || props.targets.length === 0}
              onChange={setTargetId}
              placeholder="No targets available"
            />
          </div>

          <fieldset class="flex flex-col gap-2">
            <legend class="text-sm font-medium text-foreground">Scorers</legend>
            <Show
              when={props.scorers.length > 0}
              fallback={
                <p class="text-xs text-muted-foreground">No evaluation scorers configured.</p>
              }
            >
              <div class="flex flex-wrap items-center justify-between gap-2">
                <span aria-live="polite" class="text-xs text-muted-foreground tabular-nums">
                  {`${selectedScorerIds().length} of ${props.scorers.length} selected`}
                </span>
                <div class="flex items-center gap-1">
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    disabled={launching() || selectedScorerIds().length === props.scorers.length}
                    onClick={selectAllScorers}
                  >
                    Select all
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    disabled={launching() || selectedScorerIds().length === 0}
                    onClick={clearScorers}
                  >
                    Clear
                  </Button>
                </div>
              </div>
              <div
                data-eval-launch-scorers
                class="grid max-h-64 grid-cols-1 gap-2 overflow-y-auto rounded-lg border border-border bg-muted/30 p-3 sm:grid-cols-2"
              >
                <For each={props.scorers}>
                  {(scorer) => {
                    const checked = () => selectedScorerIds().includes(scorer.id);
                    return (
                      <div class="flex min-w-0 flex-col gap-1.5 rounded-md border border-border/60 bg-background/60 p-2">
                        <Checkbox
                          checked={checked()}
                          disabled={launching()}
                          onChange={(next) => toggleScorer(scorer.id, next)}
                          label={scorer.name}
                          class="min-w-0"
                        />
                        <div class="flex min-w-0 flex-wrap items-center gap-1 pl-6">
                          <Badge variant="outline" class="font-mono text-[10px]">
                            {scorer.kind}
                          </Badge>
                          <Show when={scorer.hardFail}>
                            <Badge variant="destructive" class="text-[10px]">
                              Hard fail
                            </Badge>
                          </Show>
                        </div>
                      </div>
                    );
                  }}
                </For>
              </div>
              <Show when={selectedScorerIds().length === 0}>
                <p class="text-xs font-medium text-destructive">
                  Select at least one scorer to launch a run.
                </p>
              </Show>
            </Show>
          </fieldset>

          <div class="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div class="flex flex-col gap-1.5">
              <Label for={concurrencyFieldId}>Concurrency (1–16)</Label>
              <Input
                id={concurrencyFieldId}
                type="number"
                min={MIN_CONCURRENCY}
                max={MAX_CONCURRENCY}
                step={1}
                disabled={launching()}
                value={concurrencyText()}
                onInput={(e) => setConcurrencyText(e.currentTarget.value)}
                class="font-mono tabular-nums"
              />
            </div>

            <div class="flex flex-col gap-1.5">
              <Label for={labelFieldId}>Run label</Label>
              <Input
                id={labelFieldId}
                type="text"
                placeholder="e.g. Prompt v2 regression check"
                disabled={launching()}
                value={label()}
                onInput={(e) => setLabel(e.currentTarget.value)}
              />
            </div>
          </div>

          <Show when={launchError()}>
            {(msg) => (
              <p role="alert" class="text-xs font-medium text-destructive">
                {msg()}
              </p>
            )}
          </Show>

          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              disabled={launching()}
              onClick={() => props.onOpenChange(false)}
            >
              Cancel
            </Button>
            <Button type="submit" loading={launching()} disabled={!canSubmit()}>
              Launch run
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

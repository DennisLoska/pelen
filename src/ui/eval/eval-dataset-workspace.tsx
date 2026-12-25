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
import type { EvalCase, EvalDataset, EvalModality } from "../../eval/index.js";
import { cn } from "../cn.js";
import { DataTable, type DataTableColumn } from "../data/data-table.js";
import {
  IconDatabase,
  IconDownload,
  IconPlus,
  IconSearch,
  IconSparkles,
  IconTrash,
  IconUpload,
} from "../icons.js";
import { Badge } from "../primitives/badge.js";
import { Button } from "../primitives/button.js";
import { Card, CardContent, CardHeader, CardTitle } from "../primitives/card.js";
import { EmptyState } from "../primitives/empty-state.js";
import { Label } from "../primitives/label.js";
import { Select, type SelectOption } from "../primitives/select.js";
import type { EvalLabController } from "./create-eval-lab.js";
import {
  AddEvalCaseDialog,
  CreateDatasetDialog,
  ImportJsonlDialog,
} from "./eval-dataset-dialogs.js";

/** Props for {@link EvalDatasetWorkspace}. */
export interface EvalDatasetWorkspaceProps {
  /** Reactive Evaluation Lab controller managing datasets and cases. */
  controller: EvalLabController;
  /** Optional callback to open Eval Copilot for AI-assisted dataset curation. */
  onOpenCopilot?: (dataset?: EvalDataset) => void;
  /** Additional classes merged onto the root container. */
  class?: string;
}

const ALL_FILTER_OPTION = "__pelen_all__";

const ALL_MODALITIES: readonly EvalModality[] = [
  "text",
  "image",
  "audio",
  "video",
  "transition",
  "json",
  "trace",
];

const MODALITY_OPTIONS: SelectOption[] = [
  { value: ALL_FILTER_OPTION, label: "All modalities" },
  ...ALL_MODALITIES.map((mod) => ({ value: mod, label: mod })),
];

function extractCaseModalities(item: EvalCase): EvalModality[] {
  const set = new Set<EvalModality>();
  for (const artifact of item.input.artifacts ?? []) {
    set.add(artifact.kind);
  }
  for (const artifact of item.expected?.artifacts ?? []) {
    set.add(artifact.kind);
  }
  if (item.expected?.json !== undefined) {
    set.add("json");
  }
  if (
    item.input.prompt ||
    (item.input.messages && item.input.messages.length > 0) ||
    item.expected?.text ||
    set.size === 0
  ) {
    set.add("text");
  }
  return Array.from(set);
}

function triggerJsonlDownload(filename: string, content: string): void {
  if (
    typeof document === "undefined" ||
    typeof Blob === "undefined" ||
    typeof URL === "undefined" ||
    typeof URL.createObjectURL !== "function"
  ) {
    return;
  }
  try {
    const blob = new Blob([content], { type: "application/x-ndjson;charset=utf-8" });
    const href = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = href;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(href), 1000);
  } catch {
    // Non-browser or constrained test environment; export result is still surfaced inline.
  }
}

/**
 * Eval Dataset catalog, tag/modality/search filtering, sortable Eval Case table, JSONL import/export, and AI curation trigger.
 *
 * @example
 * ```tsx
 * import { onMount } from "solid-js";
 * import type { EvalClient } from "@pelen/kit/eval";
 * import { createEvalLab, EvalDatasetWorkspace } from "@pelen/kit/ui";
 *
 * declare const client: EvalClient;
 *
 * export function DatasetsPanel() {
 *   const lab = createEvalLab({ client, initialTab: "datasets" });
 *   onMount(() => void lab.refresh());
 *   return (
 *     <EvalDatasetWorkspace
 *       controller={lab}
 *       onOpenCopilot={(dataset) => console.log("curate", dataset?.id)}
 *     />
 *   );
 * }
 * ```
 */
export function EvalDatasetWorkspace(props: EvalDatasetWorkspaceProps): JSX.Element {
  const searchInputId = createUniqueId();

  const [searchQuery, setSearchQuery] = createSignal("");
  const [tagFilter, setTagFilter] = createSignal("");
  const [modalityFilter, setModalityFilter] = createSignal("");

  const [createDatasetOpen, setCreateDatasetOpen] = createSignal(false);
  const [addCaseOpen, setAddCaseOpen] = createSignal(false);
  const [importOpen, setImportOpen] = createSignal(false);
  const [exportNotice, setExportNotice] = createSignal<string | undefined>(undefined);
  const [exporting, setExporting] = createSignal(false);

  const activeDataset = createMemo<EvalDataset | undefined>(() => {
    const id = props.controller.selectedDatasetId();
    if (!id) return undefined;
    return props.controller.datasets().find((d) => d.id === id);
  });

  createEffect(
    on(
      () => props.controller.selectedDatasetId(),
      () => {
        setTagFilter("");
        setModalityFilter("");
        setSearchQuery("");
        setExportNotice(undefined);
      },
      { defer: true },
    ),
  );

  const availableTags = createMemo<string[]>(() => {
    const set = new Set<string>();
    for (const item of props.controller.cases()) {
      for (const tag of item.tags ?? []) {
        set.add(tag);
      }
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  });

  const tagOptions = createMemo<SelectOption[]>(() => [
    { value: ALL_FILTER_OPTION, label: "All tags" },
    ...availableTags().map((tag) => ({ value: tag, label: tag })),
  ]);

  createEffect(() => {
    const currentTag = tagFilter();
    if (currentTag && !availableTags().includes(currentTag)) {
      setTagFilter("");
    }
  });

  const filteredCases = createMemo<EvalCase[]>(() => {
    const query = searchQuery().trim().toLowerCase();
    const tag = tagFilter();
    const modality = modalityFilter();

    return props.controller.cases().filter((item) => {
      if (tag && !(item.tags ?? []).includes(tag)) {
        return false;
      }
      if (modality && !extractCaseModalities(item).includes(modality as EvalModality)) {
        return false;
      }
      if (query.length > 0) {
        const haystack = [
          item.id,
          item.externalId ?? "",
          item.input.prompt ?? "",
          item.expected?.text ?? "",
          item.expected?.label ?? "",
          item.expected?.rubric ?? "",
          ...(item.tags ?? []),
          ...(item.input.artifacts ?? []).map((a) => `${a.kind} ${a.label ?? ""}`),
        ]
          .join(" ")
          .toLowerCase();
        if (!haystack.includes(query)) {
          return false;
        }
      }
      return true;
    });
  });

  const handleExportJsonl = async (): Promise<void> => {
    const dataset = activeDataset();
    if (!dataset || exporting()) return;
    setExporting(true);
    setExportNotice(undefined);
    try {
      const content = await props.controller.exportJsonl(dataset.id);
      if (content !== undefined) {
        const lineCount = content
          .split(/\r?\n/)
          .filter((line) => line.trim().length > 0).length;
        triggerJsonlDownload(`${dataset.id}-v${dataset.revision}.jsonl`, content);
        setExportNotice(
          `Exported ${lineCount} ${lineCount === 1 ? "case" : "cases"} from ${dataset.name}.`,
        );
      }
    } finally {
      setExporting(false);
    }
  };

  const columns: readonly DataTableColumn<EvalCase>[] = [
    {
      key: "id",
      header: "Case",
      sortable: true,
      width: "130px",
      accessor: (row) => row.externalId ?? row.id,
      cell: (row) => (
        <span class="whitespace-nowrap font-mono text-xs font-medium text-foreground">
          {row.externalId ?? row.id}
        </span>
      ),
    },
    {
      key: "prompt",
      header: "Prompt & Reference",
      sortable: true,
      accessor: (row) => row.input.prompt ?? "",
      cell: (row) => (
        <div class="flex max-w-md flex-col gap-1">
          <p class="line-clamp-2 text-xs font-medium text-foreground">
            {row.input.prompt ?? "(Structured input)"}
          </p>
          <Show when={row.expected?.text || row.expected?.label}>
            <p class="line-clamp-1 text-[11px] text-muted-foreground">
              {row.expected?.text ?? `Expected label: ${row.expected?.label}`}
            </p>
          </Show>
        </div>
      ),
    },
    {
      key: "modalities",
      header: "Modalities",
      accessor: (row) => extractCaseModalities(row).join(", "),
      cell: (row) => (
        <div class="flex flex-wrap gap-1">
          <For each={extractCaseModalities(row)}>
            {(mod) => (
              <Badge variant="secondary" class="font-mono text-[10px]">
                {mod}
              </Badge>
            )}
          </For>
        </div>
      ),
    },
    {
      key: "tags",
      header: "Tags",
      accessor: (row) => (row.tags ?? []).join(", "),
      cell: (row) => (
        <div class="flex flex-wrap gap-1">
          <For each={row.tags ?? []}>
            {(tag) => (
              <Badge variant="outline" class="text-[10px]">
                {tag}
              </Badge>
            )}
          </For>
        </div>
      ),
    },
    {
      key: "actions",
      header: "",
      align: "right",
      width: "56px",
      cell: (row) => (
        <Button
          variant="ghost"
          size="sm"
          touchTarget="compact"
          aria-label={`Delete case ${row.externalId ?? row.id}`}
          onClick={() => void props.controller.deleteCase(row.datasetId, row.id)}
          class="h-7 w-7 p-0 text-muted-foreground hover:text-destructive"
        >
          <IconTrash size={14} />
        </Button>
      ),
    },
  ];

  return (
    <div class={cn("@container", props.class)}>
      <div data-eval-dataset-grid class="grid grid-cols-1 items-start gap-4 @5xl:grid-cols-12">
        {/* Dataset selector column */}
        <Card class="flex flex-col @5xl:col-span-4">
          <CardHeader class="flex flex-row items-center justify-between gap-2 p-4 pb-2">
            <div class="flex items-center gap-2">
              <IconDatabase size={16} class="text-muted-foreground" />
              <CardTitle class="text-sm">Datasets</CardTitle>
            </div>
            <Button
              variant="outline"
              size="sm"
              onClick={() => setCreateDatasetOpen(true)}
            >
              <IconPlus size={14} />
              <span>New dataset</span>
            </Button>
          </CardHeader>

          <CardContent class="flex max-h-[32rem] flex-col gap-2 overflow-y-auto p-4 pt-2">
            <Show
              when={props.controller.datasets().length > 0}
              fallback={
                <EmptyState
                  title="No datasets yet"
                  description="Create a dataset to collect evaluation prompts, expected outputs, and multimodal artifacts."
                  action={
                    <Button size="sm" onClick={() => setCreateDatasetOpen(true)}>
                      New dataset
                    </Button>
                  }
                />
              }
            >
              <For each={props.controller.datasets()}>
                {(dataset) => {
                  const isSelected = () => activeDataset()?.id === dataset.id;
                  const count = () =>
                    dataset.caseCount ??
                    (props.controller.selectedDatasetId() === dataset.id
                      ? props.controller.cases().length
                      : 0);

                  return (
                    <button
                      type="button"
                      aria-current={isSelected() ? "true" : undefined}
                      onClick={() => void props.controller.selectDataset(dataset.id)}
                      class={cn(
                        "flex w-full cursor-pointer flex-col gap-1.5 rounded-lg border p-3 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                        isSelected()
                          ? "border-primary bg-primary/10 text-foreground"
                          : "border-border/80 bg-background text-foreground hover:bg-accent/50",
                      )}
                    >
                      <div class="flex items-start justify-between gap-2">
                        <span class="truncate text-sm font-semibold text-foreground">
                          {dataset.name}
                        </span>
                        {" "}
                        <div class="flex shrink-0 items-center gap-1">
                          <Badge variant="outline" class="font-mono text-[10px]">
                            {`v${dataset.revision}`}
                          </Badge>
                          {" "}
                          <Badge variant="secondary" class="font-mono text-[10px] tabular-nums">
                            {`${count()} ${count() === 1 ? "case" : "cases"}`}
                          </Badge>
                        </div>
                      </div>
                      {" "}

                      <Show when={dataset.description}>
                        <p class="line-clamp-2 text-xs text-muted-foreground">
                          {dataset.description}
                        </p>
                      </Show>

                      <Show
                        when={
                          Boolean(dataset.baselineRunId) ||
                          (dataset.tags && dataset.tags.length > 0)
                        }
                      >
                        <div class="flex flex-wrap items-center gap-1 pt-0.5">
                          <Show when={dataset.baselineRunId}>
                            <Badge variant="info" class="text-[10px]">
                              Baseline pinned
                            </Badge>
                          </Show>
                          <For each={dataset.tags ?? []}>
                            {(tag) => (
                              <Badge variant="outline" class="text-[10px]">
                                {tag}
                              </Badge>
                            )}
                          </For>
                        </div>
                      </Show>
                    </button>
                  );
                }}
              </For>
            </Show>
          </CardContent>
        </Card>

        {/* Active dataset cases & actions */}
        <div class="flex min-w-0 flex-col gap-4 @5xl:col-span-8">
          <Show
            when={activeDataset()}
            fallback={
              <EmptyState
                title="Select a dataset"
                description="Choose a dataset from the catalog to browse, filter, import, or curate eval cases."
              />
            }
          >
            {(dataset) => (
              <>
                <Card>
                  <CardContent class="flex flex-col gap-3 p-4">
                    <div class="flex flex-wrap items-start justify-between gap-3">
                      <div class="flex min-w-0 flex-col gap-1">
                        <div class="flex flex-wrap items-center gap-2">
                          <h3 class="text-sm font-semibold text-foreground">Cases</h3>
                          <Badge variant="outline" class="font-mono text-[11px]">
                            {dataset().id}
                          </Badge>
                          <Badge variant="outline" class="font-mono text-[11px]">
                            {`rev ${dataset().revision}`}
                          </Badge>
                          <Badge variant="secondary" class="font-mono text-[11px] tabular-nums">
                            {`${filteredCases().length} / ${props.controller.cases().length} shown`}
                          </Badge>
                        </div>
                        <Show when={dataset().description}>
                          <p class="text-xs text-muted-foreground">{dataset().description}</p>
                        </Show>
                      </div>

                      <div class="flex flex-wrap items-center gap-2">
                        <Button size="sm" onClick={() => setAddCaseOpen(true)}>
                          <IconPlus size={14} />
                          <span>Add Case</span>
                        </Button>
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() => setImportOpen(true)}
                        >
                          <IconUpload size={14} />
                          <span>Import JSONL</span>
                        </Button>
                        <Button
                          variant="outline"
                          size="sm"
                          loading={exporting()}
                          onClick={() => void handleExportJsonl()}
                        >
                          <IconDownload size={14} />
                          <span>Export JSONL</span>
                        </Button>
                        <Show when={props.onOpenCopilot}>
                          <Button
                            variant="secondary"
                            size="sm"
                            onClick={() => props.onOpenCopilot?.(dataset())}
                          >
                            <IconSparkles size={14} />
                            <span>Curate with AI</span>
                          </Button>
                        </Show>
                      </div>
                    </div>

                    {/* Filter bar */}
                    <div class="grid grid-cols-1 gap-3 border-t border-border/70 pt-3 sm:grid-cols-12">
                      <div class="flex flex-col gap-1 sm:col-span-6">
                        <Label for={searchInputId} class="text-xs text-muted-foreground">
                          Search cases
                        </Label>
                        <div class="relative">
                          <IconSearch
                            size={14}
                            class="pointer-events-none absolute top-1/2 left-2.5 -translate-y-1/2 text-muted-foreground"
                          />
                          <input
                            id={searchInputId}
                            type="search"
                            value={searchQuery()}
                            placeholder="Filter prompts, expected text, tags…"
                            onInput={(e) => setSearchQuery(e.currentTarget.value)}
                            class="flex h-9 w-full rounded-md border border-input bg-background py-1 pr-3 pl-8 text-sm text-foreground shadow-sm transition-colors placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                          />
                        </div>
                      </div>

                      <Select
                        label="Tag"
                        labelClass="text-xs text-muted-foreground"
                        options={tagOptions()}
                        value={tagFilter() || ALL_FILTER_OPTION}
                        onChange={(next) => setTagFilter(next === ALL_FILTER_OPTION ? "" : next)}
                        class="gap-1 sm:col-span-3"
                      />

                      <Select
                        label="Modality"
                        labelClass="text-xs text-muted-foreground"
                        options={MODALITY_OPTIONS}
                        value={modalityFilter() || ALL_FILTER_OPTION}
                        onChange={(next) => setModalityFilter(next === ALL_FILTER_OPTION ? "" : next)}
                        class="gap-1 sm:col-span-3"
                      />
                    </div>

                    <Show when={exportNotice()}>
                      {(notice) => (
                        <p role="status" class="text-xs font-medium text-success">
                          {notice()}
                        </p>
                      )}
                    </Show>
                  </CardContent>
                </Card>

                <Show
                  when={filteredCases().length > 0}
                  fallback={
                    <EmptyState
                      title="No matching cases"
                      description="Adjust your search, tag, or modality filters, or add new eval cases to this dataset."
                      action={
                        <Button size="sm" onClick={() => setAddCaseOpen(true)}>
                          Add Case
                        </Button>
                      }
                    />
                  }
                >
                  <div data-eval-cases-view="cards" class="flex flex-col gap-2.5 sm:hidden">
                    <For each={filteredCases()}>
                      {(row) => (
                        <Card class="flex flex-col gap-2 p-3">
                          <div class="flex items-center justify-between gap-2">
                            <span
                              title={row.externalId ?? row.id}
                              class="min-w-0 truncate whitespace-nowrap font-mono text-xs font-medium text-foreground"
                            >
                              {row.externalId ?? row.id}
                            </span>
                            <Button
                              variant="ghost"
                              size="sm"
                              touchTarget="compact"
                              aria-label={`Delete case ${row.externalId ?? row.id}`}
                              onClick={() => void props.controller.deleteCase(row.datasetId, row.id)}
                              class="h-7 w-7 shrink-0 p-0 text-muted-foreground hover:text-destructive"
                            >
                              <IconTrash size={14} />
                            </Button>
                          </div>

                          <div class="flex flex-col gap-1">
                            <p class="break-words text-xs font-medium text-foreground">
                              {row.input.prompt ?? "(Structured input)"}
                            </p>
                            <Show when={row.expected?.text || row.expected?.label}>
                              <p class="break-words text-[11px] text-muted-foreground">
                                {row.expected?.text ?? `Expected label: ${row.expected?.label}`}
                              </p>
                            </Show>
                          </div>

                          <div class="flex flex-wrap items-center gap-1">
                            <For each={extractCaseModalities(row)}>
                              {(mod) => (
                                <Badge variant="secondary" class="font-mono text-[10px]">
                                  {mod}
                                </Badge>
                              )}
                            </For>
                            <For each={row.tags ?? []}>
                              {(tag) => (
                                <Badge variant="outline" class="text-[10px]">
                                  {tag}
                                </Badge>
                              )}
                            </For>
                          </div>
                        </Card>
                      )}
                    </For>
                  </div>

                  <div class="hidden sm:block">
                    <DataTable
                      rows={filteredCases()}
                      columns={columns}
                      getRowId={(row) => row.id}
                    />
                  </div>
                </Show>
              </>
            )}
          </Show>
        </div>
      </div>

      <CreateDatasetDialog
        open={createDatasetOpen()}
        onOpenChange={setCreateDatasetOpen}
        onSubmit={(input) => props.controller.createDataset(input)}
        getControllerError={() => props.controller.error()}
      />

      <AddEvalCaseDialog
        open={addCaseOpen()}
        onOpenChange={setAddCaseOpen}
        dataset={activeDataset()}
        onSubmit={(datasetId, drafts) => props.controller.upsertCases(datasetId, drafts)}
        getControllerError={() => props.controller.error()}
      />

      <ImportJsonlDialog
        open={importOpen()}
        onOpenChange={setImportOpen}
        dataset={activeDataset()}
        onSubmit={(datasetId, jsonl) => props.controller.importJsonl(datasetId, jsonl)}
        getControllerError={() => props.controller.error()}
      />
    </div>
  );
}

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
  EvalCase,
  EvalCaseDraft,
  EvalDataset,
  EvalModality,
} from "../../eval/index.js";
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
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "../primitives/dialog.js";
import { EmptyState } from "../primitives/empty-state.js";
import { Input } from "../primitives/input.js";
import { Label } from "../primitives/label.js";
import { Textarea } from "../primitives/textarea.js";
import type { EvalLabController } from "./create-eval-lab.js";

/** Props for {@link EvalDatasetWorkspace}. */
export interface EvalDatasetWorkspaceProps {
  /** Reactive Evaluation Lab controller managing datasets and cases. */
  controller: EvalLabController;
  /** Optional callback to open Eval Copilot for AI-assisted dataset curation. */
  onOpenCopilot?: (dataset?: EvalDataset) => void;
  /** Additional classes merged onto the root container. */
  class?: string;
}

const ALL_MODALITIES: readonly EvalModality[] = [
  "text",
  "image",
  "audio",
  "video",
  "transition",
  "json",
  "trace",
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

function parseCommaTags(raw: string): string[] | undefined {
  const tags = raw
    .split(",")
    .map((entry) => entry.trim())
    .filter((entry) => entry.length > 0);
  return tags.length > 0 ? Array.from(new Set(tags)) : undefined;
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
    URL.revokeObjectURL(href);
  } catch {
    // Non-browser or constrained test environment; export result is still surfaced inline.
  }
}

/** Dataset catalog, tag/modality/search filtering, sortable case table, JSONL import/export, and AI curation trigger. */
export function EvalDatasetWorkspace(props: EvalDatasetWorkspaceProps): JSX.Element {
  const searchInputId = createUniqueId();
  const tagSelectId = createUniqueId();
  const modalitySelectId = createUniqueId();

  const dsNameId = createUniqueId();
  const dsDescId = createUniqueId();
  const dsTagsId = createUniqueId();

  const caseExternalIdFieldId = createUniqueId();
  const casePromptFieldId = createUniqueId();
  const caseExpectedFieldId = createUniqueId();
  const caseLabelFieldId = createUniqueId();
  const caseRubricFieldId = createUniqueId();
  const caseTagsFieldId = createUniqueId();

  const jsonlTextareaId = createUniqueId();

  const [searchQuery, setSearchQuery] = createSignal("");
  const [tagFilter, setTagFilter] = createSignal("");
  const [modalityFilter, setModalityFilter] = createSignal("");

  const [createDatasetOpen, setCreateDatasetOpen] = createSignal(false);
  const [newDatasetName, setNewDatasetName] = createSignal("");
  const [newDatasetDesc, setNewDatasetDesc] = createSignal("");
  const [newDatasetTags, setNewDatasetTags] = createSignal("");
  const [savingDataset, setSavingDataset] = createSignal(false);

  const [addCaseOpen, setAddCaseOpen] = createSignal(false);
  const [caseExternalId, setCaseExternalId] = createSignal("");
  const [casePrompt, setCasePrompt] = createSignal("");
  const [caseExpectedText, setCaseExpectedText] = createSignal("");
  const [caseExpectedLabel, setCaseExpectedLabel] = createSignal("");
  const [caseRubric, setCaseRubric] = createSignal("");
  const [caseTagsText, setCaseTagsText] = createSignal("");
  const [savingCase, setSavingCase] = createSignal(false);

  const [importOpen, setImportOpen] = createSignal(false);
  const [jsonlInput, setJsonlInput] = createSignal("");
  const [importing, setImporting] = createSignal(false);
  const [exportNotice, setExportNotice] = createSignal<string | undefined>(undefined);
  const [exporting, setExporting] = createSignal(false);

  const activeDataset = createMemo<EvalDataset | undefined>(() => {
    const id = props.controller.selectedDatasetId();
    const list = props.controller.datasets();
    return list.find((d) => d.id === id) ?? list[0];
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

  const handleCreateDataset = async (event: SubmitEvent): Promise<void> => {
    event.preventDefault();
    const name = newDatasetName().trim();
    if (!name || savingDataset()) return;
    setSavingDataset(true);
    try {
      const created = await props.controller.createDataset({
        name,
        ...(newDatasetDesc().trim() ? { description: newDatasetDesc().trim() } : {}),
        ...(parseCommaTags(newDatasetTags()) ? { tags: parseCommaTags(newDatasetTags()) } : {}),
      });
      if (created) {
        setNewDatasetName("");
        setNewDatasetDesc("");
        setNewDatasetTags("");
        setCreateDatasetOpen(false);
      }
    } finally {
      setSavingDataset(false);
    }
  };

  const handleAddCase = async (event: SubmitEvent): Promise<void> => {
    event.preventDefault();
    const dataset = activeDataset();
    const prompt = casePrompt().trim();
    if (!dataset || !prompt || savingCase()) return;

    const expectedText = caseExpectedText().trim();
    const expectedLabel = caseExpectedLabel().trim();
    const rubric = caseRubric().trim();
    const hasExpected = expectedText.length > 0 || expectedLabel.length > 0 || rubric.length > 0;
    const tags = parseCommaTags(caseTagsText());
    const externalId = caseExternalId().trim();

    const draft: EvalCaseDraft = {
      ...(externalId ? { externalId } : {}),
      input: { prompt },
      ...(hasExpected
        ? {
            expected: {
              ...(expectedText ? { text: expectedText } : {}),
              ...(expectedLabel ? { label: expectedLabel } : {}),
              ...(rubric ? { rubric } : {}),
            },
          }
        : {}),
      ...(tags ? { tags } : {}),
    };

    setSavingCase(true);
    try {
      const saved = await props.controller.upsertCases(dataset.id, [draft]);
      if (saved) {
        setCaseExternalId("");
        setCasePrompt("");
        setCaseExpectedText("");
        setCaseExpectedLabel("");
        setCaseRubric("");
        setCaseTagsText("");
        setAddCaseOpen(false);
      }
    } finally {
      setSavingCase(false);
    }
  };

  const handleImportJsonl = async (event: SubmitEvent): Promise<void> => {
    event.preventDefault();
    const dataset = activeDataset();
    const payload = jsonlInput();
    if (!dataset || payload.trim().length === 0 || importing()) return;
    setImporting(true);
    try {
      const result = await props.controller.importJsonl(dataset.id, payload);
      if (result) {
        setJsonlInput("");
        setImportOpen(false);
      }
    } finally {
      setImporting(false);
    }
  };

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
        <span class="font-mono text-xs font-medium text-foreground">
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
    <div class={cn("grid grid-cols-1 gap-4 lg:grid-cols-12", props.class)}>
      {/* Dataset selector column */}
      <Card class="flex flex-col lg:col-span-4">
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

        <CardContent class="flex flex-col gap-2 p-4 pt-2">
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
      <div class="flex flex-col gap-4 lg:col-span-8">
        <Show
          when={activeDataset()}
          fallback={
            <EmptyState
              title="Select a dataset"
              description="Choose a dataset from the catalog to browse, filter, import, or curate evaluation cases."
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

                    <div class="flex flex-col gap-1 sm:col-span-3">
                      <Label for={tagSelectId} class="text-xs text-muted-foreground">
                        Tag
                      </Label>
                      <select
                        id={tagSelectId}
                        value={tagFilter()}
                        onChange={(e) => setTagFilter(e.currentTarget.value)}
                        class="flex h-9 w-full cursor-pointer rounded-md border border-input bg-background px-2.5 py-1 text-sm text-foreground shadow-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                      >
                        <option value="">All tags</option>
                        <For each={availableTags()}>
                          {(tag) => <option value={tag}>{tag}</option>}
                        </For>
                      </select>
                    </div>

                    <div class="flex flex-col gap-1 sm:col-span-3">
                      <Label for={modalitySelectId} class="text-xs text-muted-foreground">
                        Modality
                      </Label>
                      <select
                        id={modalitySelectId}
                        value={modalityFilter()}
                        onChange={(e) => setModalityFilter(e.currentTarget.value)}
                        class="flex h-9 w-full cursor-pointer rounded-md border border-input bg-background px-2.5 py-1 text-sm text-foreground shadow-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                      >
                        <option value="">All modalities</option>
                        <For each={ALL_MODALITIES}>
                          {(mod) => <option value={mod}>{mod}</option>}
                        </For>
                      </select>
                    </div>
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

              <DataTable
                rows={filteredCases()}
                columns={columns}
                getRowId={(row) => row.id}
                emptyState={
                  <EmptyState
                    title="No matching cases"
                    description="Adjust your search, tag, or modality filters, or add new cases to this dataset."
                    action={
                      <Button size="sm" onClick={() => setAddCaseOpen(true)}>
                        Add Case
                      </Button>
                    }
                  />
                }
              />
            </>
          )}
        </Show>
      </div>

      {/* Create Dataset Dialog */}
      <Dialog open={createDatasetOpen()} onOpenChange={setCreateDatasetOpen}>
        <DialogContent class="max-w-md">
          <DialogHeader>
            <DialogTitle>Create Dataset</DialogTitle>
            <DialogDescription>
              Create a versioned evaluation dataset to group test cases and track baselines.
            </DialogDescription>
          </DialogHeader>
          <form
            onSubmit={(e) => void handleCreateDataset(e)}
            class="mt-4 flex flex-col gap-3"
          >
            <div class="flex flex-col gap-1.5">
              <Label for={dsNameId}>Dataset name</Label>
              <Input
                id={dsNameId}
                required
                placeholder="e.g. Support Guardrails"
                value={newDatasetName()}
                onInput={(e) => setNewDatasetName(e.currentTarget.value)}
              />
            </div>
            <div class="flex flex-col gap-1.5">
              <Label for={dsDescId}>Description</Label>
              <Textarea
                id={dsDescId}
                rows={2}
                placeholder="What behaviors or modalities does this dataset verify?"
                value={newDatasetDesc()}
                onInput={(e) => setNewDatasetDesc(e.currentTarget.value)}
              />
            </div>
            <div class="flex flex-col gap-1.5">
              <Label for={dsTagsId}>Tags (comma-separated)</Label>
              <Input
                id={dsTagsId}
                placeholder="guardrails, multimodal"
                value={newDatasetTags()}
                onInput={(e) => setNewDatasetTags(e.currentTarget.value)}
              />
            </div>
            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                disabled={savingDataset()}
                onClick={() => setCreateDatasetOpen(false)}
              >
                Cancel
              </Button>
              <Button
                type="submit"
                loading={savingDataset()}
                disabled={newDatasetName().trim().length === 0}
              >
                Create dataset
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Add Case Dialog */}
      <Dialog open={addCaseOpen()} onOpenChange={setAddCaseOpen}>
        <DialogContent class="max-w-lg">
          <DialogHeader>
            <DialogTitle>Add Evaluation Case</DialogTitle>
            <DialogDescription>
              Add a test prompt, optional expected output, and tags to{" "}
              {activeDataset()?.name ?? "the selected dataset"}.
            </DialogDescription>
          </DialogHeader>
          <form
            onSubmit={(e) => void handleAddCase(e)}
            class="mt-4 flex flex-col gap-3"
          >
            <div class="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div class="flex flex-col gap-1.5">
                <Label for={caseExternalIdFieldId}>External ID (optional)</Label>
                <Input
                  id={caseExternalIdFieldId}
                  placeholder="e.g. case-004"
                  value={caseExternalId()}
                  onInput={(e) => setCaseExternalId(e.currentTarget.value)}
                />
              </div>
              <div class="flex flex-col gap-1.5">
                <Label for={caseLabelFieldId}>Classification label (optional)</Label>
                <Input
                  id={caseLabelFieldId}
                  placeholder="e.g. refuse, playlist"
                  value={caseExpectedLabel()}
                  onInput={(e) => setCaseExpectedLabel(e.currentTarget.value)}
                />
              </div>
            </div>
            <div class="flex flex-col gap-1.5">
              <Label for={casePromptFieldId}>Prompt</Label>
              <Textarea
                id={casePromptFieldId}
                required
                rows={3}
                placeholder="Enter the user prompt or task instruction…"
                value={casePrompt()}
                onInput={(e) => setCasePrompt(e.currentTarget.value)}
              />
            </div>
            <div class="flex flex-col gap-1.5">
              <Label for={caseExpectedFieldId}>Expected output</Label>
              <Textarea
                id={caseExpectedFieldId}
                rows={2}
                placeholder="Reference answer or expected response…"
                value={caseExpectedText()}
                onInput={(e) => setCaseExpectedText(e.currentTarget.value)}
              />
            </div>
            <div class="flex flex-col gap-1.5">
              <Label for={caseRubricFieldId}>Rubric (optional)</Label>
              <Input
                id={caseRubricFieldId}
                placeholder="Grading guidance for model-based judges"
                value={caseRubric()}
                onInput={(e) => setCaseRubric(e.currentTarget.value)}
              />
            </div>
            <div class="flex flex-col gap-1.5">
              <Label for={caseTagsFieldId}>Tags (comma-separated)</Label>
              <Input
                id={caseTagsFieldId}
                placeholder="acoustic, reading"
                value={caseTagsText()}
                onInput={(e) => setCaseTagsText(e.currentTarget.value)}
              />
            </div>
            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                disabled={savingCase()}
                onClick={() => setAddCaseOpen(false)}
              >
                Cancel
              </Button>
              <Button
                type="submit"
                loading={savingCase()}
                disabled={casePrompt().trim().length === 0}
              >
                Save case
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Import JSONL Dialog */}
      <Dialog open={importOpen()} onOpenChange={setImportOpen}>
        <DialogContent class="max-w-lg">
          <DialogHeader>
            <DialogTitle>Import JSONL Cases</DialogTitle>
            <DialogDescription>
              Paste newline-delimited JSON case drafts (one JSON object per line) to append to{" "}
              {activeDataset()?.name ?? "the selected dataset"}.
            </DialogDescription>
          </DialogHeader>
          <form
            onSubmit={(e) => void handleImportJsonl(e)}
            class="mt-4 flex flex-col gap-3"
          >
            <div class="flex flex-col gap-1.5">
              <Label for={jsonlTextareaId}>JSONL payload</Label>
              <Textarea
                id={jsonlTextareaId}
                rows={6}
                placeholder={'{"input":{"prompt":"Play jazz piano"},"tags":["music"]}'}
                value={jsonlInput()}
                onInput={(e) => setJsonlInput(e.currentTarget.value)}
                class="font-mono text-xs"
              />
            </div>
            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                disabled={importing()}
                onClick={() => setImportOpen(false)}
              >
                Cancel
              </Button>
              <Button
                type="submit"
                loading={importing()}
                disabled={jsonlInput().trim().length === 0}
              >
                Import
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}

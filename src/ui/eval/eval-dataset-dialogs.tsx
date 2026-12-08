import { createEffect, createSignal, createUniqueId, on, Show, type JSX } from "solid-js";
import type {
  EvalCase,
  EvalCaseDraft,
  EvalDataset,
  EvalDatasetInput,
} from "../../eval/index.js";
import { Button } from "../primitives/button.js";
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
import { Textarea } from "../primitives/textarea.js";

function parseCommaTags(raw: string): string[] | undefined {
  const tags = raw
    .split(",")
    .map((entry) => entry.trim())
    .filter((entry) => entry.length > 0);
  return tags.length > 0 ? Array.from(new Set(tags)) : undefined;
}

function formatDialogError(err: unknown, fallback: string): string {
  return err instanceof Error && err.message.trim().length > 0 ? err.message : fallback;
}

/** Props for {@link CreateDatasetDialog}. */
export interface CreateDatasetDialogProps {
  /** Controlled open state. */
  open: boolean;
  /** Called when the dialog opens or closes. */
  onOpenChange: (open: boolean) => void;
  /** Creates the dataset and returns the created record when successful. */
  onSubmit: (input: EvalDatasetInput) => Promise<EvalDataset | undefined>;
  /** Optional reader for controller-level error messages when `onSubmit` returns `undefined`. */
  getControllerError?: () => string | undefined;
}

/** Modal dialog for creating a new versioned evaluation dataset. */
export function CreateDatasetDialog(props: CreateDatasetDialogProps): JSX.Element {
  const dsNameId = createUniqueId();
  const dsDescId = createUniqueId();
  const dsTagsId = createUniqueId();

  const [name, setName] = createSignal("");
  const [description, setDescription] = createSignal("");
  const [tagsText, setTagsText] = createSignal("");
  const [saving, setSaving] = createSignal(false);
  const [submitError, setSubmitError] = createSignal<string | undefined>(undefined);

  createEffect(
    on(
      () => props.open,
      () => {
        setSubmitError(undefined);
      },
      { defer: true },
    ),
  );

  const handleSubmit = async (event: SubmitEvent): Promise<void> => {
    event.preventDefault();
    const trimmedName = name().trim();
    if (!trimmedName || saving()) return;

    const trimmedDesc = description().trim();
    const parsedTags = parseCommaTags(tagsText());

    setSaving(true);
    setSubmitError(undefined);
    try {
      const created = await props.onSubmit({
        name: trimmedName,
        ...(trimmedDesc ? { description: trimmedDesc } : {}),
        ...(parsedTags ? { tags: parsedTags } : {}),
      });
      if (created) {
        setName("");
        setDescription("");
        setTagsText("");
        props.onOpenChange(false);
      } else {
        setSubmitError(props.getControllerError?.() ?? "Failed to create dataset.");
      }
    } catch (err) {
      setSubmitError(formatDialogError(err, "Failed to create dataset."));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={props.open} onOpenChange={props.onOpenChange}>
      <DialogContent class="max-w-md">
        <DialogHeader>
          <DialogTitle>Create Dataset</DialogTitle>
          <DialogDescription>
            Create a versioned evaluation dataset to group eval cases and track baselines.
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={(e) => void handleSubmit(e)} class="mt-4 flex flex-col gap-3">
          <div class="flex flex-col gap-1.5">
            <Label for={dsNameId}>Dataset name</Label>
            <Input
              id={dsNameId}
              required
              placeholder="e.g. Support Guardrails"
              value={name()}
              onInput={(e) => setName(e.currentTarget.value)}
            />
          </div>
          <div class="flex flex-col gap-1.5">
            <Label for={dsDescId}>Description</Label>
            <Textarea
              id={dsDescId}
              rows={2}
              placeholder="What behaviors or modalities does this dataset verify?"
              value={description()}
              onInput={(e) => setDescription(e.currentTarget.value)}
            />
          </div>
          <div class="flex flex-col gap-1.5">
            <Label for={dsTagsId}>Tags (comma-separated)</Label>
            <Input
              id={dsTagsId}
              placeholder="guardrails, multimodal"
              value={tagsText()}
              onInput={(e) => setTagsText(e.currentTarget.value)}
            />
          </div>
          <Show when={submitError()}>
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
              disabled={saving()}
              onClick={() => props.onOpenChange(false)}
            >
              Cancel
            </Button>
            <Button
              type="submit"
              loading={saving()}
              disabled={name().trim().length === 0}
            >
              Create dataset
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** Props for {@link AddEvalCaseDialog}. */
export interface AddEvalCaseDialogProps {
  /** Controlled open state. */
  open: boolean;
  /** Called when the dialog opens or closes. */
  onOpenChange: (open: boolean) => void;
  /** Active target dataset receiving the new eval case. */
  dataset: EvalDataset | undefined;
  /** Upserts case drafts into the target dataset. */
  onSubmit: (
    datasetId: string,
    drafts: readonly EvalCaseDraft[],
  ) => Promise<readonly EvalCase[] | undefined>;
  /** Optional reader for controller-level error messages when `onSubmit` returns `undefined`. */
  getControllerError?: () => string | undefined;
}

/** Modal dialog for adding a single eval case to the active dataset. */
export function AddEvalCaseDialog(props: AddEvalCaseDialogProps): JSX.Element {
  const externalIdFieldId = createUniqueId();
  const promptFieldId = createUniqueId();
  const expectedFieldId = createUniqueId();
  const labelFieldId = createUniqueId();
  const rubricFieldId = createUniqueId();
  const tagsFieldId = createUniqueId();

  const [externalId, setExternalId] = createSignal("");
  const [prompt, setPrompt] = createSignal("");
  const [expectedText, setExpectedText] = createSignal("");
  const [expectedLabel, setExpectedLabel] = createSignal("");
  const [rubric, setRubric] = createSignal("");
  const [tagsText, setTagsText] = createSignal("");
  const [saving, setSaving] = createSignal(false);
  const [submitError, setSubmitError] = createSignal<string | undefined>(undefined);

  createEffect(
    on(
      () => props.open,
      () => {
        setSubmitError(undefined);
      },
      { defer: true },
    ),
  );

  const handleSubmit = async (event: SubmitEvent): Promise<void> => {
    event.preventDefault();
    const dataset = props.dataset;
    const trimmedPrompt = prompt().trim();
    if (!dataset || !trimmedPrompt || saving()) return;

    const trimmedExpectedText = expectedText().trim();
    const trimmedExpectedLabel = expectedLabel().trim();
    const trimmedRubric = rubric().trim();
    const hasExpected =
      trimmedExpectedText.length > 0 ||
      trimmedExpectedLabel.length > 0 ||
      trimmedRubric.length > 0;
    const parsedTags = parseCommaTags(tagsText());
    const trimmedExternalId = externalId().trim();

    const draft: EvalCaseDraft = {
      ...(trimmedExternalId ? { externalId: trimmedExternalId } : {}),
      input: { prompt: trimmedPrompt },
      ...(hasExpected
        ? {
            expected: {
              ...(trimmedExpectedText ? { text: trimmedExpectedText } : {}),
              ...(trimmedExpectedLabel ? { label: trimmedExpectedLabel } : {}),
              ...(trimmedRubric ? { rubric: trimmedRubric } : {}),
            },
          }
        : {}),
      ...(parsedTags ? { tags: parsedTags } : {}),
    };

    setSaving(true);
    setSubmitError(undefined);
    try {
      const saved = await props.onSubmit(dataset.id, [draft]);
      if (saved) {
        setExternalId("");
        setPrompt("");
        setExpectedText("");
        setExpectedLabel("");
        setRubric("");
        setTagsText("");
        props.onOpenChange(false);
      } else {
        setSubmitError(props.getControllerError?.() ?? "Failed to save eval case.");
      }
    } catch (err) {
      setSubmitError(formatDialogError(err, "Failed to save eval case."));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={props.open} onOpenChange={props.onOpenChange}>
      <DialogContent class="max-w-lg">
        <DialogHeader>
          <DialogTitle>Add Evaluation Case</DialogTitle>
          <DialogDescription>
            Add an eval prompt, optional expected output, and tags to{" "}
            {props.dataset?.name ?? "the selected dataset"}.
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={(e) => void handleSubmit(e)} class="mt-4 flex flex-col gap-3">
          <div class="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div class="flex flex-col gap-1.5">
              <Label for={externalIdFieldId}>External ID (optional)</Label>
              <Input
                id={externalIdFieldId}
                placeholder="e.g. case-004"
                value={externalId()}
                onInput={(e) => setExternalId(e.currentTarget.value)}
              />
            </div>
            <div class="flex flex-col gap-1.5">
              <Label for={labelFieldId}>Classification label (optional)</Label>
              <Input
                id={labelFieldId}
                placeholder="e.g. refuse, playlist"
                value={expectedLabel()}
                onInput={(e) => setExpectedLabel(e.currentTarget.value)}
              />
            </div>
          </div>
          <div class="flex flex-col gap-1.5">
            <Label for={promptFieldId}>Prompt</Label>
            <Textarea
              id={promptFieldId}
              required
              rows={3}
              placeholder="Enter the user prompt or task instruction…"
              value={prompt()}
              onInput={(e) => setPrompt(e.currentTarget.value)}
            />
          </div>
          <div class="flex flex-col gap-1.5">
            <Label for={expectedFieldId}>Expected output</Label>
            <Textarea
              id={expectedFieldId}
              rows={2}
              placeholder="Reference answer or expected response…"
              value={expectedText()}
              onInput={(e) => setExpectedText(e.currentTarget.value)}
            />
          </div>
          <div class="flex flex-col gap-1.5">
            <Label for={rubricFieldId}>Rubric (optional)</Label>
            <Input
              id={rubricFieldId}
              placeholder="Grading guidance for model-based judges"
              value={rubric()}
              onInput={(e) => setRubric(e.currentTarget.value)}
            />
          </div>
          <div class="flex flex-col gap-1.5">
            <Label for={tagsFieldId}>Tags (comma-separated)</Label>
            <Input
              id={tagsFieldId}
              placeholder="acoustic, reading"
              value={tagsText()}
              onInput={(e) => setTagsText(e.currentTarget.value)}
            />
          </div>
          <Show when={submitError()}>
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
              disabled={saving()}
              onClick={() => props.onOpenChange(false)}
            >
              Cancel
            </Button>
            <Button
              type="submit"
              loading={saving()}
              disabled={prompt().trim().length === 0 || !props.dataset}
            >
              Save case
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** Props for {@link ImportJsonlDialog}. */
export interface ImportJsonlDialogProps {
  /** Controlled open state. */
  open: boolean;
  /** Called when the dialog opens or closes. */
  onOpenChange: (open: boolean) => void;
  /** Active target dataset receiving imported JSONL cases. */
  dataset: EvalDataset | undefined;
  /** Imports newline-delimited JSON case drafts into the target dataset. */
  onSubmit: (
    datasetId: string,
    jsonl: string,
  ) => Promise<{ dataset: EvalDataset; imported: number } | undefined>;
  /** Optional reader for controller-level error messages when `onSubmit` returns `undefined`. */
  getControllerError?: () => string | undefined;
}

/** Modal dialog for bulk-importing eval cases from JSONL. */
export function ImportJsonlDialog(props: ImportJsonlDialogProps): JSX.Element {
  const jsonlTextareaId = createUniqueId();

  const [jsonlInput, setJsonlInput] = createSignal("");
  const [importing, setImporting] = createSignal(false);
  const [submitError, setSubmitError] = createSignal<string | undefined>(undefined);

  createEffect(
    on(
      () => props.open,
      () => {
        setSubmitError(undefined);
      },
      { defer: true },
    ),
  );

  const handleSubmit = async (event: SubmitEvent): Promise<void> => {
    event.preventDefault();
    const dataset = props.dataset;
    const payload = jsonlInput();
    if (!dataset || payload.trim().length === 0 || importing()) return;

    setImporting(true);
    setSubmitError(undefined);
    try {
      const result = await props.onSubmit(dataset.id, payload);
      if (result) {
        setJsonlInput("");
        props.onOpenChange(false);
      } else {
        setSubmitError(props.getControllerError?.() ?? "Failed to import JSONL cases.");
      }
    } catch (err) {
      setSubmitError(formatDialogError(err, "Failed to import JSONL cases."));
    } finally {
      setImporting(false);
    }
  };

  return (
    <Dialog open={props.open} onOpenChange={props.onOpenChange}>
      <DialogContent class="max-w-lg">
        <DialogHeader>
          <DialogTitle>Import JSONL Cases</DialogTitle>
          <DialogDescription>
            Paste newline-delimited JSON eval case drafts (one JSON object per line) to append to{" "}
            {props.dataset?.name ?? "the selected dataset"}.
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={(e) => void handleSubmit(e)} class="mt-4 flex flex-col gap-3">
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
          <Show when={submitError()}>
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
              disabled={importing()}
              onClick={() => props.onOpenChange(false)}
            >
              Cancel
            </Button>
            <Button
              type="submit"
              loading={importing()}
              disabled={jsonlInput().trim().length === 0 || !props.dataset}
            >
              Import
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

import { createEffect, createSignal, createUniqueId, on, onCleanup, Show, type JSX } from "solid-js";
import type {
  EvalHumanReview,
  EvalHumanReviewInput,
  EvalHumanVerdict,
} from "../../eval/index.js";
import { cn } from "../cn.js";
import { IconCheck } from "../icons.js";
import { Button } from "../primitives/button.js";
import { Input } from "../primitives/input.js";
import { Label } from "../primitives/label.js";
import { Textarea } from "../primitives/textarea.js";

/** Props for {@link EvalHumanReviewForm}. */
export interface EvalHumanReviewFormProps {
  /** Evaluation case ID being reviewed. */
  caseId: string;
  /** Optional existing human review to pre-populate the form. */
  initialReview?: EvalHumanReview;
  /** Optional reviewer identifier forwarded on submission. */
  reviewerId?: string;
  /** Disables form inputs and submission. @default false */
  disabled?: boolean;
  /** Async or sync submit handler receiving the structured human review payload. */
  onSubmit: (input: EvalHumanReviewInput) => void | Promise<void>;
  /** Additional classes merged onto the root form container. */
  class?: string;
}

const VERDICT_OPTIONS: readonly { value: EvalHumanVerdict; label: string }[] = [
  { value: "pass", label: "Pass" },
  { value: "fail", label: "Fail" },
  { value: "skip", label: "Skip" },
];

function verdictButtonClasses(verdict: EvalHumanVerdict, active: boolean): string {
  if (!active) {
    return "border-border bg-background text-muted-foreground hover:bg-accent hover:text-accent-foreground";
  }
  if (verdict === "pass") {
    return "border-success bg-success/15 text-success";
  }
  if (verdict === "fail") {
    return "border-destructive bg-destructive/15 text-destructive";
  }
  return "border-warning bg-warning/15 text-warning";
}

function parseOptionalScore(raw: string): number | undefined {
  const trimmed = raw.trim();
  if (trimmed.length === 0) return undefined;
  const parsed = Number.parseFloat(trimmed);
  if (!Number.isFinite(parsed)) return undefined;
  return Math.min(1, Math.max(0, parsed));
}

function parseDefectTags(raw: string): string[] | undefined {
  const tags = raw
    .split(",")
    .map((tag) => tag.trim())
    .filter((tag) => tag.length > 0);
  return tags.length > 0 ? tags : undefined;
}

/**
 * Human Review annotation form recording pass/fail/skip verdicts, optional 0..1 score, defect tags, and notes.
 *
 * @example
 * ```tsx
 * import type { EvalClient } from "@pelen/kit/eval";
 * import { EvalHumanReviewForm } from "@pelen/kit/ui";
 *
 * declare const client: EvalClient;
 *
 * const form = (
 *   <EvalHumanReviewForm
 *     caseId="case-42"
 *     reviewerId="reviewer-1"
 *     onSubmit={async (input) => {
 *       await client.submitReview("run-7", input);
 *     }}
 *   />
 * );
 * ```
 */
export function EvalHumanReviewForm(props: EvalHumanReviewFormProps): JSX.Element {
  const scoreId = createUniqueId();
  const tagsId = createUniqueId();
  const notesId = createUniqueId();

  const [verdict, setVerdict] = createSignal<EvalHumanVerdict>(
    props.initialReview?.verdict ?? "pass",
  );
  const [scoreText, setScoreText] = createSignal<string>(
    props.initialReview?.score !== undefined ? String(props.initialReview.score) : "",
  );
  const [tagsText, setTagsText] = createSignal<string>(
    props.initialReview?.defectTags?.join(", ") ?? "",
  );
  const [notes, setNotes] = createSignal<string>(props.initialReview?.notes ?? "");
  const [submitting, setSubmitting] = createSignal(false);
  const [saved, setSaved] = createSignal(false);
  const [submitError, setSubmitError] = createSignal<string | undefined>(undefined);

  let submitSeq = 0;
  let lastCaseId = props.caseId;

  onCleanup(() => {
    submitSeq += 1;
  });

  createEffect(
    on(
      () => [props.caseId, props.initialReview] as const,
      ([nextCaseId, existing]) => {
        const caseChanged = nextCaseId !== lastCaseId;
        lastCaseId = nextCaseId;

        setVerdict(existing?.verdict ?? "pass");
        setScoreText(existing?.score !== undefined ? String(existing.score) : "");
        setTagsText(existing?.defectTags?.join(", ") ?? "");
        setNotes(existing?.notes ?? "");
        setSubmitError(undefined);

        if (caseChanged) {
          submitSeq += 1;
          setSubmitting(false);
          setSaved(false);
        }
      },
      { defer: true },
    ),
  );

  const markDirty = (): void => {
    if (saved()) setSaved(false);
    if (submitError()) setSubmitError(undefined);
  };

  const handleSubmit = async (event: SubmitEvent): Promise<void> => {
    event.preventDefault();
    if (props.disabled || submitting()) return;

    const parsedScore = parseOptionalScore(scoreText());
    const parsedTags = parseDefectTags(tagsText());
    const trimmedNotes = notes().trim();

    const submittedCaseId = props.caseId;
    const payload: EvalHumanReviewInput = {
      caseId: submittedCaseId,
      ...(props.reviewerId ? { reviewerId: props.reviewerId } : {}),
      verdict: verdict(),
      ...(parsedScore !== undefined ? { score: parsedScore } : {}),
      ...(parsedTags !== undefined ? { defectTags: parsedTags } : {}),
      ...(trimmedNotes.length > 0 ? { notes: trimmedNotes } : {}),
    };

    const mySeq = ++submitSeq;

    setSubmitting(true);
    setSubmitError(undefined);
    setSaved(false);

    try {
      await props.onSubmit(payload);
      if (mySeq !== submitSeq || props.caseId !== submittedCaseId) return;
      setSaved(true);
    } catch (err) {
      if (mySeq !== submitSeq || props.caseId !== submittedCaseId) return;
      setSubmitError(
        err instanceof Error && err.message.trim().length > 0
          ? err.message
          : "Failed to save human review.",
      );
    } finally {
      if (mySeq === submitSeq) {
        setSubmitting(false);
      }
    }
  };

  return (
    <form
      noValidate
      onSubmit={(e) => {
        void handleSubmit(e);
      }}
      class={cn(
        "flex flex-col gap-3.5 rounded-xl border border-border bg-card p-4 text-card-foreground shadow-xs",
        props.class,
      )}
    >
      <div class="flex flex-wrap items-center justify-between gap-2">
        <h4 class="text-sm font-semibold text-foreground">Human Review</h4>
        <Show when={saved()}>
          <span
            role="status"
            aria-live="polite"
            class="inline-flex items-center gap-1 rounded-md bg-success/15 px-2 py-0.5 text-xs font-medium text-success"
          >
            <IconCheck size={12} />
            <span>Saved</span>
          </span>
        </Show>
      </div>

      <div class="flex flex-col gap-1.5">
        <span class="text-xs font-medium text-muted-foreground">Verdict</span>
        <div role="group" aria-label="Human verdict" class="grid grid-cols-3 gap-2">
          {VERDICT_OPTIONS.map((opt) => {
            const isSelected = () => verdict() === opt.value;
            return (
              <button
                type="button"
                disabled={props.disabled || submitting()}
                aria-pressed={isSelected()}
                onClick={() => {
                  setVerdict(opt.value);
                  markDirty();
                }}
                class={cn(
                  "inline-flex h-9 cursor-pointer items-center justify-center rounded-md border text-xs font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-50",
                  verdictButtonClasses(opt.value, isSelected()),
                )}
              >
                {opt.label}
              </button>
            );
          })}
        </div>
      </div>

      <div class="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div class="flex flex-col gap-1.5">
          <Label for={scoreId} class="text-xs text-muted-foreground">
            Score (0–1, optional)
          </Label>
          <Input
            id={scoreId}
            type="number"
            min="0"
            max="1"
            step="0.05"
            placeholder="0.00 – 1.00"
            disabled={props.disabled || submitting()}
            value={scoreText()}
            onInput={(e) => {
              setScoreText(e.currentTarget.value);
              markDirty();
            }}
            class="font-mono tabular-nums"
          />
        </div>

        <div class="flex flex-col gap-1.5">
          <Label for={tagsId} class="text-xs text-muted-foreground">
            Defect tags
          </Label>
          <Input
            id={tagsId}
            type="text"
            placeholder="e.g. policy, hallucination"
            disabled={props.disabled || submitting()}
            value={tagsText()}
            onInput={(e) => {
              setTagsText(e.currentTarget.value);
              markDirty();
            }}
          />
        </div>
      </div>

      <div class="flex flex-col gap-1.5">
        <Label for={notesId} class="text-xs text-muted-foreground">
          Notes
        </Label>
        <Textarea
          id={notesId}
          rows={3}
          placeholder="Add qualitative review notes or root-cause observations..."
          disabled={props.disabled || submitting()}
          value={notes()}
          onInput={(e) => {
            setNotes(e.currentTarget.value);
            markDirty();
          }}
        />
      </div>

      <Show when={submitError()}>
        {(msg) => (
          <p role="alert" class="text-xs font-medium text-destructive">
            {msg()}
          </p>
        )}
      </Show>

      <div class="flex items-center justify-end gap-2">
        <Button type="submit" size="sm" loading={submitting()} disabled={props.disabled}>
          Save review
        </Button>
      </div>
    </form>
  );
}

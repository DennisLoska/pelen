import {
  createEffect,
  createMemo,
  createSignal,
  createUniqueId,
  For,
  onCleanup,
  Show,
  type JSX,
} from "solid-js";
import {
  findCustomScorer,
  resolveScorerConfig,
  scorerSourceKey,
  type EvalCustomScorerDescriptor,
  type EvalScorerKind,
  type EvalScorerPreviewRequest,
  type EvalScorerPreviewResult,
  type EvalScorerSpec,
} from "../../eval/index.js";
import { cn } from "../cn.js";
import { IconPlay, IconPlus, IconSliders, IconTrash } from "../icons.js";
import { Alert, AlertDescription } from "../primitives/alert.js";
import { Badge, type BadgeProps } from "../primitives/badge.js";
import { Button } from "../primitives/button.js";
import { Card, CardContent, CardHeader, CardTitle } from "../primitives/card.js";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "../primitives/collapsible.js";
import { EmptyState } from "../primitives/empty-state.js";
import { Field } from "../primitives/field.js";
import { Input } from "../primitives/input.js";
import { Label } from "../primitives/label.js";
import { Select, type SelectOption } from "../primitives/select.js";
import { Switch } from "../primitives/switch.js";
import { Textarea } from "../primitives/textarea.js";
import type { EvalLabController } from "./create-eval-lab.js";
import { ScorerCheckList } from "./scorer-check-list.js";
import { ScorerInspector } from "./scorer-inspector.js";
import { omitConfigKeys, ScorerParameterFields } from "./scorer-parameter-fields.js";
import { ScorerSourceView } from "./scorer-source-view.js";

/** Props for {@link EvalScorerStudio}. */
export interface EvalScorerStudioProps {
  /** Reactive Evaluation Lab controller managing scorer specs. */
  controller: EvalLabController;
  /** Optional override for live scorer preview execution (defaults to `controller.previewScorer`). */
  onPreviewScorer?: (
    request: EvalScorerPreviewRequest,
  ) => Promise<EvalScorerPreviewResult | undefined>;
  /** Additional classes merged onto the root container. */
  class?: string;
}

interface ScorerKindOption {
  value: EvalScorerKind;
  label: string;
  hint: string;
}

const SCORER_KIND_OPTIONS: readonly ScorerKindOption[] = [
  { value: "exact_match", label: "exact_match — Exact Match", hint: 'e.g. {"caseSensitive":false,"trim":true}' },
  { value: "contains", label: "contains — Substring Inclusion", hint: 'e.g. {"substrings":["hello"],"caseSensitive":false}' },
  { value: "regex", label: "regex — Regular Expression", hint: 'e.g. {"pattern":"^[A-Z]+","flags":"i"}' },
  { value: "json_schema", label: "json_schema — JSON Schema Validator", hint: 'e.g. {"schema":{"type":"object","required":["items"]}}' },
  { value: "json_field_match", label: "json_field_match — JSON Field Match", hint: 'e.g. {"fields":{"intent":"play"},"paths":["intent"]}' },
  { value: "numeric_range", label: "numeric_range — Numeric Bounds", hint: 'e.g. {"min":0,"max":100}' },
  { value: "label_match", label: "label_match — Classification Label", hint: 'e.g. {"caseSensitive":false}' },
  { value: "guardrail_compliance", label: "guardrail_compliance — Guardrail Policy", hint: 'e.g. {"refusalPatterns":["cannot","unable"]}' },
  { value: "latency_budget", label: "latency_budget — Latency Budget (ms)", hint: 'e.g. {"maxLatencyMs":1500}' },
  { value: "cost_budget", label: "cost_budget — Cost Budget (USD)", hint: 'e.g. {"maxCostUsd":0.02}' },
  { value: "image_technical", label: "image_technical — Image Technical Gate", hint: 'e.g. {"minWidth":1024,"forbidTextOverlay":true}' },
  { value: "audio_technical", label: "audio_technical — Audio Loudness & Peak", hint: 'e.g. {"minLufs":-16,"maxLufs":-14,"maxTruePeakDbfs":-1}' },
  { value: "video_transition", label: "video_transition — Video Transition Continuity", hint: 'e.g. {"minContinuityScore":0.8,"maxDurationMs":1500}' },
  { value: "llm_judge", label: "llm_judge — Single LLM/VLM Judge", hint: 'e.g. {"rubric":"Score helpfulness and accuracy","model":"gpt-6-luna"}' },
  { value: "judge_panel", label: "judge_panel — Multi-Model Judge Panel", hint: 'e.g. {"aggregation":"mean","routes":[{"provider":"openai","model":"gpt-6-luna"}]}' },
  { value: "custom", label: "custom — Custom Scorer", hint: 'e.g. {"customId":"myCustomScorer"}' },
];

const SCORER_KIND_SELECT_OPTIONS: SelectOption[] = SCORER_KIND_OPTIONS.map((opt) => ({
  value: opt.value,
  label: opt.label,
}));

function slugifyScorerId(name: string): string {
  const slug = name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return slug.length > 0 ? `sc-${slug}` : `sc-${Date.now().toString(36)}`;
}

function resolveUniqueScorerId(baseId: string, taken: ReadonlySet<string>): string {
  let id = baseId;
  for (let suffix = 2; taken.has(id); suffix += 1) {
    id = `${baseId}-${suffix}`;
  }
  return id;
}

/** Kinds that usually grade structured output, so the JSON sample starts expanded. */
const JSON_OUTPUT_KINDS: ReadonlySet<EvalScorerKind> = new Set<EvalScorerKind>([
  "custom",
  "json_schema",
  "json_field_match",
]);

const DISCLOSURE_TRIGGER_CLASS =
  "cursor-pointer rounded-sm text-xs font-medium text-foreground underline underline-offset-4";

/** Describes how a saved scorer relates to host code; `undefined` descriptors mean the catalog is unknown. */
function implementationBadge(
  scorer: EvalScorerSpec,
  descriptors: readonly EvalCustomScorerDescriptor[] | undefined,
): { label: string; variant: NonNullable<BadgeProps["variant"]> } | undefined {
  if (descriptors === undefined) return undefined;
  const match = findCustomScorer(scorer, descriptors);
  if (scorer.kind !== "custom") {
    return match ? { label: `Overrides ${scorer.kind}`, variant: "info" } : undefined;
  }
  return match
    ? { label: "Host code", variant: "info" }
    : { label: "Not registered", variant: "warning" };
}

function parseNumber(raw: string, fallback: number, min: number, max?: number): number {
  const parsed = Number.parseFloat(raw.trim());
  if (!Number.isFinite(parsed)) return fallback;
  const floored = Math.max(min, parsed);
  return max !== undefined ? Math.min(max, floored) : floored;
}

function parseConfigJson(
  raw: string,
): { ok: true; value: Record<string, unknown> } | { ok: false; error: string } {
  const trimmed = raw.trim();
  if (trimmed.length === 0) {
    return { ok: true, value: {} };
  }
  try {
    const parsed: unknown = JSON.parse(trimmed);
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
      return { ok: false, error: "Config must be a JSON object." };
    }
    return { ok: true, value: parsed as Record<string, unknown> };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? `Invalid JSON config: ${err.message}` : "Invalid JSON config.",
    };
  }
}

/**
 * Eval Scorer catalog, full 16-kind spec editor, enable/hard-fail switches, and inline live preview sandbox.
 *
 * @example
 * ```tsx
 * import { onMount } from "solid-js";
 * import type { EvalClient } from "@pelen/kit/eval";
 * import { createEvalLab, EvalScorerStudio } from "@pelen/kit/ui";
 *
 * declare const client: EvalClient;
 *
 * export function ScorersPanel() {
 *   const lab = createEvalLab({ client, initialTab: "scorers" });
 *   onMount(() => void lab.refresh());
 *   return <EvalScorerStudio controller={lab} />;
 * }
 * ```
 */
export function EvalScorerStudio(props: EvalScorerStudioProps): JSX.Element {
  const nameFieldId = createUniqueId();
  const descriptionFieldId = createUniqueId();
  const weightFieldId = createUniqueId();
  const thresholdFieldId = createUniqueId();
  const configFieldId = createUniqueId();
  const previewPromptId = createUniqueId();
  const previewExpectedId = createUniqueId();
  const previewOutputId = createUniqueId();
  const previewJsonId = createUniqueId();
  const availableTitleId = createUniqueId();

  const [selectedId, setSelectedId] = createSignal<string | undefined>(undefined);
  const [creatingNew, setCreatingNew] = createSignal(false);

  const [draftId, setDraftId] = createSignal("");
  const [name, setName] = createSignal("");
  const [description, setDescription] = createSignal("");
  const [kind, setKind] = createSignal<EvalScorerKind>("exact_match");
  const [weightText, setWeightText] = createSignal("1");
  const [thresholdText, setThresholdText] = createSignal("0.8");
  const [hardFail, setHardFail] = createSignal(false);
  const [enabled, setEnabled] = createSignal(true);
  const [configText, setConfigText] = createSignal("{}");
  const [formError, setFormError] = createSignal<string | undefined>(undefined);
  const [saving, setSaving] = createSignal(false);
  const [deleting, setDeleting] = createSignal(false);

  const [samplePrompt, setSamplePrompt] = createSignal("");
  const [sampleExpected, setSampleExpected] = createSignal("");
  const [sampleOutput, setSampleOutput] = createSignal("");
  const [sampleJson, setSampleJson] = createSignal("");
  const [sampleJsonError, setSampleJsonError] = createSignal<string | undefined>(undefined);
  const [previewing, setPreviewing] = createSignal(false);
  const [previewResult, setPreviewResult] = createSignal<EvalScorerPreviewResult | undefined>(
    undefined,
  );

  // `undefined` follows the computed default; a boolean is the user's explicit choice.
  const [advancedOverride, setAdvancedOverride] = createSignal<boolean | undefined>(undefined);
  const [jsonOverride, setJsonOverride] = createSignal<boolean | undefined>(undefined);

  const parsedConfig = createMemo(() => parseConfigJson(configText()));
  // Keeps the last valid object, so parameter fields stay visible while the JSON is broken.
  const configObject = createMemo<Record<string, unknown>>((prev) => {
    const parsed = parsedConfig();
    return parsed.ok ? parsed.value : prev;
  }, {});
  const match = createMemo(() => {
    const descriptors = props.controller.customScorers();
    return (
      descriptors &&
      findCustomScorer({ id: draftId(), kind: kind(), config: configObject() }, descriptors)
    );
  });
  // `match` is a new object on every edit; this reference is stable, so typing never remounts fields.
  const descriptor = createMemo(() => match()?.descriptor);
  const sourceKey = createMemo(() =>
    scorerSourceKey(
      { id: draftId(), kind: kind(), config: configObject() },
      props.controller.customScorers() ?? [],
    ),
  );
  const hasParameters = (): boolean => (descriptor()?.parameters.length ?? 0) > 0;
  const advancedOpen = (): boolean => advancedOverride() ?? !hasParameters();
  const jsonOpen = (): boolean =>
    jsonOverride() ?? (JSON_OUTPUT_KINDS.has(kind()) || sampleJson().trim().length > 0);

  const implementationOptions = createMemo<SelectOption[]>(() =>
    (props.controller.customScorers() ?? []).map((item) => ({
      value: item.id,
      label: item.name,
      ...(item.name !== item.id ? { description: item.id } : {}),
    })),
  );
  const availableScorers = createMemo(() => {
    const descriptors = props.controller.customScorers() ?? [];
    const used = new Set(
      props.controller.scorers().map((scorer) => findCustomScorer(scorer, descriptors)?.descriptor),
    );
    return descriptors.filter((item) => !used.has(item));
  });
  const unresolvedMessage = (): string => {
    const id = draftId();
    const customId = configObject().customId;
    const tried = [
      ...(id ? [`scorer ID "${id}"`] : []),
      ...(typeof customId === "string" && customId ? [`custom ID "${customId}"`] : []),
    ];
    return `No registered scorer matches ${tried.join(" or ") || "this draft"}. Choose an implementation or register it in your server code.`;
  };

  let formElement: HTMLFormElement | undefined;
  let previewSeq = 0;

  onCleanup(() => {
    previewSeq += 1;
  });

  const writeConfig = (config: Record<string, unknown>): void => {
    setConfigText(JSON.stringify(config, null, 2));
  };

  const resetDisclosures = (): void => {
    setAdvancedOverride(undefined);
    setJsonOverride(undefined);
    setSampleJsonError(undefined);
  };

  const loadScorerIntoForm = (scorer: EvalScorerSpec): void => {
    previewSeq += 1;
    setPreviewing(false);
    setCreatingNew(false);
    setSelectedId(scorer.id);
    setDraftId(scorer.id);
    setName(scorer.name);
    setDescription(scorer.description ?? "");
    setKind(scorer.kind);
    setWeightText(String(scorer.weight));
    setThresholdText(String(scorer.threshold));
    setHardFail(scorer.hardFail);
    setEnabled(scorer.enabled);
    writeConfig(scorer.config ?? {});
    resetDisclosures();
    setFormError(undefined);
    setPreviewResult(undefined);
  };

  const startNewScorer = (from?: EvalCustomScorerDescriptor): void => {
    previewSeq += 1;
    setPreviewing(false);
    setCreatingNew(true);
    setSelectedId(undefined);
    setDraftId("");
    setName(from?.name ?? "");
    setDescription(from?.description ?? "");
    setKind(from ? "custom" : "exact_match");
    setWeightText("1");
    setThresholdText("0.8");
    setHardFail(false);
    setEnabled(true);
    writeConfig(from ? { customId: from.id } : {});
    resetDisclosures();
    setFormError(undefined);
    setPreviewResult(undefined);
    if (from) {
      queueMicrotask(() => document.getElementById(nameFieldId)?.focus());
    }
  };

  const selectImplementation = (id: string): void => {
    const current = descriptor();
    // Selecting the current option again must not wipe its tuned values.
    if (current?.id === id) return;
    const kept = omitConfigKeys(
      configObject(),
      current?.parameters.map((parameter) => parameter.key) ?? [],
    );
    writeConfig({ ...kept, customId: id });
  };

  const loadExample = (example: NonNullable<EvalCustomScorerDescriptor["example"]>): void => {
    previewSeq += 1;
    setPreviewing(false);
    setSamplePrompt(example.prompt ?? "");
    setSampleExpected(example.expectedText ?? "");
    setSampleOutput(example.outputText ?? "");
    setSampleJson(
      example.outputJson !== undefined ? JSON.stringify(example.outputJson, null, 2) : "",
    );
    setSampleJsonError(undefined);
    setJsonOverride(undefined);
    setPreviewResult(undefined);
  };

  createEffect(() => {
    const list = props.controller.scorers();
    if (creatingNew()) return;
    const currentId = selectedId();
    if (currentId && list.some((s) => s.id === currentId)) return;
    const first = list[0];
    if (first) {
      loadScorerIntoForm(first);
    } else if (currentId) {
      startNewScorer();
    }
  });

  const activeKindMeta = createMemo(
    () => SCORER_KIND_OPTIONS.find((opt) => opt.value === kind()) ?? SCORER_KIND_OPTIONS[0]!,
  );

  const invalidParameters = (): { message: string; firstKey: string } | undefined => {
    const parameters = descriptor()?.parameters ?? [];
    const { issues } = resolveScorerConfig(parameters, configObject());
    const first = issues[0];
    if (!first) return undefined;
    const labels = issues.map(
      (issue) => parameters.find((parameter) => parameter.key === issue.key)?.label ?? issue.key,
    );
    return { message: `Fix these parameters first: ${labels.join(", ")}.`, firstKey: first.key };
  };

  const focusParameter = (key: string): void => {
    const field = Array.from(
      formElement?.querySelectorAll<HTMLElement>("[data-scorer-parameter]") ?? [],
    ).find((el) => el.dataset.scorerParameter === key);
    // Select also renders a hidden proxy input, so look for its trigger first.
    const control =
      field?.querySelector<HTMLElement>("[role=combobox]") ??
      field?.querySelector<HTMLElement>("input, textarea, [role=switch]");
    control?.focus();
  };

  const resolveDraftId = (fallbackName: string): string => {
    const current = draftId().trim();
    if (!creatingNew() && current.length > 0) return current;
    // Registered ids are taken too: reusing one would link the draft to that scorer by id.
    const taken = new Set([
      ...props.controller.scorers().map((scorer) => scorer.id),
      ...(props.controller.customScorers() ?? []).map((item) => item.id),
    ]);
    return resolveUniqueScorerId(current || slugifyScorerId(fallbackName), taken);
  };

  const buildSpecFromForm = (): EvalScorerSpec | undefined => {
    const parsed = parsedConfig();
    if (!parsed.ok) {
      setFormError(parsed.error);
      return undefined;
    }
    const trimmedName = name().trim();
    if (trimmedName.length === 0) {
      setFormError("Scorer name is required.");
      return undefined;
    }
    const invalid = invalidParameters();
    if (invalid) {
      setFormError(invalid.message);
      focusParameter(invalid.firstKey);
      return undefined;
    }
    setFormError(undefined);

    const trimmedDesc = description().trim();

    return {
      id: resolveDraftId(trimmedName),
      name: trimmedName,
      ...(trimmedDesc.length > 0 ? { description: trimmedDesc } : {}),
      kind: kind(),
      weight: parseNumber(weightText(), 1, 0),
      threshold: parseNumber(thresholdText(), 0.8, 0, 1),
      hardFail: hardFail(),
      enabled: enabled(),
      config: parsed.value,
    };
  };

  const handleSave = async (event: SubmitEvent): Promise<void> => {
    event.preventDefault();
    if (saving()) return;
    const spec = buildSpecFromForm();
    if (!spec) return;

    setSaving(true);
    try {
      const saved = await props.controller.saveScorer(spec);
      if (saved) {
        loadScorerIntoForm(saved);
      }
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (): Promise<void> => {
    const id = selectedId();
    if (!id || deleting()) return;
    setDeleting(true);
    try {
      await props.controller.deleteScorer(id);
      const remaining = props.controller.scorers();
      const removed = !remaining.some((s) => s.id === id);
      if (!removed || selectedId() !== id) {
        return;
      }
      if (remaining[0]) {
        loadScorerIntoForm(remaining[0]);
      } else {
        startNewScorer();
      }
    } finally {
      setDeleting(false);
    }
  };

  const handlePreview = async (): Promise<void> => {
    if (previewing()) return;
    const parsed = parsedConfig();
    if (!parsed.ok) {
      setFormError(parsed.error);
      return;
    }
    const invalid = invalidParameters();
    if (invalid) {
      setFormError(invalid.message);
      return;
    }
    setFormError(undefined);

    let json: unknown;
    if (sampleJson().trim().length > 0) {
      try {
        json = JSON.parse(sampleJson());
      } catch (err) {
        setSampleJsonError(
          err instanceof Error ? `Invalid JSON: ${err.message}` : "Invalid JSON.",
        );
        setJsonOverride(true);
        return;
      }
    }
    setSampleJsonError(undefined);
    setPreviewResult(undefined);

    const spec: EvalScorerSpec = {
      id: resolveDraftId(name() || kind()),
      name: name().trim() || "Preview Scorer",
      ...(description().trim() ? { description: description().trim() } : {}),
      kind: kind(),
      weight: parseNumber(weightText(), 1, 0),
      threshold: parseNumber(thresholdText(), 0.8, 0, 1),
      hardFail: hardFail(),
      enabled: enabled(),
      config: parsed.value,
    };

    const seq = ++previewSeq;
    const previewFn = props.onPreviewScorer ?? props.controller.previewScorer;
    setPreviewing(true);
    try {
      const res = await previewFn({
        scorer: spec,
        caseDraft: {
          input: { prompt: samplePrompt() },
          ...(sampleExpected().trim() ? { expected: { text: sampleExpected().trim() } } : {}),
        },
        output: {
          text: sampleOutput(),
          ...(json !== undefined ? { json } : {}),
          latencyMs: 0,
        },
      });
      if (seq !== previewSeq) return;
      if (res) {
        setPreviewResult(res);
      } else if (!props.onPreviewScorer && props.controller.error()) {
        setFormError(props.controller.error());
      }
    } catch (err) {
      if (seq !== previewSeq) return;
      setFormError(
        err instanceof Error && err.message.trim().length > 0
          ? err.message
          : "Failed to preview scorer.",
      );
    } finally {
      if (seq === previewSeq) {
        setPreviewing(false);
      }
    }
  };

  return (
    <div class={cn("@container", props.class)}>
      <div data-eval-scorer-grid class="grid grid-cols-1 items-start gap-4 @5xl:grid-cols-12">
        {/* Scorer catalog */}
        <Card class="flex flex-col @5xl:col-span-4">
          <CardHeader class="flex flex-row items-center justify-between gap-2 p-4 pb-2">
            <div class="flex items-center gap-2">
              <IconSliders size={16} class="text-muted-foreground" />
              <CardTitle class="text-sm">Scorers</CardTitle>
            </div>
            <Button variant="outline" size="sm" onClick={() => startNewScorer()}>
              <IconPlus size={14} />
              <span>New scorer</span>
            </Button>
          </CardHeader>

          <CardContent class="flex max-h-[32rem] flex-col gap-2 overflow-y-auto p-4 pt-2">
            <Show
              when={props.controller.scorers().length > 0}
              fallback={
                <EmptyState
                  title="No scorers configured"
                  description="Create deterministic, multimodal, or LLM judge scorers to evaluate runs."
                  action={
                    <Button size="sm" onClick={() => startNewScorer()}>
                      New scorer
                    </Button>
                  }
                />
              }
            >
              <For each={props.controller.scorers()}>
                {(scorer) => {
                  const isSelected = () => !creatingNew() && selectedId() === scorer.id;
                  const implementation = () =>
                    implementationBadge(scorer, props.controller.customScorers());
                  return (
                    <button
                      type="button"
                      aria-current={isSelected() ? "true" : undefined}
                      onClick={() => loadScorerIntoForm(scorer)}
                      class={cn(
                        "flex w-full cursor-pointer flex-col gap-1.5 rounded-lg border p-3 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                        isSelected()
                          ? "border-primary bg-primary/10 text-foreground"
                          : "border-border/80 bg-background text-foreground hover:bg-accent/50",
                      )}
                    >
                      <div class="flex items-start justify-between gap-2">
                        <span class="truncate text-sm font-semibold text-foreground">
                          {scorer.name}
                        </span>
                        <Badge variant={scorer.enabled ? "success" : "secondary"} class="shrink-0 text-[10px]">
                          {scorer.enabled ? "Enabled" : "Disabled"}
                        </Badge>
                      </div>

                      <div class="flex flex-wrap items-center gap-1">
                        <Badge variant="outline" class="font-mono text-[10px]">
                          {scorer.kind}
                        </Badge>
                        <Badge variant="secondary" class="font-mono text-[10px] tabular-nums">
                          {`Weight ${scorer.weight}`}
                        </Badge>
                        <Badge variant="outline" class="font-mono text-[10px] tabular-nums">
                          {`Threshold ${scorer.threshold.toFixed(2)}`}
                        </Badge>
                        <Show when={scorer.hardFail}>
                          <Badge variant="destructive" class="text-[10px]">
                            Hard Fail
                          </Badge>
                        </Show>
                        <Show when={implementation()}>
                          {(badge) => (
                            <Badge variant={badge().variant} class="text-[10px]">
                              {badge().label}
                            </Badge>
                          )}
                        </Show>
                      </div>

                      <Show when={scorer.description}>
                        <p class="line-clamp-2 text-xs text-muted-foreground">
                          {scorer.description}
                        </p>
                      </Show>
                    </button>
                  );
                }}
              </For>
            </Show>

            <Show when={availableScorers().length > 0}>
              <section aria-labelledby={availableTitleId} class="flex flex-col gap-2 pt-2">
                <h4 id={availableTitleId} class="text-xs font-medium text-muted-foreground">
                  Available from your code
                </h4>
                <For each={availableScorers()}>
                  {(item) => (
                    <div class="flex items-start justify-between gap-2 rounded-lg border border-dashed border-border p-3">
                      <div class="flex min-w-0 flex-col gap-1">
                        <span class="break-words text-sm font-medium text-foreground">{item.name}</span>
                        <Show when={item.description}>
                          <p class="line-clamp-2 text-xs text-muted-foreground">{item.description}</p>
                        </Show>
                      </div>
                      <Button
                        variant="outline"
                        size="sm"
                        class="shrink-0"
                        aria-label={`Add ${item.name}`}
                        onClick={() => startNewScorer(item)}
                      >
                        Add
                      </Button>
                    </div>
                  )}
                </For>
              </section>
            </Show>
          </CardContent>
        </Card>

        {/* Scorer editor + live preview */}
        <div class="flex min-w-0 flex-col gap-4 @5xl:col-span-8">
          <Card>
            <CardHeader class="flex flex-row items-center justify-between gap-2 p-4 pb-2">
              <CardTitle class="text-sm">
                {creatingNew() ? "Create Scorer" : "Edit Scorer"}
              </CardTitle>
              <Show when={!creatingNew() && selectedId()}>
                <Button
                  variant="ghost"
                  size="sm"
                  loading={deleting()}
                  disabled={deleting()}
                  onClick={() => void handleDelete()}
                  class="text-muted-foreground hover:text-destructive"
                >
                  <IconTrash size={14} />
                  <span>Delete</span>
                </Button>
              </Show>
            </CardHeader>

            <CardContent class="p-4 pt-2">
              <form
                ref={(element) => {
                  formElement = element;
                }}
                noValidate
                onSubmit={(e) => void handleSave(e)}
                class="flex flex-col gap-4"
              >
                <div class="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div class="flex flex-col gap-1.5">
                    <Label for={nameFieldId}>Name</Label>
                    <Input
                      id={nameFieldId}
                      placeholder="e.g. Broadcast Audio Gate"
                      value={name()}
                      onInput={(e) => setName(e.currentTarget.value)}
                    />
                  </div>

                  <Select
                    label="Kind"
                    options={SCORER_KIND_SELECT_OPTIONS}
                    value={kind()}
                    onChange={(next) => setKind(next as EvalScorerKind)}
                  />
                </div>

                <div class="flex flex-col gap-1.5">
                  <Label for={descriptionFieldId}>Description</Label>
                  <Input
                    id={descriptionFieldId}
                    placeholder="Describe what this scorer validates…"
                    value={description()}
                    onInput={(e) => setDescription(e.currentTarget.value)}
                  />
                </div>

                <Show when={kind() === "custom" && props.controller.customScorers() !== undefined}>
                  <Show
                    when={match()?.via === "id"}
                    fallback={
                      <>
                        <Select
                          label="Implementation"
                          placeholder="Choose a registered scorer"
                          options={implementationOptions()}
                          value={descriptor()?.id ?? ""}
                          disabled={!parsedConfig().ok}
                          onChange={selectImplementation}
                        />
                        <Show when={!match()}>
                          <Alert variant="warning">
                            <AlertDescription class="break-words">{unresolvedMessage()}</AlertDescription>
                          </Alert>
                        </Show>
                      </>
                    }
                  >
                    <Badge variant="info" class="self-start">{`Linked by scorer ID (${draftId()})`}</Badge>
                  </Show>
                </Show>
                <Show when={kind() !== "custom" && match()}>
                  <Badge variant="info" class="self-start">{`Overrides ${kind()}`}</Badge>
                </Show>
                <Show when={descriptor()}>{(item) => <ScorerInspector descriptor={item()} />}</Show>
                <Show when={sourceKey()} keyed>
                  {(key) => (
                    <ScorerSourceView
                      scorerName={descriptor()?.name ?? key}
                      load={() => props.controller.getScorerSource(key)}
                    />
                  )}
                </Show>

                <div class="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div class="flex flex-col gap-1.5">
                    <Label for={weightFieldId}>Weight</Label>
                    <Input
                      id={weightFieldId}
                      type="number"
                      min={0}
                      step="0.1"
                      value={weightText()}
                      onInput={(e) => setWeightText(e.currentTarget.value)}
                      class="font-mono tabular-nums"
                    />
                  </div>

                  <div class="flex flex-col gap-1.5">
                    <Label for={thresholdFieldId}>Pass threshold (0–1)</Label>
                    <Input
                      id={thresholdFieldId}
                      type="number"
                      min={0}
                      max={1}
                      step="0.05"
                      value={thresholdText()}
                      onInput={(e) => setThresholdText(e.currentTarget.value)}
                      class="font-mono tabular-nums"
                    />
                  </div>
                </div>

                <div class="flex flex-wrap items-center gap-6 rounded-lg border border-border bg-muted/30 px-3 py-2.5">
                  <Switch checked={enabled()} onChange={setEnabled} label="Enabled" />
                  <Switch checked={hardFail()} onChange={setHardFail} label="Hard Fail" />
                </div>

                <Show when={hasParameters() && descriptor()}>
                  {(item) => (
                    <ScorerParameterFields
                      parameters={item().parameters}
                      config={configObject()}
                      disabled={!parsedConfig().ok}
                      onConfigChange={writeConfig}
                    />
                  )}
                </Show>

                <Collapsible open={advancedOpen()} onOpenChange={setAdvancedOverride}>
                  <CollapsibleTrigger type="button" class={DISCLOSURE_TRIGGER_CLASS}>
                    Advanced JSON
                  </CollapsibleTrigger>
                  <CollapsibleContent class="p-1">
                    <div class="flex flex-col gap-1.5">
                      <div class="flex flex-col gap-1 sm:flex-row sm:items-center sm:justify-between sm:gap-2">
                        <Label for={configFieldId} class="shrink-0">Config (JSON)</Label>
                        <span class="min-w-0 break-words [overflow-wrap:anywhere] font-mono text-[11px] text-muted-foreground sm:text-right">
                          {activeKindMeta().hint}
                        </span>
                      </div>
                      <Textarea
                        id={configFieldId}
                        rows={4}
                        value={configText()}
                        onInput={(e) => setConfigText(e.currentTarget.value)}
                        class="font-mono text-xs"
                      />
                    </div>
                  </CollapsibleContent>
                </Collapsible>

                <Show when={formError()}>
                  {(err) => (
                    <p role="alert" class="text-xs font-medium text-destructive">
                      {err()}
                    </p>
                  )}
                </Show>

                <div class="flex justify-end gap-2">
                  <Button type="submit" loading={saving()}>
                    Save scorer
                  </Button>
                </div>
              </form>
            </CardContent>
          </Card>

          {/* Inline Live Preview Sandbox */}
          <Card>
            <CardHeader class="flex flex-row items-center justify-between gap-2 p-4 pb-2">
              <CardTitle class="text-sm">Live Scorer Preview</CardTitle>
              <div class="flex flex-wrap items-center justify-end gap-2">
                <Show when={descriptor()?.example}>
                  {(example) => (
                    <Button variant="outline" size="sm" onClick={() => loadExample(example())}>
                      Load example
                    </Button>
                  )}
                </Show>
                <Button
                  variant="secondary"
                  size="sm"
                  loading={previewing()}
                  onClick={() => void handlePreview()}
                >
                  <IconPlay size={14} />
                  <span>Preview scorer</span>
                </Button>
              </div>
            </CardHeader>

            <CardContent class="flex flex-col gap-3 p-4 pt-2">
              <div class="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div class="flex flex-col gap-1.5">
                  <Label for={previewPromptId}>Sample prompt</Label>
                  <Textarea
                    id={previewPromptId}
                    rows={2}
                    placeholder="Enter a sample prompt…"
                    value={samplePrompt()}
                    onInput={(e) => setSamplePrompt(e.currentTarget.value)}
                  />
                </div>
                <div class="flex flex-col gap-1.5">
                  <Label for={previewOutputId}>Sample output</Label>
                  <Textarea
                    id={previewOutputId}
                    rows={2}
                    placeholder="Enter a candidate target output…"
                    value={sampleOutput()}
                    onInput={(e) => setSampleOutput(e.currentTarget.value)}
                  />
                </div>
              </div>

              <div class="flex flex-col gap-1.5">
                <Label for={previewExpectedId}>Expected reference (optional)</Label>
                <Input
                  id={previewExpectedId}
                  placeholder="Optional reference answer for deterministic/judge scorers"
                  value={sampleExpected()}
                  onInput={(e) => setSampleExpected(e.currentTarget.value)}
                />
              </div>

              <Collapsible open={jsonOpen()} onOpenChange={setJsonOverride}>
                <CollapsibleTrigger type="button" class={DISCLOSURE_TRIGGER_CLASS}>
                  Structured output
                </CollapsibleTrigger>
                <CollapsibleContent class="p-1">
                  <Field id={previewJsonId} label="Sample output JSON" error={sampleJsonError()}>
                    {(field) => (
                      <Textarea
                        id={field.id}
                        rows={4}
                        placeholder='e.g. {"items":[]}'
                        value={sampleJson()}
                        invalid={field.invalid}
                        aria-describedby={field.describedBy}
                        onInput={(e) => {
                          // Pin the section open, so clearing the text never unmounts the focused field.
                          setJsonOverride(true);
                          setSampleJson(e.currentTarget.value);
                          setSampleJsonError(undefined);
                        }}
                        class="font-mono text-xs"
                      />
                    )}
                  </Field>
                </CollapsibleContent>
              </Collapsible>

              <Show when={previewResult()}>
                {(preview) => (
                  <div
                    role="status"
                    aria-label="Preview result"
                    class="flex flex-col gap-2 rounded-lg border border-border bg-muted/30 p-3"
                  >
                    <div class="flex flex-wrap items-center justify-between gap-2">
                      <div class="flex items-center gap-2">
                        <Badge variant={preview().result.passed ? "success" : "destructive"}>
                          {preview().result.passed ? "Pass" : "Fail"}
                        </Badge>
                        <span class="font-mono text-sm font-semibold text-foreground tabular-nums">
                          {`${preview().result.score.toFixed(2)} (${Math.round(preview().result.score * 100)}%)`}
                        </span>
                        <Show when={preview().result.hardFail}>
                          <Badge variant="destructive" class="text-[10px]">
                            Hard Fail
                          </Badge>
                        </Show>
                      </div>
                      <span class="font-mono text-xs text-muted-foreground tabular-nums">
                        {`${Math.round(preview().result.latencyMs)} ms`}
                      </span>
                    </div>
                    <p class="text-xs leading-relaxed text-muted-foreground">
                      {preview().result.reason}
                    </p>
                    <Show when={preview().result.checks?.length ? preview().result.checks : undefined}>
                      {(checks) => <ScorerCheckList checks={checks()} />}
                    </Show>
                  </div>
                )}
              </Show>
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  );
}

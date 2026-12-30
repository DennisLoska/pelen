import { createEffect, createMemo, createSignal, For, onMount, Show, untrack, type JSX } from "solid-js";
import type { AiModelOverride, AiProviderModels } from "../../chat/index.js";
import { Badge } from "../primitives/badge.js";
import { Button } from "../primitives/button.js";
import { Select, type SelectOption } from "../primitives/select.js";
import { usePelenUi } from "../i18n/index.js";
import { discoveryIssueMessage, discoverySourceLabel } from "./discovery-labels.js";

/** Discovery snapshot consumed by {@link AddLadderStep}. */
export interface AddLadderStepDiscovery {
  result?: AiProviderModels;
  loading: boolean;
  refreshing: boolean;
  failed: boolean;
}

/** Props for the internal {@link AddLadderStep} inline form. */
export interface AddLadderStepProps {
  id: string;
  groupLabel?: string;
  providers: readonly string[];
  providerName: (id: string) => string;
  deployment: readonly AiModelOverride[];
  draft: readonly AiModelOverride[];
  disabled: (route: AiModelOverride) => boolean;
  discoveryFor: (provider: string) => AddLadderStepDiscovery;
  loadModels: (provider: string, refresh?: boolean) => void | Promise<void>;
  saving: boolean;
  onAdd: (route: AiModelOverride) => void;
  onCancel: () => void;
}

/** Inline form for appending a new step to the Route Ladder draft. */
export function AddLadderStep(props: AddLadderStepProps): JSX.Element {
  const ui = usePelenUi();
  const t = () => ui.messages().aiSettings;
  const [provider, setProvider] = createSignal(props.providers[0] ?? "");
  const [model, setModel] = createSignal("");
  let providerContainer: HTMLDivElement | undefined;

  onMount(() => {
    providerContainer?.querySelector<HTMLElement>('[role="combobox"]')?.focus();
  });

  createEffect(() => {
    const available = props.providers;
    if (available.length > 0 && !available.includes(provider())) {
      setProvider(available[0]!);
      setModel("");
    }
  });

  createEffect(() => {
    const current = provider();
    if (current) untrack(() => void props.loadModels(current));
  });

  const info = () => props.discoveryFor(provider());
  const name = () => props.providerName(provider());

  const providerOptions = createMemo<SelectOption[]>(() =>
    props.providers.map((id) => ({ value: id, label: props.providerName(id) })),
  );

  const modelOptions = createMemo<SelectOption[]>(() => {
    const current = provider();
    if (!current) return [];
    const messages = t();
    const used = new Set(
      props.draft.filter((route) => route.provider === current).map((route) => route.model),
    );
    const seen = new Set<string>();
    const items: SelectOption[] = [];

    for (const option of info().result?.models ?? []) {
      if (seen.has(option.model) || used.has(option.model) || props.disabled(option)) continue;
      seen.add(option.model);
      items.push({
        value: option.model,
        label: option.label ?? option.model,
        icon: <Badge variant="outline">{discoverySourceLabel(option.source, messages)}</Badge>,
      });
    }

    for (const route of props.deployment) {
      if (
        route.provider !== current ||
        seen.has(route.model) ||
        used.has(route.model) ||
        props.disabled(route)
      ) {
        continue;
      }
      seen.add(route.model);
      items.push({
        value: route.model,
        label: route.model,
        icon: <Badge variant="outline">{discoverySourceLabel("catalog", messages)}</Badge>,
      });
    }

    return items;
  });

  createEffect(() => {
    const opts = modelOptions();
    const current = model();
    if (opts.some((opt) => opt.value === current)) return;
    setModel(opts[0]?.value ?? "");
  });

  const selectedModel = () => {
    const current = model();
    return modelOptions().some((opt) => opt.value === current) ? current : undefined;
  };

  const exhausted = () =>
    !info().loading &&
    !info().refreshing &&
    !info().failed &&
    info().result !== undefined &&
    modelOptions().length === 0;

  const showRefresh = () =>
    info().failed || info().refreshing || (info().result?.issues.length ?? 0) > 0;

  return (
    <div
      id={props.id}
      role="group"
      aria-label={props.groupLabel ?? t().addFallbackStep}
      class="@container grid gap-3 rounded-lg border border-border bg-muted/30 p-3"
    >
      <div class="grid gap-3 @xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto_auto] @xl:items-end">
        <div ref={(el) => { providerContainer = el; }}>
          <Select
            label={t().providerLabel}
            options={providerOptions()}
            value={provider()}
            disabled={props.saving}
            allowDuplicateSelectionEvents={false}
            onChange={(next) => {
              setProvider(next);
              setModel("");
            }}
          />
        </div>
        <Select
          label={t().modelLabel}
          options={modelOptions()}
          value={model()}
          placeholder={info().loading ? t().loadingModels : t().noAvailableModels}
          disabled={props.saving || modelOptions().length === 0}
          allowDuplicateSelectionEvents={false}
          onChange={setModel}
        />
        <Button
          size="sm"
          class="h-9 w-full @xl:w-auto"
          disabled={props.saving || !selectedModel()}
          onClick={() => {
            const chosen = selectedModel();
            if (chosen) props.onAdd({ provider: provider(), model: chosen });
          }}
        >
          {t().addStep}
        </Button>
        <Button
          variant="outline"
          size="sm"
          class="h-9 w-full @xl:w-auto"
          disabled={props.saving}
          onClick={() => props.onCancel()}
        >
          {t().cancel}
        </Button>
      </div>
      <div role="status" class="grid gap-1 empty:hidden">
        <Show when={info().loading}>
          <span class="text-xs text-muted-foreground">{t().loadingModels}</span>
        </Show>
        <Show when={info().failed}>
          <span class="text-xs text-muted-foreground">
            {discoveryIssueMessage("unavailable", t())}
          </span>
        </Show>
        <For each={info().result?.issues}>
          {(issue) => (
            <span class="text-xs text-muted-foreground">
              {discoveryIssueMessage(issue, t())}
            </span>
          )}
        </For>
        <Show when={exhausted()}>
          <span class="text-xs text-muted-foreground">
            {t().allProviderModelsOnLadder(name())}
          </span>
        </Show>
      </div>
      <Show when={showRefresh()}>
        <div class="flex flex-wrap items-center gap-2">
          <Button
            variant="outline"
            size="sm"
            loading={info().refreshing}
            disabled={props.saving}
            onClick={() => void props.loadModels(provider(), true)}
          >
            {t().refreshModels}
          </Button>
        </div>
      </Show>
    </div>
  );
}

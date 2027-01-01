import { createEffect, createMemo, createSignal, For, on, Show, type Accessor, type JSX } from "solid-js";
import type {
  AiCapabilityModel,
  AiCapabilityProviderStatus,
  AiCapabilityState,
  AiModelOverride,
  AiProviderStatus,
} from "../../chat/index.js";
import { cn } from "../cn.js";
import { usePelenUi, type PelenUiAiSettingsMessages } from "../i18n/index.js";
import { IconAlert, IconCheck, IconRefresh } from "../icons.js";
import { Alert, AlertDescription, AlertTitle } from "../primitives/alert.js";
import { Badge } from "../primitives/badge.js";
import { Button } from "../primitives/button.js";
import { IconButton } from "../primitives/icon-button.js";
import type { AiModelsController } from "./create-models-controller.js";
import { discoveryIssueMessage } from "./discovery-labels.js";
import { routeKey } from "./merge-models.js";
import {
  matchesProviderModelQuery,
  ProviderModelTabs,
  type ProviderModelTabItem,
} from "./provider-model-tabs.js";
import { formatCooldownTime } from "./provider-status-list.js";

type ProviderState = AiProviderStatus["state"];

const STATE_VARIANTS = { ready: "success", cooldown: "warning", unconfigured: "outline" } as const;

function stateLabel(state: ProviderState, messages: PelenUiAiSettingsMessages): string {
  switch (state) {
    case "ready":
      return messages.providerStateReady;
    case "cooldown":
      return messages.providerStateCooldown;
    case "unconfigured":
      return messages.providerStateUnconfigured;
  }
}

function sameRoute(a: AiModelOverride | null, b: AiModelOverride | null): boolean {
  return a !== null && b !== null && a.provider === b.provider && a.model === b.model;
}

function CooldownTime(props: { until: string; class: string }): JSX.Element {
  const ui = usePelenUi();
  return (
    <span class={props.class}>
      {ui.messages().aiSettings.cooldownUntil}{" "}
      <time datetime={props.until}>{formatCooldownTime(props.until, ui.formatLocale())}</time>
    </span>
  );
}

/** Badge that tells where the active route comes from. */
export interface ActiveRouteSource {
  label: string;
  /** Whether the user chose it, in contrast to a deployment default. */
  chosen: boolean;
}

/** Summary of the route that currently serves an AI Capability. */
export function ActiveRoute(props: {
  label: string;
  emptyLabel: string;
  source: ActiveRouteSource;
  effective: AiCapabilityState["effective"];
  status: AiCapabilityState["effectiveStatus"];
  /** Receives the root and makes it focusable from code. */
  ref?: (element: HTMLDivElement) => void;
}): JSX.Element {
  return (
    <div
      ref={(element) => props.ref?.(element)}
      tabIndex={props.ref ? -1 : undefined}
      class="flex flex-col gap-2 rounded-lg border border-border bg-muted/25 p-3 focus-visible:outline-2 focus-visible:outline-ring"
    >
      <div class="flex flex-wrap items-center justify-between gap-2">
        <span class="text-sm font-medium text-foreground">{props.label}</span>
        <Badge variant={props.source.chosen ? "default" : "secondary"}>{props.source.label}</Badge>
      </div>
      <div class="break-all font-mono text-xs text-foreground">
        {props.effective !== null
          ? `${props.effective.provider} / ${props.effective.model}`
          : props.emptyLabel}
      </div>
      <Show when={props.status?.state !== "ready" ? props.status?.cooldownUntil : undefined}>
        {(until) => <CooldownTime until={until()} class="text-xs text-warning" />}
      </Show>
    </div>
  );
}

/** Visible and accessible copy of {@link CapabilityBody}. */
export interface CapabilityBodyLabels {
  activeRoute: string;
  noActiveRoute: string;
  providers: string;
  configured: string;
  notConfigured: string;
  models: string;
  providerTabs: string;
  searchModels: string;
  filterPlaceholder: string;
  noModels: string;
  noModelsMatch: string;
  modelsCount: (count: number) => string;
  defaultModel: string;
  save: string;
  reset: string;
  readOnly: string;
}

/** Picker state that outlives the body, so it survives when the body is unmounted. */
export interface CapabilityPickerState {
  query: Accessor<string>;
  setQuery: (query: string) => void;
  provider: Accessor<string | undefined>;
  setProvider: (provider: string | undefined) => void;
  /** Unsaved choice, or `null` when nothing was picked. */
  selected: Accessor<AiModelOverride | null>;
  setSelected: (route: AiModelOverride | null) => void;
}

/**
 * Creates the state of one model picker.
 *
 * @param savedKey - Identifies the saved choice; an unsaved choice is dropped when it changes.
 */
export function createCapabilityPickerState(savedKey: () => string): CapabilityPickerState {
  const [query, setQuery] = createSignal("");
  const [provider, setProvider] = createSignal<string | undefined>(undefined);
  const [selected, setSelected] = createSignal<AiModelOverride | null>(null);
  // The memo keeps the choice when a snapshot arrives without a new saved choice.
  createEffect(on(createMemo(savedKey), () => setSelected(null), { defer: true }));
  return { query, setQuery, provider, setProvider, selected, setSelected };
}

/** Props for the internal {@link CapabilityBody}. */
export interface CapabilityBodyProps {
  state: AiCapabilityState;
  labels: CapabilityBodyLabels;
  picker: CapabilityPickerState;
  /** Badge next to the active route. */
  source: ActiveRouteSource;
  /** Choice that is already saved, so saving it again is pointless. */
  pinned: AiModelOverride | null;
  /** Choice shown as checked while nothing is picked. */
  current: AiModelOverride | null;
  /** Models to choose from. @default state.catalog */
  catalog?: readonly AiCapabilityModel[];
  /** Resolves a provider ID to its display name. */
  providerName: (id: string) => string;
  /** Whether credentials are configured. @default derived from the provider state */
  isConfigured?: (id: string) => boolean;
  /** Enables a refresh button per provider and shows discovery issues. */
  discovery?: { models: AiModelsController; refreshLabel: (provider: string) => string };
  showProviders: boolean;
  /** Rows and note below the provider list. */
  unsupported?: { providers: readonly AiProviderStatus[]; badge: string; note: string };
  showModels: boolean;
  searchable?: boolean;
  /** Whether a model can be picked. */
  canSelect: boolean;
  canReset: boolean;
  saving: boolean;
  error?: { title: string; description: string };
  /** Shows the save and reset buttons instead of the read-only note. */
  canMutate: boolean;
  onSave: (route: AiModelOverride) => void;
  /** Omit to hide the reset button. */
  onReset?: () => void;
  /** Attribute that holds the provider and model of each choice. @default "data-capability-model" */
  modelAttribute?: `data-${string}`;
  /** Receives the active route, which can take the focus. */
  activeRouteRef?: (element: HTMLDivElement) => void;
  /** Embedded ladder section. */
  children?: JSX.Element;
}

/**
 * Body shared by {@link AiCapabilityCard} and Option 2 of {@link VoiceSettingsCard}: active route,
 * provider availability and a provider-tabbed model picker.
 */
export function CapabilityBody(props: CapabilityBodyProps): JSX.Element {
  const ui = usePelenUi();
  const aiT = () => ui.messages().aiSettings;

  const catalog = (): readonly AiCapabilityModel[] => props.catalog ?? props.state.catalog;
  const query = (): string => (props.searchable === false ? "" : props.picker.query());
  const providerById = createMemo(
    () => new Map(props.state.providers.map((provider) => [provider.id, provider])),
  );
  const isConfigured = (id: string): boolean =>
    props.isConfigured?.(id) ?? providerById().get(id)?.state !== "unconfigured";

  const byProvider = createMemo(() => {
    const grouped = new Map<string, AiCapabilityModel[]>();
    for (const entry of catalog()) {
      const list = grouped.get(entry.provider);
      if (list) list.push(entry);
      else grouped.set(entry.provider, [entry]);
    }
    return grouped;
  });
  const providerOrder = createMemo(() => {
    const grouped = byProvider();
    const listed = props.state.providers.map(({ id }) => id).filter((id) => grouped.has(id));
    return [...new Set([...listed, ...grouped.keys()])];
  });
  const matches = (entry: AiCapabilityModel, needle: string): boolean =>
    matchesProviderModelQuery(
      [props.providerName(entry.provider), entry.provider, entry.model, entry.label, entry.description],
      needle,
    );
  const tabs = createMemo<ProviderModelTabItem[]>(() => {
    const needle = query().trim().toLowerCase();
    return providerOrder().map((id) => {
      const items = byProvider().get(id) ?? [];
      return {
        id,
        label: props.providerName(id),
        countText: String(items.length),
        matchedCount: items.filter((entry) => matches(entry, needle)).length,
      };
    });
  });

  /** Unsaved choice, unless its model was disabled in the meantime. */
  const selected = createMemo(() => {
    const route = props.picker.selected();
    return route !== null && catalog().some((entry) => sameRoute(entry, route)) ? route : null;
  });
  // Without this, the choice would come back when the model is enabled again.
  createEffect(() => {
    if (props.picker.selected() !== null && selected() === null) props.picker.setSelected(null);
  });
  const checkedRoute = (): AiModelOverride | null => selected() ?? props.current;
  const defaultProvider = createMemo(() => {
    const preferred = checkedRoute()?.provider;
    const order = providerOrder();
    return preferred !== undefined && order.includes(preferred) ? preferred : order[0];
  });
  const activeProvider = (): string => {
    const chosen = props.picker.provider();
    return chosen !== undefined && providerOrder().includes(chosen) ? chosen : (defaultProvider() ?? "");
  };

  const isProviderNotLoaded = (provider: AiCapabilityProviderStatus): boolean => {
    if (provider.state !== "ready") return false;
    const models = byProvider().get(provider.id) ?? [];
    if (models.some((entry) => entry.loaded !== undefined)) {
      const steps = props.state.routes.filter((route) => route.provider === provider.id);
      if (steps.length > 0) {
        const known = steps.map((step) => models.find((entry) => entry.model === step.model)?.loaded);
        if (known.some((loaded) => loaded === true)) return false;
        if (known.every((loaded) => loaded === false)) return true;
        return false;
      }
      return !models.some((entry) => entry.loaded === true);
    }
    return provider.loaded === false;
  };

  const renderProviderStateBadge = (provider: AiCapabilityProviderStatus): JSX.Element => (
    <Show
      when={isProviderNotLoaded(provider)}
      fallback={
        <Badge variant={STATE_VARIANTS[provider.state]}>
          {stateLabel(provider.state, aiT())}
        </Badge>
      }
    >
      <Badge variant="outline" class="border-warning/50 bg-transparent text-warning">
        {ui.messages().aiCapabilities.notLoaded}
      </Badge>
    </Show>
  );

  const select = ({ provider, model }: AiModelOverride): void =>
    props.picker.setSelected({ provider, model });
  const canSave = (): boolean =>
    props.canSelect && !props.saving && selected() !== null && !sameRoute(selected(), props.pinned);

  const renderPanel = (providerId: string, activeQuery: () => string): JSX.Element => {
    const info = () => providerById().get(providerId);
    const shown = createMemo(() => {
      const needle = activeQuery().trim().toLowerCase();
      return new Map(
        (byProvider().get(providerId) ?? [])
          .filter((entry) => matches(entry, needle))
          .map((entry) => [routeKey(entry), entry]),
      );
    });
    const shownKeys = createMemo(() => [...shown().keys()]);
    const discovery = () => props.discovery?.models.entry(providerId);
    const issues = () => {
      const entry = discovery();
      const listed = entry?.result?.issues ?? [];
      return entry?.failed && !listed.includes("unavailable") ? [...listed, "unavailable" as const] : listed;
    };

    const handleKeyDown = (event: KeyboardEvent & { currentTarget: HTMLDivElement }): void => {
      const list = [...shown().values()];
      if (!props.canSelect || props.saving || list.length === 0) return;
      const forward = event.key === "ArrowRight" || event.key === "ArrowDown";
      const backward = event.key === "ArrowLeft" || event.key === "ArrowUp";
      if (!forward && !backward && event.key !== "Home" && event.key !== "End") return;
      event.preventDefault();
      let next: number;
      if (event.key === "Home") next = 0;
      else if (event.key === "End") next = list.length - 1;
      else {
        const current = list.findIndex((entry) => sameRoute(entry, checkedRoute()));
        const start = current >= 0 ? current : forward ? -1 : 0;
        next = (start + (forward ? 1 : -1) + list.length) % list.length;
      }
      select(list[next]!);
      event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="radio"]')[next]?.focus();
    };

    return (
      <div class="grid min-w-0 gap-2">
        <div class="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-xs text-muted-foreground">
          <span>{props.labels.modelsCount(shownKeys().length)}</span>
          <div class="flex flex-wrap items-center gap-1.5">
            <Show when={info()}>
              {(provider) => renderProviderStateBadge(provider())}
            </Show>
            <Show when={props.discovery}>
              {(source) => (
                <IconButton
                  variant="ghost"
                  size="sm"
                  touchTarget="compact"
                  label={source().refreshLabel(props.providerName(providerId))}
                  title={aiT().refreshModels}
                  loading={discovery()?.refreshing}
                  onClick={() => void source().models.refresh(providerId)}
                >
                  <Show when={!discovery()?.refreshing}>
                    <IconRefresh size={14} />
                  </Show>
                </IconButton>
              )}
            </Show>
          </div>
        </div>
        <Show
          when={shownKeys().length > 0}
          fallback={<p class="text-sm text-muted-foreground">{props.labels.noModelsMatch}</p>}
        >
          <div
            role="radiogroup"
            aria-label={props.labels.models}
            tabIndex={props.canSelect ? undefined : 0}
            class="max-h-80 divide-y divide-border overflow-y-auto rounded-md border border-border focus-visible:outline-2 focus-visible:outline-ring"
            onKeyDown={handleKeyDown}
          >
            <For each={shownKeys()}>
              {(key) => (
                <Show when={shown().get(key)}>
                  {(entry) => {
                    const checked = () => sameRoute(entry(), checkedRoute());
                    return (
                      <button
                        type="button"
                        role="radio"
                        aria-checked={checked()}
                        disabled={props.saving || !props.canSelect}
                        onClick={() => select(entry())}
                        {...{ [props.modelAttribute ?? "data-capability-model"]: key }}
                        class={cn(
                          "flex w-full items-center justify-between gap-3 px-3 py-2 text-left transition-colors motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-60",
                          checked() ? "bg-primary/5" : "bg-card hover:bg-muted/40",
                        )}
                      >
                        <span class="grid min-w-0 gap-0.5">
                          <span class="flex flex-wrap items-center gap-1.5">
                            <span class="text-sm font-medium text-foreground">
                              {entry().label ?? entry().model}
                            </span>
                            <Show when={entry().default}>
                              {" "}
                              <Badge variant="secondary">{props.labels.defaultModel}</Badge>
                            </Show>
                            <Show when={info() !== undefined && !isConfigured(providerId)}>
                              {" "}
                              <Badge variant="outline" class="border-warning/50 bg-transparent text-warning">
                                {props.labels.notConfigured}
                              </Badge>
                            </Show>
                            <Show when={entry().loaded === false}>
                              {" "}
                              <Badge variant="outline" class="border-warning/50 bg-transparent text-warning">
                                {ui.messages().aiCapabilities.notLoaded}
                              </Badge>
                            </Show>
                            <Show when={entry().dimensions}>
                              {(count) => (
                                <>
                                  {" "}
                                  <Badge variant="outline">
                                    {ui.messages().aiCapabilities.dimensions(count())}
                                  </Badge>
                                </>
                              )}
                            </Show>
                          </span>
                          {" "}
                          <span class="break-all font-mono text-xs text-muted-foreground">
                            {entry().model}
                          </span>
                          <Show when={entry().description}>
                            {(description) => (
                              <>
                                {" "}
                                <span class="text-xs text-muted-foreground">{description()}</span>
                              </>
                            )}
                          </Show>
                        </span>
                        <span
                          aria-hidden="true"
                          class={cn(
                            "flex size-5 shrink-0 items-center justify-center rounded-full border transition-colors motion-reduce:transition-none",
                            checked()
                              ? "border-primary bg-primary text-primary-foreground"
                              : "border-input bg-background",
                          )}
                        >
                          <Show when={checked()}>
                            <IconCheck size={12} />
                          </Show>
                        </span>
                      </button>
                    );
                  }}
                </Show>
              )}
            </For>
          </div>
        </Show>
        <Show when={props.discovery}>
          <div role="status" class="grid gap-1 empty:hidden">
            <For each={issues()}>
              {(issue) => (
                <span class="text-xs text-muted-foreground">{discoveryIssueMessage(issue, aiT())}</span>
              )}
            </For>
          </div>
        </Show>
      </div>
    );
  };

  return (
    <>
      <Show when={props.error}>
        {(error) => (
          <Alert variant="destructive">
            <IconAlert size={16} />
            <AlertTitle>{error().title}</AlertTitle>
            <AlertDescription>{error().description}</AlertDescription>
          </Alert>
        )}
      </Show>

      <ActiveRoute
        label={props.labels.activeRoute}
        emptyLabel={props.labels.noActiveRoute}
        source={props.source}
        effective={props.state.effective}
        status={props.state.effectiveStatus}
        ref={props.activeRouteRef}
      />

      <Show when={props.showProviders}>
        <div class="flex flex-col gap-2">
          <span class="text-xs font-medium uppercase tracking-wide text-muted-foreground">
            {props.labels.providers}
          </span>
          <ul aria-label={props.labels.providers} class="grid gap-2">
            <For each={props.state.providers}>
              {(provider) => (
                <li class="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-card px-3 py-2 text-sm">
                  <div class="flex min-w-0 items-center gap-2">
                    <span class="truncate font-medium text-foreground">
                      {provider.label ?? provider.id}
                    </span>
                    <Show when={provider.kind}>
                      <span class="font-mono text-xs text-muted-foreground">{provider.kind}</span>
                    </Show>
                  </div>
                  <div class="flex flex-wrap items-center gap-1.5">
                    <Badge variant={isConfigured(provider.id) ? "success" : "outline"}>
                      {isConfigured(provider.id) ? props.labels.configured : props.labels.notConfigured}
                    </Badge>
                    {renderProviderStateBadge(provider)}
                    <Show when={provider.cooldownUntil}>
                      {(until) => <CooldownTime until={until()} class="text-xs text-muted-foreground" />}
                    </Show>
                  </div>
                </li>
              )}
            </For>
            <For each={props.unsupported?.providers}>
              {(provider) => (
                <li class="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border/60 bg-muted/20 px-3 py-2 text-sm opacity-75">
                  <span class="truncate font-medium text-muted-foreground">
                    {provider.label ?? provider.id}
                  </span>
                  <Badge variant="outline">{props.unsupported?.badge}</Badge>
                </li>
              )}
            </For>
          </ul>
          <Show when={props.unsupported}>
            {(unsupported) => <p class="text-xs text-muted-foreground">{unsupported().note}</p>}
          </Show>
        </div>
      </Show>

      <Show when={props.showModels}>
        <div class="flex flex-col gap-2">
          <span class="text-xs font-medium uppercase tracking-wide text-muted-foreground">
            {props.labels.models}
          </span>
          <Show
            when={catalog().length > 0}
            fallback={<p class="text-sm text-muted-foreground">{props.labels.noModels}</p>}
          >
            <ProviderModelTabs
              tabs={tabs()}
              query={query()}
              onQueryChange={props.picker.setQuery}
              activeProvider={activeProvider()}
              onActiveProviderChange={props.picker.setProvider}
              searchable={props.searchable}
              searchLabel={props.labels.searchModels}
              searchPlaceholder={props.labels.filterPlaceholder}
              tabsLabel={props.labels.providerTabs}
              defaultProvider={defaultProvider()}
              renderPanel={renderPanel}
            />
          </Show>
        </div>

        <Show
          when={props.canMutate}
          fallback={<p class="text-xs text-muted-foreground">{props.labels.readOnly}</p>}
        >
          <div class="flex flex-wrap items-center gap-2 pt-1">
            <Button
              type="button"
              size="sm"
              loading={props.saving}
              disabled={!canSave()}
              onClick={() => {
                const selected = props.picker.selected();
                if (selected !== null && canSave()) props.onSave(selected);
              }}
            >
              {props.labels.save}
            </Button>
            <Show when={props.onReset}>
              {(onReset) => (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={!props.canReset || props.saving}
                  onClick={() => onReset()()}
                >
                  {props.labels.reset}
                </Button>
              )}
            </Show>
          </div>
        </Show>
      </Show>

      {props.children}
    </>
  );
}

import { createEffect, createMemo, createSignal, createUniqueId, For, onCleanup, Show, type JSX } from "solid-js";
import type { AiCapabilityModel, AiRoute } from "../../chat/index.js";
import { cn } from "../cn.js";
import { usePelenUi } from "../i18n/index.js";
import { IconRefresh } from "../icons.js";
import { Badge } from "../primitives/badge.js";
import { Button } from "../primitives/button.js";
import { SettingsBlock } from "./capability-block.js";
import type { AiModelEnabledResult, AiSettingsController } from "./create-ai-settings.js";
import { discoveryIssueMessage } from "./discovery-labels.js";
import { formatCooldownTime } from "./format-time.js";
import { keepOrder, managedModels, matchesQuery, routeKey } from "./merge-models.js";
import { ProviderModelTabs } from "./provider-model-tabs.js";
import { useBlockSettings } from "./settings-context.js";

/** Props for {@link ModelManager}. */
export interface ModelManagerProps {
  /** Shows a search field above the provider tabs. @default true */
  searchable?: boolean;
  /**
   * Settings to use instead of those of the nearest {@link AiSettingsProvider}. Read once.
   * @default undefined
   */
  settings?: AiSettingsController;
  /** Additional classes merged onto the root element. */
  class?: string;
}

/** One model with the switch that enables it. */
function ModelRow(props: {
  settings: AiSettingsController;
  row: AiCapabilityModel;
  providerName: string;
  pending: boolean;
  onToggle: (route: AiRoute, enabled: boolean) => void;
}): JSX.Element {
  const ui = usePelenUi();
  const t = () => ui.messages().aiSettings;
  const reasonId = createUniqueId();
  const models = () => props.settings.snapshot()?.models;
  const includes = (routes: readonly AiRoute[] | undefined): boolean =>
    routes?.some((route) => routeKey(route) === routeKey(props.row)) ?? false;
  const enabled = () => !includes(models()?.disabled);
  const inUse = () => includes(models()?.inUse);
  // A model that is in use stays focusable, so that the reason can be read.
  const locked = () => enabled() && inUse();
  const name = () => props.row.label ?? props.row.model;

  return (
    <li class="flex items-center justify-between gap-3 py-1.5 pl-3 pr-1">
      <div class="grid min-w-0 gap-0.5">
        <span class="flex flex-wrap items-center gap-x-2 gap-y-1">
          <span class={cn("break-words text-sm", enabled() ? "text-foreground" : "text-muted-foreground")}>{name()}</span>
          <Show when={inUse()}>
            <Badge variant="outline">{t().inUseBadge}</Badge>
          </Show>
        </span>
        <Show when={name() !== props.row.model}>
          {" "}
          <span class="break-all font-mono text-xs text-muted-foreground">{props.row.model}</span>
        </Show>
        <Show when={locked()}>
          <span id={reasonId} class="sr-only">{t().usedByLadder}</span>
        </Show>
      </div>
      <Show when={models()?.editable}>
        <button
          type="button"
          role="switch"
          aria-checked={enabled()}
          aria-disabled={locked() ? "true" : undefined}
          aria-busy={props.pending ? "true" : undefined}
          aria-describedby={locked() ? reasonId : undefined}
          aria-label={t().enableModelAria(props.row.model, props.providerName)}
          title={locked() ? t().usedByLadder : undefined}
          onClick={() => { if (!locked()) props.onToggle(props.row, !enabled()); }}
          class={cn(
            "inline-flex size-11 shrink-0 cursor-pointer items-center justify-center rounded-md focus-visible:outline-2 focus-visible:outline-ring",
            locked() && "cursor-not-allowed opacity-50",
          )}
        >
          <span
            aria-hidden="true"
            class={cn(
              "inline-flex h-5 w-9 items-center rounded-full border-2 border-transparent transition-colors motion-reduce:transition-none",
              enabled() ? "bg-primary" : "bg-input",
            )}
          >
            <span
              class={cn(
                "size-4 rounded-full bg-background shadow-sm transition-transform motion-reduce:transition-none",
                enabled() && "translate-x-4",
              )}
            />
          </span>
        </button>
      </Show>
    </li>
  );
}

/**
 * Lets users enable and disable the text models of every registered provider. Disabled models disappear
 * from every {@link ModelPicker} and {@link FallbackLadderEditor}.
 *
 * @remarks A model that a ladder uses cannot be disabled until the ladder changes. The switches are
 * hidden when the server does not let users change models. The models of a provider are discovered when
 * its tab is shown.
 * @example
 * ```tsx
 * import { AiSettingsProvider, ModelManager } from "@pelen/kit/ui";
 *
 * const view = (
 *   <AiSettingsProvider>
 *     <ModelManager />
 *   </AiSettingsProvider>
 * );
 * ```
 */
export function ModelManager(props: ModelManagerProps): JSX.Element {
  const ui = usePelenUi();
  const t = () => ui.messages().aiSettings;
  const settings = useBlockSettings(props);
  const text = settings.capability("chat");
  const [query, setQuery] = createSignal("");
  const [chosen, setChosen] = createSignal<string>();
  const [refreshing, setRefreshing] = createSignal(false);
  const [announcement, setAnnouncement] = createSignal("");
  const [pending, setPending] = createSignal<readonly string[]>([]);
  const [failure, setFailure] = createSignal<{ provider: string; result: AiModelEnabledResult }>();
  let disposed = false;
  onCleanup(() => { disposed = true; });
  // Another server: its settings have to load first.
  createEffect(() => {
    if (settings.snapshot() === undefined) setFailure(undefined);
  });

  // Every registered provider stays listed, so enabling its last model never removes the tab.
  const providers = createMemo(() => settings.snapshot()?.providers ?? []);
  const active = (): string =>
    providers().find(({ id }) => id === chosen())?.id ?? providers()[0]?.id ?? "";
  createEffect(() => {
    const provider = active();
    if (provider !== "") text.loadModels(provider);
  });

  const rowsByProvider = createMemo<ReadonlyMap<string, readonly AiCapabilityModel[]>>((previous) => {
    const snapshot = settings.snapshot();
    return new Map(providers().map(({ id }) => [id, snapshot === undefined ? [] : keepOrder(
      (previous.get(id) ?? []).map(routeKey),
      managedModels(id, snapshot.capabilities.chat?.catalog ?? [], snapshot.models, text.models(id).result),
    )]));
  }, new Map());
  const matching = (provider: string): readonly AiCapabilityModel[] =>
    (rowsByProvider().get(provider) ?? []).filter((row) =>
      matchesQuery([settings.providerName(provider), row.provider, row.model, row.label], props.searchable === false ? "" : query()));
  const disabled = createMemo(() => new Set(settings.snapshot()?.models.disabled.map(routeKey)));
  const enabledCount = (provider: string): number =>
    (rowsByProvider().get(provider) ?? []).filter((row) => !disabled().has(routeKey(row))).length;
  const tabs = createMemo(() => providers().map(({ id }) => ({
    id,
    label: settings.providerName(id),
    countText: `${enabledCount(id)}/${rowsByProvider().get(id)?.length ?? 0}`,
    matchedCount: matching(id).length,
  })));

  const toggle = async ({ provider, model }: AiRoute, enabled: boolean): Promise<void> => {
    const key = routeKey({ provider, model });
    setFailure(undefined);
    setPending((keys) => [...keys, key]);
    const result = await settings.setModelEnabled({ provider, model, enabled });
    if (disposed) return;
    setPending((keys) => keys.filter((_, index) => index !== keys.indexOf(key)));
    if (result === "saved") setAnnouncement(t().modelEnabledAnnouncement(model, enabled));
    else if (result !== "aborted") setFailure({ provider, result });
  };
  const refresh = async (): Promise<void> => {
    const all = providers().map(({ id }) => id);
    setRefreshing(true);
    setAnnouncement("");
    await Promise.all(all.map((id) => text.refreshModels(id)));
    if (disposed) return;
    setRefreshing(false);
    setAnnouncement(all.some((id) => text.models(id).failed)
      ? t().modelsRefreshPartialFailureAnnouncement
      : t().modelsRefreshedAnnouncement);
  };

  const panel = (provider: string): JSX.Element => {
    const entry = () => text.models(provider);
    const name = () => settings.providerName(provider);
    const byKey = createMemo(() => new Map(matching(provider).map((row) => [routeKey(row), row])));
    const keys = createMemo(() => [...byKey().keys()]);
    return (
      <div class="grid min-w-0 gap-2">
        <div class="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-xs text-muted-foreground">
          <span>{t().enabledCount(enabledCount(provider), rowsByProvider().get(provider)?.length ?? 0)}</span>
          <Show when={entry().result?.checkedAt}>
            {(checkedAt) => (
              <span>
                {t().lastChecked}{" "}
                <time datetime={checkedAt()}>{formatCooldownTime(checkedAt(), ui.formatLocale())}</time>
              </span>
            )}
          </Show>
        </div>
        <div role="status" class="grid gap-1 text-xs text-muted-foreground empty:hidden">
          <Show when={entry().loading}><p>{t().loadingModels}</p></Show>
          <Show when={entry().failed}><p>{discoveryIssueMessage("unavailable", t())}</p></Show>
          <For each={entry().result?.issues}>{(issue) => <p>{discoveryIssueMessage(issue, t())}</p>}</For>
        </div>
        <Show when={failure()?.provider === provider ? failure() : undefined}>
          {(failed) => (
            <p role="alert" class="text-sm text-destructive">
              {failed().result === "in_use" ? t().modelInUseError : t().modelUpdateError}
            </p>
          )}
        </Show>
        <Show
          when={keys().length > 0}
          fallback={<Show when={!entry().loading}><p class="text-sm text-muted-foreground">{t().noModelsMatch}</p></Show>}
        >
          <ul
            role="list"
            aria-label={t().providerModelsList(name())}
            tabIndex={settings.snapshot()?.models.editable ? undefined : 0}
            class="max-h-80 divide-y divide-border overflow-y-auto rounded-md border border-border focus-visible:outline-2 focus-visible:outline-ring"
          >
            <For each={keys()}>
              {(key) => (
                <Show when={byKey().get(key)}>
                  {(row) => (
                    <ModelRow
                      settings={settings}
                      row={row()}
                      providerName={name()}
                      pending={pending().includes(key)}
                      onToggle={(route, enabled) => void toggle(route, enabled)}
                    />
                  )}
                </Show>
              )}
            </For>
          </ul>
        </Show>
      </div>
    );
  };

  return (
    <SettingsBlock settings={settings} label={t().modelsTitle} class={props.class}>
      <ProviderModelTabs
        tabs={tabs()}
        query={query()}
        onQueryChange={setQuery}
        activeProvider={active()}
        onActiveProviderChange={setChosen}
        searchable={props.searchable !== false}
        searchLabel={t().searchModels}
        searchPlaceholder={t().filterModelsPlaceholder}
        tabsLabel={t().providerLabel}
        action={
          <Button variant="outline" size="sm" loading={refreshing()} onClick={() => void refresh()}>
            <Show when={!refreshing()}><IconRefresh size={14} /></Show>
            {t().refreshModels}
          </Button>
        }
        renderPanel={panel}
      />
      <div class="sr-only" aria-live="polite">{announcement()}</div>
    </SettingsBlock>
  );
}

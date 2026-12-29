import { createMemo, createSignal, createUniqueId, For, onCleanup, Show, type JSX } from "solid-js";
import type { AiCatalogModel, AiModelSettings, AiProviderStatus } from "../../chat/index.js";
import { cn } from "../cn.js";
import { usePelenUi } from "../i18n/index.js";
import { Badge } from "../primitives/badge.js";
import { Button } from "../primitives/button.js";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "../primitives/card.js";
import { Input } from "../primitives/input.js";
import { Label } from "../primitives/label.js";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "../primitives/tabs.js";
import {
  getModelsControllerErrorKind,
  type AiModelsController,
} from "./create-models-controller.js";
import { discoveryIssueMessage, discoverySourceLabel } from "./discovery-labels.js";
import { keepOrder, managedModels, routeKey, type SelectableModel } from "./merge-models.js";
import { formatCooldownTime } from "./provider-status-list.js";

/** Props for {@link ModelManager}. */
export interface ModelManagerProps {
  /** Registered providers, in display order. */
  providers: readonly AiProviderStatus[];
  /** Selectable models from the AI Settings Snapshot. */
  catalog: readonly AiCatalogModel[];
  /** Disabled Models, in-use Routes and whether changes can be saved. */
  modelSettings: AiModelSettings;
  /** Shared model discovery and change controller. */
  models: AiModelsController;
  /** Additional classes merged onto the card. */
  class?: string;
}

function matchesModelQuery(
  providerName: string,
  row: SelectableModel,
  needle: string,
): boolean {
  if (needle === "") return true;
  return [providerName, row.provider, row.model, row.label ?? ""]
    .some((text) => text.toLowerCase().includes(needle));
}

interface ProviderSectionProps extends Omit<ModelManagerProps, "providers" | "class"> {
  provider: string;
  name: string;
  query: string;
  announce(message: string): void;
}

function ProviderSection(props: ProviderSectionProps): JSX.Element {
  const ui = usePelenUi();
  const t = () => ui.messages().aiSettings;
  const entry = () => props.models.entry(props.provider);
  const rows = createMemo<SelectableModel[]>(
    (previous) => keepOrder(
      previous.map(routeKey),
      managedModels(props.provider, props.catalog, props.modelSettings, entry().result),
    ),
    [],
  );
  const byKey = createMemo(() => new Map(rows().map((row) => [routeKey(row), row])));
  const disabled = createMemo(() => new Set(props.modelSettings.disabled.map(routeKey)));
  const shown = createMemo(() => {
    const needle = props.query.trim().toLowerCase();
    return rows()
      .filter((row) => matchesModelQuery(props.name, row, needle))
      .map(routeKey);
  });
  const enabledCount = () => rows().filter((row) => !disabled().has(routeKey(row))).length;
  const localizedError = () => {
    const kind = getModelsControllerErrorKind(props.models, props.provider);
    if (kind === "in_use") return t().modelInUseError;
    if (kind === "update_failed") return t().modelUpdateError;
    return props.models.error(props.provider);
  };

  return (
    <section aria-label={t().providerModelsSection(props.name)} class="grid min-w-0 gap-2">
      <div class="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-xs text-muted-foreground">
        <span>{t().enabledCount(enabledCount(), rows().length)}</span>
        <Show when={entry().result?.checkedAt}>
          {(checkedAt) => (
            <span>
              {t().lastChecked}{" "}
              <time datetime={checkedAt()}>
                {formatCooldownTime(checkedAt(), ui.formatLocale())}
              </time>
            </span>
          )}
        </Show>
      </div>
      <Show when={entry().loading}>
        <p class="text-xs text-muted-foreground">{t().loadingModels}</p>
      </Show>
      <Show when={entry().failed}>
        <p class="text-xs text-muted-foreground">{discoveryIssueMessage("unavailable", t())}</p>
      </Show>
      <For each={entry().result?.issues}>
        {(issue) => <p class="text-xs text-muted-foreground">{discoveryIssueMessage(issue, t())}</p>}
      </For>
      <Show when={localizedError()}>
        {(message) => (
          <p role="alert" class="rounded-md border border-destructive/50 px-3 py-2 text-sm text-destructive">
            {message()}
          </p>
        )}
      </Show>
      <Show
        when={shown().length > 0}
        fallback={<p class="text-sm text-muted-foreground">{t().noModelsMatch}</p>}
      >
        <ul
          role="list"
          aria-label={t().providerModelsList(props.name)}
          tabIndex={props.modelSettings.editable ? undefined : 0}
          class="max-h-80 divide-y divide-border overflow-y-auto rounded-md border border-border focus-visible:outline-2 focus-visible:outline-ring"
        >
          <For each={shown()}>
            {(key) => (
              <Show when={byKey().get(key)}>
                {(row) => {
                  const reasonId = createUniqueId();
                  const enabled = () => !disabled().has(key);
                  const reason = () => props.modelSettings.inUse
                    .filter((route) => routeKey(route) === key)
                    .map((route) =>
                      route.usedBy === "override" ? t().usedByOverride : t().usedByLadder,
                    )
                    .join(" ");
                  const locked = () => enabled() && reason() !== "";
                  const toggle = async (): Promise<void> => {
                    if (locked()) return;
                    const { provider, model } = row();
                    const next = !enabled();
                    if (await props.models.setEnabled({ provider, model, enabled: next })) {
                      props.announce(t().modelEnabledAnnouncement(model, next));
                    }
                  };
                  return (
                    <li class="flex items-center justify-between gap-3 px-3 py-2">
                      <div class="grid min-w-0 gap-1">
                        <Show when={row().label}>
                          {(label) => <span class="text-sm font-medium text-foreground">{label()}</span>}
                        </Show>
                        <span class="break-all font-mono text-xs text-foreground">{row().model}</span>
                        <div class="flex flex-wrap gap-1 empty:hidden">
                          <Show when={row().source}>
                            {(source) => (
                              <Badge variant="outline">
                                {discoverySourceLabel(source(), t())}
                              </Badge>
                            )}
                          </Show>
                          <Show when={reason()}>
                            <Badge variant="secondary">{t().inUseBadge}</Badge>
                          </Show>
                          <Show when={!enabled()}>
                            <Badge variant="outline">{t().disabledBadge}</Badge>
                          </Show>
                        </div>
                        <Show when={reason()}>
                          <span id={reasonId} class="text-xs text-muted-foreground">{reason()}</span>
                        </Show>
                      </div>
                      <Show when={props.modelSettings.editable}>
                        <button
                          type="button"
                          role="switch"
                          aria-checked={enabled() ? "true" : "false"}
                          aria-disabled={locked() ? "true" : undefined}
                          aria-busy={props.models.pending(row()) ? "true" : undefined}
                          aria-describedby={reason() ? reasonId : undefined}
                          aria-label={t().enableModelAria(row().model, props.name)}
                          onClick={() => void toggle()}
                          class={cn(
                            "inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center rounded-md",
                            "focus-visible:outline-2 focus-visible:outline-ring",
                            locked() && "cursor-not-allowed opacity-60",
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
                }}
              </Show>
            )}
          </For>
        </ul>
      </Show>
    </section>
  );
}

/**
 * Model Manager: organizes each provider's Eligible Models under provider tabs with a single
 * height-limited scrollable list so users can enable or disable models without stacking lists.
 *
 * @remarks Models in use cannot be disabled until the active route changes. Switches are hidden
 * when `modelSettings.editable` is `false`.
 * @example
 * ```tsx
 * import { createAiSettings, ModelManager } from "@pelen/kit/ui";
 * import { Show } from "solid-js";
 *
 * export function Models() {
 *   const settings = createAiSettings({ apiBase: "/api" });
 *   void settings.refresh().then(() => {
 *     settings.models?.ensure(settings.snapshot()?.providers.map((provider) => provider.id) ?? []);
 *   });
 *   return (
 *     <Show when={settings.snapshot()?.modelSettings}>
 *       {(modelSettings) => (
 *         <ModelManager
 *           providers={settings.snapshot()?.providers ?? []}
 *           catalog={settings.snapshot()?.catalog ?? []}
 *           modelSettings={modelSettings()}
 *           models={settings.models!}
 *         />
 *       )}
 *     </Show>
 *   );
 * }
 * ```
 */
export function ModelManager(props: ModelManagerProps): JSX.Element {
  const ui = usePelenUi();
  const t = () => ui.messages().aiSettings;
  const searchId = createUniqueId();
  const [query, setQuery] = createSignal("");
  const [selectedProvider, setSelectedProvider] = createSignal(props.providers[0]?.id ?? "");
  const [refreshing, setRefreshing] = createSignal(false);
  const [announcement, setAnnouncement] = createSignal("");
  let disposed = false;
  onCleanup(() => { disposed = true; });

  const providerIds = createMemo(() => props.providers.map((provider) => provider.id));
  const activeProvider = createMemo(() => {
    const current = selectedProvider();
    if (props.providers.some((provider) => provider.id === current)) return current;
    return props.providers[0]?.id ?? "";
  });
  const disabled = createMemo(() => new Set(props.modelSettings.disabled.map(routeKey)));
  const providerSummaries = createMemo(() => {
    const needle = query().trim().toLowerCase();
    const disabledSet = disabled();
    return props.providers.map((provider) => {
      const name = provider.label ?? provider.id;
      const rows = managedModels(
        provider.id,
        props.catalog,
        props.modelSettings,
        props.models.entry(provider.id).result,
      );
      const enabled = rows.filter((row) => !disabledSet.has(routeKey(row))).length;
      const matched = needle === ""
        ? rows.length
        : rows.filter((row) => matchesModelQuery(name, row, needle)).length;
      return { id: provider.id, name, total: rows.length, enabled, matched };
    });
  });

  const providerSummaryById = createMemo(() => {
    const map = new Map<string, { id: string; name: string; total: number; enabled: number; matched: number }>();
    for (const item of providerSummaries()) {
      map.set(item.id, item);
    }
    return map;
  });
  const nameOf = (id: string) => props.providers.find((provider) => provider.id === id)?.label ?? id;

  const handleSearchInput = (value: string): void => {
    setQuery(value);
    const needle = value.trim().toLowerCase();
    if (needle === "") return;
    const summaries = providerSummaries();
    const current = summaries.find((item) => item.id === activeProvider());
    if (current && current.matched > 0) return;
    const firstMatch = summaries.find((item) => item.matched > 0);
    if (firstMatch) setSelectedProvider(firstMatch.id);
  };

  const refresh = async (): Promise<void> => {
    const ids = providerIds();
    setRefreshing(true);
    setAnnouncement("");
    await Promise.all(ids.map((id) => props.models.refresh(id)));
    if (disposed) return;
    setRefreshing(false);
    setAnnouncement(ids.some((id) => props.models.entry(id).failed)
      ? t().modelsRefreshPartialFailureAnnouncement
      : t().modelsRefreshedAnnouncement);
  };

  return (
    <Card class={props.class}>
      <CardHeader>
        <div class="flex flex-wrap items-center justify-between gap-2">
          <CardTitle>{t().modelsTitle}</CardTitle>
          <Button variant="outline" size="sm" loading={refreshing()} onClick={() => void refresh()}>
            {t().refreshModels}
          </Button>
        </div>
        <CardDescription>{t().modelsDescription}</CardDescription>
      </CardHeader>
      <CardContent class="@container grid gap-4">
        <div class="grid gap-1.5">
          <Label for={searchId}>{t().searchModels}</Label>
          <Input
            id={searchId}
            type="text"
            placeholder={t().filterModelsPlaceholder}
            value={query()}
            onInput={(event) => handleSearchInput(event.currentTarget.value)}
          />
        </div>
        <Show when={providerIds().length > 0}>
          <Tabs
            value={activeProvider()}
            onChange={setSelectedProvider}
            class="gap-3"
          >
            <TabsList aria-label={t().providerLabel} class="w-fit max-w-full">
              <For each={providerIds()}>
                {(id) => {
                  const summary = () => providerSummaryById().get(id);
                  const isSearching = () => query().trim() !== "";
                  const isSelected = () => activeProvider() === id;
                  const countText = () => {
                    const item = summary();
                    if (!item) return "0/0";
                    return isSearching() ? String(item.matched) : `${item.enabled}/${item.total}`;
                  };
                  const dimmed = () => isSearching() && (summary()?.matched ?? 0) === 0;
                  return (
                    <TabsTrigger value={id} class="gap-1.5">
                      <span>{nameOf(id)}</span>
                      <span
                        aria-hidden="true"
                        data-tab-count=""
                        class={cn(
                          "rounded-full px-1.5 py-0.5 text-[11px] leading-none font-normal tabular-nums",
                          isSelected()
                            ? "bg-muted text-foreground"
                            : "bg-background/70 text-muted-foreground",
                          dimmed() && "opacity-50",
                        )}
                      >
                        {countText()}
                      </span>
                    </TabsTrigger>
                  );
                }}
              </For>
            </TabsList>
            <For each={providerIds()}>
              {(id) => (
                <TabsContent value={id} class="mt-0">
                  <ProviderSection
                    provider={id}
                    name={nameOf(id)}
                    query={query()}
                    catalog={props.catalog}
                    modelSettings={props.modelSettings}
                    models={props.models}
                    announce={setAnnouncement}
                  />
                </TabsContent>
              )}
            </For>
          </Tabs>
        </Show>
        <div class="sr-only" aria-live="polite">{announcement()}</div>
      </CardContent>
    </Card>
  );
}

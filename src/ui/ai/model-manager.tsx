import { createMemo, createSignal, createUniqueId, For, onCleanup, Show, type JSX } from "solid-js";
import type { AiCatalogModel, AiModelSettings, AiProviderStatus } from "../../chat/index.js";
import { cn } from "../cn.js";
import { Badge } from "../primitives/badge.js";
import { Button } from "../primitives/button.js";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "../primitives/card.js";
import { Input } from "../primitives/input.js";
import { Label } from "../primitives/label.js";
import { Select } from "../primitives/select.js";
import type { AiModelsController } from "./create-models-controller.js";
import { issueMessages, sourceLabels } from "./discovery-labels.js";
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

const ALL_PROVIDERS = "*";
const usedByReasons = {
  override: "Used by the active model override.",
  ladder: "Used by the fallback ladder. Change the ladder first.",
} as const;

interface ProviderSectionProps extends Omit<ModelManagerProps, "providers" | "class"> {
  provider: string;
  name: string;
  query: string;
  announce(message: string): void;
}

function ProviderSection(props: ProviderSectionProps): JSX.Element {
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
      .filter((row) => [props.name, row.provider, row.model, row.label ?? ""]
        .some((text) => text.toLowerCase().includes(needle)))
      .map(routeKey);
  });
  const enabledCount = () => rows().filter((row) => !disabled().has(routeKey(row))).length;

  return (
    <section aria-label={`${props.name} models`} class="grid min-w-0 gap-2">
      <div class="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <span class="text-sm font-medium text-foreground">{props.name}</span>
        <span class="text-xs text-muted-foreground">
          {`${enabledCount()} of ${rows().length} enabled`}
          <Show when={entry().result?.checkedAt}>
            {(checkedAt) => (
              <> · Last checked <time datetime={checkedAt()}>{formatCooldownTime(checkedAt())}</time></>
            )}
          </Show>
        </span>
      </div>
      <Show when={entry().loading}>
        <p class="text-xs text-muted-foreground">Loading models…</p>
      </Show>
      <Show when={entry().failed}>
        <p class="text-xs text-muted-foreground">{issueMessages.unavailable}</p>
      </Show>
      <For each={entry().result?.issues}>
        {(issue) => <p class="text-xs text-muted-foreground">{issueMessages[issue]}</p>}
      </For>
      <Show when={props.models.error(props.provider)}>
        {(message) => (
          <p role="alert" class="rounded-md border border-destructive/50 px-3 py-2 text-sm text-destructive">
            {message()}
          </p>
        )}
      </Show>
      <Show
        when={shown().length > 0}
        fallback={<p class="text-sm text-muted-foreground">No models match</p>}
      >
        <ul
          role="list"
          aria-label={`${props.name} model list`}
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
                    .map((route) => usedByReasons[route.usedBy])
                    .join(" ");
                  const locked = () => enabled() && reason() !== "";
                  const toggle = async (): Promise<void> => {
                    if (locked()) return;
                    const { provider, model } = row();
                    const next = !enabled();
                    if (await props.models.setEnabled({ provider, model, enabled: next })) {
                      props.announce(`${model} ${next ? "enabled" : "disabled"}.`);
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
                            {(source) => <Badge variant="outline">{sourceLabels[source()]}</Badge>}
                          </Show>
                          <Show when={reason()}><Badge variant="secondary">In use</Badge></Show>
                          <Show when={!enabled()}><Badge variant="outline">Disabled</Badge></Show>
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
                          aria-label={`Enable ${row().model} from ${props.name}`}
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
 * Model Manager: lists the Eligible Models of every provider and lets users choose which can be selected.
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
  const searchId = createUniqueId();
  const [query, setQuery] = createSignal("");
  const [filter, setFilter] = createSignal(ALL_PROVIDERS);
  const [refreshing, setRefreshing] = createSignal(false);
  const [announcement, setAnnouncement] = createSignal("");
  let disposed = false;
  onCleanup(() => { disposed = true; });

  const nameOf = (id: string) => props.providers.find((provider) => provider.id === id)?.label ?? id;
  const shown = createMemo(() => props.providers
    .map((provider) => provider.id)
    .filter((id) => filter() === ALL_PROVIDERS || id === filter()));

  const refresh = async (): Promise<void> => {
    const ids = shown();
    setRefreshing(true);
    setAnnouncement("");
    await Promise.all(ids.map((id) => props.models.refresh(id)));
    if (disposed) return;
    setRefreshing(false);
    setAnnouncement(ids.some((id) => props.models.entry(id).failed)
      ? "Some providers could not be refreshed."
      : "Models refreshed.");
  };

  return (
    <Card class={props.class}>
      <CardHeader>
        <div class="flex flex-wrap items-center justify-between gap-2">
          <CardTitle>Models</CardTitle>
          <Button variant="outline" size="sm" loading={refreshing()} onClick={() => void refresh()}>
            Refresh models
          </Button>
        </div>
        <CardDescription>
          Choose which models can be selected. New models are enabled automatically.
        </CardDescription>
      </CardHeader>
      <CardContent class="@container grid gap-5">
        <div class="grid items-end gap-3 @md:grid-cols-[minmax(0,1fr)_14rem]">
          <div class="grid gap-2">
            <Label for={searchId}>Search models</Label>
            <Input
              id={searchId}
              type="text"
              placeholder="Filter by model or label…"
              value={query()}
              onInput={(event) => setQuery(event.currentTarget.value)}
            />
          </div>
          <Select
            ariaLabel="Provider"
            value={filter()}
            onChange={setFilter}
            options={[
              { value: ALL_PROVIDERS, label: "All providers" },
              ...props.providers.map(({ id }) => ({ value: id, label: nameOf(id) })),
            ]}
          />
        </div>
        <For each={shown()}>
          {(id) => (
            <ProviderSection
              provider={id}
              name={nameOf(id)}
              query={query()}
              catalog={props.catalog}
              modelSettings={props.modelSettings}
              models={props.models}
              announce={setAnnouncement}
            />
          )}
        </For>
        <div class="sr-only" aria-live="polite">{announcement()}</div>
      </CardContent>
    </Card>
  );
}

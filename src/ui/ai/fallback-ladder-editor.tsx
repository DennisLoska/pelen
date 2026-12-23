import {
  batch,
  createEffect,
  createMemo,
  createSignal,
  createUniqueId,
  For,
  on,
  onCleanup,
  Show,
  untrack,
  type JSX,
} from "solid-js";
import type {
  AiLadderClient,
  AiLadderState,
  AiModelOverride,
  AiProviderModels,
  AiProviderModelSource,
  AiProviderStatus,
  AiSettingsSnapshot,
} from "../../chat/index.js";
import { Badge } from "../primitives/badge.js";
import { Button } from "../primitives/button.js";
import { Card, CardContent, CardHeader, CardTitle } from "../primitives/card.js";
import { Select, type SelectOption } from "../primitives/select.js";
import {
  isModelsControllerUnsupported,
  type AiModelsController,
} from "./create-models-controller.js";
import { issueMessages, sourceLabels } from "./discovery-labels.js";
import { routeKey } from "./merge-models.js";
import { isAiProviderModels, isAiSettingsSnapshot } from "./validate-snapshot.js";

/** Props for {@link FallbackLadderEditor}. */
export interface FallbackLadderEditorProps {
  /** Deployment routes, saved Ladder Override, and revision from the AI Settings Snapshot. */
  state: AiLadderState;
  /** Provider statuses used as advisory context for each route. */
  providers: readonly AiProviderStatus[];
  /** Active Model Override that takes precedence over the Route Ladder. */
  activeOverride: AiModelOverride | null;
  /** Transport for Ladder editing and model discovery. Omit for a read-only view. */
  client?: AiLadderClient;
  /** Shared model discovery; when omitted, models load on interaction through `client`. */
  models?: AiModelsController;
  /** Disabled Models hidden from the model choices. */
  disabled?: readonly AiModelOverride[];
  /** Called with the updated AI Settings Snapshot after a write succeeds. */
  onSaved?: (snapshot: AiSettingsSnapshot) => void;
  /** Called to fetch a current AI Settings Snapshot when a write conflicts. */
  onReload?: () => void | Promise<void>;
  /** Additional classes merged onto the editor card. */
  class?: string;
}

const statusVariants = { ready: "success", cooldown: "warning", unconfigured: "outline" } as const;

const writeMessages = {
  conflict: "The saved ladder changed. Review the latest revision before saving again.",
  invalid: "The ladder could not be saved. Check that each provider and model is eligible.",
  unavailable: "Could not update the fallback ladder. Try again.",
};

type WriteFailure = keyof typeof writeMessages;

type Discovery = {
  result?: AiProviderModels;
  request?: AbortController;
  refreshing?: boolean;
  failed?: boolean;
};

const routesFor = (state: AiLadderState): readonly AiModelOverride[] => state.saved ?? state.deployment;

function sameRoutes(a: readonly AiModelOverride[], b: readonly AiModelOverride[]): boolean {
  return (
    a.length === b.length &&
    a.every((route, index) => route.provider === b[index]?.provider && route.model === b[index]?.model)
  );
}

function writeFailure(cause: unknown): WriteFailure {
  if (typeof cause === "object" && cause !== null) {
    const { status, data } = cause as { status?: unknown; data?: { code?: unknown } };
    if (status === 409 || data?.code === "CONFLICT") return "conflict";
    if (status === 400 || data?.code === "BAD_REQUEST") return "invalid";
  }
  return "unavailable";
}

/**
 * Displays the Route Ladder and lets users configure a Ladder Override with a Ladder client.
 *
 * @remarks Eligible Models load on interaction, and changes stay in the draft until saved.
 * @example
 * ```tsx
 * import { FallbackLadderEditor } from "@pelen/kit/ui";
 * import type { AiLadderState } from "@pelen/kit/chat";
 *
 * declare const state: AiLadderState;
 * const view = <FallbackLadderEditor state={state} providers={[]} activeOverride={null} />;
 * ```
 */
export function FallbackLadderEditor(props: FallbackLadderEditorProps): JSX.Element {
  const [base, setBase] = createSignal(props.state);
  const [draft, setDraft] = createSignal(routesFor(props.state));
  const [saving, setSaving] = createSignal(false);
  const [failure, setFailure] = createSignal<WriteFailure>();
  const [announcement, setAnnouncement] = createSignal("");
  const [discovery, setDiscovery] = createSignal(new Map<string, Discovery>());
  const requestedProviders = new Map<string, boolean>();
  let disposed = false;
  let activeSave: AbortController | undefined;
  let alert: HTMLDivElement | undefined;

  const sharedModels = () =>
    props.models !== undefined && !isModelsControllerUnsupported(props.models) ? props.models : undefined;

  const dirty = createMemo(() => !sameRoutes(draft(), routesFor(base())));
  const canRebase = () => props.state.revision !== base().revision;
  const providers = createMemo(() => draft().map((route) => route.provider));
  const providerStatus = (id: string) => props.providers.find((provider) => provider.id === id);
  const providerName = (id: string) => providerStatus(id)?.label ?? id;
  const removed = createMemo(() =>
    props.state.deployment.filter((route) => !providers().includes(route.provider)),
  );

  const resetDraft = (state: AiLadderState) => batch(() => {
    setBase(state);
    setDraft(routesFor(state));
    setFailure(undefined);
  });

  createEffect(on(() => props.state, (state) => {
    if (!dirty() && !saving() && failure() !== "conflict") resetDraft(state);
  }, { defer: true }));

  const abortRequests = () => {
    activeSave?.abort();
    for (const entry of discovery().values()) entry.request?.abort();
  };
  onCleanup(() => {
    disposed = true;
    abortRequests();
    requestedProviders.clear();
  });
  createEffect(on(() => props.client, () => {
    abortRequests();
    activeSave = undefined;
    requestedProviders.clear();
    batch(() => {
      setSaving(false);
      setDiscovery(new Map());
      resetDraft(props.state);
    });
  }, { defer: true }));

  const edit = (routes: readonly AiModelOverride[]) => {
    setDraft(routes);
    if (!dirty() && failure() !== "conflict") resetDraft(props.state);
  };

  const isDisabled = (route: AiModelOverride) =>
    props.disabled?.some((item) => routeKey(item) === routeKey(route)) ?? false;
  const discoveryFor = (provider: string) => {
    const shared = sharedModels();
    if (shared) return shared.entry(provider);
    const local = discovery().get(provider);
    return {
      result: local?.result,
      loading: local?.request !== undefined && !local.refreshing,
      refreshing: local?.refreshing ?? false,
      failed: local?.failed ?? false,
    };
  };

  const loadModels = async (provider: string, refresh = false) => {
    const shared = sharedModels();
    if (shared) {
      requestedProviders.set(provider, refresh || requestedProviders.get(provider) === true);
      if (refresh) void shared.refresh(provider);
      else shared.ensure([provider]);
      return;
    }
    requestedProviders.delete(provider);
    const client = props.client;
    const previous = discovery().get(provider);
    if (!client || (!refresh && previous) || previous?.refreshing) return;

    const request = new AbortController();
    const update = (entry: Discovery) => setDiscovery((current) => new Map(current).set(provider, entry));
    update({ result: previous?.result, request, refreshing: refresh });
    previous?.request?.abort();
    const isCurrent = () =>
      props.client === client && !request.signal.aborted &&
      discovery().get(provider)?.request === request;
    try {
      const result = await (refresh
        ? client.refreshModels(provider, request.signal)
        : client.models(provider, request.signal));
      if (!isCurrent()) return;
      if (!isAiProviderModels(result, provider)) {
        update({ result: previous?.result, failed: true });
        return;
      }
      update({ result });
    } catch {
      if (isCurrent()) update({ result: previous?.result, failed: true });
    }
  };

  createEffect(on(sharedModels, (next, prev) => {
    if (prev !== undefined && next === undefined) {
      const pending = [...requestedProviders.entries()];
      requestedProviders.clear();
      for (const [provider, refresh] of pending) {
        if (providers().includes(provider) || removed().some((route) => route.provider === provider)) {
          void loadModels(provider, refresh);
        }
      }
    }
  }));

  const addBackRoute = (route: AiModelOverride): AiModelOverride | undefined => {
    if (!isDisabled(route)) return route;
    const option = discoveryFor(route.provider).result?.models.find((item) => !isDisabled(item));
    return option && { provider: option.provider, model: option.model };
  };
  createEffect(() => {
    for (const route of removed()) {
      if (isDisabled(route)) untrack(() => void loadModels(route.provider));
    }
  });

  const reload = async () => {
    try {
      await props.onReload?.();
    } catch {
      // Keep the conflict and draft available for another reload.
    }
  };

  const review = async () => {
    const client = props.client;
    const revision = base().revision;
    if (!canRebase()) await reload();
    if (disposed || props.client !== client || saving() || base().revision !== revision || !canRebase()) return;
    if (!dirty()) {
      resetDraft(props.state);
      return;
    }
    batch(() => {
      setBase(props.state);
      setFailure(undefined);
    });
  };

  const save = async (routes: readonly AiModelOverride[] | null) => {
    const client = props.client;
    if (!client || saving()) return;
    const request = new AbortController();
    activeSave = request;
    setSaving(true);
    setFailure(undefined);
    const isCurrent = () => props.client === client && !request.signal.aborted;
    let snapshot: AiSettingsSnapshot;
    try {
      snapshot = await client.save({ expectedRevision: base().revision, routes }, request.signal);
      if (!isCurrent()) return;
      if (!isAiSettingsSnapshot(snapshot)) throw new Error("Invalid AI settings response.");
    } catch (cause) {
      if (!isCurrent()) return;
      const kind = writeFailure(cause);
      setFailure(kind);
      alert?.focus();
      if (kind === "conflict") void reload();
      return;
    } finally {
      if (activeSave === request) {
        activeSave = undefined;
        if (isCurrent()) setSaving(false);
      }
    }
    resetDraft(snapshot.ladderSettings ?? props.state);
    props.onSaved?.(snapshot);
  };

  return (
    <Card class={props.class}>
      <CardHeader>
        <CardTitle>Fallback ladder</CardTitle>
      </CardHeader>
      <CardContent class="grid gap-4">
        <Show when={props.activeOverride}>
          {(pin) => (
            <p class="rounded-md border border-border bg-muted/50 px-3 py-2 text-sm text-foreground">
              Chat is pinned to {pin().model}. Clear the model override to use this ladder.
            </p>
          )}
        </Show>
        <Show when={props.state.invalid}>
          <p class="rounded-md border border-warning/50 px-3 py-2 text-sm text-foreground">
            The saved ladder is no longer valid under the deployment policy.
            {props.client ? " Save an updated ladder or reset to deployment defaults." : " Routing uses deployment defaults."}
          </p>
        </Show>
        <ol role="list" aria-label="Fallback routes" class="grid gap-2">
          <For each={providers()}>
            {(provider, index) => {
              const status = () => providerStatus(provider)?.state;
              const model = createMemo(() => draft().find((route) => route.provider === provider)?.model ?? "");
              const savedModel = () => props.state.saved?.find((route) => route.provider === provider)?.model;
              const deploymentModel = () => props.state.deployment.find((route) => route.provider === provider)?.model;
              const statusNote = () => {
                if (!status()) return undefined;
                if (model() !== (savedModel() ?? deploymentModel())) {
                  return "Provider status is advisory for this unsaved route.";
                }
                if (props.state.invalid && model() !== deploymentModel()) {
                  return "Provider status reflects the deployment route.";
                }
                return undefined;
              };
              const info = () => discoveryFor(provider);
              const models = () => info().result?.models ?? [];
              const selectedSource = (): AiProviderModelSource | undefined =>
                models().find((option) => option.model === model())?.source ??
                (model() === savedModel() ? "saved" : model() === deploymentModel() ? "catalog" : undefined);
              const options = createMemo<SelectOption[]>(() => {
                const items = models()
                  .filter((option) =>
                    option.model === model() || option.model === savedModel() || !isDisabled(option))
                  .map((option) => ({
                    value: option.model,
                    label: option.label ?? option.model,
                    icon: <Badge variant="outline">{sourceLabels[option.source]}</Badge>,
                  }));
                const saved = savedModel();
                if (saved && !props.state.invalid && !items.some((item) => item.value === saved)) {
                  items.push({
                    value: saved,
                    label: saved,
                    icon: <Badge variant="outline">{sourceLabels.saved}</Badge>,
                  });
                }
                if (items.some((item) => item.value === model())) return items;
                return [{ value: model(), label: model(), icon: undefined }, ...items];
              });
              let up: HTMLButtonElement | undefined;
              let down: HTMLButtonElement | undefined;

              const move = (offset: -1 | 1) => {
                const start = index();
                const end = start + offset;
                const routes = [...draft()];
                if (end < 0 || end >= routes.length) return;
                const [route] = routes.splice(start, 1);
                if (!route) return;
                routes.splice(end, 0, route);
                edit(routes);
                setAnnouncement(`Moved ${providerName(provider)} to position ${end + 1} of ${routes.length}`);
                const focus = end === 0 || (offset === 1 && end < routes.length - 1) ? down : up;
                focus?.focus();
              };

              return (
                <li role="listitem" class="grid min-w-0 gap-3 rounded-md border border-border bg-background px-3 py-2.5">
                  <div class="flex flex-wrap items-center justify-between gap-2">
                    <div class="flex flex-wrap items-center gap-2">
                      <span class="text-sm font-medium text-foreground">{providerName(provider)}</span>
                      <Show when={index() === 0}><Badge variant="secondary">Default</Badge></Show>
                      <Show when={status()} fallback={<Badge variant="outline">Status unavailable</Badge>}>
                        {(value) => <Badge variant={statusVariants[value()]}>{value()}</Badge>}
                      </Show>
                    </div>
                    <Show when={props.client}>
                      <div class="flex flex-wrap gap-1">
                        <Button
                          ref={(el) => { up = el; }}
                          variant="outline"
                          size="sm"
                          aria-label={`Move ${providerName(provider)} up`}
                          disabled={saving() || index() === 0}
                          onClick={() => move(-1)}
                        >
                          Up
                        </Button>
                        <Button
                          ref={(el) => { down = el; }}
                          variant="outline"
                          size="sm"
                          aria-label={`Move ${providerName(provider)} down`}
                          disabled={saving() || index() === draft().length - 1}
                          onClick={() => move(1)}
                        >
                          Down
                        </Button>
                        <Button
                          variant="ghost"
                          size="sm"
                          disabled={saving() || draft().length <= 1}
                          aria-label={`Remove ${providerName(provider)}`}
                          onClick={() => edit(draft().filter((route) => route.provider !== provider))}
                        >
                          Remove
                        </Button>
                      </div>
                    </Show>
                  </div>
                  <Show when={props.client} fallback={<span class="break-all font-mono text-sm text-foreground">{model()}</span>}>
                    <div class="grid items-end gap-2 sm:grid-cols-[minmax(0,1fr)_auto]">
                      <div onFocusIn={() => void loadModels(provider)}>
                        <Select
                          ariaLabel={`Model for ${providerName(provider)}`}
                          options={options()}
                          value={model()}
                          disabled={saving()}
                          allowDuplicateSelectionEvents={false}
                          onOpenChange={(open) => { if (open) void loadModels(provider); }}
                          onChange={(value) => {
                            if (value === model()) return;
                            edit(draft().map((route) =>
                              route.provider === provider ? { provider, model: value } : route,
                            ));
                          }}
                        />
                      </div>
                      <Button variant="outline" size="sm" class="h-9 justify-self-start"
                        aria-label={`Refresh models for ${providerName(provider)}`}
                        loading={info().refreshing} disabled={saving()}
                        onClick={() => void loadModels(provider, true)}>Refresh models</Button>
                    </div>
                    <div class="flex flex-wrap items-center gap-2 empty:hidden">
                      <Show when={selectedSource()}>
                        {(source) => <Badge variant="outline">{sourceLabels[source()]}</Badge>}
                      </Show>
                      <Show when={statusNote()}>
                        {(note) => <span class="text-xs text-muted-foreground">{note()}</span>}
                      </Show>
                    </div>
                    <div role="status" class="grid gap-1 empty:hidden">
                      <Show when={info().loading}>
                        <span class="text-xs text-muted-foreground">Loading models…</span>
                      </Show>
                      <Show when={info().failed}>
                        <span class="text-xs text-muted-foreground">{issueMessages.unavailable}</span>
                      </Show>
                      <For each={info().result?.issues}>
                        {(issue) => <span class="text-xs text-muted-foreground">{issueMessages[issue]}</span>}
                      </For>
                    </div>
                  </Show>
                </li>
              );
            }}
          </For>
        </ol>
        <div class="sr-only" aria-live="polite">{announcement()}</div>
        <Show when={props.client}>
          <Show when={removed().length > 0}>
            <div class="flex flex-wrap items-center gap-2">
              <span class="text-sm text-muted-foreground">Add back to ladder</span>
              <For each={removed()}>
                {(route) => {
                  const noteId = createUniqueId();
                  const blocked = () => addBackRoute(route) === undefined;
                  return (
                    <>
                      <Button variant="outline" size="sm" disabled={saving() || blocked()}
                        aria-describedby={blocked() ? noteId : undefined}
                        onClick={() => {
                          const next = addBackRoute(route);
                          if (next) edit([...draft(), next]);
                        }}>Add {providerName(route.provider)}</Button>
                      <Show when={blocked()}>
                        <span id={noteId} class="text-xs text-muted-foreground">
                          {discoveryFor(route.provider).loading
                            ? "Loading models…"
                            : `${providerName(route.provider)} has no enabled models. Enable one in Models first.`}
                        </span>
                      </Show>
                    </>
                  );
                }}
              </For>
            </div>
          </Show>
          <Show when={failure()}>
            {(kind) => (
              <div ref={(el) => { alert = el; }} role="alert" tabIndex={-1}
                class="rounded-md border border-destructive/50 px-3 py-2 text-sm text-destructive focus-visible:outline-2 focus-visible:outline-ring">
                {writeMessages[kind()]}
              </div>
            )}
          </Show>
          <Show when={failure() === "conflict" || failure() === "invalid" || (dirty() && canRebase())}>
            <Button class="justify-self-start" variant="outline" size="sm"
              disabled={saving() || (!canRebase() && !props.onReload)} onClick={() => void review()}>
              {canRebase() ? "Use latest revision" : "Reload and review latest"}
            </Button>
          </Show>
          <div class="flex flex-wrap items-center gap-2 border-t border-border pt-3">
            <Button size="sm" disabled={!dirty()} loading={saving()} onClick={() => void save(draft())}>Save ladder</Button>
            <Button size="sm" variant="outline" disabled={!dirty() || saving()} onClick={() => resetDraft(props.state)}>Discard changes</Button>
            <Button size="sm" variant="ghost" disabled={saving()} onClick={() => void save(null)}>Reset to defaults</Button>
          </div>
        </Show>
      </CardContent>
    </Card>
  );
}

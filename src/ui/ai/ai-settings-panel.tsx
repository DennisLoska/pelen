import {
  createEffect,
  createMemo,
  createSignal,
  Match,
  on,
  onCleanup,
  Show,
  Switch,
  untrack,
  type JSX,
} from "solid-js";
import type {
  AiLadderClient,
  AiModelOverride,
  AiModelsClient,
  AiSettingsClient,
  AiSettingsSnapshot,
} from "../../chat/index.js";
import { usePelenApi } from "../api/pelen-api.js";
import { cn } from "../cn.js";
import { IconAlert } from "../icons.js";
import { Alert, AlertDescription, AlertTitle } from "../primitives/alert.js";
import { Badge } from "../primitives/badge.js";
import { Button } from "../primitives/button.js";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "../primitives/card.js";
import { Skeleton } from "../primitives/skeleton.js";
import {
  createAiSettings,
  getAiSettingsErrorKind,
  getAiSettingsInternalActions,
  type AiSettingsController,
  type AiSettingsErrorKind,
} from "./create-ai-settings.js";
import {
  createModelsController,
  isModelsControllerUnsupported,
  type AiModelsController,
} from "./create-models-controller.js";
import { FallbackLadderEditor } from "./fallback-ladder-editor.js";
import { keepOrder, routeKey, selectableModels, type SelectableModel } from "./merge-models.js";
import { ModelManager } from "./model-manager.js";
import { ModelPicker } from "./model-picker.js";
import { formatCooldownTime, ProviderStatusList } from "./provider-status-list.js";

function ladderSummary(snapshot: AiSettingsSnapshot): string {
  const routes = snapshot.ladderRoutes;
  if (
    routes !== undefined &&
    routes.length > 0 &&
    new Set(routes.map((route) => route.provider)).size < routes.length
  ) {
    return routes.map((route) => `${route.provider}/${route.model}`).join(" → ");
  }
  return snapshot.ladder.join(" → ");
}

/** Props for {@link AiSettingsPanel}. */
export interface AiSettingsPanelProps {
  /** Controlled AI Settings Snapshot; when omitted, the panel uses a client, endpoint or API Base if available. */
  snapshot?: AiSettingsSnapshot;
  /** Custom AI Settings client transport (e.g. tRPC/RPC adapter) used when `snapshot` is omitted. */
  client?: AiSettingsClient;
  /** Ladder editing and model discovery transport used with a controlled snapshot. */
  ladderClient?: AiLadderClient;
  /** Called with the updated controlled snapshot after saving or resetting the Ladder Override. */
  onLadderSaved?: (snapshot: AiSettingsSnapshot) => void;
  /** Model discovery and Disabled Model transport used with a controlled snapshot. */
  modelsClient?: AiModelsClient;
  /** Called with the updated controlled snapshot after a model is enabled or disabled. */
  onModelsSaved?: (snapshot: AiSettingsSnapshot) => void;
  /** AI Settings endpoint URL used when `snapshot` and `client` are omitted. */
  endpoint?: string;
  /**
   * API Base whose AI Settings endpoint is fetched when `snapshot`, `client` and `endpoint` are omitted.
   * Without it (and outside a `PelenApiProvider`) the panel renders without fetching.
   * @default undefined — uses the nearest {@link PelenApiProvider} if present.
   */
  apiBase?: string;
  /** Custom `fetch` implementation passed to {@link createAiSettings} in endpoint/API Base mode. */
  fetch?: typeof fetch;
  /** Called when the user saves a Model Override (after the request in client/endpoint mode). */
  onSaveOverride?: (o: AiModelOverride) => void | Promise<void>;
  /** Called when the user resets to Deployment Defaults (after the request in client/endpoint mode). */
  onResetOverride?: () => void | Promise<void>;
  /** Called when the user clicks Refresh (after the request in client/endpoint mode). */
  onRefresh?: () => void | Promise<void>;
  /** Additional classes merged onto the root container. */
  class?: string;
}

/**
 * Lothendil-inspired AI Settings panel displaying the Active AI Model, a {@link ModelPicker},
 * a {@link ProviderStatusList}, a {@link FallbackLadderEditor} when Ladder settings are present,
 * and a {@link ModelManager} when model settings are present.
 * Supports controlled `snapshot` mode and self-managed
 * `client`, `endpoint` or API Base mode. The target precedence is `snapshot` > `client` >
 * `endpoint` > `apiBase` > the nearest `PelenApiProvider` (Pelen API Context); with none of
 * them the panel stays inert and never fetches.
 *
 * @remarks In self-managed mode the panel creates its own {@link createAiSettings}
 * controller and loads the AI Settings Snapshot on mount. In controlled mode it uses the supplied
 * callbacks and Ladder client.
 * @example
 * ```tsx
 * import { AiSettingsPanel, PelenApiProvider } from "@pelen/kit/ui";
 *
 * // The panel fetches "/api/ai/settings" from the Pelen API Context.
 * const Settings = () => (
 *   <PelenApiProvider apiBase="/api">
 *     <AiSettingsPanel />
 *   </PelenApiProvider>
 * );
 * ```
 * @example
 * ```tsx
 * import { AiSettingsPanel } from "@pelen/kit/ui";
 *
 * const view = (
 *   <AiSettingsPanel
 *     endpoint="https://example.com/api/ai-settings"
 *     onSaveOverride={(override) => console.log("pinned", override.provider, override.model)}
 *   />
 * );
 * ```
 */
export function AiSettingsPanel(props: AiSettingsPanelProps): JSX.Element {
  const api = usePelenApi();
  const [controlledSaving, setControlledSaving] = createSignal(false);
  const [controlledRefreshing, setControlledRefreshing] = createSignal(false);
  const [controlledError, setControlledError] = createSignal<AiSettingsErrorKind | null>(null);
  const [endpointCallbackError, setEndpointCallbackError] = createSignal<{
    ctrl: AiSettingsController;
    kind: AiSettingsErrorKind;
  } | null>(null);
  let endpointCallbackSeq = 0;

  const controller = createMemo<AiSettingsController | undefined>(() => {
    if (props.snapshot !== undefined) {
      return undefined;
    }
    const client = props.client;
    if (client !== undefined) {
      return untrack(() => {
        const ctrl = createAiSettings({ client });
        void ctrl.refresh();
        return ctrl;
      });
    }
    const fetchFn = props.fetch;
    const fetchOpt = fetchFn !== undefined ? { fetch: fetchFn } : {};
    const endpoint = props.endpoint;
    const apiBase = props.apiBase ?? api?.apiBase;
    const target =
      endpoint !== undefined
        ? { endpoint, ...fetchOpt }
        : apiBase !== undefined
          ? { apiBase, ...fetchOpt }
          : undefined;
    if (target === undefined) {
      return undefined;
    }
    return untrack(() => {
      const ctrl = createAiSettings(target);
      void ctrl.refresh();
      return ctrl;
    });
  });

  let disposed = false;
  onCleanup(() => {
    disposed = true;
  });

  const isLoading = (): boolean => controller()?.loading() ?? controlledRefreshing();
  const isSaving = (): boolean => controller()?.saving() ?? controlledSaving();
  const activeEndpointCallbackError = (): AiSettingsErrorKind | undefined => {
    const ctrl = controller();
    const err = endpointCallbackError();
    return ctrl && err?.ctrl === ctrl ? err.kind : undefined;
  };
  const hasError = (): boolean => {
    const ctrl = controller();
    return ctrl
      ? ctrl.error() || activeEndpointCallbackError() !== undefined
      : controlledError() !== null;
  };
  const errorKind = (): AiSettingsErrorKind | undefined => {
    const ctrl = controller();
    if (ctrl) {
      return ctrl.error() ? getAiSettingsErrorKind(ctrl) : activeEndpointCallbackError();
    }
    return controlledError() ?? undefined;
  };

  const runControlledAction = async (
    isBusy: () => boolean,
    setBusy: (value: boolean) => void,
    failureKind: AiSettingsErrorKind,
    fn: (() => void | Promise<void>) | undefined,
  ): Promise<void> => {
    if (disposed || isBusy() || !fn) {
      return;
    }
    setBusy(true);
    setControlledError(null);
    try {
      await fn();
    } catch {
      if (!disposed) {
        setControlledError(failureKind);
      }
    } finally {
      if (!disposed) {
        setBusy(false);
      }
    }
  };

  const runEndpointAction = async (
    ctrl: AiSettingsController,
    request: (actions: NonNullable<ReturnType<typeof getAiSettingsInternalActions>>) => Promise<boolean>,
    failureKind: AiSettingsErrorKind,
    onSuccess: (() => void | Promise<void>) | undefined,
  ): Promise<void> => {
    const actions = getAiSettingsInternalActions(ctrl);
    if (!actions) {
      return;
    }
    endpointCallbackSeq += 1;
    setEndpointCallbackError(null);
    const ok = await request(actions);
    if (ok && !disposed && controller() === ctrl && onSuccess) {
      const callbackSeq = ++endpointCallbackSeq;
      try {
        await onSuccess();
      } catch {
        if (!disposed && controller() === ctrl && callbackSeq === endpointCallbackSeq) {
          setEndpointCallbackError({ ctrl, kind: failureKind });
        }
      }
    }
  };

  const handleSave = async (override: AiModelOverride): Promise<void> => {
    const ctrl = controller();
    if (ctrl) {
      await runEndpointAction(
        ctrl,
        (actions) => actions.save(override),
        "mutate",
        props.onSaveOverride ? () => props.onSaveOverride?.(override) : undefined,
      );
      return;
    }
    const onSave = props.onSaveOverride;
    await runControlledAction(
      controlledSaving,
      setControlledSaving,
      "mutate",
      onSave ? () => onSave(override) : undefined,
    );
  };

  const handleReset = async (): Promise<void> => {
    const ctrl = controller();
    if (ctrl) {
      await runEndpointAction(ctrl, (actions) => actions.reset(), "mutate", props.onResetOverride);
      return;
    }
    await runControlledAction(
      controlledSaving,
      setControlledSaving,
      "mutate",
      props.onResetOverride,
    );
  };

  const handleRefresh = async (): Promise<void> => {
    const ctrl = controller();
    if (ctrl) {
      await runEndpointAction(ctrl, (actions) => actions.refresh(), "load", props.onRefresh);
      return;
    }
    await runControlledAction(
      controlledRefreshing,
      setControlledRefreshing,
      "load",
      props.onRefresh,
    );
  };

  const controlledModels = createModelsController({
    client: () => (disposed ? undefined : props.modelsClient),
    snapshot: () => props.snapshot,
    begin: () => 0,
    commit: (snapshot) => props.onModelsSaved?.(snapshot),
    settled: (failed) => { if (failed) void handleRefresh(); },
  });
  createEffect(on(() => props.modelsClient, () => controlledModels.reset(), { defer: true }));
  onCleanup(() => controlledModels.reset());

  const activeSnapshot = (): AiSettingsSnapshot | undefined =>
    props.snapshot !== undefined
      ? controlledModels.view(props.snapshot)
      : controller()?.snapshot();

  const activeModels = (): AiModelsController | undefined => {
    if (activeSnapshot()?.modelSettings === undefined) return undefined;
    const ctrl = controller();
    const models = ctrl ? ctrl.models : props.modelsClient && controlledModels;
    return models !== undefined && !isModelsControllerUnsupported(models) ? models : undefined;
  };
  createEffect(() => {
    activeModels()?.ensure(activeSnapshot()?.providers.map((provider) => provider.id) ?? []);
  });
  const pickerCatalog = createMemo<SelectableModel[]>((previous) => {
    const snapshot = activeSnapshot();
    const models = activeModels();
    if (snapshot === undefined) return [];
    if (models === undefined) return snapshot.catalog;
    return keepOrder(previous.map(routeKey), selectableModels(snapshot, (id) => models.entry(id)));
  }, []);
  const discovering = () =>
    activeSnapshot()?.providers.some((provider) => activeModels()?.entry(provider.id).loading) ?? false;

  const refreshHandler = (): (() => Promise<void>) | undefined => {
    if (!controller() && !props.onRefresh) {
      return undefined;
    }
    return handleRefresh;
  };

  return (
    <div class={cn("grid gap-6", props.class)}>
      <Switch>
        <Match when={activeSnapshot()}>
          {(snap) => {
            const effectiveStatus = (): AiSettingsSnapshot["effectiveStatus"] =>
              snap().effectiveStatus ?? (snap().effective
                ? snap().providers.find((provider) => provider.id === snap().effective?.provider)
                : undefined);

            const isEffectiveUnavailable = (): boolean => {
              if (snap().effective === null) {
                return true;
              }
              const provider = effectiveStatus();
              return provider !== undefined && provider.state !== "ready";
            };

            return (
              <>
                <Show when={hasError()}>
                  <Show
                    when={errorKind() === "load"}
                    fallback={
                      <Alert variant="destructive">
                        <IconAlert size={16} />
                        <AlertTitle>Could not update AI settings.</AlertTitle>
                        <AlertDescription>Please try again.</AlertDescription>
                      </Alert>
                    }
                  >
                    <Alert variant="destructive">
                      <IconAlert size={16} />
                      <AlertTitle>Could not load AI settings.</AlertTitle>
                      <AlertDescription class="flex flex-wrap items-center justify-between gap-3">
                        <span>Check your connection and try again.</span>
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() => void handleRefresh()}
                        >
                          Try again
                        </Button>
                      </AlertDescription>
                    </Alert>
                  </Show>
                </Show>

                <Card>
                  <CardHeader>
                    <div class="flex flex-wrap items-center justify-between gap-2">
                      <CardTitle>Active AI Model</CardTitle>
                      <Badge variant={snap().source === "override" ? "default" : "secondary"}>
                        {snap().source === "override" ? "Model Override" : "Deployment Defaults"}
                      </Badge>
                    </div>
                    <CardDescription>
                      Effective provider and model currently serving AI requests.
                    </CardDescription>
                  </CardHeader>
                  <CardContent class="flex flex-col gap-3">
                    <div class="font-mono text-sm text-foreground">
                      {snap().effective !== null
                        ? `${snap().effective!.provider} / ${snap().effective!.model}`
                        : "No active model"}
                    </div>

                    <Show when={snap().ladder.length > 0 || (snap().ladderRoutes?.length ?? 0) > 0}>
                      <div class="text-xs text-muted-foreground">
                        <span class="font-medium text-foreground">Fallback ladder: </span>
                        <span>{ladderSummary(snap())}</span>
                      </div>
                    </Show>

                    <Show when={isEffectiveUnavailable()}>
                      <Alert variant="destructive" class="border-warning/50 text-warning">
                        <IconAlert size={16} />
                        <AlertTitle>Active model unavailable</AlertTitle>
                        <AlertDescription>
                          <Show
                            when={snap().effective !== null || effectiveStatus() !== undefined}
                            fallback="No active model is configured and the effective route is currently unavailable."
                          >
                            The active model is currently unavailable
                            <Show when={effectiveStatus()?.cooldownUntil}>
                              {(until) => (
                                <>
                                  {" until "}
                                  <time datetime={until()}>{formatCooldownTime(until())}</time>
                                </>
                              )}
                            </Show>
                            .
                          </Show>
                        </AlertDescription>
                      </Alert>
                    </Show>
                  </CardContent>
                </Card>

                <Card>
                  <CardHeader>
                    <CardTitle>{snap().ladderSettings === undefined ? "Choose a model" : "Model override"}</CardTitle>
                    <CardDescription>
                      Select a curated quick pick or search the allowed model catalog.
                    </CardDescription>
                  </CardHeader>
                  <CardContent>
                    <ModelPicker
                      catalog={pickerCatalog()}
                      quickPicks={snap().quickPicks}
                      current={snap().override}
                      source={snap().source}
                      saving={isSaving()}
                      discovering={discovering()}
                      onSave={handleSave}
                      onReset={handleReset}
                    />
                  </CardContent>
                </Card>

                <Show when={snap().ladderSettings}>
                  {(state) => (
                    <FallbackLadderEditor
                      state={state()}
                      routes={snap().ladderRoutes}
                      providers={snap().providers}
                      activeOverride={snap().override}
                      client={controller() ? controller()?.ladder : props.ladderClient}
                      models={activeModels()}
                      disabled={snap().modelSettings?.disabled}
                      onSaved={controller()?.applySnapshot ?? props.onLadderSaved}
                      onReload={controller()?.refresh ?? props.onRefresh}
                    />
                  )}
                </Show>

                <Show when={activeModels()}>
                  {(models) => (
                    <Show when={snap().modelSettings}>
                      {(modelSettings) => (
                        <ModelManager
                          providers={snap().providers}
                          catalog={snap().catalog}
                          modelSettings={modelSettings()}
                          models={models()}
                        />
                      )}
                    </Show>
                  )}
                </Show>

                <Card>
                  <CardHeader>
                    <CardTitle>Providers</CardTitle>
                    <CardDescription>
                      Provider availability in fallback ladder order.
                    </CardDescription>
                  </CardHeader>
                  <CardContent>
                    <ProviderStatusList
                      providers={snap().providers}
                      ladder={snap().ladder}
                      refreshing={isLoading()}
                      onRefresh={refreshHandler()}
                    />
                  </CardContent>
                </Card>
              </>
            );
          }}
        </Match>

        <Match when={isLoading()}>
          <Card>
            <CardHeader>
              <Skeleton data-slot="skeleton" class="h-5 w-40" />
              <Skeleton data-slot="skeleton" class="h-4 w-64" />
            </CardHeader>
            <CardContent class="flex flex-col gap-3">
              <Skeleton data-slot="skeleton" class="h-5 w-48" />
              <Skeleton data-slot="skeleton" class="h-4 w-72" />
            </CardContent>
          </Card>
          <Card>
            <CardHeader>
              <Skeleton data-slot="skeleton" class="h-5 w-36" />
            </CardHeader>
            <CardContent class="grid grid-cols-[repeat(auto-fit,minmax(min(100%,13rem),1fr))] gap-3">
              <Skeleton data-slot="skeleton" class="h-24 w-full" />
              <Skeleton data-slot="skeleton" class="h-24 w-full" />
              <Skeleton data-slot="skeleton" class="h-24 w-full" />
            </CardContent>
          </Card>
          <Card>
            <CardHeader>
              <Skeleton data-slot="skeleton" class="h-5 w-28" />
            </CardHeader>
            <CardContent class="flex flex-col gap-2">
              <Skeleton data-slot="skeleton" class="h-10 w-full" />
              <Skeleton data-slot="skeleton" class="h-10 w-full" />
            </CardContent>
          </Card>
        </Match>

        <Match when={hasError()}>
          <Alert variant="destructive">
            <IconAlert size={16} />
            <AlertTitle>Could not load AI settings.</AlertTitle>
            <AlertDescription class="flex flex-wrap items-center justify-between gap-3">
              <span>Check your connection and try again.</span>
              <Button variant="outline" size="sm" onClick={() => void handleRefresh()}>
                Try again
              </Button>
            </AlertDescription>
          </Alert>
        </Match>
      </Switch>
    </div>
  );
}

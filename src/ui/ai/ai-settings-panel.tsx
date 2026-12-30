import {
  createEffect,
  createMemo,
  createSignal,
  For,
  Match,
  on,
  onCleanup,
  Show,
  Switch,
  untrack,
  type JSX,
} from "solid-js";
import type {
  AiCapability,
  AiLadderClient,
  AiModelOverride,
  AiModelsClient,
  AiSettingsClient,
  AiSettingsSnapshot,
} from "../../chat/index.js";
import { usePelenApi } from "../api/pelen-api.js";
import { cn } from "../cn.js";
import { usePelenUi } from "../i18n/index.js";
import { IconAlert } from "../icons.js";
import { Alert, AlertDescription, AlertTitle } from "../primitives/alert.js";
import { Badge } from "../primitives/badge.js";
import { Button } from "../primitives/button.js";
import {
  Card,
  CardContent,
  CardHeader,
} from "../primitives/card.js";
import { Skeleton } from "../primitives/skeleton.js";
import { ActiveModelAlert } from "./active-model-alert.js";
import { AiCapabilityCard, type AiCapabilityCardProps } from "./ai-capability-card.js";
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
import {
  FallbackLadderEditor,
  type FallbackLadderEditorProps,
} from "./fallback-ladder-editor.js";
import { ladderSummary } from "./merge-models.js";
import { ModelManager, type ModelManagerProps } from "./model-manager.js";
import { ModelPicker } from "./model-picker.js";
import {
  ProviderRefreshButton,
  ProviderStatusList,
} from "./provider-status-list.js";
import { createSelectableCatalog } from "./selectable-catalog.js";
import { SettingsCard, type SettingsCardConfig } from "./settings-card.js";

/** Controls which cards and editors {@link AiSettingsPanel} renders; every section defaults to `true`. */
export interface AiSettingsPanelSections {
  /** Shows the "Active AI Model" summary card. @default true */
  activeModel?: boolean;
  /** Shows the "Model override" / "Choose a model" picker card. @default true */
  modelOverride?: boolean;
  /** Shows {@link FallbackLadderEditor} when ladder settings are present. @default true */
  fallbackLadder?: boolean;
  /** Shows {@link ModelManager} when model settings and discovery are present. @default true */
  modelManager?: boolean;
  /** Shows the "Providers" status list card. @default true */
  providers?: boolean;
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
  /** Optional visibility toggles for individual cards and editors inside the panel. */
  sections?: AiSettingsPanelSections;
  /**
   * Enables collapsible disclosure headers on all cards rendered by the panel unless overridden per card in `cards`.
   * @default false
   */
  collapsible?: boolean;
  /**
   * Initial open state for collapsible cards: a boolean applies to every card, or pass a per-section map.
   * @default true
   */
  defaultOpen?: boolean | Partial<Record<keyof AiSettingsPanelSections, boolean>>;
  /** Per-card appearance and disclosure configuration overrides keyed by section name. */
  cards?: Partial<Record<keyof AiSettingsPanelSections, SettingsCardConfig>>;
  /** Optional extra props forwarded to the embedded {@link ModelManager}. */
  modelManagerProps?: Omit<
    ModelManagerProps,
    "providers" | "catalog" | "modelSettings" | "models"
  >;
  /** Optional extra props forwarded to the embedded {@link FallbackLadderEditor}. */
  fallbackLadderProps?: Omit<
    FallbackLadderEditorProps,
    | "state"
    | "routes"
    | "providers"
    | "activeOverride"
    | "client"
    | "models"
    | "disabled"
    | "onSaved"
    | "onReload"
  >;
  /**
   * Shows one {@link AiCapabilityCard} per listed AI Capability, in this order, instead of the
   * `activeModel`, `modelOverride` and `fallbackLadder` cards. `modelManager` and `providers` stay.
   * `sections.modelOverride` and `sections.fallbackLadder` still hide those parts of the chat card.
   * All cards share the panel's snapshot and requests.
   * @default undefined
   * The panel shows only the chat cards.
   */
  capabilities?: readonly AiCapability[];
  /**
   * Extra props per capability card. With a controlled `snapshot`, set `client` to make an
   * embedding, image or transcription card editable.
   */
  capabilityCards?: Partial<
    Record<AiCapability, Omit<AiCapabilityCardProps, "capability" | "controller">>
  >;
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
 *
 * Pass `capabilities` to configure chat, embedding, image and transcription models side by side.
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
 * @example
 * ```tsx
 * import { AiSettingsPanel } from "@pelen/kit/ui";
 *
 * const view = (
 *   <AiSettingsPanel
 *     apiBase="/api"
 *     capabilities={["chat", "embedding", "image"]}
 *     capabilityCards={{ chat: { ladderDefaultOpen: true } }}
 *   />
 * );
 * ```
 */
export function AiSettingsPanel(props: AiSettingsPanelProps): JSX.Element {
  const api = usePelenApi();
  const ui = usePelenUi();
  const t = () => ui.messages().aiSettings;
  const showActiveModel = () => props.sections?.activeModel !== false;
  const showModelOverride = () => props.sections?.modelOverride !== false;
  const showFallbackLadder = () => props.sections?.fallbackLadder !== false;
  const showModelManager = () => props.sections?.modelManager !== false;
  const showProviders = () => props.sections?.providers !== false;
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
  const { catalog: pickerCatalog, discovering } = createSelectableCatalog(activeSnapshot, activeModels);

  const refreshHandler = (): (() => Promise<void>) | undefined => {
    if (!controller() && !props.onRefresh) {
      return undefined;
    }
    return handleRefresh;
  };

  const capabilities = createMemo(() => props.capabilities && [...new Set(props.capabilities)]);
  const capabilityCards = createMemo(() => props.capabilityCards);
  /** Lets every capability card use the panel's state, transports and callbacks. */
  const sharedController: AiSettingsController = {
    snapshot: activeSnapshot,
    loading: isLoading,
    error: hasError,
    saving: isSaving,
    refresh: handleRefresh,
    save: handleSave,
    reset: handleReset,
    get ladder() {
      const ctrl = controller();
      return ctrl ? ctrl.ladder : props.ladderClient;
    },
    get models() {
      return activeModels();
    },
    get voice() {
      return controller()?.voice;
    },
    get capabilities() {
      return controller()?.capabilities;
    },
    applySnapshot(snapshot) {
      const ctrl = controller();
      if (ctrl) ctrl.applySnapshot(snapshot);
      else props.onLadderSaved?.(snapshot);
    },
  };
  /** A capability card reports a failed change itself. */
  const showsError = (): boolean =>
    hasError() && (errorKind() === "load" || capabilities() === undefined);

  const cards = createMemo(() => props.cards);
  const modelManagerExtra = createMemo(() => props.modelManagerProps);
  const fallbackLadderExtra = createMemo(() => props.fallbackLadderProps);

  const sectionCardMemos: Record<
    keyof AiSettingsPanelSections,
    () => SettingsCardConfig | undefined
  > = {
    activeModel: createMemo(() => cards()?.activeModel),
    modelOverride: createMemo(() => cards()?.modelOverride),
    fallbackLadder: createMemo(() => cards()?.fallbackLadder),
    modelManager: createMemo(() => cards()?.modelManager),
    providers: createMemo(() => cards()?.providers),
  };

  const sectionCard = (section: keyof AiSettingsPanelSections): SettingsCardConfig | undefined =>
    sectionCardMemos[section]();

  const sectionDefaultOpen = (section: keyof AiSettingsPanelSections): boolean | undefined => {
    const value = props.defaultOpen;
    if (typeof value === "boolean") return value;
    return value?.[section];
  };

  const resolveCardCollapsible = (
    section: keyof AiSettingsPanelSections,
    extra?: () => SettingsCardConfig | undefined,
  ): boolean | undefined =>
    sectionCard(section)?.collapsible ?? extra?.()?.collapsible ?? props.collapsible;

  const resolveCardDefaultOpen = (
    section: keyof AiSettingsPanelSections,
    extra?: () => SettingsCardConfig | undefined,
  ): boolean | undefined =>
    sectionCard(section)?.defaultOpen ?? extra?.()?.defaultOpen ?? sectionDefaultOpen(section);

  const resolveCardOpen = (
    section: keyof AiSettingsPanelSections,
    extra?: () => SettingsCardConfig | undefined,
  ): boolean | undefined =>
    sectionCard(section)?.open ?? extra?.()?.open;

  const resolveCardOnOpenChange = (
    section: keyof AiSettingsPanelSections,
    extra?: () => SettingsCardConfig | undefined,
  ): ((open: boolean) => void) | undefined =>
    sectionCard(section)?.onOpenChange ?? extra?.()?.onOpenChange;

  const resolveCardTitle = (
    section: keyof AiSettingsPanelSections,
    extra?: () => SettingsCardConfig | undefined,
  ): JSX.Element | undefined => {
    const primary = sectionCard(section)?.title;
    return primary !== undefined ? primary : extra?.()?.title;
  };

  const resolveCardDescription = (
    section: keyof AiSettingsPanelSections,
    extra?: () => SettingsCardConfig | undefined,
  ): JSX.Element | undefined => {
    const primary = sectionCard(section)?.description;
    return primary !== undefined ? primary : extra?.()?.description;
  };

  const resolveCardHeaderActions = (
    section: keyof AiSettingsPanelSections,
    extra?: () => SettingsCardConfig | undefined,
  ): JSX.Element | undefined => {
    const primary = sectionCard(section)?.headerActions;
    return primary !== undefined ? primary : extra?.()?.headerActions;
  };

  const resolveCardClass = (
    section: keyof AiSettingsPanelSections,
    extra?: () => SettingsCardConfig | undefined,
  ): string | undefined =>
    cn(extra?.()?.class, sectionCard(section)?.class) || undefined;

  const resolveCardContentClass = (
    section: keyof AiSettingsPanelSections,
    extra?: () => SettingsCardConfig | undefined,
  ): string | undefined =>
    cn(extra?.()?.contentClass, sectionCard(section)?.contentClass) || undefined;

  return (
    <div class={cn("grid gap-6", props.class)}>
      <Switch>
        <Match when={activeSnapshot()}>
          {(snap) => {
            const effectiveStatus = (): AiSettingsSnapshot["effectiveStatus"] =>
              snap().effectiveStatus ?? (snap().effective
                ? snap().providers.find((provider) => provider.id === snap().effective?.provider)
                : undefined);

            return (
              <>
                <Show when={showsError()}>
                  <Show
                    when={errorKind() === "load"}
                    fallback={
                      <Alert variant="destructive">
                        <IconAlert size={16} />
                        <AlertTitle>{t().updateErrorTitle}</AlertTitle>
                        <AlertDescription>{t().updateErrorDescription}</AlertDescription>
                      </Alert>
                    }
                  >
                    <Alert variant="destructive">
                      <IconAlert size={16} />
                      <AlertTitle>{t().loadErrorTitle}</AlertTitle>
                      <AlertDescription class="flex flex-wrap items-center justify-between gap-3">
                        <span>{t().loadErrorDescription}</span>
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() => void handleRefresh()}
                        >
                          {t().tryAgain}
                        </Button>
                      </AlertDescription>
                    </Alert>
                  </Show>
                </Show>

                <For each={capabilities()}>
                  {(capability) => {
                    const extra = () => capabilityCards()?.[capability];
                    const hasOwnTarget = (): boolean =>
                      extra()?.snapshot !== undefined ||
                      extra()?.client !== undefined ||
                      extra()?.endpoint !== undefined ||
                      extra()?.apiBase !== undefined;
                    return (
                      <AiCapabilityCard
                        {...(extra() ?? {})}
                        capability={capability}
                        controller={hasOwnTarget() ? undefined : sharedController}
                        // Includes model changes that the server has not confirmed yet.
                        snapshot={extra()?.snapshot ?? (props.snapshot && activeSnapshot())}
                        onReload={
                          extra()?.onReload ??
                          (extra()?.snapshot === undefined &&
                          props.snapshot !== undefined &&
                          props.onRefresh !== undefined
                            ? handleRefresh
                            : undefined)
                        }
                        sections={{
                          // The panel already lists the chat providers.
                          ...(capability === "chat"
                            ? {
                                model: showModelOverride(),
                                fallbackLadder: showFallbackLadder(),
                                ...(showProviders() ? { providers: false } : {}),
                              }
                            : {}),
                          ...extra()?.sections,
                        }}
                        collapsible={extra()?.collapsible ?? props.collapsible}
                        defaultOpen={
                          extra()?.defaultOpen ??
                          (typeof props.defaultOpen === "boolean" ? props.defaultOpen : undefined)
                        }
                      />
                    );
                  }}
                </For>

                <Show when={capabilities() === undefined && showActiveModel()}>
                  <SettingsCard
                    defaultTitle={t().activeModelTitle}
                    defaultDescription={t().activeModelDescription}
                    defaultContentClass="flex flex-col gap-3"
                    collapsible={resolveCardCollapsible("activeModel")}
                    defaultOpen={resolveCardDefaultOpen("activeModel")}
                    open={resolveCardOpen("activeModel")}
                    onOpenChange={resolveCardOnOpenChange("activeModel")}
                    title={resolveCardTitle("activeModel")}
                    description={resolveCardDescription("activeModel")}
                    headerActions={resolveCardHeaderActions("activeModel")}
                    class={resolveCardClass("activeModel")}
                    contentClass={resolveCardContentClass("activeModel")}
                    builtInActions={
                      <Badge variant={snap().source === "override" ? "default" : "secondary"}>
                        {snap().source === "override" ? t().sourceOverride : t().sourceDefaults}
                      </Badge>
                    }
                  >
                    <div class="font-mono text-sm text-foreground">
                      {snap().effective !== null
                        ? `${snap().effective!.provider} / ${snap().effective!.model}`
                        : t().noActiveModel}
                    </div>

                    <Show when={snap().ladder.length > 0 || (snap().ladderRoutes?.length ?? 0) > 0}>
                      <div class="text-xs text-muted-foreground">
                        <span class="font-medium text-foreground">{t().fallbackLadderPrefix}</span>
                        <span>{ladderSummary(snap())}</span>
                      </div>
                    </Show>

                    <ActiveModelAlert effective={snap().effective} status={effectiveStatus()} />
                  </SettingsCard>
                </Show>

                <Show when={capabilities() === undefined && showModelOverride()}>
                  <SettingsCard
                    defaultTitle={
                      snap().ladderSettings === undefined
                        ? t().chooseModelTitle
                        : t().modelOverrideTitle
                    }
                    defaultDescription={t().modelOverrideDescription}
                    collapsible={resolveCardCollapsible("modelOverride")}
                    defaultOpen={resolveCardDefaultOpen("modelOverride")}
                    open={resolveCardOpen("modelOverride")}
                    onOpenChange={resolveCardOnOpenChange("modelOverride")}
                    title={resolveCardTitle("modelOverride")}
                    description={resolveCardDescription("modelOverride")}
                    headerActions={resolveCardHeaderActions("modelOverride")}
                    class={resolveCardClass("modelOverride")}
                    contentClass={resolveCardContentClass("modelOverride")}
                  >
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
                  </SettingsCard>
                </Show>

                <Show when={capabilities() === undefined && showFallbackLadder() ? snap().ladderSettings : undefined}>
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
                      collapsible={resolveCardCollapsible("fallbackLadder", fallbackLadderExtra)}
                      defaultOpen={resolveCardDefaultOpen("fallbackLadder", fallbackLadderExtra)}
                      open={resolveCardOpen("fallbackLadder", fallbackLadderExtra)}
                      onOpenChange={resolveCardOnOpenChange("fallbackLadder", fallbackLadderExtra)}
                      title={resolveCardTitle("fallbackLadder", fallbackLadderExtra)}
                      description={resolveCardDescription("fallbackLadder", fallbackLadderExtra)}
                      headerActions={resolveCardHeaderActions("fallbackLadder", fallbackLadderExtra)}
                      class={resolveCardClass("fallbackLadder", fallbackLadderExtra)}
                      contentClass={resolveCardContentClass("fallbackLadder", fallbackLadderExtra)}
                    />
                  )}
                </Show>

                <Show when={showModelManager() ? activeModels() : undefined}>
                  {(models) => (
                    <Show when={snap().modelSettings}>
                      {(modelSettings) => (
                        <ModelManager
                          providers={snap().providers}
                          catalog={snap().catalog}
                          modelSettings={modelSettings()}
                          models={models()}
                          searchable={modelManagerExtra()?.searchable}
                          showRefreshButton={modelManagerExtra()?.showRefreshButton}
                          collapsible={resolveCardCollapsible("modelManager", modelManagerExtra)}
                          defaultOpen={resolveCardDefaultOpen("modelManager", modelManagerExtra)}
                          open={resolveCardOpen("modelManager", modelManagerExtra)}
                          onOpenChange={resolveCardOnOpenChange("modelManager", modelManagerExtra)}
                          title={resolveCardTitle("modelManager", modelManagerExtra)}
                          description={resolveCardDescription("modelManager", modelManagerExtra)}
                          headerActions={resolveCardHeaderActions("modelManager", modelManagerExtra)}
                          class={resolveCardClass("modelManager", modelManagerExtra)}
                          contentClass={resolveCardContentClass("modelManager", modelManagerExtra)}
                        />
                      )}
                    </Show>
                  )}
                </Show>

                <Show when={showProviders()}>
                  <SettingsCard
                    defaultTitle={t().providersTitle}
                    defaultDescription={t().providersDescription}
                    collapsible={resolveCardCollapsible("providers")}
                    defaultOpen={resolveCardDefaultOpen("providers")}
                    open={resolveCardOpen("providers")}
                    onOpenChange={resolveCardOnOpenChange("providers")}
                    title={resolveCardTitle("providers")}
                    description={resolveCardDescription("providers")}
                    headerActions={resolveCardHeaderActions("providers")}
                    class={resolveCardClass("providers")}
                    contentClass={resolveCardContentClass("providers")}
                    builtInActions={
                      <Show when={refreshHandler()}>
                        {(onRefresh) => (
                          <ProviderRefreshButton
                            refreshing={isLoading()}
                            onRefresh={onRefresh()}
                          />
                        )}
                      </Show>
                    }
                  >
                    <ProviderStatusList
                      providers={snap().providers}
                      ladder={snap().ladder}
                    />
                  </SettingsCard>
                </Show>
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
            <AlertTitle>{t().loadErrorTitle}</AlertTitle>
            <AlertDescription class="flex flex-wrap items-center justify-between gap-3">
              <span>{t().loadErrorDescription}</span>
              <Button variant="outline" size="sm" onClick={() => void handleRefresh()}>
                {t().tryAgain}
              </Button>
            </AlertDescription>
          </Alert>
        </Match>
      </Switch>
    </div>
  );
}

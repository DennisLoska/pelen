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
import {
  capabilityState,
  type AiCapability,
  type AiCapabilityState,
  type AiLadderClient,
  type AiModelOverride,
  type AiModelsClient,
  type AiProviderStatus,
  type AiSettingsClient,
  type AiSettingsSnapshot,
} from "../../chat/index.js";
import { usePelenApi } from "../api/pelen-api.js";
import { usePelenUi } from "../i18n/index.js";
import { IconAlert } from "../icons.js";
import { Alert, AlertDescription, AlertTitle } from "../primitives/alert.js";
import { Button } from "../primitives/button.js";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "../primitives/dialog.js";
import { Skeleton } from "../primitives/skeleton.js";
import { ActiveModelAlert } from "./active-model-alert.js";
import { capabilityLadderClient } from "./capabilities-client.js";
import {
  ActiveRoute,
  CapabilityBody,
  createCapabilityPickerState,
  type ActiveRouteSource,
  type CapabilityBodyLabels,
} from "./capability-body.js";
import { CapabilityLadderSection } from "./capability-ladder-section.js";
import {
  createAiSettings,
  getAiSettingsInternalActions,
  type AiSettingsController,
} from "./create-ai-settings.js";
import {
  createModelsController,
  isModelsControllerUnsupported,
  type AiModelsController,
} from "./create-models-controller.js";
import {
  activeSteps,
  requiresReindex,
  sharesEveryStep,
  withFirstStep,
} from "./embedding-ladder.js";
import { writeFailure, writeMessageFor, type WriteFailure } from "./fallback-ladder-editor.js";
import { capabilityCatalog, ladderSummary, routeKey, routesSummary } from "./merge-models.js";
import { ModelPicker } from "./model-picker.js";
import { ProviderStatusList } from "./provider-status-list.js";
import { createSelectableCatalog } from "./selectable-catalog.js";
import { SettingsCard, type SettingsCardConfig } from "./settings-card.js";

/** Controls which parts {@link AiCapabilityCard} renders; every section defaults to `true`. */
export interface AiCapabilityCardSections {
  /** Shows the model picker. @default true */
  model?: boolean;
  /** Shows the capability's fallback ladder when the server exposes one. @default true */
  fallbackLadder?: boolean;
  /** Shows the availability of every provider. @default true */
  providers?: boolean;
}

/** Props for {@link AiCapabilityCard}. */
export interface AiCapabilityCardProps extends SettingsCardConfig {
  /** AI Capability that the card configures. */
  capability: AiCapability;
  /**
   * Shared {@link AiSettingsController}. Cards with the same controller share one snapshot and one
   * initial request. Takes precedence over `client`, `endpoint` and `apiBase`.
   */
  controller?: AiSettingsController;
  /**
   * Controlled AI Settings Snapshot; update it from `onSaved`. The card does not load settings while
   * it is defined, so render the card only once you have one. Without `controller`, `client`,
   * `endpoint` or `apiBase` the card is read-only.
   */
  snapshot?: AiSettingsSnapshot;
  /** Custom AI Settings client transport (e.g. tRPC/RPC adapter). */
  client?: AiSettingsClient;
  /** AI Settings endpoint URL used when `controller` and `client` are omitted. */
  endpoint?: string;
  /**
   * API Base whose AI Settings endpoint is used when `controller`, `client` and `endpoint` are omitted.
   * @default undefined
   * Uses the nearest {@link PelenApiProvider} unless `snapshot` is set.
   */
  apiBase?: string;
  /** Custom `fetch` implementation used with `endpoint` or an API Base. */
  fetch?: typeof fetch;
  /** Optional visibility toggles for the parts of the card. */
  sections?: AiCapabilityCardSections;
  /** Expands the fallback ladder section initially. @default false */
  ladderDefaultOpen?: boolean;
  /** Content shown above the settings, such as the state of a search index. */
  notice?: JSX.Element;
  /** Called with the updated AI Settings Snapshot after the card changed a setting. */
  onSaved?: (snapshot: AiSettingsSnapshot) => void;
  /**
   * Loads the latest settings after somebody else changed the ladder. A card with a controlled
   * `snapshot` needs it to recover from such a conflict; any other card refreshes its controller.
   */
  onReload?: () => void | Promise<void>;
}

/**
 * Settings card for one AI Capability: active route, model picker, provider availability and the
 * capability's own fallback ladder in a section that starts collapsed.
 *
 * Picking a chat or transcription model pins it as Model Override or Voice Override, which pauses the
 * ladder. Picking an embedding or image model makes it the first step of the capability's ladder.
 *
 * @remarks The target precedence is `controller` > `client` > `endpoint` > `apiBase` > the nearest
 * `PelenApiProvider`. An embedding model in another Embedding Space cannot be compared with vectors
 * stored so far, so the card asks for confirmation and then replaces the whole ladder. Local models
 * that their server reports as not loaded carry a badge.
 * @example
 * ```tsx
 * import { AiCapabilityCard, createAiSettings } from "@pelen/kit/ui";
 *
 * export function ModelSettings() {
 *   // Both cards share one controller, so the settings load only once.
 *   const settings = createAiSettings({ apiBase: "/api" });
 *   return (
 *     <div class="grid gap-6">
 *       <AiCapabilityCard capability="chat" controller={settings} />
 *       <AiCapabilityCard capability="embedding" controller={settings} collapsible />
 *     </div>
 *   );
 * }
 * ```
 */
export function AiCapabilityCard(props: AiCapabilityCardProps): JSX.Element {
  const api = usePelenApi();
  const ui = usePelenUi();
  const t = () => ui.messages().aiCapabilities;
  const aiT = () => ui.messages().aiSettings;

  let disposed = false;
  onCleanup(() => {
    disposed = true;
  });

  // --- Target --------------------------------------------------------------------------------

  const controlled = createMemo(() => props.snapshot !== undefined);
  // One memo per prop: with spread props, a change of any of them would otherwise create a new
  // controller, which reloads the settings and drops unsaved changes.
  const capability = createMemo(() => props.capability);
  const givenController = createMemo(() => props.controller);
  const givenClient = createMemo(() => props.client);
  const givenEndpoint = createMemo(() => props.endpoint);
  const givenFetch = createMemo(() => props.fetch);
  const targetApiBase = createMemo(
    () => props.apiBase ?? (controlled() ? undefined : api?.apiBase),
  );
  const controller = createMemo<AiSettingsController | undefined>(() => {
    const given = givenController();
    if (given !== undefined) return given;
    const client = givenClient();
    if (client !== undefined) return untrack(() => createAiSettings({ client }));
    const endpoint = givenEndpoint();
    const fetchFn = givenFetch();
    const fetchOpt = fetchFn !== undefined ? { fetch: fetchFn } : {};
    if (endpoint !== undefined) return untrack(() => createAiSettings({ endpoint, ...fetchOpt }));
    const apiBase = targetApiBase();
    return apiBase === undefined
      ? undefined
      : untrack(() => createAiSettings({ apiBase, ...fetchOpt }));
  });

  createEffect(() => {
    const ctrl = controller();
    if (ctrl === undefined || controlled()) return;
    // Waits for the owner of a shared controller, who may load it in the same tick.
    queueMicrotask(() => {
      if (disposed || controller() !== ctrl) return;
      if (ctrl.snapshot() === undefined && !ctrl.loading() && !ctrl.error()) void ctrl.refresh();
    });
  });

  const snapshot = createMemo<AiSettingsSnapshot | undefined>(
    () => props.snapshot ?? controller()?.snapshot(),
  );
  const state = createMemo<AiCapabilityState | undefined>(() => {
    const settings = snapshot();
    const current = settings && capabilityState(settings, capability());
    if (current === undefined) return undefined;
    // The server names providers only in the list of the whole snapshot.
    const labels = new Map(settings?.providers.map((provider) => [provider.id, provider.label]));
    return {
      ...current,
      providers: current.providers.map((provider) => ({
        ...provider,
        label: provider.label ?? labels.get(provider.id),
      })),
    };
  });

  // --- Models --------------------------------------------------------------------------------

  const chatLadder = createMemo(() => controller()?.ladder);
  const capabilitiesClient = createMemo(() => controller()?.capabilities);
  const ladderClient = createMemo<AiLadderClient | undefined>(() => {
    const current = capability();
    if (current !== "chat") {
      const client = capabilitiesClient();
      return client && capabilityLadderClient(client, current);
    }
    const client = chatLadder();
    // Like the other ladders, a save goes on when the card goes away.
    return client && {
      save: (input) => client.save(input),
      models: (provider, signal) => client.models(provider, signal),
      refreshModels: (provider, signal) => client.refreshModels(provider, signal),
    };
  });
  // The server lists the models of a capability only while it has a ladder.
  const hasLadder = createMemo(() => state()?.ladder !== undefined);
  const discoveryClient = createMemo<AiModelsClient | undefined>(() => {
    const client = capability() === "chat" || !hasLadder() ? undefined : ladderClient();
    return client && {
      list: (provider, signal) => client.models(provider, signal),
      refresh: (provider, signal) => client.refreshModels(provider, signal),
      setEnabled: () => Promise.reject(new Error("Capability models cannot be disabled here.")),
    };
  });
  // Shared by the picker and the ladder, so both show the same models.
  const discovery = createModelsController({
    client: () => (disposed ? undefined : discoveryClient()),
    snapshot: () => undefined,
    begin: () => 0,
    commit: () => {},
    settled: () => {},
  });
  createEffect(on(discoveryClient, () => discovery.reset(), { defer: true }));
  onCleanup(() => discovery.reset());

  const chatModels = createMemo<AiModelsController | undefined>(() => {
    if (props.capability !== "chat" || snapshot()?.modelSettings === undefined) return undefined;
    const models = controller()?.models;
    return models !== undefined && !isModelsControllerUnsupported(models) ? models : undefined;
  });
  const chatCatalog = createSelectableCatalog(
    () => (props.capability === "chat" ? snapshot() : undefined),
    chatModels,
  );
  const catalog = createMemo(() => {
    const current = state();
    return current === undefined
      ? []
      : capabilityCatalog(
          current,
          snapshot()?.updatedAt ?? "",
          (id) => discovery.entry(id),
          snapshot()?.modelSettings?.disabled,
        );
  });

  const providerName = (id: string): string =>
    state()?.providers.find((provider) => provider.id === id)?.label ??
    // A route or a model can name a provider without a status in this capability.
    snapshot()?.providers.find((provider) => provider.id === id)?.label ??
    id;
  const namedProviders = createMemo<AiProviderStatus[]>(
    () =>
      state()?.providers.map((provider) => ({ ...provider, label: providerName(provider.id) })) ?? [],
  );

  // --- Embedding Space confirmation ------------------------------------------------------------

  const [reindexModel, setReindexModel] = createSignal("");
  const [reindexOpen, setReindexOpen] = createSignal(false);
  let answerReindex: ((confirmed: boolean) => void) | undefined;
  let reindexConfirmed = false;
  let activeRoute: HTMLDivElement | undefined;
  const closeReindex = (confirmed: boolean): void => {
    const answer = answerReindex;
    answerReindex = undefined;
    reindexConfirmed = confirmed;
    setReindexOpen(false);
    answer?.(confirmed);
  };
  onCleanup(() => closeReindex(false));

  const confirmRoutes = (routes: readonly AiModelOverride[] | null): boolean | Promise<boolean> => {
    const ladder = state()?.ladder;
    if (props.capability !== "embedding" || ladder === undefined) return true;
    const next = routes ?? ladder.deployment;
    if (!requiresReindex(catalog(), activeSteps(ladder), next)) return true;
    const target = next[0]!;
    const entry = catalog().find((model) => routeKey(model) === routeKey(target));
    closeReindex(false);
    setReindexModel(entry?.label ?? target.model);
    setReindexOpen(true);
    return new Promise((resolve) => {
      answerReindex = resolve;
    });
  };

  // --- Changes ---------------------------------------------------------------------------------

  const [localSaving, setLocalSaving] = createSignal(false);
  const [failure, setFailure] = createSignal<WriteFailure>();
  const saving = (): boolean =>
    localSaving() || (props.capability === "chat" && (controller()?.saving() ?? false));

  /** Changes with the capability or the target, so that a late result does not touch the new state. */
  let scope = {};
  createEffect(
    on(
      [capability, controller],
      () => {
        scope = {};
        picker.setSelected(null);
        picker.setQuery("");
        picker.setProvider(undefined);
        closeReindex(false);
        setFailure(undefined);
        setLocalSaving(false);
      },
      { defer: true },
    ),
  );
  createEffect(
    on(
      snapshot,
      () => {
        // The other failures ask the user to review their choice, which a new snapshot does not do.
        if (failure() === "unavailable") setFailure(undefined);
      },
      { defer: true },
    ),
  );

  const reload = async (): Promise<void> => {
    try {
      if (props.onReload !== undefined) await props.onReload();
      else if (!controlled()) await controller()?.refresh();
    } catch {
      // The conflict message stays, and the user can try again.
    }
  };
  const handleLadderSaved = (next: AiSettingsSnapshot): void => {
    controller()?.applySnapshot(next);
    props.onSaved?.(next);
  };

  const changeChat = async (override: AiModelOverride | null): Promise<void> => {
    const ctrl = controller();
    if (ctrl === undefined || saving()) return;
    const current = scope;
    setFailure(undefined);
    const before = ctrl.snapshot();
    const actions = getAiSettingsInternalActions(ctrl);
    let ok: boolean;
    if (actions !== undefined) {
      ok = await (override === null ? actions.reset() : actions.save(override));
    } else {
      await (override === null ? ctrl.reset() : ctrl.save(override));
      ok = !ctrl.error();
    }
    if (disposed || scope !== current) return;
    const next = ctrl.snapshot();
    if (!ok) setFailure(ctrl.error() ? "unavailable" : undefined);
    // The host of a controlled panel may ignore the request.
    else if (next !== undefined && next !== before) props.onSaved?.(next);
  };

  // Never aborted by the card: the server may have applied the write already, and other cards of the
  // controller need the result. A controller that the card created aborts with it.
  const run = async (request: () => Promise<AiSettingsSnapshot>): Promise<void> => {
    const current = scope;
    const stale = (): boolean => disposed || scope !== current;
    setFailure(undefined);
    setLocalSaving(true);
    let next: AiSettingsSnapshot;
    try {
      next = await request();
    } catch (cause) {
      if (stale()) return;
      const kind = writeFailure(cause);
      setFailure(kind);
      if (kind === "conflict") void reload();
      return;
    } finally {
      if (!stale()) setLocalSaving(false);
    }
    if (stale()) return;
    picker.setSelected(null);
    props.onSaved?.(next);
  };

  /** Saves the ladder of an embedding or image model; `null` returns to the deployment ladder. */
  const changeLadder = async (
    capability: "embedding" | "image",
    routes: readonly AiModelOverride[] | null,
  ): Promise<void> => {
    const client = controller()?.capabilities;
    const expectedRevision = state()?.ladder?.revision;
    if (client === undefined || expectedRevision === undefined) return;
    const current = scope;
    if (!(await confirmRoutes(routes)) || disposed || scope !== current || saving()) return;
    await run(() => client.save({ capability, expectedRevision, routes }));
  };

  const pick = async (route: AiModelOverride): Promise<void> => {
    const { capability } = props;
    const ctrl = controller();
    if (ctrl === undefined || saving() || capability === "chat") return;
    if (capability === "transcription") {
      const { voice } = ctrl;
      if (voice !== undefined) await run(() => voice.save(route));
      return;
    }
    const steps = activeSteps(state()?.ladder ?? { revision: "", deployment: [], saved: null, invalid: false });
    const replaces = capability === "embedding" && !sharesEveryStep(catalog(), steps, route);
    await changeLadder(capability, replaces ? [route] : withFirstStep(steps, route));
  };

  const resetPick = async (): Promise<void> => {
    const { capability } = props;
    const ctrl = controller();
    if (ctrl === undefined || saving() || capability === "chat") return;
    if (capability === "transcription") {
      const { voice } = ctrl;
      if (voice !== undefined) await run(() => voice.reset());
      return;
    }
    await changeLadder(capability, null);
  };

  const failureText = (): string | undefined => {
    const kind = failure();
    if (kind === undefined) return undefined;
    if (props.capability === "chat" || props.capability === "transcription") {
      return aiT().updateErrorDescription;
    }
    return kind === "invalid" && props.capability === "embedding"
      ? t().mixedSpaces
      : writeMessageFor(kind, aiT());
  };
  const error = (): { title: string; description: string } | undefined => {
    const description = failureText();
    return description === undefined ? undefined : { title: aiT().updateErrorTitle, description };
  };

  // --- View ------------------------------------------------------------------------------------

  // An embedding or image pick is dropped only after it was saved. When somebody else changes the
  // ladder first, the user reviews the new ladder and can save the same pick again.
  const picker = createCapabilityPickerState(() => {
    const override = props.capability === "transcription" ? state()?.override : undefined;
    return override ? routeKey(override) : "";
  });

  const showModel = (): boolean => props.sections?.model !== false;
  const showLadder = (): boolean => props.sections?.fallbackLadder !== false;
  const showProviders = (): boolean => props.sections?.providers !== false;

  const pinsModel = (): boolean => props.capability === "chat" || props.capability === "transcription";
  const firstStep = (): AiModelOverride | null => {
    const ladder = state()?.ladder;
    return (ladder === undefined ? state()?.routes[0] : activeSteps(ladder)[0]) ?? null;
  };
  const source = (): ActiveRouteSource => {
    const current = state();
    if (current !== undefined && current.override !== null) {
      return {
        label: props.capability === "chat" ? aiT().sourceOverride : ui.messages().voice.voiceSourceOverride,
        chosen: true,
      };
    }
    const saved = current?.ladder !== undefined && current.ladder.saved !== null && !current.ladder.invalid;
    return saved
      ? { label: t().sourceSavedLadder, chosen: true }
      : { label: aiT().sourceDefaults, chosen: false };
  };
  const canPick = (): boolean => {
    const ctrl = controller();
    const current = state();
    if (ctrl === undefined || current === undefined || !current.editable) return false;
    if (props.capability === "chat") return true;
    if (props.capability === "transcription") return ctrl.voice !== undefined;
    return ctrl.capabilities !== undefined && current.ladder !== undefined;
  };
  const labels = createMemo<CapabilityBodyLabels>(() => {
    const { capability } = props;
    const { voice } = ui.messages();
    return {
      activeRoute: t().activeRoute(capability),
      noActiveRoute: t().noActiveRoute(capability),
      providers: t().providerStatus(capability),
      configured: voice.configuredBadge,
      notConfigured: voice.notConfiguredBadge,
      models: t().models(capability),
      providerTabs: t().providerTabs(capability),
      searchModels: t().searchModels(capability),
      filterPlaceholder: aiT().searchModelsPlaceholder,
      noModels: t().noModels(capability),
      noModelsMatch: t().noModelsMatch(capability),
      modelsCount: t().modelsCount,
      defaultModel: voice.defaultModelBadge,
      save: t().saveModel(capability),
      reset: t().resetModel(capability),
      readOnly: t().readOnly(capability),
    };
  });

  const ladderSection = (): JSX.Element => (
    <Show when={showLadder() ? state()?.ladder : undefined}>
      {(ladder) => (
        <CapabilityLadderSection
          capability={props.capability}
          ladder={ladder()}
          summary={
            props.capability === "chat" && snapshot() !== undefined
              ? ladderSummary(snapshot()!)
              : routesSummary(state()?.routes ?? [])
          }
          routes={state()?.routes ?? []}
          providers={namedProviders()}
          activeOverride={state()?.override ?? null}
          client={ladderClient()}
          models={props.capability === "chat" ? chatModels() : discovery}
          disabled={snapshot()?.modelSettings?.disabled}
          defaultOpen={props.ladderDefaultOpen}
          confirmSave={confirmRoutes}
          onSaved={handleLadderSaved}
          onReload={props.onReload !== undefined || !controlled() ? reload : undefined}
        />
      )}
    </Show>
  );

  const chatBody = (current: () => AiCapabilityState): JSX.Element => (
    <>
      <Show when={error()}>
        {(shown) => (
          <Alert variant="destructive">
            <IconAlert size={16} />
            <AlertTitle>{shown().title}</AlertTitle>
            <AlertDescription>{shown().description}</AlertDescription>
          </Alert>
        )}
      </Show>
      <ActiveRoute
        label={t().activeRoute("chat")}
        emptyLabel={t().noActiveRoute("chat")}
        source={source()}
        effective={current().effective}
        status={undefined}
      />
      <ActiveModelAlert
        effective={current().effective}
        status={
          current().effectiveStatus ??
          current().providers.find((provider) => provider.id === current().effective?.provider)
        }
      />
      <Show when={showProviders()}>
        <ProviderStatusList
          providers={snapshot()?.providers ?? []}
          ladder={snapshot()?.ladder ?? []}
        />
      </Show>
      <Show when={showModel()}>
        {/* Keyed: the picker keeps its own choice and search, which belong to one controller. */}
        <Show
          when={canPick() && controller()}
          keyed
          fallback={<p class="text-xs text-muted-foreground">{t().readOnly("chat")}</p>}
        >
          <ModelPicker
            catalog={chatCatalog.catalog()}
            quickPicks={snapshot()?.quickPicks ?? []}
            current={current().override}
            source={snapshot()?.source ?? "defaults"}
            saving={saving()}
            discovering={chatCatalog.discovering()}
            onSave={(override) => changeChat(override)}
            onReset={() => changeChat(null)}
          />
        </Show>
      </Show>
      {ladderSection()}
    </>
  );

  return (
    <SettingsCard
      defaultTitle={t().title(props.capability)}
      defaultDescription={t().description(props.capability)}
      defaultClass="min-w-0"
      defaultContentClass="flex flex-col gap-5"
      collapsible={props.collapsible}
      defaultOpen={props.defaultOpen}
      open={props.open}
      onOpenChange={props.onOpenChange}
      title={props.title}
      description={props.description}
      headerActions={props.headerActions}
      class={props.class}
      contentClass={props.contentClass}
    >
      {props.notice}
      <Switch
        fallback={
          <div class="rounded-lg border border-dashed border-border p-4 text-sm">
            <p class="font-medium text-foreground">{t().unavailableTitle(props.capability)}</p>
            <p class="mt-1 text-xs text-muted-foreground">
              {t().unavailableDescription(props.capability)}
            </p>
          </div>
        }
      >
        <Match when={state()}>
          {(current) => (
            <Show
              when={props.capability !== "chat"}
              fallback={chatBody(current)}
            >
              <CapabilityBody
                state={current()}
                labels={labels()}
                picker={picker}
                source={source()}
                pinned={pinsModel() ? current().override : current().ladder?.invalid ? null : firstStep()}
                current={pinsModel() ? (current().override ?? current().effective) : firstStep()}
                catalog={catalog()}
                providerName={providerName}
                discovery={
                  discoveryClient() !== undefined && !isModelsControllerUnsupported(discovery)
                    ? {
                        models: discovery,
                        refreshLabel: (provider) => t().refreshModels(props.capability, provider),
                      }
                    : undefined
                }
                activeRouteRef={(element) => { activeRoute = element; }}
                showProviders={showProviders()}
                showModels={showModel()}
                canSelect={canPick()}
                canReset={
                  pinsModel() ? current().override !== null : (current().ladder?.saved ?? null) !== null
                }
                canMutate={canPick()}
                saving={saving()}
                error={error()}
                onSave={(route) => void pick(route)}
                // The ladder section has its own reset button for the same ladder.
                onReset={pinsModel() || !showLadder() ? () => void resetPick() : undefined}
              >
                {ladderSection()}
              </CapabilityBody>
            </Show>
          )}
        </Match>
        <Match when={snapshot() === undefined && controller()?.error()}>
          <Alert variant="destructive">
            <IconAlert size={16} />
            <AlertTitle>{aiT().loadErrorTitle}</AlertTitle>
            <AlertDescription class="flex flex-wrap items-center justify-between gap-3">
              <span>{aiT().loadErrorDescription}</span>
              <Button variant="outline" size="sm" onClick={() => void reload()}>
                {aiT().tryAgain}
              </Button>
            </AlertDescription>
          </Alert>
        </Match>
        <Match when={snapshot() === undefined && controller() !== undefined}>
          <Skeleton data-slot="skeleton" class="h-16 w-full" />
          <Skeleton data-slot="skeleton" class="h-9 w-full" />
          <Skeleton data-slot="skeleton" class="h-28 w-full" />
        </Match>
      </Switch>

      <Dialog
        open={reindexOpen()}
        onOpenChange={(open) => {
          if (!open) closeReindex(false);
        }}
      >
        <DialogContent
          onCloseAutoFocus={(event) => {
            // After a confirmation the save button is disabled and cannot take the focus back.
            if (!reindexConfirmed || activeRoute === undefined) return;
            event.preventDefault();
            activeRoute.focus();
          }}
        >
          <DialogHeader>
            <DialogTitle>{t().reindexTitle}</DialogTitle>
            <DialogDescription>{t().reindexDescription(reindexModel())}</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => closeReindex(false)}>
              {aiT().cancel}
            </Button>
            <Button onClick={() => closeReindex(true)}>{t().reindexConfirm}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </SettingsCard>
  );
}

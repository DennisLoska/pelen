import {
  createEffect,
  createMemo,
  createSignal,
  Match,
  on,
  onCleanup,
  Show,
  Switch,
  type JSX,
} from "solid-js";
import type {
  AiCapability,
  AiCapabilityState,
  AiRoute,
  AiSettingsSnapshot,
} from "../../chat/index.js";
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
import {
  CapabilityBody,
  createCapabilityPickerState,
  type CapabilityBodyLabels,
  type CapabilityBodyProps,
  type CapabilityPickerState,
} from "./capability-body.js";
import { CapabilityLadderSection } from "./capability-ladder-section.js";
import type { AiSettingsController } from "./create-ai-settings.js";
import { createModelsController } from "./create-models-controller.js";
import { activeSteps, requiresReindex, sharesEveryStep, withFirstStep } from "./embedding-ladder.js";
import { writeFailure, writeMessageFor, type WriteFailure } from "./fallback-ladder-editor.js";
import { capabilityCatalog, routeKey } from "./merge-models.js";
import { capabilityModels } from "./settings-client.js";

/** Props for the internal {@link CapabilitySettings}. */
export interface CapabilitySettingsProps {
  capability: AiCapability;
  controller: AiSettingsController | undefined;
  /** Parts to show; each defaults to `true`. */
  sections?: { model?: boolean; fallbackLadder?: boolean; providers?: boolean };
  /** Expands the fallback ladder section initially. @default false */
  ladderDefaultOpen?: boolean;
  /** Shows the search input above the provider tabs. @default true */
  searchable?: boolean;
  /** Keeps the choice and search while the settings are unmounted. */
  picker?: CapabilityPickerState;
  /** Rows and note below the provider list. */
  unsupported?: CapabilityBodyProps["unsupported"];
  /** Called with the updated AI Settings Snapshot after the ladder was saved here. */
  onSaved?: (snapshot: AiSettingsSnapshot) => void;
}

function Unavailable(props: { capability: AiCapability }): JSX.Element {
  const ui = usePelenUi();
  const t = () => ui.messages().aiCapabilities;
  return (
    <div class="rounded-lg border border-dashed border-border p-4 text-sm">
      <p class="font-medium text-foreground">{t().unavailableTitle(props.capability)}</p>
      <p class="mt-1 text-xs text-muted-foreground">{t().unavailableDescription(props.capability)}</p>
    </div>
  );
}

/**
 * Settings of one AI Capability without a card: active route, provider availability, model picker and
 * ladder. Picking a model makes it the first step of the ladder.
 */
export function CapabilitySettings(props: CapabilitySettingsProps): JSX.Element {
  const capability = createMemo(() => props.capability);
  const controller = createMemo(() => props.controller);
  // A new capability or controller starts fresh, so no choice or late result reaches the wrong ladder.
  const target = createMemo(() => {
    const ctrl = controller();
    return ctrl && { capability: capability(), controller: ctrl };
  });
  return (
    <Show when={target()} keyed fallback={<Unavailable capability={props.capability} />}>
      {(current) => (
        <LoadedSettings {...props} capability={current.capability} controller={current.controller} />
      )}
    </Show>
  );
}

function LoadedSettings(
  props: CapabilitySettingsProps & { controller: AiSettingsController },
): JSX.Element {
  const ui = usePelenUi();
  const t = () => ui.messages().aiCapabilities;
  const aiT = () => ui.messages().aiSettings;
  const { capability, controller } = props;
  const snapshot = controller.snapshot;
  const showModel = (): boolean => props.sections?.model !== false;
  const showLadder = (): boolean => props.sections?.fallbackLadder !== false;

  let disposed = false;
  onCleanup(() => {
    disposed = true;
  });

  const providerName = (id: string): string =>
    snapshot()?.providers.find((provider) => provider.id === id)?.label ?? id;
  const state = createMemo<AiCapabilityState | undefined>(() => {
    const current = snapshot()?.capabilities[capability];
    return (
      current && {
        ...current,
        providers: current.providers.map((provider) => ({
          ...provider,
          label: provider.label ?? providerName(provider.id),
        })),
      }
    );
  });
  const ladder = () => state()?.ladder;
  const editable = createMemo(() => ladder() !== undefined);

  // --- Models --------------------------------------------------------------------------------

  const ownModels = createModelsController({
    transport: () =>
      disposed || !editable() ? undefined : capabilityModels(controller.client, capability),
    snapshot: () => undefined,
    settled: () => {},
  });
  createEffect(on(editable, () => ownModels.reset(), { defer: true }));
  onCleanup(() => ownModels.reset());
  // Shared by the picker and the ladder, so both show the same models.
  const models = capability === "chat" ? controller.models : ownModels;
  createEffect(() => {
    if (capability === "chat" && showModel() && editable()) {
      models.ensure(state()?.providers.map((provider) => provider.id) ?? []);
    }
  });
  const catalog = createMemo(() => {
    const settings = snapshot();
    const current = state();
    return settings === undefined || current === undefined
      ? []
      : capabilityCatalog(current, settings.updatedAt, (id) => models.entry(id), settings.models.disabled);
  });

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

  const confirmRoutes = (routes: readonly AiRoute[] | null): boolean | Promise<boolean> => {
    const current = ladder();
    if (capability !== "embedding" || current === undefined) return true;
    const next = routes ?? current.deployment;
    if (!requiresReindex(catalog(), activeSteps(current), next)) return true;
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

  // A choice is dropped only after it was saved. When somebody else changes the ladder first, the user
  // reviews the new ladder and can save the same choice again.
  const picker = props.picker ?? createCapabilityPickerState();
  const [saving, setSaving] = createSignal(false);
  const [failure, setFailure] = createSignal<WriteFailure>();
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

  /** Saves the ladder; `null` returns to the deployment ladder. */
  const save = async (routes: readonly AiRoute[] | null): Promise<void> => {
    const expectedRevision = ladder()?.revision;
    if (expectedRevision === undefined || saving()) return;
    if (!(await confirmRoutes(routes)) || disposed || saving()) return;
    setFailure(undefined);
    setSaving(true);
    let next: AiSettingsSnapshot;
    try {
      next = await controller.client.saveLadder({ capability, expectedRevision, routes });
    } catch (cause) {
      if (disposed) return;
      const kind = writeFailure(cause);
      setFailure(kind);
      if (kind === "conflict") void controller.refresh();
      return;
    } finally {
      if (!disposed) setSaving(false);
    }
    picker.setSelected(null);
    if (!disposed) props.onSaved?.(next);
  };

  const pick = (route: AiRoute): void => {
    const current = ladder();
    if (current === undefined) return;
    const steps = activeSteps(current);
    const replaces = capability === "embedding" && !sharesEveryStep(catalog(), steps, route);
    void save(replaces ? [route] : withFirstStep(steps, route));
  };

  const error = (): CapabilityBodyProps["error"] => {
    const kind = failure();
    return (
      kind && {
        title: aiT().updateErrorTitle,
        description:
          kind === "invalid" && capability === "embedding" ? t().mixedSpaces : writeMessageFor(kind, aiT()),
      }
    );
  };

  // --- View ------------------------------------------------------------------------------------

  const firstStep = (): AiRoute | null => {
    const current = ladder();
    return (current === undefined ? state()?.routes[0] : activeSteps(current)[0]) ?? null;
  };
  const usesSavedLadder = (): boolean => (ladder()?.saved ?? null) !== null && !ladder()?.invalid;
  const labels = createMemo<CapabilityBodyLabels>(() => {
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

  return (
    <>
      <Switch fallback={<Unavailable capability={capability} />}>
        <Match when={state()}>
          {(current) => (
            <CapabilityBody
              state={current()}
              labels={labels()}
              picker={picker}
              source={
                usesSavedLadder()
                  ? { label: t().sourceSavedLadder, chosen: true }
                  : { label: aiT().sourceDefaults, chosen: false }
              }
              pinned={current().ladder?.invalid ? null : firstStep()}
              current={firstStep()}
              catalog={catalog()}
              providerName={providerName}
              discovery={
                editable()
                  ? { models, refreshLabel: (provider) => t().refreshModels(capability, provider) }
                  : undefined
              }
              activeRouteRef={(element) => { activeRoute = element; }}
              showProviders={props.sections?.providers !== false}
              unsupported={props.unsupported}
              showModels={showModel()}
              searchable={props.searchable}
              canSelect={editable()}
              canReset={(current().ladder?.saved ?? null) !== null}
              saving={saving()}
              error={error()}
              onSave={pick}
              // The ladder section has its own reset button for the same ladder.
              onReset={showLadder() ? undefined : () => void save(null)}
            >
              <Show when={showLadder() ? current().ladder : undefined}>
                {(shown) => (
                  <CapabilityLadderSection
                    capability={capability}
                    ladder={shown()}
                    routes={current().routes}
                    providers={current().providers}
                    client={controller.client}
                    models={models}
                    disabled={snapshot()?.models.disabled}
                    defaultOpen={props.ladderDefaultOpen}
                    confirmSave={confirmRoutes}
                    onSaved={props.onSaved}
                    onReload={controller.refresh}
                  />
                )}
              </Show>
            </CapabilityBody>
          )}
        </Match>
        <Match when={snapshot() === undefined && controller.error()}>
          <Alert variant="destructive">
            <IconAlert size={16} />
            <AlertTitle>{aiT().loadErrorTitle}</AlertTitle>
            <AlertDescription class="flex flex-wrap items-center justify-between gap-3">
              <span>{aiT().loadErrorDescription}</span>
              <Button variant="outline" size="sm" onClick={() => void controller.refresh()}>
                {aiT().tryAgain}
              </Button>
            </AlertDescription>
          </Alert>
        </Match>
        <Match when={snapshot() === undefined}>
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
    </>
  );
}

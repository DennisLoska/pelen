import { createEffect, createMemo, For, Match, Show, Switch, type JSX } from "solid-js";
import type { AiCapability, AiSettingsClient, AiSettingsSnapshot } from "../../chat/index.js";
import { cn } from "../cn.js";
import { usePelenUi } from "../i18n/index.js";
import { IconAlert } from "../icons.js";
import { Alert, AlertDescription, AlertTitle } from "../primitives/alert.js";
import { Button } from "../primitives/button.js";
import { Card, CardContent, CardHeader } from "../primitives/card.js";
import { Skeleton } from "../primitives/skeleton.js";
import { AiCapabilityCard, type AiCapabilityCardProps } from "./ai-capability-card.js";
import type { AiSettingsController } from "./create-ai-settings.js";
import { AI_CAPABILITIES } from "./merge-models.js";
import { ModelManager } from "./model-manager.js";
import { ProviderRefreshButton, ProviderStatusList } from "./provider-status-list.js";
import { SettingsCard, type SettingsCardConfig } from "./settings-card.js";
import { createSettingsTarget } from "./settings-target.js";

/** Controls which cards {@link AiSettingsPanel} renders below the capability cards. */
export interface AiSettingsPanelSections {
  /** Shows {@link ModelManager} when the server lets users disable models. @default true */
  modelManager?: boolean;
  /** Shows the "Providers" status list card. @default true */
  providers?: boolean;
}

/** Props for {@link AiSettingsPanel}. */
export interface AiSettingsPanelProps {
  /** Shared {@link AiSettingsController}. Takes precedence over `client`, `endpoint` and `apiBase`. */
  controller?: AiSettingsController;
  /** Custom AI Settings client transport (e.g. tRPC/RPC adapter). */
  client?: AiSettingsClient;
  /** AI Settings endpoint URL used when `controller` and `client` are omitted. */
  endpoint?: string;
  /**
   * API Base whose AI Settings endpoint is used when `controller`, `client` and `endpoint` are omitted.
   * Without it (and outside a `PelenApiProvider`) the panel stays empty and never fetches.
   * @default undefined
   * Uses the nearest {@link PelenApiProvider} if present.
   */
  apiBase?: string;
  /** Custom `fetch` implementation used with `endpoint` or an API Base. */
  fetch?: typeof fetch;
  /**
   * AI Capabilities to show, in this order.
   * @default undefined
   * Shows every capability that the server exposes: chat, embedding, image, transcription.
   */
  capabilities?: readonly AiCapability[];
  /** Extra props per capability card. */
  capabilityCards?: Partial<
    Record<
      AiCapability,
      Omit<AiCapabilityCardProps, "capability" | "controller" | "client" | "endpoint" | "apiBase" | "fetch">
    >
  >;
  /** Optional visibility toggles for the cards below the capability cards. */
  sections?: AiSettingsPanelSections;
  /** Title, description and disclosure of the cards below the capability cards. */
  cards?: Partial<Record<keyof AiSettingsPanelSections, SettingsCardConfig>>;
  /** Makes every card collapsible unless `cards` or `capabilityCards` override it. @default false */
  collapsible?: boolean;
  /**
   * Initial open state for collapsible cards: a boolean applies to every card, or pass a per-section map.
   * @default true
   */
  defaultOpen?: boolean | Partial<Record<keyof AiSettingsPanelSections, boolean>>;
  /** Called with the updated AI Settings Snapshot after a capability card saved its ladder. */
  onSaved?: (snapshot: AiSettingsSnapshot) => void;
  /** Called after the user refreshed the settings successfully. */
  onRefresh?: () => void | Promise<void>;
  /** Additional classes merged onto the root container. */
  class?: string;
}

/**
 * AI Settings panel with one {@link AiCapabilityCard} per AI Capability, a {@link ModelManager} and
 * the status of every provider. All cards share one snapshot and one initial request.
 *
 * @remarks The target precedence is `controller` > `client` > `endpoint` > `apiBase` > the nearest
 * `PelenApiProvider` (Pelen API Context).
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
 *     apiBase="/api"
 *     capabilities={["chat", "embedding"]}
 *     capabilityCards={{ chat: { ladderDefaultOpen: true } }}
 *     sections={{ modelManager: false }}
 *   />
 * );
 * ```
 */
export function AiSettingsPanel(props: AiSettingsPanelProps): JSX.Element {
  const ui = usePelenUi();
  const t = () => ui.messages().aiSettings;
  const controller = createSettingsTarget(props);
  const snapshot = createMemo(() => controller()?.snapshot());
  const showProviders = (): boolean => props.sections?.providers !== false;

  const refresh = async (ctrl: AiSettingsController): Promise<void> => {
    await ctrl.refresh();
    if (controller() === ctrl && !ctrl.error()) await props.onRefresh?.();
  };

  const capabilities = createMemo(() => {
    const exposed = snapshot()?.capabilities;
    return [...new Set(props.capabilities ?? AI_CAPABILITIES.filter((name) => exposed?.[name] !== undefined))];
  });
  const capabilityCards = createMemo(() => props.capabilityCards);

  const cards = createMemo(() => props.cards);
  const cardConfig = (section: keyof AiSettingsPanelSections): SettingsCardConfig => ({
    collapsible: props.collapsible,
    defaultOpen: typeof props.defaultOpen === "object" ? props.defaultOpen[section] : props.defaultOpen,
    ...cards()?.[section],
  });
  const modelManagerCard = createMemo(() => cardConfig("modelManager"));
  const providersCard = createMemo(() => cardConfig("providers"));

  /** Models that users can disable, from chat providers and from providers with a Disabled Model. */
  const managed = createMemo(() => {
    const current = snapshot();
    const chat = current?.capabilities.chat;
    if (props.sections?.modelManager === false || !current?.models.editable || chat === undefined) {
      return undefined;
    }
    const ids = new Set([
      ...chat.providers.map((provider) => provider.id),
      ...current.models.disabled.map((route) => route.provider),
    ]);
    return {
      providers: current.providers.filter((provider) => ids.has(provider.id)),
      catalog: chat.catalog,
      modelSettings: current.models,
    };
  });
  createEffect(() => {
    controller()?.models.ensure(managed()?.providers.map((provider) => provider.id) ?? []);
  });

  const loadError = (ctrl: AiSettingsController): JSX.Element => (
    <Alert variant="destructive">
      <IconAlert size={16} />
      <AlertTitle>{t().loadErrorTitle}</AlertTitle>
      <AlertDescription class="flex flex-wrap items-center justify-between gap-3">
        <span>{t().loadErrorDescription}</span>
        <Button variant="outline" size="sm" onClick={() => void refresh(ctrl)}>
          {t().tryAgain}
        </Button>
      </AlertDescription>
    </Alert>
  );

  return (
    <div class={cn("grid gap-6", props.class)}>
      <Show when={controller()} keyed>
        {(ctrl) => (
          <>
            <Show when={ctrl.error()}>{loadError(ctrl)}</Show>
            <Switch>
              <Match when={snapshot()}>
                {(current) => (
                  <>
                    <For each={capabilities()}>
                      {(capability) => {
                        const extra = () => capabilityCards()?.[capability];
                        return (
                          <AiCapabilityCard
                            {...(extra() ?? {})}
                            capability={capability}
                            controller={ctrl}
                            sections={{
                              // The Providers card already lists the chat providers.
                              ...(capability === "chat" && showProviders() ? { providers: false } : {}),
                              ...extra()?.sections,
                            }}
                            collapsible={extra()?.collapsible ?? props.collapsible}
                            defaultOpen={
                              extra()?.defaultOpen ??
                              (typeof props.defaultOpen === "boolean" ? props.defaultOpen : undefined)
                            }
                            onSaved={(next) => {
                              extra()?.onSaved?.(next);
                              props.onSaved?.(next);
                            }}
                          />
                        );
                      }}
                    </For>

                    <Show when={managed()}>
                      {(shown) => (
                        <ModelManager
                          {...modelManagerCard()}
                          providers={shown().providers}
                          catalog={shown().catalog}
                          modelSettings={shown().modelSettings}
                          models={ctrl.models}
                        />
                      )}
                    </Show>

                    <Show when={showProviders()}>
                      <SettingsCard
                        {...providersCard()}
                        defaultTitle={t().providersTitle}
                        defaultDescription={t().providersDescription}
                        builtInActions={
                          <ProviderRefreshButton
                            refreshing={ctrl.loading()}
                            onRefresh={() => refresh(ctrl)}
                          />
                        }
                      >
                        <ProviderStatusList
                          providers={current().providers}
                          ladder={current().capabilities.chat?.routes.map((route) => route.provider)}
                        />
                      </SettingsCard>
                    </Show>
                  </>
                )}
              </Match>
              <Match when={!ctrl.error()}>
                <For each={["w-40", "w-36", "w-28"]}>
                  {(width) => (
                    <Card>
                      <CardHeader>
                        <Skeleton data-slot="skeleton" class={cn("h-5", width)} />
                      </CardHeader>
                      <CardContent class="flex flex-col gap-3">
                        <Skeleton data-slot="skeleton" class="h-10 w-full" />
                        <Skeleton data-slot="skeleton" class="h-24 w-full" />
                      </CardContent>
                    </Card>
                  )}
                </For>
              </Match>
            </Switch>
          </>
        )}
      </Show>
    </div>
  );
}

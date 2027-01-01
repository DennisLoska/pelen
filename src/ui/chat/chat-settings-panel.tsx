import {
  createEffect,
  createMemo,
  createUniqueId,
  on,
  Show,
  untrack,
  type JSX,
} from "solid-js";
import { createSettingsTarget } from "../ai/settings-target.js";
import { cn } from "../cn.js";
import { usePelenUi } from "../i18n/index.js";
import { SettingsCard, type SettingsCardConfig } from "../ai/settings-card.js";
import { Switch } from "../primitives/switch.js";
import type { VoiceController } from "../voice/create-voice-controller.js";
import {
  VoiceSettingsCard,
  type VoiceSettingsCardProps,
} from "../voice/voice-settings-card.js";
import {
  createChatSettings,
  useChatSettings,
  type ChatSettingsController,
  type ChatSettingsState,
} from "./chat-settings.js";

/** Controls which toggle rows and sections {@link ChatSettingsPanel} renders; every section defaults to `true`. */
export interface ChatSettingsPanelSections {
  /** Shows the "Floating chat button" toggle row. @default true */
  floatingButton?: boolean;
  /** Shows the "File uploads" toggle row. @default true */
  attachments?: boolean;
  /** Shows the "Speech-to-text" toggle row and conditional {@link VoiceSettingsCard}. @default true */
  stt?: boolean;
}

/** Props for {@link ChatSettingsPanel}. */
export interface ChatSettingsPanelProps {
  /** Explicit {@link ChatSettingsController}; falls back to {@link ChatSettingsProvider} or an internal standalone controller. */
  settings?: ChatSettingsController;
  /** Default toggle values when creating an internal standalone controller. */
  defaults?: Partial<ChatSettingsState>;
  /**
   * `localStorage` key used when creating an internal standalone controller.
   * @default "pelen-chat-settings"
   */
  storageKey?: string;
  /**
   * Whether to persist changes in `localStorage` when creating an internal standalone controller.
   * @default true
   */
  persist?: boolean;
  /** Optional visibility toggles for individual preference rows. */
  sections?: ChatSettingsPanelSections;
  /** Shared {@link VoiceController} forwarded to the embedded {@link VoiceSettingsCard} and cancelled when STT is turned off. */
  voiceController?: VoiceController;
  /**
   * Optional extra props forwarded to the embedded {@link VoiceSettingsCard}. Pass `settings` to share
   * an AI Settings controller with other components.
   */
  voiceCardProps?: Omit<VoiceSettingsCardProps, "controller">;
  /** AI Settings endpoint URL of the speech-to-text settings unless `voiceCardProps.settings` is set. */
  endpoint?: string;
  /**
   * API Base of the speech-to-text settings when `endpoint` is omitted.
   * @default undefined
   * Falls back to the nearest {@link PelenApiProvider} when present.
   */
  apiBase?: string;
  /** Custom `fetch` implementation for the speech-to-text settings. */
  fetch?: typeof fetch;
  /**
   * Enables collapsible disclosure headers on the Chat and Voice cards unless overridden in `cards` or `voiceCardProps`.
   * @default false
   */
  collapsible?: boolean;
  /**
   * Initial open state for collapsible cards: a boolean applies to both cards, or pass `{ chat?, voice? }`.
   * @default true
   */
  defaultOpen?:
    | boolean
    | {
        /** Initial open state for the Chat preferences card. */
        chat?: boolean;
        /** Initial open state for the embedded {@link VoiceSettingsCard}. */
        voice?: boolean;
      };
  /** Per-card appearance and disclosure configuration overrides for the Chat and Voice cards. */
  cards?: {
    /** Appearance and disclosure overrides for the Chat preferences card. */
    chat?: SettingsCardConfig;
    /** Appearance and disclosure overrides for the embedded {@link VoiceSettingsCard}. */
    voice?: SettingsCardConfig;
  };
  /** Additional classes merged onto the root container. */
  class?: string;
}

function isFullVoiceController(
  controller: VoiceController | undefined,
): controller is VoiceController {
  return (
    controller !== undefined &&
    typeof controller.requestedMode === "function" &&
    typeof controller.setMode === "function" &&
    typeof controller.language === "function" &&
    typeof controller.setLanguage === "function" &&
    typeof controller.processLocally === "function" &&
    typeof controller.setProcessLocally === "function" &&
    typeof controller.localModelId === "function" &&
    typeof controller.setLocalModelId === "function" &&
    typeof controller.localRuntime === "function" &&
    typeof controller.refreshLocalRuntime === "function" &&
    typeof controller.fallbackReason === "function"
  );
}

/**
 * Dedicated chat preferences panel exposing toggles for the floating chat button,
 * file uploads, and speech-to-text, plus an embedded {@link VoiceSettingsCard} while
 * speech-to-text is enabled.
 *
 * Connects automatically to the nearest {@link ChatSettingsProvider} or operates standalone
 * with an internal {@link createChatSettings} controller. The server-side speech-to-text settings load
 * once the user opens them, with the target precedence `voiceCardProps.settings` > `endpoint` >
 * `apiBase` > nearest {@link PelenApiProvider}.
 *
 * @example
 * ```tsx
 * import { ChatSettingsPanel, ChatSettingsProvider, PelenApiProvider } from "@pelen/kit/ui";
 *
 * export function ChatSettingsView() {
 *   return (
 *     <PelenApiProvider apiBase="/api">
 *       <ChatSettingsProvider>
 *         <ChatSettingsPanel />
 *       </ChatSettingsProvider>
 *     </PelenApiProvider>
 *   );
 * }
 * ```
 */
export function ChatSettingsPanel(props: ChatSettingsPanelProps): JSX.Element {
  const ui = usePelenUi();
  const contextSettings = useChatSettings();
  const t = () => ui.messages().chatSettings;

  const explicitSettings = createMemo(() => props.settings);
  let standaloneSettings: ChatSettingsController | undefined;
  const getStandaloneSettings = (): ChatSettingsController => {
    if (standaloneSettings === undefined) {
      standaloneSettings = untrack(() =>
        createChatSettings({
          ...(props.defaults !== undefined ? { defaults: props.defaults } : {}),
          ...(props.storageKey !== undefined ? { storageKey: props.storageKey } : {}),
          ...(props.persist !== undefined ? { persist: props.persist } : {}),
        }),
      );
    }
    return standaloneSettings;
  };

  const activeSettings = (): ChatSettingsController =>
    explicitSettings() ?? contextSettings ?? getStandaloneSettings();

  const showFloatingButton = (): boolean => props.sections?.floatingButton !== false;
  const showAttachments = (): boolean => props.sections?.attachments !== false;
  const showStt = (): boolean => props.sections?.stt !== false;
  const showAnyToggle = (): boolean => showFloatingButton() || showAttachments() || showStt();
  const showVoiceCard = (): boolean => showStt() && activeSettings().sttEnabled();

  const floatingDescId = createUniqueId();
  const attachmentsDescId = createUniqueId();
  const sttDescId = createUniqueId();

  createEffect(
    on(
      () => activeSettings().sttEnabled(),
      (enabled, prev) => {
        if (prev === true && !enabled) {
          props.voiceController?.cancel();
        }
      },
    ),
  );
  createEffect(
    on(
      () => activeSettings().vadEnabled(),
      (enabled, prev) => {
        if (prev === true && !enabled) {
          props.voiceController?.stopVad();
        }
      },
    ),
  );

  const cards = createMemo(() => props.cards);
  const chatCard = createMemo(() => cards()?.chat);
  const voiceCard = createMemo(() => cards()?.voice);
  const voiceCardExtra = createMemo(() => props.voiceCardProps);
  // Lives here, so switching speech-to-text off and on keeps the loaded settings. The card loads them.
  const voiceSettings = createSettingsTarget(
    {
      get controller() {
        return voiceCardExtra()?.settings;
      },
      get endpoint() {
        return props.endpoint;
      },
      get apiBase() {
        return props.apiBase ?? voiceCardExtra()?.apiBase;
      },
      get fetch() {
        return props.fetch ?? voiceCardExtra()?.fetch;
      },
    },
    () => false,
  );

  const chatCardDefaultOpen = (): boolean | undefined =>
    chatCard()?.defaultOpen ??
    (typeof props.defaultOpen === "boolean" ? props.defaultOpen : props.defaultOpen?.chat);

  const voiceCardCollapsible = (): boolean | undefined =>
    voiceCard()?.collapsible ?? voiceCardExtra()?.collapsible ?? props.collapsible;

  const voiceCardDefaultOpen = (): boolean | undefined =>
    voiceCard()?.defaultOpen ??
    voiceCardExtra()?.defaultOpen ??
    (typeof props.defaultOpen === "boolean" ? props.defaultOpen : props.defaultOpen?.voice);

  const voiceCardOpen = (): boolean | undefined =>
    voiceCard()?.open ?? voiceCardExtra()?.open;

  const voiceCardOnOpenChange = (): ((open: boolean) => void) | undefined =>
    voiceCard()?.onOpenChange ?? voiceCardExtra()?.onOpenChange;

  const voiceCardTitle = (): JSX.Element | undefined => {
    const primary = voiceCard()?.title;
    return primary !== undefined ? primary : voiceCardExtra()?.title;
  };

  const voiceCardDescription = (): JSX.Element | undefined => {
    const primary = voiceCard()?.description;
    return primary !== undefined ? primary : voiceCardExtra()?.description;
  };

  const voiceCardHeaderActions = (): JSX.Element | undefined => {
    const primary = voiceCard()?.headerActions;
    return primary !== undefined ? primary : voiceCardExtra()?.headerActions;
  };

  const voiceCardClass = (): string | undefined =>
    cn(voiceCardExtra()?.class, voiceCard()?.class) || undefined;

  const voiceCardContentClass = (): string | undefined =>
    cn(voiceCardExtra()?.contentClass, voiceCard()?.contentClass) || undefined;

  return (
    <div class={cn("grid gap-6", props.class)}>
      <Show when={showAnyToggle()}>
        <SettingsCard
          defaultTitle={t().title}
          defaultDescription={t().description}
          defaultContentClass="flex flex-col divide-y divide-border"
          collapsible={chatCard()?.collapsible ?? props.collapsible}
          defaultOpen={chatCardDefaultOpen()}
          open={chatCard()?.open}
          onOpenChange={chatCard()?.onOpenChange}
          title={chatCard()?.title}
          description={chatCard()?.description}
          headerActions={chatCard()?.headerActions}
          class={chatCard()?.class}
          contentClass={chatCard()?.contentClass}
        >
          <Show when={showFloatingButton()}>
            <div class="flex items-start justify-between gap-4 py-3 first:pt-0 last:pb-0">
              <div class="flex min-w-0 flex-col gap-0.5">
                <span class="text-sm font-medium text-foreground">
                  {t().floatingButtonLabel}
                </span>
                <p id={floatingDescId} class="text-xs text-muted-foreground">
                  {t().floatingButtonDescription}
                </p>
              </div>
              <Switch
                checked={activeSettings().showFloatingButton()}
                onChange={(checked) => activeSettings().setShowFloatingButton(checked)}
                aria-label={t().floatingButtonLabel}
                aria-describedby={floatingDescId}
              />
            </div>
          </Show>

          <Show when={showAttachments()}>
            <div class="flex items-start justify-between gap-4 py-3 first:pt-0 last:pb-0">
              <div class="flex min-w-0 flex-col gap-0.5">
                <span class="text-sm font-medium text-foreground">{t().attachmentsLabel}</span>
                <p id={attachmentsDescId} class="text-xs text-muted-foreground">
                  {t().attachmentsDescription}
                </p>
              </div>
              <Switch
                checked={activeSettings().allowAttachments()}
                onChange={(checked) => activeSettings().setAllowAttachments(checked)}
                aria-label={t().attachmentsLabel}
                aria-describedby={attachmentsDescId}
              />
            </div>
          </Show>

          <Show when={showStt()}>
            <div class="flex items-start justify-between gap-4 py-3 first:pt-0 last:pb-0">
              <div class="flex min-w-0 flex-col gap-0.5">
                <span class="text-sm font-medium text-foreground">{t().sttLabel}</span>
                <p id={sttDescId} class="text-xs text-muted-foreground">
                  {t().sttDescription}
                </p>
              </div>
              <Switch
                checked={activeSettings().sttEnabled()}
                onChange={(checked) => activeSettings().setSttEnabled(checked)}
                aria-label={t().sttLabel}
                aria-describedby={sttDescId}
              />
            </div>
          </Show>
        </SettingsCard>
      </Show>

      <Show when={showVoiceCard()}>
        <VoiceSettingsCard
          {...(voiceCardExtra() ?? {})}
          vadEnabled={voiceCardExtra()?.vadEnabled ?? activeSettings().vadEnabled()}
          onVadEnabledChange={(enabled) => {
            if (voiceCardExtra()?.vadEnabled === undefined) {
              activeSettings().setVadEnabled(enabled);
            }
            voiceCardExtra()?.onVadEnabledChange?.(enabled);
          }}
          showFloatingVadButton={
            voiceCardExtra()?.showFloatingVadButton ?? activeSettings().showFloatingVadButton()
          }
          onShowFloatingVadButtonChange={(enabled) => {
            if (voiceCardExtra()?.showFloatingVadButton === undefined) {
              activeSettings().setShowFloatingVadButton(enabled);
            }
            voiceCardExtra()?.onShowFloatingVadButtonChange?.(enabled);
          }}
          floatingVadPosition={
            voiceCardExtra()?.floatingVadPosition ?? activeSettings().floatingVadPosition()
          }
          onFloatingVadPositionChange={(position) => {
            if (voiceCardExtra()?.floatingVadPosition === undefined) {
              activeSettings().setFloatingVadPosition(position);
            }
            voiceCardExtra()?.onFloatingVadPositionChange?.(position);
          }}
          vadShortcut={voiceCardExtra()?.vadShortcut ?? activeSettings().vadShortcut()}
          onVadShortcutChange={(shortcut) => {
            if (voiceCardExtra()?.vadShortcut === undefined) {
              activeSettings().setVadShortcut(shortcut);
            }
            voiceCardExtra()?.onVadShortcutChange?.(shortcut);
          }}
          collapsible={voiceCardCollapsible()}
          defaultOpen={voiceCardDefaultOpen()}
          open={voiceCardOpen()}
          onOpenChange={voiceCardOnOpenChange()}
          title={voiceCardTitle()}
          description={voiceCardDescription()}
          headerActions={voiceCardHeaderActions()}
          class={voiceCardClass()}
          contentClass={voiceCardContentClass()}
          {...(isFullVoiceController(props.voiceController)
            ? { controller: props.voiceController }
            : {})}
          settings={voiceSettings()}
        />
      </Show>
    </div>
  );
}

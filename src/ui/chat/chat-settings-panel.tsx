import {
  createEffect,
  createMemo,
  createUniqueId,
  on,
  Show,
  untrack,
  type JSX,
} from "solid-js";
import type {
  AiProviderStatus,
  AiSettingsSnapshot,
  AiVoiceSettingsClient,
  AiVoiceSettingsSnapshot,
} from "../../chat/index.js";
import { createAiSettings, type AiSettingsController } from "../ai/create-ai-settings.js";
import { usePelenApi } from "../api/pelen-api.js";
import { cn } from "../cn.js";
import { usePelenUi } from "../i18n/index.js";
import { IconAlert } from "../icons.js";
import { Alert, AlertDescription, AlertTitle } from "../primitives/alert.js";
import { Button } from "../primitives/button.js";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "../primitives/card.js";
import { Skeleton } from "../primitives/skeleton.js";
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
  /** Controlled server-side STT provider availability, catalog, and override snapshot forwarded to {@link VoiceSettingsCard}. */
  voiceSettings?: AiVoiceSettingsSnapshot;
  /** Full provider status list forwarded to {@link VoiceSettingsCard} to mark non-STT providers as unsupported. */
  allProviders?: readonly AiProviderStatus[];
  /**
   * Client used to save or reset server-side voice overrides in {@link VoiceSettingsCard}.
   * Pass `null` to disable automatic `PelenApiProvider` fallback.
   */
  voiceClient?: AiVoiceSettingsClient | null;
  /** Called with the updated {@link AiSettingsSnapshot} after saving or resetting a server voice override. */
  onVoiceSettingsSaved?: (snapshot: AiSettingsSnapshot) => void;
  /** Optional extra props forwarded to the embedded {@link VoiceSettingsCard}. */
  voiceCardProps?: Omit<
    VoiceSettingsCardProps,
    "controller" | "voiceSettings" | "allProviders" | "voiceClient" | "onVoiceSettingsSaved"
  >;
  /** AI Settings endpoint URL used to auto-load server voice settings when `voiceSettings` is omitted. */
  endpoint?: string;
  /**
   * API Base used to auto-load server voice settings when `voiceSettings` and `endpoint` are omitted.
   * @default undefined
   * Falls back to the nearest {@link PelenApiProvider} when present.
   */
  apiBase?: string;
  /** Custom `fetch` implementation passed to {@link createAiSettings} when auto-loading server voice settings. */
  fetch?: typeof fetch;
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
 * with an internal {@link createChatSettings} controller. When `voiceSettings` is omitted,
 * server-side voice settings auto-load via {@link createAiSettings} using the target precedence
 * `endpoint` > `apiBase` > nearest {@link PelenApiProvider}.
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
  const api = usePelenApi();
  const ui = usePelenUi();
  const contextSettings = useChatSettings();
  const t = () => ui.messages().chatSettings;
  const aiT = () => ui.messages().aiSettings;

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

  const aiController = createMemo<AiSettingsController | undefined>(() => {
    if (props.voiceSettings !== undefined) {
      return undefined;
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
    return untrack(() => createAiSettings(target));
  });

  const refreshedControllers = new WeakSet<AiSettingsController>();
  createEffect(() => {
    if (!showVoiceCard()) {
      return;
    }
    const ctrl = aiController();
    if (ctrl === undefined || refreshedControllers.has(ctrl)) {
      return;
    }
    refreshedControllers.add(ctrl);
    untrack(() => {
      void ctrl.refresh();
    });
  });

  const isAutoLoading = (): boolean => {
    const ctrl = aiController();
    return ctrl !== undefined && ctrl.snapshot() === undefined && !ctrl.error();
  };

  const autoLoadErrorController = (): AiSettingsController | undefined => {
    const ctrl = aiController();
    return ctrl !== undefined && ctrl.snapshot() === undefined && ctrl.error() ? ctrl : undefined;
  };

  const resolvedVoiceSettings = (): AiVoiceSettingsSnapshot | undefined =>
    props.voiceSettings ?? aiController()?.snapshot()?.voiceSettings;

  const resolvedAllProviders = (): readonly AiProviderStatus[] | undefined =>
    props.allProviders ?? aiController()?.snapshot()?.providers;

  const resolvedVoiceClient = (): AiVoiceSettingsClient | null | undefined => {
    if (props.voiceClient !== undefined) {
      return props.voiceClient;
    }
    const ctrl = aiController();
    if (ctrl !== undefined) {
      return ctrl.voice ?? null;
    }
    if (
      props.voiceCardProps?.voiceEndpoint !== undefined ||
      props.voiceCardProps?.apiBase !== undefined
    ) {
      return undefined;
    }
    return null;
  };

  const resolvedOnVoiceSettingsSaved = createMemo<
    ((snapshot: AiSettingsSnapshot) => void) | undefined
  >(() => {
    const ctrl = aiController();
    if (ctrl !== undefined) {
      return (next) => {
        if (aiController() === ctrl) {
          ctrl.applySnapshot(next);
          props.onVoiceSettingsSaved?.(next);
        }
      };
    }
    return props.onVoiceSettingsSaved;
  });

  return (
    <div class={cn("grid gap-6", props.class)}>
      <Show when={showAnyToggle()}>
        <Card>
          <CardHeader>
            <CardTitle>{t().title}</CardTitle>
            <CardDescription>{t().description}</CardDescription>
          </CardHeader>
          <CardContent class="flex flex-col divide-y divide-border">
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
          </CardContent>
        </Card>
      </Show>

      <Show when={showVoiceCard()}>
        <Show
          when={isAutoLoading()}
          fallback={
            <>
              <Show when={autoLoadErrorController()}>
                {(ctrl) => (
                  <Alert variant="destructive">
                    <IconAlert size={16} />
                    <AlertTitle>{aiT().loadErrorTitle}</AlertTitle>
                    <AlertDescription class="flex flex-wrap items-center justify-between gap-3">
                      <span>{aiT().loadErrorDescription}</span>
                      <Button variant="outline" size="sm" onClick={() => void ctrl().refresh()}>
                        {aiT().tryAgain}
                      </Button>
                    </AlertDescription>
                  </Alert>
                )}
              </Show>
              <VoiceSettingsCard
                {...(props.voiceCardProps ?? {})}
                {...(isFullVoiceController(props.voiceController)
                  ? { controller: props.voiceController }
                  : {})}
                {...(resolvedVoiceSettings() !== undefined
                  ? { voiceSettings: resolvedVoiceSettings() }
                  : {})}
                {...(resolvedAllProviders() !== undefined
                  ? { allProviders: resolvedAllProviders() }
                  : {})}
                {...(resolvedVoiceClient() !== undefined
                  ? { voiceClient: resolvedVoiceClient()! }
                  : {})}
                {...(resolvedOnVoiceSettingsSaved() !== undefined
                  ? { onVoiceSettingsSaved: resolvedOnVoiceSettingsSaved()! }
                  : {})}
              />
            </>
          }
        >
          <Card>
            <CardHeader>
              <Skeleton data-slot="skeleton" class="h-5 w-40" />
              <Skeleton data-slot="skeleton" class="h-4 w-64" />
            </CardHeader>
            <CardContent class="flex flex-col gap-3">
              <Skeleton data-slot="skeleton" class="h-9 w-full" />
              <Skeleton data-slot="skeleton" class="h-20 w-full" />
            </CardContent>
          </Card>
        </Show>
      </Show>
    </div>
  );
}

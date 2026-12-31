import {
  createEffect,
  createMemo,
  createSignal,
  createUniqueId,
  For,
  on,
  onCleanup,
  Show,
  type JSX,
} from "solid-js";
import {
  aiSettingsCapabilitiesEndpoint,
  capabilityState,
  chatEndpoints,
  createVoiceSettingsClient,
  type AiCapabilitiesClient,
  type AiCapabilityState,
  type AiProviderStatus,
  type AiSettingsSnapshot,
  type AiVoiceOverride,
  type AiVoiceSettingsClient,
  type AiVoiceSettingsSnapshot,
} from "../../chat/index.js";
import { usePelenApi } from "../api/pelen-api.js";
import { formatBytes } from "../chat/attachment-strip.js";
import { useChatSettings } from "../chat/chat-settings.js";
import { cn } from "../cn.js";
import { usePelenUi } from "../i18n/index.js";
import {
  IconAlert,
  IconAudio,
  IconCheck,
  IconDownload,
  IconGpu,
  IconMic,
  IconServer,
  IconTrash,
  IconX,
} from "../icons.js";
import { Alert, AlertDescription, AlertTitle } from "../primitives/alert.js";
import { Badge } from "../primitives/badge.js";
import { Button } from "../primitives/button.js";
import { Kbd } from "../primitives/kbd.js";
import { ProgressBar } from "../primitives/progress-bar.js";
import { Select } from "../primitives/select.js";
import { SettingsCard, type SettingsCardConfig } from "../ai/settings-card.js";
import { Switch } from "../primitives/switch.js";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "../primitives/tabs.js";
import { capabilityLadderClient, httpCapabilitiesClient } from "../ai/capabilities-client.js";
import {
  CapabilityBody,
  createCapabilityPickerState,
  type CapabilityBodyLabels,
} from "../ai/capability-body.js";
import { CapabilityLadderSection } from "../ai/capability-ladder-section.js";
import { routeKey, routesSummary } from "../ai/merge-models.js";
import {
  checkMicrophonePermission,
  checkOnDeviceSpeechAvailability,
  defaultSpeechLanguage,
  detectBrowserSpeechSupport,
  installOnDeviceSpeechPack,
  requestMicrophonePermission,
  type BrowserSpeechEnv,
} from "./browser-speech.js";
import {
  DEFAULT_VOICE_MODE_STORAGE_KEY,
  type VoiceController,
} from "./create-voice-controller.js";
import {
  LOCAL_VOICE_MODELS,
  createDefaultModelStore,
  deleteLocalModel,
  detectLocalVoiceRuntime,
  downloadLocalModel,
  getLocalModelStatus,
  type DownloadLocalModelOptions,
} from "./local-models.js";
import type {
  FloatingVadPosition,
  LocalModelDownloadProgress,
  LocalModelStatus,
  LocalModelStore,
  LocalVoiceModel,
  LocalVoiceRuntimeInfo,
  MicrophonePermissionState,
  OnDeviceSpeechAvailability,
  VoiceMode,
} from "./types.js";
import { DEFAULT_VAD_SHORTCUT, vadShortcutFromEvent } from "./vad-shortcut.js";

/** Language option rendered in Option 1 (Browser Web Speech API) of {@link VoiceSettingsCard}. */
export interface VoiceLanguageOption {
  /** BCP-47 speech recognition language tag (for example `"en-US"` or `"de-DE"`). */
  readonly value: string;
  /** Human-readable display label. */
  readonly label: string;
}

/** Curated default BCP-47 speech recognition languages offered by {@link VoiceSettingsCard}. */
export const DEFAULT_VOICE_LANGUAGES: readonly VoiceLanguageOption[] = Object.freeze([
  { value: "en-US", label: "English (US)" },
  { value: "en-GB", label: "English (UK)" },
  { value: "de-DE", label: "Deutsch (Deutschland)" },
  { value: "fr-FR", label: "Français (France)" },
  { value: "es-ES", label: "Español (España)" },
  { value: "it-IT", label: "Italiano (Italia)" },
  { value: "pt-BR", label: "Português (Brasil)" },
  { value: "nl-NL", label: "Nederlands (Nederland)" },
  { value: "pl-PL", label: "Polski (Polska)" },
  { value: "ja-JP", label: "日本語 (日本)" },
  { value: "ko-KR", label: "한국어 (대한민국)" },
  { value: "zh-CN", label: "中文 (简体)" },
]);

/** Props for {@link VoiceSettingsCard}. */
export interface VoiceSettingsCardProps extends SettingsCardConfig {
  /** Shared {@link VoiceController} to synchronize mode, language, on-device SODA, and active local model. */
  controller?: VoiceController;
  /** Controlled active voice mode; overrides `controller` and uncontrolled internal state when set. */
  mode?: VoiceMode;
  /** Initial voice mode when uncontrolled and no preference is stored in `localStorage`. @default "browser" */
  defaultMode?: VoiceMode;
  /** Called whenever the user selects a new voice mode. */
  onModeChange?: (mode: VoiceMode) => void;
  /** `localStorage` key used for mode persistence when `controller` is omitted. @default "pelen-voice-mode" */
  storageKey?: string;
  /** Whether to persist the selected mode in `localStorage` when uncontrolled without `controller`. @default true */
  persistMode?: boolean;
  /** Controlled BCP-47 speech recognition language tag for Option 1. */
  language?: string;
  /** Called when the user changes the Option 1 speech recognition language. */
  onLanguageChange?: (language: string) => void;
  /** Custom speech recognition language choices for Option 1; defaults to {@link DEFAULT_VOICE_LANGUAGES}. */
  languages?: readonly VoiceLanguageOption[];
  /** Controlled Chrome on-device SODA (`processLocally`) toggle state for Option 1. */
  processLocally?: boolean;
  /** Called when the user toggles Chrome on-device SODA (`processLocally`) in Option 1. */
  onProcessLocallyChange?: (enabled: boolean) => void;
  /** Injectable browser environment for capability, microphone permission, and Chrome SODA checks. */
  browserEnv?: BrowserSpeechEnv;
  /** Sanitized server-side STT provider availability, catalog, and override state for Option 2. */
  voiceSettings?: AiVoiceSettingsSnapshot;
  /** Full provider list from {@link AiSettingsSnapshot.providers} used to mark non-STT providers (such as Anthropic) as unsupported. */
  allProviders?: readonly AiProviderStatus[];
  /**
   * Client used to save (`PUT`) or reset (`DELETE`) server-side voice overrides in Option 2.
   * Pass `null` to disable automatic `PelenApiProvider` fallback and keep Option 2 read-only unless
   * explicit save/reset callbacks are provided.
   */
  voiceClient?: AiVoiceSettingsClient | null;
  /** Explicit server voice override endpoint URL used when `voiceClient` and callbacks are omitted. */
  voiceEndpoint?: string;
  /** API Base used to derive the server voice override endpoint when `voiceClient` and `voiceEndpoint` are omitted. */
  apiBase?: string;
  /** Custom `fetch` implementation forwarded to the server voice client or local model downloads. */
  fetch?: typeof fetch;
  /** Called with the updated {@link AiSettingsSnapshot} after saving or resetting a server voice override. */
  onVoiceSettingsSaved?: (snapshot: AiSettingsSnapshot) => void;
  /**
   * Client for the speech-to-text ladder shown in Option 2 when `voiceSettings.ladderSettings` is
   * present. When omitted, it is derived from `apiBase` or `PelenApiProvider`, unless a custom voice
   * client, endpoint or handler is set. Without a client, or with `null`, the ladder is read-only.
   */
  capabilitiesClient?: AiCapabilitiesClient | null;
  /** Called to fetch a current AI Settings Snapshot when a ladder write conflicts. */
  onReloadVoiceSettings?: () => void | Promise<void>;
  /** Expands the speech-to-text ladder in Option 2 initially. @default false */
  ladderDefaultOpen?: boolean;
  /** Custom save handler for controlled Option 2 usage when `voiceClient` is omitted. */
  onSaveVoiceOverride?: (override: AiVoiceOverride) => void | Promise<void>;
  /** Custom reset handler for controlled Option 2 usage when `voiceClient` is omitted. */
  onResetVoiceOverride?: () => void | Promise<void>;
  /** Controlled active local ONNX model ID for Option 3. */
  localModelId?: string;
  /** Called when the user selects an installed local model in Option 3. */
  onLocalModelChange?: (modelId: string) => void;
  /** Custom catalog of downloadable local ONNX models; defaults to {@link LOCAL_VOICE_MODELS}. */
  localModels?: readonly LocalVoiceModel[];
  /** Custom cache store used for inspecting, downloading, and deleting local models in Option 3. */
  modelStore?: LocalModelStore;
  /** Custom WebGPU/WASM runtime detector overriding {@link detectLocalVoiceRuntime}. */
  detectLocalRuntime?: () => Promise<LocalVoiceRuntimeInfo>;
  /** Custom local model downloader overriding {@link downloadLocalModel} (useful in tests and previews). */
  downloadModel?: (
    model: LocalVoiceModel,
    options?: DownloadLocalModelOptions,
  ) => Promise<Record<string, Uint8Array>>;
  /** Shows the search input above the server STT provider tabs in Option 2. @default true */
  searchable?: boolean;
  /** Shows the active voice mode badge in the card header. @default true */
  showModeBadge?: boolean;
  /** Shows the Voice Activity Detection (VAD) settings section inside the card. @default true */
  showVadSettings?: boolean;
  /** Controlled toggle for enabling continuous Voice Activity Detection (VAD). */
  vadEnabled?: boolean;
  /** Called when the user enables or disables Voice Activity Detection (VAD). */
  onVadEnabledChange?: (enabled: boolean) => void;
  /** Controlled toggle for showing the floating {@link FloatingVadButton} while VAD is enabled. */
  showFloatingVadButton?: boolean;
  /** Called when the user toggles the floating VAD button visibility. */
  onShowFloatingVadButtonChange?: (enabled: boolean) => void;
  /** Controlled placement for {@link FloatingVadButton} (`"bottom-left"` or `"above-chat"`). */
  floatingVadPosition?: FloatingVadPosition;
  /** Called when the user changes the floating VAD button placement. */
  onFloatingVadPositionChange?: (position: FloatingVadPosition) => void;
  /** Controlled global keyboard shortcut string for toggling VAD (empty string disables). */
  vadShortcut?: string;
  /** Called when the user updates, clears, or resets the VAD keyboard shortcut. */
  onVadShortcutChange?: (shortcut: string) => void;
}

function isVoiceMode(value: unknown): value is VoiceMode {
  return value === "browser" || value === "provider" || value === "local";
}

function readStoredMode(key: string): VoiceMode | null {
  try {
    const storage =
      typeof globalThis !== "undefined" && "localStorage" in globalThis
        ? globalThis.localStorage
        : undefined;
    if (!storage || typeof storage.getItem !== "function") return null;
    const raw = storage.getItem(key);
    return isVoiceMode(raw) ? raw : null;
  } catch {
    return null;
  }
}

function writeStoredMode(key: string, mode: VoiceMode): void {
  try {
    const storage =
      typeof globalThis !== "undefined" && "localStorage" in globalThis
        ? globalThis.localStorage
        : undefined;
    if (!storage || typeof storage.setItem !== "function") return;
    storage.setItem(key, mode);
  } catch {
    // Ignore storage failures in restricted/private browser contexts.
  }
}

function isAbortError(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    (error as { name?: unknown }).name === "AbortError"
  );
}

function browserDisplayName(family: string): string {
  switch (family) {
    case "chrome":
      return "Chrome";
    case "edge":
      return "Edge";
    case "safari":
      return "Safari";
    case "firefox":
      return "Firefox";
    default:
      return "Browser";
  }
}

/** Projects standalone voice settings into the shape shared by all capabilities. */
function voiceCapabilityState(voiceSettings: AiVoiceSettingsSnapshot): AiCapabilityState | undefined {
  return capabilityState(
    {
      source: "defaults",
      effective: null,
      override: null,
      ladder: [],
      providers: [],
      catalog: [],
      quickPicks: [],
      voiceSettings,
      updatedAt: "",
    },
    "transcription",
  );
}

/**
 * Unified 3-mode Voice & Speech-to-Text settings card supporting Browser (Web Speech API),
 * Provider API (Server), and Local in Browser (WebGPU / ONNX) transcription.
 *
 * A single mode selector at the top switches the card body across all three transcription modes
 * without duplicating settings cards. Pairs seamlessly with {@link createVoiceController} and
 * embeds automatically inside {@link ChatSettingsPanel} while speech-to-text is enabled.
 *
 * @example
 * ```tsx
 * import { VoiceSettingsCard, createVoiceController } from "@pelen/kit/ui";
 *
 * export function VoiceSettings() {
 *   const voice = createVoiceController();
 *   return <VoiceSettingsCard controller={voice} />;
 * }
 * ```
 */
export function VoiceSettingsCard(props: VoiceSettingsCardProps): JSX.Element {
  const api = usePelenApi();
  const ui = usePelenUi();
  const chatSettings = useChatSettings();
  const t = () => ui.messages().voice;

  // --- Voice Activity Detection (VAD) settings --------------------------------------------

  const [uncontrolledVadEnabled, setUncontrolledVadEnabled] = createSignal(false);
  const [uncontrolledFloatingVad, setUncontrolledFloatingVad] = createSignal(true);
  const [uncontrolledVadPosition, setUncontrolledVadPosition] =
    createSignal<FloatingVadPosition>("bottom-left");
  const [uncontrolledVadShortcut, setUncontrolledVadShortcut] = createSignal(DEFAULT_VAD_SHORTCUT);
  const [capturingShortcut, setCapturingShortcut] = createSignal(false);

  const vadEnabledDescId = createUniqueId();
  const vadFloatingDescId = createUniqueId();
  const vadShortcutDescId = createUniqueId();

  const activeVadEnabled = (): boolean =>
    props.vadEnabled ?? chatSettings?.vadEnabled() ?? uncontrolledVadEnabled();
  const activeShowFloatingVad = (): boolean =>
    props.showFloatingVadButton ?? chatSettings?.showFloatingVadButton() ?? uncontrolledFloatingVad();
  const activeFloatingVadPosition = (): FloatingVadPosition =>
    props.floatingVadPosition ?? chatSettings?.floatingVadPosition() ?? uncontrolledVadPosition();
  const activeVadShortcut = (): string =>
    props.vadShortcut ?? chatSettings?.vadShortcut() ?? uncontrolledVadShortcut();

  const handleVadEnabledChange = (enabled: boolean): void => {
    if (props.vadEnabled === undefined) {
      if (chatSettings) {
        chatSettings.setVadEnabled(enabled);
      } else {
        setUncontrolledVadEnabled(enabled);
      }
    }
    if (!enabled) {
      setCapturingShortcut(false);
      props.controller?.stopVad();
    }
    props.onVadEnabledChange?.(enabled);
  };

  const handleShowFloatingVadChange = (enabled: boolean): void => {
    if (props.showFloatingVadButton === undefined) {
      if (chatSettings) {
        chatSettings.setShowFloatingVadButton(enabled);
      } else {
        setUncontrolledFloatingVad(enabled);
      }
    }
    props.onShowFloatingVadButtonChange?.(enabled);
  };

  const handleFloatingVadPositionChange = (next: string): void => {
    if (next !== "bottom-left" && next !== "above-chat") return;
    if (props.floatingVadPosition === undefined) {
      if (chatSettings) {
        chatSettings.setFloatingVadPosition(next);
      } else {
        setUncontrolledVadPosition(next);
      }
    }
    props.onFloatingVadPositionChange?.(next);
  };

  const commitVadShortcut = (shortcut: string): void => {
    const normalized = shortcut.trim();
    if (props.vadShortcut === undefined) {
      if (chatSettings) {
        chatSettings.setVadShortcut(normalized);
      } else {
        setUncontrolledVadShortcut(normalized);
      }
    }
    props.onVadShortcutChange?.(normalized);
  };

  createEffect(() => {
    if (!capturingShortcut() || typeof window === "undefined") return;
    const onKeyDown = (event: KeyboardEvent): void => {
      event.preventDefault();
      event.stopPropagation();
      if (event.key === "Escape") {
        setCapturingShortcut(false);
        return;
      }
      const combo = vadShortcutFromEvent(event);
      if (!combo) return;
      commitVadShortcut(combo);
      setCapturingShortcut(false);
    };
    window.addEventListener("keydown", onKeyDown, true);
    onCleanup(() => window.removeEventListener("keydown", onKeyDown, true));
  });

  const vadPositionOptions = createMemo(() => [
    { value: "bottom-left", label: t().vadPositionBottomLeft },
    { value: "above-chat", label: t().vadPositionAboveChat },
  ]);

  const storageKey = () => props.storageKey ?? DEFAULT_VOICE_MODE_STORAGE_KEY;
  const shouldPersist = () => props.persistMode !== false;

  const initialMode = (): VoiceMode => {
    if (props.mode !== undefined) return props.mode;
    if (props.controller !== undefined) return props.controller.requestedMode();
    if (shouldPersist()) {
      const stored = readStoredMode(storageKey());
      if (stored !== null) return stored;
    }
    return props.defaultMode ?? "browser";
  };

  const [uncontrolledMode, setUncontrolledMode] = createSignal<VoiceMode>(initialMode());
  const activeMode = (): VoiceMode =>
    props.mode ?? props.controller?.requestedMode() ?? uncontrolledMode();

  const handleModeChange = (next: string): void => {
    if (!isVoiceMode(next)) return;
    if (props.mode === undefined) {
      if (props.controller) {
        props.controller.setMode(next);
      } else {
        setUncontrolledMode(next);
        if (shouldPersist()) {
          writeStoredMode(storageKey(), next);
        }
      }
    }
    props.onModeChange?.(next);
  };

  // --- Option 1: Browser (Web Speech API) -------------------------------------------------

  const browserSupport = createMemo(() => detectBrowserSpeechSupport(props.browserEnv));
  const [uncontrolledLang, setUncontrolledLang] = createSignal<string>(
    defaultSpeechLanguage(props.browserEnv),
  );
  const activeLanguage = (): string =>
    props.language ?? props.controller?.language() ?? uncontrolledLang();

  const languageOptions = createMemo(() => {
    const base = props.languages ?? DEFAULT_VOICE_LANGUAGES;
    const current = activeLanguage();
    const detected = defaultSpeechLanguage(props.browserEnv);
    const out = base.map((item) => ({ value: item.value, label: item.label }));
    for (const extra of [detected, current]) {
      if (extra && !out.some((item) => item.value === extra)) {
        out.unshift({ value: extra, label: extra });
      }
    }
    return out;
  });

  const handleLanguageChange = (next: string): void => {
    if (props.language === undefined) {
      if (props.controller) {
        props.controller.setLanguage(next);
      } else {
        setUncontrolledLang(next);
      }
    }
    props.onLanguageChange?.(next);
  };

  const [uncontrolledProcessLocally, setUncontrolledProcessLocally] = createSignal(false);
  const activeProcessLocally = (): boolean =>
    props.processLocally ?? props.controller?.processLocally() ?? uncontrolledProcessLocally();

  const handleProcessLocallyChange = (enabled: boolean): void => {
    if (props.processLocally === undefined) {
      if (props.controller) {
        props.controller.setProcessLocally(enabled);
      } else {
        setUncontrolledProcessLocally(enabled);
      }
    }
    props.onProcessLocallyChange?.(enabled);
  };

  const [micPermission, setMicPermission] = createSignal<MicrophonePermissionState>("unknown");
  const [micChecking, setMicChecking] = createSignal(false);
  const [micError, setMicError] = createSignal<string | null>(null);

  const [onDeviceStatus, setOnDeviceStatus] = createSignal<OnDeviceSpeechAvailability>("unavailable");
  const [installingPack, setInstallingPack] = createSignal(false);
  const [onDeviceMessage, setOnDeviceMessage] = createSignal<string | null>(null);

  let disposed = false;

  const refreshOnDeviceAvailability = async (lang: string): Promise<void> => {
    if (!browserSupport().onDevice.supported) {
      setOnDeviceStatus("unavailable");
      return;
    }
    const status = await checkOnDeviceSpeechAvailability({
      language: lang,
      ...(props.browserEnv ? { env: props.browserEnv } : {}),
    });
    if (!disposed) {
      setOnDeviceStatus(status);
    }
  };

  let micProbed = false;
  createEffect(
    on(
      () => [activeMode(), activeLanguage(), browserSupport().onDevice.supported] as const,
      ([mode, lang, supported]) => {
        if (mode !== "browser") return;
        if (!micProbed) {
          micProbed = true;
          void checkMicrophonePermission(props.browserEnv).then((state) => {
            if (!disposed) setMicPermission(state);
          });
        }
        if (supported) {
          void refreshOnDeviceAvailability(lang);
        } else {
          setOnDeviceStatus("unavailable");
        }
      },
    ),
  );

  const handleRequestMic = async (): Promise<void> => {
    if (micChecking()) return;
    setMicChecking(true);
    setMicError(null);
    try {
      const result = await requestMicrophonePermission(props.browserEnv);
      if (disposed) return;
      setMicPermission(result.state);
      if (!result.granted && result.error) {
        setMicError(result.error);
      }
    } finally {
      if (!disposed) setMicChecking(false);
    }
  };

  const handleInstallPack = async (): Promise<void> => {
    if (installingPack()) return;
    setInstallingPack(true);
    setOnDeviceMessage(null);
    try {
      const result = await installOnDeviceSpeechPack({
        language: activeLanguage(),
        ...(props.browserEnv ? { env: props.browserEnv } : {}),
      });
      if (disposed) return;
      setOnDeviceStatus(result.status);
      if (!result.ok && result.message) {
        setOnDeviceMessage(result.message);
      }
    } finally {
      if (!disposed) setInstallingPack(false);
    }
  };

  // --- Option 2: Provider API (Server) ----------------------------------------------------

  const resolvedVoiceClient = createMemo<AiVoiceSettingsClient | undefined>(() => {
    if (props.voiceClient === null) return undefined;
    if (props.voiceClient !== undefined) return props.voiceClient;
    if (props.onSaveVoiceOverride !== undefined || props.onResetVoiceOverride !== undefined) {
      return undefined;
    }
    const url = props.voiceEndpoint;
    const apiBase = props.apiBase ?? api?.apiBase;
    if (url === undefined && apiBase === undefined) return undefined;
    return createVoiceSettingsClient({
      ...(url !== undefined ? { url } : { apiBase }),
      ...(props.fetch !== undefined ? { fetch: props.fetch } : {}),
    });
  });

  // A new ladder client discards the draft, so rerun only for a target that really changed.
  const capabilitiesClient = createMemo(() => props.capabilitiesClient);
  const ladderApiBase = createMemo(() => props.apiBase ?? api?.apiBase);
  const ladderFetch = createMemo(() => props.fetch);
  const hasOwnVoiceTarget = createMemo(
    () =>
      props.voiceClient !== undefined ||
      props.voiceEndpoint !== undefined ||
      props.onSaveVoiceOverride !== undefined ||
      props.onResetVoiceOverride !== undefined,
  );
  const ladderClient = createMemo(() => {
    const explicit = capabilitiesClient();
    if (explicit === null) return undefined;
    if (explicit !== undefined) return capabilityLadderClient(explicit, "transcription");
    const apiBase = ladderApiBase();
    if (hasOwnVoiceTarget() || apiBase === undefined) return undefined;
    const url = aiSettingsCapabilitiesEndpoint(chatEndpoints(apiBase).aiSettings);
    const fetchFn: typeof fetch = ladderFetch() ?? ((input, init) => globalThis.fetch(input, init));
    return capabilityLadderClient(httpCapabilitiesClient(() => url, fetchFn), "transcription");
  });

  const [providerSaving, setProviderSaving] = createSignal(false);
  const [providerError, setProviderError] = createSignal(false);
  let activeVoiceAbort: AbortController | undefined;

  const voiceState = createMemo(() => props.voiceSettings && voiceCapabilityState(props.voiceSettings));
  const usesSavedLadder = (): boolean => {
    const ladder = voiceState()?.ladder;
    return ladder !== undefined && ladder.saved !== null && !ladder.invalid;
  };
  // Lives here because switching the voice mode unmounts the picker.
  const picker = createCapabilityPickerState(() => {
    const override = props.voiceSettings?.override;
    return override ? routeKey(override) : "";
  });

  const providerLabelById = createMemo(
    () => new Map((props.allProviders ?? []).map((provider) => [provider.id, provider.label])),
  );
  const voiceProviderName = (providerId: string): string =>
    providerLabelById().get(providerId) || providerId;
  const isVoiceProviderConfigured = (providerId: string): boolean =>
    props.voiceSettings?.providers.find((provider) => provider.id === providerId)?.configured ?? true;

  const providerLabels = createMemo<CapabilityBodyLabels>(() => ({
    activeRoute: t().activeVoiceRouteLabel,
    noActiveRoute: t().noReadyVoiceRoute,
    providers: t().sttProvidersLabel,
    configured: t().configuredBadge,
    notConfigured: t().notConfiguredBadge,
    models: t().sttModelsLabel,
    providerTabs: t().sttProvidersTabsLabel,
    searchModels: t().searchSttModels,
    filterPlaceholder: t().filterSttModelsPlaceholder,
    noModels: t().noSttModels,
    noModelsMatch: t().noSttModelsMatch,
    modelsCount: t().sttModelsCount,
    defaultModel: t().defaultModelBadge,
    save: t().saveVoiceOverride,
    reset: t().resetVoiceOverride,
    readOnly: t().readOnlyVoiceNotice,
  }));

  const hasSaveTransport = (): boolean =>
    resolvedVoiceClient() !== undefined || props.onSaveVoiceOverride !== undefined;

  const hasResetTransport = (): boolean =>
    resolvedVoiceClient() !== undefined || props.onResetVoiceOverride !== undefined;

  const canMutateVoice = (): boolean =>
    Boolean(props.voiceSettings?.editable) && (hasSaveTransport() || hasResetTransport());

  const canSelectRoute = (): boolean =>
    Boolean(props.voiceSettings?.editable) && hasSaveTransport();

  const canResetVoice = (): boolean => {
    const vs = props.voiceSettings;
    if (!vs?.editable || !hasResetTransport() || providerSaving()) return false;
    return vs.source === "override";
  };

  const unsupportedProviders = createMemo(() => {
    const all = props.allProviders;
    const vs = props.voiceSettings;
    if (!all || !vs) return [];
    const sttIds = new Set(vs.providers.map((p) => p.id));
    return all.filter((provider) => !sttIds.has(provider.id));
  });

  const handleSaveVoice = async (sel: AiVoiceOverride): Promise<void> => {
    if (!canSelectRoute() || providerSaving()) return;
    activeVoiceAbort?.abort();
    const abort = new AbortController();
    activeVoiceAbort = abort;
    setProviderSaving(true);
    setProviderError(false);
    try {
      const client = resolvedVoiceClient();
      if (client) {
        const updated = await client.save(sel, abort.signal);
        if (!disposed && activeVoiceAbort === abort) {
          props.onVoiceSettingsSaved?.(updated);
        }
      } else if (props.onSaveVoiceOverride) {
        await props.onSaveVoiceOverride(sel);
      }
    } catch (err) {
      if (!disposed && !isAbortError(err)) {
        setProviderError(true);
      }
    } finally {
      if (activeVoiceAbort === abort) activeVoiceAbort = undefined;
      if (!disposed) setProviderSaving(false);
    }
  };

  const handleResetVoice = async (): Promise<void> => {
    if (!canResetVoice()) return;
    activeVoiceAbort?.abort();
    const abort = new AbortController();
    activeVoiceAbort = abort;
    setProviderSaving(true);
    setProviderError(false);
    try {
      const client = resolvedVoiceClient();
      if (client) {
        const updated = await client.reset(abort.signal);
        if (!disposed && activeVoiceAbort === abort) {
          props.onVoiceSettingsSaved?.(updated);
        }
      } else if (props.onResetVoiceOverride) {
        await props.onResetVoiceOverride();
      }
    } catch (err) {
      if (!disposed && !isAbortError(err)) {
        setProviderError(true);
      }
    } finally {
      if (activeVoiceAbort === abort) activeVoiceAbort = undefined;
      if (!disposed) setProviderSaving(false);
    }
  };

  // --- Option 3: Local in Browser (WebGPU / ONNX) -----------------------------------------

  const models = createMemo(() => props.localModels ?? LOCAL_VOICE_MODELS);
  const store = createMemo<LocalModelStore>(() => props.modelStore ?? createDefaultModelStore());

  const [uncontrolledLocalModelId, setUncontrolledLocalModelId] = createSignal<string>(
    models()[0]?.id ?? "parakeet-tdt-0.6b-v2-int8",
  );
  const activeLocalModelId = (): string =>
    props.localModelId ?? props.controller?.localModelId() ?? uncontrolledLocalModelId();

  const [runtimeInfo, setRuntimeInfo] = createSignal<LocalVoiceRuntimeInfo | null>(
    props.controller?.localRuntime() ?? null,
  );
  const [runtimeLoading, setRuntimeLoading] = createSignal(false);
  const [modelStatuses, setModelStatuses] = createSignal<Record<string, LocalModelStatus>>({});
  const [downloadProgress, setDownloadProgress] = createSignal<
    Record<string, LocalModelDownloadProgress>
  >({});
  const [localError, setLocalError] = createSignal<string | null>(null);
  const downloadAborts = new Map<string, AbortController>();

  let modelStatusSeq = 0;

  const refreshModelStatuses = async (): Promise<void> => {
    const seq = ++modelStatusSeq;
    const activeStore = store();
    try {
      const entries = await Promise.all(
        models().map(
          async (model) =>
            [model.id, await getLocalModelStatus(model, { store: activeStore })] as const,
        ),
      );
      if (!disposed && seq === modelStatusSeq) {
        setModelStatuses(Object.fromEntries(entries));
      }
    } catch (err) {
      if (!disposed && seq === modelStatusSeq) {
        const message =
          err instanceof Error && err.message
            ? err.message
            : "Could not inspect cached local models.";
        setLocalError(message);
      }
    }
  };

  let localProbed = false;
  createEffect(
    on(
      () => activeMode(),
      (mode) => {
        if (mode !== "local" || localProbed) return;
        localProbed = true;
        setRuntimeLoading(true);
        const probe = props.detectLocalRuntime
          ? props.detectLocalRuntime()
          : props.controller
            ? props.controller.refreshLocalRuntime()
            : detectLocalVoiceRuntime();
        void probe
          .then((info) => {
            if (!disposed) setRuntimeInfo(info);
          })
          .catch(() => {
            if (!disposed) {
              setRuntimeInfo({
                webgpuSupported: false,
                webgpuAdapterAvailable: false,
                wasmSupported: false,
                executionProvider: "none",
                statusMessage: "Could not detect local browser runtime capabilities.",
              });
            }
          })
          .finally(() => {
            if (!disposed) setRuntimeLoading(false);
          });
        void refreshModelStatuses();
      },
    ),
  );

  createEffect(
    on(
      () => [models(), store()] as const,
      () => {
        if (localProbed) {
          void refreshModelStatuses();
        }
      },
      { defer: true },
    ),
  );

  onCleanup(() => {
    disposed = true;
    activeVoiceAbort?.abort();
    for (const abort of downloadAborts.values()) {
      abort.abort();
    }
    downloadAborts.clear();
  });

  const handleDownloadModel = async (model: LocalVoiceModel): Promise<void> => {
    if (downloadAborts.has(model.id)) return;
    const abort = new AbortController();
    downloadAborts.set(model.id, abort);
    setLocalError(null);
    setDownloadProgress((prev) => ({
      ...prev,
      [model.id]: {
        modelId: model.id,
        fileRole: model.files[0]?.role ?? "encoder",
        fileUrl: model.files[0]?.url ?? "",
        fileIndex: 0,
        fileCount: model.files.length,
        fileLoadedBytes: 0,
        fileTotalBytes: model.files[0]?.sizeBytes ?? model.totalBytes,
        loadedBytes: 0,
        totalBytes: model.totalBytes,
        percent: 0,
        fromCache: false,
      },
    }));

    try {
      const downloader = props.downloadModel ?? downloadLocalModel;
      await downloader(model, {
        store: store(),
        signal: abort.signal,
        ...(props.fetch !== undefined ? { fetchFn: props.fetch } : {}),
        onProgress: (progress) => {
          if (!disposed && downloadAborts.get(model.id) === abort) {
            setDownloadProgress((prev) => ({ ...prev, [model.id]: progress }));
          }
        },
      });
    } catch (err) {
      if (!disposed && !abort.signal.aborted && !isAbortError(err)) {
        const message =
          err instanceof Error && err.message ? err.message : "Model download failed.";
        setLocalError(message);
      }
    } finally {
      const isCurrent = downloadAborts.get(model.id) === abort;
      if (isCurrent) {
        downloadAborts.delete(model.id);
      }
      if (!disposed) {
        if (isCurrent) {
          setDownloadProgress((prev) => {
            const next = { ...prev };
            delete next[model.id];
            return next;
          });
        }
        await refreshModelStatuses();
      }
    }
  };

  const handleCancelDownload = (modelId: string): void => {
    const abort = downloadAborts.get(modelId);
    if (abort) {
      abort.abort();
      downloadAborts.delete(modelId);
    }
    setDownloadProgress((prev) => {
      const next = { ...prev };
      delete next[modelId];
      return next;
    });
  };

  const handleUseLocalModel = (model: LocalVoiceModel): void => {
    if (props.localModelId === undefined) {
      if (props.controller) {
        props.controller.setLocalModelId(model);
      } else {
        setUncontrolledLocalModelId(model.id);
      }
    }
    props.onLocalModelChange?.(model.id);
  };

  const handleDeleteModelCache = async (model: LocalVoiceModel): Promise<void> => {
    handleCancelDownload(model.id);
    setLocalError(null);
    try {
      await deleteLocalModel(model, { store: store() });
      if (props.controller?.localEngine.getLoadedModelId() === model.id) {
        await props.controller.localEngine.unload();
      }
      if (!disposed) {
        await refreshModelStatuses();
      }
    } catch (err) {
      if (!disposed) {
        const message =
          err instanceof Error && err.message ? err.message : "Could not delete cached model.";
        setLocalError(message);
      }
    }
  };

  const permissionBadge = (): {
    label: string;
    variant: "success" | "destructive" | "secondary" | "outline";
  } => {
    switch (micPermission()) {
      case "granted":
        return { label: t().permissionGranted, variant: "success" };
      case "denied":
        return { label: t().permissionDenied, variant: "destructive" };
      case "prompt":
        return { label: t().permissionPrompt, variant: "secondary" };
      default:
        return { label: t().permissionUnknown, variant: "outline" };
    }
  };

  const onDeviceBadge = (): {
    label: string;
    variant: "success" | "info" | "secondary" | "outline";
  } => {
    switch (onDeviceStatus()) {
      case "available":
        return { label: t().onDeviceAvailable, variant: "success" };
      case "downloadable":
        return { label: t().onDeviceDownloadable, variant: "info" };
      case "downloading":
        return { label: t().onDeviceDownloading, variant: "secondary" };
      default:
        return { label: t().onDeviceUnavailable, variant: "outline" };
    }
  };

  return (
    <SettingsCard
      defaultTitle={t().title}
      defaultDescription={t().description}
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
      builtInActions={
        <Show when={props.showModeBadge !== false}>
          <Badge variant="outline">
            {activeMode() === "browser"
              ? t().modeBrowserShort
              : activeMode() === "provider"
                ? t().modeProviderShort
                : t().modeLocalShort}
          </Badge>
        </Show>
      }
    >
        <Show when={props.controller?.fallbackReason()}>
          {(reason) => (
            <Alert variant="default" class="border-warning/50 text-warning">
              <IconAlert size={16} />
              <AlertTitle>{t().fallbackActiveTitle}</AlertTitle>
              <AlertDescription>{reason()}</AlertDescription>
            </Alert>
          )}
        </Show>

        <Tabs value={activeMode()} onChange={handleModeChange} class="min-w-0">
          <TabsList
            aria-label={t().modeSelectorLabel}
            class="grid h-auto w-full grid-cols-1 gap-1 p-1 sm:grid-cols-3"
          >
            <TabsTrigger value="browser" class="flex items-center justify-center gap-1.5 py-2 text-xs sm:text-sm">
              <IconMic size={15} />
              <span class="truncate">{t().modeBrowserLabel}</span>
            </TabsTrigger>
            <TabsTrigger value="provider" class="flex items-center justify-center gap-1.5 py-2 text-xs sm:text-sm">
              <IconServer size={15} />
              <span class="truncate">{t().modeProviderLabel}</span>
            </TabsTrigger>
            <TabsTrigger value="local" class="flex items-center justify-center gap-1.5 py-2 text-xs sm:text-sm">
              <IconGpu size={15} />
              <span class="truncate">{t().modeLocalLabel}</span>
            </TabsTrigger>
          </TabsList>

          {/* Option 1: Browser (Web Speech API) */}
          <TabsContent value="browser" class="mt-4 flex flex-col gap-4">
            <p class="text-sm text-muted-foreground">{t().modeBrowserDescription}</p>

            <div class="flex flex-col gap-2 rounded-lg border border-border bg-muted/25 p-3">
              <div class="flex flex-wrap items-center justify-between gap-2">
                <span class="text-sm font-medium text-foreground">{t().browserSupportLabel}</span>
                <div class="flex flex-wrap items-center gap-1.5">
                  <Badge variant="outline">{browserDisplayName(browserSupport().browser)}</Badge>
                  <Badge variant={browserSupport().supported ? "success" : "warning"}>
                    {browserSupport().supported ? t().supported : t().unsupported}
                  </Badge>
                </div>
              </div>
              <p class="text-xs text-muted-foreground">{browserSupport().message}</p>
            </div>

            <div class="grid gap-4 sm:grid-cols-2">
              <Select
                label={t().languageLabel}
                value={activeLanguage()}
                onChange={handleLanguageChange}
                options={languageOptions()}
              />

              <div class="flex flex-col justify-between gap-2 rounded-lg border border-border bg-card p-3">
                <div class="flex flex-wrap items-center justify-between gap-2">
                  <span class="text-sm font-medium text-foreground">
                    {t().microphonePermissionLabel}
                  </span>
                  <Badge variant={permissionBadge().variant}>{permissionBadge().label}</Badge>
                </div>
                <div class="flex flex-wrap items-center gap-2">
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    loading={micChecking()}
                    onClick={() => void handleRequestMic()}
                  >
                    {micChecking()
                      ? t().checkingMicrophone
                      : micPermission() === "granted"
                        ? t().recheckMicrophone
                        : t().checkAllowMicrophone}
                  </Button>
                </div>
                <Show when={micError()}>
                  {(err) => <p class="text-xs text-destructive">{err()}</p>}
                </Show>
              </div>
            </div>

            <div class="flex flex-col gap-3 rounded-lg border border-border bg-card p-3">
              <div class="flex flex-wrap items-center justify-between gap-2">
                <span class="text-sm font-medium text-foreground">{t().onDeviceSectionTitle}</span>
                <Show when={browserSupport().onDevice.supported}>
                  <Badge variant={onDeviceBadge().variant}>{onDeviceBadge().label}</Badge>
                </Show>
              </div>
              <Show
                when={
                  browserSupport().onDevice.supported ||
                  browserSupport().onDevice.processLocallySupported
                }
                fallback={
                  <p class="text-xs text-muted-foreground">{t().onDeviceUnsupportedNote}</p>
                }
              >
                <div class="flex flex-wrap items-center justify-between gap-3">
                  <Switch
                    label={t().onDeviceOnlyLabel}
                    checked={activeProcessLocally()}
                    onChange={handleProcessLocallyChange}
                  />
                  <Show when={browserSupport().onDevice.canInstall}>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      loading={installingPack()}
                      disabled={onDeviceStatus() === "available" || installingPack()}
                      onClick={() => void handleInstallPack()}
                    >
                      <IconDownload size={14} />
                      <span>
                        {installingPack() ? t().installingLanguagePack : t().installLanguagePack}
                      </span>
                    </Button>
                  </Show>
                </div>
                <Show when={onDeviceMessage()}>
                  {(msg) => <p class="text-xs text-muted-foreground">{msg()}</p>}
                </Show>
              </Show>
            </div>
          </TabsContent>

          {/* Option 2: Provider API (Server) */}
          <TabsContent value="provider" class="mt-4 flex flex-col gap-4">
            <p class="text-sm text-muted-foreground">{t().modeProviderDescription}</p>

            <Show
              when={voiceState()}
              fallback={
                <div class="rounded-lg border border-dashed border-border p-4 text-sm">
                  <p class="font-medium text-foreground">{t().providerNotConfiguredTitle}</p>
                  <p class="mt-1 text-xs text-muted-foreground">
                    {t().providerNotConfiguredDescription}
                  </p>
                </div>
              }
            >
              {(state) => (
                <CapabilityBody
                  state={state()}
                  labels={providerLabels()}
                  picker={picker}
                  source={
                    state().override !== null
                      ? { label: t().voiceSourceOverride, chosen: true }
                      : usesSavedLadder()
                        ? { label: ui.messages().aiCapabilities.sourceSavedLadder, chosen: true }
                        : { label: t().voiceSourceDefaults, chosen: false }
                  }
                  pinned={state().override}
                  current={state().override ?? state().effective}
                  providerName={voiceProviderName}
                  isConfigured={isVoiceProviderConfigured}
                  showProviders
                  unsupported={{
                    providers: unsupportedProviders(),
                    badge: t().unsupportedSttBadge,
                    note: t().unsupportedProvidersNote,
                  }}
                  showModels
                  searchable={props.searchable}
                  modelAttribute="data-voice-model"
                  canSelect={canSelectRoute()}
                  canReset={canResetVoice()}
                  canMutate={canMutateVoice()}
                  saving={providerSaving()}
                  error={
                    providerError()
                      ? {
                          title: t().voiceUpdateErrorTitle,
                          description: t().voiceUpdateErrorDescription,
                        }
                      : undefined
                  }
                  onSave={(route) => void handleSaveVoice(route)}
                  onReset={() => void handleResetVoice()}
                >
                  <Show when={state().ladder}>
                    {(ladder) => (
                      <CapabilityLadderSection
                        capability="transcription"
                        ladder={ladder()}
                        summary={routesSummary(state().routes)}
                        routes={state().routes}
                        providers={state().providers.map((provider) => ({
                          ...provider,
                          label: voiceProviderName(provider.id),
                        }))}
                        activeOverride={state().override}
                        client={ladderClient()}
                        defaultOpen={props.ladderDefaultOpen}
                        onSaved={props.onVoiceSettingsSaved}
                        onReload={props.onReloadVoiceSettings}
                      />
                    )}
                  </Show>
                </CapabilityBody>
              )}
            </Show>
          </TabsContent>

          {/* Option 3: Local in Browser (WebGPU / ONNX) */}
          <TabsContent value="local" class="mt-4 flex flex-col gap-4">
            <p class="text-sm text-muted-foreground">{t().modeLocalDescription}</p>

            <div class="flex flex-col gap-2 rounded-lg border border-border bg-muted/25 p-3">
              <div class="flex flex-wrap items-center justify-between gap-2">
                <span class="text-sm font-medium text-foreground">{t().runtimeStatusLabel}</span>
                <Show
                  when={!runtimeLoading() && runtimeInfo()}
                  fallback={<Badge variant="outline">{t().runtimeChecking}</Badge>}
                >
                  {(info) => (
                    <Badge
                      variant={
                        info().executionProvider === "webgpu"
                          ? "success"
                          : info().executionProvider === "wasm"
                            ? "warning"
                            : "destructive"
                      }
                    >
                      {info().executionProvider === "webgpu"
                        ? t().runtimeWebGpuReady
                        : info().executionProvider === "wasm"
                          ? t().runtimeWasmFallback
                          : t().runtimeUnsupported}
                    </Badge>
                  )}
                </Show>
              </div>
              <Show when={runtimeInfo()}>
                {(info) => <p class="text-xs text-muted-foreground">{info().statusMessage}</p>}
              </Show>
            </div>

            <Show when={localError()}>
              {(err) => (
                <Alert variant="destructive">
                  <IconAlert size={16} />
                  <AlertTitle>{t().localActionErrorTitle}</AlertTitle>
                  <AlertDescription>{err()}</AlertDescription>
                </Alert>
              )}
            </Show>

            <div class="flex flex-col gap-2">
              <span class="text-xs font-medium uppercase tracking-wide text-muted-foreground">
                {t().localModelsLabel}
              </span>
              <ul class="grid gap-3">
                <For each={models()}>
                  {(model) => {
                    const status = () => modelStatuses()[model.id];
                    const progress = () => downloadProgress()[model.id];
                    const isInstalled = () => status()?.installed === true;
                    const hasStoredBytes = () => (status()?.bytesStored ?? 0) > 0;
                    const isSelected = () => activeLocalModelId() === model.id;
                    const isActive = () => isSelected() && isInstalled();
                    const isDownloading = () => progress() !== undefined;
                    const isMultilingual = () => model.languages.includes("multilingual");

                    return (
                      <li
                        data-local-model-id={model.id}
                        class={cn(
                          "flex flex-col gap-3 rounded-lg border bg-card p-3 transition-colors",
                          isActive() ? "border-primary/60" : "border-border",
                        )}
                      >
                        <div class="flex flex-wrap items-start justify-between gap-2">
                          <div class="flex min-w-0 flex-col gap-1">
                            <div class="flex flex-wrap items-center gap-1.5">
                              <span class="text-sm font-medium text-foreground">{model.label}</span>
                              <Show when={model.recommended}>
                                <Badge variant="default">{t().recommendedBadge}</Badge>
                              </Show>
                              <Show when={isActive()}>
                                <Badge variant="success">{t().activeModelBadge}</Badge>
                              </Show>
                              <Show when={isInstalled()}>
                                <Badge variant="secondary">{t().installedBadge}</Badge>
                              </Show>
                            </div>
                            <p class="text-xs text-muted-foreground">{model.description}</p>
                            <div class="flex flex-wrap items-center gap-1.5 pt-0.5 text-xs text-muted-foreground">
                              <Badge variant="outline">{model.license}</Badge>
                              <Badge variant="outline">{formatBytes(model.totalBytes)}</Badge>
                              <Badge variant="outline">
                                {isMultilingual() ? t().multilingualBadge : t().englishBadge}
                              </Badge>
                              <Badge variant="outline">{model.quantization.toUpperCase()}</Badge>
                              <Badge variant={model.supportsWebGpu ? "secondary" : "outline"}>
                                {model.supportsWebGpu ? "WebGPU" : "WASM"}
                              </Badge>
                            </div>
                          </div>

                          <div class="flex shrink-0 flex-wrap items-center gap-1.5">
                            <Show
                              when={isDownloading()}
                              fallback={
                                <Show
                                  when={isInstalled()}
                                  fallback={
                                    <Button
                                      type="button"
                                      size="sm"
                                      onClick={() => void handleDownloadModel(model)}
                                    >
                                      <IconDownload size={14} />
                                      <span>{t().downloadModel}</span>
                                    </Button>
                                  }
                                >
                                  <Show when={!isActive()}>
                                    <Button
                                      type="button"
                                      size="sm"
                                      variant="outline"
                                      onClick={() => handleUseLocalModel(model)}
                                    >
                                      <IconCheck size={14} />
                                      <span>{t().useModel}</span>
                                    </Button>
                                  </Show>
                                  <Button
                                    type="button"
                                    size="sm"
                                    variant="ghost"
                                    onClick={() => void handleDeleteModelCache(model)}
                                  >
                                    <IconTrash size={14} />
                                    <span>{t().deleteCache}</span>
                                  </Button>
                                </Show>
                              }
                            >
                              <Button
                                type="button"
                                size="sm"
                                variant="outline"
                                onClick={() => handleCancelDownload(model.id)}
                              >
                                <IconX size={14} />
                                <span>{t().cancelDownload}</span>
                              </Button>
                            </Show>
                            <Show when={!isInstalled() && !isDownloading() && hasStoredBytes()}>
                              <Button
                                type="button"
                                size="sm"
                                variant="ghost"
                                onClick={() => void handleDeleteModelCache(model)}
                              >
                                <IconTrash size={14} />
                                <span>{t().deleteCache}</span>
                              </Button>
                            </Show>
                          </div>
                        </div>

                        <Show when={progress()}>
                          {(p) => (
                            <ProgressBar
                              value={p().percent}
                              max={100}
                              size="sm"
                              showValue
                              label={t().downloadingProgress(model.label)}
                            />
                          )}
                        </Show>
                      </li>
                    );
                  }}
                </For>
              </ul>
            </div>
          </TabsContent>
        </Tabs>

        <Show when={props.showVadSettings !== false}>
          <div
            data-vad-settings=""
            class="flex flex-col divide-y divide-border rounded-lg border border-border bg-muted/20 p-3.5"
          >
            <div class="flex items-start justify-between gap-4 pb-3 first:pt-0 last:pb-0">
              <div class="flex min-w-0 flex-col gap-0.5">
                <div class="flex items-center gap-1.5">
                  <IconAudio size={15} class="shrink-0 text-muted-foreground" />
                  <span class="text-sm font-medium text-foreground">{t().vadEnabledLabel}</span>
                </div>
                <p id={vadEnabledDescId} class="text-xs text-muted-foreground">
                  {t().vadEnabledDescription}
                </p>
              </div>
              <Switch
                checked={activeVadEnabled()}
                onChange={handleVadEnabledChange}
                aria-label={t().vadEnabledLabel}
                aria-describedby={vadEnabledDescId}
              />
            </div>

            <Show when={activeVadEnabled()}>
              <div class="flex flex-col gap-3 py-3">
                <div class="flex items-start justify-between gap-4">
                  <div class="flex min-w-0 flex-col gap-0.5">
                    <span class="text-sm font-medium text-foreground">
                      {t().vadFloatingButtonLabel}
                    </span>
                    <p id={vadFloatingDescId} class="text-xs text-muted-foreground">
                      {t().vadFloatingButtonDescription}
                    </p>
                  </div>
                  <Switch
                    checked={activeShowFloatingVad()}
                    onChange={handleShowFloatingVadChange}
                    aria-label={t().vadFloatingButtonLabel}
                    aria-describedby={vadFloatingDescId}
                  />
                </div>

                <Show when={activeShowFloatingVad()}>
                  <div class="max-w-xs">
                    <Select
                      label={t().vadFloatingPositionLabel}
                      value={activeFloatingVadPosition()}
                      onChange={handleFloatingVadPositionChange}
                      options={vadPositionOptions()}
                    />
                  </div>
                </Show>
              </div>

              <div class="flex flex-wrap items-start justify-between gap-3 pt-3">
                <div class="flex min-w-0 flex-col gap-0.5">
                  <span class="text-sm font-medium text-foreground">{t().vadShortcutLabel}</span>
                  <p id={vadShortcutDescId} class="text-xs text-muted-foreground">
                    {t().vadShortcutDescription}
                  </p>
                </div>
                <div class="flex flex-wrap items-center gap-1.5" aria-describedby={vadShortcutDescId}>
                  <Kbd>
                    {capturingShortcut()
                      ? t().vadShortcutPressKeys
                      : activeVadShortcut() || t().vadShortcutNone}
                  </Kbd>
                  <Button
                    type="button"
                    size="sm"
                    variant={capturingShortcut() ? "default" : "outline"}
                    onClick={() => setCapturingShortcut((prev) => !prev)}
                  >
                    {capturingShortcut() ? t().cancelDownload : t().vadShortcutChange}
                  </Button>
                  <Show when={activeVadShortcut().length > 0}>
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      onClick={() => {
                        setCapturingShortcut(false);
                        commitVadShortcut("");
                      }}
                    >
                      {t().vadShortcutClear}
                    </Button>
                  </Show>
                  <Show when={activeVadShortcut() !== DEFAULT_VAD_SHORTCUT}>
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      onClick={() => {
                        setCapturingShortcut(false);
                        commitVadShortcut(DEFAULT_VAD_SHORTCUT);
                      }}
                    >
                      {t().vadShortcutReset}
                    </Button>
                  </Show>
                </div>
              </div>
            </Show>
          </div>
        </Show>
    </SettingsCard>
  );
}

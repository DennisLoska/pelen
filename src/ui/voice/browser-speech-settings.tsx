import { createEffect, createMemo, createSignal, on, onCleanup, Show, type JSX } from "solid-js";
import { SETTING_ROWS_CLASS, SettingRow } from "../chat/chat-setting-row.js";
import { cn } from "../cn.js";
import { usePelenUi } from "../i18n/index.js";
import { IconDownload } from "../icons.js";
import { Badge, type BadgeProps } from "../primitives/badge.js";
import { Button } from "../primitives/button.js";
import { Select } from "../primitives/select.js";
import { Switch } from "../primitives/switch.js";
import {
  checkMicrophonePermission,
  checkOnDeviceSpeechAvailability,
  defaultSpeechLanguage,
  installOnDeviceSpeechPack,
  requestMicrophonePermission,
} from "./browser-speech.js";
import type { VoiceController } from "./create-voice-controller.js";
import type {
  MicrophonePermissionState,
  OnDeviceSpeechAvailability,
  VoiceBrowserFamily,
} from "./types.js";

/** Recognition language that {@link BrowserSpeechSettings} offers. */
export interface VoiceLanguageOption {
  /** BCP-47 speech recognition language tag (for example `"en-US"` or `"de-DE"`). */
  readonly value: string;
  /** Human-readable display label. */
  readonly label: string;
}

/** Recognition languages that {@link BrowserSpeechSettings} offers by default. */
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

/** Props for {@link BrowserSpeechSettings}. */
export interface BrowserSpeechSettingsProps {
  /** Voice controller whose browser speech recognition is set up. Read once. */
  controller: VoiceController;
  /**
   * Recognition languages to offer. The browser's own and the current one are added when missing.
   * @default undefined
   * Offers {@link DEFAULT_VOICE_LANGUAGES}.
   */
  languages?: readonly VoiceLanguageOption[];
  /** Additional classes merged onto the root element. */
  class?: string;
}

const BROWSER_NAMES: Readonly<Partial<Record<VoiceBrowserFamily, string>>> = {
  chrome: "Chrome",
  edge: "Edge",
  safari: "Safari",
  firefox: "Firefox",
};

/** Permission to use the microphone. Asks only when the button is pressed. */
function MicrophoneRow(props: { controller: VoiceController }): JSX.Element {
  const ui = usePelenUi();
  const t = () => ui.messages().voice;
  const env = props.controller.browserEnv;
  const [permission, setPermission] = createSignal<MicrophonePermissionState>("unknown");
  const [checking, setChecking] = createSignal(false);
  const [error, setError] = createSignal<string>();
  let requested = false;
  void checkMicrophonePermission(env).then((state) => {
    if (!requested) setPermission(state);
  });

  const request = async (): Promise<void> => {
    requested = true;
    setChecking(true);
    setError(undefined);
    const result = await requestMicrophonePermission(env);
    setPermission(result.state);
    setError(result.granted ? undefined : result.error);
    setChecking(false);
  };
  const badge = (): { label: string; variant: BadgeProps["variant"] } => {
    switch (permission()) {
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

  return (
    <SettingRow label={t().microphonePermissionLabel} error={error()}>
      <Badge variant={badge().variant}>{badge().label}</Badge>
      <Button size="sm" variant="outline" loading={checking()} onClick={() => void request()}>
        {checking()
          ? t().checkingMicrophone
          : permission() === "granted"
            ? t().recheckMicrophone
            : t().checkAllowMicrophone}
      </Button>
    </SettingRow>
  );
}

/** Recognition on the device, which Chrome offers per language. */
function OnDeviceRow(props: { controller: VoiceController }): JSX.Element {
  const ui = usePelenUi();
  const t = () => ui.messages().voice;
  const controller = props.controller;
  const env = controller.browserEnv !== undefined ? { env: controller.browserEnv } : {};
  const support = controller.browserSpeech.support.onDevice;
  const [pack, setPack] = createSignal<OnDeviceSpeechAvailability>("unavailable");
  const [installing, setInstalling] = createSignal(false);
  const [message, setMessage] = createSignal<string>();
  let disposed = false;
  onCleanup(() => {
    disposed = true;
  });
  const isCurrent = (language: string): boolean => !disposed && controller.language() === language;

  createEffect(on(controller.language, (language) => {
    setMessage(undefined);
    setPack("unavailable");
    if (!support.supported) return;
    void checkOnDeviceSpeechAvailability({ language, ...env }).then((status) => {
      if (isCurrent(language)) setPack(status);
    });
  }));

  const install = async (): Promise<void> => {
    const language = controller.language();
    setInstalling(true);
    setMessage(undefined);
    const result = await installOnDeviceSpeechPack({ language, ...env });
    setInstalling(false);
    if (!isCurrent(language)) return;
    setPack(result.status);
    setMessage(result.ok ? undefined : result.message);
  };
  const badge = (): { label: string; variant: BadgeProps["variant"] } => {
    switch (pack()) {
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
  const offered = support.supported || support.processLocallySupported;

  return (
    <SettingRow label={t().onDeviceSectionTitle} description={offered ? undefined : t().onDeviceUnsupportedNote} error={message()}>
      <Show when={support.supported}>
        <Badge variant={badge().variant}>{badge().label}</Badge>
      </Show>
      <Show when={offered && support.canInstall}>
        <Button
          size="sm"
          variant="outline"
          loading={installing()}
          disabled={pack() === "available"}
          onClick={() => void install()}
        >
          <IconDownload size={14} />
          {installing() ? t().installingLanguagePack : t().installLanguagePack}
        </Button>
      </Show>
      <Show when={offered}>
        <Switch
          label={t().onDeviceOnlyLabel}
          checked={controller.processLocally()}
          onChange={controller.setProcessLocally}
        />
      </Show>
    </SettingRow>
  );
}

/**
 * Settings for the speech recognition of the browser: whether it works here, the language, the microphone
 * permission and recognition on the device.
 *
 * @remarks Showing the block never opens the microphone. The browser asks for it when the user presses the button.
 * @example
 * ```tsx
 * import { BrowserSpeechSettings, createVoiceController } from "@pelen/kit/ui";
 *
 * export function SpeechSettings() {
 *   const voice = createVoiceController({ defaultMode: "browser" });
 *   return <BrowserSpeechSettings controller={voice} />;
 * }
 * ```
 */
export function BrowserSpeechSettings(props: BrowserSpeechSettingsProps): JSX.Element {
  const ui = usePelenUi();
  const t = () => ui.messages().voice;
  const controller = props.controller;
  const support = controller.browserSpeech.support;
  const languages = createMemo(() => {
    const offered = [...(props.languages ?? DEFAULT_VOICE_LANGUAGES)];
    for (const value of [defaultSpeechLanguage(controller.browserEnv), controller.language()]) {
      if (value && !offered.some((option) => option.value === value)) offered.unshift({ value, label: value });
    }
    return offered;
  });
  return (
    <div role="group" aria-label={t().modeBrowserLabel} class={cn(SETTING_ROWS_CLASS, props.class)}>
      <SettingRow label={t().browserSupportLabel} description={support.message}>
        <Badge variant="outline">{BROWSER_NAMES[support.browser] ?? "Browser"}</Badge>
        <Badge variant={support.supported ? "success" : "warning"}>
          {support.supported ? t().supported : t().unsupported}
        </Badge>
      </SettingRow>
      <SettingRow label={t().languageLabel}>
        <Select
          class="w-52"
          ariaLabel={t().languageLabel}
          value={controller.language()}
          onChange={controller.setLanguage}
          options={languages()}
        />
      </SettingRow>
      <MicrophoneRow controller={controller} />
      <OnDeviceRow controller={controller} />
    </div>
  );
}

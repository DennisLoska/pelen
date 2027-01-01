import { Show, type JSX } from "solid-js";
import { cn } from "../cn.js";
import { usePelenUi } from "../i18n/index.js";
import { IconAlert } from "../icons.js";
import { Alert, AlertDescription, AlertTitle } from "../primitives/alert.js";
import { RadioGroup, RadioGroupItem } from "../primitives/radio-group.js";
import type { VoiceController } from "./create-voice-controller.js";
import type { VoiceMode } from "./types.js";

/** Props for {@link VoiceModeSelect}. */
export interface VoiceModeSelectProps {
  /** Voice controller whose mode is chosen. Read once. */
  controller: VoiceController;
  /** Additional classes merged onto the root element. */
  class?: string;
}

/**
 * Lets users choose where speech becomes text: in the browser, on the server or with a local model.
 *
 * @remarks Tells when the chosen mode does not work here and which one is used instead. Show the settings
 * of the chosen mode next to it: {@link BrowserSpeechSettings}, {@link LocalVoiceModels}, or the AI
 * settings blocks with `capability="transcription"` for the server.
 * @example
 * ```tsx
 * import { BrowserSpeechSettings, LocalVoiceModels, VoiceModeSelect, createVoiceController } from "@pelen/kit/ui";
 * import { Show } from "solid-js";
 *
 * export function VoiceSettings() {
 *   const voice = createVoiceController();
 *   return (
 *     <>
 *       <VoiceModeSelect controller={voice} />
 *       <Show when={voice.requestedMode() === "browser"}><BrowserSpeechSettings controller={voice} /></Show>
 *       <Show when={voice.requestedMode() === "local"}><LocalVoiceModels controller={voice} /></Show>
 *     </>
 *   );
 * }
 * ```
 */
export function VoiceModeSelect(props: VoiceModeSelectProps): JSX.Element {
  const ui = usePelenUi();
  const t = () => ui.messages().voice;
  const controller = props.controller;
  return (
    <div class={cn("grid min-w-0 grid-cols-1 content-start gap-3", props.class)}>
      <RadioGroup
        label={t().modeSelectorLabel}
        value={controller.requestedMode()}
        onChange={(mode) => controller.setMode(mode as VoiceMode)}
      >
        <RadioGroupItem value="browser" label={t().modeBrowserLabel} description={t().modeBrowserDescription} />
        <RadioGroupItem value="provider" label={t().modeProviderLabel} description={t().modeProviderDescription} />
        <RadioGroupItem value="local" label={t().modeLocalLabel} description={t().modeLocalDescription} />
      </RadioGroup>
      <Show when={controller.fallbackReason()}>
        {(reason) => (
          <Alert variant="warning">
            <IconAlert size={16} />
            <AlertTitle>{t().fallbackActiveTitle}</AlertTitle>
            <AlertDescription>{reason()}</AlertDescription>
          </Alert>
        )}
      </Show>
    </div>
  );
}

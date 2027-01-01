import { For, Match, Switch, type JSX } from "solid-js";
import { cn } from "../cn.js";
import { usePelenUi } from "../i18n/index.js";
import { SETTING_ROWS_CLASS, SwitchRow } from "./chat-setting-row.js";
import { useBlockChatSettings, type ChatSettingsController } from "./chat-settings.js";

/** Setting that {@link ChatPreferences} can show. */
export type ChatPreferenceField = "floatingButton" | "attachments" | "speechToText";

/** Props for {@link ChatPreferences}. */
export interface ChatPreferencesProps {
  /**
   * Settings to use instead of those of the nearest {@link ChatSettingsProvider}. Read once.
   * @default undefined
   */
  settings?: ChatSettingsController;
  /** Settings to show, in this order. @default ["floatingButton", "attachments", "speechToText"] */
  fields?: readonly ChatPreferenceField[];
  /** Additional classes merged onto the root element. */
  class?: string;
}

const ALL_FIELDS: readonly ChatPreferenceField[] = ["floatingButton", "attachments", "speechToText"];

/**
 * Switches for the floating chat button, file uploads and speech-to-text.
 *
 * @remarks Turning off speech-to-text also releases the microphone: see {@link VoiceControllerOptions.settings}.
 * @example
 * ```tsx
 * import { ChatPreferences, ChatSettingsProvider } from "@pelen/kit/ui";
 *
 * const view = (
 *   <ChatSettingsProvider>
 *     <ChatPreferences fields={["attachments", "speechToText"]} />
 *   </ChatSettingsProvider>
 * );
 * ```
 */
export function ChatPreferences(props: ChatPreferencesProps): JSX.Element {
  const ui = usePelenUi();
  const t = () => ui.messages().chatSettings;
  const settings = useBlockChatSettings(props);
  return (
    <div role="group" aria-label={t().title} class={cn(SETTING_ROWS_CLASS, props.class)}>
      <For each={props.fields ?? ALL_FIELDS}>
        {(field) => (
          <Switch>
            <Match when={field === "floatingButton"}>
              <SwitchRow
                label={t().floatingButtonLabel}
                description={t().floatingButtonDescription}
                checked={settings.showFloatingButton()}
                onChange={settings.setShowFloatingButton}
              />
            </Match>
            <Match when={field === "attachments"}>
              <SwitchRow
                label={t().attachmentsLabel}
                description={t().attachmentsDescription}
                checked={settings.allowAttachments()}
                onChange={settings.setAllowAttachments}
              />
            </Match>
            <Match when={field === "speechToText"}>
              <SwitchRow
                label={t().sttLabel}
                description={t().sttDescription}
                checked={settings.sttEnabled()}
                onChange={settings.setSttEnabled}
              />
            </Match>
          </Switch>
        )}
      </For>
    </div>
  );
}

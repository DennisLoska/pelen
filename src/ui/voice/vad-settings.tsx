import { createEffect, createSignal, createUniqueId, For, Match, onCleanup, Show, Switch, type JSX } from "solid-js";
import { SETTING_ROWS_CLASS, SettingRow, SwitchRow } from "../chat/chat-setting-row.js";
import { useBlockChatSettings, type ChatSettingsController } from "../chat/chat-settings.js";
import { cn } from "../cn.js";
import { usePelenUi } from "../i18n/index.js";
import { Button } from "../primitives/button.js";
import { Kbd } from "../primitives/kbd.js";
import { Select } from "../primitives/select.js";
import type { FloatingVadPosition } from "./types.js";
import { vadShortcutFromEvent } from "./vad-shortcut.js";

/** Setting that {@link VadSettings} can show. */
export type VadSettingsField = "enabled" | "floatingButton" | "position" | "shortcut";

/** Props for {@link VadSettings}. */
export interface VadSettingsProps {
  /**
   * Settings to use instead of those of the nearest {@link ChatSettingsProvider}. Read once.
   * @default undefined
   */
  settings?: ChatSettingsController;
  /** Settings to show, in this order. @default ["enabled", "floatingButton", "position", "shortcut"] */
  fields?: readonly VadSettingsField[];
  /** Additional classes merged onto the root element. */
  class?: string;
}

const ALL_FIELDS: readonly VadSettingsField[] = ["enabled", "floatingButton", "position", "shortcut"];

/** Shows the shortcut and records a new one from the keyboard. */
function ShortcutRow(props: { settings: ChatSettingsController }): JSX.Element {
  const ui = usePelenUi();
  const t = () => ui.messages().voice;
  const descriptionId = createUniqueId();
  const [recording, setRecording] = createSignal(false);
  const shortcut = () => props.settings.vadShortcut();
  const standard = () => props.settings.defaults().vadShortcut;
  const save = (next: string): void => {
    setRecording(false);
    props.settings.setVadShortcut(next);
  };

  createEffect(() => {
    if (!recording()) return;
    const onKeyDown = (event: KeyboardEvent): void => {
      event.preventDefault();
      event.stopPropagation();
      if (event.key === "Escape") {
        setRecording(false);
        return;
      }
      const combination = vadShortcutFromEvent(event);
      if (combination) save(combination);
    };
    window.addEventListener("keydown", onKeyDown, true);
    onCleanup(() => window.removeEventListener("keydown", onKeyDown, true));
  });

  return (
    <SettingRow label={t().vadShortcutLabel} description={t().vadShortcutDescription} descriptionId={descriptionId}>
      <Kbd>{recording() ? t().vadShortcutPressKeys : shortcut() || t().vadShortcutNone}</Kbd>
      <Button
        size="sm"
        variant={recording() ? "default" : "outline"}
        aria-describedby={descriptionId}
        onClick={() => setRecording((on) => !on)}
      >
        {recording() ? t().cancelDownload : t().vadShortcutChange}
      </Button>
      <Show when={shortcut() !== ""}>
        <Button size="sm" variant="ghost" onClick={() => save("")}>{t().vadShortcutClear}</Button>
      </Show>
      <Show when={shortcut() !== standard()}>
        <Button size="sm" variant="ghost" onClick={() => save(standard())}>{t().vadShortcutReset}</Button>
      </Show>
    </SettingRow>
  );
}

/**
 * Settings for Voice Activity Detection: on or off, the floating button and its position, and the
 * keyboard shortcut.
 *
 * @remarks The details show only while detection is on, and the position only while the floating button
 * is on. Turning detection off also releases the microphone: see {@link VoiceControllerOptions.settings}.
 * @example
 * ```tsx
 * import { ChatSettingsProvider, VadSettings } from "@pelen/kit/ui";
 *
 * const view = (
 *   <ChatSettingsProvider>
 *     <VadSettings fields={["enabled", "shortcut"]} />
 *   </ChatSettingsProvider>
 * );
 * ```
 */
export function VadSettings(props: VadSettingsProps): JSX.Element {
  const ui = usePelenUi();
  const t = () => ui.messages().voice;
  const settings = useBlockChatSettings(props);
  return (
    <div role="group" aria-label={t().vadSectionTitle} class={cn(SETTING_ROWS_CLASS, props.class)}>
      <For each={props.fields ?? ALL_FIELDS}>
        {(field) => (
          <Switch>
            <Match when={field === "enabled"}>
              <SwitchRow
                label={t().vadEnabledLabel}
                description={t().vadEnabledDescription}
                checked={settings.vadEnabled()}
                onChange={settings.setVadEnabled}
              />
            </Match>
            <Match when={field === "floatingButton" && settings.vadEnabled()}>
              <SwitchRow
                label={t().vadFloatingButtonLabel}
                description={t().vadFloatingButtonDescription}
                checked={settings.showFloatingVadButton()}
                onChange={settings.setShowFloatingVadButton}
              />
            </Match>
            <Match when={field === "position" && settings.vadEnabled() && settings.showFloatingVadButton()}>
              <SettingRow label={t().vadFloatingPositionLabel}>
                <Select
                  class="w-52"
                  ariaLabel={t().vadFloatingPositionLabel}
                  value={settings.floatingVadPosition()}
                  onChange={(position) => settings.setFloatingVadPosition(position as FloatingVadPosition)}
                  options={[
                    { value: "bottom-left", label: t().vadPositionBottomLeft },
                    { value: "above-chat", label: t().vadPositionAboveChat },
                  ]}
                />
              </SettingRow>
            </Match>
            <Match when={field === "shortcut" && settings.vadEnabled()}>
              <ShortcutRow settings={settings} />
            </Match>
          </Switch>
        )}
      </For>
    </div>
  );
}

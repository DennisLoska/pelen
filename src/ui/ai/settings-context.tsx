import { createContext, useContext, type JSX } from "solid-js";
import { createAiSettings, type AiSettingsController } from "./create-ai-settings.js";
import { loadWhenIdle } from "./load-when-idle.js";

const AiSettingsContext = createContext<AiSettingsController>();

/** Props for {@link AiSettingsProvider}. */
export interface AiSettingsProviderProps {
  /**
   * Settings to share, for example with a custom client. Read once.
   * @default undefined
   * Creates settings for `apiBase`.
   */
  settings?: AiSettingsController;
  /**
   * API Base whose AI Settings endpoint is used when `settings` is omitted.
   * @default undefined
   * Uses the nearest {@link PelenApiProvider} or `"/api"`.
   */
  apiBase?: string;
  /** Subtree whose AI settings blocks share the settings. */
  children?: JSX.Element;
}

/**
 * Shares one {@link AiSettingsController} with every AI settings block below it and loads it once.
 *
 * @remarks The blocks work in any order and number. Blocks for the same AI Capability share one ladder
 * draft, which survives when a block is unmounted.
 * @example
 * ```tsx
 * import { ActiveRoute, AiSettingsProvider, FallbackLadderEditor, ModelPicker } from "@pelen/kit/ui";
 *
 * export const TextModel = () => (
 *   <AiSettingsProvider apiBase="/api">
 *     <ActiveRoute capability="chat" />
 *     <ModelPicker capability="chat" />
 *     <FallbackLadderEditor capability="chat" />
 *   </AiSettingsProvider>
 * );
 * ```
 */
export function AiSettingsProvider(props: AiSettingsProviderProps): JSX.Element {
  const settings = props.settings ?? createAiSettings({
    get apiBase() {
      return props.apiBase;
    },
  });
  loadWhenIdle(settings);
  return <AiSettingsContext.Provider value={settings}>{props.children}</AiSettingsContext.Provider>;
}

/**
 * Reads the settings of the nearest {@link AiSettingsProvider}.
 *
 * @returns The shared {@link AiSettingsController}.
 * @remarks Throws an `Error` outside an {@link AiSettingsProvider}.
 * @example
 * ```tsx
 * import { Button, useAiSettings } from "@pelen/kit/ui";
 *
 * export function RefreshButton() {
 *   const settings = useAiSettings();
 *   return <Button loading={settings.loading()} onClick={() => void settings.refresh()}>Refresh</Button>;
 * }
 * ```
 */
export function useAiSettings(): AiSettingsController {
  const settings = useContext(AiSettingsContext);
  if (settings === undefined) {
    throw new Error("AI settings blocks need an <AiSettingsProvider> or a `settings` prop.");
  }
  return settings;
}

/** Settings of one block: its own `settings` prop, else the provider's. Loads them when nobody did. */
export function useBlockSettings(props: { readonly settings?: AiSettingsController }): AiSettingsController {
  const settings = props.settings ?? useAiSettings();
  loadWhenIdle(settings);
  return settings;
}

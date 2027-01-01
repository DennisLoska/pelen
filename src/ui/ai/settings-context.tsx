import { createContext, createEffect, onCleanup, useContext, type JSX } from "solid-js";
import { usePelenApi } from "../api/pelen-api.js";
import { createAiSettings, type AiSettingsController, type CreateAiSettingsOptions } from "./create-ai-settings.js";

const AiSettingsContext = createContext<AiSettingsController>();

/** Loads the settings unless somebody else did, and again after their target changed. */
function loadWhenIdle(settings: AiSettingsController): void {
  const idle = (): boolean => settings.snapshot() === undefined && !settings.loading() && !settings.error();
  let disposed = false;
  onCleanup(() => {
    disposed = true;
  });
  createEffect(() => {
    if (!idle()) return;
    // Waits for an owner who loads the settings in the same tick.
    queueMicrotask(() => {
      if (!disposed && idle()) void settings.refresh();
    });
  });
}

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

/** Target of a component that can work without AI settings. */
export interface OptionalSettingsTarget {
  readonly settings?: AiSettingsController;
  readonly endpoint?: string;
  readonly apiBase?: string;
  readonly fetch?: typeof fetch;
}

/** Finds or creates settings without loading them; `undefined` when nothing tells where they are. */
export function findSettings(target: OptionalSettingsTarget): AiSettingsController | undefined {
  const shared = useContext(AiSettingsContext);
  const api = usePelenApi();
  if (target.settings !== undefined) return target.settings;
  const named = target.endpoint !== undefined || target.apiBase !== undefined;
  if (!named && (shared !== undefined || api === undefined)) return shared;
  // Getters, so the settings follow a target that changes.
  return createAiSettings({
    get endpoint() {
      return target.endpoint;
    },
    get apiBase() {
      return target.apiBase;
    },
    ...(target.fetch !== undefined ? { fetch: target.fetch } : {}),
  } as CreateAiSettingsOptions);
}

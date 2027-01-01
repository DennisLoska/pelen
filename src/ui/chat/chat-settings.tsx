import {
  batch,
  createContext,
  createMemo,
  getOwner,
  runWithOwner,
  untrack,
  useContext,
  type Accessor,
  type JSX,
} from "solid-js";
import { createStore } from "solid-js/store";
import type { FloatingVadPosition } from "../voice/types.js";
import { DEFAULT_VAD_SHORTCUT } from "../voice/vad-shortcut.js";

/** Default `localStorage` key for the chat settings that the user changed. */
export const DEFAULT_CHAT_SETTINGS_STORAGE_KEY = "pelen-chat-preferences";

/** Persisted chat UI preference flags shared across chat surfaces. */
export interface ChatSettingsState {
  /** Whether the floating {@link ChatLauncher} button is shown. */
  readonly showFloatingButton: boolean;
  /** Whether file attachment uploads are enabled in {@link ChatPanel} and {@link ChatComposer}. */
  readonly allowAttachments: boolean;
  /** Whether speech-to-text microphone input is enabled. */
  readonly sttEnabled: boolean;
  /** Whether continuous Voice Activity Detection (VAD) is enabled while speech-to-text is active. @default false */
  readonly vadEnabled: boolean;
  /** Whether the floating {@link FloatingVadButton} is displayed while VAD is enabled. @default true */
  readonly showFloatingVadButton: boolean;
  /** Placement of the floating {@link FloatingVadButton} (`"bottom-left"` or `"above-chat"`). @default "bottom-left" */
  readonly floatingVadPosition: FloatingVadPosition;
  /** Keyboard shortcut that toggles Voice Activity Detection (empty string disables). @default "Alt+V" */
  readonly vadShortcut: string;
}

/** Options for {@link createChatSettings}. */
export interface CreateChatSettingsOptions {
  /**
   * Values for every setting the user did not change, also after {@link ChatSettingsController.reset}.
   * @default undefined
   * `showFloatingButton`, `allowAttachments`, `sttEnabled`, and `showFloatingVadButton` default to `true`;
   * `vadEnabled` defaults to `false`; `floatingVadPosition` defaults to `"bottom-left"`; `vadShortcut` defaults to `"Alt+V"`.
   */
  defaults?: Partial<ChatSettingsState>;
  /**
   * `localStorage` key used when `persist` is enabled.
   * @default "pelen-chat-preferences"
   */
  storageKey?: string;
  /**
   * Whether to keep the changes of the user in `localStorage`.
   * @default true
   */
  persist?: boolean;
}

/** Reactive chat preferences controller created by {@link createChatSettings}. */
export interface ChatSettingsController {
  /** Reactive getter indicating whether the floating {@link ChatLauncher} button is visible. */
  readonly showFloatingButton: Accessor<boolean>;
  /** Reactive getter indicating whether file attachment uploads are enabled in chat. */
  readonly allowAttachments: Accessor<boolean>;
  /** Reactive getter indicating whether speech-to-text is enabled in chat. */
  readonly sttEnabled: Accessor<boolean>;
  /** Reactive getter indicating whether continuous Voice Activity Detection (VAD) is enabled. */
  readonly vadEnabled: Accessor<boolean>;
  /** Reactive getter indicating whether the floating {@link FloatingVadButton} is shown when VAD is enabled. */
  readonly showFloatingVadButton: Accessor<boolean>;
  /** Reactive getter indicating the anchor position of {@link FloatingVadButton}. */
  readonly floatingVadPosition: Accessor<FloatingVadPosition>;
  /** Reactive getter returning the configured VAD toggle keyboard shortcut (or `""` when disabled). */
  readonly vadShortcut: Accessor<string>;
  /** Reactive getter returning a snapshot of all {@link ChatSettingsState} flags. */
  readonly settings: Accessor<ChatSettingsState>;
  /** Reactive getter returning the values that apply while the user has not changed a setting. */
  readonly defaults: Accessor<ChatSettingsState>;
  /** Updates whether the floating {@link ChatLauncher} button is visible. */
  readonly setShowFloatingButton: (enabled: boolean) => void;
  /** Updates whether file attachment uploads are enabled in chat. */
  readonly setAllowAttachments: (enabled: boolean) => void;
  /** Updates whether speech-to-text is enabled in chat. */
  readonly setSttEnabled: (enabled: boolean) => void;
  /** Updates whether continuous Voice Activity Detection (VAD) is enabled. */
  readonly setVadEnabled: (enabled: boolean) => void;
  /** Updates whether the floating {@link FloatingVadButton} is shown while VAD is enabled. */
  readonly setShowFloatingVadButton: (enabled: boolean) => void;
  /** Updates the anchor position of {@link FloatingVadButton}. */
  readonly setFloatingVadPosition: (position: FloatingVadPosition) => void;
  /** Updates the keyboard shortcut that toggles Voice Activity Detection. */
  readonly setVadShortcut: (shortcut: string) => void;
  /** Applies a partial update. Values that are already set are not stored as a choice of the user. */
  readonly update: (patch: Partial<ChatSettingsState>) => void;
  /** Returns to the configured defaults and forgets the stored choices. */
  readonly reset: () => void;
}

/** Props for {@link ChatSettingsProvider}. */
export interface ChatSettingsProviderProps {
  /** Explicit shared {@link ChatSettingsController}; when omitted, one is created internally. */
  settings?: ChatSettingsController;
  /** Default toggle values read once on mount when `settings` is omitted. */
  defaults?: Partial<ChatSettingsState>;
  /**
   * `localStorage` key read once on mount when `settings` is omitted and `persist` is enabled.
   * @default "pelen-chat-preferences"
   */
  storageKey?: string;
  /**
   * Whether to read and persist settings in `localStorage` when `settings` is omitted; read once on mount.
   * @default true
   */
  persist?: boolean;
  /** Subtree that consumes shared chat settings via {@link useChatSettings}. */
  children: JSX.Element;
}

const BUILT_IN_DEFAULTS: ChatSettingsState = {
  showFloatingButton: true,
  allowAttachments: true,
  sttEnabled: true,
  vadEnabled: false,
  showFloatingVadButton: true,
  floatingVadPosition: "bottom-left",
  vadShortcut: DEFAULT_VAD_SHORTCUT,
};

const readFlag = (value: unknown): boolean | undefined => (typeof value === "boolean" ? value : undefined);

const READERS: { readonly [K in keyof ChatSettingsState]: (value: unknown) => ChatSettingsState[K] | undefined } = {
  showFloatingButton: readFlag,
  allowAttachments: readFlag,
  sttEnabled: readFlag,
  vadEnabled: readFlag,
  showFloatingVadButton: readFlag,
  floatingVadPosition: (value) => (value === "bottom-left" || value === "above-chat" ? value : undefined),
  vadShortcut: (value) => (typeof value === "string" ? value.trim() : undefined),
};

/** The fields of `source` that are valid chat settings. */
function validSettings(source: unknown): Partial<ChatSettingsState> {
  if (typeof source !== "object" || source === null) return {};
  const fields = Object.entries(READERS)
    .map(([key, read]) => [key, read((source as Record<string, unknown>)[key])] as const)
    .filter(([, value]) => value !== undefined);
  return Object.fromEntries(fields) as Partial<ChatSettingsState>;
}

/** Keeps the user's choices in `localStorage`, which can be missing, full or blocked. */
function choiceStorage(key: string) {
  const attempt = <T,>(use: (storage: Storage) => T): T | undefined => {
    try {
      return typeof localStorage === "undefined" ? undefined : use(localStorage);
    } catch {
      return undefined;
    }
  };
  const read = (): Partial<ChatSettingsState> =>
    validSettings(attempt((storage) => JSON.parse(storage.getItem(key) ?? "null") as unknown));
  return {
    read,
    /** Adds to what is stored now, so choices from another tab stay. */
    add: (choices: Partial<ChatSettingsState>): void => {
      const next = JSON.stringify({ ...read(), ...choices });
      attempt((storage) => storage.setItem(key, next));
    },
    clear: (): void => {
      attempt((storage) => storage.removeItem(key));
    },
  };
}

/**
 * Creates a reactive {@link ChatSettingsController} backed by optional `localStorage` persistence.
 *
 * Only values that the user changed are stored. Everything else follows `defaults`, so a later version
 * of an app can ship new defaults. Stored values that are not valid are ignored.
 *
 * @param options - Optional defaults, storage key, and persistence toggle.
 * @returns A reactive {@link ChatSettingsController} for reading and updating chat preferences.
 * @remarks Safe during SSR: when `localStorage` is unavailable or throws, the controller operates in memory.
 * @example
 * ```ts
 * import { createChatSettings } from "@pelen/kit/ui";
 *
 * const settings = createChatSettings({
 *   defaults: { showFloatingButton: true, allowAttachments: true, sttEnabled: true },
 * });
 * settings.setSttEnabled(false);
 * const current = settings.settings();
 * ```
 */
export function createChatSettings(options?: CreateChatSettingsOptions): ChatSettingsController {
  const defaults: ChatSettingsState = { ...BUILT_IN_DEFAULTS, ...validSettings(options?.defaults) };
  const storage = options?.persist === false
    ? undefined
    : choiceStorage(options?.storageKey ?? DEFAULT_CHAT_SETTINGS_STORAGE_KEY);
  const [state, setState] = createStore<ChatSettingsState>({ ...defaults, ...storage?.read() });

  const snapshot = (): ChatSettingsState => ({ ...state });
  const update = (patch: Partial<ChatSettingsState>): void => {
    const changes = untrack(() => Object.fromEntries(
      Object.entries(validSettings(patch)).filter(([key, value]) => state[key as keyof ChatSettingsState] !== value),
    )) as Partial<ChatSettingsState>;
    if (Object.keys(changes).length === 0) return;
    batch(() => {
      setState(changes);
      storage?.add(changes);
    });
  };

  return {
    showFloatingButton: () => state.showFloatingButton,
    allowAttachments: () => state.allowAttachments,
    sttEnabled: () => state.sttEnabled,
    vadEnabled: () => state.vadEnabled,
    showFloatingVadButton: () => state.showFloatingVadButton,
    floatingVadPosition: () => state.floatingVadPosition,
    vadShortcut: () => state.vadShortcut,
    settings: getOwner() ? createMemo(snapshot) : snapshot,
    defaults: () => ({ ...defaults }),
    setShowFloatingButton: (enabled) => update({ showFloatingButton: enabled }),
    setAllowAttachments: (enabled) => update({ allowAttachments: enabled }),
    setSttEnabled: (enabled) => update({ sttEnabled: enabled }),
    setVadEnabled: (enabled) => update({ vadEnabled: enabled }),
    setShowFloatingVadButton: (enabled) => update({ showFloatingVadButton: enabled }),
    setFloatingVadPosition: (position) => update({ floatingVadPosition: position }),
    setVadShortcut: (shortcut) => update({ vadShortcut: shortcut }),
    update,
    reset: () => batch(() => {
      setState(defaults);
      storage?.clear();
    }),
  };
}

const ChatSettingsContext = createContext<ChatSettingsController | undefined>(undefined);

/**
 * Provides a shared {@link ChatSettingsController} to descendant {@link ChatLauncher},
 * {@link ChatPanel}, {@link ChatPreferences} and {@link VadSettings} components.
 *
 * Pass an explicit `settings` controller or let the provider create and own one from
 * `defaults`, `storageKey`, and `persist`.
 *
 * @remarks `defaults`, `storageKey`, and `persist` are read once on mount when `settings` is omitted.
 * @example
 * ```tsx
 * import { ChatPreferences, ChatSettingsProvider } from "@pelen/kit/ui";
 *
 * export function App() {
 *   return (
 *     <ChatSettingsProvider>
 *       <ChatPreferences />
 *     </ChatSettingsProvider>
 *   );
 * }
 * ```
 */
export function ChatSettingsProvider(props: ChatSettingsProviderProps): JSX.Element {
  const owner = getOwner();
  const explicitSettings = createMemo(() => props.settings);
  let fallback: ChatSettingsController | undefined;
  const getFallback = (): ChatSettingsController => {
    if (fallback === undefined) {
      const create = (): ChatSettingsController =>
        untrack(() =>
          createChatSettings({
            ...(props.defaults !== undefined ? { defaults: props.defaults } : {}),
            ...(props.storageKey !== undefined ? { storageKey: props.storageKey } : {}),
            ...(props.persist !== undefined ? { persist: props.persist } : {}),
          }),
        );
      fallback = (owner ? runWithOwner(owner, create) : undefined) ?? create();
    }
    return fallback;
  };
  const activeSettings = (): ChatSettingsController => explicitSettings() ?? getFallback();

  const controller: ChatSettingsController = {
    showFloatingButton: () => activeSettings().showFloatingButton(),
    allowAttachments: () => activeSettings().allowAttachments(),
    sttEnabled: () => activeSettings().sttEnabled(),
    vadEnabled: () => activeSettings().vadEnabled(),
    showFloatingVadButton: () => activeSettings().showFloatingVadButton(),
    floatingVadPosition: () => activeSettings().floatingVadPosition(),
    vadShortcut: () => activeSettings().vadShortcut(),
    settings: () => activeSettings().settings(),
    defaults: () => activeSettings().defaults(),
    setShowFloatingButton: (enabled) => untrack(activeSettings).setShowFloatingButton(enabled),
    setAllowAttachments: (enabled) => untrack(activeSettings).setAllowAttachments(enabled),
    setSttEnabled: (enabled) => untrack(activeSettings).setSttEnabled(enabled),
    setVadEnabled: (enabled) => untrack(activeSettings).setVadEnabled(enabled),
    setShowFloatingVadButton: (enabled) => untrack(activeSettings).setShowFloatingVadButton(enabled),
    setFloatingVadPosition: (position) => untrack(activeSettings).setFloatingVadPosition(position),
    setVadShortcut: (shortcut) => untrack(activeSettings).setVadShortcut(shortcut),
    update: (patch) => untrack(activeSettings).update(patch),
    reset: () => untrack(activeSettings).reset(),
  };

  return (
    <ChatSettingsContext.Provider value={controller}>
      {props.children}
    </ChatSettingsContext.Provider>
  );
}

/**
 * Reads the nearest {@link ChatSettingsController} supplied by {@link ChatSettingsProvider}.
 *
 * @returns The active {@link ChatSettingsController}, or `undefined` outside a provider.
 * @example
 * ```tsx
 * import { useChatSettings } from "@pelen/kit/ui";
 *
 * export function UploadStatus() {
 *   const settings = useChatSettings();
 *   return <span>{settings?.allowAttachments() === false ? "Uploads off" : "Uploads on"}</span>;
 * }
 * ```
 */
export function useChatSettings(): ChatSettingsController | undefined {
  return useContext(ChatSettingsContext);
}

/** Settings of one block: its own `settings` prop, else the provider's. */
export function useBlockChatSettings(props: { readonly settings?: ChatSettingsController }): ChatSettingsController {
  const settings = props.settings ?? useChatSettings();
  if (settings === undefined) {
    throw new Error("Chat settings blocks need a <ChatSettingsProvider> or a `settings` prop.");
  }
  return settings;
}

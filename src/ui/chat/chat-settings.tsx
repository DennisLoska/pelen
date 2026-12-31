import {
  batch,
  createContext,
  createMemo,
  createSignal,
  getOwner,
  runWithOwner,
  untrack,
  useContext,
  type Accessor,
  type JSX,
} from "solid-js";
import type { FloatingVadPosition } from "../voice/types.js";
import { DEFAULT_VAD_SHORTCUT } from "../voice/vad-shortcut.js";

/** Default `localStorage` key storing user-facing chat settings. */
export const DEFAULT_CHAT_SETTINGS_STORAGE_KEY = "pelen-chat-settings";

/** Persisted chat UI preference flags shared across chat surfaces. */
export interface ChatSettingsState {
  /** Whether the floating {@link ChatLauncher} button is shown. */
  readonly showFloatingButton: boolean;
  /** Whether file attachment uploads are enabled in {@link ChatPanel} and {@link ChatComposer}. */
  readonly allowAttachments: boolean;
  /** Whether speech-to-text microphone input and {@link VoiceSettingsCard} are enabled. */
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
   * Initial default values for any flag missing from storage or after {@link ChatSettingsController.reset}.
   * @default undefined
   * `showFloatingButton`, `allowAttachments`, `sttEnabled`, and `showFloatingVadButton` default to `true`;
   * `vadEnabled` defaults to `false`; `floatingVadPosition` defaults to `"bottom-left"`; `vadShortcut` defaults to `"Alt+V"`.
   */
  defaults?: Partial<ChatSettingsState>;
  /**
   * `localStorage` key used when `persist` is enabled.
   * @default "pelen-chat-settings"
   */
  storageKey?: string;
  /**
   * Whether to read and persist settings in `localStorage`.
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
  /** Applies a partial update to the chat settings state. */
  readonly update: (patch: Partial<ChatSettingsState>) => void;
  /** Resets all chat settings back to the configured defaults. */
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
   * @default "pelen-chat-settings"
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

function getStorage(): Storage | undefined {
  try {
    return typeof localStorage === "undefined" ? undefined : localStorage;
  } catch {
    return undefined;
  }
}

function isFloatingVadPosition(value: unknown): value is FloatingVadPosition {
  return value === "bottom-left" || value === "above-chat";
}

function readStoredSettings(storageKey: string, defaults: ChatSettingsState): ChatSettingsState {
  try {
    const store = getStorage();
    if (!store || typeof store.getItem !== "function") {
      return { ...defaults };
    }
    const raw = store.getItem(storageKey);
    if (raw == null || raw.trim() === "") {
      return { ...defaults };
    }
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
      return { ...defaults };
    }
    const candidate = parsed as Record<string, unknown>;
    return {
      showFloatingButton:
        typeof candidate.showFloatingButton === "boolean"
          ? candidate.showFloatingButton
          : defaults.showFloatingButton,
      allowAttachments:
        typeof candidate.allowAttachments === "boolean"
          ? candidate.allowAttachments
          : defaults.allowAttachments,
      sttEnabled:
        typeof candidate.sttEnabled === "boolean" ? candidate.sttEnabled : defaults.sttEnabled,
      vadEnabled:
        typeof candidate.vadEnabled === "boolean" ? candidate.vadEnabled : defaults.vadEnabled,
      showFloatingVadButton:
        typeof candidate.showFloatingVadButton === "boolean"
          ? candidate.showFloatingVadButton
          : defaults.showFloatingVadButton,
      floatingVadPosition: isFloatingVadPosition(candidate.floatingVadPosition)
        ? candidate.floatingVadPosition
        : defaults.floatingVadPosition,
      vadShortcut:
        typeof candidate.vadShortcut === "string"
          ? candidate.vadShortcut
          : defaults.vadShortcut,
    };
  } catch {
    return { ...defaults };
  }
}

function writeStoredSettings(storageKey: string, state: ChatSettingsState): void {
  try {
    const store = getStorage();
    if (!store || typeof store.setItem !== "function") {
      return;
    }
    store.setItem(storageKey, JSON.stringify(state));
  } catch {
    // Ignore storage quota or privacy-mode errors; in-memory state stays updated.
  }
}

/**
 * Creates a reactive {@link ChatSettingsController} backed by optional `localStorage` persistence.
 *
 * All three preferences (`showFloatingButton`, `allowAttachments`, `sttEnabled`) default to `true`.
 * Stored payloads are validated field-by-field so corrupt JSON or non-boolean fields safely fall
 * back to the configured defaults.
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
  const resolvedDefaults: ChatSettingsState = {
    showFloatingButton: options?.defaults?.showFloatingButton ?? true,
    allowAttachments: options?.defaults?.allowAttachments ?? true,
    sttEnabled: options?.defaults?.sttEnabled ?? true,
    vadEnabled: options?.defaults?.vadEnabled ?? false,
    showFloatingVadButton: options?.defaults?.showFloatingVadButton ?? true,
    floatingVadPosition: isFloatingVadPosition(options?.defaults?.floatingVadPosition)
      ? options.defaults.floatingVadPosition
      : "bottom-left",
    vadShortcut:
      typeof options?.defaults?.vadShortcut === "string"
        ? options.defaults.vadShortcut
        : DEFAULT_VAD_SHORTCUT,
  };
  const persist = options?.persist !== false;
  const storageKey = options?.storageKey ?? DEFAULT_CHAT_SETTINGS_STORAGE_KEY;

  const initial: ChatSettingsState = persist
    ? readStoredSettings(storageKey, resolvedDefaults)
    : { ...resolvedDefaults };

  const [showFloatingButton, setShowFloatingButtonSignal] = createSignal(
    initial.showFloatingButton,
  );
  const [allowAttachments, setAllowAttachmentsSignal] = createSignal(initial.allowAttachments);
  const [sttEnabled, setSttEnabledSignal] = createSignal(initial.sttEnabled);
  const [vadEnabled, setVadEnabledSignal] = createSignal(initial.vadEnabled);
  const [showFloatingVadButton, setShowFloatingVadButtonSignal] = createSignal(
    initial.showFloatingVadButton,
  );
  const [floatingVadPosition, setFloatingVadPositionSignal] = createSignal<FloatingVadPosition>(
    initial.floatingVadPosition,
  );
  const [vadShortcut, setVadShortcutSignal] = createSignal(initial.vadShortcut);

  const readSettings = (): ChatSettingsState => ({
    showFloatingButton: showFloatingButton(),
    allowAttachments: allowAttachments(),
    sttEnabled: sttEnabled(),
    vadEnabled: vadEnabled(),
    showFloatingVadButton: showFloatingVadButton(),
    floatingVadPosition: floatingVadPosition(),
    vadShortcut: vadShortcut(),
  });
  const settings: Accessor<ChatSettingsState> = getOwner()
    ? createMemo<ChatSettingsState>(readSettings)
    : readSettings;

  const commit = (next: ChatSettingsState): void => {
    batch(() => {
      setShowFloatingButtonSignal(next.showFloatingButton);
      setAllowAttachmentsSignal(next.allowAttachments);
      setSttEnabledSignal(next.sttEnabled);
      setVadEnabledSignal(next.vadEnabled);
      setShowFloatingVadButtonSignal(next.showFloatingVadButton);
      setFloatingVadPositionSignal(next.floatingVadPosition);
      setVadShortcutSignal(next.vadShortcut);
      if (persist) {
        writeStoredSettings(storageKey, next);
      }
    });
  };

  const currentUntracked = (): ChatSettingsState =>
    untrack(() => ({
      showFloatingButton: showFloatingButton(),
      allowAttachments: allowAttachments(),
      sttEnabled: sttEnabled(),
      vadEnabled: vadEnabled(),
      showFloatingVadButton: showFloatingVadButton(),
      floatingVadPosition: floatingVadPosition(),
      vadShortcut: vadShortcut(),
    }));

  const setShowFloatingButton = (enabled: boolean): void => {
    commit({ ...currentUntracked(), showFloatingButton: Boolean(enabled) });
  };

  const setAllowAttachments = (enabled: boolean): void => {
    commit({ ...currentUntracked(), allowAttachments: Boolean(enabled) });
  };

  const setSttEnabled = (enabled: boolean): void => {
    commit({ ...currentUntracked(), sttEnabled: Boolean(enabled) });
  };

  const setVadEnabled = (enabled: boolean): void => {
    commit({ ...currentUntracked(), vadEnabled: Boolean(enabled) });
  };

  const setShowFloatingVadButton = (enabled: boolean): void => {
    commit({ ...currentUntracked(), showFloatingVadButton: Boolean(enabled) });
  };

  const setFloatingVadPosition = (position: FloatingVadPosition): void => {
    if (!isFloatingVadPosition(position)) return;
    commit({ ...currentUntracked(), floatingVadPosition: position });
  };

  const setVadShortcut = (shortcut: string): void => {
    commit({ ...currentUntracked(), vadShortcut: shortcut.trim() });
  };

  const update = (patch: Partial<ChatSettingsState>): void => {
    const current = currentUntracked();
    commit({
      showFloatingButton:
        typeof patch.showFloatingButton === "boolean"
          ? patch.showFloatingButton
          : current.showFloatingButton,
      allowAttachments:
        typeof patch.allowAttachments === "boolean"
          ? patch.allowAttachments
          : current.allowAttachments,
      sttEnabled: typeof patch.sttEnabled === "boolean" ? patch.sttEnabled : current.sttEnabled,
      vadEnabled: typeof patch.vadEnabled === "boolean" ? patch.vadEnabled : current.vadEnabled,
      showFloatingVadButton:
        typeof patch.showFloatingVadButton === "boolean"
          ? patch.showFloatingVadButton
          : current.showFloatingVadButton,
      floatingVadPosition: isFloatingVadPosition(patch.floatingVadPosition)
        ? patch.floatingVadPosition
        : current.floatingVadPosition,
      vadShortcut:
        typeof patch.vadShortcut === "string" ? patch.vadShortcut.trim() : current.vadShortcut,
    });
  };

  const reset = (): void => {
    commit(untrack(() => ({ ...resolvedDefaults })));
  };

  return {
    showFloatingButton,
    allowAttachments,
    sttEnabled,
    vadEnabled,
    showFloatingVadButton,
    floatingVadPosition,
    vadShortcut,
    settings,
    setShowFloatingButton,
    setAllowAttachments,
    setSttEnabled,
    setVadEnabled,
    setShowFloatingVadButton,
    setFloatingVadPosition,
    setVadShortcut,
    update,
    reset,
  };
}

const ChatSettingsContext = createContext<ChatSettingsController | undefined>(undefined);

/**
 * Provides a shared {@link ChatSettingsController} to descendant {@link ChatLauncher},
 * {@link ChatPanel}, and {@link ChatSettingsPanel} components.
 *
 * Pass an explicit `settings` controller or let the provider create and own one from
 * `defaults`, `storageKey`, and `persist`.
 *
 * @remarks `defaults`, `storageKey`, and `persist` are read once on mount when `settings` is omitted.
 * @example
 * ```tsx
 * import { ChatSettingsPanel, ChatSettingsProvider } from "@pelen/kit/ui";
 *
 * export function App() {
 *   return (
 *     <ChatSettingsProvider>
 *       <ChatSettingsPanel />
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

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
}

/** Options for {@link createChatSettings}. */
export interface CreateChatSettingsOptions {
  /**
   * Initial default values for any flag missing from storage or after {@link ChatSettingsController.reset}.
   * @default undefined
   * All three flags default to `true`.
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
  /** Reactive getter returning a snapshot of all three {@link ChatSettingsState} flags. */
  readonly settings: Accessor<ChatSettingsState>;
  /** Updates whether the floating {@link ChatLauncher} button is visible. */
  readonly setShowFloatingButton: (enabled: boolean) => void;
  /** Updates whether file attachment uploads are enabled in chat. */
  readonly setAllowAttachments: (enabled: boolean) => void;
  /** Updates whether speech-to-text is enabled in chat. */
  readonly setSttEnabled: (enabled: boolean) => void;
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

  const readSettings = (): ChatSettingsState => ({
    showFloatingButton: showFloatingButton(),
    allowAttachments: allowAttachments(),
    sttEnabled: sttEnabled(),
  });
  const settings: Accessor<ChatSettingsState> = getOwner()
    ? createMemo<ChatSettingsState>(readSettings)
    : readSettings;

  const commit = (next: ChatSettingsState): void => {
    batch(() => {
      setShowFloatingButtonSignal(next.showFloatingButton);
      setAllowAttachmentsSignal(next.allowAttachments);
      setSttEnabledSignal(next.sttEnabled);
      if (persist) {
        writeStoredSettings(storageKey, next);
      }
    });
  };

  const setShowFloatingButton = (enabled: boolean): void => {
    commit(
      untrack(() => ({
        showFloatingButton: Boolean(enabled),
        allowAttachments: allowAttachments(),
        sttEnabled: sttEnabled(),
      })),
    );
  };

  const setAllowAttachments = (enabled: boolean): void => {
    commit(
      untrack(() => ({
        showFloatingButton: showFloatingButton(),
        allowAttachments: Boolean(enabled),
        sttEnabled: sttEnabled(),
      })),
    );
  };

  const setSttEnabled = (enabled: boolean): void => {
    commit(
      untrack(() => ({
        showFloatingButton: showFloatingButton(),
        allowAttachments: allowAttachments(),
        sttEnabled: Boolean(enabled),
      })),
    );
  };

  const update = (patch: Partial<ChatSettingsState>): void => {
    commit(
      untrack(() => ({
        showFloatingButton:
          typeof patch.showFloatingButton === "boolean"
            ? patch.showFloatingButton
            : showFloatingButton(),
        allowAttachments:
          typeof patch.allowAttachments === "boolean" ? patch.allowAttachments : allowAttachments(),
        sttEnabled: typeof patch.sttEnabled === "boolean" ? patch.sttEnabled : sttEnabled(),
      })),
    );
  };

  const reset = (): void => {
    commit(untrack(() => ({ ...resolvedDefaults })));
  };

  return {
    showFloatingButton,
    allowAttachments,
    sttEnabled,
    settings,
    setShowFloatingButton,
    setAllowAttachments,
    setSttEnabled,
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
    settings: () => activeSettings().settings(),
    setShowFloatingButton: (enabled) => untrack(activeSettings).setShowFloatingButton(enabled),
    setAllowAttachments: (enabled) => untrack(activeSettings).setAllowAttachments(enabled),
    setSttEnabled: (enabled) => untrack(activeSettings).setSttEnabled(enabled),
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

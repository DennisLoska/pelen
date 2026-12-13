import { DEFAULT_DARK_THEME_ID } from "./defaults.js";
import { PALETTES, THEME_IDS, type ThemeId, type ThemePreference } from "./palettes.js";

/** Snapshot of the theme runtime: the Theme Preference and the Resolved Theme it maps to. */
export interface ThemeState {
  /** Theme Preference the user selected, possibly `"system"`. */
  preference: ThemePreference;
  /** Resolved Theme currently applied to the document. */
  resolved: ThemeId;
}

/** Options for {@link initTheme}. */
export interface InitThemeOptions {
  /** `localStorage` key holding the Theme Preference. @default "pelen-theme" */
  storageKey?: string;
  /**
   * Older `localStorage` keys checked in order when `storageKey` holds no valid value; the first valid value is copied to `storageKey`.
   * @default []
   */
  legacyKeys?: readonly string[];
  /** Theme Preference used when no stored value is valid. @default "system" */
  defaultPreference?: ThemePreference;
  /**
   * Element that receives `data-theme`, the `dark` class and `color-scheme`.
   * @default undefined — uses `document.documentElement`.
   */
  root?: HTMLElement;
}

/** Default `localStorage` key under which the Theme Preference is persisted. */
export const DEFAULT_THEME_STORAGE_KEY = "pelen-theme";

const DARK_MEDIA_QUERY = "(prefers-color-scheme: dark)";
const SSR_DEFAULT_STATE: ThemeState = { preference: "system", resolved: "light" };

interface RuntimeContext {
  initialized: boolean;
  generation: number;
  storageKey: string;
  legacyKeys: readonly string[];
  defaultPreference: ThemePreference;
  root: HTMLElement | null;
  state: ThemeState;
  listeners: Set<(state: ThemeState) => void>;
  disposers: Array<() => void>;
}

const runtime: RuntimeContext = {
  initialized: false,
  generation: 0,
  storageKey: DEFAULT_THEME_STORAGE_KEY,
  legacyKeys: [],
  defaultPreference: "system",
  root: null,
  state: { ...SSR_DEFAULT_STATE },
  listeners: new Set(),
  disposers: [],
};

function hasDom(): boolean {
  return typeof window !== "undefined" && typeof document !== "undefined";
}

function safeGet(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function safeSet(key: string, value: string): void {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    // Storage access can throw in private browsing or restricted iframes.
  }
}

function getMediaQueryList(): MediaQueryList | null {
  if (typeof window.matchMedia !== "function") {
    return null;
  }
  return window.matchMedia(DARK_MEDIA_QUERY) ?? null;
}

function getPrefersDark(mql?: MediaQueryList | null): boolean {
  const query = mql ?? getMediaQueryList();
  return Boolean(query?.matches);
}

function applyTheme(root: HTMLElement, resolved: ThemeId): void {
  const { scheme } = PALETTES[resolved];
  root.dataset.theme = resolved;
  root.classList.toggle("dark", scheme === "dark");
  root.style.colorScheme = scheme;
}

function disposeActive(): void {
  const disposers = runtime.disposers.splice(0);
  for (const cleanup of disposers) {
    cleanup();
  }
  runtime.initialized = false;
}

function updateState(preference: ThemePreference, resolved: ThemeId): void {
  const changed =
    runtime.state.preference !== preference || runtime.state.resolved !== resolved;
  runtime.state = { preference, resolved };
  if (runtime.root) {
    applyTheme(runtime.root, resolved);
  }
  if (changed) {
    for (const listener of runtime.listeners) {
      listener({ preference, resolved });
    }
  }
}

function ensureInitialized(): void {
  if (!runtime.initialized) {
    initTheme();
  }
}

/**
 * Checks whether a value is a valid Theme Preference.
 *
 * @param v - Value to check, for example a raw `localStorage` entry.
 * @returns `true` when `v` is `"system"` or a built-in Theme id.
 * @remarks The legacy value `"dark"` is not a Theme Preference; use {@link normalizeThemeValue} to migrate it.
 * @example
 * ```ts
 * import { isThemePreference, setTheme } from "@pelen/kit/themes";
 *
 * const fromQuery = new URLSearchParams("?theme=nord").get("theme");
 * if (isThemePreference(fromQuery)) setTheme(fromQuery);
 * ```
 */
export function isThemePreference(v: unknown): v is ThemePreference {
  if (typeof v !== "string") {
    return false;
  }
  return v === "system" || (THEME_IDS as readonly string[]).includes(v);
}

/**
 * Converts a stored value into a Theme Preference, migrating the legacy `"dark"` value.
 *
 * @param v - Raw stored value, for example from `localStorage`.
 * @returns The Theme Preference, `"matte-black"` for the legacy `"dark"`, or `null` when `v` is not recognized.
 * @example
 * ```ts
 * import { normalizeThemeValue } from "@pelen/kit/themes";
 *
 * normalizeThemeValue("dark"); // "matte-black"
 * normalizeThemeValue("gallery"); // "gallery"
 * normalizeThemeValue("sepia"); // null
 * ```
 */
export function normalizeThemeValue(v: string | null | undefined): ThemePreference | null {
  if (v === "dark") {
    return DEFAULT_DARK_THEME_ID;
  }
  if (isThemePreference(v)) {
    return v;
  }
  return null;
}

/**
 * Maps a Theme Preference to the Resolved Theme.
 *
 * @param pref - Theme Preference to resolve.
 * @param prefersDark - Whether the OS prefers a dark color scheme.
 * @returns `pref` itself for an explicit Theme; for `"system"`, `"matte-black"` when `prefersDark` is `true`, otherwise `"light"`.
 * @remarks Pure and isomorphic: it never reads `window`, `document` or `localStorage`.
 * @example
 * ```ts
 * import { resolveTheme } from "@pelen/kit/themes";
 *
 * resolveTheme("system", true); // "matte-black"
 * resolveTheme("system", false); // "light"
 * resolveTheme("nord", false); // "nord"
 * ```
 */
export function resolveTheme(pref: ThemePreference, prefersDark: boolean): ThemeId {
  if (pref === "system") {
    return prefersDark ? DEFAULT_DARK_THEME_ID : "light";
  }
  return pref;
}

/**
 * Starts the browser theme runtime and applies the Resolved Theme to the document.
 *
 * It reads the Theme Preference from `localStorage` (migrating the first valid `legacyKeys` entry),
 * falls back to `defaultPreference`, sets `data-theme`, the `dark` class and `color-scheme` on the root,
 * and keeps them in sync with OS color-scheme changes (while the preference is `"system"`) and with
 * `storage` events from other tabs.
 *
 * @param opts - Storage keys, default preference and root element.
 * @returns A cleanup that removes the runtime's media-query and `storage` listeners. It does nothing once a later `initTheme` call has replaced this runtime.
 * @remarks
 * Touches `window`, `document`, `localStorage` and `matchMedia`. Outside a browser (no `window` or
 * `document`) it does nothing and returns a no-op cleanup, so it is safe to import during SSR.
 * Calling it again replaces the previous runtime. Storage errors (private browsing, sandboxed frames) are ignored.
 * Pass the same `storageKey`, `legacyKeys` and `defaultPreference` to {@link themeInlineScript} so the
 * Pre-paint Script and the runtime agree.
 * @example
 * ```ts
 * import "@pelen/kit/themes/themes.css";
 * import { initTheme } from "@pelen/kit/themes";
 *
 * const dispose = initTheme({ storageKey: "my-app-theme", defaultPreference: "system" });
 *
 * // later, when tearing down the app or a test
 * dispose();
 * ```
 */
export function initTheme(opts: InitThemeOptions = {}): () => void {
  if (!hasDom()) {
    return () => {};
  }

  disposeActive();

  const generation = ++runtime.generation;
  runtime.storageKey = opts.storageKey ?? DEFAULT_THEME_STORAGE_KEY;
  runtime.legacyKeys = opts.legacyKeys ?? [];
  runtime.defaultPreference = opts.defaultPreference ?? "system";
  runtime.root = opts.root ?? document.documentElement;

  let preference = normalizeThemeValue(safeGet(runtime.storageKey));
  if (preference === null) {
    for (const legacyKey of runtime.legacyKeys) {
      const migrated = normalizeThemeValue(safeGet(legacyKey));
      if (migrated !== null) {
        preference = migrated;
        safeSet(runtime.storageKey, migrated);
        break;
      }
    }
  }
  if (preference === null) {
    preference = runtime.defaultPreference;
  }

  const mql = getMediaQueryList();
  const resolved = resolveTheme(preference, getPrefersDark(mql));

  if (mql && typeof mql.addEventListener === "function") {
    const handleMediaChange = (event: MediaQueryListEvent) => {
      if (runtime.state.preference !== "system") {
        return;
      }
      const nextResolved = resolveTheme("system", Boolean(event.matches));
      updateState("system", nextResolved);
    };
    mql.addEventListener("change", handleMediaChange);
    runtime.disposers.push(() => {
      if (typeof mql.removeEventListener === "function") {
        mql.removeEventListener("change", handleMediaChange);
      }
    });
  }

  const handleStorage = (event: StorageEvent) => {
    if (event.storageArea !== null) {
      let storage: Storage;
      try {
        storage = window.localStorage;
      } catch {
        return;
      }
      if (event.storageArea !== storage) {
        return;
      }
    }
    if (event.key !== runtime.storageKey) {
      return;
    }
    const nextPreference = normalizeThemeValue(event.newValue);
    if (nextPreference === null) {
      return;
    }
    const nextResolved = resolveTheme(nextPreference, getPrefersDark());
    updateState(nextPreference, nextResolved);
  };
  window.addEventListener("storage", handleStorage);
  runtime.disposers.push(() => {
    window.removeEventListener("storage", handleStorage);
  });

  runtime.initialized = true;
  updateState(preference, resolved);

  return () => {
    if (runtime.generation === generation) {
      disposeActive();
    }
  };
}

/**
 * Persists a Theme Preference, applies the Resolved Theme and notifies subscribers.
 *
 * @param pref - Theme Preference to select.
 * @remarks
 * Writes to `localStorage` and updates the root element's `data-theme`, `dark` class and `color-scheme`.
 * When no runtime is active ({@link initTheme} has not run, or its cleanup has), it starts one with default
 * options (`storageKey` `"pelen-theme"`, no `legacyKeys`, `defaultPreference` `"system"`,
 * `document.documentElement` as root); options from an earlier, cleaned-up {@link initTheme} call are not reused.
 * Outside a browser it does nothing.
 * @example
 * ```ts
 * import { setTheme } from "@pelen/kit/themes";
 *
 * setTheme("gallery");
 * setTheme("system"); // follow the OS color scheme again
 * ```
 */
export function setTheme(pref: ThemePreference): void {
  if (!hasDom()) {
    return;
  }
  ensureInitialized();
  safeSet(runtime.storageKey, pref);
  const resolved = resolveTheme(pref, getPrefersDark());
  updateState(pref, resolved);
}

/**
 * Reads the current Theme Preference and Resolved Theme.
 *
 * @returns A copy of the current {@link ThemeState}; outside a browser always `{ preference: "system", resolved: "light" }`.
 * @remarks
 * When no runtime is active ({@link initTheme} has not run, or its cleanup has), it starts one with default
 * options (`storageKey` `"pelen-theme"`, no `legacyKeys`, `defaultPreference` `"system"`,
 * `document.documentElement` as root), which reads `localStorage` and touches `document`; options from an
 * earlier, cleaned-up {@link initTheme} call are not reused.
 * @example
 * ```ts
 * import { getTheme } from "@pelen/kit/themes";
 *
 * const { preference, resolved } = getTheme();
 * console.log(`${preference} -> ${resolved}`);
 * ```
 */
export function getTheme(): ThemeState {
  if (!hasDom()) {
    return { ...SSR_DEFAULT_STATE };
  }
  ensureInitialized();
  return {
    preference: runtime.state.preference,
    resolved: runtime.state.resolved,
  };
}

/**
 * Subscribes to Theme Preference and Resolved Theme changes.
 *
 * @param fn - Called with the new {@link ThemeState} whenever the preference or Resolved Theme changes; not called on subscribe.
 * @returns A function that removes the listener.
 * @remarks
 * When no runtime is active ({@link initTheme} has not run, or its cleanup has), it starts one with default
 * options (`storageKey` `"pelen-theme"`, no `legacyKeys`, `defaultPreference` `"system"`,
 * `document.documentElement` as root); options from an earlier, cleaned-up {@link initTheme} call are not reused.
 * Outside a browser it does nothing and returns a no-op.
 * @example
 * ```ts
 * import { subscribeTheme } from "@pelen/kit/themes";
 *
 * const unsubscribe = subscribeTheme((state) => {
 *   console.log(state.preference, state.resolved);
 * });
 * unsubscribe();
 * ```
 */
export function subscribeTheme(fn: (s: ThemeState) => void): () => void {
  if (!hasDom()) {
    return () => {};
  }
  ensureInitialized();
  runtime.listeners.add(fn);
  return () => {
    runtime.listeners.delete(fn);
  };
}

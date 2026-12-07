import { PALETTES, THEME_IDS, type ThemeId, type ThemePreference } from "./palettes.js";

export interface ThemeState {
  preference: ThemePreference;
  resolved: ThemeId;
}

export interface InitThemeOptions {
  storageKey?: string;
  legacyKeys?: readonly string[];
  defaultPreference?: ThemePreference;
  root?: HTMLElement;
}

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

export function isThemePreference(v: unknown): v is ThemePreference {
  if (typeof v !== "string") {
    return false;
  }
  return v === "system" || (THEME_IDS as readonly string[]).includes(v);
}

export function normalizeThemeValue(v: string | null | undefined): ThemePreference | null {
  if (v === "dark") {
    return "tokyo-night";
  }
  if (isThemePreference(v)) {
    return v;
  }
  return null;
}

export function resolveTheme(pref: ThemePreference, prefersDark: boolean): ThemeId {
  if (pref === "system") {
    return prefersDark ? "tokyo-night" : "light";
  }
  return pref;
}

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

export function setTheme(pref: ThemePreference): void {
  if (!hasDom()) {
    return;
  }
  ensureInitialized();
  safeSet(runtime.storageKey, pref);
  const resolved = resolveTheme(pref, getPrefersDark());
  updateState(pref, resolved);
}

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

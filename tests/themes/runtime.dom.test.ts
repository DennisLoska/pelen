// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  DEFAULT_THEME_STORAGE_KEY,
  getTheme,
  initTheme,
  isThemePreference,
  normalizeThemeValue,
  resolveTheme,
  setTheme,
  subscribeTheme,
} from "../../src/themes/index.js";

function fakeMatchMedia(dark: boolean) {
  const listeners = new Set<(e: { matches: boolean }) => void>();
  const mql = {
    matches: dark,
    media: "(prefers-color-scheme: dark)",
    addEventListener: (_: string, l: (e: { matches: boolean }) => void) => listeners.add(l),
    removeEventListener: (_: string, l: (e: { matches: boolean }) => void) => listeners.delete(l),
  };
  window.matchMedia = (() => mql) as unknown as typeof window.matchMedia;
  return {
    set(d: boolean) {
      mql.matches = d;
      listeners.forEach((l) => l({ matches: d }));
    },
    listenerCount() {
      return listeners.size;
    },
  };
}

let dispose: (() => void) | undefined;
let restoreStorage: (() => void) | undefined;

beforeEach(() => {
  localStorage.clear();
  fakeMatchMedia(false);
  initTheme()();
  document.documentElement.removeAttribute("data-theme");
  document.documentElement.removeAttribute("class");
  document.documentElement.removeAttribute("style");
});

afterEach(() => {
  dispose?.();
  dispose = undefined;
  restoreStorage?.();
  restoreStorage = undefined;
  vi.restoreAllMocks();
});

describe("theme runtime", () => {
  it("initializes system preference from dark media", () => {
    fakeMatchMedia(true);
    dispose = initTheme();
    expect(document.documentElement.dataset.theme).toBe("matte-black");
    expect(document.documentElement.classList.contains("dark")).toBe(true);
    expect(document.documentElement.style.colorScheme).toBe("dark");
    expect(getTheme()).toEqual({ preference: "system", resolved: "matte-black" });
  });

  it("initializes system preference from light media", () => {
    fakeMatchMedia(false);
    dispose = initTheme();
    expect(document.documentElement.dataset.theme).toBe("light");
    expect(document.documentElement.classList.contains("dark")).toBe(false);
    expect(document.documentElement.style.colorScheme).toBe("light");
  });

  it("resolves the canonical dark default without touching the DOM resolution path", () => {
    expect(normalizeThemeValue("dark")).toBe("matte-black");
    expect(normalizeThemeValue("light")).toBe("light");
    expect(resolveTheme("system", true)).toBe("matte-black");
    expect(resolveTheme("system", false)).toBe("light");
    expect(resolveTheme("tokyo-night", true)).toBe("tokyo-night");
    expect(resolveTheme("obsidian", false)).toBe("obsidian");
  });

  it("resolves an OS light-to-dark transition under system preference to matte-black", () => {
    localStorage.setItem("pelen-theme", "system");
    const media = fakeMatchMedia(false);
    dispose = initTheme();
    expect(document.documentElement.dataset.theme).toBe("light");

    media.set(true);

    expect(getTheme()).toEqual({ preference: "system", resolved: "matte-black" });
    expect(document.documentElement.dataset.theme).toBe("matte-black");
    expect(document.documentElement.classList.contains("dark")).toBe(true);
    expect(document.documentElement.style.colorScheme).toBe("dark");
    expect(localStorage.getItem("pelen-theme")).toBe("system");
  });

  it("re-resolves system preference and notifies subscribers on media changes", () => {
    const media = fakeMatchMedia(true);
    dispose = initTheme();
    const listener = vi.fn();
    const unsubscribe = subscribeTheme(listener);
    media.set(false);
    expect(getTheme()).toEqual({ preference: "system", resolved: "light" });
    expect(listener).toHaveBeenCalledTimes(1);
    expect(listener).toHaveBeenCalledWith({ preference: "system", resolved: "light" });
    unsubscribe();
  });

  it("persists explicit themes and ignores later system changes", () => {
    const media = fakeMatchMedia(true);
    dispose = initTheme();
    setTheme("rose-pine");
    expect(localStorage.getItem("pelen-theme")).toBe("rose-pine");
    expect(document.documentElement.dataset.theme).toBe("rose-pine");
    expect(document.documentElement.classList.contains("dark")).toBe(true);
    media.set(false);
    expect(document.documentElement.dataset.theme).toBe("rose-pine");
  });

  it("applies editorial light themes without .dark and editorial dark themes with .dark", () => {
    fakeMatchMedia(true);
    dispose = initTheme();

    for (const id of ["gallery", "atelier", "obsidian", "lothendil"] as const) {
      setTheme(id);
      expect(document.documentElement.dataset.theme).toBe(id);
      expect(document.documentElement.classList.contains("dark")).toBe(true);
      expect(document.documentElement.style.colorScheme).toBe("dark");
      expect(getTheme()).toEqual({ preference: id, resolved: id });
    }

    for (const id of ["white-cube", "parchment", "lothendil-light"] as const) {
      setTheme(id);
      expect(document.documentElement.dataset.theme).toBe(id);
      expect(document.documentElement.classList.contains("dark")).toBe(false);
      expect(document.documentElement.style.colorScheme).toBe("light");
      expect(getTheme()).toEqual({ preference: id, resolved: id });
    }
  });

  it("stores system preference and resolves it from media", () => {
    fakeMatchMedia(true);
    dispose = initTheme();
    setTheme("system");
    expect(localStorage.getItem("pelen-theme")).toBe("system");
    expect(getTheme()).toEqual({ preference: "system", resolved: "matte-black" });
  });

  it("falls back to the default preference for invalid stored values", () => {
    localStorage.setItem("pelen-theme", "neon");
    fakeMatchMedia(false);
    dispose = initTheme({ defaultPreference: "system" });
    expect(getTheme()).toEqual({ preference: "system", resolved: "light" });
  });

  it.each([
    ["dark", "matte-black"],
    ["light", "light"],
    ["rose-pine", "rose-pine"],
  ])("migrates legacy value %s to %s", (legacyValue, expected) => {
    localStorage.setItem("telos-theme", legacyValue);
    fakeMatchMedia(false);
    dispose = initTheme({ legacyKeys: ["telos-theme"] });
    expect(document.documentElement.dataset.theme).toBe(expected);
    expect(localStorage.getItem("pelen-theme")).toBe(expected);
  });

  it("reads and writes a custom storage key", () => {
    localStorage.setItem("app-theme", "light");
    dispose = initTheme({ storageKey: "app-theme" });
    expect(getTheme().preference).toBe("light");
    setTheme("rose-pine");
    expect(localStorage.getItem("app-theme")).toBe("rose-pine");
  });

  it("continues to apply themes when localStorage throws", () => {
    const original = Object.getOwnPropertyDescriptor(window, "localStorage");
    Object.defineProperty(window, "localStorage", {
      configurable: true,
      get() {
        throw new Error("denied");
      },
    });
    restoreStorage = () => {
      if (original) Object.defineProperty(window, "localStorage", original);
      else Reflect.deleteProperty(window, "localStorage");
    };
    fakeMatchMedia(true);
    expect(() => {
      dispose = initTheme();
    }).not.toThrow();
    expect(getTheme().resolved).toBe("matte-black");
    setTheme("light");
    expect(document.documentElement.dataset.theme).toBe("light");
  });

  it("syncs valid storage events and ignores unrelated or invalid events", () => {
    const listener = vi.fn();
    const unsubscribe = subscribeTheme(listener);
    window.dispatchEvent(new StorageEvent("storage", { key: "pelen-theme", newValue: "rose-pine" }));
    expect(document.documentElement.dataset.theme).toBe("rose-pine");
    expect(listener).toHaveBeenLastCalledWith({ preference: "rose-pine", resolved: "rose-pine" });
    const prior = listener.mock.calls.length;
    window.dispatchEvent(new StorageEvent("storage", { key: "other", newValue: "light" }));
    window.dispatchEvent(new StorageEvent("storage", { key: "pelen-theme", newValue: "neon" }));
    expect(listener).toHaveBeenCalledTimes(prior);
    unsubscribe();
  });

  it("unsubscribes listeners and disposes media and storage handlers", () => {
    const media = fakeMatchMedia(true);
    dispose = initTheme();
    const listener = vi.fn();
    const unsubscribe = subscribeTheme(listener);
    unsubscribe();
    media.set(false);
    expect(listener).not.toHaveBeenCalled();
    dispose();
    dispose = undefined;
    const themeBefore = document.documentElement.dataset.theme;
    media.set(true);
    window.dispatchEvent(new StorageEvent("storage", { key: "pelen-theme", newValue: "rose-pine" }));
    expect(document.documentElement.dataset.theme).toBe(themeBefore);
    expect(DEFAULT_THEME_STORAGE_KEY).toBe("pelen-theme");
    expect(isThemePreference("system")).toBe(true);
    expect(isThemePreference(123)).toBe(false);
    expect(isThemePreference("neon")).toBe(false);
    expect(normalizeThemeValue("dark")).toBe("matte-black");
    expect(normalizeThemeValue("invalid")).toBeNull();
    expect(resolveTheme("system", false)).toBe("light");
  });

  it("lazily initializes on setTheme, avoids redundant notifications, and supports custom root", () => {
    fakeMatchMedia(false);
    setTheme("rose-pine");
    expect(document.documentElement.dataset.theme).toBe("rose-pine");
    const listener = vi.fn();
    const unsubscribe = subscribeTheme(listener);
    setTheme("rose-pine");
    expect(listener).not.toHaveBeenCalled();

    const customRoot = document.createElement("div");
    const firstDispose = initTheme({ root: customRoot, defaultPreference: "light" });
    expect(customRoot.dataset.theme).toBe("rose-pine");

    const media = fakeMatchMedia(true);
    const secondDispose = initTheme({ root: customRoot });
    firstDispose();
    setTheme("system");
    media.set(false);
    expect(customRoot.dataset.theme).toBe("light");
    secondDispose();
    unsubscribe();
  });

  it("handles missing matchMedia gracefully", () => {
    window.matchMedia = undefined as unknown as typeof window.matchMedia;
    dispose = initTheme();
    expect(getTheme()).toEqual({ preference: "system", resolved: "light" });
  });

  it("notifies existing subscribers when initTheme reinitializes with a different theme", () => {
    dispose = initTheme({ defaultPreference: "light" });
    const listener = vi.fn();
    const unsubscribe = subscribeTheme(listener);
    const customRoot = document.createElement("div");

    dispose = initTheme({
      storageKey: "reinit-theme",
      defaultPreference: "rose-pine",
      root: customRoot,
    });

    expect(customRoot.dataset.theme).toBe("rose-pine");
    expect(listener).toHaveBeenCalledTimes(1);
    expect(listener).toHaveBeenCalledWith({ preference: "rose-pine", resolved: "rose-pine" });
    unsubscribe();
  });

  it("reads persisted storage in getTheme() before explicit initTheme()", () => {
    localStorage.setItem("pelen-theme", "rose-pine");
    expect(getTheme()).toEqual({ preference: "rose-pine", resolved: "rose-pine" });
    expect(document.documentElement.dataset.theme).toBe("rose-pine");
  });

  it("ignores StorageEvent from unrelated storage areas and handles throwing localStorage", () => {
    dispose = initTheme({ defaultPreference: "light" });
    const listener = vi.fn();
    const unsubscribe = subscribeTheme(listener);

    window.dispatchEvent(
      new StorageEvent("storage", {
        key: "pelen-theme",
        newValue: "rose-pine",
        storageArea: window.sessionStorage,
      }),
    );
    expect(getTheme()).toEqual({ preference: "light", resolved: "light" });
    expect(listener).not.toHaveBeenCalled();

    window.dispatchEvent(
      new StorageEvent("storage", {
        key: "pelen-theme",
        newValue: "rose-pine",
        storageArea: window.localStorage,
      }),
    );
    expect(getTheme()).toEqual({ preference: "rose-pine", resolved: "rose-pine" });
    expect(listener).toHaveBeenCalledTimes(1);

    const original = Object.getOwnPropertyDescriptor(window, "localStorage");
    Object.defineProperty(window, "localStorage", {
      configurable: true,
      get() {
        throw new Error("denied");
      },
    });
    restoreStorage = () => {
      if (original) Object.defineProperty(window, "localStorage", original);
      else Reflect.deleteProperty(window, "localStorage");
    };

    expect(() =>
      window.dispatchEvent(
        new StorageEvent("storage", {
          key: "pelen-theme",
          newValue: "light",
          storageArea: window.sessionStorage,
        }),
      ),
    ).not.toThrow();
    expect(getTheme()).toEqual({ preference: "rose-pine", resolved: "rose-pine" });
    expect(listener).toHaveBeenCalledTimes(1);
    unsubscribe();
  });

  it("cleans up outer listeners when a subscriber calls initTheme reentrantly", () => {
    const activeStorageListeners = new Set<EventListenerOrEventListenerObject>();
    const origAdd = window.addEventListener.bind(window);
    const origRemove = window.removeEventListener.bind(window);
    vi.spyOn(window, "addEventListener").mockImplementation(
      (type: string, listener: EventListenerOrEventListenerObject, options?: boolean | AddEventListenerOptions) => {
        if (type === "storage") {
          activeStorageListeners.add(listener);
        }
        origAdd(type, listener, options);
      },
    );
    vi.spyOn(window, "removeEventListener").mockImplementation(
      (type: string, listener: EventListenerOrEventListenerObject, options?: boolean | EventListenerOptions) => {
        if (type === "storage") {
          activeStorageListeners.delete(listener);
        }
        origRemove(type, listener, options);
      },
    );

    const media = fakeMatchMedia(false);
    const initialDispose = initTheme({ defaultPreference: "light" });
    expect(media.listenerCount()).toBe(1);
    expect(activeStorageListeners.size).toBe(1);

    let innerDispose: (() => void) | undefined;
    let reentered = false;
    const unsubscribe = subscribeTheme(() => {
      if (reentered) return;
      reentered = true;
      innerDispose = initTheme({ defaultPreference: "system" });
    });

    const outerDispose = initTheme({ defaultPreference: "rose-pine" });
    expect(media.listenerCount()).toBe(1);
    expect(activeStorageListeners.size).toBe(1);

    outerDispose();
    expect(media.listenerCount()).toBe(1);
    expect(activeStorageListeners.size).toBe(1);

    innerDispose?.();
    expect(media.listenerCount()).toBe(0);
    expect(activeStorageListeners.size).toBe(0);

    const themeAfterDispose = document.documentElement.dataset.theme;
    media.set(true);
    window.dispatchEvent(new StorageEvent("storage", { key: "pelen-theme", newValue: "rose-pine" }));
    expect(document.documentElement.dataset.theme).toBe(themeAfterDispose);

    // Also verify disposing the inner initTheme() inside the subscriber itself leaves zero listeners.
    unsubscribe();
    initialDispose();
    const reinitDispose = initTheme({ defaultPreference: "light" });
    let disposedInside = false;
    const unsubscribe2 = subscribeTheme(() => {
      if (disposedInside) return;
      disposedInside = true;
      const inner = initTheme({ defaultPreference: "system" });
      inner();
    });

    const outerDispose2 = initTheme({ defaultPreference: "rose-pine" });
    expect(media.listenerCount()).toBe(0);
    expect(activeStorageListeners.size).toBe(0);

    outerDispose2();
    reinitDispose();
    const themeAfterInnerDispose = document.documentElement.dataset.theme;
    media.set(false);
    window.dispatchEvent(new StorageEvent("storage", { key: "pelen-theme", newValue: "tokyo-night" }));
    expect(document.documentElement.dataset.theme).toBe(themeAfterInnerDispose);
    unsubscribe2();
  });

  it("applies light and dark scheme classes and colorScheme for Omarchy themes", () => {
    fakeMatchMedia(true);
    dispose = initTheme();
    expect(document.documentElement.classList.contains("dark")).toBe(true);

    setTheme("catppuccin-latte");
    expect(document.documentElement.dataset.theme).toBe("catppuccin-latte");
    expect(document.documentElement.classList.contains("dark")).toBe(false);
    expect(document.documentElement.style.colorScheme).toBe("light");

    setTheme("nord");
    expect(document.documentElement.dataset.theme).toBe("nord");
    expect(document.documentElement.classList.contains("dark")).toBe(true);
    expect(document.documentElement.style.colorScheme).toBe("dark");

    setTheme("flexoki-light");
    expect(document.documentElement.dataset.theme).toBe("flexoki-light");
    expect(document.documentElement.classList.contains("dark")).toBe(false);
    expect(document.documentElement.style.colorScheme).toBe("light");

    setTheme("osaka-jade");
    expect(document.documentElement.dataset.theme).toBe("osaka-jade");
    expect(document.documentElement.classList.contains("dark")).toBe(true);
    expect(document.documentElement.style.colorScheme).toBe("dark");
  });
});

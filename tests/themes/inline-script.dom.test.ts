// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from "vitest";
import {
  PALETTES,
  THEME_IDS,
  THEME_INLINE_SCRIPT,
  initTheme,
  normalizeThemeValue,
  resolveTheme,
  themeInlineScript,
} from "../../src/themes/index.js";

beforeEach(() => {
  localStorage.clear();
  document.documentElement.removeAttribute("data-theme");
  document.documentElement.classList.remove("dark");
  document.documentElement.style.colorScheme = "";
});

describe("theme pre-paint script", () => {
  it("stays under 800 characters and bytes", () => {
    expect(THEME_INLINE_SCRIPT.length).toBeLessThan(800);
    expect(new TextEncoder().encode(THEME_INLINE_SCRIPT).length).toBeLessThan(800);
  });

  it.each([null, ...THEME_IDS, "system", "dark", "neon"] as const)(
    "matches runtime theme resolution for stored value %s and both media preferences",
    (stored) => {
      for (const dark of [true, false]) {
        localStorage.clear();
        if (stored !== null) localStorage.setItem("pelen-theme", stored);
        document.documentElement.removeAttribute("data-theme");
        document.documentElement.classList.remove("dark");
        document.documentElement.style.colorScheme = "";
        window.matchMedia = (() => ({ matches: dark })) as unknown as typeof window.matchMedia;
        new Function(THEME_INLINE_SCRIPT)();
        const preference = normalizeThemeValue(stored) ?? "system";
        const expected = resolveTheme(preference, dark);
        const expectedScheme = PALETTES[expected].scheme;
        expect(document.documentElement.dataset.theme).toBe(expected);
        expect(document.documentElement.classList.contains("dark")).toBe(expectedScheme === "dark");
        expect(document.documentElement.style.colorScheme).toBe(expectedScheme);
      }
    },
  );

  it("reads a legacy key when the primary key is missing", () => {
    localStorage.clear();
    localStorage.setItem("old", "dark");
    window.matchMedia = (() => ({ matches: false })) as unknown as typeof window.matchMedia;
    new Function(themeInlineScript({ storageKey: "x", legacyKeys: ["old"] }))();
    expect(document.documentElement.dataset.theme).toBe("matte-black");
  });

  it("resolves dark system preference and the legacy dark value to matte-black", () => {
    localStorage.clear();
    localStorage.setItem("pelen-theme", "system");
    window.matchMedia = (() => ({ matches: true })) as unknown as typeof window.matchMedia;
    new Function(THEME_INLINE_SCRIPT)();
    expect(document.documentElement.dataset.theme).toBe("matte-black");
    expect(document.documentElement.classList.contains("dark")).toBe(true);

    localStorage.setItem("pelen-theme", "dark");
    document.documentElement.removeAttribute("data-theme");
    document.documentElement.classList.remove("dark");
    document.documentElement.style.colorScheme = "";
    window.matchMedia = (() => ({ matches: false })) as unknown as typeof window.matchMedia;
    new Function(THEME_INLINE_SCRIPT)();
    expect(document.documentElement.dataset.theme).toBe("matte-black");
    expect(document.documentElement.classList.contains("dark")).toBe(true);
  });

  it("skips invalid primary and legacy values until a valid legacy key is found, matching initTheme()", () => {
    const scenarios = [
      {
        name: "invalid earlier legacy key falls through to next valid legacy key",
        storage: { legacy1: "neon", legacy2: "rose-pine" },
        opts: { storageKey: "primary", legacyKeys: ["legacy1", "legacy2"], defaultPreference: "light" as const },
        expected: "rose-pine",
      },
      {
        name: "invalid primary key falls through to valid legacy key",
        storage: { primary: "neon", legacy1: "invalid", legacy2: "dark" },
        opts: { storageKey: "primary", legacyKeys: ["legacy1", "legacy2"], defaultPreference: "light" as const },
        expected: "matte-black",
      },
      {
        name: "all invalid primary and legacy keys fall back to defaultPreference",
        storage: { primary: "neon", legacy1: "invalid" },
        opts: { storageKey: "primary", legacyKeys: ["legacy1"], defaultPreference: "rose-pine" as const },
        expected: "rose-pine",
      },
    ];

    window.matchMedia = (() => ({ matches: false })) as unknown as typeof window.matchMedia;

    for (const scenario of scenarios) {
      localStorage.clear();
      for (const [k, v] of Object.entries(scenario.storage)) {
        localStorage.setItem(k, v);
      }
      document.documentElement.removeAttribute("data-theme");
      document.documentElement.classList.remove("dark");
      document.documentElement.style.colorScheme = "";

      new Function(themeInlineScript(scenario.opts))();
      const inlineSnapshot = {
        theme: document.documentElement.dataset.theme,
        dark: document.documentElement.classList.contains("dark"),
        colorScheme: document.documentElement.style.colorScheme,
      };

      document.documentElement.removeAttribute("data-theme");
      document.documentElement.classList.remove("dark");
      document.documentElement.style.colorScheme = "";

      const dispose = initTheme(scenario.opts);
      try {
        const runtimeSnapshot = {
          theme: document.documentElement.dataset.theme,
          dark: document.documentElement.classList.contains("dark"),
          colorScheme: document.documentElement.style.colorScheme,
        };
        expect(inlineSnapshot, scenario.name).toEqual(runtimeSnapshot);
        expect(inlineSnapshot.theme, scenario.name).toBe(scenario.expected);
      } finally {
        dispose();
      }
    }
  });

  it("does not throw when localStorage is unavailable and leaves the theme unset", () => {
    const original = Object.getOwnPropertyDescriptor(window, "localStorage");
    try {
      Object.defineProperty(window, "localStorage", {
        configurable: true,
        get() {
          throw new Error("denied");
        },
      });
      expect(() => new Function(THEME_INLINE_SCRIPT)()).not.toThrow();
      expect(document.documentElement.hasAttribute("data-theme")).toBe(false);
    } finally {
      if (original) Object.defineProperty(window, "localStorage", original);
      else Reflect.deleteProperty(window, "localStorage");
    }
  });

  it("is safe to embed in a script tag and starts with its guarded wrapper", () => {
    expect(THEME_INLINE_SCRIPT).not.toMatch(/<\/script/i);
    expect(THEME_INLINE_SCRIPT.startsWith("(function(){try{")).toBe(true);
    const maliciousKey = "<!--</script><script>";
    const escaped = themeInlineScript({ storageKey: maliciousKey });
    expect(escaped).not.toMatch(/<\/script/i);
    expect(escaped).not.toContain("<!--");
    expect(escaped).not.toMatch(/<script/i);
    expect(escaped).toContain("\\u003c!--\\u003c/script\\u003e\\u003cscript\\u003e");
    const withoutJsComparisons = escaped.replace("i<k.length", "").replaceAll(">=0", "");
    expect(withoutJsComparisons).not.toContain("<");
    expect(withoutJsComparisons).not.toContain(">");

    localStorage.setItem(maliciousKey, "rose-pine");
    window.matchMedia = (() => ({ matches: false })) as unknown as typeof window.matchMedia;
    new Function(escaped)();
    expect(document.documentElement.dataset.theme).toBe("rose-pine");
  });
});

// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from "vitest";
import { THEME_INLINE_SCRIPT, resolveTheme, themeInlineScript } from "../../src/themes/index.js";

beforeEach(() => {
  localStorage.clear();
  document.documentElement.removeAttribute("data-theme");
  document.documentElement.classList.remove("dark");
  document.documentElement.style.colorScheme = "";
});

describe("theme pre-paint script", () => {
  it("stays under 600 characters and bytes", () => {
    expect(THEME_INLINE_SCRIPT.length).toBeLessThan(600);
    expect(new TextEncoder().encode(THEME_INLINE_SCRIPT).length).toBeLessThan(600);
  });

  it.each([null, "tokyo-night", "rose-pine", "light", "system", "neon"] as const)(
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
        const preference = stored === "tokyo-night" || stored === "rose-pine" || stored === "light" || stored === "system"
          ? stored
          : "system";
        const expected = resolveTheme(preference, dark);
        expect(document.documentElement.dataset.theme).toBe(expected);
        expect(document.documentElement.classList.contains("dark")).toBe(expected !== "light");
        expect(document.documentElement.style.colorScheme).toBe(expected === "light" ? "light" : "dark");
      }
    },
  );

  it("reads a legacy key when the primary key is missing", () => {
    localStorage.clear();
    localStorage.setItem("old", "dark");
    window.matchMedia = (() => ({ matches: false })) as unknown as typeof window.matchMedia;
    new Function(themeInlineScript({ storageKey: "x", legacyKeys: ["old"] }))();
    expect(document.documentElement.dataset.theme).toBe("tokyo-night");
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
    const escaped = themeInlineScript({ storageKey: "</script><script>alert(1)</script>" });
    expect(escaped).not.toMatch(/<\/script/i);
  });
});

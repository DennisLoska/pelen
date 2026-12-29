import { initTheme, PALETTES, themeInlineScript, type InitThemeOptions } from "../../src/themes/index.js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DARK_SCHEME_QUERY, mockMatchMedia, type MatchMediaMock } from "./helpers/match-media.js";

// Vite loads the site sources. Their TypeScript imports use the site's Bundler config.
const [siteTheme] = Object.values(
  import.meta.glob<{ SITE_THEME_OPTIONS: InitThemeOptions }>("../../site/src/lib/site-theme.ts", {
    eager: true,
  }),
);
if (!siteTheme) {
  throw new Error("site/src/lib/site-theme.ts must export SITE_THEME_OPTIONS");
}
const SITE_THEME_OPTIONS = siteTheme.SITE_THEME_OPTIONS;

// Lazy so the app entry only runs inside the test that has mounted its root element.
const [loadSiteEntry] = Object.values(import.meta.glob<unknown>("../../site/src/main.tsx"));
if (!loadSiteEntry) {
  throw new Error("site/src/main.tsx must exist");
}

const THEME_STORAGE_KEY = "pelen-theme";

let prefersDarkMedia: MatchMediaMock | undefined;

function stubPrefersDark(matches: boolean): void {
  prefersDarkMedia?.restore();
  prefersDarkMedia = mockMatchMedia(DARK_SCHEME_QUERY, matches);
}

function resetRoot(): void {
  document.documentElement.removeAttribute("data-theme");
  document.documentElement.classList.remove("dark");
  document.documentElement.style.colorScheme = "";
}

function appliedTheme(): { theme: string | undefined; dark: boolean; colorScheme: string } {
  return {
    theme: document.documentElement.dataset.theme,
    dark: document.documentElement.classList.contains("dark"),
    colorScheme: document.documentElement.style.colorScheme,
  };
}

function expectedAppearance(theme: keyof typeof PALETTES) {
  const scheme = PALETTES[theme].scheme;
  return { theme, dark: scheme === "dark", colorScheme: scheme };
}

beforeEach(() => {
  localStorage.clear();
  resetRoot();
  stubPrefersDark(false);
});

afterEach(() => {
  prefersDarkMedia?.restore();
  prefersDarkMedia = undefined;
});

describe("site theme", () => {
  it("defaults the fresh site to Matte Black", () => {
    expect(SITE_THEME_OPTIONS.defaultPreference).toBe("matte-black");
  });

  it.each([
    { label: "a fresh visit on a light OS", stored: null, prefersDark: false, theme: "matte-black" },
    { label: "a fresh visit on a dark OS", stored: null, prefersDark: true, theme: "matte-black" },
    { label: "an invalid stored preference on a light OS", stored: "not-a-theme", prefersDark: false, theme: "matte-black" },
    { label: "a stored system preference on a light OS", stored: "system", prefersDark: false, theme: "light" },
    { label: "a stored system preference on a dark OS", stored: "system", prefersDark: true, theme: "matte-black" },
    { label: "a stored legacy dark preference", stored: "dark", prefersDark: false, theme: "matte-black" },
    { label: "a stored Tokyo Night preference", stored: "tokyo-night", prefersDark: false, theme: "tokyo-night" },
    { label: "a stored Obsidian preference on a dark OS", stored: "obsidian", prefersDark: true, theme: "obsidian" },
    { label: "a stored Rosé Pine preference on a dark OS", stored: "rose-pine", prefersDark: true, theme: "rose-pine" },
  ] as const)("applies $label identically before paint and after the runtime starts", ({ stored, prefersDark, theme }) => {
    localStorage.clear();
    if (stored !== null) localStorage.setItem(THEME_STORAGE_KEY, stored);
    stubPrefersDark(prefersDark);

    resetRoot();
    new Function(themeInlineScript(SITE_THEME_OPTIONS))();
    const prepaint = appliedTheme();

    resetRoot();
    const dispose = initTheme(SITE_THEME_OPTIONS);
    try {
      expect(prepaint).toEqual(expectedAppearance(theme));
      expect(appliedTheme()).toEqual(expectedAppearance(theme));
    } finally {
      dispose();
    }
  });

  it("boots the real site entry onto Matte Black", async () => {
    vi.spyOn(window, "scrollTo").mockImplementation(() => {});
    document.body.innerHTML = '<div id="root"></div>';
    localStorage.clear();
    stubPrefersDark(true);

    await loadSiteEntry();

    expect(appliedTheme()).toEqual(expectedAppearance("matte-black"));
  });
});

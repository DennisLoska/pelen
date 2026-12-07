import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { renderThemesCss } from "../../src/themes/css.js";
import {
  PALETTES,
  SEMANTIC_TOKENS,
  THEME_IDS,
  THEMES,
  themeInlineScript,
  type ThemeMeta,
  type ThemePalette,
} from "../../src/themes/index.js";
import { contrastRatio } from "./contrast.js";

const CORE_IDS = ["tokyo-night", "rose-pine", "light"] as const;
const EDITORIAL_IDS = ["gallery", "white-cube", "atelier", "parchment", "obsidian"] as const;

type EditorialId = (typeof EDITORIAL_IDS)[number];

const EXPECTED_RADII: Record<EditorialId, string> = {
  gallery: "0.625rem",
  "white-cube": "0.625rem",
  atelier: "0.75rem",
  parchment: "0.375rem",
  obsidian: "0.5rem",
};

const EXPECTED_SCHEMES: Record<EditorialId, "dark" | "light"> = {
  gallery: "dark",
  "white-cube": "light",
  atelier: "dark",
  parchment: "light",
  obsidian: "dark",
};

const SYNTAX_TOKENS = [
  "--syn-bg",
  "--syn-fg",
  "--syn-comment",
  "--syn-keyword",
  "--syn-string",
  "--syn-number",
  "--syn-function",
  "--syn-type",
  "--syn-operator",
  "--syn-punctuation",
  "--syn-tag",
  "--syn-attr",
  "--syn-diff-add",
  "--syn-diff-del",
] as const;

const KEYFRAME_NAMES = [
  "pelen-fade-in",
  "pelen-fade-out",
  "pelen-pop-in",
  "pelen-pop-out",
  "pelen-slide-in-left",
  "pelen-slide-out-left",
  "pelen-slide-in-right",
  "pelen-slide-out-right",
  "pelen-slide-in-bottom",
  "pelen-slide-out-bottom",
  "pelen-shimmer",
  "pelen-pulse-ring",
] as const;

const CONTRAST_PAIRS = [
  ["foreground", "background"],
  ["card-foreground", "card"],
  ["popover-foreground", "popover"],
  ["primary-foreground", "primary"],
  ["secondary-foreground", "secondary"],
  ["muted-foreground", "muted"],
  ["muted-foreground", "background"],
  ["accent-foreground", "accent"],
  ["destructive-foreground", "destructive"],
  ["success-foreground", "success"],
  ["warning-foreground", "warning"],
  ["info-foreground", "info"],
] as const;

type ExtendedPalette = ThemePalette & {
  readonly radius?: string;
  readonly group?: string;
};

type ExtendedThemeMeta = Omit<ThemeMeta, "id"> & {
  readonly id: string;
  readonly group?: string;
};

const palettesById = PALETTES as unknown as Readonly<Record<string, ExtendedPalette>>;
const themesList = THEMES as unknown as readonly ExtendedThemeMeta[];

function runInlineScriptWithStoredTheme(script: string, storedTheme: string, prefersDark = false) {
  const attrs = new Map<string, string>();
  const classes = new Set<string>();
  const style = { colorScheme: "" };

  const fakeDocument = {
    documentElement: {
      setAttribute(name: string, value: string) {
        attrs.set(name, value);
      },
      classList: {
        toggle(name: string, force?: boolean) {
          if (force === undefined) {
            if (classes.has(name)) classes.delete(name);
            else classes.add(name);
          } else if (force) {
            classes.add(name);
          } else {
            classes.delete(name);
          }
        },
      },
      style,
    },
  };

  const fakeStorage = {
    getItem(key: string) {
      return key === "pelen-theme" ? storedTheme : null;
    },
  };

  const fakeMatchMedia = () => ({ matches: prefersDark });

  const runner = new Function("document", "localStorage", "matchMedia", script);
  runner(fakeDocument, fakeStorage, fakeMatchMedia);

  return {
    theme: attrs.get("data-theme"),
    isDark: classes.has("dark"),
    colorScheme: style.colorScheme,
  };
}

describe("OKLCH and hex contrast utility", () => {
  it("computes accurate WCAG contrast ratios for hex, OKLCH, and mixed colors", () => {
    expect(contrastRatio("oklch(1 0 0)", "oklch(0 0 0)")).toBeCloseTo(21, 2);
    expect(contrastRatio("oklch(0.627955 0.257683 29.233885)", "oklch(0 0 0)")).toBeCloseTo(
      contrastRatio("#ff0000", "#000000"),
      1,
    );
    expect(contrastRatio("oklch(0.95 0.01 85)", "#000000")).toBeGreaterThan(15);
    expect(contrastRatio("oklch(0.95 0.01 85)", "oklch(0.17 0.006 75)")).toBe(
      contrastRatio("oklch(0.17 0.006 75)", "oklch(0.95 0.01 85)"),
    );
  });
});

describe("editorial themes, syntax tokens, motion, and inline script", () => {
  it("registers all 5 editorial themes and 3 core themes with group metadata, schemes, and exact radii", () => {
    for (const id of CORE_IDS) {
      const palette = palettesById[id];
      const meta = themesList.find((t) => t.id === id);
      expect(palette, `core palette ${id}`).toBeDefined();
      expect(meta?.group, `core meta group ${id}`).toBe("core");
    }

    for (const id of EDITORIAL_IDS) {
      expect(THEME_IDS as readonly string[]).toContain(id);
      const palette = palettesById[id];
      const meta = themesList.find((t) => t.id === id);
      expect(palette, `editorial palette ${id}`).toBeDefined();
      expect(palette?.scheme, `${id} scheme`).toBe(EXPECTED_SCHEMES[id]);
      expect(palette?.radius, `${id} radius`).toBe(EXPECTED_RADII[id]);
      expect(palette?.group, `${id} palette group`).toBe("editorial");
      expect(meta?.group, `${id} meta group`).toBe("editorial");
      expect(meta?.scheme, `${id} meta scheme`).toBe(EXPECTED_SCHEMES[id]);

      for (const token of SEMANTIC_TOKENS) {
        expect(palette?.colors[token], `${id}.${token}`).toMatch(/^(#[0-9a-f]{6}|oklch\(.+\))$/i);
      }
      expect(palette?.charts).toHaveLength(8);
    }
  });

  it("satisfies WCAG AA contrast (>= 4.5 text, >= 3.0 primary UI) for every theme including all 5 editorial OKLCH themes", () => {
    for (const id of EDITORIAL_IDS) {
      expect(palettesById[id], `missing editorial theme ${id}`).toBeDefined();
    }

    for (const [id, palette] of Object.entries(palettesById)) {
      for (const [fg, bg] of CONTRAST_PAIRS) {
        expect(
          contrastRatio(palette.colors[fg], palette.colors[bg]),
          `${id}: ${fg} on ${bg}`,
        ).toBeGreaterThanOrEqual(4.5);
      }
      expect(
        contrastRatio(palette.colors.primary, palette.colors.background),
        `${id}: primary on background`,
      ).toBeGreaterThanOrEqual(3.0);
    }
  });

  it("renders per-theme --radius, 14 --syn-* tokens, elevation shadows, and motion tokens in renderThemesCss()", () => {
    const css = renderThemesCss();

    for (const id of EDITORIAL_IDS) {
      const pattern = new RegExp(`\\[data-theme="${id}"\\]\\s*\\{([^}]*)\\}`, "s");
      const block = css.match(pattern)?.[1];
      expect(block, `CSS block for ${id}`).toBeDefined();
      expect(block, `${id} --radius`).toContain(`--radius: ${EXPECTED_RADII[id]};`);
      expect(block, `${id} color-scheme`).toContain(`color-scheme: ${EXPECTED_SCHEMES[id]};`);
      for (const token of SYNTAX_TOKENS) {
        expect(block, `${id} ${token}`).toContain(`${token}:`);
      }
    }

    for (const token of SYNTAX_TOKENS) {
      expect(css, `CSS ${token}`).toContain(`${token}:`);
    }
    expect(css).toContain("--shadow-sm:");
    expect(css).toContain("--shadow-md:");
    expect(css).toContain("--shadow-lg:");
    expect(css).toContain("--ease-out-expo:");
    expect(css).toContain("--duration-fast:");
    expect(css).toContain("--duration-normal:");
    expect(css).toContain("--duration-slow:");
  });

  it("dynamically partitions light and dark themes in themeInlineScript() while staying under 800 bytes", () => {
    const script = themeInlineScript();
    expect(Buffer.byteLength(script, "utf8")).toBeLessThan(800);
    expect(script).toContain("white-cube");
    expect(script).toContain("parchment");

    for (const id of EDITORIAL_IDS) {
      const expectedLight = EXPECTED_SCHEMES[id] === "light";
      const result = runInlineScriptWithStoredTheme(script, id, !expectedLight);
      expect(result.theme, `stored ${id} data-theme`).toBe(id);
      expect(result.isDark, `stored ${id} dark class`).toBe(!expectedLight);
      expect(result.colorScheme, `stored ${id} colorScheme`).toBe(EXPECTED_SCHEMES[id]);
    }
  });

  it("defines all pelen animation @keyframes and prefers-reduced-motion safety in src/ui/tailwind.css", () => {
    const css = readFileSync("src/ui/tailwind.css", "utf8");
    for (const name of KEYFRAME_NAMES) {
      expect(css, `@keyframes ${name}`).toMatch(new RegExp(`@keyframes\\s+${name}\\b`));
    }
    expect(css).toMatch(/@media\s*\(\s*prefers-reduced-motion\s*:\s*reduce\s*\)/);
  });
});

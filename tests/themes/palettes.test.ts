import { describe, expect, it } from "vitest";
import {
  THEME_IDS,
  THEMES,
  SEMANTIC_TOKENS,
  CHART_TOKENS,
  PALETTES,
  TYPOGRAPHY,
} from "../../src/themes/index.js";
import { contrastRatio } from "./contrast.js";

const expectedCoreAndOmarchy = [
  "tokyo-night",
  "rose-pine",
  "light",
  "catppuccin",
  "gruvbox",
  "kanagawa",
  "everforest",
  "nord",
  "osaka-jade",
  "matte-black",
  "ristretto",
  "catppuccin-latte",
  "flexoki-light",
] as const;

const expectedSignatures: Record<
  (typeof expectedCoreAndOmarchy)[number],
  { bg: string; primary: string; scheme: "dark" | "light"; group: "core" | "omarchy" }
> = {
  "tokyo-night": { bg: "#1a1b26", primary: "#7aa2f7", scheme: "dark", group: "core" },
  "rose-pine": { bg: "#191724", primary: "#ebbcba", scheme: "dark", group: "core" },
  light: { bg: "#f8fafc", primary: "#4f46e5", scheme: "light", group: "core" },
  catppuccin: { bg: "#1e1e2e", primary: "#89b4fa", scheme: "dark", group: "omarchy" },
  gruvbox: { bg: "#282828", primary: "#d79921", scheme: "dark", group: "omarchy" },
  kanagawa: { bg: "#1f1f28", primary: "#7e9cd8", scheme: "dark", group: "omarchy" },
  everforest: { bg: "#2d353b", primary: "#a7c080", scheme: "dark", group: "omarchy" },
  nord: { bg: "#2e3440", primary: "#88c0d0", scheme: "dark", group: "omarchy" },
  "osaka-jade": { bg: "#111c18", primary: "#2dd5b7", scheme: "dark", group: "omarchy" },
  "matte-black": { bg: "#121212", primary: "#e68e0d", scheme: "dark", group: "omarchy" },
  ristretto: { bg: "#2c2525", primary: "#f38d70", scheme: "dark", group: "omarchy" },
  "catppuccin-latte": { bg: "#eff1f5", primary: "#1e66f5", scheme: "light", group: "omarchy" },
  "flexoki-light": { bg: "#fffcf0", primary: "#205ea6", scheme: "light", group: "omarchy" },
};

const contrastPairs = [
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

describe("theme palettes", () => {
  it("exports all 20 supported theme ids and metadata (3 core + 10 Omarchy + 7 editorial)", () => {
    expect(THEME_IDS).toEqual([
      ...expectedCoreAndOmarchy,
      "gallery",
      "white-cube",
      "atelier",
      "parchment",
      "obsidian",
      "lothendil",
      "lothendil-light",
    ]);
    expect(THEMES).toHaveLength(20);
    for (const theme of THEMES) {
      expect(theme.swatches).toEqual([
        PALETTES[theme.id].colors.background,
        PALETTES[theme.id].colors.card,
        PALETTES[theme.id].colors.primary,
      ]);
      expect(theme.group).toBe(PALETTES[theme.id].group);
    }
  });

  it("defines all semantic and chart tokens as hex or OKLCH colors", () => {
    const colorPattern = /^(#[0-9a-f]{6}|oklch\(.+\))$/i;
    expect(SEMANTIC_TOKENS).toHaveLength(26);
    expect(CHART_TOKENS).toEqual(Array.from({ length: 8 }, (_, i) => `chart-${i}`));
    for (const id of THEME_IDS) {
      const palette = PALETTES[id];
      for (const token of SEMANTIC_TOKENS) {
        expect(palette.colors[token], `${id}.${token}`).toMatch(colorPattern);
      }
      expect(palette.charts).toHaveLength(8);
      for (const color of palette.charts) expect(color).toMatch(colorPattern);
    }
  });

  it("uses the specified signature palette colors, schemes, and groups", () => {
    for (const [id, sig] of Object.entries(expectedSignatures) as Array<
      [keyof typeof expectedSignatures, (typeof expectedSignatures)[keyof typeof expectedSignatures]]
    >) {
      const palette = PALETTES[id];
      expect(palette.colors.background, `${id}.background`).toBe(sig.bg);
      expect(palette.colors.primary, `${id}.primary`).toBe(sig.primary);
      expect(palette.scheme, `${id}.scheme`).toBe(sig.scheme);
      expect(palette.group, `${id}.group`).toBe(sig.group);
    }
  });

  it("defines lothendil and lothendil-light signature colors, schemes, groups, and labels", () => {
    const lothendil = PALETTES["lothendil"];
    expect(lothendil).toBeDefined();
    expect(lothendil.label).toBe("Lothendil");
    expect(lothendil.scheme).toBe("dark");
    expect(lothendil.group).toBe("editorial");
    expect(lothendil.colors.background).toBe("#0e2026");
    expect(lothendil.colors.primary).toBe("#edc27f");

    const lothendilLight = PALETTES["lothendil-light"];
    expect(lothendilLight).toBeDefined();
    expect(lothendilLight.label).toBe("Lothendil Light");
    expect(lothendilLight.scheme).toBe("light");
    expect(lothendilLight.group).toBe("editorial");
    expect(lothendilLight.colors.background).toBe("#fbf6eb");
    expect(lothendilLight.colors.primary).toBe("#143e3d");
  });

  it("exports the specified typography", () => {
    expect(TYPOGRAPHY).toEqual({
      radius: "0.625rem",
      fontSans: '"Plus Jakarta Sans", ui-sans-serif, system-ui, sans-serif',
      fontMono: '"JetBrains Mono", ui-monospace, SFMono-Regular, monospace',
      fontSerif: '"Newsreader", "Iowan Old Style", Georgia, serif',
    });
  });

  it("meets WCAG AA for all 12 foreground/surface pairs across every theme", () => {
    for (const id of THEME_IDS) {
      const colors = PALETTES[id].colors;
      for (const [foreground, background] of contrastPairs) {
        expect(
          contrastRatio(colors[foreground], colors[background]),
          `${id}: ${foreground} on ${background}`,
        ).toBeGreaterThanOrEqual(4.5);
      }
    }
  });
});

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

const expectedCharts = {
  "tokyo-night": ["#7aa2f7", "#9ece6a", "#e0af68", "#bb9af7", "#f7768e", "#7dcfff", "#73daca", "#ff9e64"],
  "rose-pine": ["#ebbcba", "#9ccfd8", "#f6c177", "#c4a7e7", "#eb6f92", "#31748f", "#a6da95", "#ea9a97"],
  light: ["#4f46e5", "#047857", "#d97706", "#7c3aed", "#e11d48", "#0284c7", "#65a30d", "#db2777"],
} as const;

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
  it("exports the supported theme ids and metadata", () => {
    expect(THEME_IDS).toEqual([
      "tokyo-night",
      "rose-pine",
      "light",
      "gallery",
      "white-cube",
      "atelier",
      "parchment",
      "obsidian",
    ]);
    expect(THEMES).toHaveLength(8);
    expect(THEMES.map(({ label }) => label)).toEqual([
      "Tokyo Night",
      "Rosé Pine",
      "Light",
      "Gallery",
      "White Cube",
      "Atelier",
      "Parchment",
      "Obsidian",
    ]);
    expect(THEMES.map(({ scheme }) => scheme)).toEqual([
      "dark",
      "dark",
      "light",
      "dark",
      "light",
      "dark",
      "light",
      "dark",
    ]);
    for (const theme of THEMES) {
      expect(theme.swatches).toEqual([
        PALETTES[theme.id].colors.background,
        PALETTES[theme.id].colors.card,
        PALETTES[theme.id].colors.primary,
      ]);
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

  it("uses the specified palette colors", () => {
    expect(PALETTES["tokyo-night"].colors.background).toBe("#1a1b26");
    expect(PALETTES["tokyo-night"].colors.primary).toBe("#7aa2f7");
    expect(PALETTES["rose-pine"].colors.primary).toBe("#ebbcba");
    expect(PALETTES.light.colors.primary).toBe("#4f46e5");
    for (const id of ["tokyo-night", "rose-pine", "light"] as const) {
      expect(PALETTES[id].charts).toEqual(expectedCharts[id]);
    }
  });

  it("exports the specified typography", () => {
    expect(TYPOGRAPHY).toEqual({
      radius: "0.625rem",
      fontSans: '"Plus Jakarta Sans", ui-sans-serif, system-ui, sans-serif',
      fontMono: '"JetBrains Mono", ui-monospace, SFMono-Regular, monospace',
      fontSerif: '"Newsreader", "Iowan Old Style", Georgia, serif',
    });
  });

  it("meets WCAG AA for the specified text and surface pairs", () => {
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

import { ART_ATTACK_PALETTES, ART_ATTACK_THEME_IDS } from "./palettes/art-attack.js";
import { BASE_PALETTES, BASE_THEME_IDS } from "./palettes/base.js";
import {
  CHART_TOKENS,
  SEMANTIC_TOKENS,
  SYNTAX_TOKENS,
  TYPOGRAPHY,
  type ChartPalette,
  type ChartToken,
  type ColorScheme,
  type SemanticToken,
  type SyntaxTokenName,
  type ThemeGroup,
  type ThemePaletteRecord,
} from "./palettes/types.js";

export {
  CHART_TOKENS,
  SEMANTIC_TOKENS,
  SYNTAX_TOKENS,
  TYPOGRAPHY,
  type ChartPalette,
  type ChartToken,
  type ColorScheme,
  type SemanticToken,
  type SyntaxTokenName,
  type ThemeGroup,
};

export const THEME_IDS = [
  ...BASE_THEME_IDS,
  ...ART_ATTACK_THEME_IDS,
] as const;

export type ThemeId = (typeof THEME_IDS)[number];
export type ThemePreference = ThemeId | "system";

export interface ThemePalette extends ThemePaletteRecord<ThemeId> {
  readonly id: ThemeId;
}

export interface ThemeMeta {
  readonly id: ThemeId;
  readonly label: string;
  readonly description?: string;
  readonly scheme: ColorScheme;
  readonly group: ThemeGroup;
  readonly swatches: readonly [string, string, string];
}

export const PALETTES: Readonly<Record<ThemeId, ThemePalette>> = {
  ...BASE_PALETTES,
  ...ART_ATTACK_PALETTES,
};

export const THEMES: readonly ThemeMeta[] = THEME_IDS.map((id) => {
  const palette = PALETTES[id];
  return {
    id: palette.id,
    label: palette.label,
    ...(palette.description !== undefined ? { description: palette.description } : {}),
    scheme: palette.scheme,
    group: palette.group ?? "core",
    swatches: [palette.colors.background, palette.colors.card, palette.colors.primary] as const,
  };
});

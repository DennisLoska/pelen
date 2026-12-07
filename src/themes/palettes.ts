import { BASE_PALETTES, BASE_THEME_IDS } from "./palettes/base.js";
import { OMARCHY_PALETTES, OMARCHY_THEME_IDS } from "./palettes/omarchy.js";
import type {
  ThemeMeta as GenericThemeMeta,
  ThemePalette as GenericThemePalette,
} from "./tokens.js";

export { CHART_TOKENS, SEMANTIC_TOKENS, TYPOGRAPHY } from "./tokens.js";
export type {
  ChartPalette,
  ChartToken,
  ColorScheme,
  SemanticToken,
  ThemeGroup,
} from "./tokens.js";

export const THEME_IDS = [...BASE_THEME_IDS, ...OMARCHY_THEME_IDS] as const;

export type ThemeId = (typeof THEME_IDS)[number];
export type ThemePreference = ThemeId | "system";
export type ThemePalette<Id extends string = ThemeId> = GenericThemePalette<Id>;
export type ThemeMeta<Id extends string = ThemeId> = GenericThemeMeta<Id>;

export const PALETTES: Readonly<Record<ThemeId, ThemePalette>> = {
  ...BASE_PALETTES,
  ...OMARCHY_PALETTES,
};

export const THEMES: readonly ThemeMeta[] = THEME_IDS.map((id) => {
  const palette = PALETTES[id];
  return {
    id: palette.id,
    label: palette.label,
    scheme: palette.scheme,
    ...(palette.group !== undefined ? { group: palette.group } : {}),
    swatches: [palette.colors.background, palette.colors.card, palette.colors.primary] as const,
  };
});

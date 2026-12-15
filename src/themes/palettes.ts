import { ART_ATTACK_PALETTES, ART_ATTACK_THEME_IDS } from "./palettes/art-attack.js";
import { BASE_PALETTES, BASE_THEME_IDS } from "./palettes/base.js";
import { LOTHENDIL_PALETTES, LOTHENDIL_THEME_IDS } from "./palettes/lothendil.js";
import { OMARCHY_PALETTES, OMARCHY_THEME_IDS } from "./palettes/omarchy.js";
import type {
  ThemeMeta as GenericThemeMeta,
  ThemePalette as GenericThemePalette,
} from "./tokens.js";

export { CHART_TOKENS, SEMANTIC_TOKENS, SYNTAX_TOKENS, TYPOGRAPHY } from "./tokens.js";
export type {
  ChartPalette,
  ChartToken,
  ColorScheme,
  SemanticToken,
  SyntaxPalette,
  SyntaxTokenName,
  ThemeGroup,
} from "./tokens.js";

/** Ids of all 20 built-in Themes: core first, then Omarchy, then editorial. */
export const THEME_IDS = [
  ...BASE_THEME_IDS,
  ...OMARCHY_THEME_IDS,
  ...ART_ATTACK_THEME_IDS,
  ...LOTHENDIL_THEME_IDS,
] as const;

/** Id of one built-in Theme. */
export type ThemeId = (typeof THEME_IDS)[number];
/** Theme Preference: a built-in Theme id, or `"system"` to follow the OS color scheme. */
export type ThemePreference = ThemeId | "system";
/**
 * Full definition of a built-in Theme: metadata, Semantic and Chart Token values, and optional Syntax Token overrides.
 *
 * @typeParam Id - Theme id type.
 */
export type ThemePalette<Id extends string = ThemeId> = GenericThemePalette<Id>;
/**
 * Lightweight metadata for a built-in Theme, for pickers and previews.
 *
 * @typeParam Id - Theme id type.
 */
export type ThemeMeta<Id extends string = ThemeId> = GenericThemeMeta<Id>;

/** Full palette of every built-in Theme, keyed by Theme id. */
export const PALETTES: Readonly<Record<ThemeId, ThemePalette>> = {
  ...BASE_PALETTES,
  ...OMARCHY_PALETTES,
  ...ART_ATTACK_PALETTES,
  ...LOTHENDIL_PALETTES,
};

/** Metadata for every built-in Theme, in {@link THEME_IDS} order. */
export const THEMES: readonly ThemeMeta[] = THEME_IDS.map((id) => {
  const palette = PALETTES[id];
  return {
    id: palette.id,
    label: palette.label,
    ...(palette.description !== undefined ? { description: palette.description } : {}),
    scheme: palette.scheme,
    ...(palette.group !== undefined ? { group: palette.group } : {}),
    swatches: [palette.colors.background, palette.colors.card, palette.colors.primary] as const,
  };
});

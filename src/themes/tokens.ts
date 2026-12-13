/** Color scheme a Theme targets, applied as the document's CSS `color-scheme`. */
export type ColorScheme = "dark" | "light";

/** Theme Group a built-in Theme belongs to, used to group Themes in pickers. */
export type ThemeGroup = "core" | "omarchy" | "editorial";

/**
 * Names of every Semantic Token, in the order the stylesheets emit them.
 *
 * Each name becomes a CSS custom property (`--background`, `--primary`, …) and, through
 * `@pelen/kit/themes/tailwind.css`, a Tailwind v4 color utility (`bg-background`, `text-primary`).
 */
export const SEMANTIC_TOKENS = [
  "background",
  "foreground",
  "surface",
  "card",
  "card-foreground",
  "popover",
  "popover-foreground",
  "primary",
  "primary-foreground",
  "secondary",
  "secondary-foreground",
  "muted",
  "muted-foreground",
  "accent",
  "accent-foreground",
  "destructive",
  "destructive-foreground",
  "border",
  "input",
  "ring",
  "success",
  "success-foreground",
  "warning",
  "warning-foreground",
  "info",
  "info-foreground",
] as const;

/** Name of one Semantic Token, without the leading `--`. */
export type SemanticToken = (typeof SEMANTIC_TOKENS)[number];

/** Names of the eight Chart Tokens (`--chart-0` through `--chart-7`) for categorical series. */
export const CHART_TOKENS = [
  "chart-0",
  "chart-1",
  "chart-2",
  "chart-3",
  "chart-4",
  "chart-5",
  "chart-6",
  "chart-7",
] as const;

/** Name of one Chart Token, without the leading `--`. */
export type ChartToken = (typeof CHART_TOKENS)[number];

/** Eight colors assigned in order to the Chart Tokens `--chart-0` through `--chart-7`. */
export type ChartPalette = readonly [
  string,
  string,
  string,
  string,
  string,
  string,
  string,
  string,
];

/** Names of every Syntax Token, emitted as `--syn-*` CSS custom properties for code highlighting. */
export const SYNTAX_TOKENS = [
  "bg",
  "fg",
  "comment",
  "keyword",
  "string",
  "number",
  "function",
  "type",
  "operator",
  "punctuation",
  "tag",
  "attr",
  "diff-add",
  "diff-del",
] as const;

/** Name of one Syntax Token, without the `--syn-` prefix. */
export type SyntaxTokenName = (typeof SYNTAX_TOKENS)[number];

/** Color value for every Syntax Token of a Theme. */
export type SyntaxPalette = Readonly<Record<SyntaxTokenName, string>>;

/**
 * Full definition of a Theme: metadata, Semantic and Chart Token values, and optional Syntax Token overrides.
 *
 * @typeParam Id - Theme id type.
 */
export interface ThemePalette<Id extends string = string> {
  /** Theme id, used as the `data-theme` attribute value. */
  readonly id: Id;
  /** Human-readable Theme name. */
  readonly label: string;
  /** Short description of the Theme's look, when provided. */
  readonly description?: string;
  /** Color scheme the Theme targets. */
  readonly scheme: ColorScheme;
  /** Theme Group the Theme belongs to, when assigned. */
  readonly group?: ThemeGroup;
  /** Border radius emitted as `--radius`; when omitted the stylesheets use `TYPOGRAPHY.radius`. */
  readonly radius?: string;
  /** Color value for every Semantic Token. */
  readonly colors: Readonly<Record<SemanticToken, string>>;
  /** Colors for the Chart Tokens `--chart-0` through `--chart-7`, in order. */
  readonly charts: ChartPalette;
  /** Syntax Token overrides; missing tokens are derived from `colors` and `charts`. */
  readonly syntax?: Partial<SyntaxPalette>;
}

/**
 * Lightweight Theme metadata for rendering pickers and previews.
 *
 * @typeParam Id - Theme id type.
 */
export interface ThemeMeta<Id extends string = string> {
  /** Theme id, used as the `data-theme` attribute value. */
  readonly id: Id;
  /** Human-readable Theme name. */
  readonly label: string;
  /** Short description of the Theme's look, when provided. */
  readonly description?: string;
  /** Color scheme the Theme targets. */
  readonly scheme: ColorScheme;
  /** Theme Group the Theme belongs to, when assigned. */
  readonly group?: ThemeGroup;
  /** Preview colors: the `background`, `card` and `primary` Semantic Token values. */
  readonly swatches: readonly [string, string, string];
}

/**
 * Shared default border radius and font stacks used by every Theme.
 *
 * `radius` is the fallback `--radius` for Themes without their own `radius`.
 */
export const TYPOGRAPHY = {
  radius: "0.625rem",
  fontSans: '"Plus Jakarta Sans", ui-sans-serif, system-ui, sans-serif',
  fontMono: '"JetBrains Mono", ui-monospace, SFMono-Regular, monospace',
  fontSerif: '"Newsreader", "Iowan Old Style", Georgia, serif',
} as const;

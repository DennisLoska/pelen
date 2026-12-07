export type ColorScheme = "dark" | "light";
export type ThemeGroup = "core" | "omarchy" | "editorial";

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

export type SemanticToken = (typeof SEMANTIC_TOKENS)[number];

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

export type ChartToken = (typeof CHART_TOKENS)[number];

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

export type SyntaxTokenName = (typeof SYNTAX_TOKENS)[number];

export type SyntaxPalette = Readonly<Record<SyntaxTokenName, string>>;

export interface ThemePalette<Id extends string = string> {
  readonly id: Id;
  readonly label: string;
  readonly description?: string;
  readonly scheme: ColorScheme;
  readonly group?: ThemeGroup;
  readonly radius?: string;
  readonly colors: Readonly<Record<SemanticToken, string>>;
  readonly charts: ChartPalette;
  readonly syntax?: Partial<SyntaxPalette>;
}

export interface ThemeMeta<Id extends string = string> {
  readonly id: Id;
  readonly label: string;
  readonly description?: string;
  readonly scheme: ColorScheme;
  readonly group?: ThemeGroup;
  readonly swatches: readonly [string, string, string];
}

export const TYPOGRAPHY = {
  radius: "0.625rem",
  fontSans: '"Plus Jakarta Sans", ui-sans-serif, system-ui, sans-serif',
  fontMono: '"JetBrains Mono", ui-monospace, SFMono-Regular, monospace',
  fontSerif: '"Newsreader", "Iowan Old Style", Georgia, serif',
} as const;

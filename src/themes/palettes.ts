export type ThemeId = "tokyo-night" | "rose-pine" | "light";
export type ThemePreference = ThemeId | "system";
export type ColorScheme = "dark" | "light";

export const THEME_IDS = ["tokyo-night", "rose-pine", "light"] as const satisfies readonly ThemeId[];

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

export interface ThemePalette {
  readonly id: ThemeId;
  readonly label: string;
  readonly scheme: ColorScheme;
  readonly colors: Readonly<Record<SemanticToken, string>>;
  readonly charts: ChartPalette;
}

export interface ThemeMeta {
  readonly id: ThemeId;
  readonly label: string;
  readonly scheme: ColorScheme;
  readonly swatches: readonly [string, string, string];
}

export const TYPOGRAPHY = {
  radius: "0.625rem",
  fontSans: '"Plus Jakarta Sans", ui-sans-serif, system-ui, sans-serif',
  fontMono: '"JetBrains Mono", ui-monospace, SFMono-Regular, monospace',
  fontSerif: '"Newsreader", "Iowan Old Style", Georgia, serif',
} as const;

export const PALETTES: Readonly<Record<ThemeId, ThemePalette>> = {
  "tokyo-night": {
    id: "tokyo-night",
    label: "Tokyo Night",
    scheme: "dark",
    colors: {
      background: "#1a1b26",
      foreground: "#c0caf5",
      surface: "#16161e",
      card: "#24283b",
      "card-foreground": "#c0caf5",
      popover: "#292e42",
      "popover-foreground": "#c0caf5",
      primary: "#7aa2f7",
      "primary-foreground": "#16161e",
      secondary: "#2f3549",
      "secondary-foreground": "#c0caf5",
      muted: "#292e42",
      "muted-foreground": "#a9b1d6",
      accent: "#33467c",
      "accent-foreground": "#c0caf5",
      destructive: "#f7768e",
      "destructive-foreground": "#16161e",
      border: "#3b4261",
      input: "#414868",
      ring: "#7aa2f7",
      success: "#9ece6a",
      "success-foreground": "#16161e",
      warning: "#e0af68",
      "warning-foreground": "#16161e",
      info: "#7dcfff",
      "info-foreground": "#16161e",
    },
    charts: [
      "#7aa2f7",
      "#9ece6a",
      "#e0af68",
      "#bb9af7",
      "#f7768e",
      "#7dcfff",
      "#73daca",
      "#ff9e64",
    ],
  },
  "rose-pine": {
    id: "rose-pine",
    label: "Rosé Pine",
    scheme: "dark",
    colors: {
      background: "#191724",
      foreground: "#e0def4",
      surface: "#1f1d2e",
      card: "#1f1d2e",
      "card-foreground": "#e0def4",
      popover: "#26233a",
      "popover-foreground": "#e0def4",
      primary: "#ebbcba",
      "primary-foreground": "#191724",
      secondary: "#26233a",
      "secondary-foreground": "#e0def4",
      muted: "#26233a",
      "muted-foreground": "#a39ec4",
      accent: "#403d52",
      "accent-foreground": "#e0def4",
      destructive: "#eb6f92",
      "destructive-foreground": "#191724",
      border: "#403d52",
      input: "#524f67",
      ring: "#ebbcba",
      success: "#9ccfd8",
      "success-foreground": "#191724",
      warning: "#f6c177",
      "warning-foreground": "#191724",
      info: "#9ccfd8",
      "info-foreground": "#191724",
    },
    charts: [
      "#ebbcba",
      "#9ccfd8",
      "#f6c177",
      "#c4a7e7",
      "#eb6f92",
      "#31748f",
      "#a6da95",
      "#ea9a97",
    ],
  },
  light: {
    id: "light",
    label: "Light",
    scheme: "light",
    colors: {
      background: "#f8fafc",
      foreground: "#0f172a",
      surface: "#f1f5f9",
      card: "#ffffff",
      "card-foreground": "#0f172a",
      popover: "#ffffff",
      "popover-foreground": "#0f172a",
      primary: "#4f46e5",
      "primary-foreground": "#ffffff",
      secondary: "#e2e8f0",
      "secondary-foreground": "#0f172a",
      muted: "#f1f5f9",
      "muted-foreground": "#475569",
      accent: "#eef2ff",
      "accent-foreground": "#3730a3",
      destructive: "#dc2626",
      "destructive-foreground": "#ffffff",
      border: "#e2e8f0",
      input: "#cbd5e1",
      ring: "#4f46e5",
      success: "#047857",
      "success-foreground": "#ffffff",
      warning: "#b45309",
      "warning-foreground": "#ffffff",
      info: "#0369a1",
      "info-foreground": "#ffffff",
    },
    charts: [
      "#4f46e5",
      "#047857",
      "#d97706",
      "#7c3aed",
      "#e11d48",
      "#0284c7",
      "#65a30d",
      "#db2777",
    ],
  },
};

export const THEMES: readonly ThemeMeta[] = THEME_IDS.map((id) => {
  const palette = PALETTES[id];
  return {
    id: palette.id,
    label: palette.label,
    scheme: palette.scheme,
    swatches: [palette.colors.background, palette.colors.card, palette.colors.primary] as const,
  };
});

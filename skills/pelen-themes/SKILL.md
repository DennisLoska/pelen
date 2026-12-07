---
name: pelen-themes
description: Use when configuring themes, Semantic Tokens, Chart Tokens, Tailwind v4 theme utilities, or FOUC-free dark mode with pelen/themes.
---

# pelen/themes

`pelen/themes` provides 13 built-in themes (3 core + 10 Omarchy palettes: `tokyo-night`, `rose-pine`, `light`, `catppuccin`, `gruvbox`, `kanagawa`, `everforest`, `nord`, `osaka-jade`, `matte-black`, `ristretto`, `catppuccin-latte`, `flexoki-light`), Semantic Tokens, Chart Tokens, Tailwind v4 `@theme` bindings, and a zero-dependency FOUC-free browser runtime.

## When to use

Use this skill when styling an app with `pelen` Semantic Tokens, adding dark/light/system theme switching, preventing first-paint theme flashes, or coloring charts with `--chart-0` through `--chart-7`.

## Install

`pelen/themes` has zero external runtime dependencies and works with SolidJS, React, vanilla HTML, or any Tailwind v4 setup:

```bash
npm install pelen
# or: bun add pelen | pnpm add pelen | yarn add pelen
```

## Core API

Stylesheets (choose one):

```css
/* Plain CSS (no Tailwind required) */
@import "pelen/themes/themes.css";
```

```css
/* Tailwind v4 (includes themes.css and @theme inline token mappings) */
@import "tailwindcss";
@import "pelen/themes/tailwind.css";
```

Pre-paint `<head>` script to avoid FOUC (place before stylesheets or body):

```ts
import { THEME_INLINE_SCRIPT, themeInlineScript } from "pelen/themes";

// Default key ("pelen-theme") and "system" fallback:
const defaultHeadTag = `<script>${THEME_INLINE_SCRIPT}</script>`;

// Custom storage key or legacy migration keys:
const customHeadTag = `<script>${themeInlineScript({
  storageKey: "my-app-theme",
  legacyKeys: ["old-theme-key"],
  defaultPreference: "tokyo-night",
})}</script>`;
```

Runtime API (client entry):

```ts
import {
  CHART_TOKENS,
  PALETTES,
  SEMANTIC_TOKENS,
  THEMES,
  THEME_IDS,
  TYPOGRAPHY,
  getTheme,
  initTheme,
  resolveTheme,
  setTheme,
  subscribeTheme,
} from "pelen/themes";

const dispose = initTheme({
  storageKey: "pelen-theme",
  defaultPreference: "system",
});

const current = getTheme(); // { preference: "system", resolved: "tokyo-night" | "light" }
setTheme("rose-pine"); // persists and updates data-theme, .dark, and color-scheme

const unsubscribe = subscribeTheme((state) => {
  console.log(state.preference, state.resolved);
});

const resolved = resolveTheme("system", true); // "tokyo-night"
```

Built-in themes and tokens:
- `THEME_IDS`: `["tokyo-night", "rose-pine", "light", "catppuccin", "gruvbox", "kanagawa", "everforest", "nord", "osaka-jade", "matte-black", "ristretto", "catppuccin-latte", "flexoki-light"]` (plus `"system"` preference, where dark resolves to `tokyo-night` and light resolves to `light`).
- `THEMES` / `PALETTES`: per-theme metadata (`id`, `label`, `scheme`, optional `group` (`"core"` | `"omarchy"` | `"editorial"`), `swatches`) and full palette definitions (including optional per-theme `group` and `radius` overrides).
- `SEMANTIC_TOKENS`: `--background`, `--foreground`, `--surface`, `--card`, `--card-foreground`, `--popover`, `--popover-foreground`, `--primary`, `--primary-foreground`, `--secondary`, `--secondary-foreground`, `--muted`, `--muted-foreground`, `--accent`, `--accent-foreground`, `--destructive`, `--destructive-foreground`, `--border`, `--input`, `--ring`, `--success`, `--success-foreground`, `--warning`, `--warning-foreground`, `--info`, `--info-foreground`.
- `CHART_TOKENS`: categorical series `--chart-0` through `--chart-7`.
- `TYPOGRAPHY`: `--radius` (`0.625rem`) and font-family stack metadata (`fontSans`, `fontMono`, `fontSerif`).

## Composition rules

- Emit `THEME_INLINE_SCRIPT` (or `themeInlineScript(opts)`) synchronously in `<head>` with the exact same `storageKey`, `legacyKeys`, and `defaultPreference` passed to `initTheme(...)`.
- Call `initTheme()` once at browser startup; in SolidJS apps using `pelen/ui`, `createTheme()` wraps the shared `pelen/themes` runtime automatically.
- Use Semantic Tokens (`bg-background`, `text-foreground`, `border-border`, `bg-card`, `text-muted-foreground`) and `--chart-0`..`--chart-7` so all 13 built-in themes stay high-contrast.
- Dispose the cleanup returned by `initTheme()` and `subscribeTheme()` when tearing down embedded widgets or tests.

## Anti-patterns

- Reading `localStorage.getItem("pelen-theme")` manually inside components instead of using `getTheme()` / `subscribeTheme()` or `createTheme()`.
- Importing both `pelen/themes/themes.css` and `pelen/themes/tailwind.css` redundantly when Tailwind v4 is active (`tailwind.css` already bundles the theme variables).
- Writing raw Tailwind color scales (`bg-slate-900`, `text-zinc-400`) instead of semantic utilities (`bg-card`, `text-muted-foreground`), which breaks light and warm/muted built-in themes (`rose-pine`, `light`, `catppuccin-latte`, `flexoki-light`, etc.).
- Mutating `document.documentElement.dataset.theme` directly without calling `setTheme()`, leaving subscribers and `localStorage` out of sync.

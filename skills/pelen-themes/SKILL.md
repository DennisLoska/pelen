---
name: pelen-themes
description: Use when configuring themes, Semantic Tokens, Chart Tokens, Syntax Tokens, elevation and motion tokens, Tailwind v4 utilities, or FOUC-free dark mode with @pelen/kit/themes.
---

# @pelen/kit/themes

`@pelen/kit/themes` provides 20 built-in themes grouped across 3 core palettes (`tokyo-night`, `rose-pine`, `light`), 10 Omarchy palettes (`catppuccin`, `gruvbox`, `kanagawa`, `everforest`, `nord`, `osaka-jade`, `matte-black`, `ristretto`, `catppuccin-latte`, `flexoki-light`), and 7 editorial palettes (`gallery`, `white-cube`, `atelier`, `parchment`, `obsidian`, `lothendil`, `lothendil-light`), plus Semantic Tokens, Chart Tokens, `--syn-*` Syntax Tokens, elevation/motion tokens, Tailwind v4 `@theme` bindings, and a zero-dependency FOUC-free browser runtime.

## When to use

Use this skill when styling an app with `pelen` Semantic Tokens, adding dark/light/system theme switching across all 20 themes, preventing first-paint theme flashes, coloring charts with `--chart-0` through `--chart-7`, or highlighting code with `--syn-*` tokens.

API reference: `https://pelen.dev/docs/api/themes.md`.

## Install

`@pelen/kit/themes` has zero external runtime dependencies and works with SolidJS, React, vanilla HTML, or any Tailwind v4 setup:

```bash
npm install @pelen/kit
# or: bun add @pelen/kit | pnpm add @pelen/kit | yarn add @pelen/kit
```

## Core API

Stylesheets (choose one):

```css
/* Plain CSS (no Tailwind required) */
@import "@pelen/kit/themes/themes.css";
```

```css
/* Tailwind v4 (includes themes.css and @theme inline token mappings) */
@import "tailwindcss";
@import "@pelen/kit/themes/tailwind.css";
```

Pre-paint `<head>` script to avoid FOUC (place before stylesheets or body):

```ts
import { THEME_INLINE_SCRIPT, themeInlineScript } from "@pelen/kit/themes";

// Default key ("pelen-theme") and "system" fallback (< 800 bytes):
const defaultHeadTag = `<script>${THEME_INLINE_SCRIPT}</script>`;

// Custom storage key or legacy migration keys:
const customHeadTag = `<script>${themeInlineScript({
  storageKey: "my-app-theme",
  legacyKeys: ["old-theme-key"],
  defaultPreference: "gallery",
})}</script>`;
```

Runtime API (client entry):

```ts
import {
  CHART_TOKENS,
  PALETTES,
  SEMANTIC_TOKENS,
  SYNTAX_TOKENS,
  THEMES,
  THEME_IDS,
  TYPOGRAPHY,
  getTheme,
  initTheme,
  normalizeThemeValue,
  resolveTheme,
  setTheme,
  subscribeTheme,
} from "@pelen/kit/themes";

const dispose = initTheme({
  storageKey: "pelen-theme",
  defaultPreference: "system",
});

const current = getTheme(); // { preference: "system", resolved: "matte-black" | "light" }
setTheme("gallery"); // persists and updates data-theme, .dark, and color-scheme

const unsubscribe = subscribeTheme((state) => {
  console.log(state.preference, state.resolved);
});

const resolved = resolveTheme("system", true); // "matte-black"
const migrated = normalizeThemeValue("dark"); // "matte-black"
```

Built-in themes and tokens:
- `THEME_IDS` (20 themes across `ThemeGroup`: `"core"` | `"omarchy"` | `"editorial"`):
  - Core (3): `tokyo-night`, `rose-pine`, `light`
  - Omarchy (10): `catppuccin`, `gruvbox`, `kanagawa`, `everforest`, `nord`, `osaka-jade`, `matte-black`, `ristretto`, `catppuccin-latte`, `flexoki-light`
  - Editorial (7): `gallery`, `white-cube`, `atelier`, `parchment`, `obsidian`, `lothendil`, `lothendil-light`
  - Plus `"system"` preference (dark OS resolves to `matte-black`; light OS resolves to `light`). Legacy `"dark"` values in `localStorage` also resolve to `matte-black`.
- `THEMES` / `PALETTES`: per-theme metadata (`id`, `label`, `description`, `scheme`, `group`, `swatches`) and full palette definitions (including per-theme `radius` and optional `syntax` overrides).
- `SEMANTIC_TOKENS`: `--background`, `--foreground`, `--surface`, `--card`, `--card-foreground`, `--popover`, `--popover-foreground`, `--primary`, `--primary-foreground`, `--secondary`, `--secondary-foreground`, `--muted`, `--muted-foreground`, `--accent`, `--accent-foreground`, `--destructive`, `--destructive-foreground`, `--border`, `--input`, `--ring`, `--success`, `--success-foreground`, `--warning`, `--warning-foreground`, `--info`, `--info-foreground`.
- `CHART_TOKENS`: categorical series `--chart-0` through `--chart-7`.
- `SYNTAX_TOKENS` (`--syn-*`): `--syn-bg`, `--syn-fg`, `--syn-comment`, `--syn-keyword`, `--syn-string`, `--syn-number`, `--syn-function`, `--syn-type`, `--syn-operator`, `--syn-punctuation`, `--syn-tag`, `--syn-attr`, `--syn-diff-add`, `--syn-diff-del`.
- Elevation & motion CSS variables: `--elevation-sm`, `--elevation-md`, `--elevation-lg`, `--shadow-sm`, `--shadow-md`, `--shadow-lg`, `--ease-out-expo`, `--duration-fast` (`120ms`), `--duration-normal` (`200ms`), `--duration-slow` (`320ms`).
- `TYPOGRAPHY`: `radius` (`0.625rem` default, emitted as `--radius`; editorial palettes may override) and font stacks (`fontSans`, `fontMono`, `fontSerif`).

## Composition rules

- Emit `THEME_INLINE_SCRIPT` (or `themeInlineScript(opts)`) synchronously in `<head>` with the exact same `storageKey`, `legacyKeys`, and `defaultPreference` passed to `initTheme(...)`.
- Call `initTheme()` once at browser startup; in SolidJS apps using `@pelen/kit/ui`, `createTheme()` wraps the shared `@pelen/kit/themes` runtime automatically.
- Use Semantic Tokens (`bg-background`, `text-foreground`, `border-border`, `bg-card`, `text-muted-foreground`), `--chart-0`..`--chart-7`, and `--syn-*` so all 20 themes stay high-contrast.
- Dispose the cleanup returned by `initTheme()` and `subscribeTheme()` when tearing down embedded widgets or tests.

## Anti-patterns

- Reading `localStorage.getItem("pelen-theme")` manually inside components instead of using `getTheme()` / `subscribeTheme()` or `createTheme()`.
- Importing both `@pelen/kit/themes/themes.css` and `@pelen/kit/themes/tailwind.css` redundantly when Tailwind v4 is active (`tailwind.css` already imports `themes.css`).
- Writing raw Tailwind color scales (`bg-slate-900`, `text-zinc-400`) instead of semantic utilities (`bg-card`, `text-muted-foreground`), which breaks light and editorial palettes (`light`, `white-cube`, `parchment`, `catppuccin-latte`, `flexoki-light`, `lothendil-light`).
- Mutating `document.documentElement.dataset.theme` directly without calling `setTheme()`, leaving subscribers and `localStorage` out of sync.

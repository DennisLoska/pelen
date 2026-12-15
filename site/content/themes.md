# Themes

`@pelen/kit/themes` ships 20 hand-tuned built-in themes (3 core + 10 Omarchy + 7 editorial palettes) as CSS custom properties, a Tailwind v4 bridge, syntax highlighting tokens (`--syn-*`), and a tiny runtime that keeps the document, `localStorage`, and your components in sync. It has zero dependencies and works with SolidJS, React, or plain HTML.

## Built-in themes

| Id | Scheme | Group | Notes |
| --- | --- | --- | --- |
| `tokyo-night` | dark | core | Cool slate-blue dark palette with indigo accents. |
| `rose-pine` | dark | core | Muted, warm dark palette. |
| `light` | light | core | Clean light theme; `"system"` resolves to it when the OS prefers light. |
| `catppuccin` | dark | omarchy | Soothing pastel dark palette (Mocha). |
| `gruvbox` | dark | omarchy | Warm retro dark palette with amber accents. |
| `kanagawa` | dark | omarchy | Deep indigo dark palette inspired by Katsushika Hokusai. |
| `everforest` | dark | omarchy | Soft green-tinted dark palette designed for low eye strain. |
| `nord` | dark | omarchy | Cool arctic blue-grey dark palette. |
| `osaka-jade` | dark | omarchy | Deep forest-jade dark palette with vivid mint accents. |
| `matte-black` | dark | omarchy | Default dark theme; minimal charcoal-black palette with amber highlights. |
| `ristretto` | dark | omarchy | Espresso-toned warm dark palette with coral accents. |
| `catppuccin-latte` | light | omarchy | Soft pastel light palette (Catppuccin Latte). |
| `flexoki-light` | light | omarchy | Warm ink-on-paper light palette. |
| `gallery` | dark | editorial | Charcoal walls, gilt accent (`oklch` editorial palette). |
| `white-cube` | light | editorial | Bright and neutral museum-grade light palette. |
| `atelier` | dark | editorial | Slate green surfaces with warm terracotta accents. |
| `parchment` | light | editorial | Aged paper background with oxblood ink accents. |
| `obsidian` | dark | editorial | Near-black backdrop with soft violet light accents. |
| `lothendil` | dark | editorial | Deep pine-green surfaces with warm antique gold accents. |
| `lothendil-light` | light | editorial | Warm ivory parchment with deep forest-pine and burnished gold accents. |

A **Theme Preference** is one of the ids above or `"system"`. `"system"` resolves to a **Resolved Theme** of `matte-black` on dark OS and `light` on light OS, and legacy `"dark"` resolves to `matte-black`. `pelen.dev` defaults to `matte-black`, while explicit Theme Preferences take precedence.

## Stylesheets

Pick one:

```css
/* Tailwind v4: includes themes.css and maps every token to a utility */
@import "tailwindcss";
@import "@pelen/kit/themes/tailwind.css";
```

```css
/* Plain CSS, no Tailwind */
@import "@pelen/kit/themes/themes.css";
```

Each theme is scoped by `[data-theme="…"]`, so you can nest themes. The docs site uses this to render component previews across all built-in themes side by side.

## Semantic Tokens

Use semantic utilities (`bg-background`, `text-foreground`, `bg-card`, `border-border`, `text-muted-foreground`, `bg-primary`, `ring-ring`) instead of raw color scales. Every token is a CSS variable:

`--background`, `--foreground`, `--surface`, `--card`, `--card-foreground`, `--popover`, `--popover-foreground`, `--primary`, `--primary-foreground`, `--secondary`, `--secondary-foreground`, `--muted`, `--muted-foreground`, `--accent`, `--accent-foreground`, `--destructive`, `--destructive-foreground`, `--border`, `--input`, `--ring`, `--success`, `--success-foreground`, `--warning`, `--warning-foreground`, `--info`, `--info-foreground`.

## Chart Tokens

Eight categorical series colors, `--chart-0` through `--chart-7`, available as `bg-chart-0` … `bg-chart-7` (and `fill-`, `stroke-`, `text-`) in Tailwind.

```tsx
<svg viewBox="0 0 40 10">
  <rect width="10" height="10" class="fill-chart-0" />
  <rect x="15" width="10" height="10" class="fill-chart-1" />
</svg>
```

## Syntax Tokens

Every built-in theme also emits 14 syntax-highlighting CSS custom properties (`SYNTAX_TOKENS`) consumed by `@pelen/kit/ui`'s `<CodeBlock>` and `<Markdown>` components:

`--syn-bg`, `--syn-fg`, `--syn-comment`, `--syn-keyword`, `--syn-string`, `--syn-number`, `--syn-function`, `--syn-type`, `--syn-operator`, `--syn-punctuation`, `--syn-tag`, `--syn-attr`, `--syn-diff-add`, `--syn-diff-del`.

Because these tokens live on `[data-theme="…"]`, switching themes immediately re-themes every code block and diff with zero JavaScript re-tokenization.

## Pre-paint script

Render `THEME_INLINE_SCRIPT` (under 800 bytes, zero dependencies) synchronously in `<head>` to apply the saved theme before first paint:

```ts
import { THEME_INLINE_SCRIPT, themeInlineScript } from "@pelen/kit/themes";

const headTag = `<script>${THEME_INLINE_SCRIPT}</script>`;

// Custom storage key, legacy keys to migrate from, or a different default:
const customTag = `<script>${themeInlineScript({
  storageKey: "my-app-theme",
  legacyKeys: ["old-theme"],
  defaultPreference: "matte-black",
})}</script>`;
```

Pass the same `storageKey`, `legacyKeys`, and `defaultPreference` options to `initTheme()` so the pre-paint script and runtime agree on both `localStorage` migration and the default theme on first paint.

## Runtime API

```ts
import { getTheme, initTheme, resolveTheme, setTheme, subscribeTheme } from "@pelen/kit/themes";

const dispose = initTheme({ storageKey: "pelen-theme", defaultPreference: "system" });

getTheme(); // { preference: "system", resolved: "matte-black" }
setTheme("gallery"); // persists, sets data-theme, .dark, and color-scheme

const unsubscribe = subscribeTheme(({ preference, resolved }) => {
  console.log(preference, resolved);
});

resolveTheme("system", true); // "matte-black"
```

In SolidJS, `createTheme()` from `@pelen/kit/ui` wraps the same runtime with signals, and `<ThemeSwitcher />` gives users a ready-made picker.

## Metadata

- `THEME_IDS`: `["tokyo-night", "rose-pine", "light", "catppuccin", "gruvbox", "kanagawa", "everforest", "nord", "osaka-jade", "matte-black", "ristretto", "catppuccin-latte", "flexoki-light", "gallery", "white-cube", "atelier", "parchment", "obsidian", "lothendil", "lothendil-light"]`
- `THEMES`: id, label, optional description, scheme, optional `group` (`"core"` | `"omarchy"` | `"editorial"`), and three swatch colors per theme (handy for pickers)
- `PALETTES`: every resolved color, chart palette, optional `syntax` overrides, and optional `group`/`radius` per theme
- `SEMANTIC_TOKENS`, `CHART_TOKENS`, `SYNTAX_TOKENS`: token name lists
- `TYPOGRAPHY`: `--radius` (`0.625rem`) plus the Plus Jakarta Sans, JetBrains Mono, and Newsreader font stacks

## Rules of thumb

- Call `initTheme()` once at startup and dispose it when tearing down embedded widgets.
- Change themes with `setTheme()`, never by mutating `data-theme` directly.
- Do not import both `themes.css` and `tailwind.css`; the Tailwind bridge already includes the variables.

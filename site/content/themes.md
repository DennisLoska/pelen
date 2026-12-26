# Themes

`@pelen/kit/themes` ships 20 built-in themes as zero-dependency CSS custom properties, syntax tokens (`--syn-*`), a Tailwind v4 bridge, and a tiny FOUC-free runtime for SolidJS, React, or plain HTML.

## Stylesheets

Import either the Tailwind v4 bridge or the standalone CSS variables (never both; `tailwind.css` already imports `themes.css`):

```css
/* Tailwind v4: includes themes.css and maps every token to a utility */
@import "tailwindcss";
@import "@pelen/kit/themes/tailwind.css";
```

```css
/* Plain CSS, no Tailwind */
@import "@pelen/kit/themes/themes.css";
```

Every theme is scoped by `[data-theme="..."]`, so you can nest previews of multiple themes on the same page.

## Pre-paint script

Inline `THEME_INLINE_SCRIPT` (under 800 bytes, zero dependencies) in `<head>` to apply the saved theme before first paint and avoid a flash of the wrong palette:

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

Pass the same `storageKey`, `legacyKeys`, and `defaultPreference` options to `initTheme()` so the pre-paint script and runtime agree on `localStorage` migration and the initial default.

## Runtime API

Call `initTheme()` once at startup to keep `data-theme`, `.dark`, `color-scheme`, and `localStorage` synchronized:

```ts
import { getTheme, initTheme, resolveTheme, setTheme, subscribeTheme } from "@pelen/kit/themes";

const dispose = initTheme({ storageKey: "pelen-theme", defaultPreference: "system" });

getTheme(); // { preference: "system", resolved: "matte-black" }
setTheme("gallery"); // persists, sets data-theme, .dark, and color-scheme

const unsubscribe = subscribeTheme(({ preference, resolved }) => {
  console.log(preference, resolved);
});

resolveTheme("system", true); // prefersDark = true -> "matte-black"
```

In SolidJS, `createTheme()` from `@pelen/kit/ui` wraps this runtime with reactive signals, and `<ThemeSwitcher />` provides a ready-made picker.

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
| `white-cube` | light | editorial | Bright, neutral museum-grade light palette. |
| `atelier` | dark | editorial | Slate green surfaces with warm terracotta accents. |
| `parchment` | light | editorial | Aged paper background with oxblood ink accents. |
| `obsidian` | dark | editorial | Near-black backdrop with soft violet light accents. |
| `lothendil` | dark | editorial | Deep pine-green surfaces with warm antique gold accents. |
| `lothendil-light` | light | editorial | Warm ivory parchment with deep forest-pine and burnished gold accents. |

A **Theme Preference** is any id above or `"system"`. `"system"` resolves to `matte-black` on dark OS and `light` on light OS, and legacy `"dark"` resolves to `matte-black`.

## Semantic Tokens

Use semantic utilities (`bg-background`, `text-foreground`, `bg-card`, `border-border`, `text-muted-foreground`, `bg-primary`, `ring-ring`) instead of raw color scales so components adapt across all 20 themes:

| Role | Tokens |
| --- | --- |
| Surfaces & canvas | `--background`, `--foreground`, `--surface`, `--card`, `--card-foreground`, `--popover`, `--popover-foreground` |
| Actions & emphasis | `--primary`, `--primary-foreground`, `--secondary`, `--secondary-foreground`, `--muted`, `--muted-foreground`, `--accent`, `--accent-foreground` |
| Borders & focus | `--border`, `--input`, `--ring` |
| Status & feedback | `--destructive`, `--destructive-foreground`, `--success`, `--success-foreground`, `--warning`, `--warning-foreground`, `--info`, `--info-foreground` |

## Chart Tokens

Eight categorical series colors (`--chart-0` through `--chart-7`) map to `bg-chart-*`, `fill-chart-*`, `stroke-chart-*`, and `text-chart-*` utilities in Tailwind:

```tsx
<svg viewBox="0 0 40 10">
  <rect width="10" height="10" class="fill-chart-0" />
  <rect x="15" width="10" height="10" class="fill-chart-1" />
</svg>
```

## Syntax Tokens

Every built-in theme defines 14 syntax-highlighting CSS custom properties (`SYNTAX_TOKENS`) used by `<CodeBlock>` and `<Markdown>` in `@pelen/kit/ui`. Because they live on `[data-theme="..."]`, switching themes re-colors code blocks and diffs with zero JavaScript re-tokenization:

| Role | Tokens |
| --- | --- |
| Surface & comments | `--syn-bg`, `--syn-fg`, `--syn-comment` |
| Language grammar | `--syn-keyword`, `--syn-function`, `--syn-type`, `--syn-operator`, `--syn-punctuation` |
| Literals & markup | `--syn-string`, `--syn-number`, `--syn-tag`, `--syn-attr` |
| Diffs | `--syn-diff-add`, `--syn-diff-del` |

## Metadata

- `THEME_IDS`: readonly tuple of all 20 built-in theme IDs listed in the table above
- `THEMES`: id, label, optional description, scheme, optional `group` (`"core"` | `"omarchy"` | `"editorial"`), and three preview swatches per theme
- `PALETTES`: resolved colors, chart palette, optional `syntax` overrides, and optional `group`/`radius` per theme
- `SEMANTIC_TOKENS`, `CHART_TOKENS`, `SYNTAX_TOKENS`: exported token name lists
- `TYPOGRAPHY`: `--radius` (`0.625rem`) plus the Plus Jakarta Sans, JetBrains Mono, and Newsreader font stacks

## Rules of thumb

- Call `initTheme()` once at startup and call its returned `dispose()` when tearing down embedded widgets.
- Always change themes through `setTheme()`, never by mutating `data-theme` directly.
- Import either `@pelen/kit/themes/tailwind.css` or `@pelen/kit/themes/themes.css`, not both.

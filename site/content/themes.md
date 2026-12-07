# Themes

`pelen/themes` ships three hand-tuned themes as CSS custom properties, a Tailwind v4 bridge, and a tiny runtime that keeps the document, `localStorage`, and your components in sync. It has zero dependencies and works with SolidJS, React, or plain HTML.

## Built-in themes

| Id | Scheme | Notes |
| --- | --- | --- |
| `tokyo-night` | dark | Default dark theme; `"system"` resolves to it when the OS prefers dark. |
| `rose-pine` | dark | Muted, warm dark palette. |
| `light` | light | Clean light theme; `"system"` resolves to it otherwise. |

The user's choice is a Theme Preference: one of the ids above or `"system"`.

## Stylesheets

Pick one:

```css
/* Tailwind v4: includes themes.css and maps every token to a utility */
@import "tailwindcss";
@import "pelen/themes/tailwind.css";
```

```css
/* Plain CSS, no Tailwind */
@import "pelen/themes/themes.css";
```

Each theme is scoped by `[data-theme="…"]`, so you can nest themes. The docs site uses this to render every component preview in all three themes side by side.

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

## Pre-paint script

Render `THEME_INLINE_SCRIPT` synchronously in `<head>` to apply the saved theme before the first paint:

```ts
import { THEME_INLINE_SCRIPT, themeInlineScript } from "pelen/themes";

const headTag = `<script>${THEME_INLINE_SCRIPT}</script>`;

// Custom storage key, legacy keys to migrate from, or a different default:
const customTag = `<script>${themeInlineScript({
  storageKey: "my-app-theme",
  legacyKeys: ["old-theme"],
  defaultPreference: "tokyo-night",
})}</script>`;
```

Pass the same options to `initTheme()` so the script and the runtime agree.

## Runtime API

```ts
import { getTheme, initTheme, resolveTheme, setTheme, subscribeTheme } from "pelen/themes";

const dispose = initTheme({ storageKey: "pelen-theme", defaultPreference: "system" });

getTheme(); // { preference: "system", resolved: "tokyo-night" }
setTheme("rose-pine"); // persists, sets data-theme, .dark, and color-scheme

const unsubscribe = subscribeTheme(({ preference, resolved }) => {
  console.log(preference, resolved);
});

resolveTheme("system", true); // "tokyo-night"
```

In SolidJS, `createTheme()` from `pelen/ui` wraps the same runtime with signals, and `<ThemeSwitcher />` gives users a ready-made picker.

## Metadata

- `THEME_IDS`: `["tokyo-night", "rose-pine", "light"]`
- `THEMES`: id, label, scheme, and three swatch colors per theme (handy for pickers)
- `PALETTES`: every resolved color per theme
- `SEMANTIC_TOKENS`, `CHART_TOKENS`: token name lists
- `TYPOGRAPHY`: `--radius` (`0.625rem`) plus the Plus Jakarta Sans and JetBrains Mono font stacks

## Rules of thumb

- Call `initTheme()` once at startup and dispose it when tearing down embedded widgets.
- Change themes with `setTheme()`, never by mutating `data-theme` directly.
- Do not import both `themes.css` and `tailwind.css`; the Tailwind bridge already includes the variables.

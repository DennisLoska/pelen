# ADR-0006: Solid UI Dual Distribution and Tailwind v4 `@source` Scanning

## Status

Accepted

## Context

SolidJS transforms JSX differently depending on the consumer's target (client DOM, dev HMR, SSR, hydration). Emitting per-file `.jsx` with plain `tsc` breaks `.js` relative import specifiers, while shipping precompiled utility CSS creates duplicate/conflicting Tailwind utility layers and bloats consumer bundles.

## Decision

Build `pelen/ui` as a bundled dual output via `tsup` (`dist/ui/index.jsx` preserving JSX under the `"solid"` export condition, plus `dist/ui/index.js` DOM-compiled fallback under `"import"`, and `.d.ts` declarations via `tsc`). Ship `dist/ui/tailwind.css` containing `@source "./";` so consumers using Tailwind v4 scan `pelen/ui` directly (`@import "pelen/themes/tailwind.css"; @import "pelen/ui/tailwind.css";`). Every utility class inside `src/ui/` must be written as a static string literal or `cva` variant.

## Considered Options

- **Precompiled standalone UI utility stylesheet:** rejected because it duplicates consumer Tailwind layers, complicates theme overrides, and balloons CSS size.
- **Plain `tsc` per-file JSX emit:** rejected because NodeNext `.js` import specifiers fail to resolve emitted `.jsx` sibling files across bundlers.

## Consequences

- `pelen/ui` requires Tailwind v4 (`@tailwindcss/vite` or `@tailwindcss/postcss`).
- Tailwind v3 or non-Tailwind apps can still adopt `pelen/themes/themes.css`, `pelen/ai`, and `pelen/chat` immediately.
- `scripts/verify-package.mjs` verifies a real SolidJS + Tailwind v4 consumer build resolves `dist/ui/index.jsx` and emits scanned utility classes.

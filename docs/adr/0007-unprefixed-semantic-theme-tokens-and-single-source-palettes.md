# ADR-0007: Unprefixed Semantic Theme Tokens and Single-Source Palettes

## Status

Accepted

## Context

Consuming SolidJS apps (`lothendil/admin`, `art-attack`, `telos`, `transcripts`) already style components with shadcn/Tailwind semantic classes (`bg-background`, `bg-card`, `text-muted-foreground`, `border-border`), while plain-CSS/React/Python apps (`token-tracker`, `brrrr`) consume CSS custom properties under `[data-theme="..."]` including eight categorical chart tokens. Maintaining duplicate hand-edited CSS files across Tailwind and plain CSS drifts quickly.

## Decision

Define all three canonical Themes (`tokyo-night`, `rose-pine`, `light`) once in `src/themes/palettes.ts` using unprefixed, shadcn-compatible Semantic Tokens (`--background`, `--foreground`, `--surface`, `--card`, `--primary`, `--muted`, `--border`, `--success`, `--warning`, `--info`, `--destructive`, `--chart-0`..`--chart-7`, `--radius`, font stacks). Generate both `dist/themes/themes.css` (zero-dependency plain CSS + GitHub Release asset) and `dist/themes/tailwind.css` (Tailwind v4 `@theme inline` bridge + `@custom-variant dark`) from `palettes.ts`, applying both `data-theme` and `.dark` on the target root element with a default `"system"` preference (light ↔ `tokyo-night`).

## Considered Options

- **`--pelen-*` prefixed CSS variables:** rejected because it forces every SolidJS app to rename all semantic utility classes and breaks drop-in compatibility with existing Tailwind/shadcn patterns.
- **Hand-authored CSS separate from TypeScript metadata:** rejected because swatches, contrast tests, docs token tables, and CSS values drift apart.

## Consequences

- Consumers get zero-friction drop-in styling across Tailwind v4, React plain CSS, and Python/HTML templates.
- `pelen` intentionally owns the standard semantic variable names on any element scoped with `data-theme`.
- Unit tests verify WCAG AA contrast ratios and enforce zero drift between `palettes.ts` and generated CSS.

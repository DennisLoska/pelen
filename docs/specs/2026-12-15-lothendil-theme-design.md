# Design Spec: Lothendil Built-in Themes (`lothendil` & `lothendil-light`)

- **Date:** 2026-12-15
- **Status:** Approved (`auto-approve: true` — trigger: `"Make sure to work in a full auto mode"`)
- **Risk Tier:** `T2` (standard)

## Purpose

Port the signature deep pine-green and warm antique-gold design system from `/home/dennis/work/lothendil/global.css` into `@pelen/kit/themes` as first-class built-in Themes so any application built on `@pelen/kit` (SolidJS, React, plain HTML, `site/`, and `demo/`) can adopt both the dark and light Lothendil looks out of the box with zero extra CSS.

## Assumptions (Auto-Approved)

1. **Two paired Theme IDs (`lothendil` and `lothendil-light`):** Every built-in Theme in `@pelen/kit/themes` has a single fixed `ColorScheme` (`"dark"` or `"light"`). Matching the user's request ("dedicated theme with the same name ... this green, dark theme also the light theme") and Pelen's existing dark/light pair convention (`catppuccin` / `catppuccin-latte`), we add `lothendil` (dark) and `lothendil-light` (light).
2. **Source of truth:** `/home/dennis/work/lothendil/global.css` (the live mobile/web app palette — deep abyss-pine `#0e2026` + gold `#edc27f` in dark; warm ivory parchment `#fbf6eb` + deep pine `#143e3d` + burnished gold `#86541a` in light) is canonical over the older charcoal-only `lothendil/landing` and `lothendil/admin` stylesheets.
3. **Theme Group (`"editorial"`):** Both themes belong to the existing `"editorial"` `ThemeGroup` (alongside the 5 Art Attack editorial themes in `src/themes/palettes/art-attack.ts`), keeping the public `ThemeGroup` union (`"core" | "omarchy" | "editorial"`) non-breaking and bringing the built-in catalog from **18** to **20** themes (3 core + 10 Omarchy + 7 editorial).
4. **`--input` token adaptation:** In Lothendil's UniWind app, `--input` represents an input background fill; in Pelen (`src/ui/primitives/{input,textarea,select,checkbox,switch,button}.tsx`), `--input` is used for control borders (`border-input`) and unchecked switch tracks (`bg-input`). Therefore `--input` is set one contrast step beyond `--border` (`#3f555a` in dark, `#cfc4ae` in light) so form controls and outline buttons remain clearly legible.
5. **Default themes unchanged:** `DEFAULT_DARK_THEME_ID` stays `"matte-black"`, `"system"` continues to resolve to `matte-black` / `light`, and `pelen.dev` keeps `matte-black` as its default preference.
6. **Deploy target:** "Merged and deployed" means merging the verified PR into `main` and confirming the automatic Cloudflare Pages production deploy (`.github/workflows/pages.yml`) serves the updated `https://pelen.dev` cleanly (smoke-testing `/themes` and standard routes). Cutting an npm release (`v0.3.1` / `v0.4.0`) is a separate tag-driven process per `pelen-release` and is not mixed into a feature PR.

## Approaches Considered

### Approach 1 (Recommended): Dedicated `src/themes/palettes/lothendil.ts` under `group: "editorial"`

- Add a standalone module `src/themes/palettes/lothendil.ts` exporting `LOTHENDIL_THEME_IDS = ["lothendil", "lothendil-light"] as const`, `LothendilThemeId`, and `LOTHENDIL_PALETTES`.
- Aggregate `LOTHENDIL_THEME_IDS` and `LOTHENDIL_PALETTES` into `THEME_IDS` and `PALETTES` in `src/themes/palettes.ts` (appended after `ART_ATTACK_THEME_IDS`, preserving existing order of all 18 themes).
- Assign `group: "editorial"` to both palettes.
- **Pros:** Clean file isolation mirroring `art-attack.ts`; zero breaking changes to `ThemeGroup` or consumer code; `site/src/routes/themes.tsx` and `<ThemeSwitcher>` automatically pick up both themes via `THEMES` with updated counts (`All (20)`, `Editorial (7)`, `Dark (14)`, `Light (6)`).
- **Cons:** Groups Lothendil with Art Attack's editorial themes rather than giving it its own filter pill.

### Approach 2: Add a new `ThemeGroup` value (e.g. `"lothendil"` or `"studio"`)

- Extend `ThemeGroup` in `src/themes/tokens.ts` and add a new filter button on `site/src/routes/themes.tsx`.
- **Pros:** Gives Lothendil a dedicated filter button.
- **Cons:** Breaks exhaustive switches over `ThemeGroup` in downstream TypeScript consumers; introduces a 2-theme filter pill and a new glossary group category for a single pair.

### Approach 3: Append directly into `src/themes/palettes/art-attack.ts`

- Place `lothendil` and `lothendil-light` inside `art-attack.ts`.
- **Pros:** One fewer file.
- **Cons:** Misleading filename (`art-attack.ts` holding Lothendil's palettes) and conflates two distinct source projects' palette tests.

**Chosen:** Approach 1 (`src/themes/palettes/lothendil.ts`, `group: "editorial"`).

## Architecture & Token Specification (`auto-approved`)

### Module Structure

- **New file:** `src/themes/palettes/lothendil.ts` — pure data module importing only `type { ThemePalette }` from `../tokens.js` (zero runtime dependencies, preserves `src/themes` boundary rule).
- **Updated aggregator:** `src/themes/palettes.ts` — imports and spreads `LOTHENDIL_THEME_IDS` and `LOTHENDIL_PALETTES` into `THEME_IDS` (length 20) and `PALETTES`; updates TSDoc comment to reflect 20 built-in Themes.
- **CSS & Pre-paint generation:** `src/themes/css.ts` and `src/themes/inline-script.ts` derive everything dynamically from `THEME_IDS` and `PALETTES` (inline script grows from 638 to ~664 bytes, comfortably below the 800-byte budget). Rebuilding regenerates `dist/themes/themes.css` and `dist/themes/tailwind.css`.
- **No changes required to:** `src/themes/tokens.ts`, `src/themes/runtime.ts`, `src/themes/defaults.ts`, `src/themes/css.ts`, `src/themes/inline-script.ts`, `src/rpc/schemas-system.ts` (`z.enum(THEME_IDS)` updates automatically), or `src/ui/theme/theme-switcher.tsx` (reads `THEMES` dynamically).

### Palette 1: `lothendil` (Dark)

- **Metadata:** `id: "lothendil"`, `label: "Lothendil"`, `description: "Deep pine green, warm gold"`, `scheme: "dark"`, `group: "editorial"`, `radius: "0.625rem"`
- **Semantic Tokens (mapped faithfully from `lothendil/global.css` dark block):**
  - `background`: `#0e2026` (`rgb(14, 32, 38)`)
  - `foreground`: `#f6eedb` (`rgb(246, 238, 219)`)
  - `surface`: `#122528` (`rgb(18, 37, 40)` — exact Lothendil deep pine step between background and card)
  - `card`: `#162c32` (`rgb(22, 44, 50)`)
  - `card-foreground`: `#f6eedb`
  - `popover`: `#1b343b` (subtle pine elevation above card)
  - `popover-foreground`: `#f6eedb`
  - `primary`: `#edc27f` (`rgb(237, 194, 127)` — Lothendil antique gold)
  - `primary-foreground`: `#122528` (`rgb(18, 37, 40)`)
  - `secondary`: `#20383e` (`rgb(32, 56, 62)`)
  - `secondary-foreground`: `#f6eedb`
  - `muted`: `#20383e` (`rgb(32, 56, 62)`)
  - `muted-foreground`: `#b8c5c3` (`rgb(184, 197, 195)`)
  - `accent`: `#284046` (`rgb(40, 64, 70)`)
  - `accent-foreground`: `#f6eedb`
  - `destructive`: `#f47974` (`rgb(244, 121, 116)`)
  - `destructive-foreground`: `#14110c` (`rgb(20, 17, 12)`)
  - `border`: `#334549` (`rgb(51, 69, 73)`)
  - `input`: `#3f555a` (one step brighter than border for legible control borders & switch tracks)
  - `ring`: `#edc27f`
  - `success`: `#7ac49a` (botanical pine-emerald)
  - `success-foreground`: `#122528`
  - `warning`: `#f6ce70` (`rgb(246, 206, 112)` — Lothendil `--climb` amber gold)
  - `warning-foreground`: `#122528`
  - `info`: `#84c4db` (`rgb(132, 196, 219)` — Lothendil `--water` glacial blue)
  - `info-foreground`: `#122528`
- **Chart Tokens:** `["#edc27f", "#7ac49a", "#f6ce70", "#c9a8e6", "#f47974", "#84c4db", "#6cc7be", "#e8a88a"]`
- **Syntax Tokens:** Derived cleanly via `resolveSyntaxTokens()` (all 13 non-bg tokens verified `>= 5.93:1` against `#122528`).
- **Contrast verification:** All 12 WCAG AA semantic pairs `>= 6.96:1` (requirement `>= 4.5`); `primary` on `background` is `10.07:1` (requirement `>= 3.0`).

### Palette 2: `lothendil-light` (Light)

- **Metadata:** `id: "lothendil-light"`, `label: "Lothendil Light"`, `description: "Warm parchment, pine & gold"`, `scheme: "light"`, `group: "editorial"`, `radius: "0.625rem"`
- **Semantic Tokens (mapped faithfully from `lothendil/global.css` light block):**
  - `background`: `#fbf6eb` (`rgb(251, 246, 235)` — warm ivory parchment)
  - `foreground`: `#172f30` (`rgb(23, 47, 48)` — deep pine ink)
  - `surface`: `#f2e9d6` (warm vellum surface between background and secondary)
  - `card`: `#f5eddc` (`rgb(245, 237, 220)`)
  - `card-foreground`: `#172f30`
  - `popover`: `#fbf6eb` (`rgb(251, 246, 235)`)
  - `popover-foreground`: `#172f30`
  - `primary`: `#143e3d` (`rgb(20, 62, 61)` — Lothendil deep forest pine)
  - `primary-foreground`: `#fbf6eb` (`rgb(251, 246, 235)`)
  - `secondary`: `#eee5d3` (`rgb(238, 229, 211)`)
  - `secondary-foreground`: `#172f30`
  - `muted`: `#eee5d3` (`rgb(238, 229, 211)`)
  - `muted-foreground`: `#566560` (`rgb(86, 101, 96)` — exact Lothendil sage-pine)
  - `accent`: `#e9deca` (`rgb(233, 222, 202)`)
  - `accent-foreground`: `#172f30`
  - `destructive`: `#a82a2a` (`rgb(168, 42, 42)`)
  - `destructive-foreground`: `#fcf9f2` (`rgb(252, 249, 242)`)
  - `border`: `#dcd4c3` (`rgb(220, 212, 195)`)
  - `input`: `#cfc4ae` (one step darker than border for legible control borders & switch tracks)
  - `ring`: `#143e3d`
  - `success`: `#1f6a4f` (deep pine-botanical green)
  - `success-foreground`: `#fcf9f2`
  - `warning`: `#86541a` (`rgb(134, 84, 26)` — Lothendil `--link` burnished bronze-gold)
  - `warning-foreground`: `#fcf9f2`
  - `info`: `#30637c` (`rgb(48, 99, 124)` — Lothendil `--water` lake teal)
  - `info-foreground`: `#fcf9f2`
- **Chart Tokens:** `["#143e3d", "#86541a", "#1f6a4f", "#6d458a", "#a82a2a", "#30637c", "#234c59", "#9a4e2a"]`
- **Syntax Tokens:** Derived cleanly via `resolveSyntaxTokens()` (all 13 non-bg tokens verified `>= 5.08:1` against `#f2e9d6`).
- **Contrast verification:** All 12 WCAG AA semantic pairs `>= 4.90:1` (requirement `>= 4.5`); `primary` on `background` is `10.91:1` (requirement `>= 3.0`).

## Synchronized Surfaces (`auto-approved`)

Because `npm run docs:check`, `npm run verify:package`, `npm run test`, and `AGENTS.md` Rule 6 enforce strict cross-repo synchronization of theme IDs and counts:

1. **Core library:** `src/themes/palettes/lothendil.ts`, `src/themes/palettes.ts`, regenerated `dist/themes/{themes,tailwind}.css`, regenerated `src/skills/data.ts`.
2. **Package verification & site build scripts:**
   - `scripts/verify-package.mjs` (update `THEMES.length !== 20` checks)
   - `scripts/lib/site-docs.mjs` (update `"20 themes"` llms header copy)
3. **Tests:**
   - `tests/themes/palettes.test.ts` (20 themes, exact IDs, Lothendil signature checks)
   - `tests/themes/editorial-themes.test.ts` (7 editorial IDs including `lothendil` and `lothendil-light`, radii/schemes/inline-script/syntax/contrast assertions)
   - `tests/themes/css.test.ts` (`THEME_IDS.length === 20`)
   - `tests/themes/runtime.dom.test.ts` (verify `lothendil` dark class and `lothendil-light` light class resolution)
   - `tests/public-api.test.ts` (`THEME_IDS` length 20, includes `lothendil` & `lothendil-light`)
   - `tests/rpc/trpc-fullstack.test.ts` (verify `ThemeIdSchema` accepts `lothendil` and `lothendil-light`)
   - `tests/skills/skills.test.ts` (update 18 -> 20 count assertions)
   - `tests/site/site-docs.test.ts` (update `"20 built-in themes"` assertion)
   - `tests/docs-sync/claims.test.ts` (verify fixture/claim expectations if coupled to live count)
4. **Docs, Skills, Glossary, Site, Demo:**
   - `GLOSSARY.md` (update 18 -> 20 themes, 5 -> 7 editorial with `lothendil`, `lothendil-light`)
   - `AGENTS.md` (update 18 -> 20 built-in palettes, 5 -> 7 editorial)
   - `README.md` (update 18 -> 20 built-in themes and `themes.css` table row)
   - `skills/pelen-themes/SKILL.md` and `skills/pelen/SKILL.md` (update 18 -> 20, 5 -> 7 editorial, list `lothendil` and `lothendil-light`; regenerate `src/skills/data.ts` via `npm run build`)
   - `site/content/themes.md` (update 18 -> 20, table rows for `lothendil` and `lothendil-light`, `THEME_IDS` list)
   - `site/content/index.md`, `site/content/getting-started.md`, `site/content/components.md` (update 18 -> 20)
   - `site/src/routes/home.tsx`, `site/src/registry/demo-data.ts` (update 18 -> 20)
   - `demo/README.md` (update 18 -> 20 built-in themes)

## Testing & Verification Plan (`auto-approved`)

1. **Automated gates:**
   - `npm run build`
   - `npm run build:check-themes`
   - `npm run typecheck`
   - `npm run lint`
   - `npm run guard`
   - `npm run test` (Node + jsdom/Solid suites, including WCAG AA contrast & syntax contrast & inline-script `< 800` byte checks)
   - `npm run docs:coverage`
   - `npm run docs:check`
   - `npm run site:build`
   - `npm run verify:package`
2. **Live Visual Verification in Demo App (`AGENTS.md` Rule 9 + user request):**
   - Start the Pelenloth demo app (`npm run demo` in Offline Mode).
   - Switch to `lothendil` (dark) and `lothendil-light` (light) in `<ThemeSwitcher>`.
   - Capture screenshots of both themes across key surfaces (Overview/Tasks, AI Chat sidebar, AI Settings, Eval Lab/System) under gitignored `demo/.verify/` and visually inspect the screenshots to verify contrast, green-and-gold visual harmony, form controls (`--input`), borders, badges, and syntax/code blocks.
   - Clean up the demo server process cleanly on verification exit.
   - Include a `## Live verification` section in the PR body.

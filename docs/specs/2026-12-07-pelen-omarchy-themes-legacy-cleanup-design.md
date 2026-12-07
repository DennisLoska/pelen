# Pelen Omarchy Themes, Legacy Brand Cleanup & GitHub Docs Link — Design Spec

**Date:** 2026-12-07
**Branch:** `feat/trpc-zod-themes-cleanup`
**Risk Tier:** `T2` (standard)
**Status:** Approved (Gate 1)

## 1. Purpose & Scope

Remove all legacy v0.1 brand aliases, migration guides, and legacy filesystem fallbacks from the repository and docs, update the GitHub repository sidebar with the live documentation link and current full-stack description, and expand `pelen/themes` with 10 curated Omarchy-inspired palettes built on a modular, data-driven theme architecture designed to merge cleanly with the sibling thread's 5 editorial palettes.

### Explicit Scope Split (Coordinated with Sibling Thread)

- **In scope (this branch):**
  1. Complete legacy v0.1 brand removal across source code, deprecated exports, legacy cooldown cache fallback path, tests, snapshots, package verifier, README, AGENTS.md, docs site, skills, and historical `docs/` (zero remaining legacy-brand matches repository-wide).
  2. GitHub repository sidebar `homepageUrl` (`https://dennisloska.github.io/pelen/`) and updated full-stack description (synchronized with `package.json`).
  3. Modular theme registry (`src/themes/palettes/`) + 10 Omarchy palettes (13 total with `tokyo-night`, `rose-pine`, `light`), optional per-theme `radius` and `group` metadata, dynamic multi-light-theme pre-paint script, scrollable `<ThemeSwitcher>`, filterable `/themes` page, scalable `<ThemeStrip>`, and synchronized docs/skills/glossary.
- **Out of scope (handed off to sibling thread `feat/design-system-polish-icons-rich-chat`):**
  - tRPC v11 + Zod v4 (`pelen/rpc`, `pelen/rpc/server`) end-to-end TypeScript layer (full design blueprint handed off).
  - The 5 editorial themes (`gallery`, `white-cube`, `atelier`, `parchment`, `obsidian`), which will plug into reserved `src/themes/palettes/art-attack.ts` using the shared modular `ThemePalette` contract defined here.

---

## 2. Architecture & Design

### 2.1 Complete Legacy v0.1 Brand & Migration Cleanup

1. **Runtime & Type Surface (`src/ai/`):**
   - `src/ai/index.ts:22-33`: Remove all five deprecated v0.1 runtime/type alias exports, leaving only canonical `pelen`, `PelenError`, `PelenErrorOptions`, `PELEN_VERSION`, and `PELEN_USER_AGENT`.
   - `src/ai/errors.ts:158-162`: Remove the deprecated error class/options aliases.
   - `src/ai/providers/opencode-go.ts:14-16`: Remove the deprecated version/user-agent constant aliases.
   - `src/ai/cooldowns/file.ts:50-56` (and fallback read logic): Remove the legacy v0.1 cache fallback path and one-time fallback read; retain only the canonical `pelen/cooldowns.json` path.
2. **Tests, Snapshots & Package Verification:**
   - Delete `tests/ai/cooldown-legacy.test.ts`.
   - Update `tests/ai/pelen-rename.test.ts` -> rename to `tests/ai/public-exports.test.ts` asserting canonical `pelen`, `PelenError`, `PELEN_VERSION`, and `PELEN_USER_AGENT` exports with no deprecated alias checks.
   - Update `tests/public-api.test.ts` and `tests/__snapshots__/public-api.test.ts.snap` to reflect the clean canonical export set.
   - Update `tests/consumers/basho.test.ts`, `tests/consumers/lothendil.test.ts`, and `tests/consumers/telos.test.ts` to assert `PelenError` directly.
   - Update `tests/skills/skills.test.ts` and `tests/workflows.test.ts` to remove legacy migration assertions and verify zero legacy-brand references remain in docs/README.
   - Update `scripts/verify-package.mjs` to remove deprecated alias and legacy cooldown checks.
3. **Docs, Skills & Generated Data:**
   - Remove legacy migration sections and rename tables from `README.md`, `AGENTS.md`, `site/content/ai.md`, `site/content/skills.md`, `skills/pelen/SKILL.md`, and `skills/pelen-ai/SKILL.md`.
   - Regenerate `src/skills/data.ts` via `npm run skills:write`.
4. **Historical Docs (`docs/`):**
   - Rename `docs/adr/0001-*.md`, `docs/specs/2026-12-04-*.md`, and `docs/plans/2026-12-04-*.md` files that carry the legacy v0.1 package name to `pelen`-named equivalents (`0001-pelen-owned-types-and-protocol-adapters.md`, `2026-12-04-pelen-ai-sdk-design.md`, `2026-12-04-pelen-ai-sdk.md`).
   - Scrub remaining legacy v0.1 brand mentions across `docs/adr/*`, `docs/specs/*`, and `docs/plans/*` while preserving architectural rationale.
5. **Verification Invariant:** Case-insensitive repository grep for the legacy v0.1 brand name returns 0 matches across all tracked files.

---

### 2.2 Modular Omarchy-Inspired Theme System (13 Themes: 10 Dark, 3 Light)

#### Curated Theme Lineup

| `ThemeId` | Label | Scheme | Group | Signature (Bg / Fg / Primary) |
| --- | --- | --- | --- | --- |
| `tokyo-night` *(existing)* | Tokyo Night | `dark` | `core` | `#1a1b26` / `#c0caf5` / `#7aa2f7` (`system` dark default) |
| `rose-pine` *(existing)* | Rosé Pine | `dark` | `core` | `#191724` / `#e0def4` / `#ebbcba` |
| `catppuccin` *(new)* | Catppuccin | `dark` | `omarchy` | Mocha: `#1e1e2e` / `#cdd6f4` / `#89b4fa` |
| `gruvbox` *(new)* | Gruvbox | `dark` | `omarchy` | Warm retro: `#282828` / `#ebdbb2` / `#d79921` |
| `kanagawa` *(new)* | Kanagawa | `dark` | `omarchy` | Sumi ink wave: `#1f1f28` / `#dcd7ba` / `#7e9cd8` |
| `everforest` *(new)* | Everforest | `dark` | `omarchy` | Organic forest: `#2d353b` / `#d3c6aa` / `#a7c080` |
| `nord` *(new)* | Nord | `dark` | `omarchy` | Arctic frost: `#2e3440` / `#eceff4` / `#88c0d0` |
| `osaka-jade` *(new)* | Osaka Jade | `dark` | `omarchy` | Emerald ink: `#111c18` / `#d6e2d5` / `#2dd5b7` |
| `matte-black` *(new)* | Matte Black | `dark` | `omarchy` | Carbon + amber: `#121212` / `#eaeaea` / `#e68e0d` |
| `ristretto` *(new)* | Ristretto | `dark` | `omarchy` | Espresso + coral: `#2c2525` / `#e6d9db` / `#f38d70` |
| `light` *(existing)* | Light | `light` | `core` | Clean slate/indigo: `#f8fafc` / `#0f172a` / `#4f46e5` (`system` light default) |
| `catppuccin-latte` *(new)* | Catppuccin Latte | `light` | `omarchy` | Soft pastel light: `#eff1f5` / `#4c4f69` / `#1e66f5` |
| `flexoki-light` *(new)* | Flexoki Light | `light` | `omarchy` | Warm editorial paper: `#fffcf0` / `#100f0f` / `#205ea6` |

#### Modular Palette Architecture (Conflict-Free Seam for Sibling Thread)

- `src/themes/tokens.ts`: Owns `ColorScheme`, `ThemeGroup = "core" | "omarchy" | "editorial"`, `SEMANTIC_TOKENS`, `SemanticToken`, `CHART_TOKENS`, `ChartToken`, `ChartPalette`, `TYPOGRAPHY`, and generic `ThemePalette<Id extends string = string>` (with optional `readonly radius?: string`, `readonly group?: ThemeGroup`) and `ThemeMeta<Id extends string = string>` (with `readonly group?: ThemeGroup`).
- `src/themes/palettes/base.ts`: Defines `BASE_THEME_IDS` (`["tokyo-night", "rose-pine", "light"]`) and `BASE_PALETTES`.
- `src/themes/palettes/omarchy.ts`: Defines `OMARCHY_THEME_IDS` (10 Omarchy IDs) and `OMARCHY_PALETTES`.
- *(Reserved for sibling thread: `src/themes/palettes/art-attack.ts` for `gallery`, `white-cube`, `atelier`, `parchment`, `obsidian` with `group: "editorial"` and custom `radius`.)*
- `src/themes/palettes.ts`: Re-exports token constants/types and aggregates `THEME_IDS`, `ThemeId`, `ThemePreference`, `PALETTES`, and `THEMES` from `base.ts` + `omarchy.ts`. Preserves 100% of existing public exports of `pelen/themes` with zero external imports (`tests/boundaries.test.ts`).

#### Dynamic CSS, Pre-paint Script & UI Wiring

1. **`src/themes/css.ts` (`renderThemesCss`):**
   - Keep `:root, [data-theme="light"]` with `light` tokens + `TYPOGRAPHY` defaults (`--radius`, `--font-sans`, `--font-mono`, `--font-serif`).
   - Emit `[data-theme="<id>"]` blocks dynamically by iterating `THEME_IDS.filter((id) => id !== "light")`.
   - When a palette specifies `palette.radius`, emit `--radius: ${palette.radius};` inside its `[data-theme="<id>"]` block so per-theme radii work automatically (ready for editorial palettes).
   - Keep `@media (prefers-color-scheme: dark) { :root:not([data-theme]) { ...tokyo-night... } }`.
   - Regenerate `dist/themes/themes.css` and `dist/themes/tailwind.css` via `scripts/build-themes.mjs`.
2. **`src/themes/inline-script.ts` (`themeInlineScript` / `THEME_INLINE_SCRIPT`):**
   - Partition `THEME_IDS` dynamically into `lightIds` (`PALETTES[id].scheme === "light"`) and `darkIds` (`PALETTES[id].scheme === "dark"`).
   - Emit `t="${[...lightIds, ...darkIds, "system"].join(" ")}".split(" ")` and compute `var x=t.slice(${lightIds.length}).indexOf(v)>=0;`.
   - Guarantees ALL light themes (`light`, `catppuccin-latte`, `flexoki-light`, and future editorial light themes) clear `.dark` and set `colorScheme = "light"`, while ALL dark themes add `.dark` and set `colorScheme = "dark"`.
   - Budget: `< 800` bytes (current 13 themes are ~560 bytes, leaving comfortable headroom for the sibling thread's 5 additional themes).
3. **`src/themes/runtime.ts`:**
   - Continues using `PALETTES[resolved].scheme === "dark"` for `.dark` class and `colorScheme`, and `THEME_IDS` for validation; `"system"` still resolves to `"tokyo-night"` (dark) or `"light"` (light); legacy `"dark"` normalizes to `"tokyo-night"`.
4. **`src/ui/theme/theme-switcher.tsx`:**
   - Fix icon check to `PALETTES[theme.resolved()].scheme === "light"` (so all light themes display the Sun icon, all dark themes display the Moon icon, and `system` shows Monitor).
   - Add bounded scroll containers (`max-h-80 overflow-y-auto` in desktop Popover, `max-h-[60vh] overflow-y-auto` in mobile Sheet) while preserving single `role="radiogroup"` keyboard navigation across all options.
5. **Docs Site (`site/`):**
   - `site/src/routes/themes.tsx`: Render all `THEMES` in a responsive grid (`sm:grid-cols-2 lg:grid-cols-3`) with `All` / `Dark` / `Light` filter controls, scheme/group badges, 3-dot swatches, and live computed token table.
   - `site/src/docs/theme-strip.tsx`: Default to `FEATURED_THEMES = ["tokyo-night", "rose-pine", "light"]` for fast component page rendering, plus an interactive toggle ("All themes" / featured) so visitors can preview any component across all registered themes.
   - `site/src/routes/component-page.tsx`, `site/content/themes.md`, `site/content/components.md`, `site/content/components.json`, `site/content/index.md`: Update copy from "three themes" to reflect the Omarchy theme gallery dynamically.
6. **Skills & Package Verification:**
   - Update `skills/pelen-themes/SKILL.md` and `skills/pelen/SKILL.md` (regenerate `src/skills/data.ts` with `npm run skills:write`).
   - Update `scripts/verify-package.mjs` to check `THEMES.length >= 13` and validate CSS selectors dynamically against `THEMES`.
   - Update `tests/themes/palettes.test.ts` to verify WCAG AA (`>= 4.5:1`) contrast across all 12 foreground/surface pairs for every theme in `THEME_IDS`, plus dynamic count (`THEME_IDS.length >= 13`) to avoid brittle merge conflicts when the sibling thread adds its 5 themes.

---

### 2.3 GitHub Sidebar Docs Link & Description

1. Update `package.json`:
   - `description`: `"Opinionated full-stack TypeScript + SolidJS kit for AI web apps: quota-aware LLM router, Omarchy themes, streaming chat, and UI."`
   - `keywords`: add `"omarchy"`.
2. Update live GitHub repository sidebar via `gh` CLI:
   ```bash
   gh repo edit DennisLoska/pelen \
     --homepage "https://dennisloska.github.io/pelen/" \
     --description "Opinionated full-stack TypeScript + SolidJS kit for AI web apps: quota-aware LLM router, Omarchy themes, streaming chat, and UI."
   ```
3. Verify via `gh repo view DennisLoska/pelen --json homepageUrl,description`.

---

## 3. Invariants, Error Handling & Testing

- **Import boundaries (`tests/boundaries.test.ts`):** `src/themes` keeps zero internal or external imports (`src/themes/tokens.ts` and `src/themes/palettes/*.ts` are all inside `themes`). `src/ai` keeps `openai` as its only runtime dependency.
- **WCAG AA contrast:** Every new Omarchy palette is verified against all 12 token pairs in `tests/themes/palettes.test.ts` (`>= 4.5:1`), tuning muted/status shades where upstream terminal hex values fall short.
- **Pre-paint parity:** `tests/themes/inline-script.dom.test.ts` verifies every single `ThemeId` (dark and light), `"system"`, legacy `"dark"`, and invalid stored values match `resolveTheme()` / `applyTheme()` identically.
- **Verification commands:**
  - Legacy-brand grep returns 0 matches across all tracked files
  - `npm run typecheck`
  - `npm run lint`
  - `npm run test`
  - `npm run build`
  - `npm run verify:package`
  - `npm run site:build`
  - `gh repo view DennisLoska/pelen --json homepageUrl,description`

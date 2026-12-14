# Docs Cleanup, Matte Black Default Dark Theme, and Site Redeploy — Design Spec

> **Status:** Approved (`auto-approve: true` — "Use the `oneshot` skill end-to-end in full auto / full approval mode (`auto-approve: true`). The user has pre-approved every design, plan, spec, ADR, PR creation, CI loop, and merge to `main`.")
> **Date:** 2026-12-13
> **Risk tier:** `T2` (standard)

## 1. Purpose

1. Make **Matte Black** (`matte-black`, charcoal `#121212` background with `#e68e0d` orange primary/ring) the default dark Theme across the `@pelen/kit/themes` runtime, pre-paint script, CSS dark-mode fallback, `<ThemeSwitcher />` System swatch, and `pelen.dev`.
2. Tighten user-facing documentation (`site/content/*.md`, `site/src/` copy, `README.md`, `skills/`) so prose is concise, scannable, and free of `0.1 -> 0.2` migration references.
3. Standardize page headlines (`h1`/`h2`/`h3`), sidebar labels, and browser/static `<title>` tags across `pelen.dev`.
4. Fold in verified quick-win fixes from open documentation polish issues (`#27`, `#28`, `#82`, `#102`, `#133`, `#135`, `#146`, `#147`; `#26` is already resolved).
5. Deploy updated `pelen.dev` automatically via merge to `main` (`.github/workflows/pages.yml`) and verify production health. No `package.json` version bump or npm release.

## 2. Approaches Considered

| Approach | Theme defaults | Page titles | Trade-offs |
|---|---|---|---|
| **A. Minimal edits** | Replace each `"tokyo-night"` literal individually | Derive SPA titles from nav labels + separate static title map | Smallest initial diff, but defaults and SPA/static titles can drift. |
| **B. Shared internal definitions (Chosen)** | One internal `DEFAULT_DARK_THEME_ID = "matte-black"` shared by runtime, pre-paint script, and CSS fallback | One site-owned route-title metadata module consumed by both the SPA (`site/src/app.tsx`) and Node postbuild (`scripts/site-postbuild.mjs` / `scripts/lib/site-docs.mjs`) | Single source of truth for defaults and page titles without expanding the public `@pelen/kit` API surface. |
| **C. New public API + markdown title extraction** | Export `DEFAULT_DARK_THEME_ID` publicly | Parse Markdown H1s at build time to synthesize titles | Adds an unnecessary public API commitment and tighter build coupling. |

**Decision (auto-approved):** **Approach B.** Keep `matte-black` in its existing `omarchy` Theme Group (18 built-in themes unchanged: 3 core + 10 Omarchy + 5 editorial) and feature `["matte-black", "rose-pine", "light"]` in `site/src/docs/theme-strip.tsx`. Include `#135` as a dedicated, test-backed task because all five items were verified against `scripts/lib/api-reference.mjs` and `docs/tsdoc-style.md`.

## 3. Architecture & Design (auto-approved)

### 3.1 Default Dark Theme (`matte-black`)

Introduce an internal `DEFAULT_DARK_THEME_ID: ThemeId = "matte-black"` in `src/themes/palettes.ts` (not exported from `src/themes/index.ts`, avoiding a new public API symbol and doc-coverage requirement).

| Input | Resolved Theme |
|---|---|
| `preference = "system"`, OS prefers dark | `"matte-black"` |
| `preference = "system"`, OS prefers light | `"light"` |
| Stored legacy `"dark"` | `"matte-black"` |
| Stored legacy `"light"` | `"light"` |
| Explicit valid `ThemeId` (including `"tokyo-night"`, `"obsidian"`) | That exact `ThemeId` |
| Missing or invalid stored value | Configured `defaultPreference` (library default `"system"`, site default `"matte-black"`) |

Module changes:
- **`src/themes/runtime.ts`**: Replace hardcoded `"tokyo-night"` in `normalizeThemeValue` (legacy `"dark"` mapping) and `resolveTheme` (`system` + dark OS) with `DEFAULT_DARK_THEME_ID`. Update TSDoc comments and examples to reflect `matte-black` as default dark. Preserve storage precedence, legacy-key migration, media-query listeners, and cross-tab sync.
- **`src/themes/inline-script.ts`**: Interpolate `JSON.stringify(DEFAULT_DARK_THEME_ID)` (safely serialized) into both the legacy `"dark"` mapping and `system`-dark branch of `themeInlineScript`. Keep `THEME_INLINE_SCRIPT` strictly under 800 UTF-8 bytes/chars (currently 592 bytes; replacing `"tokyo-night"` with `"matte-black"` preserves length). Update TSDoc.
- **`src/themes/css.ts` + `src/themes/themes.css`**: Generate the `@media (prefers-color-scheme: dark) { :root:not([data-theme]) }` block from `PALETTES[DEFAULT_DARK_THEME_ID]`. Regenerate `src/themes/themes.css` via `node scripts/build-themes.mjs --write` (verified by `docs:check`).
- **`src/ui/theme/theme-switcher.tsx` & `src/ui/theme/create-theme.ts`**: Resolve the `"System"` option dark swatch via the public `resolveTheme("system", true)` helper from `@pelen/kit/themes` (preserving strict `src/ui` -> `@pelen/kit/themes` import boundary) instead of hardcoding `PALETTES["tokyo-night"]`. Update `createTheme` TSDoc example.
- **`site/src/lib/site-theme.ts` & `site/src/docs/theme-strip.tsx`**:
  - Set `SITE_THEME_OPTIONS = { defaultPreference: "matte-black" } as const`. Because `site/vite.config.ts` injects `themeInlineScript(SITE_THEME_OPTIONS)` into `<!--pelen-prepaint-->` in `site/index.html` and `site/src/main.tsx` calls `initTheme(SITE_THEME_OPTIONS)`, pre-paint HTML and client hydration automatically agree on `matte-black`.
  - Update `FEATURED_THEME_IDS` in `site/src/docs/theme-strip.tsx` to `["matte-black", "rose-pine", "light"]`.
- **`templates/app/` & `demo/`**: Both use `THEME_INLINE_SCRIPT` and `initTheme()` (default `"system"`), so they automatically inherit `matte-black` for dark OS without source edits. If any template file changes, regenerate `src/cli/template.ts` via `npm run template:write`. In `demo/server/tools.ts:8`, replace the stale 3-theme string with dynamic `THEMES.length` (matching line 97).

### 3.2 Shared Site Page Titles & Navigation

Currently `site/src/app.tsx:128-132` computes `document.title` from the raw last URL segment (`getting-started · pelen`, `ai · pelen`, `chat-sidebar · pelen`), while `scripts/lib/site-docs.mjs` leaves static `<title>` tags unchanged on route HTML files.

Create a plain, dependency-free ESM module `site/src/lib/route-titles.ts` (or `.mjs` + `.d.mts` if imported directly from Node `scripts/site-postbuild.mjs` without tsx — **decision: `site/src/lib/route-titles.mjs` + `site/src/lib/route-titles.d.mts`** so both Vite/SolidJS and plain Node `scripts/site-postbuild.mjs` import the exact same file with zero runtime transpilation and zero Solid/Node dependencies):
- Defines `HOME_TITLE = "pelen · Open-source TypeScript kit for AI apps"`, `NOT_FOUND_TITLE = "Not found · pelen"`, and `DOC_PAGE_TITLES` mapping every fixed doc route (`/getting-started` -> `"Getting started"`, `/server` -> `"Server"`, `/runtimes` -> `"Runtimes"`, `/themes` -> `"Themes"`, `/icons` -> `"Icons"`, `/ai` -> `"AI router"`, `/agents` -> `"Agents & tools"`, `/chat` -> `"Chat"`, `/system` -> `"System telemetry"`, `/eval` -> `"Evaluation Lab"`, `/rpc` -> `"RPC (tRPC + Zod)"`, `/testing` -> `"Testing kit"`, `/components` -> `"Components"`, `/skills` -> `"Agent skills"`, `/api` -> `"API reference"`).
- Exports `resolveRouteTitle(path, { components, apiPages })`:
  - `/` -> `HOME_TITLE`
  - Fixed doc route -> `"<Title> · pelen"`
  - `/components/:slug` -> `"<ComponentName> · pelen"` (from `components` registry)
  - `/api/:slug` -> `"<specifier> · API reference · pelen"` (keyed by full `/api/${page.slug}` path so nested entry points like `/api/chat-server` stay distinct)
  - Unknown route -> `NOT_FOUND_TITLE`
- **`site/src/app.tsx`**: Consumes `resolveRouteTitle` for `document.title` and uses the same fixed route titles/labels for sidebar consistency.
- **`scripts/lib/site-docs.mjs` & `scripts/site-postbuild.mjs`**:
  - Extend `rewriteRouteHtml(html, baseUrl, route, options)` with optional `title?: string`.
  - Rewrite `<title>...</title>`, `meta[property="og:title"]`, and `meta[name="twitter:title"]` with HTML-escaped title text BEFORE the `noindex` early return so `404.html` also receives `Not found · pelen` while preserving `noindex` and canonical/og:url removal.
  - `scripts/site-postbuild.mjs` resolves each route's title via `resolveRouteTitle` (and passes `NOT_FOUND_TITLE` for `404.html`) to `writeRouteHtmlFiles` / `rewriteRouteHtml`.

### 3.3 Documentation Cleanup & Migration Removal

1. **Remove `0.1 -> 0.2` migration references** (leaving `CHANGELOG.md` and `docs/adr/` untouched):
   - `README.md:34` — remove "Upgrading from 0.1? See [CHANGELOG.md]".
   - `README.md:215` — remove "the 0.1 migration table" reference while keeping the runtime guide link.
   - `site/content/runtimes.md:242-253` — remove `## Migrating from 0.1` section and Before/After migration table.
   - `skills/pelen/SKILL.md:140` — rewrite anti-pattern bullet to state that Host Entry Points (`/ai/fs`, `/eval/fs`, `/system/native`) hold host-only helpers without mentioning "in 0.2".
   - Retain runtime `localStorage` legacy-key migration notes (`README.md:298`, `site/content/themes.md:81`, `skills/pelen-themes/SKILL.md:48`) — those document runtime storage compatibility, not version upgrades.
2. **Tighten prose and standardize headlines across all 15 `site/content/*.md` files, `site/src/` route copy, `README.md`, and affected `skills/`**:
   - Use concise sentence-case headings (`#`, `##`, `###`) while preserving proper nouns/product names (`SolidJS`, `Tailwind v4`, `Cloudflare Workers`, `Evaluation Lab`, `Chat Protocol v1`, `Hard-Fail Invariant`, `Entry Points`, `Origin Guard`, `Health Endpoint`, `Custom Routes`, `Test Clock`, `Semantic Tokens`, `Chart Tokens`, `Syntax Tokens`, `Custom Parts`) and inline code identifiers where they are the primary subject.
   - Strip filler phrasing, redundant transitions, and long parenthetical qualifiers from headings (moving API names into the opening sentence or body).
   - Preserve every internal `#anchor` link (update inbound links if any heading anchor changes), every checked code snippet, every Entry Point, Chat Event, theme ID/token, known model ID, and numeric claim enforced by `npm run docs:check`.
   - Keep `skills/*/SKILL.md` strictly under 12,000 bytes each; regenerate `src/skills/data.ts` via `npm run skills:write`.

### 3.4 Open Doc Polish Issues Folded In

- **`#26`** (already fixed): Confirmed `README.md:290` states "under 800 bytes". No code change needed; note in PR/report.
- **`#27`**: Update `site/content/getting-started.md:227` (reference the 18 built-in themes, e.g. `matte-black`, `tokyo-night`, `light`, etc.) and `demo/server/tools.ts:8` (describe all `${THEMES.length}` built-in themes).
- **`#28`**: Update `GLOSSARY.md:229` (`### Theme`) from "18 built-in palettes across 3 core themes" to "One of Pelen's 18 built-in themes across 3 core, 10 Omarchy, and 5 editorial options..." (avoiding the rejected synonym "palette" while matching `docs:check`'s `(\d+) (built-in )?(themes|palettes)` rule and preserving all 18 quoted theme IDs).
- **`#82`**: Update `README.md` Features bullets so chat, system, eval, and RPC concisely name both client and `/server` subpaths.
- **`#102`**: In `site/content/rpc.md`, restore `import type { AppRouter } from "../server/router";` in the client snippet and change its fence from `ts continue` to `ts no-check: imports AppRouter from reader's server module` so readers pasting the client module get valid TypeScript. Add a focused test verifying the paired server + client snippet compiles cleanly together.
- **`#133`**: Mention `toolCustomResult` and `CustomPart` alongside `toolMediaResult` / `MediaPart` in `GLOSSARY.md` (`### Defined Tool`) and `skills/pelen/SKILL.md:20`, then regenerate `src/skills/data.ts`.
- **`#135`**: Address all 5 verified items in `scripts/lib/api-reference.mjs` and `docs/tsdoc-style.md` with regression tests in `tests/docs/api-reference.test.ts`:
  1. `scripts/lib/api-reference.mjs:67-68`: add browser-usage / server-bundle caveat linking to `https://pelen.dev/runtimes` on `@pelen/kit/ui`.
  2. `scripts/lib/api-reference.mjs:393-395`: treat Markdown list (`- `, `* `, `+ `, `1. `), table (`|`), and blockquote (`>`) line starts as block prose in `isBlockProse`.
  3. `scripts/lib/api-reference.mjs:401-410`: only treat unwrapped `[label](/api/...)` or `[label](https?://...)` as Markdown links in `defaultCell` so backticked `[a](b)` and `handlers[0](req)` remain code cells.
  4. `scripts/lib/api-reference.mjs:526-540`: escape ATX headings and setext underlines nested inside blockquotes (`>`) and list items in `escapeProse`.
  5. `docs/tsdoc-style.md:129`: list `PelenAssertionError` and `PelenScriptError` (`@pelen/kit/testing`) alongside the other public error classes.
- **`#146`**: Add a dedicated `### Ladder Store` entry in `GLOSSARY.md` defining `AiLadderStore` (`read(ctx)` and `compareAndSet(ctx, input)` for a principal's persisted Route Ladder).
- **`#147`**: Add `aiSettingsLadderEndpoints` (`ladder` and `models` paths derived from an AI Settings endpoint) to `### Endpoint Helpers` in `GLOSSARY.md`.

## 4. Glossary & ADR Decisions

- **Glossary updates (`GLOSSARY.md`)**:
  - `### Theme` (`#28`): replace "palettes" with "themes" while preserving all 18 theme IDs and group breakdown.
  - `### Resolved Theme`: update default dark from `tokyo-night` to `matte-black` (and note legacy `"dark"` -> `matte-black`).
  - `### Defined Tool` (`#133`): mention `toolCustomResult` / `Custom Part`.
  - `### Ladder Store` (`#146`): add entry for `AiLadderStore` (`read`, `compareAndSet`).
  - `### Endpoint Helpers` (`#147`): add `aiSettingsLadderEndpoints`.
- **ADR**: No new ADR needed. This updates a default theme choice, centralizes page titles, and polishes documentation within existing architecture.

## 5. Testing & Verification Strategy

Follow strict TDD (`tester` red step -> `implementer` green step) for every behavioral task:
1. **Themes & CSS (`tests/themes/*`, `tests/ui/*`)**:
   - `runtime.dom.test.ts`, `inline-script.dom.test.ts`, `css.test.ts`, `site-theme.test.tsx`, `theme-switcher.test.tsx`, `theme-strip-toast.test.tsx`: verify `system` + dark -> `matte-black`, legacy `dark` -> `matte-black`, explicit `tokyo-night` / `obsidian` preserved, pre-paint/runtime parity, `< 800` byte script budget, dark `@media` CSS uses `#121212` / `#e68e0d`, System swatch uses `matte-black`, `SITE_THEME_OPTIONS` defaults to `matte-black`, featured strip renders `["matte-black", "rose-pine", "light"]`.
2. **Site Titles & Postbuild (`tests/site/*`)**:
   - Verify `resolveRouteTitle` and `rewriteRouteHtml` across `/`, fixed docs pages, nested API routes (`/api/chat-server`), component routes (`/components/chat-sidebar`), and `404.html` (including HTML escaping, `og:title`/`twitter:title`, `noindex`, canonical removal).
3. **API Reference Renderer (`tests/docs/api-reference.test.ts`)**:
   - Regression tests for all 4 `scripts/lib/api-reference.mjs` fixes (`#135`).
4. **Docs & RPC Snippet (`tests/docs/*`, `tests/skills/*`, `tests/site/*`)**:
   - Verify paired RPC server + client snippet compiles cleanly (`#102`), no v0.1->v0.2 migration headings remain in user docs, skills stay under 12,000 bytes, and all gates pass.
5. **Full Verification Suite**:
   - `npm run build`
   - `npm run typecheck`
   - `npm run lint`
   - `npm run test`
   - `npm run site:build`
   - `npm run docs:coverage`
   - `npm run docs:check`
6. **Production Deploy Verification** (post-merge):
   - Watch `.github/workflows/pages.yml` on `main` via `gh run list --workflow pages.yml --limit 3` until green.
   - Run the smoke test from `.agents/skills/pelen-site-deploy/SKILL.md` against `https://pelen.dev` (plus confirm live HTML includes `matte-black` default and proper `<title>` tags).

## 6. Assumptions

- `auto-approve: true` pre-approves spec, plan, PR creation, CI fixes, council loop, and merge to `main`.
- `package.json` version is NOT bumped; parent orchestrator cuts the release after all parallel PRs merge.
- Library, scaffold (`templates/app/`), and `demo/` keep `defaultPreference: "system"`; `pelen.dev` explicitly sets `defaultPreference: "matte-black"`.
- Explicit user preferences in `localStorage` (`tokyo-night`, `obsidian`, etc.) continue to work unchanged.
- Before final verification and merge, fetch `origin/main` and rebase cleanly if sibling PRs advanced `main`.

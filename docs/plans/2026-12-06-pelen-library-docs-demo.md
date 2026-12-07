# Unified pelen Library, Docs Site, Skills, and Demo App Implementation Plan

> **For agentic workers:** REQUIRED SKILL: invoke the dispatch skill via the skill tool to implement this plan task-by-task. Execution is subagent-driven only: never execute inline. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Rename `kerf` to `pelen` v0.2.0 and grow it into one open-source TypeScript + SolidJS kit for AI-enabled web apps. It ships seven Entry Points: `pelen`, `pelen/ai`, `pelen/themes`, `pelen/chat`, `pelen/chat/server`, `pelen/ui` and `pelen/skills`. The repo also gets a GitHub Pages docs site (`site/`), a local reference demo (`demo/` with its own `demo/package.json`), and CI, Pages and Release workflows.

**Architecture:** One package at the repo root with strict subpath exports (spec Approach A, ADR-0005).
- `src/ai` is the migrated router. `src/themes` has zero imports. `src/chat` is isomorphic and uses Web APIs only. `src/chat/server` is Fetch-standard and imports only `chat` and `ai`. `src/ui` is SolidJS + Kobalte + Tailwind v4 and imports only `themes`, `chat` and the optional UI peers. `src/skills` holds static skill strings.
- `tests/boundaries.test.ts` enforces those import directions.
- Persistence stays behind seams: `CooldownStore`, `ChatSessionStore`, AI override callbacks.
- `site/` and `demo/` import only public `pelen/*` specifiers.

**Tech Stack:**
- Language and build: TypeScript 6 (`NodeNext`, strict), `tsc`, `tsup` + `esbuild-plugin-solid` for the UI dual build.
- Runtimes: Node ≥ 22.13 and Bun.
- UI: SolidJS 1.9, `@kobalte/core` 0.13, Tailwind CSS v4, `clsx`, `tailwind-merge` 3, `class-variance-authority` 0.7.
- Tests: Vitest 5 projects (`node`, `dom`, `ui`) with jsdom, `vite-plugin-solid`, `@solidjs/testing-library`, `@testing-library/user-event`, `vitest-axe`.
- Site: Vite with `@solidjs/router` and `marked`.
- Demo: Hono with `@hono/vite-dev-server`.
- CI: GitHub Actions (CI, Pages, Release).

---

## Conventions for every task

These apply to every task below. They do not replace the task-specific steps.

1. **Branch guard:** run `git branch --show-current` first. Refuse to work on `main` or `master`.
2. **Import style:** relative imports inside `src/` use explicit `.js` extensions (NodeNext), including imports from `.tsx` files (for example `./cn.js`). Type-only imports use `import type`, because `verbatimModuleSyntax` is on.
3. **Props JSDoc:** every exported `*Props` interface member in `src/ui` gets a one-line JSDoc description, plus `@default <value>` when it has a default. `scripts/extract-api.mjs` (Task 14) builds the docs prop tables from these.
4. **Static class strings only** in `src/ui`: literal strings or `cva` variants, never interpolated class fragments. Tailwind `@source` scanning depends on this.
5. **No secrets:** never log, serialize or return API keys or raw provider error text. Server error output uses the fixed messages from `src/chat/server/error-map.ts`.
6. **Glossary sync:** when a task introduces a new domain term, it adds the entry to `GLOSSARY.md` in the same commit (see each task's *Glossary* line).
7. **Coverage gate:** `npm run test:coverage` must keep `lines ≥ 90` and `branches ≥ 85` across `src/**` after every task that touches `src/`.
8. **Bun:** keep every test in the `node` Vitest project runnable with `bun --bun`. Put DOM-dependent tests in the `dom` project (files named `*.dom.test.ts`) or the `ui` project (`tests/ui/**/*.test.tsx`). Those two projects run on Node only.

## Task Overview and Dependencies

| # | Task | Complexity → seat | Behavior to test | Depends on | Can run in parallel with |
| --- | --- | --- | --- | --- | --- |
| 1 | Rename to `pelen`, move router to `src/ai` | standard → `implementer` | tdd | — | — |
| 2 | `pelen/themes` palettes + generated CSS | standard → `implementer` | tdd | 1 | 4 |
| 3 | `pelen/themes` runtime + Pre-paint Script + Vitest `dom` project | standard → `implementer` | tdd | 2 | 4, 5 |
| 4 | `pelen/chat` protocol, SSE, reducer, transports | standard → `implementer` | tdd | 1 | 2, 3 |
| 5 | `pelen/chat/server` SSE response, error map, store, Tool Loop, Chat Handler | complex → `implementer-deep` | tdd | 4 | 3 |
| 6 | `pelen/chat/server` `createAiSettingsHandler` | standard → `implementer` | tdd | 5 | 7 |
| 7 | `pelen/ui` build infra, `cn`, icons, `createTheme`, primitives A | complex → `implementer-deep` | tdd | 3, 4 | 6 |
| 8 | `pelen/ui` Kobalte primitives B + `<ThemeSwitcher>` | standard → `implementer` | tdd | 7 | 10, 12 |
| 9 | `pelen/ui` App Shell | standard → `implementer` | tdd | 8 | 10, 12 |
| 10 | `pelen/ui` chat core (`createPelenChat`, markdown, composer, message, thread) | complex → `implementer-deep` | tdd | 7 | 8, 9, 12 |
| 11 | `pelen/ui` chat surfaces (session list, panel, launcher, resizable sidebar) | complex → `implementer-deep` | tdd | 8, 10 | 12 |
| 12 | `pelen/ui` AI Settings UI | standard → `implementer` | tdd | 6, 8 | 9, 10, 11 |
| 13 | `pelen/skills` + boundary + public API tests | standard → `implementer` | tdd | 1–12 | — |
| 14 | GitHub Pages docs site (`site/`) | complex → `implementer-deep` | tdd | 13 | 15 |
| 15 | Local reference demo app (`demo/`) | complex → `implementer-deep` | tdd | 13 | 14 |
| 16 | Packaging verification, CI, Pages, Release, README | standard → `implementer` | tdd | 14, 15 | — |

> [!NOTE]
> **Default: run tasks one at a time, in order.** Tasks that run in parallel all touch `package.json` and `src/ui/index.ts` (each adds one line to the barrel or one export entry). Running them in parallel requires `isolation: "worktree"` plus a manual rebase of those two files.

---

### Task 1: Rename package to `pelen` and move the router to `src/ai`

**Complexity:** standard → `implementer` · **Behavior to test:** tdd → `tester` red step first · **Dependencies:** none
**Glossary terms / seams preserved:** Router, Provider, Route, Ladder, Cooldown, Quota Scope, CooldownStore, Entry Point. The `CooldownStore` interface is unchanged.

**Files:**
- Move: `src/**` → `src/ai/**` (via `git mv`). Move every `tests/*` entry except `tests/consumers` → `tests/ai/`.
- Create: `src/index.ts`
- Modify:
  - `src/ai/index.ts`: canonical names plus deprecated aliases.
  - `src/ai/providers/opencode-go.ts`: `PELEN_VERSION`, `PELEN_USER_AGENT` (with `@deprecated` `KERF_VERSION`, `KERF_USER_AGENT` aliases).
  - `src/ai/errors.ts`: `PelenError` and `PelenErrorOptions` (with `@deprecated` `KerfError`, `KerfErrorOptions` aliases).
  - `src/ai/cooldowns/file.ts`: new `${XDG_CACHE_HOME:-~/.cache}/pelen/cooldowns.json` default path plus one-time read-only legacy fallback to `.../kerf/cooldowns.json`.
  - `tests/ai/**`: relative paths, renamed symbols.
  - `tests/consumers/**`: basho, lothendil and telos contracts → `pelen/ai`.
  - `scripts/verify-package.mjs`: tarball name `pelen-0.2.0.tgz`; import specifiers `pelen` and `pelen/ai`.
  - `package.json`
- Test: `tests/ai/pelen-rename.test.ts`, `tests/ai/cooldown-legacy.test.ts`

- [ ] **Step 1: Write failing tests**

  First do the moves so the tests can target the new layout:
  ```bash
  git mv src src-ai-tmp && mkdir src && git mv src-ai-tmp src/ai
  mkdir -p tests/ai
  for p in tests/*; do case "$p" in tests/ai|tests/consumers) ;; *) git mv "$p" tests/ai/ ;; esac; done
  # top-level files under tests/ai: fix relative paths
  sed -i 's#\.\./src/#../../src/ai/#g; s#\.\./dist/#../../dist/#g' tests/ai/*.ts
  ```
  Any nested test directory moved under `tests/ai/<dir>/` gets one extra `../` per level. Fix those by hand, then confirm with `npm run typecheck`.

  Create `tests/ai/pelen-rename.test.ts`:
  ```ts
  import { readFileSync } from "node:fs";
  import { describe, expect, it } from "vitest";
  import * as root from "../../src/index.js";
  import * as ai from "../../src/ai/index.js";

  const pkg = JSON.parse(readFileSync(new URL("../../package.json", import.meta.url), "utf8"));

  describe("pelen rename", () => {
    it("exposes canonical pelen symbols", () => {
      expect(typeof ai.pelen).toBe("function");
      expect(typeof ai.createRouter).toBe("function");
      expect(ai.PELEN_VERSION).toBe(pkg.version);
      expect(pkg.version).toBe("0.2.0");
      expect(pkg.name).toBe("pelen");
      expect(ai.PELEN_USER_AGENT).toBe(`Pelen/${pkg.version}`);
    });
    it("keeps deprecated kerf aliases pointing at pelen symbols", () => {
      expect(ai.kerf).toBe(ai.pelen);
      expect(ai.KERF_VERSION).toBe(ai.PELEN_VERSION);
      expect(ai.KERF_USER_AGENT).toBe(ai.PELEN_USER_AGENT);
      const err = new ai.PelenError("boom");
      expect(err).toBeInstanceOf(ai.KerfError);
      expect(new ai.ModelNotAllowedError(/* existing ctor args */ ...([] as never[]))).toBeInstanceOf(ai.PelenError);
    });
    it("root entry re-exports the full pelen/ai surface", () => {
      expect(Object.keys(root).sort()).toEqual(Object.keys(ai).sort());
      expect(root.pelen).toBe(ai.pelen);
    });
  });
  ```
  For the `ModelNotAllowedError` and `RoutesExhaustedError` instance checks, call the constructors with the argument shapes already used in the existing error tests under `tests/ai/`. Assert `instanceof ai.PelenError` and `instanceof ai.KerfError` for both.

  Create `tests/ai/cooldown-legacy.test.ts` (it uses a temporary `XDG_CACHE_HOME`):
  - Make a temp dir with `mkdtempSync(join(tmpdir(), "pelen-cd-"))`. Set `process.env.XDG_CACHE_HOME` to it in `beforeEach` and restore it in `afterEach`.
  - **Case "reads legacy kerf cooldowns read-only when the pelen file is missing":** write `<tmp>/kerf/cooldowns.json` in the exact on-disk format `fileCooldownStore` already writes. Get that format by recording one cooldown with a store pointed at `<tmp>/kerf/cooldowns.json`, then reading the file. The cooldown expires 10 minutes in the future. Create `fileCooldownStore()` with no explicit path. Assert its existing list/read method returns that cooldown. Assert `<tmp>/pelen/cooldowns.json` still does not exist and the legacy file's bytes are unchanged.
  - **Case "writes only to the pelen path":** with the legacy file present, record a new cooldown through the store's existing record method. Assert `<tmp>/pelen/cooldowns.json` now exists and contains both the legacy and the new cooldown. Assert the legacy file's bytes are unchanged.
  - **Case "ignores legacy file once the pelen file exists":** write a `pelen` file with cooldown A and a legacy file with cooldown B. Listing returns only A.
  - **Case "explicit path never consults legacy":** `fileCooldownStore({ path: <tmp>/custom.json })` (use the existing option name) with a legacy file present lists nothing.
  - **Case "expired legacy entries are ignored":** a legacy cooldown that expired 1 minute ago is not listed.

- [ ] **Step 2: Run tests to verify failure**

  Run: `npx vitest run tests/ai/pelen-rename.test.ts tests/ai/cooldown-legacy.test.ts`
  Expected: FAIL. `Cannot find module '../../src/index.js'` and/or `ai.pelen is not a function`, `pkg.name` is `"kerf"`, and the legacy cooldown is not listed.

- [ ] **Step 3: Implement**

  1. `src/index.ts`:
     ```ts
     export * from "./ai/index.js";
     ```
  2. In `src/ai`:
     - Rename the `kerf` builder to `pelen`, `KerfError` to `PelenError`, `KerfErrorOptions` to `PelenErrorOptions`, `KERF_VERSION` to `PELEN_VERSION` (value `"0.2.0"`) and `KERF_USER_AGENT` to `PELEN_USER_AGENT` (value `` `Pelen/${PELEN_VERSION}` ``).
     - Rename every other exported identifier containing `kerf`, `Kerf` or `KERF` to the matching `pelen`, `Pelen` or `PELEN` name.
     - Update every internal reference.
  3. In `src/ai/index.ts`, add the deprecated aliases after the canonical exports:
     ```ts
     /** @deprecated Use `pelen`. Removed in 1.0.0. */
     export const kerf: typeof pelen = pelen;
     /** @deprecated Use `PelenError`. Removed in 1.0.0. */
     export const KerfError = PelenError;
     /** @deprecated Use `PelenError`. Removed in 1.0.0. */
     export type KerfError = PelenError;
     /** @deprecated Use `PelenErrorOptions`. Removed in 1.0.0. */
     export type KerfErrorOptions = PelenErrorOptions;
     /** @deprecated Use `PELEN_VERSION`. Removed in 1.0.0. */
     export const KERF_VERSION = PELEN_VERSION;
     /** @deprecated Use `PELEN_USER_AGENT`. Removed in 1.0.0. */
     export const KERF_USER_AGENT = PELEN_USER_AGENT;
     ```
     Add the same `@deprecated` alias pair for every other renamed `Kerf*` export.
  4. In the `fileCooldownStore` module:
     ```ts
     function cacheRoot(): string {
       return process.env.XDG_CACHE_HOME && process.env.XDG_CACHE_HOME.length > 0
         ? process.env.XDG_CACHE_HOME
         : join(homedir(), ".cache");
     }
     const defaultPath = () => join(cacheRoot(), "pelen", "cooldowns.json");
     const legacyPath = () => join(cacheRoot(), "kerf", "cooldowns.json");
     ```
     The read path works like this:
     - If no explicit path was given and `defaultPath()` does not exist (`ENOENT`), parse `legacyPath()` with the same parser. A missing or invalid legacy file is treated as empty.
     - Never write to `legacyPath()`.
     - The first write merges the legacy entries that are still active into the new file, using the existing atomic write and lock logic.
     - Expiry filtering stays the existing logic.
  5. Update `tests/ai/**` and `tests/consumers/**`:
     - Change any import of the package name `kerf` to `pelen/ai`.
     - Change `kerf(` to `pelen(`, `KerfError` to `PelenError`, `Kerf/` user-agent strings to `Pelen/0.2.0`, and `.cache/kerf` path expectations to `.cache/pelen`.
     - Keep one assertion per consumer contract that `KerfError` still matches (`instanceof`).
  6. In `package.json`:
     - `"name": "pelen"`, `"version": "0.2.0"`.
     - `"description": "Opinionated full-stack TypeScript + SolidJS kit for AI-enabled web apps: quota-aware LLM router, themes, streaming chat, and UI."`
     - `repository.url`: `https://github.com/DennisLoska/pelen.git`. `homepage`: `https://dennisloska.github.io/pelen/`. `bugs.url`: `https://github.com/DennisLoska/pelen/issues`.
     - Add keywords `"solidjs"`, `"tailwind"`, `"themes"`, `"chat"`, `"sse"`.
     - `"exports"`:
       ```json
       {
         ".":  { "types": "./dist/index.d.ts",    "import": "./dist/index.js" },
         "./ai": { "types": "./dist/ai/index.d.ts", "import": "./dist/ai/index.js" },
         "./package.json": "./package.json"
       }
       ```
  7. In `scripts/verify-package.mjs`, replace the `kerf` tarball name and import specifiers with `pelen` (`pelen-${version}.tgz`). Smoke-import both `pelen` and `pelen/ai`.

- [ ] **Step 4: Verify passing**

  Run: `npm run typecheck && npm run lint && npm test && npm run test:coverage && npm run verify:package`
  Expected:
  - PASS: all migrated `tests/ai/**`, `tests/consumers/**` and both new test files.
  - Coverage thresholds met.
  - `verify:package` reports a successful `pelen-0.2.0.tgz` smoke run.

- [ ] **Step 5: Commit**
  ```bash
  git add -A src tests package.json scripts/verify-package.mjs
  git commit -m "feat(ai)!: rename kerf to pelen, move router to src/ai with deprecated kerf aliases"
  ```

---

### Task 2: `pelen/themes` palettes and generated CSS

**Complexity:** standard → `implementer` · **Behavior to test:** tdd · **Dependencies:** Task 1 · **Parallel with:** Task 4
**Glossary terms / seams preserved:** Theme, Semantic Token, Chart Token, Entry Point. `src/themes` has zero imports outside `src/themes`.

**Files:**
- Create: `src/themes/palettes.ts`, `src/themes/css.ts` (internal renderer, not exported from `index.ts`), `src/themes/index.ts`, `scripts/build-themes.mjs`
- Modify: `package.json`
- Test: `tests/themes/contrast.ts` (helper), `tests/themes/palettes.test.ts`, `tests/themes/css.test.ts`

- [ ] **Step 1: Write failing tests**

  Create `tests/themes/contrast.ts`, the WCAG 2.x relative-luminance contrast helper:
  ```ts
  export function contrastRatio(a: string, b: string): number {
    const lum = (hex: string) => {
      const n = hex.replace("#", "");
      const [r, g, b2] = [0, 2, 4].map((i) => parseInt(n.slice(i, i + 2), 16) / 255).map((c) =>
        c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
      return 0.2126 * r! + 0.7152 * g! + 0.0722 * b2!;
    };
    const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x) as [number, number];
    return (hi + 0.05) / (lo + 0.05);
  }
  ```

  `tests/themes/palettes.test.ts`:
  - `THEME_IDS` equals `["tokyo-night", "rose-pine", "light"]`. `THEMES` has 3 entries with labels `"Tokyo Night"`, `"Rosé Pine"`, `"Light"` and schemes `dark`, `dark`, `light`. Each `swatches` equals `[colors.background, colors.card, colors.primary]`.
  - Every palette defines every `SEMANTIC_TOKENS` entry as a `#rrggbb` hex string and has exactly 8 `charts`.
  - Exact spec values:
    - `PALETTES["tokyo-night"].colors.background === "#1a1b26"`, `.primary === "#7aa2f7"`.
    - `PALETTES["rose-pine"].colors.primary === "#ebbcba"`.
    - `PALETTES.light.colors.primary === "#4f46e5"`.
    - Each palette's `charts` arrays match the spec lists exactly.
  - `TYPOGRAPHY` equals `{ radius: "0.625rem", fontSans: '"Plus Jakarta Sans", ui-sans-serif, system-ui, sans-serif', fontMono: '"JetBrains Mono", ui-monospace, SFMono-Regular, monospace', fontSerif: '"Newsreader", "Iowan Old Style", Georgia, serif' }`.
  - WCAG AA: for every theme, every pair below has `contrastRatio ≥ 4.5`:
    `[foreground, background]`, `[card-foreground, card]`, `[popover-foreground, popover]`, `[primary-foreground, primary]`, `[secondary-foreground, secondary]`, `[muted-foreground, muted]`, `[muted-foreground, background]`, `[accent-foreground, accent]`, `[destructive-foreground, destructive]`, `[success-foreground, success]`, `[warning-foreground, warning]`, `[info-foreground, info]`.

  `tests/themes/css.test.ts`:
  - `renderThemesCss()` contains:
    - `:root, [data-theme="light"] {`
    - `[data-theme="tokyo-night"] {`
    - `[data-theme="rose-pine"] {`
    - `@media (prefers-color-scheme: dark) {` followed by `:root:not([data-theme]) {` with `--background: #1a1b26;`
  - It contains `--chart-7:` once per theme block, `--radius: 0.625rem;` and `color-scheme: dark;`.
  - For every theme and token, the declaration `--<token>: <value>;` appears in that theme's block.
  - `renderTailwindCss()` starts with `@import "./themes.css";`, contains `@custom-variant dark (&:where(.dark, .dark *));` and `@theme inline {`, contains `--color-<token>: var(--<token>);` for all 26 Semantic Tokens and 8 Chart Tokens, and contains `--radius-lg: var(--radius);` and `--font-sans: "Plus Jakarta Sans", ui-sans-serif, system-ui, sans-serif;`.
  - **Drift:** `readFileSync("dist/themes/themes.css", "utf8") === renderThemesCss()` and `readFileSync("dist/themes/tailwind.css", "utf8") === renderTailwindCss()`.

- [ ] **Step 2: Run tests to verify failure**

  Run: `npx vitest run tests/themes`
  Expected: FAIL. `Cannot find module '../../src/themes/palettes.js'`.

- [ ] **Step 3: Implement**

  `src/themes/palettes.ts`:
  ```ts
  export type ThemeId = "tokyo-night" | "rose-pine" | "light";
  export type ThemePreference = ThemeId | "system";
  export type ColorScheme = "dark" | "light";
  export const THEME_IDS = ["tokyo-night", "rose-pine", "light"] as const satisfies readonly ThemeId[];
  export const SEMANTIC_TOKENS = [
    "background", "foreground", "surface", "card", "card-foreground", "popover", "popover-foreground",
    "primary", "primary-foreground", "secondary", "secondary-foreground", "muted", "muted-foreground",
    "accent", "accent-foreground", "destructive", "destructive-foreground", "border", "input", "ring",
    "success", "success-foreground", "warning", "warning-foreground", "info", "info-foreground",
  ] as const;
  export type SemanticToken = (typeof SEMANTIC_TOKENS)[number];
  export const CHART_TOKENS = ["chart-0","chart-1","chart-2","chart-3","chart-4","chart-5","chart-6","chart-7"] as const;
  export type ChartToken = (typeof CHART_TOKENS)[number];
  export type ChartPalette = readonly [string, string, string, string, string, string, string, string];
  export interface ThemePalette { id: ThemeId; label: string; scheme: ColorScheme; colors: Readonly<Record<SemanticToken, string>>; charts: ChartPalette }
  export interface ThemeMeta { id: ThemeId; label: string; scheme: ColorScheme; swatches: readonly [bg: string, card: string, primary: string] }
  export const TYPOGRAPHY = { radius: "0.625rem", fontSans: '"Plus Jakarta Sans", ui-sans-serif, system-ui, sans-serif', fontMono: '"JetBrains Mono", ui-monospace, SFMono-Regular, monospace', fontSerif: '"Newsreader", "Iowan Old Style", Georgia, serif' } as const;
  export const PALETTES: Readonly<Record<ThemeId, ThemePalette>> = { /* values below */ };
  export const THEMES: readonly ThemeMeta[] = THEME_IDS.map((id) => { const p = PALETTES[id]; return { id, label: p.label, scheme: p.scheme, swatches: [p.colors.background, p.colors.card, p.colors.primary] as const }; });
  ```
  Exact palette values. The spec values are used verbatim; the derived values (secondary, accent, foreground pairs, ring) are fixed here:

  | token | tokyo-night | rose-pine | light |
  | --- | --- | --- | --- |
  | background | `#1a1b26` | `#191724` | `#f8fafc` |
  | foreground | `#c0caf5` | `#e0def4` | `#0f172a` |
  | surface | `#16161e` | `#1f1d2e` | `#f1f5f9` |
  | card | `#24283b` | `#1f1d2e` | `#ffffff` |
  | card-foreground | `#c0caf5` | `#e0def4` | `#0f172a` |
  | popover | `#292e42` | `#26233a` | `#ffffff` |
  | popover-foreground | `#c0caf5` | `#e0def4` | `#0f172a` |
  | primary | `#7aa2f7` | `#ebbcba` | `#4f46e5` |
  | primary-foreground | `#16161e` | `#191724` | `#ffffff` |
  | secondary | `#2f3549` | `#26233a` | `#e2e8f0` |
  | secondary-foreground | `#c0caf5` | `#e0def4` | `#0f172a` |
  | muted | `#292e42` | `#26233a` | `#f1f5f9` |
  | muted-foreground | `#a9b1d6` | `#a39ec4` | `#475569` |
  | accent | `#33467c` | `#403d52` | `#eef2ff` |
  | accent-foreground | `#c0caf5` | `#e0def4` | `#3730a3` |
  | destructive | `#f7768e` | `#eb6f92` | `#dc2626` |
  | destructive-foreground | `#16161e` | `#191724` | `#ffffff` |
  | border | `#3b4261` | `#403d52` | `#e2e8f0` |
  | input | `#414868` | `#524f67` | `#cbd5e1` |
  | ring | `#7aa2f7` | `#ebbcba` | `#4f46e5` |
  | success | `#9ece6a` | `#9ccfd8` | `#047857` |
  | success-foreground | `#16161e` | `#191724` | `#ffffff` |
  | warning | `#e0af68` | `#f6c177` | `#b45309` |
  | warning-foreground | `#16161e` | `#191724` | `#ffffff` |
  | info | `#7dcfff` | `#9ccfd8` | `#0369a1` |
  | info-foreground | `#16161e` | `#191724` | `#ffffff` |

  Charts:
  - tokyo-night: `#7aa2f7 #9ece6a #e0af68 #bb9af7 #f7768e #7dcfff #73daca #ff9e64`
  - rose-pine: `#ebbcba #9ccfd8 #f6c177 #c4a7e7 #eb6f92 #31748f #a6da95 #ea9a97`
  - light: `#4f46e5 #047857 #d97706 #7c3aed #e11d48 #0284c7 #65a30d #db2777`

  `src/themes/css.ts` exports `renderThemesCss(): string` and `renderTailwindCss(): string`. Both are deterministic: tokens in `SEMANTIC_TOKENS` order, then charts, then typography. Lines are joined with `"\n"` and end with a trailing newline. Structure:
  ```css
  /* Generated by scripts/build-themes.mjs from src/themes/palettes.ts. Do not edit. */
  :root, [data-theme="light"] {
    color-scheme: light;
    --background: #f8fafc;
    /* …all semantic tokens, --chart-0…--chart-7… */
    --radius: 0.625rem;
    --font-sans: "Plus Jakarta Sans", ui-sans-serif, system-ui, sans-serif;
    --font-mono: …; --font-serif: …;
  }
  [data-theme="tokyo-night"] { color-scheme: dark; … }
  [data-theme="rose-pine"] { color-scheme: dark; … }
  @media (prefers-color-scheme: dark) {
    :root:not([data-theme]) { color-scheme: dark; …tokyo-night tokens… }
  }
  [data-theme] { background-color: var(--background); color: var(--foreground); }
  ```
  `renderTailwindCss()`:
  ```css
  /* Generated by scripts/build-themes.mjs. Do not edit. */
  @import "./themes.css";
  @custom-variant dark (&:where(.dark, .dark *));
  @theme inline {
    --color-background: var(--background);
    /* …every semantic token and chart token… */
    --radius-sm: calc(var(--radius) - 4px);
    --radius-md: calc(var(--radius) - 2px);
    --radius-lg: var(--radius);
    --radius-xl: calc(var(--radius) + 4px);
    --font-sans: "Plus Jakarta Sans", ui-sans-serif, system-ui, sans-serif;
    --font-mono: "JetBrains Mono", ui-monospace, SFMono-Regular, monospace;
    --font-serif: "Newsreader", "Iowan Old Style", Georgia, serif;
  }
  ```
  Font stacks are written as literal values (taken from `TYPOGRAPHY`) rather than `var(--font-sans)`. This avoids a self-referencing custom property cycle inside `@theme inline`.

  `src/themes/index.ts` exports from `./palettes.js` for now; Task 3 adds the runtime. Do not export the `css.ts` renderers.

  `scripts/build-themes.mjs`:
  ```js
  import { mkdir, readFile, writeFile } from "node:fs/promises";
  import { renderThemesCss, renderTailwindCss } from "../dist/themes/css.js";
  const check = process.argv.includes("--check");
  const outputs = { "dist/themes/themes.css": renderThemesCss(), "dist/themes/tailwind.css": renderTailwindCss() };
  await mkdir("dist/themes", { recursive: true });
  for (const [file, css] of Object.entries(outputs)) {
    if (check) {
      const current = await readFile(file, "utf8").catch(() => "");
      if (current !== css) { console.error(`theme CSS drift: ${file}`); process.exit(1); }
    } else await writeFile(file, css);
  }
  ```
  `package.json`:
  - `"sideEffects": ["*.css"]`.
  - `"build": "tsc -p tsconfig.build.json && node scripts/build-themes.mjs"`.
  - Add `"build:check-themes": "node scripts/build-themes.mjs --check"`.
  - Add to exports:
    ```json
    "./themes": { "types": "./dist/themes/index.d.ts", "import": "./dist/themes/index.js" },
    "./themes/themes.css": "./dist/themes/themes.css",
    "./themes/tailwind.css": "./dist/themes/tailwind.css"
    ```

- [ ] **Step 4: Verify passing**

  Run: `npm run build && npm run build:check-themes && npx vitest run tests/themes && npm run typecheck && npm run lint && npm run test:coverage`
  Expected: PASS. The drift check exits 0 and coverage thresholds are met.

- [ ] **Step 5: Commit**
  ```bash
  git add src/themes scripts/build-themes.mjs tests/themes package.json
  git commit -m "feat(themes): add Tokyo Night, Rosé Pine, Light palettes with generated CSS and Tailwind v4 bridge"
  ```

---

### Task 3: `pelen/themes` runtime, Pre-paint Script, and Vitest `dom` project

**Complexity:** standard → `implementer` · **Behavior to test:** tdd · **Dependencies:** Task 2 · **Parallel with:** Tasks 4, 5
**Glossary terms / seams preserved:** Theme Preference, Resolved Theme, Pre-paint Script. The runtime stays zero-dependency and SSR-safe.

**Files:**
- Create: `src/themes/runtime.ts`, `src/themes/inline-script.ts`
- Modify:
  - `src/themes/index.ts`
  - `vitest.config.ts`: add `node` + `dom` projects.
  - `package.json`: add `jsdom` devDependency and the `test:bun` script.
  - `.github/workflows/ci.yml`: Bun test step → `bun --bun run test:bun`.
- Test: `tests/themes/runtime.dom.test.ts`, `tests/themes/inline-script.dom.test.ts`, `tests/themes/runtime-ssr.test.ts`

- [ ] **Step 1: Write failing tests**

  Shared jsdom setup: a `beforeEach` that does `localStorage.clear()`, removes `data-theme`, `class` and `style` from `document.documentElement`, and stubs `window.matchMedia` with a controllable fake:
  ```ts
  function fakeMatchMedia(dark: boolean) {
    const listeners = new Set<(e: { matches: boolean }) => void>();
    const mql = { matches: dark, media: "(prefers-color-scheme: dark)", addEventListener: (_: string, l: any) => listeners.add(l), removeEventListener: (_: string, l: any) => listeners.delete(l) };
    window.matchMedia = (() => mql) as any;
    return { set(d: boolean) { mql.matches = d; listeners.forEach((l) => l({ matches: d })); } };
  }
  ```
  `tests/themes/runtime.dom.test.ts`:
  - `initTheme()` with empty storage and dark media: `data-theme="tokyo-night"`, `classList.contains("dark")`, `style.colorScheme === "dark"`, `getTheme()` equals `{ preference: "system", resolved: "tokyo-night" }`.
  - Light media gives `light`, no `.dark` class, `colorScheme` `"light"`.
  - When media changes from dark to light while the preference is `system`, the theme re-resolves to `light` and subscribers fire once with the new state.
  - `setTheme("rose-pine")` persists `localStorage["pelen-theme"] === "rose-pine"`, applies `data-theme="rose-pine"`, and adds the `.dark` class. Later media changes do not override the stored preference.
  - `setTheme("system")` stores `"system"` and resolves from media.
  - An invalid stored value (`"neon"`) falls back to `defaultPreference` (`"system"`).
  - `legacyKeys`: storage has `{ "telos-theme": "dark" }` and no `pelen-theme`. `initTheme({ legacyKeys: ["telos-theme"] })` resolves `tokyo-night` and writes `pelen-theme = "tokyo-night"`. Legacy `"light"` maps to `light`; legacy `"rose-pine"` maps to `rose-pine`.
  - Custom `storageKey: "app-theme"` reads and writes that key.
  - Throwing storage (`Object.defineProperty(window, "localStorage", { configurable: true, get() { throw new Error("denied"); } })`): `initTheme()` does not throw, resolves from media, and `setTheme("light")` still applies to the DOM.
  - Cross-tab: `subscribeTheme(fn)` followed by `window.dispatchEvent(new StorageEvent("storage", { key: "pelen-theme", newValue: "rose-pine" }))` applies `rose-pine` and calls `fn` with `{ preference: "rose-pine", resolved: "rose-pine" }`. An event for another key or an invalid value is ignored.
  - The function returned by `subscribeTheme` stops notifications. The dispose function returned by `initTheme()` removes the media and storage listeners: afterwards, media change events no longer update the DOM.

  `tests/themes/inline-script.dom.test.ts`:
  - `THEME_INLINE_SCRIPT.length < 600`, and `new TextEncoder().encode(THEME_INLINE_SCRIPT).length < 600`.
  - Running `new Function(THEME_INLINE_SCRIPT)()` must give the same result as the runtime for this matrix: stored `[null, "tokyo-night", "rose-pine", "light", "system", "neon"]` × media dark `[true, false]`. Compare `data-theme`, the `.dark` class and `style.colorScheme` against `resolveTheme(pref ?? "system", dark)` with invalid values treated as `"system"`.
  - `themeInlineScript({ storageKey: "x", legacyKeys: ["old"] })` reads `old` when `x` is missing (old value `"dark"` → `tokyo-night`).
  - Throwing storage: the script does not throw and sets no `data-theme`.
  - The script string contains no `</script` sequence and starts with `(function(){try{`.

  `tests/themes/runtime-ssr.test.ts` (node environment, no DOM):
  - Importing `src/themes/index.js` does not throw.
  - `getTheme()` returns `{ preference: "system", resolved: "light" }`.
  - `setTheme("rose-pine")` does not throw.
  - `subscribeTheme(fn)` returns a function.
  - `initTheme()` returns a no-op dispose.

- [ ] **Step 2: Run tests to verify failure**

  Run: `npx vitest run tests/themes`
  Expected: FAIL. `Cannot find module '../../src/themes/runtime.js'`. Until `vitest.config.ts` gains the `dom` project, the `*.dom.test.ts` files also fail with `document is not defined`.

- [ ] **Step 3: Implement**

  `vitest.config.ts`: keep the existing coverage block (provider `v8`, thresholds `lines: 90`, `branches: 85`). Set `coverage.include: ["src/**/*.{ts,tsx}"]` and add `projects`:
  ```ts
  projects: [
    { extends: true, test: { name: "node", environment: "node", include: ["tests/**/*.test.ts"], exclude: ["tests/**/*.dom.test.ts", "tests/ui/**", "node_modules/**", "demo/**", "site/**"] } },
    { extends: true, test: { name: "dom", environment: "jsdom", include: ["tests/**/*.dom.test.ts"] } },
  ],
  ```
  `package.json`:
  - Add `"test:bun": "npm run build && vitest run --project node"`.
  - Add devDependency `jsdom`.

  `.github/workflows/ci.yml`: in the Bun job, replace each `bun --bun run test` and `bun --bun run test:coverage` invocation with `bun --bun run test:bun`. Coverage thresholds stay enforced on the Node matrix only.

  `src/themes/runtime.ts`:
  ```ts
  import { PALETTES, THEME_IDS, type ThemeId, type ThemePreference } from "./palettes.js";
  export interface ThemeState { preference: ThemePreference; resolved: ThemeId }
  export interface InitThemeOptions { storageKey?: string; legacyKeys?: readonly string[]; defaultPreference?: ThemePreference; root?: HTMLElement }
  export const DEFAULT_THEME_STORAGE_KEY = "pelen-theme";
  export function isThemePreference(v: unknown): v is ThemePreference;
  export function normalizeThemeValue(v: string | null | undefined): ThemePreference | null; // "dark"→"tokyo-night"; valid ids/"system" pass; else null
  export function resolveTheme(pref: ThemePreference, prefersDark: boolean): ThemeId; // system → dark ? "tokyo-night" : "light"
  export function initTheme(opts?: InitThemeOptions): () => void;
  export function setTheme(pref: ThemePreference): void;
  export function getTheme(): ThemeState;
  export function subscribeTheme(fn: (s: ThemeState) => void): () => void;
  ```
  Internals:
  - Module state is `{ storageKey, legacyKeys, defaultPreference, root, state, listeners: Set, disposers }`.
  - `safeGet`, `safeSet` and `safeRemove` wrap every `localStorage` access in `try/catch`.
  - `apply(resolved)` sets `root.dataset.theme = resolved`, `root.classList.toggle("dark", PALETTES[resolved].scheme === "dark")` and `root.style.colorScheme = PALETTES[resolved].scheme`.
  - Every exported function first checks `typeof window === "undefined" || typeof document === "undefined"` and returns the SSR defaults: state `{ preference: "system", resolved: "light" }`, no-op dispose and unsubscribe.
  - `setTheme` called before `initTheme` lazily initializes with the defaults.
  - Listeners are notified only when `preference` or `resolved` changes.

  `src/themes/inline-script.ts`:
  ```ts
  export interface ThemeInlineScriptOptions { storageKey?: string; legacyKeys?: readonly string[]; defaultPreference?: ThemePreference }
  export function themeInlineScript(opts: ThemeInlineScriptOptions = {}): string {
    const k = JSON.stringify(opts.storageKey ?? "pelen-theme");
    const l = JSON.stringify(opts.legacyKeys ?? []);
    const d = JSON.stringify(opts.defaultPreference ?? "system");
    return `(function(){try{var e=document.documentElement,s=localStorage,v=s.getItem(${k}),l=${l},i=0;for(;!v&&i<l.length;i++)v=s.getItem(l[i]);if(v==="dark")v="tokyo-night";if(["tokyo-night","rose-pine","light","system"].indexOf(v)<0)v=${d};if(v==="system")v=matchMedia("(prefers-color-scheme: dark)").matches?"tokyo-night":"light";var x=v!=="light";e.setAttribute("data-theme",v);e.classList.toggle("dark",x);e.style.colorScheme=x?"dark":"light"}catch(_){}})()`.replace(/<\//g, "<\\/");
  }
  export const THEME_INLINE_SCRIPT = themeInlineScript();
  ```
  `src/themes/index.ts`: `export * from "./palettes.js"; export * from "./runtime.js"; export * from "./inline-script.js";`.

- [ ] **Step 4: Verify passing**

  Run: `npx vitest run tests/themes && npm run typecheck && npm run lint && npm test && npm run test:coverage && bun --bun run test:bun`
  Expected: PASS on Node (all projects, coverage met). Bun runs only the `node` project and passes.

- [ ] **Step 5: Commit**
  ```bash
  git add src/themes tests/themes vitest.config.ts package.json package-lock.json .github/workflows/ci.yml
  git commit -m "feat(themes): add SSR-safe theme runtime, cross-tab sync, and <600B pre-paint script"
  ```

---

### Task 4: `pelen/chat` protocol, SSE codec, reducer, and transports

**Complexity:** standard → `implementer` · **Behavior to test:** tdd · **Dependencies:** Task 1 · **Parallel with:** Tasks 2, 3
**Glossary terms / seams preserved:** Chat Protocol, Chat Event, Chat Transport, Scripted Transport, Chat Session. New terms: AI Settings Snapshot, Model Override, Quick Pick. Constraint: `src/chat` stays isomorphic, using Web APIs only (no `node:` imports, no `ai` imports).

**Files:**
- Create: `src/chat/protocol.ts`, `src/chat/sse.ts`, `src/chat/reducer.ts`, `src/chat/transports/sse.ts`, `src/chat/transports/scripted.ts`, `src/chat/stream.ts`, `src/chat/index.ts`
- Modify: `package.json` (`./chat` export), `GLOSSARY.md`
- Test: `tests/chat/sse.test.ts`, `tests/chat/reducer.test.ts`, `tests/chat/transports.test.ts`, `tests/chat/stream.test.ts`

- [ ] **Step 1: Write failing tests**

  `tests/chat/sse.test.ts`:
  - `encodeSSE({ type: "delta", text: "hi" }, 3)` returns `'id: 3\ndata: {"type":"delta","text":"hi"}\n\n'`. Without an id, there is no `id:` line.
  - **Byte-split round trip:** take a payload of `[session, delta "héllo 👋", reasoning, tool_call, tool_result, done]` encoded and joined with `": ping\n\n"` between frames, as UTF-8 bytes. For every split offset `k` in `1..bytes.length-1`, push `bytes.slice(0,k)` then `bytes.slice(k)`, then `flush()`. The parsed `data` values must decode to exactly the 6 events in order, and comments must never appear as events.
  - CRLF variant (`\r\n` line endings) parses identically.
  - Multiple `data:` lines join with `\n`. A `data:` line without a space after the colon is accepted.
  - `parseChatEvent('{"type":"nope"}')` returns `null`. `parseChatEvent("not json")` returns `null`. A valid `done` object is returned typed.

  `tests/chat/reducer.test.ts` (pure, no timers):
  - `initialChatState()` returns `{ messages: [], status: "idle" }`.
  - `user_message` action appends `{ role: "user", parts: [{ type: "text", text }], status: "done" }` and sets `status: "streaming"`.
  - `session` event sets `sessionId` and creates an assistant message with `id = messageId` and `status: "streaming"`.
  - A `delta` before any `session` creates an assistant message with id `assistant-<index>`.
  - Consecutive `delta`s concatenate into one `TextPart`. A `reasoning` event appends to a `ReasoningPart`. A `delta` after a `tool_call` starts a new `TextPart` (parts stay ordered).
  - `tool_call` adds `ToolPart { status: "running" }`. A `tool_result` with `ok: true` sets `status: "done"` plus `summary` and `result`; `ok: false` sets `status: "failed"`.
  - `status` event sets `statusLabel` (`label ?? phase`).
  - `done` marks the assistant message `done`, state `status: "idle"`, stores `route`, `usage` and `finishReason`, and clears `statusLabel`.
  - `aborted` and the `abort` action mark the active message `aborted` and the state `idle`. A running tool part becomes `failed`.
  - `error` marks the message `status: "error"` with `error: { code, message, retryable }` and the state `status: "error"`.
  - `truncate_from` with `messageId` removes that message and every later one.
  - `reset` returns the initial state. `load` replaces `sessionId` and `messages`.
  - The reducer never mutates its input (`Object.freeze` the deep input state in tests).

  `tests/chat/transports.test.ts`:
  - `sseTransport` with a fake `fetch`:
    - It POSTs JSON with headers `content-type: application/json`, `accept: text/event-stream`, `x-pelen-chat: 1`, plus the custom headers.
    - A body streamed as split `Uint8Array` chunks yields the parsed events.
    - HTTP 429 yields `{type:"error",code:"rate_limited",retryable:true}`; 401 yields `unauthorized`; 400 and 413 yield `bad_request`; 503 yields `unavailable` (retryable).
    - A `fetch` rejection yields `unavailable`.
    - A response header `x-pelen-chat: 2` yields `bad_output`.
    - Aborting mid-stream yields `{type:"aborted"}` and then the iteration ends.
    - The response body text is never used as the error message: the message is one of the fixed client messages.
  - `scriptedTransport({ script, speed: 0 })` yields the script events in order. `script` may be a function of the request (it echoes `req.message.content`).
  - With fake timers and `speed: 2`, a step with `delayMs: 100` resolves after 50 ms.
  - With `seed: 42`, two runs produce identical jittered delay sequences; with `seed: 7`, the sequence differs.
  - Aborting during a delay yields `aborted` and no further events.
  - `scriptedReply("Hello world", { chunkSize: 5, sessionId: "s1", messageId: "m1" })` produces `session`, `status`, delta chunks `"Hello"`, `" worl"`, `"d"`, then `done` (`finishReason: "stop"`).

  `tests/chat/stream.test.ts`:
  - `streamChat` stops after the first terminal event (`done`, `error` or `aborted`) even if the transport yields more.
  - A transport that ends without a terminal event gets an appended `{type:"error",code:"internal",message:"The chat stream ended unexpectedly.",retryable:true}`.
  - An already-aborted signal yields exactly one `aborted`.

- [ ] **Step 2: Run tests to verify failure**

  Run: `npx vitest run tests/chat`
  Expected: FAIL. `Cannot find module '../../src/chat/sse.js'`.

- [ ] **Step 3: Implement**

  `src/chat/protocol.ts`:
  ```ts
  export const CHAT_PROTOCOL_VERSION = 1 as const;
  export const CHAT_PROTOCOL_HEADER = "x-pelen-chat";
  export type ChatErrorCode = "rate_limited" | "timeout" | "unavailable" | "bad_output" | "bad_request" | "unauthorized" | "internal";
  export const CHAT_ERROR_CODES: readonly ChatErrorCode[] = ["rate_limited","timeout","unavailable","bad_output","bad_request","unauthorized","internal"];
  export interface ChatUsage { inputTokens?: number; outputTokens?: number; totalTokens?: number }
  export interface ChatRouteInfo { provider: string; model: string }
  export type ChatFinishReason = "stop" | "length" | "tool_limit";
  export type ChatEvent =
    | { type: "session"; sessionId: string; messageId: string }
    | { type: "status"; phase: string; label?: string }
    | { type: "delta"; text: string }
    | { type: "reasoning"; text: string }
    | { type: "tool_call"; id: string; name: string; args: unknown }
    | { type: "tool_result"; id: string; ok: boolean; summary?: string; result?: unknown }
    | { type: "done"; finishReason: ChatFinishReason; route?: ChatRouteInfo; usage?: ChatUsage }
    | { type: "aborted" }
    | { type: "error"; code: ChatErrorCode; message: string; retryable: boolean };
  export interface ChatAttachmentRef { id: string; name: string; mimeType: string; size: number; url?: string }
  export interface ChatRequest { sessionId?: string; message: { content: string; attachments?: ChatAttachmentRef[] }; regenerate?: boolean; clientMessageId?: string }
  export interface ChatSessionSummary { id: string; title: string; updatedAt: number; messageCount: number }
  export interface TextPart { type: "text"; text: string }
  export interface ReasoningPart { type: "reasoning"; text: string }
  export interface ToolPart { type: "tool"; id: string; name: string; args: unknown; status: "running" | "done" | "failed"; summary?: string; result?: unknown }
  export type UiMessagePart = TextPart | ReasoningPart | ToolPart;
  export interface UiMessage { id: string; role: "user" | "assistant"; parts: UiMessagePart[]; attachments?: ChatAttachmentRef[]; status: "streaming" | "done" | "aborted" | "error"; error?: { code: ChatErrorCode; message: string; retryable: boolean }; createdAt: number }
  export type AiCapabilityTag = "vision" | "tools" | "json";
  export interface AiModelOverride { provider: string; model: string }
  export interface AiQuickPick { id: string; label: string; description?: string; provider: string; model: string; capabilities?: AiCapabilityTag[] }
  export interface AiCatalogModel { provider: string; model: string; label?: string; capabilities: AiCapabilityTag[] }
  export interface AiProviderStatus { id: string; label?: string; state: "ready" | "cooldown" | "unconfigured"; cooldownUntil?: string; ladderIndex?: number }
  export interface AiSettingsSnapshot { source: "override" | "defaults"; effective: AiModelOverride | null; override: AiModelOverride | null; ladder: string[]; providers: AiProviderStatus[]; catalog: AiCatalogModel[]; quickPicks: AiQuickPick[]; updatedAt: string }
  export function isChatEvent(v: unknown): v is ChatEvent; // validates type tag + required field types
  ```
  `src/chat/sse.ts`:
  - `encodeSSE(event: unknown, id?: number | string): string`
  - `export const SSE_HEARTBEAT = ": ping\n\n"`
  - `export interface SSEMessage { id?: string; event?: string; data: string }`
  - `createSSEParser(): { push(chunk: string | Uint8Array): SSEMessage[]; flush(): SSEMessage[] }`. Use one `TextDecoder("utf-8")` with `{ stream: true }`. Normalize `\r\n` and lone `\r` to `\n` across chunk boundaries by holding a trailing `\r` until the next chunk. Dispatch on a blank line. Ignore lines starting with `:`.
  - `parseChatEvent(data: string): ChatEvent | null` (`JSON.parse` in `try` + `isChatEvent`).

  `src/chat/reducer.ts`:
  ```ts
  export interface ChatState { sessionId?: string; messages: UiMessage[]; status: "idle" | "streaming" | "error"; activeMessageId?: string; statusLabel?: string; route?: ChatRouteInfo; usage?: ChatUsage; finishReason?: ChatFinishReason }
  export type ChatAction =
    | { type: "user_message"; id: string; content: string; attachments?: ChatAttachmentRef[]; createdAt: number }
    | { type: "abort" } | { type: "reset" } | { type: "truncate_from"; messageId: string }
    | { type: "load"; sessionId?: string; messages: UiMessage[] };
  export function initialChatState(init?: Partial<Pick<ChatState, "sessionId" | "messages">>): ChatState;
  export function reduceChat(state: ChatState, input: ChatEvent | ChatAction): ChatState;
  export function messageText(m: UiMessage): string; // concatenated TextPart text
  ```
  Implement immutably with spread. Assistant messages created by events use `createdAt: Date.now()`. Tests compare with `expect.any(Number)`.

  `src/chat/transports/sse.ts`:
  - `export type ChatTransport = (req: ChatRequest, signal: AbortSignal) => AsyncIterable<ChatEvent>`. Define it in `protocol.ts` and re-export it.
  - `sseTransport({ url, headers, fetch })` returns an async generator.
  - Fixed client messages:
    - `rate_limited`: "Too many requests. Please try again shortly."
    - `unauthorized`: "You are not signed in or not allowed to chat."
    - `bad_request`: "The message could not be sent."
    - `unavailable`: "The assistant is unavailable right now."
    - `bad_output`: "Unsupported chat protocol version."
  - Catch `AbortError` (or `signal.aborted`) and yield `{ type: "aborted" }`.

  `src/chat/transports/scripted.ts`:
  ```ts
  export type ScriptStep = ChatEvent | { event: ChatEvent; delayMs?: number };
  export interface ScriptedTransportOptions { script: ScriptStep[] | ((req: ChatRequest) => ScriptStep[]); speed?: number; seed?: number; defaultDelayMs?: number }
  export function scriptedTransport(opts: ScriptedTransportOptions): ChatTransport;
  export function scriptedReply(text: string, opts?: { sessionId?: string; messageId?: string; chunkSize?: number; reasoning?: string; toolCall?: { id: string; name: string; args: unknown; summary: string } }): ScriptStep[];
  ```
  Delay rules:
  - Delay is `(delayMs ?? defaultDelayMs ?? 30) / speed`, with `speed` defaulting to 1. `speed: 0` or `Infinity` means no delay.
  - When `seed` is set, the delay is multiplied by `0.8 + 0.4 * rand()` with `mulberry32(seed)`.
  - The abortable sleep rejects on signal abort; catch that and yield `aborted`.

  `src/chat/stream.ts`: `export async function* streamChat(req: ChatRequest, opts: { transport: ChatTransport; signal: AbortSignal }): AsyncGenerator<ChatEvent>` with the terminal guarantees tested above.

  `src/chat/index.ts`: re-export everything from `protocol`, `sse`, `reducer`, `stream`, `transports/sse` and `transports/scripted`.

  `package.json` exports: add `"./chat": { "types": "./dist/chat/index.d.ts", "import": "./dist/chat/index.js" }`.

  `GLOSSARY.md`: add these entries using the existing `### Term` / definition / `_Considered_:` format:
  - **AI Settings Snapshot:** the serializable view of effective route, override source, provider status, catalog and quick picks returned by `createAiSettingsHandler`. _Considered_: settings DTO, model config.
  - **Model Override:** a caller-persisted `{ provider, model }` selection that pins the effective route instead of deployment defaults. _Considered_: model preference, forced model.
  - **Quick Pick:** a curated preset `{ provider, model }` card offered in the AI Settings UI. _Considered_: preset, favorite.

- [ ] **Step 4: Verify passing**

  Run: `npx vitest run tests/chat && npm run typecheck && npm run lint && npm run test:coverage && bun --bun run test:bun`
  Expected: PASS. Coverage is met and Bun is green.

- [ ] **Step 5: Commit**
  ```bash
  git add src/chat tests/chat package.json GLOSSARY.md
  git commit -m "feat(chat): add Chat Protocol v1, byte-safe SSE codec, pure reducer, sse/scripted transports"
  ```

---

### Task 5: `pelen/chat/server` SSE response, error map, session store, Tool Loop, Chat Handler

**Complexity:** complex → `implementer-deep` · **Behavior to test:** tdd · **Dependencies:** Task 4 · **Parallel with:** Task 3
**Glossary terms / seams preserved:** Chat Handler, Tool Loop, Chat Session Store, Chat Session, Router, Pinned Route, Deadline. Seams: `ChatSessionStore<Ctx>`, plus `RouterStreamAdapter`, which keeps all Router stream API coupling in one function. Constraint: imports only `src/chat` and `src/ai`.

**Files:**
- Create: `src/chat/server/sse-response.ts`, `src/chat/server/error-map.ts`, `src/chat/server/stores/memory.ts`, `src/chat/server/types.ts`, `src/chat/server/router-adapter.ts`, `src/chat/server/tool-loop.ts`, `src/chat/server/handler.ts`, `src/chat/server/index.ts`
- Modify: `package.json` (`./chat/server` export)
- Test: `tests/chat/server/fakes.ts`, `tests/chat/server/sse-response.test.ts`, `tests/chat/server/error-map.test.ts`, `tests/chat/server/memory-store.test.ts`, `tests/chat/server/router-adapter.test.ts`, `tests/chat/server/tool-loop.test.ts`, `tests/chat/server/handler.test.ts`

- [ ] **Step 1: Write failing tests**

  `tests/chat/server/fakes.ts`:
  - `fakeAdapter(turns: ChatModelTurn[] | ((i: number) => ChatModelTurn))`. It returns a `RouterStreamAdapter` that calls `onText` and `onReasoning` with each turn's text in 2-char chunks, records each call's `messages`, `route` and `tools`, and honors `signal` (throws a `DOMException("Aborted", "AbortError")` when aborted between chunks).
  - `const fakeRouter = {} as unknown as Router`.
  - `readSSE(res: Response): Promise<ChatEvent[]>`, built on `createSSEParser`.

  `sse-response.test.ts`:
  - Headers: `content-type: text/event-stream; charset=utf-8`, `cache-control: no-cache, no-transform`, `x-accel-buffering: no`, plus custom headers merged in.
  - `writer.send(obj, 1)` produces an `id: 1` frame.
  - With fake timers and `heartbeatMs: 1000`, waiting 2500 ms emits 2 `: ping` comments; `heartbeatMs: 0` emits none.
  - When the stream ends, the heartbeat interval is cleared (`vi.getTimerCount() === 0`).
  - Aborting the passed `signal` aborts `writer.signal` and closes the stream. Cancelling the response body (`res.body!.cancel()`) aborts `writer.signal`.
  - If `onStream` throws, the stream closes without an unhandled rejection.

  `error-map.test.ts`:
  - A `RoutesExhaustedError` whose causes are all rate limits maps to `rate_limited` (retryable). Otherwise `RoutesExhaustedError` maps to `unavailable` (retryable). Build these errors with the constructor arguments used in `tests/ai/`.
  - `ModelNotAllowedError` maps to `bad_request` (not retryable).
  - An error named `TimeoutError`, or the `src/ai` deadline error class, maps to `timeout`.
  - The `src/ai` structured-output validation failure maps to `bad_output`.
  - Provider auth failure (status 401 or 403) maps to `unavailable`, never `unauthorized`.
  - Unknown values (`new Error("x")`, the string `"boom"`, `null`) map to `internal`.
  - **No leaks:** for `err = Object.assign(new PelenError("sk-ant-api03-SECRET upstream said: {\"error\":\"invalid x-api-key\"}"), { cause: new Error("Bearer sk-SECRET") })`, `JSON.stringify(toChatError(err))` contains neither `SECRET`, `sk-` nor `x-api-key`.
  - Every output `message` is a member of `SAFE_CHAT_ERROR_MESSAGES`.

  `memory-store.test.ts`:
  - `create` then `load` returns `[]`. `append` adds messages in order. `list(ctx)` returns a summary whose title is the first user message truncated to 60 chars, with `messageCount` and `updatedAt` set.
  - Principal scoping: with `principal: (c) => c.userId`, a session created by user `a` returns `null` from `load` for user `b`, and `b`'s `list` excludes it. `append` by `b` to `a`'s session throws `ChatSessionNotFoundError`.
  - `truncate(ctx, id, 2)` keeps the first two messages.
  - `maxSessions: 2` evicts the least recently updated session per principal.
  - `load` returns a copy: mutating the result does not change the stored data.

  `router-adapter.test.ts` checks `defaultRouterStreamAdapter` against a fake `Router` object implementing only the stream method the adapter uses. The fake yields events in the exact `src/ai` stream event shape (read the types in `src/ai/types.ts`).
  - Text events call `onText` in order.
  - Reasoning events call `onReasoning`.
  - Tool-call events are collected into `toolCalls`, with `args` parsed from JSON when delivered as a string.
  - The final event's route and usage map to `ChatModelTurn.route` and `ChatModelTurn.usage`. A truncation finish maps to `finish: "length"`.
  - A `route` override is passed as a pinned route.
  - `tools` are passed as tool definitions (`name`, `description`, JSON-schema `parameters`).
  - `signal` is forwarded.

  `tool-loop.test.ts`:
  - **No tool calls:** emits only text deltas and returns `finishReason: "stop"` with one assistant `StoredChatMessage`.
  - **One tool call:** turn 1 `toolCalls: [{ id: "t1", name: "get_time", args: {} }]`, turn 2 text "It is noon". The emitted order is `delta…`, `tool_call{t1}`, `tool_result{t1, ok:true, summary}`, then `delta…`. The second adapter call's messages include the assistant tool-call message and a `role: "tool"` message with `toolCallId: "t1"`.
  - `summarize` is used when provided. Otherwise the summary is the JSON of the result truncated to 200 chars with `…`.
  - An unknown tool name gives `tool_result ok:false summary "Unknown tool: <name>"` and the loop continues.
  - A tool that throws `new Error("db password=hunter2")` gives `ok:false summary "Tool execution failed"`, and `hunter2` never appears in any emitted event.
  - `maxToolSteps: 2` with an adapter that always requests a tool stops after 2 tool rounds and returns `finishReason: "tool_limit"`.
  - Abort during tool execution: the tool receives the aborted `signal` and the loop rejects with `AbortError`.

  `handler.test.ts` (calls `createChatHandler({ router: fakeRouter, streamAdapter: fakeAdapter(...) })` on a real `Request`):
  - **Happy path:** POST `{ message: { content: "hi" } }` gives status 200, header `x-pelen-chat: 1`, and events `session{sessionId,messageId}`, `status{phase:"thinking"}`, `delta…`, `done{finishReason:"stop"}`. The store then holds the user and assistant messages.
  - **Existing session:** POST with `sessionId` replays the stored history: the adapter receives the prior messages plus the new user message.
  - **Unknown or foreign sessionId:** 404 JSON `{ error: { code: "bad_request", message: "Chat session not found.", retryable: false } }`.
  - **`authorize` returns null:** 401 JSON with code `unauthorized`. The `authorize` result is passed as `ctx` to the store, `system`, `route` and tools.
  - **GET:** 405 with header `Allow: POST`.
  - **Body over `maxBodyBytes`:** 413, checked both via `content-length` and via a streamed body without `content-length`.
  - **Invalid JSON or a schema-invalid body** (missing `message.content`, non-string content, attachments not an array): 400.
  - **Content over `maxMessageChars`:** 400.
  - `regenerate: true` truncates the trailing assistant and tool messages after the last user message before re-running, and does not append a duplicate user message.
  - **Adapter throws a secret-bearing error:** the stream ends with `error{code:"internal",retryable:false}`. The secret appears in no frame. `onError` receives the original error.
  - `mapError` override output is re-validated. An invalid code becomes `internal`; a message longer than 500 chars is truncated to 500.
  - **Client abort** (`AbortController` on the `Request`, aborted after the first delta): the adapter sees `signal.aborted`, no `error` event is emitted, and the partial assistant text is persisted.
  - **Heartbeat:** with fake timers, `heartbeatMs: 1000` and a slow adapter, a `: ping` comment arrives before the first delta.
  - **`route(ctx)` override:** `{ provider: "openai", model: "gpt-x" }` reaches the adapter's `route` argument.
  - `createHonoChatRoute(opts)({ req: { raw: request } })` returns the same response shape.

- [ ] **Step 2: Run tests to verify failure**

  Run: `npx vitest run tests/chat/server`
  Expected: FAIL. `Cannot find module '../../../src/chat/server/sse-response.js'`.

- [ ] **Step 3: Implement**

  `src/chat/server/sse-response.ts`:
  ```ts
  export interface SSEStreamWriter { send(event: unknown, id?: number | string): void; comment(text: string): void; readonly signal: AbortSignal; readonly closed: boolean }
  export interface CreateSSEResponseOptions { onStream: (writer: SSEStreamWriter) => Promise<void> | void; signal?: AbortSignal; heartbeatMs?: number; headers?: HeadersInit; status?: number }
  export function createSSEResponse(opts: CreateSSEResponseOptions): Response;
  ```
  Implementation:
  - A `ReadableStream<Uint8Array>` with `TextEncoder`.
  - An internal `AbortController` linked to `opts.signal` and to `cancel()`.
  - A `setInterval(heartbeatMs ?? 15000)` that writes `SSE_HEARTBEAT` (skipped when the value is `0`).
  - A `finally` that clears the interval and closes the controller when not already closed.
  - Writes after close are no-ops.

  `src/chat/server/error-map.ts`:
  ```ts
  export interface SafeChatError { code: ChatErrorCode; message: string; retryable: boolean }
  export const SAFE_CHAT_ERROR_MESSAGES: Readonly<Record<ChatErrorCode, string>> = {
    rate_limited: "All AI providers are rate limited. Please try again shortly.",
    timeout: "The AI provider took too long to respond.",
    unavailable: "No AI provider is currently available.",
    bad_output: "The AI provider returned an unexpected response.",
    bad_request: "The request could not be processed.",
    unauthorized: "You are not authorized to use this chat.",
    internal: "Something went wrong while generating a response.",
  };
  export function toChatError(err: unknown): SafeChatError;     // instanceof checks on src/ai error classes + their existing discriminant fields; never reads err.message into output
  export function sanitizeChatError(e: SafeChatError): SafeChatError; // validates code ∈ CHAT_ERROR_CODES, truncates message to 500
  ```
  Retryability: `rate_limited`, `timeout`, `unavailable` and `bad_output` are retryable; the others are not.

  `src/chat/server/types.ts`:
  ```ts
  export interface StoredChatMessage { id: string; role: "user" | "assistant" | "tool"; content: string; reasoning?: string; toolCalls?: { id: string; name: string; args: unknown }[]; toolCallId?: string; toolName?: string; attachments?: ChatAttachmentRef[]; createdAt: number }
  export interface ChatSessionStore<Ctx> {
    create(ctx: Ctx, init?: { title?: string }): Promise<{ id: string }>;
    load(ctx: Ctx, sessionId: string): Promise<StoredChatMessage[] | null>;
    append(ctx: Ctx, sessionId: string, messages: StoredChatMessage[]): Promise<void>;
    truncate(ctx: Ctx, sessionId: string, keepCount: number): Promise<void>;
    list(ctx: Ctx): Promise<ChatSessionSummary[]>;
  }
  export interface ChatTool<Ctx> { name: string; description: string; parameters: Record<string, unknown>; execute(args: unknown, opts: { ctx: Ctx; signal: AbortSignal }): Promise<unknown>; summarize?(result: unknown): string }
  export class ChatSessionNotFoundError extends Error { constructor(id: string) }
  ```
  `src/chat/server/stores/memory.ts`: `memorySessionStore<Ctx>(opts?: { principal?: (ctx: Ctx) => string; idFactory?: () => string; maxSessions?: number })`. Defaults: principal `() => "anonymous"`, `idFactory` `crypto.randomUUID()`, `maxSessions` 100 per principal. Data lives in a `Map<principal, Map<sessionId, { messages, updatedAt, title }>>`.

  `src/chat/server/router-adapter.ts`:
  ```ts
  export interface ChatModelTurn { text: string; reasoning: string; toolCalls: { id: string; name: string; args: unknown }[]; finish: "stop" | "length" | "tool_calls"; route?: ChatRouteInfo; usage?: ChatUsage }
  export interface RouterStreamInput { router: Router; messages: StoredChatMessage[]; system?: string; tools: ChatTool<unknown>[]; route?: AiModelOverride; signal: AbortSignal; onText(t: string): void; onReasoning(t: string): void }
  export type RouterStreamAdapter = (input: RouterStreamInput) => Promise<ChatModelTurn>;
  export const defaultRouterStreamAdapter: RouterStreamAdapter;
  ```
  `defaultRouterStreamAdapter` is the only place that calls the `src/ai` Router stream API. It converts `StoredChatMessage[]` into the router's message format (user, assistant with tool calls, tool results). It maps tools into tool definitions and maps `route` into the router's pinned-route option. It iterates the stream events exactly as defined in `src/ai/types.ts`.

  `src/chat/server/tool-loop.ts`:
  ```ts
  export interface RunToolLoopOptions<Ctx> { router: Router; adapter: RouterStreamAdapter; ctx: Ctx; messages: StoredChatMessage[]; system?: string; tools: ChatTool<Ctx>[]; maxToolSteps: number; route?: AiModelOverride; signal: AbortSignal; emit(e: ChatEvent): void; newId(): string }
  export interface ToolLoopResult { finishReason: ChatFinishReason; produced: StoredChatMessage[]; route?: ChatRouteInfo; usage?: ChatUsage }
  export async function runToolLoop<Ctx>(o: RunToolLoopOptions<Ctx>): Promise<ToolLoopResult>;
  ```
  Usage from each turn accumulates (sum of `inputTokens`, `outputTokens`, `totalTokens`). The route is the last turn's route. On abort, the loop rethrows `AbortError` after pushing the partial assistant text into `produced`. The handler persists it.

  `src/chat/server/handler.ts`:
  ```ts
  export interface ChatHandlerLimits { maxBodyBytes?: number; maxMessageChars?: number }
  export interface CreateChatHandlerOptions<Ctx> {
    router: Router;
    authorize?: (req: Request) => Ctx | null | Promise<Ctx | null>;
    store?: ChatSessionStore<Ctx>;
    system?: string | ((ctx: Ctx) => string | Promise<string>);
    tools?: ChatTool<Ctx>[];
    maxToolSteps?: number;              // default 8
    route?: (ctx: Ctx) => AiModelOverride | null | undefined | Promise<AiModelOverride | null | undefined>;
    heartbeatMs?: number;               // default 15000
    limits?: ChatHandlerLimits;         // defaults { maxBodyBytes: 1_000_000, maxMessageChars: 32_000 }
    mapError?: (err: unknown) => SafeChatError;
    onError?: (err: unknown, ctx: Ctx | null) => void;
    streamAdapter?: RouterStreamAdapter; // default defaultRouterStreamAdapter
    idFactory?: () => string;           // default crypto.randomUUID
  }
  export function createChatHandler<Ctx = undefined>(opts: CreateChatHandlerOptions<Ctx>): (req: Request) => Promise<Response>;
  export function createHonoChatRoute<Ctx = undefined>(opts: CreateChatHandlerOptions<Ctx>): (c: { req: { raw: Request } }) => Promise<Response>;
  ```
  Order of operations:
  1. Method check.
  2. `authorize`. When `authorize` is absent, `ctx` is `undefined as Ctx`.
  3. Read the body with a byte-counted reader.
  4. Parse and validate.
  5. Resolve or create the session.
  6. Return `createSSEResponse({ signal: req.signal, heartbeatMs, headers: { [CHAT_PROTOCOL_HEADER]: "1" }, onStream })`.

  Inside `onStream`:
  - Append the user message (unless regenerating).
  - Emit `session`, then `status{phase:"thinking",label:"Thinking…"}`.
  - Run `runToolLoop`, append `produced`, and emit `done`.
  - In `catch`: an `AbortError` appends the partial text and emits `aborted` (if the writer is open). Any other error calls `onError` and then emits `error` with `sanitizeChatError((mapError ?? toChatError)(err))`.

  Pre-stream errors return JSON `{ error: SafeChatError }` with `content-type: application/json`. Use fixed messages: "Chat session not found." for 404, "Request body too large." for 413, "Invalid chat request." for 400.

  `src/chat/server/index.ts`: export all of the above plus `memorySessionStore`, `toChatError` and `SAFE_CHAT_ERROR_MESSAGES`.

  `package.json` exports: add `"./chat/server": { "types": "./dist/chat/server/index.d.ts", "import": "./dist/chat/server/index.js" }`.

- [ ] **Step 4: Verify passing**

  Run: `npx vitest run tests/chat && npm run typecheck && npm run lint && npm run test:coverage && bun --bun run test:bun`
  Expected: PASS. Coverage is met and Bun is green.

- [ ] **Step 5: Commit**
  ```bash
  git add src/chat/server tests/chat/server package.json
  git commit -m "feat(chat/server): add Fetch-standard chat handler with bounded tool loop, safe error map, memory session store"
  ```

---

### Task 6: `pelen/chat/server` `createAiSettingsHandler`

**Complexity:** standard → `implementer` · **Behavior to test:** tdd · **Dependencies:** Task 5 · **Parallel with:** Task 7
**Glossary terms / seams preserved:** AI Settings Snapshot, Model Override, Quick Pick, Router, Ladder, Cooldown, Catalog. Seam: caller-provided `getOverride` / `setOverride` callbacks, so there is no database coupling.

**Files:**
- Create: `src/chat/server/ai-settings.ts`
- Modify: `src/chat/server/index.ts`
- Test: `tests/chat/server/ai-settings.test.ts`

- [ ] **Step 1: Write failing tests**

  Use a fake `Router` implementing only `status()` and `listModels()`, returning data in the exact `src/ai` shapes. Include a provider entry that carries an extra secret-like field (for example `apiKey: "sk-SECRET"`) to prove explicit field picking.
  - **GET, no override:** 200, `cache-control: no-store`, body is an `AiSettingsSnapshot` with `source: "defaults"`, `override: null`, `effective` equal to `defaults` when given (otherwise the first ladder provider in state `ready` with its first allowed catalog model), `ladder` in router order, and `providers` with `state` set to `ready`, `cooldown` (with ISO `cooldownUntil`) or `unconfigured`. `catalog` maps the capability tags `vision`, `tools` and `json` from the router's capability flags. `quickPicks` echoes the options.
  - **GET with override:** `source: "override"`, `effective` equals the override.
  - **PUT** `{ provider: "openai", model: "gpt-x" }`, where the pair is present in `listModels()`: `setOverride` is called with `(ctx, { provider, model })` and the response is the snapshot with `source: "override"`.
  - **PUT** with an unknown model, malformed JSON or missing fields: 400 `{ error: { code: "bad_request", message: "Unknown or disallowed model." } }` (malformed input uses "Invalid AI settings request."). `setOverride` is not called.
  - **DELETE:** `setOverride(ctx, null)` and a snapshot with `source: "defaults"`.
  - **POST:** 405, `Allow: GET, PUT, DELETE`.
  - **`authorize` returns null:** 401.
  - `JSON.stringify(body)` never contains `sk-SECRET` or `apiKey`.

- [ ] **Step 2: Run tests to verify failure**

  Run: `npx vitest run tests/chat/server/ai-settings.test.ts`
  Expected: FAIL. `Cannot find module '../../../src/chat/server/ai-settings.js'`.

- [ ] **Step 3: Implement**

  ```ts
  export interface CreateAiSettingsHandlerOptions<Ctx> {
    router: Router;
    authorize?: (req: Request) => Ctx | null | Promise<Ctx | null>;
    getOverride: (ctx: Ctx) => AiModelOverride | null | Promise<AiModelOverride | null>;
    setOverride: (ctx: Ctx, override: AiModelOverride | null) => void | Promise<void>;
    quickPicks?: AiQuickPick[];
    defaults?: AiModelOverride;
    now?: () => Date;
  }
  export function buildAiSettingsSnapshot(router: Router, override: AiModelOverride | null, opts: { quickPicks?: AiQuickPick[]; defaults?: AiModelOverride; now?: () => Date }): Promise<AiSettingsSnapshot>;
  export function createAiSettingsHandler<Ctx = undefined>(opts: CreateAiSettingsHandlerOptions<Ctx>): (req: Request) => Promise<Response>;
  ```
  - Build each `AiProviderStatus` and `AiCatalogModel` by explicitly picking named fields (`id`, `state`, `cooldownUntil`, `ladderIndex`, `provider`, `model`, `label`, `capabilities`). Never spread router objects.
  - `updatedAt` is `now().toISOString()`.
  - The body limit is 16 KB (413 above it).
  - Export the handler, its options type and `buildAiSettingsSnapshot` from `src/chat/server/index.ts`.

- [ ] **Step 4: Verify passing**

  Run: `npx vitest run tests/chat && npm run typecheck && npm run lint && npm run test:coverage && bun --bun run test:bun`
  Expected: PASS.

- [ ] **Step 5: Commit**
  ```bash
  git add src/chat/server/ai-settings.ts src/chat/server/index.ts tests/chat/server/ai-settings.test.ts
  git commit -m "feat(chat/server): add createAiSettingsHandler with override callbacks and sanitized snapshot"
  ```

---

### Task 7: `pelen/ui` build infra, `cn`, icons, `createTheme`, and primitives A

**Complexity:** complex → `implementer-deep` · **Behavior to test:** tdd · **Dependencies:** Tasks 3, 4 · **Parallel with:** Task 6
**Glossary terms / seams preserved:** Entry Point, Optional Peer, Theme Preference, Resolved Theme. Constraint: `src/ui` imports only `../themes/index.js`, `../chat/index.js` and the UI peers.

**Files:**
- Create:
  - `src/ui/cn.ts`, `src/ui/icons.tsx`, `src/ui/theme/create-theme.ts`
  - Primitives: `src/ui/primitives/{button,icon-button,badge,card,input,textarea,label,field,alert,empty-state,skeleton,spinner,separator,table,kbd}.tsx`
  - `src/ui/index.ts`, `src/ui/tailwind.css`
  - Build: `scripts/build-ui.mjs`, `tsconfig.ui.json`
- Modify:
  - `tsconfig.json`: `jsx: "preserve"`, `jsxImportSource: "solid-js"`, `lib` includes `DOM` and `DOM.Iterable`, include `tests/**/*.tsx`, exclude `site`, `demo`, `dist`.
  - `tsconfig.build.json`: exclude `src/ui/**`.
  - `vitest.config.ts`: add the `ui` project.
  - `package.json`: devDependencies, peers, `./ui` exports, build script.
- Test: `tests/ui/setup.ts`, `tests/ui/core.test.tsx`, `tests/ui/primitives-a.test.tsx`

- [ ] **Step 1: Write failing tests**

  `tests/ui/setup.ts`:
  ```ts
  import "@testing-library/jest-dom/vitest";
  import { cleanup } from "@solidjs/testing-library";
  import * as axeMatchers from "vitest-axe/matchers";
  import { afterEach, expect } from "vitest";
  expect.extend(axeMatchers);
  afterEach(() => { cleanup(); localStorage.clear(); document.documentElement.removeAttribute("data-theme"); document.documentElement.className = ""; });
  if (!window.matchMedia) window.matchMedia = ((q: string) => ({ matches: false, media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}, onchange: null, dispatchEvent: () => false })) as any;
  globalThis.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} } as any;
  ```
  `tests/ui/core.test.tsx`:
  - `cn("px-2", false && "x", "px-4", ["bg-card", { "text-primary": true }])` returns `"px-4 bg-card text-primary"`.
  - `cn("bg-primary", "bg-card")` returns `"bg-card"`.
  - Each exported icon renders an `<svg>` with `aria-hidden="true"`, `viewBox="0 0 24 24"` and `stroke="currentColor"`, and honors `size={20}` (width and height `20`).
  - `createTheme()` inside a `createRoot`: `resolved()` reflects `getTheme().resolved`. After `setPreference("rose-pine")`, `preference()` is `"rose-pine"` and `document.documentElement.dataset.theme` is `"rose-pine"`. A storage event from another tab updates `resolved()`. Disposing the root unsubscribes, so a later `setTheme` does not throw and the disposed accessor stays unchanged.

  `tests/ui/primitives-a.test.tsx`:
  - `Button`:
    - The default variant has classes `bg-primary` and `text-primary-foreground`. `variant="destructive"` has `bg-destructive`; `variant="outline"` has `border-input`; `size="sm"` has `h-8`.
    - `loading` sets `aria-busy="true"` and `disabled`, and renders a Spinner.
    - The click handler fires; a disabled button does not fire it.
    - `type` defaults to `"button"`.
    - `buttonVariants({ variant: "ghost" })` contains `hover:bg-accent`.
  - `IconButton label="Close"` sets `aria-label="Close"` and has size class `size-9`.
  - `Badge` variants `success`, `warning`, `destructive`, `info` and `outline` have classes `bg-success`, `bg-warning`, `bg-destructive`, `bg-info` and `border-border`.
  - `Card` parts render `CardTitle` as an `h3` with class `font-semibold`, and `CardFooter` with class `flex`.
  - `Input invalid` sets `aria-invalid="true"`. `Textarea` forwards `rows` and `value`.
  - `Label` renders a `label` element with `for`.
  - `Field label="Email" description="We never share" error="Required"` with child `{(f) => <Input id={f.id} aria-describedby={f.describedBy} invalid={f.invalid} />}`: the label is associated (`getByLabelText("Email")`). `aria-describedby` references both the description and the error ids. The error renders with `role="alert"` and class `text-destructive`.
  - `Alert variant="destructive"` has `role="alert"`; the default variant has `role="status"`. `AlertTitle` and `AlertDescription` render.
  - `EmptyState title="No data" description="…" action={<Button>Add</Button>}` renders a heading and the action.
  - `Skeleton` has `aria-hidden="true"` and class `animate-pulse`.
  - `Spinner` has `role="status"` and sr-only text `"Loading"`; `label="Saving"` overrides it.
  - `Separator` has `role="separator"` and `aria-orientation="horizontal"`; `decorative` gives `role="none"`.
  - `Table` parts render `table`, `thead`, `tbody`, `tr`, `th` and `td` inside a wrapper with `overflow-auto`.
  - `Kbd` renders a `kbd` element.
  - **Accessibility:** a composed form (Card, Field, Input, Textarea, Button, Badge, Alert, Table) passes `expect(await axe(container)).toHaveNoViolations()`.

- [ ] **Step 2: Run tests to verify failure**

  Run: `npx vitest run --project ui`
  Expected: FAIL. `No projects matched the filter "ui"`, then `Cannot find module '../../src/ui/cn.js'` once the project exists.

- [ ] **Step 3: Implement**

  `package.json`:
  - devDependencies: `solid-js`, `@kobalte/core`, `clsx`, `tailwind-merge`, `class-variance-authority`, `tsup`, `esbuild-plugin-solid`, `vite`, `vite-plugin-solid`, `@solidjs/testing-library`, `@testing-library/user-event`, `@testing-library/jest-dom`, `vitest-axe`, `tailwindcss`.
  - Add `peerDependencies` and `peerDependenciesMeta` exactly as in spec §2 (all five peers optional).
  - Add exports:
    ```json
    "./ui": { "types": "./dist/ui/index.d.ts", "solid": "./dist/ui/index.jsx", "import": "./dist/ui/index.js" },
    "./ui/tailwind.css": "./dist/ui/tailwind.css"
    ```
  - Scripts:
    ```json
    "clean": "node -e \"require('node:fs').rmSync('dist',{recursive:true,force:true})\"",
    "build": "npm run clean && tsc -p tsconfig.build.json && node scripts/build-themes.mjs && node scripts/build-ui.mjs && tsc -p tsconfig.ui.json"
    ```

  `tsconfig.ui.json`:
  ```json
  { "extends": "./tsconfig.build.json", "compilerOptions": { "emitDeclarationOnly": true, "jsx": "preserve", "jsxImportSource": "solid-js" }, "include": ["src/ui/**/*"], "exclude": [] }
  ```

  `scripts/build-ui.mjs`:
  ```js
  import { copyFile, mkdir } from "node:fs/promises";
  import { resolve } from "node:path";
  import { build } from "tsup";
  import { solidPlugin } from "esbuild-plugin-solid";
  const root = process.cwd();
  const selfRef = {
    name: "pelen-self-ref",
    setup(b) {
      b.onResolve({ filter: /(themes|chat)\/index\.js$/ }, (a) => {
        const abs = resolve(a.resolveDir, a.path);
        for (const ep of ["themes", "chat"]) if (abs === resolve(root, "src", ep, "index.js")) return { path: `pelen/${ep}`, external: true };
        return undefined;
      });
    },
  };
  const external = ["solid-js", "solid-js/web", "solid-js/store", /^@kobalte\/core/, "clsx", "tailwind-merge", "class-variance-authority", "pelen/themes", "pelen/chat"];
  const common = { entry: { index: "src/ui/index.ts" }, outDir: "dist/ui", format: ["esm"], platform: "browser", target: "es2022", bundle: true, splitting: false, dts: false, clean: false, sourcemap: true, external, tsconfig: "tsconfig.ui.json" };
  await mkdir("dist/ui", { recursive: true });
  await build({ ...common, esbuildPlugins: [selfRef], esbuildOptions(o) { o.jsx = "preserve"; }, outExtension: () => ({ js: ".jsx" }) });
  await build({ ...common, esbuildPlugins: [selfRef, solidPlugin({ solid: { generate: "dom" } })], outExtension: () => ({ js: ".js" }) });
  await copyFile("src/ui/tailwind.css", "dist/ui/tailwind.css");
  ```
  Because of `selfRef`, `pelen/ui` shares the single `pelen/themes` runtime instance and `pelen/chat` module with consumers instead of bundling duplicates.

  `src/ui/tailwind.css`: one line, `@source "./";`.

  `vitest.config.ts`: add the third project and `import solid from "vite-plugin-solid"`:
  ```ts
  { extends: true, plugins: [solid()], resolve: { conditions: ["development", "browser"], alias: [{ find: /^pelen\/(themes|chat)$/, replacement: fileURLToPath(new URL("./dist/$1/index.js", import.meta.url)) }] },
    test: { name: "ui", environment: "jsdom", include: ["tests/ui/**/*.test.tsx"], setupFiles: ["tests/ui/setup.ts"], server: { deps: { inline: [/solid-js/, /@kobalte\/core/] } } } },
  ```

  `src/ui/cn.ts`: `export function cn(...inputs: ClassValue[]): string { return twMerge(clsx(inputs)); }`.

  `src/ui/icons.tsx`:
  - `export type IconProps = JSX.SvgSVGAttributes<SVGSVGElement> & { size?: number }`.
  - A `createIcon(paths: JSX.Element)` factory that sets `width`/`height` from `size ?? 16`, `viewBox="0 0 24 24"`, `fill="none"`, `stroke="currentColor"`, `stroke-width="2"`, `stroke-linecap="round"`, `stroke-linejoin="round"` and `aria-hidden="true"`.
  - Export: `IconPaperclip`, `IconMic`, `IconArrowUp`, `IconSquare`, `IconX`, `IconMenu`, `IconSun`, `IconMoon`, `IconMonitor`, `IconCheck`, `IconChevronDown`, `IconChevronRight`, `IconCopy`, `IconRefresh`, `IconMessage`, `IconMaximize`, `IconPlus`, `IconSearch`, `IconAlert`, `IconWrench`, `IconGrip`.
  - Path data follows the Lucide geometry for each shape, inlined. There is no Lucide dependency.

  `src/ui/theme/create-theme.ts`:
  ```ts
  export interface ThemeController { preference: Accessor<ThemePreference>; resolved: Accessor<ThemeId>; setPreference(p: ThemePreference): void }
  export function createTheme(): ThemeController; // createSignal(getTheme()) + subscribeTheme + onCleanup
  ```

  Primitive signatures (`splitProps`, `cn(variants(...), local.class)`):
  ```ts
  export const buttonVariants = cva("inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-md text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background disabled:pointer-events-none disabled:opacity-50", {
    variants: {
      variant: { default: "bg-primary text-primary-foreground hover:bg-primary/90", secondary: "bg-secondary text-secondary-foreground hover:bg-secondary/80", outline: "border border-input bg-background hover:bg-accent hover:text-accent-foreground", ghost: "hover:bg-accent hover:text-accent-foreground", destructive: "bg-destructive text-destructive-foreground hover:bg-destructive/90", link: "text-primary underline-offset-4 hover:underline" },
      size: { sm: "h-8 px-3 text-xs", md: "h-9 px-4", lg: "h-10 px-6", icon: "size-9" },
    },
    defaultVariants: { variant: "default", size: "md" },
  });
  export interface ButtonProps extends JSX.ButtonHTMLAttributes<HTMLButtonElement>, VariantProps<typeof buttonVariants> { loading?: boolean }
  export interface IconButtonProps extends Omit<ButtonProps, "size" | "children"> { label: string; children: JSX.Element }
  export const badgeVariants = cva("inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium", { variants: { variant: { default: "bg-primary text-primary-foreground", secondary: "bg-secondary text-secondary-foreground", outline: "border border-border text-foreground", success: "bg-success text-success-foreground", warning: "bg-warning text-warning-foreground", destructive: "bg-destructive text-destructive-foreground", info: "bg-info text-info-foreground" } }, defaultVariants: { variant: "default" } });
  export interface FieldRenderProps { id: string; describedBy: string | undefined; invalid: boolean }
  export interface FieldProps { label: JSX.Element; description?: JSX.Element; error?: JSX.Element; id?: string; class?: string; children: (f: FieldRenderProps) => JSX.Element }
  export interface AlertProps extends JSX.HTMLAttributes<HTMLDivElement> { variant?: "default" | "destructive" | "warning" | "success" | "info" }
  export interface EmptyStateProps { icon?: JSX.Element; title: JSX.Element; description?: JSX.Element; action?: JSX.Element; class?: string }
  export interface SeparatorProps extends JSX.HTMLAttributes<HTMLDivElement> { orientation?: "horizontal" | "vertical"; decorative?: boolean }
  export interface SpinnerProps { label?: string; size?: number; class?: string }
  ```
  Remaining base classes:
  - Card: `rounded-xl border border-border bg-card text-card-foreground shadow-sm`, with parts `CardHeader`, `CardTitle` (`h3`), `CardDescription`, `CardContent` and `CardFooter`.
  - Input: `flex h-9 w-full rounded-md border border-input bg-background px-3 py-1 text-sm placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring aria-[invalid=true]:border-destructive`.
  - Textarea: the same classes with `min-h-[80px] py-2`.
  - Skeleton: `animate-pulse rounded-md bg-muted`.
  - Kbd: `rounded border border-border bg-muted px-1.5 font-mono text-xs`.
  - Table: `TableHeader`, `TableBody`, `TableRow`, `TableHead`, `TableCell`, `TableCaption`, with rows `border-b border-border hover:bg-muted/50`.

  `src/ui/index.ts`: export `cn`, every icon, `createTheme`, and every primitive plus its `*Props` type and `buttonVariants`/`badgeVariants`.

- [ ] **Step 4: Verify passing**

  Run: `npm run build && ls dist/ui/index.jsx dist/ui/index.js dist/ui/index.d.ts dist/ui/tailwind.css && npx vitest run --project ui && npm run typecheck && npm run lint && npm run test:coverage && bun --bun run test:bun`
  Expected:
  - All four files exist.
  - `grep -c "solid-js" dist/themes/index.js dist/chat/index.js` prints `0` for both.
  - The UI tests pass, coverage is met and Bun is green.

- [ ] **Step 5: Commit**
  ```bash
  git add src/ui scripts/build-ui.mjs tsconfig.json tsconfig.build.json tsconfig.ui.json vitest.config.ts tests/ui package.json package-lock.json
  git commit -m "feat(ui): add Solid+Kobalte+TW4 dual build, cn, icons, createTheme, and core display/form primitives"
  ```

---

### Task 8: `pelen/ui` Kobalte primitives B and `<ThemeSwitcher>`

**Complexity:** standard → `implementer` · **Behavior to test:** tdd · **Dependencies:** Task 7 · **Parallel with:** Tasks 10, 12
**Glossary terms / seams preserved:** Theme, Theme Preference, Resolved Theme.

**Files:**
- Create: `src/ui/primitives/{select,switch,checkbox,tabs,dialog,sheet,popover,dropdown-menu,tooltip,toast}.tsx`, `src/ui/theme/theme-switcher.tsx`
- Modify: `src/ui/index.ts`
- Test: `tests/ui/primitives-b.test.tsx`, `tests/ui/theme-switcher.test.tsx`

- [ ] **Step 1: Write failing tests** (use `userEvent.setup()`)
  - `Select options=[{value:"a",label:"Alpha"},{value:"b",label:"Beta"}] label="Pick" placeholder="Choose"`: clicking the trigger opens a listbox and selecting "Beta" calls `onChange("b")`. The trigger shows "Beta" in controlled mode. The trigger is labelled "Pick".
  - `Switch label="Notifications"`: has `role="switch"`. Clicking calls `onChange(true)` and the switch reflects `checked`.
  - `Checkbox label="Accept"`: toggles and calls `onChange`.
  - `Tabs` with `TabsList`, two `TabsTrigger`s and `TabsContent`: clicking the second trigger shows its content and sets `aria-selected="true"`. ArrowRight moves focus.
  - `Dialog` with `DialogTrigger` and `DialogContent` (containing `DialogTitle` "Confirm" and `DialogDescription`): opens with `role="dialog"` labelled "Confirm". `Escape` closes it. The close `X` button has `aria-label="Close"`.
  - `Sheet side="left"`: content has classes `left-0` and `w-72`. `side="right"` has `right-0`; `side="bottom"` has `bottom-0`.
  - `Popover`: the trigger opens the content and outside click closes it.
  - `DropdownMenu`: the trigger opens a menu and selecting an item calls `onSelect`.
  - `Tooltip`: hover or focus shows `role="tooltip"` after `openDelay={0}`.
  - `Toaster` plus `toast({ title: "Saved", description: "All good", variant: "success" })`: a toast with "Saved" appears in a region and `toast.dismiss(id)` removes it.
  - `ThemeSwitcher`:
    - Renders a desktop trigger (classes `hidden md:inline-flex`, `aria-label="Change theme"`) and a mobile trigger (`md:hidden`).
    - Opening the desktop popover shows a `radiogroup` labelled "Theme" with 4 radios: "System", "Tokyo Night", "Rosé Pine", "Light".
    - Each radio shows 3 swatch spans whose `style.background` equals the palette's `swatches`.
    - Clicking "Rosé Pine" sets `document.documentElement.dataset.theme === "rose-pine"`, `localStorage["pelen-theme"] === "rose-pine"` and `aria-checked="true"` on that radio.
    - Opening the mobile sheet and choosing "Light" applies `light`.
  - **Accessibility:** an open Dialog and the open ThemeSwitcher popover pass `axe` with no violations.

- [ ] **Step 2: Run tests to verify failure**

  Run: `npx vitest run --project ui tests/ui/primitives-b.test.tsx tests/ui/theme-switcher.test.tsx`
  Expected: FAIL. `Cannot find module '../../src/ui/primitives/select.js'`.

- [ ] **Step 3: Implement** (wrap the `@kobalte/core` subpath modules, for example `import { Dialog as K } from "@kobalte/core/dialog"`)
  ```ts
  export interface SelectOption { value: string; label: string; disabled?: boolean }
  export interface SelectProps { options: SelectOption[]; value?: string; defaultValue?: string; onChange?: (value: string) => void; label?: string; placeholder?: string; disabled?: boolean; class?: string; name?: string }
  export interface SwitchProps { checked?: boolean; defaultChecked?: boolean; onChange?: (checked: boolean) => void; label: JSX.Element; disabled?: boolean; class?: string }
  export interface CheckboxProps { checked?: boolean; defaultChecked?: boolean; onChange?: (checked: boolean) => void; label: JSX.Element; disabled?: boolean; class?: string }
  export interface SheetContentProps { side?: "left" | "right" | "bottom"; class?: string; children: JSX.Element }
  export interface ToastOptions { title: string; description?: string; variant?: "default" | "success" | "warning" | "destructive" | "info"; duration?: number }
  export function toast(opts: ToastOptions): number; export namespace toast { function dismiss(id: number): void }
  export interface ThemeSwitcherProps { class?: string; align?: "start" | "end" }
  ```
  Exports:
  - `Tabs`, `TabsList`, `TabsTrigger` and `TabsContent`. The trigger uses `data-[selected]:bg-background data-[selected]:text-foreground`.
  - `Dialog`, `DialogTrigger`, `DialogContent` (Portal, overlay `fixed inset-0 z-50 bg-black/50`, content `fixed left-1/2 top-1/2 z-50 w-full max-w-lg -translate-x-1/2 -translate-y-1/2 rounded-xl border border-border bg-popover p-6 text-popover-foreground shadow-lg`, and a close IconButton labelled "Close"), `DialogHeader`, `DialogTitle`, `DialogDescription`, `DialogFooter`.
  - `Sheet`, `SheetTrigger`, `SheetContent`, `SheetTitle`, `SheetClose`. Side classes:
    - left: `inset-y-0 left-0 h-full w-72 max-w-[85vw] border-r`
    - right: `inset-y-0 right-0 h-full w-80 max-w-[85vw] border-l`
    - bottom: `inset-x-0 bottom-0 max-h-[85dvh] rounded-t-xl border-t`
  - `Popover`, `PopoverTrigger`, `PopoverContent`.
  - `DropdownMenu`, `DropdownMenuTrigger`, `DropdownMenuContent`, `DropdownMenuItem`, `DropdownMenuSeparator`, `DropdownMenuLabel`.
  - `Tooltip`, `TooltipTrigger`, `TooltipContent`.
  - `Toaster`, which renders Kobalte `Toast.Region` and `Toast.List` in a Portal at `fixed bottom-4 right-4 z-[60]`. `toast()` uses Kobalte `toaster.show`.

  `ThemeSwitcher` uses `createTheme()`. Options are `[{ id: "system", label: "System", swatches: [tokyo bg, light bg, tokyo primary] }, ...THEMES]` from `../themes/index.js`. Each option is `role="radio"` with `aria-checked`, inside `role="radiogroup" aria-label="Theme"`, rendered inside both the Popover (desktop) and a bottom Sheet (mobile).

  `src/ui/index.ts`: add every new export and its `*Props` types.

- [ ] **Step 4: Verify passing**

  Run: `npx vitest run --project ui && npm run typecheck && npm run lint && npm run build && npm run test:coverage`
  Expected: PASS.

- [ ] **Step 5: Commit**
  ```bash
  git add src/ui tests/ui/primitives-b.test.tsx tests/ui/theme-switcher.test.tsx
  git commit -m "feat(ui): add Kobalte-based select/switch/checkbox/tabs/dialog/sheet/popover/menu/tooltip/toast and ThemeSwitcher"
  ```

---

### Task 9: `pelen/ui` App Shell (`<AppShell>`, `<SidebarNav>`, `<MobileTopbar>`, `<PageHeader>`)

**Complexity:** standard → `implementer` · **Behavior to test:** tdd · **Dependencies:** Task 8 · **Parallel with:** Tasks 10, 12
**Glossary terms / seams preserved:** App Shell. It stays router-agnostic through the `link` component seam.

**Files:**
- Create: `src/ui/shell/{app-shell,sidebar-nav,mobile-topbar,page-header}.tsx`
- Modify: `src/ui/index.ts`
- Test: `tests/ui/app-shell.test.tsx`

- [ ] **Step 1: Write failing tests**
  - Render `<AppShell brand="Acme" currentPath="/settings/ai" nav={[{ href: "/", label: "Home" }, { href: "/settings", label: "Settings" }]}>content</AppShell>`:
    - The desktop `aside` has classes `w-60`, `bg-card`, `border-r`, `sticky` and `md:flex`.
    - The "Settings" link has `aria-current="page"` (prefix match). "Home" has no `aria-current` (exact match for `/`).
    - The active item contains an indicator span with class `bg-primary`.
    - Nav items have class `h-9`.
    - The default footer renders the ThemeSwitcher trigger `aria-label="Change theme"`.
    - The main area renders `content`.
  - The mobile topbar has classes `h-14`, `backdrop-blur` and `md:hidden`. Clicking `aria-label="Open navigation"` opens a dialog containing the nav. Mobile items have class `min-h-11`.
  - **Drawer auto-closes:** render with a `currentPath` signal and open the drawer. Calling `setPath("/")` closes it (dialog removed).
  - **Custom `link`:** passing `link={(p) => <a data-testid="custom" {...p} />}` renders the custom anchors.
  - Grouped nav: `nav={[{ title: "Main", items: [...] }]}` renders the group heading.
  - `PageHeader title="Dashboard" description="Overview" actions={<Button>New</Button>}` renders an `h1` "Dashboard", the description and the action.
  - **Accessibility:** the full shell passes `axe` with no violations.

- [ ] **Step 2: Run tests to verify failure**

  Run: `npx vitest run --project ui tests/ui/app-shell.test.tsx`
  Expected: FAIL. `Cannot find module '../../src/ui/shell/app-shell.js'`.

- [ ] **Step 3: Implement**
  ```ts
  export interface NavItem { href: string; label: string; icon?: Component<IconProps>; badge?: JSX.Element; match?: "exact" | "prefix" }
  export interface NavSection { title?: string; items: NavItem[] }
  export interface ShellLinkProps { href: string; class?: string; "aria-current"?: "page"; onClick?: (e: MouseEvent) => void; children: JSX.Element }
  export type ShellLink = Component<ShellLinkProps>;
  export interface AppShellProps { brand: JSX.Element; nav: NavItem[] | NavSection[]; currentPath: string; link?: ShellLink; footer?: JSX.Element; topbarActions?: JSX.Element; class?: string; children: JSX.Element }
  export interface SidebarNavProps { nav: NavItem[] | NavSection[]; currentPath: string; link?: ShellLink; size?: "desktop" | "mobile"; onNavigate?: () => void }
  export interface MobileTopbarProps { brand: JSX.Element; onMenu: () => void; actions?: JSX.Element }
  export interface PageHeaderProps { title: JSX.Element; description?: JSX.Element; actions?: JSX.Element; class?: string }
  export function isNavItemActive(item: NavItem, currentPath: string): boolean; // exact for "/" or match==="exact"; else currentPath===href || startsWith(href + "/")
  ```
  Layout:
  - Root: `flex min-h-dvh bg-background text-foreground`.
  - Desktop aside: `sticky top-0 hidden h-dvh w-60 shrink-0 flex-col border-r border-border bg-card md:flex` with brand `h-14 px-4`, nav scroll area `flex-1 overflow-y-auto px-2 py-3`, and footer `border-t border-border p-3` defaulting to `<ThemeSwitcher />`.
  - Main: `flex min-w-0 flex-1 flex-col`.
  - Desktop item: `relative flex h-9 items-center gap-2 rounded-md px-3 text-sm text-muted-foreground hover:bg-accent hover:text-accent-foreground`. Active adds `bg-accent text-accent-foreground font-medium` and `<span aria-hidden="true" class="absolute inset-y-1.5 left-0 w-1 rounded-r bg-primary" />`.
  - Mobile item: `min-h-11` instead of `h-9`.
  - MobileTopbar: `sticky top-0 z-30 flex h-14 items-center gap-2 border-b border-border bg-background/80 px-3 backdrop-blur md:hidden` with `IconButton label="Open navigation"`.
  - Drawer: `<Sheet>` with `side="left"`, an `open` signal, and `createEffect(on(() => props.currentPath, () => setOpen(false), { defer: true }))`.
  - Wrap nav in `<nav aria-label="Main">`.

  Add the exports to `src/ui/index.ts`.

- [ ] **Step 4: Verify passing**

  Run: `npx vitest run --project ui && npm run typecheck && npm run lint && npm run build && npm run test:coverage`
  Expected: PASS.

- [ ] **Step 5: Commit**
  ```bash
  git add src/ui/shell src/ui/index.ts tests/ui/app-shell.test.tsx
  git commit -m "feat(ui): add router-agnostic AppShell with sidebar nav, mobile topbar drawer, and page header"
  ```

---

### Task 10: `pelen/ui` chat core (`createPelenChat`, markdown, tool pill, attachments, composer, message, thread)

**Complexity:** complex → `implementer-deep` · **Behavior to test:** tdd · **Dependencies:** Task 7 · **Parallel with:** Tasks 8, 9, 12
**Glossary terms / seams preserved:** Chat Transport, Chat Event, Scripted Transport, Chat Session. New term: Chat Composer. Constraint: the UI uses only `../chat/index.js` (never `chat/server`).

**Files:**
- Create: `src/ui/chat/{create-pelen-chat,markdown,tool-call-pill,attachment-strip,chat-composer,chat-message,chat-thread}.tsx` (`create-pelen-chat.ts` is a plain `.ts` file)
- Modify: `src/ui/index.ts`, `GLOSSARY.md`
- Test: `tests/ui/create-pelen-chat.test.tsx`, `tests/ui/markdown.test.tsx`, `tests/ui/chat-composer.test.tsx`, `tests/ui/chat-message.test.tsx`, `tests/ui/chat-thread.test.tsx`

- [ ] **Step 1: Write failing tests**

  `create-pelen-chat.test.tsx` (inside `createRoot`, `scriptedTransport({ speed: 0, script: (req) => scriptedReply("Echo: " + req.message.content, { sessionId: "s1", messageId: "m1" }) })`):
  - `send("hi")`: `messages()` holds the user message "hi" and the assistant message "Echo: hi" with `status: "done"`. `status()` is `"idle"`. `sessionId()` is `"s1"`. `onSession` is called with `"s1"`.
  - `send` while streaming is ignored. Use a slow transport with fake timers.
  - `stop()` aborts: the assistant message status is `"aborted"`.
  - **Error event:** `onError` is called with `{ code, message, retryable }` and `status()` is `"error"`.
  - `retry()` removes the last assistant message, re-sends the last user content with `regenerate: true` (capture the request in the transport) and does not duplicate the user message. `retry("m1")` targets that message.
  - `reset()` clears messages and the session. `loadSession("s2", msgs)` replaces both.
  - `send("x", [attachmentRef])` passes the attachments through the request and onto the user message.
  - Disposing the root aborts an in-flight stream.

  `markdown.test.tsx` (`<Markdown text={...} />`):
  - Renders `#`, `##` and `###` as `h3`, `h4` and `h5` inside messages (prop `headingOffset` defaults to 2). Renders `**b**` as `strong`, `*i*` as `em`, `` `c` `` as `code`, fenced code (```` ```ts ````) as `pre > code` with `data-lang="ts"`, `- a` lists as `ul > li`, `1. a` as `ol > li`, `> q` as `blockquote`, and blank-line paragraph splits as `p`.
  - `[docs](https://x.dev)` renders `a[href="https://x.dev"][target="_blank"][rel="noopener noreferrer"]`. `mailto:` is allowed.
  - **XSS:** none of these may create an `a` element with that href, nor any `script` or `img`. The raw text stays visible as text:
    - `[x](javascript:alert(1))`
    - `[x](JaVaScRiPt:alert(1))`
    - `[x]( javascript:alert(1))`
    - `[x](data:text/html,<script>)`
    - `[x](vbscript:msgbox)`
    - `<script>alert(1)</script>`
    - `<img src=x onerror=alert(1)>`
  - `container.innerHTML` never contains `onerror=` as an attribute: `container.querySelector("[onerror]")` returns `null`.

  `chat-composer.test.tsx`:
  - **Single row:** the root row has classes `flex`, `items-end`, `rounded-2xl`, `border-input`, `bg-card`. The textarea has `rows="1"` and classes `min-h-[40px]` and `max-h-[160px]`.
  - Typing "hello" and pressing Enter calls `onSend("hello")` and clears the textarea (uncontrolled). `Shift+Enter` inserts a newline and does not send.
  - **IME:** a `keydown` Enter with `isComposing: true` does not send.
  - Whitespace-only input does not send, and the send button is `disabled`.
  - **`streaming`:** the button label is "Stop generating"; clicking it calls `onStop`. Escape in the textarea calls `onStop` and `preventDefault`. Enter does not send.
  - **Attachments:**
    - Without `allowAttachments`/`onAttach`, there is no "Attach files" button.
    - With `onAttach`, the button triggers the hidden `input[type=file][multiple]` (`accept` forwarded). `userEvent.upload` calls `onAttach([file])` and the input value is reset.
    - `attachments=[{id:"a1",name:"report.pdf",size:1024,mimeType:"application/pdf",status:"ready"}]` renders the `AttachmentStrip` above the row. "Remove report.pdf" calls `onRemoveAttachment("a1")`.
  - **Voice:**
    - `voice={{ state: "idle", onToggle }}` shows "Start voice input"; clicking it calls `onToggle`.
    - `state: "recording", elapsedMs: 7300` shows "Stop recording" with `aria-pressed="true"` and an elapsed pill "0:07" containing an `animate-pulse` dot.
    - `state: "transcribing"` shows a disabled button labelled "Transcribing…".
    - `micSlot` replaces the built-in mic button.
  - **Autogrow:** an input event sets the textarea `style.height` to `min(scrollHeight, 160)px` (stub `scrollHeight` to 300, expect `"160px"`).
  - **Controlled mode:** `value` + `onInput` reflect the external value.

  `chat-message.test.tsx`:
  - The user message aligns right (`ml-auto`, `bg-primary`). The assistant renders markdown.
  - A reasoning part renders a `<details>` with `<summary>` "Reasoning".
  - A tool part renders a `ToolCallPill` button with `aria-expanded="false"`. Clicking it expands to show pretty args JSON and the summary. A running tool shows a Spinner, done shows a Check, failed shows an Alert icon with class `text-destructive`.
  - **Copy:** "Copy message" calls `navigator.clipboard.writeText` with the text (stub `navigator.clipboard`) and `onCopy`.
  - An error message with `retryable: true` shows an Alert with the error message and a "Retry" button that calls `onRetry(id)`.
  - `renderContent` overrides text part rendering.

  `chat-thread.test.tsx`:
  - The container has `role="log"` and `aria-live="polite"`.
  - When stuck to the bottom and new content arrives, `scrollTop` is set to `scrollHeight` (stub `scrollHeight`/`clientHeight` with `Object.defineProperty`).
  - After the user scrolls up (distance > 32 px, fire `scroll`), new content does not change `scrollTop` and a "Jump to latest" button appears. Clicking it scrolls to the bottom and hides the button.
  - `emptyState` renders when there are no messages.

- [ ] **Step 2: Run tests to verify failure**

  Run: `npx vitest run --project ui tests/ui/create-pelen-chat.test.tsx tests/ui/markdown.test.tsx tests/ui/chat-composer.test.tsx tests/ui/chat-message.test.tsx tests/ui/chat-thread.test.tsx`
  Expected: FAIL. `Cannot find module '../../src/ui/chat/create-pelen-chat.js'`.

- [ ] **Step 3: Implement**
  ```ts
  export interface CreatePelenChatOptions { transport: ChatTransport; sessionId?: string; initialMessages?: UiMessage[]; onSession?: (id: string) => void; onError?: (e: { code: ChatErrorCode; message: string; retryable: boolean }) => void; idFactory?: () => string }
  export interface PelenChat { messages: () => UiMessage[]; status: Accessor<ChatState["status"]>; statusLabel: Accessor<string | undefined>; sessionId: Accessor<string | undefined>; send(text: string, attachments?: ChatAttachmentRef[]): Promise<void>; stop(): void; retry(messageId?: string): Promise<void>; reset(): void; loadSession(id: string, messages: UiMessage[]): void }
  export function createPelenChat(opts: CreatePelenChatOptions): PelenChat;
  ```
  - `createPelenChat` keeps state in `createStore<ChatState>(initialChatState(...))`. A `dispatch(input)` helper calls `setState(reconcile(reduceChat(unwrap(state), input)))`.
  - `send` dispatches `user_message`, opens an `AbortController`, iterates `streamChat(req, { transport, signal })`, dispatches each event and calls the callbacks. `onCleanup` aborts.

  ```ts
  export interface MarkdownProps { text: string; headingOffset?: number; class?: string }
  export function Markdown(props: MarkdownProps): JSX.Element; // block tokenizer + inline tokenizer → Solid JSX nodes only; never innerHTML
  export function safeHref(href: string): string | null; // trim; new URL(href) protocol ∈ {"http:","https:","mailto:"} else null
  export interface ToolCallPillProps { part: ToolPart; class?: string }
  export interface ComposerAttachment { id: string; name: string; size: number; mimeType: string; status: "queued" | "uploading" | "ready" | "error"; previewUrl?: string }
  export interface AttachmentStripProps { attachments: ComposerAttachment[]; onRemove?: (id: string) => void; class?: string }
  export interface ComposerVoice { state: "idle" | "recording" | "transcribing"; elapsedMs?: number; onToggle: () => void }
  export interface ChatComposerProps { value?: string; onInput?: (v: string) => void; onSend: (text: string) => void; onStop?: () => void; streaming?: boolean; disabled?: boolean; placeholder?: string; allowAttachments?: boolean; accept?: string; onAttach?: (files: File[]) => void; attachments?: ComposerAttachment[]; onRemoveAttachment?: (id: string) => void; voice?: ComposerVoice; micSlot?: JSX.Element; class?: string }
  export function formatElapsed(ms: number): string; // m:ss
  export interface ChatMessageProps { message: UiMessage; onRetry?: (id: string) => void; onCopy?: (text: string) => void; renderContent?: (part: TextPart, message: UiMessage) => JSX.Element; class?: string }
  export interface ChatThreadProps { messages: UiMessage[]; streaming?: boolean; onRetry?: (id: string) => void; renderContent?: ChatMessageProps["renderContent"]; emptyState?: JSX.Element; class?: string }
  ```
  Composer layout, all inside a wrapper `div`:
  - `AttachmentStrip` (if any), then the row `div.flex items-end gap-1.5 rounded-2xl border border-input bg-card px-2 py-1.5`.
  - Row contents in order:
    1. Attach `IconButton` (`IconPaperclip`, `variant="ghost"`) plus the hidden file input.
    2. Textarea `flex-1 resize-none bg-transparent px-2 py-2 text-sm outline-none min-h-[40px] max-h-[160px]`.
    3. Mic button or `micSlot`.
    4. Send/Stop `button.h-9 w-9 rounded-full bg-primary text-primary-foreground` with `IconArrowUp` or `IconSquare`.
  - The placeholder defaults to "Message…". Escape while streaming calls `e.preventDefault()` so `ChatSidebar`'s Escape-to-close ignores it.

  Thread:
  - Scroll container: `flex-1 overflow-y-auto` with `role="log" aria-live="polite" aria-relevant="additions"`.
  - A `stick` signal tracks whether the user is at the bottom.
  - `createEffect` on `messages.length` and the last message's text length.
  - Jump pill: `absolute bottom-3 left-1/2 -translate-x-1/2 rounded-full bg-secondary px-3 py-1 text-xs shadow`.

  `GLOSSARY.md`: add
  - **Chat Composer:** the single-row message input (`<ChatComposer>`) combining attachment upload, auto-growing text, microphone input and send/stop controls. _Considered_: input bar, prompt box.

  Export everything from `src/ui/index.ts`.

- [ ] **Step 4: Verify passing**

  Run: `npx vitest run --project ui && npm run typecheck && npm run lint && npm run build && npm run test:coverage`
  Expected: PASS.

- [ ] **Step 5: Commit**
  ```bash
  git add src/ui/chat src/ui/index.ts GLOSSARY.md tests/ui/create-pelen-chat.test.tsx tests/ui/markdown.test.tsx tests/ui/chat-composer.test.tsx tests/ui/chat-message.test.tsx tests/ui/chat-thread.test.tsx
  git commit -m "feat(ui): add createPelenChat, XSS-safe markdown, single-row ChatComposer with upload+mic, message and thread"
  ```

---

### Task 11: `pelen/ui` chat surfaces (`<ChatSessionList>`, `<ChatPanel>`, `<ChatLauncher>`, resizable `<ChatSidebar>`)

**Complexity:** complex → `implementer-deep` · **Behavior to test:** tdd · **Dependencies:** Tasks 8, 10 · **Parallel with:** Task 12
**Glossary terms / seams preserved:** Chat Sidebar, Chat Session, Chat Composer.

**Files:**
- Create: `src/ui/chat/{chat-session-list,chat-panel,chat-launcher,chat-sidebar}.tsx`
- Modify: `src/ui/index.ts`
- Test: `tests/ui/chat-surfaces.test.tsx`, `tests/ui/chat-sidebar.test.tsx`

- [ ] **Step 1: Write failing tests**

  `chat-surfaces.test.tsx`:
  - `ChatSessionList sessions=[{id:"s1",title:"First",updatedAt,messageCount:2},{id:"s2",...}] activeId="s2"`: the "New chat" button calls `onNew`. Clicking "First" calls `onSelect("s1")`. "s2" has `aria-current="true"`. An empty list renders the EmptyState "No conversations yet". `loading` renders 3 Skeletons.
  - `ChatPanel chat={createPelenChat({ transport: scriptedTransport(...) })} variant="page"`:
    - Renders the thread and composer.
    - With no messages, `suggestions={["What is pelen?"]}` renders a chip that sends that text on click.
    - The `notice` slot renders above the thread.
    - `variant="drawer"` has class `h-full`.
    - `composer={{ allowAttachments: true, voice }}` forwards to `ChatComposer`.
    - Sending through the composer shows the streamed reply.

  `chat-sidebar.test.tsx` (set `window.innerWidth = 1600`):
  - **Launcher:** `<ChatLauncher open={false} onOpen={fn} />` renders a button labelled "Open assistant" with classes `fixed right-4 bottom-4 z-40 size-12 rounded-full shadow-lg`. Clicking calls `onOpen`. With `open` true or `hidden` set, it is not rendered.
  - **Focus restoration:** with an `open` signal, render the launcher and the sidebar. Click the launcher, then close the sidebar through its "Close assistant" button. `document.activeElement` is the launcher.
  - **Sidebar:**
    - It is an `aside[role="complementary"]` labelled "Assistant", with classes `fixed top-0 right-0 z-40 h-dvh w-full md:w-[var(--pelen-chat-width)]` and `style --pelen-chat-width: 420px` by default.
    - The separator has `role="separator"`, `aria-orientation="vertical"`, `aria-valuemin="340"`, `aria-valuemax="760"`, `aria-valuenow="420"` and `tabindex="0"`.
  - **Drag:** `pointerdown` at clientX 1000, `pointermove` to 900, `pointerup` gives width 520, and `localStorage["pelen-chat-width"] === "520"`. Dragging to clientX 0 clamps at `min(760, floor(0.75 * 1600)) = 760`; dragging far right clamps at 340.
  - **viewport clamp:** with `window.innerWidth = 800`, the max becomes `max(340, min(760, 600)) = 600`.
  - **Keyboard:** `ArrowLeft` on the separator increases the width by 16; `ArrowRight` decreases it by 16; `Shift+ArrowLeft` increases it by 64. The value persists.
  - Double-clicking the separator resets to 420 and persists.
  - **Persistence:** the initial width is read from `localStorage` (`"600"` gives 600; `"9999"` clamps to 760; `"abc"` gives 420).
  - **Escape:** Escape on `document` while open calls `onClose`. An Escape event with `defaultPrevented` (dispatched by a composer that is streaming) does not.
  - **Header actions:** `expandHref="/assistant"` renders a link labelled "Open full page"; `onNewChat` renders "New chat"; "Close assistant" calls `onClose`.
  - `open={false}` renders nothing.
  - **Accessibility:** the open sidebar containing a `ChatPanel` passes `axe`.

- [ ] **Step 2: Run tests to verify failure**

  Run: `npx vitest run --project ui tests/ui/chat-surfaces.test.tsx tests/ui/chat-sidebar.test.tsx`
  Expected: FAIL. `Cannot find module '../../src/ui/chat/chat-sidebar.js'`.

- [ ] **Step 3: Implement**
  ```ts
  export interface ChatSessionListProps { sessions: ChatSessionSummary[]; activeId?: string; onSelect: (id: string) => void; onNew: () => void; loading?: boolean; class?: string }
  export interface ChatPanelProps { chat: PelenChat; variant?: "panel" | "page" | "drawer"; title?: JSX.Element; header?: JSX.Element; notice?: JSX.Element; emptyState?: JSX.Element; suggestions?: string[]; composer?: Omit<ChatComposerProps, "onSend" | "onStop" | "streaming">; renderContent?: ChatMessageProps["renderContent"]; class?: string }
  export interface ChatLauncherProps { open: boolean; onOpen: () => void; hidden?: boolean; label?: string; class?: string }
  export interface ChatSidebarProps { open: boolean; onClose: () => void; title?: string; expandHref?: string; link?: ShellLink; onNewChat?: () => void; minWidth?: number; maxWidth?: number; defaultWidth?: number; storageKey?: string; class?: string; children: JSX.Element }
  export function clampChatWidth(width: number, min: number, max: number, viewportWidth: number): number; // upper = max(min, min(max, floor(0.75*vw))); return min(max(round(width), min), upper)
  ```
  Launcher focus restoration: keep a `ref`. `createEffect(on(() => props.open, (open, prev) => { if (prev === true && open === false) queueMicrotask(() => ref?.focus()); }))`.

  Sidebar:
  - A `width` signal initialized from `safeReadNumber(localStorage, storageKey)` and clamped; the defaults are `minWidth` 340, `maxWidth` 760, `defaultWidth` 420 and `storageKey` `"pelen-chat-width"`.
  - A `window` `resize` listener re-clamps.
  - Pointer handlers on the handle (`div.absolute inset-y-0 left-0 hidden w-1.5 -translate-x-1/2 cursor-col-resize hover:bg-primary/40 md:block`) use `setPointerCapture` when available. Each move sets `startWidth + (startX - e.clientX)`; `pointerup` persists.
  - The Escape listener is attached to `document` while open and ignores `e.defaultPrevented`.
  - On open, focus the aside (`tabindex="-1"`).
  - Header: `flex h-12 items-center gap-1 border-b border-border px-3`, then the title, then an `ml-auto` action group.
  - Aside classes: `fixed top-0 right-0 z-40 flex h-dvh w-full flex-col border-l border-border bg-background shadow-xl md:w-[var(--pelen-chat-width)]`.

  Export everything from `src/ui/index.ts`.

- [ ] **Step 4: Verify passing**

  Run: `npx vitest run --project ui && npm run typecheck && npm run lint && npm run build && npm run test:coverage`
  Expected: PASS.

- [ ] **Step 5: Commit**
  ```bash
  git add src/ui/chat src/ui/index.ts tests/ui/chat-surfaces.test.tsx tests/ui/chat-sidebar.test.tsx
  git commit -m "feat(ui): add ChatPanel, ChatSessionList, ChatLauncher, and horizontally resizable ChatSidebar"
  ```

---

### Task 12: `pelen/ui` AI Settings UI (`<AiSettingsPanel>`, `<ModelPicker>`, `<ProviderStatusList>`)

**Complexity:** standard → `implementer` · **Behavior to test:** tdd · **Dependencies:** Tasks 6, 8 · **Parallel with:** Tasks 9, 10, 11
**Glossary terms / seams preserved:** AI Settings Snapshot, Model Override, Quick Pick, Ladder, Cooldown, Catalog, Capability. The UI consumes only the DTO types from `pelen/chat`.

**Files:**
- Create: `src/ui/ai/{ai-settings-panel,model-picker,provider-status-list}.tsx`, `src/ui/ai/create-ai-settings.ts`
- Modify: `src/ui/index.ts`
- Test: `tests/ui/ai-settings.test.tsx`, `tests/ui/fixtures/ai-settings.ts`

- [ ] **Step 1: Write failing tests**

  The fixture snapshot `defaultsSnapshot` has:
  - `source: "defaults"`, effective `anthropic`/`claude-x`, ladder `["anthropic","openai","opencode-go"]`.
  - Providers: anthropic `ready`, openai `cooldown` until `2026-12-06T21:00:00.000Z`, opencode-go `unconfigured`.
  - A catalog of 5 models with mixed capabilities and 3 quick picks.

  `overrideSnapshot` is the same with `source: "override"`, `override` set and effective `openai`/`gpt-x`.

  Tests:
  - **Active model card:**
    - The badge reads "Deployment Defaults" or "Model Override".
    - The effective `provider / model` appears in a `font-mono` element.
    - The ladder summary reads "anthropic → openai → opencode-go".
    - `overrideSnapshot` (effective provider in cooldown) shows a warning Alert containing "currently unavailable" and a `<time datetime="2026-12-06T21:00:00.000Z">`.
    - `effective: null` shows the same warning.
  - **ModelPicker:**
    - The quick picks grid has classes `grid`, `sm:grid-cols-2` and `lg:grid-cols-3`, inside `role="radiogroup"` labelled "Quick picks".
    - Each card shows capability badges ("Vision", "Tools", "JSON") only for the tags it has.
    - Selecting a card sets `aria-checked`.
    - Typing "gpt" in "Search models" filters the catalog to matching `provider/model/label` rows (case-insensitive). A no-match query shows "No models match".
    - "Save Override" is disabled until the selection differs from the current override. Clicking it calls `onSaveOverride({ provider, model })`.
    - "Reset to Defaults" is disabled when `source === "defaults"`; with `overrideSnapshot` it calls `onResetOverride()`.
  - **ProviderStatusList:**
    - Rows are ordered by ladder.
    - Badges: "ready" uses `bg-success`, "cooldown" uses `bg-warning` with "until" and a `<time>`, "unconfigured" uses the outline variant.
    - "Refresh" calls `onRefresh`. `refreshing` disables it and shows a Spinner.
  - **Endpoint mode:** use a fake `fetch`.
    - `<AiSettingsPanel endpoint="/api/ai/settings" fetch={f} />` shows Skeletons and then the content after `GET /api/ai/settings`.
    - Save sends `PUT` with JSON `{provider, model}` and `content-type: application/json`, then re-renders from the response.
    - Reset sends `DELETE`.
    - Refresh re-sends `GET`.
    - A failed GET shows the destructive Alert "Could not load AI settings." with a "Try again" button.
  - **Accessibility:** the panel with `overrideSnapshot` passes `axe`.

- [ ] **Step 2: Run tests to verify failure**

  Run: `npx vitest run --project ui tests/ui/ai-settings.test.tsx`
  Expected: FAIL. `Cannot find module '../../src/ui/ai/ai-settings-panel.js'`.

- [ ] **Step 3: Implement**
  ```ts
  export interface CreateAiSettingsOptions { endpoint: string; fetch?: typeof fetch }
  export interface AiSettingsController { snapshot: Accessor<AiSettingsSnapshot | undefined>; loading: Accessor<boolean>; error: Accessor<boolean>; saving: Accessor<boolean>; refresh(): Promise<void>; save(o: AiModelOverride): Promise<void>; reset(): Promise<void> }
  export function createAiSettings(opts: CreateAiSettingsOptions): AiSettingsController;
  export interface AiSettingsPanelProps { snapshot?: AiSettingsSnapshot; endpoint?: string; fetch?: typeof fetch; onSaveOverride?: (o: AiModelOverride) => void | Promise<void>; onResetOverride?: () => void | Promise<void>; onRefresh?: () => void | Promise<void>; class?: string }
  export interface ModelPickerProps { catalog: AiCatalogModel[]; quickPicks: AiQuickPick[]; current: AiModelOverride | null; source: AiSettingsSnapshot["source"]; onSave: (o: AiModelOverride) => void | Promise<void>; onReset: () => void | Promise<void>; saving?: boolean; class?: string }
  export interface ProviderStatusListProps { providers: AiProviderStatus[]; ladder: string[]; onRefresh?: () => void | Promise<void>; refreshing?: boolean; class?: string }
  ```
  - Panel layout: `grid gap-6`, holding three `Card`s (Active AI Model, Choose a model, Providers).
  - Capability labels: `{ vision: "Vision", tools: "Tools", json: "JSON" }`.
  - Times are formatted with `new Intl.DateTimeFormat(undefined, { hour: "2-digit", minute: "2-digit" })` inside `<time datetime={iso}>`.
  - Fetch calls send `accept: application/json`. Non-2xx responses set `error(true)` and never render the response text.

  Export everything from `src/ui/index.ts`.

- [ ] **Step 4: Verify passing**

  Run: `npx vitest run --project ui && npm run typecheck && npm run lint && npm run build && npm run test:coverage`
  Expected: PASS.

- [ ] **Step 5: Commit**
  ```bash
  git add src/ui/ai src/ui/index.ts tests/ui/ai-settings.test.tsx tests/ui/fixtures/ai-settings.ts
  git commit -m "feat(ui): add Lothendil-inspired AiSettingsPanel, ModelPicker, and ProviderStatusList"
  ```

---

### Task 13: `pelen/skills`, boundary tests, and public API tests

**Complexity:** standard → `implementer` · **Behavior to test:** tdd · **Dependencies:** Tasks 1–12
**Glossary terms / seams preserved:** Agent Skill, Entry Point, Optional Peer. This task enforces the full import-direction matrix.

**Files:**
- Create:
  - Skills: `skills/pelen/SKILL.md`, `skills/pelen-themes/SKILL.md`, `skills/pelen-ai/SKILL.md`, `skills/pelen-chat/SKILL.md`, `skills/pelen-ui/SKILL.md`
  - `src/skills/data.ts` (generated, committed), `src/skills/index.ts`, `scripts/build-skills.mjs`
- Modify: `package.json` (`files` adds `"skills"`, `./skills` export, build adds the skills check)
- Test: `tests/skills/skills.test.ts`, `tests/boundaries.test.ts`, `tests/public-api.test.ts`, `tests/ui/public-api.test.tsx` (snapshots are generated under `tests/__snapshots__/` and `tests/ui/__snapshots__/`)

- [ ] **Step 1: Write failing tests**

  `tests/skills/skills.test.ts`:
  - `listSkills().map((s) => s.name)` equals `["pelen", "pelen-themes", "pelen-ai", "pelen-chat", "pelen-ui"]`.
  - Every skill satisfies all of these:
    - `content` starts with `---\nname: <name>\ndescription: `.
    - The description starts with `"Use when"` and is 20–1024 characters long.
    - The body contains a `# ` heading.
    - `content` is under 12,000 bytes.
    - `path === "skills/<name>/SKILL.md"`.
    - `content === readFileSync(path)`. This is the drift check that keeps `src/skills/data.ts` in sync.
  - `getSkill("pelen-ui")?.name === "pelen-ui"` and `getSkill("nope") === undefined`.
  - Required facts per skill (assert `content.includes`):
    - `pelen`: every Entry Point specifier (`pelen/ai`, `pelen/themes`, `pelen/chat`, `pelen/chat/server`, `pelen/ui`, `pelen/skills`), `@import "pelen/themes/tailwind.css"`, `@import "pelen/ui/tailwind.css"` and `peerDependencies`.
    - `pelen-themes`: `tokyo-night`, `rose-pine`, `light`, `--chart-0`, `THEME_INLINE_SCRIPT`, `themes.css`, `initTheme`.
    - `pelen-ai`: `pelen(`, `PelenError`, `KerfError`, `fileCooldownStore`, `cooldowns.json`, `kerf`.
    - `pelen-chat`: all 9 Chat Event type names, `x-pelen-chat`, `createChatHandler`, `createHonoChatRoute`, `ChatSessionStore`, `createAiSettingsHandler`, `scriptedTransport`, `maxToolSteps`.
    - `pelen-ui`: `AppShell`, `ChatLauncher`, `ChatSidebar`, `ChatPanel`, `ChatComposer`, `AiSettingsPanel`, `createPelenChat`, and all 25 primitive names (`Button`, `IconButton`, `Badge`, `Card`, `Input`, `Textarea`, `Label`, `Field`, `Select`, `Switch`, `Checkbox`, `Tabs`, `Dialog`, `Sheet`, `Popover`, `DropdownMenu`, `Tooltip`, `Toast`, `Alert`, `EmptyState`, `Skeleton`, `Spinner`, `Separator`, `Table`, `Kbd`).
  - No skill content matches `/from ["'](\.\.\/)+src\//`.

  `tests/boundaries.test.ts`:
  - Recursively collect `src/**/*.{ts,tsx}`. Extract specifiers with:
    ```ts
    const RE = /(?:import|export)\s+(?:type\s+)?(?:[^'"]*?\sfrom\s+)?["']([^"']+)["']|import\(\s*["']([^"']+)["']\s*\)/g;
    ```
  - Classify each specifier:
    - Relative specifiers resolve to a top-level area: `ai`, `themes`, `chat`, `chat/server`, `ui` or `skills`. `src/chat/server/**` counts as `chat/server`.
    - Bare specifiers: `node:*` is `builtin`; anything else is `pkg:<name>`.
  - Assert this matrix:
    - `ai`: internal `ai` only; bare `openai` and `node:*` only.
    - `themes`: internal `themes` only; no bare imports.
    - `chat`: internal `chat` only; no bare imports and no `node:`.
    - `chat/server`: internal `chat`, `chat/server` and `ai`; bare `node:*` only.
    - `ui`: internal `ui`, plus `themes` and `chat` only through `index.js`; bare `solid-js`, `solid-js/web`, `solid-js/store`, `@kobalte/core` and subpaths, `clsx`, `tailwind-merge`, `class-variance-authority`; no `node:`.
    - `skills`: internal `skills` only; bare `node:*` only.
    - `src/index.ts`: only `./ai/index.js`.
  - **Built output:** every `.js` and `.d.ts` file under `dist/` outside `dist/ui/` does not contain `solid-js` or `@kobalte`. `dist/ui/index.js` imports `pelen/themes`, not a bundled copy: it contains `from "pelen/themes"` and does not contain `localStorage.getItem("pelen-theme")`.

  `tests/public-api.test.ts` (node project, built `dist`):
  - For each of `../dist/index.js`, `ai/index.js`, `themes/index.js`, `chat/index.js`, `chat/server/index.js` and `skills/index.js`, `expect(Object.keys(mod).sort()).toMatchSnapshot()`.
  - `Object.keys(root)` equals `Object.keys(ai)`.
  - Must-have names via `expect.arrayContaining`:
    - ai: `["pelen","createRouter","PelenError","ModelNotAllowedError","RoutesExhaustedError","PELEN_VERSION","PELEN_USER_AGENT","kerf","KerfError","KERF_VERSION","KERF_USER_AGENT","anthropic","openai","opencodeGo","custom","openaiCompatible","lmstudio","fileCooldownStore","memoryCooldownStore"]`
    - themes: `["THEMES","THEME_IDS","PALETTES","SEMANTIC_TOKENS","CHART_TOKENS","TYPOGRAPHY","initTheme","setTheme","getTheme","subscribeTheme","resolveTheme","themeInlineScript","THEME_INLINE_SCRIPT"]`
    - chat: `["encodeSSE","createSSEParser","parseChatEvent","reduceChat","initialChatState","sseTransport","scriptedTransport","scriptedReply","streamChat","CHAT_PROTOCOL_HEADER","CHAT_PROTOCOL_VERSION"]`
    - chat/server: `["createSSEResponse","createChatHandler","createHonoChatRoute","createAiSettingsHandler","memorySessionStore","toChatError","SAFE_CHAT_ERROR_MESSAGES","runToolLoop","defaultRouterStreamAdapter"]`
    - skills: `["PELEN_SKILLS","listSkills","getSkill"]`

  `tests/ui/public-api.test.tsx` (ui project; the `pelen/themes` and `pelen/chat` aliases are already configured):
  - `import * as ui from "../../dist/ui/index.js"`, then `Object.keys(ui).sort()` matches the snapshot.
  - It contains every component name from the spec: the 25 primitives plus `ThemeSwitcher`, `AppShell`, `SidebarNav`, `MobileTopbar`, `PageHeader`, `createPelenChat`, `Markdown`, `ToolCallPill`, `AttachmentStrip`, `ChatComposer`, `ChatMessage`, `ChatThread`, `ChatSessionList`, `ChatPanel`, `ChatLauncher`, `ChatSidebar`, `AiSettingsPanel`, `ModelPicker`, `ProviderStatusList`, `createAiSettings`, `cn` and `createTheme`.

- [ ] **Step 2: Run tests to verify failure**

  Run: `npm run build && npx vitest run tests/skills tests/boundaries.test.ts tests/public-api.test.ts && npx vitest run --project ui tests/ui/public-api.test.tsx`
  Expected: FAIL. `Cannot find module '../../src/skills/index.js'`, and `dist/skills/index.js` is missing.

- [ ] **Step 3: Implement**

  Each `skills/<name>/SKILL.md` uses YAML frontmatter (`name`, `description` starting "Use when …") and these sections, in this order:
  1. `# <Title>`
  2. `## When to use`
  3. `## Install`
  4. `## Core API` (code blocks using public specifiers only)
  5. `## Composition rules`
  6. `## Anti-patterns`

  Each one includes the required facts listed in Step 1. In particular:
  - `pelen-ai` has a "Migrating from kerf" table: `kerf()` → `pelen()`, `KerfError` → `PelenError`, the cooldown path `~/.cache/kerf` → `~/.cache/pelen` (read-only fallback), and the user agent `Kerf/` → `Pelen/`.
  - `pelen-ui` lists every primitive with a one-line purpose and shows the ChatLauncher + ChatSidebar + ChatPanel composition snippet.

  `scripts/build-skills.mjs`:
  - Reads `skills/*/SKILL.md` in the fixed order `pelen`, `pelen-themes`, `pelen-ai`, `pelen-chat`, `pelen-ui`.
  - Validates the frontmatter (exits 1 with a message when invalid).
  - Renders `src/skills/data.ts`:
    ```ts
    // Generated by scripts/build-skills.mjs. Do not edit.
    export const SKILL_SOURCES = [
      { name: "pelen", description: "...", path: "skills/pelen/SKILL.md", content: "<JSON-escaped>" },
      // …
    ] as const;
    ```
    Content is written with `JSON.stringify`.
  - `--write` writes the file. `--check` exits 1 when the rendered output differs from the committed file.

  `src/skills/index.ts`:
  ```ts
  import { SKILL_SOURCES } from "./data.js";
  export type SkillName = "pelen" | "pelen-themes" | "pelen-ai" | "pelen-chat" | "pelen-ui";
  export interface PelenSkill { name: SkillName; description: string; path: `skills/${SkillName}/SKILL.md`; content: string }
  export const PELEN_SKILLS: readonly PelenSkill[] = SKILL_SOURCES as unknown as readonly PelenSkill[];
  export function listSkills(): readonly Omit<PelenSkill, "content">[] { return PELEN_SKILLS.map(({ content: _c, ...meta }) => meta); }
  export function getSkill(name: string): PelenSkill | undefined { return PELEN_SKILLS.find((s) => s.name === name); }
  ```
  `package.json`:
  - `"files": ["dist", "skills", "README.md", "LICENSE"]`.
  - Export `"./skills": { "types": "./dist/skills/index.d.ts", "import": "./dist/skills/index.js" }`.
  - Prefix the `build` script after `clean` with `node scripts/build-skills.mjs --check &&`.
  - Add `"skills:write": "node scripts/build-skills.mjs --write"`.

  Run `npm run skills:write` once and commit the generated `src/skills/data.ts`. Generate the snapshots with `npx vitest run -u tests/public-api.test.ts` and `npx vitest run --project ui -u tests/ui/public-api.test.tsx`, then review the snapshot files.

- [ ] **Step 4: Verify passing**

  Run: `npm run build && npm test && npm run typecheck && npm run lint && npm run test:coverage && bun --bun run test:bun && npm pack --dry-run | grep -E "skills/pelen-ui/SKILL.md|dist/skills/index.js"`
  Expected: all PASS, and the dry-run lists both skill files and the `dist/skills` files.

- [ ] **Step 5: Commit**
  ```bash
  git add skills src/skills scripts/build-skills.mjs tests/skills tests/boundaries.test.ts tests/public-api.test.ts tests/ui/public-api.test.tsx tests/__snapshots__ tests/ui/__snapshots__ package.json
  git commit -m "feat(skills): ship pelen agent skills via pelen/skills; enforce import boundaries and public API snapshots"
  ```

---

### Task 14: GitHub Pages docs site (`site/`)

**Complexity:** complex → `implementer-deep` · **Behavior to test:** tdd · **Dependencies:** Task 13 · **Parallel with:** Task 15
**Glossary terms / seams preserved:** Entry Point, Agent Skill, Theme, Scripted Transport, App Shell, Chat Sidebar. Constraint: public-specifier dogfooding (`site/` imports only `pelen/*`).

**Files:**
- Create:
  - Site shell and config: `site/index.html`, `site/vite.config.ts`, `site/tsconfig.json`, `site/src/main.tsx`, `site/src/app.tsx`, `site/src/styles.css`
  - Routes: `site/src/routes/{home,getting-started,themes,ai,chat,components-index,component-page,skills,not-found}.tsx`
  - Docs components: `site/src/docs/{doc-prose,copy-markdown-button,theme-strip,code-block,props-table}.tsx`
  - Registry: `site/src/registry/previews.tsx`
  - Content: `site/content/{index,getting-started,themes,ai,chat,components,skills}.md`, `site/content/components.json`
  - Scripts: `scripts/lib/site-docs.mjs`, `scripts/lib/site-docs.d.mts`, `scripts/extract-api.mjs`, `scripts/site-postbuild.mjs`
- Modify:
  - `package.json`: devDependencies `@solidjs/router`, `@tailwindcss/vite`, `marked`; scripts `site:dev`, `site:build`; `typecheck` also checks the site.
  - `eslint.config.mjs`: ignores and `no-restricted-imports`.
  - `.gitignore`: `site/dist/`, `site/generated/`.
- Test: `tests/site/site-docs.test.ts`, `tests/site/extract-api.test.ts`, `tests/dogfood.test.ts`

- [ ] **Step 1: Write failing tests**

  `tests/site/extract-api.test.ts`:
  - `extractApi("src/ui/index.ts")` returns an object where:
    - `ButtonProps.props` includes `{ name: "loading", required: false, type: "boolean | undefined" }` with a non-empty description.
    - `ChatSidebarProps` includes `minWidth` with `default: "340"`, `maxWidth` `"760"`, `defaultWidth` `"420"` and `storageKey` `"\"pelen-chat-width\""`.
    - `ChatComposerProps` includes `voice`, `onAttach` and `allowAttachments`.
    - Inherited DOM/JSX attributes are excluded: `ButtonProps` has no `onClick` entry.
  - Every `propsInterface` named in `site/content/components.json` exists in the result.

  `tests/site/site-docs.test.ts`:
  - `site/content/components.json` has one entry per public UI component: every slug from the registry list (`button`, `icon-button`, `badge`, `card`, `input`, `textarea`, `label`, `field`, `select`, `switch`, `checkbox`, `tabs`, `dialog`, `sheet`, `popover`, `dropdown-menu`, `tooltip`, `toast`, `alert`, `empty-state`, `skeleton`, `spinner`, `separator`, `table`, `kbd`, `theme-switcher`, `app-shell`, `sidebar-nav`, `mobile-topbar`, `page-header`, `markdown`, `tool-call-pill`, `attachment-strip`, `chat-composer`, `chat-message`, `chat-thread`, `chat-session-list`, `chat-panel`, `chat-launcher`, `chat-sidebar`, `ai-settings-panel`, `model-picker`, `provider-status-list`).
  - Each entry has `slug`, `name`, `export`, `category` (one of `primitives`, `layout`, `chat`, `ai`), `description`, `usage` (TSX string importing from `"pelen/ui"`) and `propsInterface`.
  - `siteRoutes(components)` equals `["/", "/getting-started", "/themes", "/ai", "/chat", "/components", "/skills", ...components.map((c) => "/components/" + c.slug)]`.
  - `buildLlmsTxt({ baseUrl: "https://dennisloska.github.io/pelen/", docs, components, skills })`:
    - Starts with `"# pelen\n\n> "`.
    - Contains a `## Docs` section linking `https://dennisloska.github.io/pelen/docs/getting-started.md`.
    - Contains `## Components` linking `…/docs/components/chat-sidebar.md`.
    - Contains `## Skills` linking `…/skills/pelen-ui.md` with the skill description.
  - `buildLlmsFull(...)` contains every docs markdown body, every component markdown and every skill body, separated by `\n\n---\n\n`.
  - `renderComponentMarkdown(entry, api)` contains `# ChatSidebar`, a fenced `tsx` usage block, and a props table header `| Prop | Type | Default | Description |`.

  `tests/dogfood.test.ts`:
  - For every `.ts`, `.tsx`, `.js` and `.mjs` file under `site/` and `demo/` (excluding `node_modules`, `dist`, `generated`), no relative import resolves inside `<root>/src/`, and no bare import starts with `pelen/` unless it is a public subpath key in `package.json` `exports`.
  - If `demo/` does not exist yet, the test checks only `site/`. Use `existsSync`.

- [ ] **Step 2: Run tests to verify failure**

  Run: `npx vitest run tests/site tests/dogfood.test.ts`
  Expected: FAIL. `Cannot find module '../../scripts/lib/site-docs.mjs'` and `ENOENT site/content/components.json`.

- [ ] **Step 3: Implement**

  `scripts/lib/site-docs.mjs` (`// @ts-check`, JSDoc-typed) exports `extractApi`, `siteRoutes`, `buildLlmsTxt`, `buildLlmsFull` and `renderComponentMarkdown`. `scripts/lib/site-docs.d.mts` declares them:
  ```ts
  export interface ApiProp { name: string; type: string; required: boolean; description: string; default?: string }
  export type ApiJson = Record<string, { props: ApiProp[] }>;
  export interface ComponentEntry { slug: string; name: string; export: string; category: "primitives" | "layout" | "chat" | "ai"; description: string; usage: string; propsInterface: string }
  export interface DocPage { slug: string; title: string; summary: string; markdown: string }
  export interface SkillDoc { name: string; description: string; content: string }
  export function extractApi(entryFile: string): ApiJson;
  export function siteRoutes(components: ComponentEntry[]): string[];
  export function buildLlmsTxt(o: { baseUrl: string; docs: DocPage[]; components: ComponentEntry[]; skills: SkillDoc[] }): string;
  export function buildLlmsFull(o: { docs: DocPage[]; components: ComponentEntry[]; api: ApiJson; skills: SkillDoc[] }): string;
  export function renderComponentMarkdown(entry: ComponentEntry, api: ApiJson): string;
  ```
  `extractApi`:
  - `ts.createProgram([entryFile], { jsx: ts.JsxEmit.Preserve, jsxImportSource: "solid-js", module: ts.ModuleKind.NodeNext, moduleResolution: ts.ModuleResolutionKind.NodeNext, strict: true, skipLibCheck: true })`.
  - For each exported symbol of the entry ending in `Props` that resolves to an interface, iterate `checker.getPropertiesOfType(type)` and keep only properties whose declarations all live under `src/ui/`.
  - `type` is `checker.typeToString(checker.getTypeOfSymbolAtLocation(p, decl))`. `description` is `ts.displayPartsToString(p.getDocumentationComment(checker))`. `default` is the text of the `@default` JSDoc tag.

  `scripts/extract-api.mjs`:
  - Fails with "Run `npm run build` first" if `dist/ui/index.jsx` is missing.
  - Writes `site/generated/api.json`, `site/generated/docs/components/<slug>.md`, `site/generated/llms.txt` and `site/generated/llms-full.txt`.
  - Docs come from `site/content/*.md`: the title is the first `# ` line and the summary is the first paragraph.
  - Skills come from `import { PELEN_SKILLS } from "pelen/skills"` (self-reference resolves to `dist`).
  - `baseUrl` is `process.env.PELEN_SITE_URL ?? "https://dennisloska.github.io/pelen/"`.

  `scripts/site-postbuild.mjs`:
  - Copies `site/generated/llms.txt` and `site/generated/llms-full.txt` to `site/dist/`.
  - Copies `site/content/*.md` to `site/dist/docs/` and `site/generated/docs/components/*.md` to `site/dist/docs/components/`.
  - Copies each skill to `site/dist/skills/<name>.md` and writes the combined `site/dist/skills/pelen-skills.md`.
  - For each route from `siteRoutes()` except `/`, copies `site/dist/index.html` to `site/dist/<route>/index.html`. Copies it to `site/dist/404.html` too.

  `site/vite.config.ts`:
  ```ts
  import { fileURLToPath } from "node:url";
  import { defineConfig } from "vite";
  import solid from "vite-plugin-solid";
  import tailwindcss from "@tailwindcss/vite";
  import { THEME_INLINE_SCRIPT } from "pelen/themes";
  const dist = fileURLToPath(new URL("../dist/", import.meta.url));
  export default defineConfig({
    base: process.env.PELEN_BASE ?? "/pelen/",
    plugins: [solid(), tailwindcss(), { name: "pelen-prepaint", transformIndexHtml: (html) => html.replace("<!--pelen-prepaint-->", `<script>${THEME_INLINE_SCRIPT}</script>`) }],
    resolve: {
      alias: [
        { find: /^pelen\/ui$/, replacement: `${dist}ui/index.jsx` },
        { find: /^pelen\/ui\/tailwind\.css$/, replacement: `${dist}ui/tailwind.css` },
        { find: /^pelen\/themes\/(themes|tailwind)\.css$/, replacement: `${dist}themes/$1.css` },
        { find: /^pelen\/(ai|themes|chat|skills)$/, replacement: `${dist}$1/index.js` },
        { find: /^pelen\/chat\/server$/, replacement: `${dist}chat/server/index.js` },
      ],
      dedupe: ["solid-js", "@kobalte/core"],
    },
    build: { outDir: "dist", emptyOutDir: true },
  });
  ```
  `site/tsconfig.json`: `jsx: "preserve"`, `jsxImportSource: "solid-js"`, `module: "ESNext"`, `moduleResolution: "Bundler"`, `strict`, `types: ["vite/client"]`, and type-only `paths` for `pelen`, `pelen/ai`, `pelen/themes`, `pelen/chat`, `pelen/chat/server`, `pelen/ui` and `pelen/skills` pointing at `../src/**/index.ts`. Include `src` and `vite.config.ts`. Source code still uses only `pelen/*` specifiers.

  `site/index.html`: `<html lang="en">`, `<!--pelen-prepaint-->` in `<head>`, Google Fonts links for Plus Jakarta Sans and JetBrains Mono, and `<div id="root">`.

  `site/src/styles.css`: `@import "tailwindcss"; @import "pelen/themes/tailwind.css"; @import "pelen/ui/tailwind.css"; @source "./";`

  `site/src/app.tsx`:
  - `<Router base={import.meta.env.BASE_URL.replace(/\/$/, "")} root={Layout}>`.
  - `Layout` wraps `<AppShell>` with `currentPath={useLocation().pathname}`, a `link` adapter to `@solidjs/router` `<A>`, and nav sections "Docs" (Overview, Getting Started, Themes, AI, Chat, Skills) and "Components" (Browse).
  - `<Toaster />`.

  Pages:
  - **`home`:** hero; the `npm install pelen` command with copy; inline `ThemeSwitcher`; five module cards (ai, themes, chat, ui, skills); a live mini preview containing `<ChatPanel chat={createPelenChat({ transport: scriptedTransport({ script: (r) => scriptedReply(...) }) })} variant="panel" suggestions={[...]} />`, `<AiSettingsPanel snapshot={demoSnapshot} …local handlers />` and a primitives row.
  - **`getting-started`, `themes`, `ai`, `chat`, `skills`:** render `DocProse` with `md={import("../../content/<page>.md?raw")}`, using `marked` on trusted repo content. The page header holds a `CopyMarkdownButton` that fetches `${BASE_URL}docs/<page>.md`, writes it to the clipboard, toasts "Markdown copied", and offers an "LLM view" link to the raw `.md`.
    - `themes` adds interactive swatches and a live computed token table (`getComputedStyle(document.documentElement).getPropertyValue("--" + token)` for every `SEMANTIC_TOKENS` and `CHART_TOKENS` entry).
    - `skills` lists `PELEN_SKILLS` from `pelen/skills` with a description, a copy-able `cp -r node_modules/pelen/skills/* .agents/skills/` command, a `curl -O ${origin}${BASE_URL}skills/<name>.md` command, a preview (`DocProse`) and a download link per skill, plus the combined bundle link.
  - **`components-index`:** a grid grouped by category from `components.json`.
  - **`component-page`:**
    - Looks up the slug and shows not-found for an unknown one.
    - Renders the live `previews[slug]` component.
    - `ThemeStrip` renders the same preview in three `div[data-theme="tokyo-night" | "rose-pine" | "light"]` containers side by side (`grid md:grid-cols-3`).
    - `CodeBlock` holds `usage` with copy. `PropsTable` reads from `site/generated/api.json`, imported as JSON.
    - The header has `CopyMarkdownButton` for `docs/components/<slug>.md`.
  - **`site/src/registry/previews.tsx`:** `export const previews: Record<string, Component>`, one interactive preview per slug from `components.json`.

  `package.json` scripts:
  ```json
  "typecheck": "tsc --noEmit -p tsconfig.json && tsc --noEmit -p site/tsconfig.json",
  "site:dev": "node scripts/extract-api.mjs && vite site",
  "site:build": "node scripts/extract-api.mjs && vite build site && node scripts/site-postbuild.mjs"
  ```
  `eslint.config.mjs`:
  - Add ignores `site/dist/`, `site/generated/`, `demo/dist/`, `demo/node_modules/`.
  - Add a config block for `files: ["site/**/*.{ts,tsx}", "demo/**/*.{ts,tsx}"]` with:
    ```js
    rules: { "no-restricted-imports": ["error", { patterns: [{ regex: "^(\\.\\./)+src(/|$)", message: "site/ and demo/ must import public pelen/* specifiers only." }] }] }
    ```

- [ ] **Step 4: Verify passing**

  Run: `npm run build && npx vitest run tests/site tests/dogfood.test.ts && npm run typecheck && npm run lint && PELEN_BASE=/pelen/ npm run site:build && ls site/dist/llms.txt site/dist/llms-full.txt site/dist/404.html site/dist/components/chat-sidebar/index.html site/dist/skills/pelen-ui.md site/dist/docs/getting-started.md site/dist/docs/components/button.md`
  Expected: tests, typecheck and lint PASS. `site:build` exits 0 and every listed file exists.

- [ ] **Step 5: Commit**
  ```bash
  git add site scripts/lib scripts/extract-api.mjs scripts/site-postbuild.mjs tests/site tests/dogfood.test.ts package.json package-lock.json eslint.config.mjs .gitignore
  git commit -m "feat(site): add GitHub Pages docs SPA with live 3-theme previews, prop tables, llms.txt, and skills downloads"
  ```

---

### Task 15: Local reference demo app (`demo/`)

**Complexity:** complex → `implementer-deep` · **Behavior to test:** tdd · **Dependencies:** Task 13 · **Parallel with:** Task 14
**Glossary terms / seams preserved:** Chat Handler, Chat Session Store, Tool Loop, Model Override, AI Settings Snapshot, App Shell, Chat Sidebar, Chat Composer, Scripted Transport. Constraints: zero secret leaks; public-specifier dogfooding.

**Files:**
- Create:
  - Package and config: `demo/package.json`, `demo/package-lock.json` (from `npm install`), `demo/tsconfig.json`, `demo/vite.config.ts`, `demo/vitest.config.ts`, `demo/index.html`, `demo/.env.example`, `demo/README.md`
  - Server: `demo/server/app.ts`, `demo/server/index.ts`, `demo/server/providers.ts`, `demo/server/tools.ts`, `demo/server/settings.ts`, `demo/server/mock-settings.ts`
  - Client: `demo/client/main.tsx`, `demo/client/app.tsx`, `demo/client/styles.css`, `demo/client/chat-context.tsx`, `demo/client/voice.ts`, `demo/client/attachments.ts`, `demo/client/pages/{dashboard,assistant,settings,components}.tsx`
- Modify: root `package.json` (`demo` script), `.gitignore` (`demo/.env`, `demo/node_modules/`, `demo/dist/`)
- Test: `demo/tests/app.test.ts`

- [ ] **Step 1: Write failing tests**

  `demo/tests/app.test.ts` (run inside `demo/` with its own Vitest):
  - `createApp({})`, `GET /api/health`: 200 `{ mode: "mock", providers: [], version: "0.2.0" }`.
  - `createApp({ ANTHROPIC_API_KEY: "sk-ant-test-SECRET" })`, `GET /api/health`: `{ mode: "live", providers: ["anthropic"] }`, and the raw body text does not contain `SECRET`.
  - `OPENAI_API_KEY` set gives `providers: ["openai"]`. Both keys give `["anthropic", "openai"]` in ladder order.
  - Mock mode, `POST /api/chat` with a valid body: 503 JSON `{ error: { code: "unavailable", retryable: false, message: "No AI provider keys configured; the client uses mock mode." } }`.
  - Mock mode, `GET /api/ai/settings`: 200 snapshot with `source: "defaults"` and 3 quick picks. `PUT` with a catalog model returns `source: "override"`. `DELETE` returns `defaults`. An unknown model gets 400.
  - Live mode (`ANTHROPIC_API_KEY` set, no network call made): `GET /api/ai/settings` returns a snapshot whose `JSON.stringify` never contains `SECRET`.
  - `tools` has 3 entries named `search_pelen_docs`, `get_server_time` and `run_demo_check`.
    - `get_server_time.execute({})` returns an object with an ISO `now`.
    - `search_pelen_docs.execute({ query: "sidebar" })` returns at least one hit mentioning `ChatSidebar`.
    - `run_demo_check.execute({})` returns `{ ok: true, themes: 3, skills: 5 }`.
  - No source file under `demo/server` or `demo/client` contains `console.log(process.env` or references `import.meta.env.*KEY`. Check this with a `readdirSync` scan.

- [ ] **Step 2: Run tests to verify failure**

  Run: `npm run build && npm --prefix demo install && npm --prefix demo test`
  Expected: FAIL. `Cannot find module '../server/app.js'`.

- [ ] **Step 3: Implement**

  `demo/package.json`:
  ```json
  {
    "name": "pelen-demo", "private": true, "type": "module",
    "scripts": {
      "dev": "node --env-file-if-exists=.env node_modules/vite/bin/vite.js",
      "build": "vite build", "typecheck": "tsc --noEmit -p tsconfig.json", "test": "vitest run"
    },
    "dependencies": {
      "pelen": "file:..", "solid-js": "^1.9.0", "@solidjs/router": "^0.15.0", "@kobalte/core": "^0.13.0",
      "clsx": "^2.1.1", "tailwind-merge": "^3.0.0", "class-variance-authority": "^0.7.1", "hono": "^4.0.0"
    },
    "devDependencies": {
      "vite": "<same major as root>", "vite-plugin-solid": "<same major as root>", "tailwindcss": "<same major as root>",
      "@tailwindcss/vite": "<same major as root>", "@hono/vite-dev-server": "^0.20.0", "typescript": "<same as root>",
      "@types/node": "<same as root>", "vitest": "<same as root>"
    }
  }
  ```
  Each `<same … as root>` is copied from the exact version range in the root `package.json` at implementation time, so the demo and the library stay in lockstep.

  `demo/vite.config.ts`:
  - Plugins: `solid()`, `tailwindcss()`, `devServer({ entry: "server/index.ts", exclude: [/^(?!\/api\/).*/] })` and the same `pelen-prepaint` `transformIndexHtml` plugin used in the site (inject `THEME_INLINE_SCRIPT` from `pelen/themes`).
  - `resolve.dedupe: ["solid-js", "@kobalte/core"]`.
  - `build.outDir: "dist"`.

  `demo/server/providers.ts`:
  ```ts
  export interface DetectedProviders { mode: "live" | "mock"; providers: string[]; router: Router | null }
  export function detectProviders(env: Record<string, string | undefined>): DetectedProviders;
  ```
  - `ANTHROPIC_API_KEY` set → `anthropic()`. `OPENAI_API_KEY` set → `openai()`. The OpenCode Go credential variable set → `opencodeGo()`. Use the exact variable name read by `src/ai`'s `opencodeGo()`; if it accepts an explicit key option, pass `env.OPENCODE_GO_API_KEY`.
  - Build the router with `pelen()` exactly as in the README quickstart, ladder order `anthropic → openai → opencode-go`, including only detected providers.
  - Keys are passed only to provider factories and are never stored on returned objects.

  `demo/server/tools.ts` exports `tools: ChatTool<undefined>[]`:
  - `search_pelen_docs` searches a static array of 12 doc snippets, covering every Entry Point plus ChatSidebar, ChatComposer and AiSettingsPanel, and returns the top 3.
  - `get_server_time` returns `{ now: new Date().toISOString() }`.
  - `run_demo_check` returns `{ ok: true, themes: THEMES.length, skills: listSkills().length }`, using `pelen/themes` and `pelen/skills`.

  `demo/server/settings.ts` holds the in-memory override: `let override: AiModelOverride | null = null; export const getOverride = () => override; export const setOverride = (_: unknown, o: AiModelOverride | null) => { override = o; };`.

  `demo/server/mock-settings.ts` provides a mock `AiSettingsSnapshot`, a catalog of 6 models with capabilities, 3 quick picks, and `mockSettingsHandler(req)` implementing GET, PUT and DELETE semantics in memory (400 for unknown models).

  `demo/server/app.ts`:
  ```ts
  export function createApp(env: Record<string, string | undefined>): Hono {
    const app = new Hono();
    const detected = detectProviders(env);
    app.get("/api/health", (c) => c.json({ mode: detected.mode, providers: detected.providers, version: PELEN_VERSION }));
    if (detected.router) {
      const settings = createAiSettingsHandler({ router: detected.router, getOverride, setOverride, quickPicks: QUICK_PICKS });
      app.post("/api/chat", createHonoChatRoute({ router: detected.router, store: memorySessionStore(), tools, system: "You are the pelen demo assistant. Use tools when helpful.", route: () => getOverride(), onError: (err) => console.error("[chat] request failed:", err instanceof Error ? err.name : "unknown") }));
      app.on(["GET", "PUT", "DELETE"], "/api/ai/settings", (c) => settings(c.req.raw));
    } else {
      app.post("/api/chat", (c) => c.json({ error: { code: "unavailable", message: "No AI provider keys configured; the client uses mock mode.", retryable: false } }, 503));
      app.on(["GET", "PUT", "DELETE"], "/api/ai/settings", (c) => mockSettingsHandler(c.req.raw));
    }
    return app;
  }
  ```
  `onError` logs only the error class name, never the message. `demo/server/index.ts` is `export default createApp(process.env);`.

  Client:
  - `styles.css`: `@import "tailwindcss"; @import "pelen/themes/tailwind.css"; @import "pelen/ui/tailwind.css"; @source "./";`
  - `chat-context.tsx`:
    - Fetches `/api/health` once.
    - Transport: `sseTransport({ url: "/api/chat" })` in live mode; in mock mode `scriptedTransport({ script: (req) => scriptedReply(mockAnswer(req.message.content), { toolCall: { id: "t1", name: "search_pelen_docs", args: { query: req.message.content }, summary: "3 results" } }) })`.
    - Provides one shared `createPelenChat` plus a session list state (sessions captured through `onSession`).
  - `voice.ts`: `createVoiceInput(onText: (t: string) => void): ComposerVoice`. It uses `window.SpeechRecognition ?? window.webkitSpeechRecognition` when available. Otherwise it simulates: recording starts a 100 ms elapsed timer, and stopping enters `transcribing` for 600 ms, then calls `onText("This is a simulated dictation from the pelen demo.")`.
  - `attachments.ts`: `createAttachments()` returns a `ComposerAttachment[]` signal from selected files (`URL.createObjectURL` previews, status `ready`) plus `remove(id)`, `toRefs()` (to `ChatAttachmentRef[]`, metadata only) and `clear()`. Object URLs are revoked on remove and on cleanup.
  - `app.tsx`:
    - `@solidjs/router` with `AppShell` nav: Dashboard `/`, Assistant `/assistant`, AI Settings `/settings`, Components `/components`.
    - `topbarActions` shows a mode Badge (`Live` or `Mock`).
    - In mock mode, the Alert banner "Mock mode — set ANTHROPIC_API_KEY or OPENAI_API_KEY to chat live" renders above page content.
    - The global `<ChatLauncher>` and `<ChatSidebar expandHref="/assistant" onNewChat={chat.reset}>` hold `<ChatPanel variant="drawer" composer={{ allowAttachments: true, onAttach, attachments, onRemoveAttachment, voice }} />`. Both are hidden on `/assistant`.
  - Pages:
    - `dashboard.tsx`: `PageHeader`, 4 stat Cards with Badges, a Table, an SVG bar chart of 8 bars with `fill="var(--chart-${i})"` (a literal string per bar index 0–7, e.g. `"var(--chart-0)"`), and a `Switch` toggling Skeleton placeholders.
    - `assistant.tsx`: `grid md:grid-cols-[16rem_1fr]` with `ChatSessionList` and `ChatPanel variant="page"`.
    - `settings.tsx`: `<AiSettingsPanel endpoint="/api/ai/settings" />`.
    - `components.tsx`: Tabs (Primitives, Overlays, Chat, AI) showing every primitive interactively plus `toast()` triggers.

  `demo/.env.example`: `ANTHROPIC_API_KEY=`, `OPENAI_API_KEY=`, `OPENCODE_GO_API_KEY=` with a comment "copy to .env; never commit real keys".

  Root `package.json`: `"demo": "npm run build && npm --prefix demo install && npm --prefix demo run dev"`.

  `demo/README.md` covers run instructions, live vs mock mode, and the env vars.

- [ ] **Step 4: Verify passing**

  Run: `npm run build && npm --prefix demo install && npm --prefix demo test && npm --prefix demo run typecheck && npm --prefix demo run build && npx vitest run tests/dogfood.test.ts && npm run lint`
  Expected: demo tests PASS, the demo typecheck and production client build succeed, the dogfood test passes with `demo/` included, and lint is green.

- [ ] **Step 5: Commit**
  ```bash
  git add demo package.json .gitignore
  git commit -m "feat(demo): add local Hono + Solid reference app with live/mock AI, chat sidebar, AI settings, and dashboard"
  ```

---

### Task 16: Packaging verification, CI, Pages, Release workflows, and README

**Complexity:** standard → `implementer` · **Behavior to test:** tdd (workflow and README contract test plus `verify:package` as the integration test) · **Dependencies:** Tasks 14, 15
**Glossary terms / seams preserved:** Entry Point, Optional Peer, Pre-paint Script, Agent Skill.

**Files:**
- Modify: `scripts/verify-package.mjs`, `.github/workflows/ci.yml`, `README.md`, `package.json` (scripts `verify:package`, `prepublishOnly`)
- Create: `.github/workflows/pages.yml`, `.github/workflows/release.yml`
- Test: `tests/workflows.test.ts`

- [ ] **Step 1: Write failing tests**

  `tests/workflows.test.ts` (text assertions on the files):
  - `ci.yml` contains:
    - `npm run typecheck`, `npm run lint`, `npm run build`, `npm run build:check-themes`, `npm run test:coverage`, `npm run verify:package`, `npm run site:build`, `npm pack --dry-run`, `bun --bun run test:bun`
    - a demo job with `npm ci` (working directory `demo`), `npm run typecheck`, `npm test`, `npm run build`
    - Node versions `22` and `24`
  - `pages.yml` contains `workflow_dispatch`, `branches: [main]`, `PELEN_BASE: /pelen/`, `npm run site:build`, `actions/upload-pages-artifact`, `path: site/dist`, `actions/deploy-pages`, `pages: write`, `id-token: write`.
  - `release.yml` contains `tags: ["v*"]`, a tag/version assertion step referencing `GITHUB_REF_NAME` and `package.json`, `npm run verify:package`, `npm pack`, `pelen-themes.css`, `SHA256SUMS`, `gh release create`, `contents: write`.
  - `README.md` contains every Entry Point specifier, `npm install pelen`, `@import "pelen/themes/tailwind.css"`, `THEME_INLINE_SCRIPT`, `npm run demo`, `https://dennisloska.github.io/pelen/`, `## Migrating from kerf`, `pelen/skills`, and does not contain `npm install kerf`.

- [ ] **Step 2: Run tests to verify failure**

  Run: `npx vitest run tests/workflows.test.ts`
  Expected: FAIL. `ENOENT .github/workflows/pages.yml` and missing strings in `ci.yml` and `README.md`.

- [ ] **Step 3: Implement**

  `scripts/verify-package.mjs` uses `execFileSync` with `stdio: "inherit"`. Each consumer gets a fresh `mkdtempSync` dir.

  `npm pack --pack-destination <tmp>` produces `pelen-<version>.tgz`. Then:

  1. **Server-only consumer:**
     - `package.json` is `{ "type": "module", "dependencies": { "pelen": "file:<tgz>" }, "devDependencies": { "typescript": "<root>", "@types/node": "<root>" } }`, installed with `npm install --no-audit --no-fund`.
     - Assert `node_modules/solid-js` and `node_modules/@kobalte` do not exist.
     - `smoke.mjs` imports `pelen`, `pelen/ai`, `pelen/chat`, `pelen/chat/server`, `pelen/themes` and `pelen/skills`, and asserts:
       - `typeof pelen === "function"` and `kerf === pelen`
       - `encodeSSE({ type: "aborted" })` ends with `"\n\n"`
       - `reduceChat(initialChatState(), { type: "reset" }).messages.length === 0`
       - `createSSEResponse({ onStream: (w) => w.send({ type: "aborted" }) }) instanceof Response`
       - `THEME_INLINE_SCRIPT.length < 600`
       - `listSkills().length === 5`
     - Run it with `node smoke.mjs`. If `spawnSync("bun", ["--version"]).status === 0`, also run `bun smoke.mjs`; otherwise log `bun not found, skipping Bun smoke`.
     - `index.ts` imports types from each of these entries. Check it with `npx tsc --noEmit --module nodenext --moduleResolution nodenext --strict --skipLibCheck false index.ts`.
  2. **React/plain consumer:**
     - Install pelen, `@types/react` and typescript.
     - `component.tsx` uses `THEMES` and `ChatEvent` inside a function component with `jsx: react-jsx`. Run `tsc --noEmit` with `jsx: react-jsx`.
     - `node --input-type=module -e` resolves `import.meta.resolve("pelen/themes/themes.css")`, `pelen/themes/tailwind.css` and `pelen/ui/tailwind.css`; each file must exist.
     - Assert there is no `node_modules/solid-js`.
  3. **Solid + Tailwind v4 consumer:**
     - Install pelen, `solid-js`, `@kobalte/core`, `clsx`, `tailwind-merge`, `class-variance-authority`, `vite`, `vite-plugin-solid`, `tailwindcss` and `@tailwindcss/vite`.
     - `src/app.tsx` renders `<AppShell>`, a `<ChatPanel chat={createPelenChat({ transport: scriptedTransport({ script: scriptedReply("ok") }) })} />`, `<ChatSidebar open onClose={() => {}}>` and `<AiSettingsPanel snapshot={…} />`.
     - `src/styles.css` imports `tailwindcss`, `pelen/themes/tailwind.css` and `pelen/ui/tailwind.css`.
     - Run `npx vite build`. The emitted CSS in `dist/assets/*.css` must contain `.bg-card`, `.w-60` and `--chart-0`.
     - `node --conditions=solid --input-type=module -e "console.log(import.meta.resolve('pelen/ui'))"` must end with `/dist/ui/index.jsx`.
     - `npx tsc --noEmit` with `jsx: preserve` and `jsxImportSource: solid-js`.
  4. **Site check:** run `npm run site:build` in the repo with `PELEN_BASE=/pelen/`. Assert `site/dist/llms.txt`, `site/dist/llms-full.txt`, `site/dist/404.html`, `site/dist/getting-started/index.html`, `site/dist/components/chat-sidebar/index.html` and every `site/dist/skills/<name>.md` (5 skills) exist.

  `package.json`:
  - `"verify:package": "npm run build && node scripts/verify-package.mjs"` (unchanged name).
  - `"prepublishOnly": "npm run typecheck && npm run lint && npm run test && npm run build && npm run verify:package"`.

  `.github/workflows/ci.yml` keeps the existing action major versions and triggers. Jobs:
  - **`node`** (matrix `node: [22, 24]`): `npm ci`, `npm run typecheck`, `npm run lint`, `npm run build`, `npm run build:check-themes`, `npm run test:coverage`, `npm pack --dry-run`, `npm run verify:package`, `PELEN_BASE=/pelen/ npm run site:build`.
  - **`bun`**: setup-node 24 and `oven-sh/setup-bun`, then `npm ci`, `bun --bun run typecheck`, `bun --bun run lint`, `bun --bun run build`, `bun --bun run test:bun`, `npm pack --dry-run`, `npm run verify:package` (Bun smoke runs because `bun` is on PATH).
  - **`demo`** (Node 24): `npm ci`, `npm run build`, `npm pack`, then in `demo/`: `npm ci`, `npm install --no-save ../pelen-*.tgz`, `npm run typecheck`, `npm test`, `npm run build`.

  `.github/workflows/pages.yml`:
  ```yaml
  name: Pages
  on: { push: { branches: [main] }, workflow_dispatch: {} }
  permissions: { contents: read, pages: write, id-token: write }
  concurrency: { group: pages, cancel-in-progress: true }
  jobs:
    build:
      runs-on: ubuntu-latest
      steps:
        - uses: actions/checkout@<ci.yml major>
        - uses: actions/setup-node@<ci.yml major>
          with: { node-version: 24, cache: npm }
        - run: npm ci
        - run: npm run build
        - run: npm run site:build
          env: { PELEN_BASE: /pelen/ }
        - uses: actions/configure-pages@v5
        - uses: actions/upload-pages-artifact@v4
          with: { path: site/dist }
    deploy:
      needs: build
      runs-on: ubuntu-latest
      environment: { name: github-pages, url: "${{ steps.deployment.outputs.page_url }}" }
      steps:
        - id: deployment
          uses: actions/deploy-pages@v4
  ```
  For the three Pages actions, use the latest published major versions at implementation time if they are newer than these.

  `.github/workflows/release.yml`:
  ```yaml
  name: Release
  on: { push: { tags: ["v*"] } }
  permissions: { contents: write }
  jobs:
    release:
      runs-on: ubuntu-latest
      steps:
        - uses: actions/checkout@<ci.yml major>
        - uses: actions/setup-node@<ci.yml major>
          with: { node-version: 24, cache: npm }
        - run: npm ci
        - name: Assert tag matches package.json version
          run: node -e "const v=require('./package.json').version; if (process.env.GITHUB_REF_NAME !== 'v'+v) { console.error('tag '+process.env.GITHUB_REF_NAME+' != v'+v); process.exit(1); }"
        - run: npm run verify:package
        - run: npm pack
        - run: |
            V=$(node -p "require('./package.json').version")
            cp dist/themes/themes.css "pelen-themes-$V.css"
            cp dist/themes/themes.css pelen-themes.css
            sha256sum "pelen-$V.tgz" "pelen-themes-$V.css" pelen-themes.css > SHA256SUMS
        - run: gh release create "$GITHUB_REF_NAME" pelen-*.tgz pelen-themes-*.css pelen-themes.css SHA256SUMS --title "pelen $GITHUB_REF_NAME" --generate-notes
          env: { GH_TOKEN: "${{ github.token }}" }
  ```
  `README.md` is rewritten with these sections: pelen tagline; Docs link (`https://dennisloska.github.io/pelen/`); Install (`npm install pelen` plus optional peers); Entry Points table (all seven specifiers with purpose and peer requirements); Quick start per stack (server-only Node/Bun router + `createChatHandler`, SolidJS + Tailwind v4 CSS imports + `<AppShell>` + `<ChatLauncher>`/`<ChatSidebar>`, React/plain CSS with `pelen/themes/themes.css`, Python/HTML with the `pelen-themes.css` release asset); Pre-paint Script (`THEME_INLINE_SCRIPT`); Agent Skills (`pelen/skills`, `cp -r node_modules/pelen/skills/*`); Demo (`npm run demo`, env keys, mock mode); `## Migrating from kerf` (rename table, deprecated aliases until 1.0.0, cooldown path fallback); Development commands (the `AGENTS.md` Key Commands); License.

- [ ] **Step 4: Verify passing**

  Run: `npx vitest run tests/workflows.test.ts && npm run typecheck && npm run lint && npm test && npm run test:coverage && npm run verify:package && bun --bun run test:bun`
  Expected: all PASS. `verify:package` reports the server-only (Node, plus Bun when available), React/plain, Solid+TW4 and site checks as OK.

- [ ] **Step 5: Commit**
  ```bash
  git add scripts/verify-package.mjs .github/workflows/ci.yml .github/workflows/pages.yml .github/workflows/release.yml README.md package.json tests/workflows.test.ts
  git commit -m "ci: verify server/React/Solid consumers, add Pages and Release workflows, rewrite README for pelen"
  ```

---

## Spec Coverage Checklist

| Spec item | Task(s) |
| --- | --- |
| Package rename `kerf` → `pelen` v0.2.0, `git mv` to `src/ai/` | 1 |
| `PelenError`, `pelen()`, `@deprecated` `kerf`/`KerfError`/`KERF_*` aliases | 1 |
| Legacy cooldown read-only fallback (`~/.cache/kerf` → `~/.cache/pelen`) | 1 |
| Root `.` re-export (`src/index.ts`) | 1 |
| Migrated `tests/ai/` + `tests/consumers/` (basho, lothendil, telos) | 1 |
| `palettes.ts` (3 exact palettes, 8 chart tokens, typography/radius) + WCAG AA tests | 2 |
| `scripts/build-themes.mjs` → `dist/themes/themes.css` + `dist/themes/tailwind.css` + drift check | 2 (CI wiring 16) |
| `runtime.ts` (`initTheme`, `setTheme`, `getTheme`, `subscribeTheme`, cross-tab sync, `legacyKeys`) | 3 |
| `inline-script.ts` (`themeInlineScript`, `THEME_INLINE_SCRIPT` < 600 B) | 3 |
| Chat Protocol v1 (`ChatEvent`, `ChatRequest`, `ChatErrorCode`, AI settings DTOs) | 4 |
| `sse.ts` (`encodeSSE`, `createSSEParser`), `reducer.ts`, `sseTransport`, `scriptedTransport`, `streamChat` | 4 |
| `createSSEResponse` | 5 |
| `error-map.ts` (no leaks) | 5 |
| `tool-loop.ts` (bounded `maxToolSteps`) | 5 |
| `memorySessionStore` / `ChatSessionStore` | 5 |
| `createChatHandler`, `createHonoChatRoute` | 5 |
| `createAiSettingsHandler` | 6 |
| `tsup` dual build (`index.jsx` + `index.js` + `.d.ts` + `tailwind.css` `@source "./";`) | 7 |
| `cn`, icons, `createTheme` | 7 |
| Primitives: Button, IconButton, Badge, Card, Input, Textarea, Label, Field, Alert, EmptyState, Skeleton, Spinner, Separator, Table, Kbd | 7 |
| Primitives: Select, Switch, Checkbox, Tabs, Dialog, Sheet, Popover, DropdownMenu, Tooltip, Toast/Toaster | 8 |
| `<ThemeSwitcher>` | 8 |
| `<AppShell>`, `<SidebarNav>`, `<MobileTopbar>`, `<PageHeader>` | 9 |
| `createPelenChat`, XSS-safe `markdown.tsx`, `<ToolCallPill>`, `<AttachmentStrip>` | 10 |
| Telos-inspired single-row `<ChatComposer>` (upload + textarea + mic + send/stop) | 10 |
| `<ChatMessage>`, `<ChatThread>` (scroll lock + jump-to-latest) | 10 |
| `<ChatSessionList>`, `<ChatPanel>`, `<ChatLauncher>` | 11 |
| Resizable `<ChatSidebar>` (drag + keyboard + `localStorage` + Escape + mobile full-width) | 11 |
| `<AiSettingsPanel>`, `<ModelPicker>`, `<ProviderStatusList>` | 12 |
| 5 `skills/*/SKILL.md` + `src/skills/index.ts` + `scripts/build-skills.mjs` + tests | 13 |
| `tests/boundaries.test.ts`, `tests/public-api.test.ts` | 13 |
| Docs site SPA (`base: "/pelen/"`), all routes, live previews + 3-theme strip | 14 |
| `scripts/extract-api.mjs` → `api.json`, `/llms.txt`, `/llms-full.txt`, raw `/docs/*.md`, `/skills/*.md` | 14 |
| Pre-rendered route `index.html` copies + `404.html`, "Copy Markdown / LLM view" | 14 |
| ESLint `no-restricted-imports` for `site/**`, `demo/**` + ignores | 14 |
| Demo `demo/package.json` with real peers, Hono server wired to `process.env`, zero leaks, mock fallback | 15 |
| Demo client: AppShell, Dashboard (`--chart-*`), Assistant, AI Settings, Components, global launcher + sidebar with mic/upload | 15 |
| Root `npm run demo` script | 15 |
| `verify-package.mjs` (server-only Node/Bun zero-solid, React/plain, Solid+TW4 `@source`, `site:build`) | 16 (rename-only update in 1) |
| `ci.yml` updates (Bun split in 3, full in 16), `pages.yml`, `release.yml`, `README.md` | 3, 16 |
| `GLOSSARY.md` sync (AI Settings Snapshot, Model Override, Quick Pick, Chat Composer) | 4, 10 |

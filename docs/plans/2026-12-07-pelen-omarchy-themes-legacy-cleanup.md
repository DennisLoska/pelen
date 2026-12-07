# Pelen Omarchy Themes, Legacy Brand Cleanup & GitHub Docs Link Implementation Plan

> **For agentic workers:** REQUIRED SKILL: invoke the dispatch skill via the skill tool to implement this plan task-by-task. Execution is subagent-driven only: never execute inline. Run `tester` (red step, uncommitted failing tests) then `implementer` (green step + commit) on every **Behavior-bearing** task, and dispatch `implementer` directly on **Mechanical / Docs** tasks. Steps use checkbox (`- [ ]`) syntax for tracking. Keep zero literal occurrences of the legacy v0.1 4-letter brand name across all tracked files (including this plan, specs, tests, and historical docs).

**Goal:** Remove all legacy v0.1 brand aliases, migration guides, and legacy cooldown cache fallback logic across the entire repository (0 case-insensitive matches across all tracked files), expand `pelen/themes` from 3 to 13 themes via a conflict-free modular palette registry with 10 WCAG AA Omarchy-inspired palettes, upgrade `<ThemeSwitcher>` and the docs site theme UI, and publish the live docs link and updated description on the GitHub repository sidebar.

**Architecture:** `pelen/themes` is decomposed internally into `src/themes/tokens.ts` (shared token lists, `ThemeGroup`, and generic `ThemePalette`/`ThemeMeta`), `src/themes/palettes/base.ts` (core themes: `tokyo-night`, `rose-pine`, `light`), `src/themes/palettes/omarchy.ts` (10 Omarchy palettes), and the barrel aggregator `src/themes/palettes.ts` (preserving the exact public `pelen/themes` runtime export set and zero-dependency boundary, while leaving `src/themes/palettes/art-attack.ts` uncontested for the sibling thread). `src/themes/css.ts` and `src/themes/inline-script.ts` iterate `THEME_IDS` dynamically, emitting per-theme `--radius` overrides and partitioning all light themes from dark themes in the Pre-paint Script. `src/ai/` strips the deprecated v0.1 alias exports and legacy cache fallback path while preserving the `CooldownStore` seam and `openai`-only runtime dependency.

**Tech Stack:** TypeScript 6, Node 22+, SolidJS 1.9, `@kobalte/core`, Tailwind CSS v4, Vitest (`node` + `jsdom`/Solid projects), Vite, GitHub CLI (`gh`).

---

## File Structure

| Path | Action | Responsibility |
| --- | --- | --- |
| `src/ai/index.ts` | Modify | Remove deprecated v0.1 alias exports (`L22-33`); keep canonical `pelen`, `PelenError`, `PelenErrorOptions`, `PELEN_VERSION`, `PELEN_USER_AGENT` |
| `src/ai/errors.ts` | Modify | Remove deprecated v0.1 error class/options aliases (`L157-162`) |
| `src/ai/providers/opencode-go.ts` | Modify | Remove deprecated v0.1 version/user-agent constant aliases (`L13-16`) |
| `src/ai/cooldowns/file.ts` | Modify | Remove legacy v0.1 cache fallback path and read-only fallback branch (`L50-56`, `L85-109`, `L170-209`) |
| `tests/ai/cooldown-legacy.test.ts` | Delete | Remove obsolete legacy v0.1 cooldown fallback test suite |
| `tests/ai/pelen-rename.test.ts` -> `tests/ai/public-exports.test.ts` | Rename & Modify | Assert canonical `pelen` / `pelen/ai` symbols with zero deprecated aliases |
| `tests/consumers/{basho,lothendil,telos}.test.ts` | Modify | Remove deprecated v0.1 error alias imports and `toBeInstanceOf` checks |
| `tests/public-api.test.ts` & `tests/__snapshots__/public-api.test.ts.snap` | Modify | Update root and `pelen/ai` export expectations and snapshots (15 canonical exports) |
| `src/themes/tokens.ts` | Create | Own `ColorScheme`, `ThemeGroup`, `SEMANTIC_TOKENS`, `CHART_TOKENS`, `ChartPalette`, `TYPOGRAPHY`, and generic `ThemePalette<Id>` / `ThemeMeta<Id>` |
| `src/themes/palettes/base.ts` | Create | Own `BASE_THEME_IDS` (`tokyo-night`, `rose-pine`, `light`) and `BASE_PALETTES` with `group: "core"` |
| `src/themes/palettes/omarchy.ts` | Create | Own `OMARCHY_THEME_IDS` (10 Omarchy IDs) and WCAG AA `OMARCHY_PALETTES` with `group: "omarchy"` |
| `src/themes/palettes.ts` | Modify | Aggregate `THEME_IDS`, `ThemeId`, `ThemePreference`, `PALETTES`, `THEMES`; re-export token types/constants with `ThemeId` defaults |
| `src/themes/css.ts` | Modify | Emit `[data-theme="<id>"]` blocks dynamically from `THEME_IDS`; emit `palette.radius ?? TYPOGRAPHY.radius`; export `renderThemeBlock` |
| `src/themes/inline-script.ts` | Modify | Partition `THEME_IDS` into `lightIds` and `darkIds`; emit `t="...".split(" ")` + `t.slice(N).indexOf(v)>=0` within `< 800` bytes |
| `tests/themes/{palettes,css}.test.ts`, `tests/themes/{inline-script,runtime}.dom.test.ts` | Modify | Verify >= 13 themes, WCAG AA on all 12 pairs for every theme, dynamic CSS + custom radius, multi-light pre-paint parity, `< 800` byte budget |
| `src/ui/theme/theme-switcher.tsx` | Modify | Switch light icon check to `PALETTES[theme.resolved()].scheme === "light"`; add `max-h-80 overflow-y-auto` (desktop) and `max-h-[60vh] overflow-y-auto` (mobile) |
| `tests/ui/theme-switcher.test.tsx` | Modify | Verify dynamic `THEMES.length + 1` radios, scroll container classes, scheme-based icon for new light/dark themes, and keyboard wrap |
| `site/src/routes/themes.tsx` | Modify | Render responsive grid (`sm:grid-cols-2 lg:grid-cols-3`) with `All` / `Dark` / `Light` filters, scheme & group badges, swatches, and live token table |
| `site/src/docs/theme-strip.tsx` | Modify | Default to `FEATURED_THEMES = ["tokyo-night", "rose-pine", "light"]` with an interactive "Show all N themes" / "Featured themes" toggle |
| `site/src/routes/component-page.tsx` | Modify | Update heading from "All three themes" to "Theme previews" |
| `tests/ui/theme-strip-toast.test.tsx` | Modify | Keep 3-tile default toast tests green; add test for expanding/collapsing all registered themes in `ThemeStrip` |
| `README.md`, `AGENTS.md`, `site/content/{ai,skills,themes,components,index}.md`, `site/content/components.json` | Modify | Remove legacy v0.1 migration guides/mentions; update theme copy to reflect the 13 Omarchy + core themes |
| `skills/{pelen,pelen-ai,pelen-themes}/SKILL.md` & `src/skills/data.ts` | Modify | Remove legacy v0.1 migration sections, document 13 themes, regenerate `src/skills/data.ts` via `npm run skills:write` |
| `tests/skills/skills.test.ts` & `tests/workflows.test.ts` | Modify | Update required skill facts and README assertions; add non-literal legacy-brand regression guard |
| `scripts/verify-package.mjs` | Modify | Remove deprecated v0.1 alias checks; verify `THEMES.length >= 13`, `THEME_INLINE_SCRIPT.length < 800`, and dynamic CSS selector presence |
| `docs/adr/*`, `docs/specs/*`, `docs/plans/*` | Rename & Modify | Rename legacy-named historical files via `git mv` and scrub legacy v0.1 brand mentions while keeping architectural rationale |
| `package.json` | Modify | Update `description` and add `"omarchy"` to `keywords` (synced with `gh repo edit`) |

---

## Tasks

### Task 1: Remove Deprecated v0.1 Alias Exports and Legacy Cooldown Fallback

- **Classification:** Behavior-bearing (`tester` red step -> `implementer` green step + commit)
- **Glossary terms & seams preserved:** `Router`, `CooldownStore`, `Entry Point` (`pelen`, `pelen/ai`), `openai`-only runtime dependency (`tests/boundaries.test.ts`).

#### Red Step (`tester`)

- [ ] **Step 1.1:** Delete `tests/ai/cooldown-legacy.test.ts` and remove `tests/ai/pelen-rename.test.ts`, creating `tests/ai/public-exports.test.ts` to assert only canonical `pelen` / `pelen/ai` exports exist (and no deprecated v0.1 alias keys appear on `ai` or `root`):

```ts
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

import * as root from "../../src/index.js";
import * as ai from "../../src/ai/index.js";

const pkg = JSON.parse(readFileSync(new URL("../../package.json", import.meta.url), "utf8")) as {
  name: string;
  version: string;
};

const legacyBrandPattern = new RegExp(String.fromCharCode(107, 101, 114, 102), "i");

describe("pelen/ai public exports", () => {
  it("exposes canonical pelen symbols with no legacy v0.1 aliases", () => {
    expect(typeof ai.pelen).toBe("function");
    expect(typeof ai.createRouter).toBe("function");
    expect(ai.PELEN_VERSION).toBe(pkg.version);
    expect(pkg.version).toBe("0.2.0");
    expect(pkg.name).toBe("pelen");
    expect(ai.PELEN_USER_AGENT).toBe(`Pelen/${pkg.version}`);

    const route = { provider: "openai", model: "gpt-6-luna" };
    expect(new ai.ModelNotAllowedError(route)).toBeInstanceOf(ai.PelenError);
    expect(new ai.RoutesExhaustedError([])).toBeInstanceOf(ai.PelenError);

    for (const key of Object.keys(ai)) {
      expect(key).not.toMatch(legacyBrandPattern);
    }
  });

  it("root entry re-exports the full pelen/ai surface", () => {
    expect(Object.keys(root).sort()).toEqual(Object.keys(ai).sort());
    expect(root.pelen).toBe(ai.pelen);
  });
});
```

- [ ] **Step 1.2:** Update `tests/consumers/basho.test.ts` (`L6`, `L319`), `tests/consumers/lothendil.test.ts` (`L9`, `L256`), and `tests/consumers/telos.test.ts` (`L11`, `L394`) to remove the deprecated v0.1 error alias import and assertion (retaining `expect(error).toBeInstanceOf(PelenError)`).
- [ ] **Step 1.3:** Update `tests/public-api.test.ts:15` to remove the 4 deprecated v0.1 export names from `expect.arrayContaining([...])`, leaving the 15 canonical exports:

```ts
expect(Object.keys(ai)).toEqual(
  expect.arrayContaining([
    "pelen",
    "createRouter",
    "PelenError",
    "ModelNotAllowedError",
    "RoutesExhaustedError",
    "PELEN_VERSION",
    "PELEN_USER_AGENT",
    "anthropic",
    "openai",
    "opencodeGo",
    "custom",
    "openaiCompatible",
    "lmstudio",
    "fileCooldownStore",
    "memoryCooldownStore",
  ]),
);
```

- [ ] **Step 1.4:** Run `npx vitest run tests/ai/public-exports.test.ts` and confirm RED failure: `expect(key).not.toMatch(...)` fails on the still-exported legacy v0.1 aliases in `src/ai/index.ts`.

#### Green Step (`implementer`)

- [ ] **Step 1.5:** Edit `src/ai/index.ts` — delete lines 22-33 (all six deprecated v0.1 runtime/type alias exports).
- [ ] **Step 1.6:** Edit `src/ai/errors.ts` — delete lines 157-162 (the three deprecated v0.1 error class/options alias lines).
- [ ] **Step 1.7:** Edit `src/ai/providers/opencode-go.ts` — delete lines 13-16 (the two deprecated v0.1 version/user-agent constant alias lines).
- [ ] **Step 1.8:** Edit `src/ai/cooldowns/file.ts`:
  - Replace `resolveDefaultCooldownPaths` (`L50-56`) with:
    ```ts
    function resolveDefaultCooldownPath(): string {
      return join(resolveCacheRoot(), "pelen", "cooldowns.json");
    }
    ```
  - Simplify `readActiveCooldowns(filePath: string, now: number)` (`L85-109`) by removing the `legacyPath` parameter and nested `readFile(legacyPath, "utf8")` fallback:
    ```ts
    async function readActiveCooldowns(
      filePath: string,
      now: number,
    ): Promise<Map<string, Cooldown>> {
      let raw: string;
      try {
        raw = await readFile(filePath, "utf8");
      } catch (error) {
        if (getErrorCode(error) === "ENOENT") {
          return new Map();
        }
        throw error;
      }
    ```
  - Simplify `fileCooldownStore` (`L170-209`) to resolve `const filePath = options?.path ?? resolveDefaultCooldownPath();` and pass `(filePath, Date.now())` / `(filePath, now)` to `readActiveCooldowns`.
- [ ] **Step 1.9:** Rebuild and update snapshots:
  - Run `npm run build`
  - Run `npx vitest run -u tests/public-api.test.ts` (verify `tests/__snapshots__/public-api.test.ts.snap` snapshots 1 and 2 contain only the 15 canonical exports)
  - Run `npx vitest run tests/ai/public-exports.test.ts tests/ai/cooldown-store.test.ts tests/consumers/basho.test.ts tests/consumers/lothendil.test.ts tests/consumers/telos.test.ts tests/public-api.test.ts`
  - Expected: All test files pass with 0 failures.
- [ ] **Step 1.10:** Commit:
  `git add src/ai tests/ai tests/consumers tests/public-api.test.ts tests/__snapshots__/public-api.test.ts.snap && git commit -m "refactor(ai): remove deprecated v0.1 brand aliases and legacy cooldown fallback"`

---

### Task 2: Modular Theme Registry & 10 WCAG AA Omarchy Palettes

- **Classification:** Behavior-bearing (`tester` red step -> `implementer` green step + commit)
- **Glossary terms & seams preserved:** `Theme`, `Semantic Token`, `Chart Token`, `Theme Preference`, zero-dependency `pelen/themes` boundary (`tests/boundaries.test.ts`), modular palette file seam reserving `src/themes/palettes/art-attack.ts` for the sibling thread.

#### Red Step (`tester`)

- [ ] **Step 2.1:** Update `tests/themes/palettes.test.ts`:
  - Assert `THEME_IDS.length >= 13` and `THEMES.length === THEME_IDS.length` (future-proof when sibling thread adds 5 editorial themes).
  - Assert all 13 expected core + Omarchy IDs are present in `THEME_IDS`: `tokyo-night`, `rose-pine`, `light`, `catppuccin`, `gruvbox`, `kanagawa`, `everforest`, `nord`, `osaka-jade`, `matte-black`, `ristretto`, `catppuccin-latte`, `flexoki-light`.
  - Assert scheme counts include at least 10 dark and 3 light themes, and verify `catppuccin-latte` and `flexoki-light` have `scheme: "light"`, while the 8 Omarchy dark palettes have `scheme: "dark"`, and every core/Omarchy theme has `group: "core"` or `group: "omarchy"`.
  - Assert `swatches` equal `[background, card, primary]` for every theme in `THEMES`.
  - Assert every theme in `THEME_IDS` defines all 26 `SEMANTIC_TOKENS` and 8 `CHART_TOKENS` as valid 6-digit hex colors, and passes `contrastRatio(colors[fg], colors[bg]) >= 4.5` across all 12 `contrastPairs`.
  - Assert signature `background` and `primary` hex colors for all 3 core and 10 Omarchy themes.

```ts
import { describe, expect, it } from "vitest";
import {
  THEME_IDS,
  THEMES,
  SEMANTIC_TOKENS,
  CHART_TOKENS,
  PALETTES,
  TYPOGRAPHY,
} from "../../src/themes/index.js";
import { contrastRatio } from "./contrast.js";

const expectedCoreAndOmarchy = [
  "tokyo-night",
  "rose-pine",
  "light",
  "catppuccin",
  "gruvbox",
  "kanagawa",
  "everforest",
  "nord",
  "osaka-jade",
  "matte-black",
  "ristretto",
  "catppuccin-latte",
  "flexoki-light",
] as const;

const expectedSignatures: Record<(typeof expectedCoreAndOmarchy)[number], { bg: string; primary: string; scheme: "dark" | "light"; group: "core" | "omarchy" }> = {
  "tokyo-night": { bg: "#1a1b26", primary: "#7aa2f7", scheme: "dark", group: "core" },
  "rose-pine": { bg: "#191724", primary: "#ebbcba", scheme: "dark", group: "core" },
  light: { bg: "#f8fafc", primary: "#4f46e5", scheme: "light", group: "core" },
  catppuccin: { bg: "#1e1e2e", primary: "#89b4fa", scheme: "dark", group: "omarchy" },
  gruvbox: { bg: "#282828", primary: "#d79921", scheme: "dark", group: "omarchy" },
  kanagawa: { bg: "#1f1f28", primary: "#7e9cd8", scheme: "dark", group: "omarchy" },
  everforest: { bg: "#2d353b", primary: "#a7c080", scheme: "dark", group: "omarchy" },
  nord: { bg: "#2e3440", primary: "#88c0d0", scheme: "dark", group: "omarchy" },
  "osaka-jade": { bg: "#111c18", primary: "#2dd5b7", scheme: "dark", group: "omarchy" },
  "matte-black": { bg: "#121212", primary: "#e68e0d", scheme: "dark", group: "omarchy" },
  ristretto: { bg: "#2c2525", primary: "#f38d70", scheme: "dark", group: "omarchy" },
  "catppuccin-latte": { bg: "#eff1f5", primary: "#1e66f5", scheme: "light", group: "omarchy" },
  "flexoki-light": { bg: "#fffcf0", primary: "#205ea6", scheme: "light", group: "omarchy" },
};

const contrastPairs = [
  ["foreground", "background"],
  ["card-foreground", "card"],
  ["popover-foreground", "popover"],
  ["primary-foreground", "primary"],
  ["secondary-foreground", "secondary"],
  ["muted-foreground", "muted"],
  ["muted-foreground", "background"],
  ["accent-foreground", "accent"],
  ["destructive-foreground", "destructive"],
  ["success-foreground", "success"],
  ["warning-foreground", "warning"],
  ["info-foreground", "info"],
] as const;

describe("theme palettes", () => {
  it("exports at least 13 supported theme ids and metadata", () => {
    expect(THEME_IDS.length).toBeGreaterThanOrEqual(13);
    expect(THEMES).toHaveLength(THEME_IDS.length);
    for (const id of expectedCoreAndOmarchy) {
      expect(THEME_IDS).toContain(id);
    }
    for (const theme of THEMES) {
      expect(theme.swatches).toEqual([
        PALETTES[theme.id].colors.background,
        PALETTES[theme.id].colors.card,
        PALETTES[theme.id].colors.primary,
      ]);
      expect(theme.group).toBe(PALETTES[theme.id].group);
    }
  });

  it("defines all semantic and chart tokens as hex colors", () => {
    expect(SEMANTIC_TOKENS).toHaveLength(26);
    expect(CHART_TOKENS).toEqual(Array.from({ length: 8 }, (_, i) => `chart-${i}`));
    for (const id of THEME_IDS) {
      const palette = PALETTES[id];
      for (const token of SEMANTIC_TOKENS) {
        expect(palette.colors[token], `${id}.${token}`).toMatch(/^#[0-9a-f]{6}$/i);
      }
      expect(palette.charts).toHaveLength(8);
      for (const color of palette.charts) expect(color).toMatch(/^#[0-9a-f]{6}$/i);
    }
  });

  it("uses the specified signature palette colors, schemes, and groups", () => {
    for (const [id, sig] of Object.entries(expectedSignatures) as Array<
      [keyof typeof expectedSignatures, (typeof expectedSignatures)[keyof typeof expectedSignatures]]
    >) {
      const palette = PALETTES[id];
      expect(palette.colors.background, `${id}.background`).toBe(sig.bg);
      expect(palette.colors.primary, `${id}.primary`).toBe(sig.primary);
      expect(palette.scheme, `${id}.scheme`).toBe(sig.scheme);
      expect(palette.group, `${id}.group`).toBe(sig.group);
    }
  });

  it("exports the specified typography", () => {
    expect(TYPOGRAPHY).toEqual({
      radius: "0.625rem",
      fontSans: '"Plus Jakarta Sans", ui-sans-serif, system-ui, sans-serif',
      fontMono: '"JetBrains Mono", ui-monospace, SFMono-Regular, monospace',
      fontSerif: '"Newsreader", "Iowan Old Style", Georgia, serif',
    });
  });

  it("meets WCAG AA for all 12 foreground/surface pairs across every theme", () => {
    for (const id of THEME_IDS) {
      const colors = PALETTES[id].colors;
      for (const [foreground, background] of contrastPairs) {
        expect(
          contrastRatio(colors[foreground], colors[background]),
          `${id}: ${foreground} on ${background}`,
        ).toBeGreaterThanOrEqual(4.5);
      }
    }
  });
});
```

- [ ] **Step 2.2:** Run `npx vitest run tests/themes/palettes.test.ts` and confirm RED failure (`expected 3 to be greater than or equal to 13`).

#### Green Step (`implementer`)

- [ ] **Step 2.3:** Create `src/themes/tokens.ts`:

```ts
export type ColorScheme = "dark" | "light";
export type ThemeGroup = "core" | "omarchy" | "editorial";

export const SEMANTIC_TOKENS = [
  "background",
  "foreground",
  "surface",
  "card",
  "card-foreground",
  "popover",
  "popover-foreground",
  "primary",
  "primary-foreground",
  "secondary",
  "secondary-foreground",
  "muted",
  "muted-foreground",
  "accent",
  "accent-foreground",
  "destructive",
  "destructive-foreground",
  "border",
  "input",
  "ring",
  "success",
  "success-foreground",
  "warning",
  "warning-foreground",
  "info",
  "info-foreground",
] as const;

export type SemanticToken = (typeof SEMANTIC_TOKENS)[number];

export const CHART_TOKENS = [
  "chart-0",
  "chart-1",
  "chart-2",
  "chart-3",
  "chart-4",
  "chart-5",
  "chart-6",
  "chart-7",
] as const;

export type ChartToken = (typeof CHART_TOKENS)[number];

export type ChartPalette = readonly [
  string,
  string,
  string,
  string,
  string,
  string,
  string,
  string,
];

export interface ThemePalette<Id extends string = string> {
  readonly id: Id;
  readonly label: string;
  readonly scheme: ColorScheme;
  readonly group?: ThemeGroup;
  readonly radius?: string;
  readonly colors: Readonly<Record<SemanticToken, string>>;
  readonly charts: ChartPalette;
}

export interface ThemeMeta<Id extends string = string> {
  readonly id: Id;
  readonly label: string;
  readonly scheme: ColorScheme;
  readonly group?: ThemeGroup;
  readonly swatches: readonly [string, string, string];
}

export const TYPOGRAPHY = {
  radius: "0.625rem",
  fontSans: '"Plus Jakarta Sans", ui-sans-serif, system-ui, sans-serif',
  fontMono: '"JetBrains Mono", ui-monospace, SFMono-Regular, monospace',
  fontSerif: '"Newsreader", "Iowan Old Style", Georgia, serif',
} as const;
```

- [ ] **Step 2.4:** Create `src/themes/palettes/base.ts` moving the existing `tokyo-night`, `rose-pine`, and `light` palettes verbatim and adding `group: "core"` to each:

```ts
import type { ThemePalette } from "../tokens.js";

export const BASE_THEME_IDS = ["tokyo-night", "rose-pine", "light"] as const;
export type BaseThemeId = (typeof BASE_THEME_IDS)[number];

export const BASE_PALETTES: Readonly<Record<BaseThemeId, ThemePalette<BaseThemeId>>> = {
  "tokyo-night": {
    id: "tokyo-night",
    label: "Tokyo Night",
    scheme: "dark",
    group: "core",
    colors: {
      background: "#1a1b26",
      foreground: "#c0caf5",
      surface: "#16161e",
      card: "#24283b",
      "card-foreground": "#c0caf5",
      popover: "#292e42",
      "popover-foreground": "#c0caf5",
      primary: "#7aa2f7",
      "primary-foreground": "#16161e",
      secondary: "#2f3549",
      "secondary-foreground": "#c0caf5",
      muted: "#292e42",
      "muted-foreground": "#a9b1d6",
      accent: "#33467c",
      "accent-foreground": "#c0caf5",
      destructive: "#f7768e",
      "destructive-foreground": "#16161e",
      border: "#3b4261",
      input: "#414868",
      ring: "#7aa2f7",
      success: "#9ece6a",
      "success-foreground": "#16161e",
      warning: "#e0af68",
      "warning-foreground": "#16161e",
      info: "#7dcfff",
      "info-foreground": "#16161e",
    },
    charts: [
      "#7aa2f7",
      "#9ece6a",
      "#e0af68",
      "#bb9af7",
      "#f7768e",
      "#7dcfff",
      "#73daca",
      "#ff9e64",
    ],
  },
  "rose-pine": {
    id: "rose-pine",
    label: "Rosé Pine",
    scheme: "dark",
    group: "core",
    colors: {
      background: "#191724",
      foreground: "#e0def4",
      surface: "#1f1d2e",
      card: "#1f1d2e",
      "card-foreground": "#e0def4",
      popover: "#26233a",
      "popover-foreground": "#e0def4",
      primary: "#ebbcba",
      "primary-foreground": "#191724",
      secondary: "#26233a",
      "secondary-foreground": "#e0def4",
      muted: "#26233a",
      "muted-foreground": "#a39ec4",
      accent: "#403d52",
      "accent-foreground": "#e0def4",
      destructive: "#eb6f92",
      "destructive-foreground": "#191724",
      border: "#403d52",
      input: "#524f67",
      ring: "#ebbcba",
      success: "#9ccfd8",
      "success-foreground": "#191724",
      warning: "#f6c177",
      "warning-foreground": "#191724",
      info: "#9ccfd8",
      "info-foreground": "#191724",
    },
    charts: [
      "#ebbcba",
      "#9ccfd8",
      "#f6c177",
      "#c4a7e7",
      "#eb6f92",
      "#31748f",
      "#a6da95",
      "#ea9a97",
    ],
  },
  light: {
    id: "light",
    label: "Light",
    scheme: "light",
    group: "core",
    colors: {
      background: "#f8fafc",
      foreground: "#0f172a",
      surface: "#f1f5f9",
      card: "#ffffff",
      "card-foreground": "#0f172a",
      popover: "#ffffff",
      "popover-foreground": "#0f172a",
      primary: "#4f46e5",
      "primary-foreground": "#ffffff",
      secondary: "#e2e8f0",
      "secondary-foreground": "#0f172a",
      muted: "#f1f5f9",
      "muted-foreground": "#475569",
      accent: "#eef2ff",
      "accent-foreground": "#3730a3",
      destructive: "#dc2626",
      "destructive-foreground": "#ffffff",
      border: "#e2e8f0",
      input: "#cbd5e1",
      ring: "#4f46e5",
      success: "#047857",
      "success-foreground": "#ffffff",
      warning: "#b45309",
      "warning-foreground": "#ffffff",
      info: "#0369a1",
      "info-foreground": "#ffffff",
    },
    charts: [
      "#4f46e5",
      "#047857",
      "#d97706",
      "#7c3aed",
      "#e11d48",
      "#0284c7",
      "#65a30d",
      "#db2777",
    ],
  },
};
```

- [ ] **Step 2.5:** Create `src/themes/palettes/omarchy.ts` with all 10 WCAG AA verified Omarchy palettes (every foreground/surface contrast pair verified >= 4.91:1):

```ts
import type { ThemePalette } from "../tokens.js";

export const OMARCHY_THEME_IDS = [
  "catppuccin",
  "gruvbox",
  "kanagawa",
  "everforest",
  "nord",
  "osaka-jade",
  "matte-black",
  "ristretto",
  "catppuccin-latte",
  "flexoki-light",
] as const;

export type OmarchyThemeId = (typeof OMARCHY_THEME_IDS)[number];

export const OMARCHY_PALETTES: Readonly<Record<OmarchyThemeId, ThemePalette<OmarchyThemeId>>> = {
  catppuccin: {
    id: "catppuccin",
    label: "Catppuccin",
    scheme: "dark",
    group: "omarchy",
    colors: {
      background: "#1e1e2e",
      foreground: "#cdd6f4",
      surface: "#181825",
      card: "#262637",
      "card-foreground": "#cdd6f4",
      popover: "#313244",
      "popover-foreground": "#cdd6f4",
      primary: "#89b4fa",
      "primary-foreground": "#11111b",
      secondary: "#313244",
      "secondary-foreground": "#cdd6f4",
      muted: "#313244",
      "muted-foreground": "#a6adc8",
      accent: "#45475a",
      "accent-foreground": "#cdd6f4",
      destructive: "#f38ba8",
      "destructive-foreground": "#11111b",
      border: "#45475a",
      input: "#585b70",
      ring: "#89b4fa",
      success: "#a6e3a1",
      "success-foreground": "#11111b",
      warning: "#f9e2af",
      "warning-foreground": "#11111b",
      info: "#89dceb",
      "info-foreground": "#11111b",
    },
    charts: [
      "#89b4fa",
      "#a6e3a1",
      "#f9e2af",
      "#cba6f7",
      "#f38ba8",
      "#89dceb",
      "#94e2d5",
      "#fab387",
    ],
  },
  gruvbox: {
    id: "gruvbox",
    label: "Gruvbox",
    scheme: "dark",
    group: "omarchy",
    colors: {
      background: "#282828",
      foreground: "#ebdbb2",
      surface: "#1d2021",
      card: "#32302f",
      "card-foreground": "#ebdbb2",
      popover: "#3c3836",
      "popover-foreground": "#ebdbb2",
      primary: "#d79921",
      "primary-foreground": "#1d2021",
      secondary: "#3c3836",
      "secondary-foreground": "#ebdbb2",
      muted: "#3c3836",
      "muted-foreground": "#bdae93",
      accent: "#504945",
      "accent-foreground": "#ebdbb2",
      destructive: "#fb6655",
      "destructive-foreground": "#1d2021",
      border: "#504945",
      input: "#665c54",
      ring: "#d79921",
      success: "#b8bb26",
      "success-foreground": "#1d2021",
      warning: "#fabd2f",
      "warning-foreground": "#1d2021",
      info: "#83a598",
      "info-foreground": "#1d2021",
    },
    charts: [
      "#d79921",
      "#b8bb26",
      "#fabd2f",
      "#d3869b",
      "#fb6655",
      "#83a598",
      "#8ec07c",
      "#fe8019",
    ],
  },
  kanagawa: {
    id: "kanagawa",
    label: "Kanagawa",
    scheme: "dark",
    group: "omarchy",
    colors: {
      background: "#1f1f28",
      foreground: "#dcd7ba",
      surface: "#16161d",
      card: "#2a2a37",
      "card-foreground": "#dcd7ba",
      popover: "#363646",
      "popover-foreground": "#dcd7ba",
      primary: "#7e9cd8",
      "primary-foreground": "#16161d",
      secondary: "#2d4f67",
      "secondary-foreground": "#dcd7ba",
      muted: "#2a2a37",
      "muted-foreground": "#a6a69c",
      accent: "#363646",
      "accent-foreground": "#dcd7ba",
      destructive: "#e46876",
      "destructive-foreground": "#16161d",
      border: "#363646",
      input: "#54546d",
      ring: "#7e9cd8",
      success: "#98bb6c",
      "success-foreground": "#16161d",
      warning: "#e6c384",
      "warning-foreground": "#16161d",
      info: "#7fb4ca",
      "info-foreground": "#16161d",
    },
    charts: [
      "#7e9cd8",
      "#98bb6c",
      "#e6c384",
      "#957fb8",
      "#e46876",
      "#7fb4ca",
      "#6a9589",
      "#ffa066",
    ],
  },
  everforest: {
    id: "everforest",
    label: "Everforest",
    scheme: "dark",
    group: "omarchy",
    colors: {
      background: "#2d353b",
      foreground: "#d3c6aa",
      surface: "#232a2e",
      card: "#343f44",
      "card-foreground": "#d3c6aa",
      popover: "#3d484d",
      "popover-foreground": "#d3c6aa",
      primary: "#a7c080",
      "primary-foreground": "#1e2326",
      secondary: "#3d484d",
      "secondary-foreground": "#d3c6aa",
      muted: "#343f44",
      "muted-foreground": "#b5b8a8",
      accent: "#475258",
      "accent-foreground": "#e6dec8",
      destructive: "#e67e80",
      "destructive-foreground": "#1e2326",
      border: "#4f585e",
      input: "#56635f",
      ring: "#a7c080",
      success: "#a7c080",
      "success-foreground": "#1e2326",
      warning: "#dbbc7f",
      "warning-foreground": "#1e2326",
      info: "#7fbbb3",
      "info-foreground": "#1e2326",
    },
    charts: [
      "#a7c080",
      "#83c092",
      "#dbbc7f",
      "#d699b6",
      "#e67e80",
      "#7fbbb3",
      "#e69875",
      "#b5b8a8",
    ],
  },
  nord: {
    id: "nord",
    label: "Nord",
    scheme: "dark",
    group: "omarchy",
    colors: {
      background: "#2e3440",
      foreground: "#eceff4",
      surface: "#242933",
      card: "#3b4252",
      "card-foreground": "#eceff4",
      popover: "#434c5e",
      "popover-foreground": "#eceff4",
      primary: "#88c0d0",
      "primary-foreground": "#1e222a",
      secondary: "#434c5e",
      "secondary-foreground": "#eceff4",
      muted: "#3b4252",
      "muted-foreground": "#c5cedd",
      accent: "#4c566a",
      "accent-foreground": "#eceff4",
      destructive: "#df828c",
      "destructive-foreground": "#1e222a",
      border: "#4c566a",
      input: "#5e6a82",
      ring: "#88c0d0",
      success: "#a3be8c",
      "success-foreground": "#1e222a",
      warning: "#ebcb8b",
      "warning-foreground": "#1e222a",
      info: "#8fbcbb",
      "info-foreground": "#1e222a",
    },
    charts: [
      "#88c0d0",
      "#a3be8c",
      "#ebcb8b",
      "#b48ead",
      "#df828c",
      "#8fbcbb",
      "#81a1c1",
      "#d08770",
    ],
  },
  "osaka-jade": {
    id: "osaka-jade",
    label: "Osaka Jade",
    scheme: "dark",
    group: "omarchy",
    colors: {
      background: "#111c18",
      foreground: "#d6e2d5",
      surface: "#0c1411",
      card: "#182722",
      "card-foreground": "#d6e2d5",
      popover: "#1f332c",
      "popover-foreground": "#d6e2d5",
      primary: "#2dd5b7",
      "primary-foreground": "#0c1411",
      secondary: "#1f332c",
      "secondary-foreground": "#d6e2d5",
      muted: "#182722",
      "muted-foreground": "#9cb5a8",
      accent: "#254137",
      "accent-foreground": "#d6e2d5",
      destructive: "#ff7a7a",
      "destructive-foreground": "#0c1411",
      border: "#29463c",
      input: "#325448",
      ring: "#2dd5b7",
      success: "#54d68c",
      "success-foreground": "#0c1411",
      warning: "#e5c76b",
      "warning-foreground": "#0c1411",
      info: "#5ccfe6",
      "info-foreground": "#0c1411",
    },
    charts: [
      "#2dd5b7",
      "#54d68c",
      "#e5c76b",
      "#c397d8",
      "#ff7a7a",
      "#5ccfe6",
      "#78dba9",
      "#f2a679",
    ],
  },
  "matte-black": {
    id: "matte-black",
    label: "Matte Black",
    scheme: "dark",
    group: "omarchy",
    colors: {
      background: "#121212",
      foreground: "#eaeaea",
      surface: "#0b0b0b",
      card: "#1c1c1c",
      "card-foreground": "#eaeaea",
      popover: "#242424",
      "popover-foreground": "#eaeaea",
      primary: "#e68e0d",
      "primary-foreground": "#0b0b0b",
      secondary: "#262626",
      "secondary-foreground": "#eaeaea",
      muted: "#1f1f1f",
      "muted-foreground": "#a6a6a6",
      accent: "#2e2e2e",
      "accent-foreground": "#eaeaea",
      destructive: "#f26b6b",
      "destructive-foreground": "#0b0b0b",
      border: "#303030",
      input: "#3d3d3d",
      ring: "#e68e0d",
      success: "#66c982",
      "success-foreground": "#0b0b0b",
      warning: "#f4b942",
      "warning-foreground": "#0b0b0b",
      info: "#5eb5f7",
      "info-foreground": "#0b0b0b",
    },
    charts: [
      "#e68e0d",
      "#66c982",
      "#f4b942",
      "#b388eb",
      "#f26b6b",
      "#5eb5f7",
      "#4fd1c5",
      "#fb923c",
    ],
  },
  ristretto: {
    id: "ristretto",
    label: "Ristretto",
    scheme: "dark",
    group: "omarchy",
    colors: {
      background: "#2c2525",
      foreground: "#e6d9db",
      surface: "#211b1b",
      card: "#362e2e",
      "card-foreground": "#e6d9db",
      popover: "#403636",
      "popover-foreground": "#e6d9db",
      primary: "#f38d70",
      "primary-foreground": "#211b1b",
      secondary: "#403636",
      "secondary-foreground": "#e6d9db",
      muted: "#362e2e",
      "muted-foreground": "#bda9ab",
      accent: "#524546",
      "accent-foreground": "#e6d9db",
      destructive: "#fd6883",
      "destructive-foreground": "#211b1b",
      border: "#524546",
      input: "#635455",
      ring: "#f38d70",
      success: "#adda78",
      "success-foreground": "#211b1b",
      warning: "#f9cc6c",
      "warning-foreground": "#211b1b",
      info: "#85dacc",
      "info-foreground": "#211b1b",
    },
    charts: [
      "#f38d70",
      "#adda78",
      "#f9cc6c",
      "#a8a9eb",
      "#fd6883",
      "#85dacc",
      "#7cc59a",
      "#f5a97f",
    ],
  },
  "catppuccin-latte": {
    id: "catppuccin-latte",
    label: "Catppuccin Latte",
    scheme: "light",
    group: "omarchy",
    colors: {
      background: "#eff1f5",
      foreground: "#4c4f69",
      surface: "#e6e9ef",
      card: "#ffffff",
      "card-foreground": "#4c4f69",
      popover: "#ffffff",
      "popover-foreground": "#4c4f69",
      primary: "#1e66f5",
      "primary-foreground": "#ffffff",
      secondary: "#dce0e8",
      "secondary-foreground": "#4c4f69",
      muted: "#e6e9ef",
      "muted-foreground": "#5c5f77",
      accent: "#dce0e8",
      "accent-foreground": "#3b3e57",
      destructive: "#d20f39",
      "destructive-foreground": "#ffffff",
      border: "#ccd0da",
      input: "#bcc0cc",
      ring: "#1e66f5",
      success: "#26731a",
      "success-foreground": "#ffffff",
      warning: "#9c5b0a",
      "warning-foreground": "#ffffff",
      info: "#0b6fa4",
      "info-foreground": "#ffffff",
    },
    charts: [
      "#1e66f5",
      "#26731a",
      "#9c5b0a",
      "#8839ef",
      "#d20f39",
      "#0b6fa4",
      "#179299",
      "#fe640b",
    ],
  },
  "flexoki-light": {
    id: "flexoki-light",
    label: "Flexoki Light",
    scheme: "light",
    group: "omarchy",
    colors: {
      background: "#fffcf0",
      foreground: "#100f0f",
      surface: "#f2f0e5",
      card: "#ffffff",
      "card-foreground": "#100f0f",
      popover: "#ffffff",
      "popover-foreground": "#100f0f",
      primary: "#205ea6",
      "primary-foreground": "#fffcf0",
      secondary: "#e6e4d9",
      "secondary-foreground": "#100f0f",
      muted: "#f2f0e5",
      "muted-foreground": "#575653",
      accent: "#e6e4d9",
      "accent-foreground": "#100f0f",
      destructive: "#af3029",
      "destructive-foreground": "#fffcf0",
      border: "#dad8ce",
      input: "#cecdc3",
      ring: "#205ea6",
      success: "#536908",
      "success-foreground": "#fffcf0",
      warning: "#945b00",
      "warning-foreground": "#fffcf0",
      info: "#1c6b64",
      "info-foreground": "#fffcf0",
    },
    charts: [
      "#205ea6",
      "#536908",
      "#945b00",
      "#5e409d",
      "#af3029",
      "#1c6b64",
      "#bc5215",
      "#a02f6f",
    ],
  },
};
```

- [ ] **Step 2.6:** Replace `src/themes/palettes.ts` with the modular aggregator (preserving 100% of existing public runtime exports and `ThemeId`-defaulted types):

```ts
import { BASE_PALETTES, BASE_THEME_IDS } from "./palettes/base.js";
import { OMARCHY_PALETTES, OMARCHY_THEME_IDS } from "./palettes/omarchy.js";
import type {
  ThemeMeta as GenericThemeMeta,
  ThemePalette as GenericThemePalette,
} from "./tokens.js";

export { CHART_TOKENS, SEMANTIC_TOKENS, TYPOGRAPHY } from "./tokens.js";
export type {
  ChartPalette,
  ChartToken,
  ColorScheme,
  SemanticToken,
  ThemeGroup,
} from "./tokens.js";

export const THEME_IDS = [...BASE_THEME_IDS, ...OMARCHY_THEME_IDS] as const;

export type ThemeId = (typeof THEME_IDS)[number];
export type ThemePreference = ThemeId | "system";
export type ThemePalette<Id extends string = ThemeId> = GenericThemePalette<Id>;
export type ThemeMeta<Id extends string = ThemeId> = GenericThemeMeta<Id>;

export const PALETTES: Readonly<Record<ThemeId, ThemePalette>> = {
  ...BASE_PALETTES,
  ...OMARCHY_PALETTES,
};

export const THEMES: readonly ThemeMeta[] = THEME_IDS.map((id) => {
  const palette = PALETTES[id];
  return {
    id: palette.id,
    label: palette.label,
    scheme: palette.scheme,
    ...(palette.group !== undefined ? { group: palette.group } : {}),
    swatches: [palette.colors.background, palette.colors.card, palette.colors.primary] as const,
  };
});
```

- [ ] **Step 2.7:** Run `npx vitest run tests/themes/palettes.test.ts tests/boundaries.test.ts` and confirm GREEN pass across all 13 palettes and 156 WCAG AA contrast checks (`13 * 12`) plus zero external imports in `src/themes/`.
- [ ] **Step 2.8:** Commit:
  `git add src/themes/tokens.ts src/themes/palettes src/themes/palettes.ts tests/themes/palettes.test.ts && git commit -m "feat(themes): modularize palette registry and add 10 Omarchy themes"`

---

### Task 3: Dynamic Theme CSS (with Per-Theme `radius`) and Multi-Light Pre-paint Script

- **Classification:** Behavior-bearing (`tester` red step -> `implementer` green step + commit)
- **Glossary terms & seams preserved:** `Theme`, `Resolved Theme`, `Pre-paint Script`, `Semantic Token`, `Chart Token`, FOUC-free parity between `THEME_INLINE_SCRIPT` and `initTheme()`/`resolveTheme()`.

#### Red Step (`tester`)

- [ ] **Step 3.1:** Update `tests/themes/css.test.ts`:
  - Dynamically assert `:root, [data-theme="light"] {` and `[data-theme="${id}"] {` for every `id` in `THEME_IDS.filter((id) => id !== "light")`.
  - Assert `css.match(/--chart-7:/g)` has length `THEME_IDS.length + 1` (all themes + dark media query fallback).
  - Verify all 26 `SEMANTIC_TOKENS` and `--chart-7` inside every theme's block.
  - Assert `renderThemeBlock('[data-theme="editorial-test"]', { ...PALETTES.light, id: "editorial-test", radius: "0px" })` emits `--radius: 0px;` (testing the per-theme radius override seam).
  - Replace hardcoded `expect(THEME_IDS).toHaveLength(3)` with `expect(THEME_IDS.length).toBeGreaterThanOrEqual(13)`.
- [ ] **Step 3.2:** Update `tests/themes/inline-script.dom.test.ts`:
  - Update budget test to `< 800` characters and bytes.
  - Parameterize the parity test across `[null, ...THEME_IDS, "system", "dark", "neon"]` so every dark AND light Omarchy theme (`catppuccin-latte`, `flexoki-light`, `catppuccin`, `gruvbox`, `kanagawa`, `everforest`, `nord`, `osaka-jade`, `matte-black`, `ristretto`) is verified for `dataset.theme`, `.dark` class (`PALETTES[expected].scheme === "dark"`), and `style.colorScheme === PALETTES[expected].scheme`.
  - Update line 133 from `.replace(">=0", "")` to `.replaceAll(">=0", "")` so both `>=0` index checks in the script are stripped cleanly when checking for unescaped `<` / `>`.
- [ ] **Step 3.3:** Update `tests/themes/runtime.dom.test.ts` to add a test verifying `setTheme("catppuccin-latte")` and `setTheme("flexoki-light")` clear `.dark` and set `colorScheme = "light"`, while `setTheme("nord")` and `setTheme("osaka-jade")` add `.dark` and set `colorScheme = "dark"`.
- [ ] **Step 3.4:** Run `npx vitest run tests/themes/css.test.ts tests/themes/inline-script.dom.test.ts tests/themes/runtime.dom.test.ts` and confirm RED failures (`css.test.ts` missing new theme blocks and `renderThemeBlock`; `inline-script.dom.test.ts` failing on `catppuccin-latte` / `flexoki-light` setting `.dark` or falling back to `system`).

#### Green Step (`implementer`)

- [ ] **Step 3.5:** Update `src/themes/css.ts`:

```ts
import {
  CHART_TOKENS,
  PALETTES,
  SEMANTIC_TOKENS,
  THEME_IDS,
  TYPOGRAPHY,
  type ThemePalette,
} from "./palettes.js";

function renderPaletteDeclarations(palette: ThemePalette<string>, indent: string): string[] {
  const lines: string[] = [`${indent}color-scheme: ${palette.scheme};`];

  for (const token of SEMANTIC_TOKENS) {
    lines.push(`${indent}--${token}: ${palette.colors[token]};`);
  }

  for (let i = 0; i < CHART_TOKENS.length; i += 1) {
    lines.push(`${indent}--${CHART_TOKENS[i]}: ${palette.charts[i]};`);
  }

  lines.push(`${indent}--radius: ${palette.radius ?? TYPOGRAPHY.radius};`);
  lines.push(`${indent}--font-sans: ${TYPOGRAPHY.fontSans};`);
  lines.push(`${indent}--font-mono: ${TYPOGRAPHY.fontMono};`);
  lines.push(`${indent}--font-serif: ${TYPOGRAPHY.fontSerif};`);

  return lines;
}

export function renderThemeBlock(selector: string, palette: ThemePalette<string>): string {
  return [
    `${selector} {`,
    ...renderPaletteDeclarations(palette, "  "),
    "}",
  ].join("\n");
}

export function renderThemesCss(): string {
  const themeBlocks = THEME_IDS.filter((id) => id !== "light").map((id) =>
    renderThemeBlock(`[data-theme="${id}"]`, PALETTES[id]),
  );

  const blocks = [
    "/* Generated by scripts/build-themes.mjs from src/themes/palettes.ts. Do not edit. */",
    renderThemeBlock(':root, [data-theme="light"]', PALETTES.light),
    ...themeBlocks,
    [
      "@media (prefers-color-scheme: dark) {",
      "  :root:not([data-theme]) {",
      ...renderPaletteDeclarations(PALETTES["tokyo-night"], "    "),
      "  }",
      "}",
    ].join("\n"),
    [
      "[data-theme] {",
      "  background-color: var(--background);",
      "  color: var(--foreground);",
      "}",
    ].join("\n"),
  ];

  return `${blocks.join("\n\n")}\n`;
}
```

(Keep `renderTailwindCss()` unchanged.)

- [ ] **Step 3.6:** Update `src/themes/inline-script.ts`:

```ts
import { PALETTES, THEME_IDS, type ThemePreference } from "./palettes.js";

export interface ThemeInlineScriptOptions {
  storageKey?: string;
  legacyKeys?: readonly string[];
  defaultPreference?: ThemePreference;
}

const safeJson = (v: unknown): string =>
  JSON.stringify(v).replace(/</g, "\\u003c").replace(/>/g, "\\u003e");

const LIGHT_IDS = THEME_IDS.filter((id) => PALETTES[id].scheme === "light");
const DARK_IDS = THEME_IDS.filter((id) => PALETTES[id].scheme === "dark");
const THEME_TOKEN_LIST = safeJson([...LIGHT_IDS, ...DARK_IDS, "system"].join(" "));

export function themeInlineScript(opts: ThemeInlineScriptOptions = {}): string {
  const k = safeJson([opts.storageKey ?? "pelen-theme", ...(opts.legacyKeys ?? [])]);
  const d = safeJson(opts.defaultPreference ?? "system");
  return `(function(){try{var e=document.documentElement,s=localStorage,k=${k},t=${THEME_TOKEN_LIST}.split(" "),v,i=0,r;for(;!v&&i<k.length;i++){r=s.getItem(k[i]);if(r==="dark")r="tokyo-night";if(t.indexOf(r)>=0)v=r}if(!v)v=${d};if(v==="system")v=matchMedia("(prefers-color-scheme: dark)").matches?"tokyo-night":"light";var x=t.slice(${LIGHT_IDS.length}).indexOf(v)>=0;e.setAttribute("data-theme",v);e.classList.toggle("dark",x);e.style.colorScheme=x?"dark":"light"}catch(_){}})()`;
}

export const THEME_INLINE_SCRIPT = themeInlineScript();
```

- [ ] **Step 3.7:** Run `npm run build` (regenerating `dist/themes/themes.css` and `dist/themes/tailwind.css`) and then run:
  `npx vitest run tests/themes/css.test.ts tests/themes/inline-script.dom.test.ts tests/themes/runtime.dom.test.ts tests/public-api.test.ts`
  - Expected: All pass, including checked-in CSS match and unchanged `pelen/themes` public API snapshot.
- [ ] **Step 3.8:** Commit:
  `git add src/themes/css.ts src/themes/inline-script.ts tests/themes && git commit -m "feat(themes): emit dynamic theme CSS and multi-light pre-paint script"`

---

### Task 4: Scrollable `<ThemeSwitcher>` and Scheme-Aware Icon

- **Classification:** Behavior-bearing (`tester` red step -> `implementer` green step + commit)
- **Glossary terms & seams preserved:** `Theme Switcher`, `Theme Controller`, `Resolved Theme`, `pelen/ui` importing only `pelen/themes` public barrel (`tests/boundaries.test.ts`).

#### Red Step (`tester`)

- [ ] **Step 4.1:** Update `tests/ui/theme-switcher.test.tsx`:
  - Replace hardcoded `expect(radios).toHaveLength(4)` (`L30`) with `expect(radios).toHaveLength(THEMES.length + 1)`.
  - Update the keyboard navigation test (`L79-133`) to reference `THEMES[THEMES.length - 1]!` (last option) and `THEMES[THEMES.length - 2]!` (second-to-last option) for `End`, wrap forward/backward, and `ArrowLeft` assertions so it works for all 13+ themes.
  - Add a test asserting:
    1. Desktop `<PopoverContent>` wrapper contains `max-h-80` and `overflow-y-auto`, and mobile `<SheetContent>` list wrapper contains `max-h-[60vh]` and `overflow-y-auto`.
    2. Selecting `"Catppuccin Latte"` (a light Omarchy theme) sets `data-theme="catppuccin-latte"`, omits `.dark`, and renders the Sun icon (`svg` matching Light's Sun icon markup, distinct from Tokyo Night's Moon icon).
    3. Selecting `"Nord"` (a dark Omarchy theme) sets `data-theme="nord"`, adds `.dark`, and renders the Moon icon.
- [ ] **Step 4.2:** Run `npx vitest run tests/ui/theme-switcher.test.tsx` and confirm RED failure (radio count mismatch, missing scroll classes, and `Catppuccin Latte` rendering Moon instead of Sun).

#### Green Step (`implementer`)

- [ ] **Step 4.3:** Edit `src/ui/theme/theme-switcher.tsx`:
  - Update `renderIcon` (`L128`) from `<Match when={theme.resolved() === "light"}>` to:
    ```tsx
    <Match when={PALETTES[theme.resolved()].scheme === "light"}>
      <IconSun size={16} />
    </Match>
    ```
  - Update desktop `PopoverContent` (`L147-152`) to add a bounded scroll container (`max-h-80 overflow-y-auto`):
    ```tsx
    <PopoverContent aria-label="Theme" class="w-56 p-2">
      <div class="max-h-80 overflow-y-auto pr-0.5">
        <ThemeRadioGroup
          preference={theme.preference}
          onSelect={(next) => theme.setPreference(next)}
        />
      </div>
    </PopoverContent>
    ```
  - Update mobile `SheetContent` (`L166-172`) to add `max-h-[60vh] overflow-y-auto`:
    ```tsx
    <SheetContent side="bottom">
      <SheetTitle class="mb-3">Theme</SheetTitle>
      <div class="max-h-[60vh] overflow-y-auto pr-0.5">
        <ThemeRadioGroup
          preference={theme.preference}
          onSelect={(next) => theme.setPreference(next)}
        />
      </div>
    </SheetContent>
    ```
- [ ] **Step 4.4:** Run `npx vitest run tests/ui/theme-switcher.test.tsx` and confirm GREEN pass (including `axe(document.body)` zero violations).
- [ ] **Step 4.5:** Commit:
  `git add src/ui/theme/theme-switcher.tsx tests/ui/theme-switcher.test.tsx && git commit -m "feat(ui): support scrollable multi-theme ThemeSwitcher and scheme-based icon"`

---

### Task 5: Filterable `/themes` Docs Gallery & Expandable `<ThemeStrip>`

- **Classification:** Behavior-bearing (`tester` red step -> `implementer` green step + commit)
- **Glossary terms & seams preserved:** `Theme`, `Semantic Token`, `Chart Token`, public-specifier dogfooding in `site/` (imports only `pelen/themes` and `pelen/ui`).

#### Red Step (`tester`)

- [ ] **Step 5.1:** Add a test in `tests/ui/theme-strip-toast.test.tsx` verifying:
  - `<ThemeStrip>` renders the 3 featured themes (`tokyo-night`, `rose-pine`, `light`) by default (keeping all existing toast tests green).
  - Clicking the toggle button (`"All themes (13)"` / matching `/all themes/i`) expands `<ThemeStrip>` to render all `THEMES.length` scoped `[data-pelen-theme-tile]` tiles, including `catppuccin-latte` (without `.dark`, `colorScheme: "light"`) and `nord` (with `.dark`, `colorScheme: "dark"`), and clicking the toggle again (`"Featured themes"`) collapses back to 3 tiles.
- [ ] **Step 5.2:** Run `npx vitest run tests/ui/theme-strip-toast.test.tsx` and confirm RED failure (`ThemeStrip` currently renders all 13 tiles immediately, breaking the 3-tile default assertions and lacking the toggle button).

#### Green Step (`implementer`)

- [ ] **Step 5.3:** Update `site/src/docs/theme-strip.tsx`:
  - Add `const FEATURED_THEME_IDS: readonly ThemeId[] = ["tokyo-night", "rose-pine", "light"];` and derive `FEATURED_THEMES = FEATURED_THEME_IDS.map((id) => THEMES.find((t) => t.id === id)!).filter(Boolean)`.
  - Add `const [showAll, setShowAll] = createSignal(false);` and `const visibleThemes = () => (showAll() ? THEMES : FEATURED_THEMES);`.
  - Render a compact header toolbar above the grid with a `<Button variant="outline" size="sm" onClick={() => setShowAll((v) => !v)}>` toggling between `All themes (${THEMES.length})` and `Featured themes (${FEATURED_THEMES.length})`.
  - Iterate `<For each={visibleThemes()}>` inside the grid.
- [ ] **Step 5.4:** Update `site/src/routes/themes.tsx`:
  - Add `type SchemeFilter = "all" | "dark" | "light";` and `const [filter, setFilter] = createSignal<SchemeFilter>("all");`.
  - Render filter buttons (`All (${THEMES.length})`, `Dark (${darkCount})`, `Light (${lightCount})`) with `aria-pressed` state.
  - Render filtered themes in a responsive `grid gap-3 sm:grid-cols-2 lg:grid-cols-3` grid, each card showing label, `Active` badge when selected, scheme & optional group `<Badge variant="secondary">` pills, and the 3 swatch bars.
  - Keep the live computed token `<Table>` below.
- [ ] **Step 5.5:** Update `site/src/routes/component-page.tsx:25` heading from `"All three themes"` to `"Theme previews"`.
- [ ] **Step 5.6:** Run `npx vitest run tests/ui/theme-strip-toast.test.tsx` and `npm run typecheck` and confirm GREEN pass.
- [ ] **Step 5.7:** Commit:
  `git add site/src/routes/themes.tsx site/src/docs/theme-strip.tsx site/src/routes/component-page.tsx tests/ui/theme-strip-toast.test.tsx && git commit -m "feat(site): add filterable themes gallery and expandable ThemeStrip"`

---

### Task 6: Sync Docs, Packaged Skills, Tests, and Package Verifier

- **Classification:** Mechanical / Docs (`implementer` direct)
- **Glossary terms & seams preserved:** `Agent Skill`, `Theme`, `CooldownStore`, `Entry Point`.

- [ ] **Step 6.1:** Remove legacy v0.1 brand mentions and update theme counts/tables across repository docs:
  - `README.md`: Remove the legacy migration section (`L254-270`) and update any "three themes" wording to mention the 13 built-in core + Omarchy themes.
  - `AGENTS.md`: Edit line 10 to remove the parenthetical legacy v0.1 migration note (`only hard runtime dependency is openai`), and update line 11 (`pelen/themes`) to mention the 13 built-in core + Omarchy palettes.
  - `site/content/ai.md`: Delete the legacy migration section (`L105-114`).
  - `site/content/skills.md`: Edit `L11` (`pelen-ai` row) to remove the legacy migration phrase (`The router builder, provider ladders, cooldown stores, and structured output.`).
  - `site/content/themes.md`: Update intro, built-in themes table (all 13 themes with scheme & group), `THEME_IDS` metadata bullet, and replace "all three themes" with "all built-in themes".
  - `site/content/components.md`: Update `L3` and `L68` from "Tokyo Night, Rosé Pine, and Light" / "all three themes" to reference all built-in `pelen/themes` palettes and expandable theme previews.
  - `site/content/components.json`: Update `theme-switcher` description (`L232`) to describe choosing between System and all built-in `pelen/themes` dark and light themes.
  - `site/content/index.md`: Update `L3`, `L10`, and `L21` from "three polished themes" / "all three themes" to reflect the 13 Omarchy + core themes.
- [ ] **Step 6.2:** Update packaged `Agent Skill` markdown files and regenerate `src/skills/data.ts`:
  - `skills/pelen/SKILL.md`: Edit `L16` (`pelen-ai` bullet) to remove the legacy migration phrase.
  - `skills/pelen-ai/SKILL.md`: Edit `L3`, `L12`, `L85`, remove `L93-102` (legacy migration section), and edit `L116` (replace legacy alias anti-pattern with ignoring `RoutesExhaustedError` or swallowing `PelenError.code`).
  - `skills/pelen-themes/SKILL.md`: Update `L8`, `L87`, `L96`, `L103` to document all 13 built-in themes (`tokyo-night`, `rose-pine`, `light`, `catppuccin`, `gruvbox`, `kanagawa`, `everforest`, `nord`, `osaka-jade`, `matte-black`, `ristretto`, `catppuccin-latte`, `flexoki-light`) and optional per-theme `group`/`radius` metadata.
  - Run `npm run skills:write` to regenerate `src/skills/data.ts`.
- [ ] **Step 6.3:** Update `tests/skills/skills.test.ts` and `tests/workflows.test.ts`:
  - In `tests/skills/skills.test.ts:11-12`:
    - `pelen-themes`: `["tokyo-night", "rose-pine", "light", "catppuccin", "nord", "flexoki-light", "--chart-0", "THEME_INLINE_SCRIPT", "themes.css", "initTheme"]`
    - `pelen-ai`: `["pelen(", "PelenError", "fileCooldownStore", "cooldowns.json"]`
    - Add assertion inside `"keeps metadata, content, and packaged files in sync"` verifying `skill.content` does not match `new RegExp(String.fromCharCode(107, 101, 114, 102), "i")`.
  - In `tests/workflows.test.ts:290-296`:
    - Remove the legacy migration heading from `includesAll(readme, [...])`.
    - Replace `L295` with `expect(readme).not.toMatch(new RegExp(String.fromCharCode(107, 101, 114, 102), "i"));`.
- [ ] **Step 6.4:** Update `scripts/verify-package.mjs`:
  - `SERVER_SMOKE_SOURCE` (`L300-361`, `L412-415`): Remove the deprecated v0.1 imports/checks; check `typeof pelen === "function"`; update `THEME_INLINE_SCRIPT.length >= 800`; update `THEMES.length < 13`; verify `dist/themes/themes.css` contains `[data-theme="${theme.id}"]` for every theme in `THEMES`.
  - `SERVER_TYPECHECK_SOURCE` (`L458-543`): Remove the deprecated v0.1 runtime/type imports and variables (`L463-464`, `L479`, `L532`, `L534`, `L538`, `L541`).
- [ ] **Step 6.5:** Run verification:
  - `npm run build`
  - `npx vitest run tests/skills/skills.test.ts tests/workflows.test.ts`
  - `npm run verify:package`
  - Expected: All pass with 0 errors.
- [ ] **Step 6.6:** Commit:
  `git add README.md AGENTS.md site/content skills src/skills/data.ts tests/skills/skills.test.ts tests/workflows.test.ts scripts/verify-package.mjs && git commit -m "docs: sync skills, site docs, and package verifier for Omarchy themes and v0.1 cleanup"`

---

### Task 7: Rename and Scrub Historical `docs/` Records (Zero Legacy Brand Matches)

- **Classification:** Mechanical / Docs (`implementer` direct)
- **Glossary terms & seams preserved:** Preserves architectural rationale in ADRs (`docs/adr/`), specs (`docs/specs/`), and plans (`docs/plans/`).

- [ ] **Step 7.1:** Rename the three legacy-named historical files via `git mv`:
  - `git mv docs/adr/0001-*.md docs/adr/0001-pelen-owned-types-and-protocol-adapters.md`
  - `git mv docs/specs/2026-12-04-*.md docs/specs/2026-12-04-pelen-ai-sdk-design.md`
  - `git mv docs/plans/2026-12-04-*.md docs/plans/2026-12-04-pelen-ai-sdk.md`
- [ ] **Step 7.2:** Scrub every remaining legacy v0.1 brand mention across `docs/adr/0001-*.md`, `docs/adr/0003-*.md`, `docs/adr/0004-*.md`, `docs/adr/0005-*.md`, `docs/specs/2026-12-04-*.md`, `docs/specs/2026-12-06-*.md`, `docs/plans/2026-12-04-*.md`, and `docs/plans/2026-12-06-*.md` (replacing with `pelen` / `pelen/ai` / "legacy v0.1 package" while keeping all design decisions intact).
- [ ] **Step 7.3:** Verify zero matches across ALL tracked files (both filenames and contents):

```bash
PATTERN=$(node -e 'process.stdout.write(String.fromCharCode(107,101,114,102))')
git ls-files | grep -i "$PATTERN" && exit 1 || echo "0 filename matches"
git grep -i "$PATTERN" && exit 1 || echo "0 content matches"
```

  - Expected output:
    `0 filename matches`
    `0 content matches`
- [ ] **Step 7.4:** Commit:
  `git add -A docs/ && git commit -m "docs: remove legacy v0.1 brand references from historical records"`

---

### Task 8: Package Metadata, GitHub Sidebar Docs Link & Final Verification

- **Classification:** Mechanical / Metadata (`implementer` direct)
- **Glossary terms & seams preserved:** `Entry Point`, `Theme`, full-stack package boundary invariants.

- [ ] **Step 8.1:** Edit `package.json`:
  - Update `description` (`L4`) to:
    `"Opinionated full-stack TypeScript + SolidJS kit for AI web apps: quota-aware LLM router, Omarchy themes, streaming chat, and UI."`
  - Add `"omarchy"` to `keywords` (`L15-30`, right after `"themes"`).
- [ ] **Step 8.2:** Update the live GitHub repository sidebar metadata:

```bash
gh repo edit DennisLoska/pelen \
  --homepage "https://dennisloska.github.io/pelen/" \
  --description "Opinionated full-stack TypeScript + SolidJS kit for AI web apps: quota-aware LLM router, Omarchy themes, streaming chat, and UI."
gh repo view DennisLoska/pelen --json homepageUrl,description
```

  - Expected output includes `"homepageUrl": "https://dennisloska.github.io/pelen/"` and the exact updated description.
- [ ] **Step 8.3:** Commit `package.json`:
  `git add package.json && git commit -m "chore(pkg): sync description and omarchy keyword with GitHub sidebar"`
- [ ] **Step 8.4:** Run the complete verification gate and confirm every check passes cleanly:

```bash
PATTERN=$(node -e 'process.stdout.write(String.fromCharCode(107,101,114,102))')
! git grep -i "$PATTERN"
! (git ls-files | grep -i "$PATTERN")
npm run typecheck
npm run lint
npm run build
npm run test
npm run verify:package
npm run site:build
```

# Lothendil Built-in Themes Implementation Plan

> **For agentic workers:** REQUIRED SKILL: invoke the dispatch skill via the skill tool to implement this plan task-by-task. Execution is subagent-driven only: never execute inline. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add `lothendil` (dark deep pine-green & antique gold) and `lothendil-light` (light warm ivory parchment, deep pine & burnished gold) built-in Themes to `@pelen/kit/themes` and synchronize every generated asset, test, doc, skill, glossary entry, site page, demo doc, and verification script across the repository.

**Auto-approved:** `auto-approve: true`

**Architecture:** Define both palettes in a dedicated zero-dependency module `src/themes/palettes/lothendil.ts` using `group: "editorial"` and register them in `src/themes/palettes.ts` (bringing the catalog from 18 to 20 Themes: 3 core + 10 Omarchy + 7 editorial). CSS generation (`src/themes/css.ts`), pre-paint script generation (`src/themes/inline-script.ts`), RPC validation (`src/rpc/schemas-system.ts`), and `<ThemeSwitcher>` derive everything automatically from `THEME_IDS` and `PALETTES`; all synchronized docs, skills, site pages, and package-verification gates are updated to match the 20-theme catalog.

**Tech Stack:** TypeScript, Vitest (Node + jsdom/Solid), Tailwind v4 CSS bridge, SolidJS (`site/` and `demo/`), Node build & docs-sync scripts.

---

## File Structure

- **Create:** `src/themes/palettes/lothendil.ts` — canonical `LOTHENDIL_THEME_IDS`, `LothendilThemeId`, and `LOTHENDIL_PALETTES` (`lothendil` dark + `lothendil-light` light).
- **Modify:** `src/themes/palettes.ts` — import and aggregate `LOTHENDIL_THEME_IDS` and `LOTHENDIL_PALETTES` into `THEME_IDS` and `PALETTES`; update TSDoc count to 20.
- **Modify (generated via `npm run build`):** `dist/themes/themes.css`, `dist/themes/tailwind.css`, `src/skills/data.ts`.
- **Modify (Task 1 tests):**
  - `tests/themes/palettes.test.ts`
  - `tests/themes/editorial-themes.test.ts`
  - `tests/themes/css.test.ts`
  - `tests/themes/runtime.dom.test.ts`
  - `tests/public-api.test.ts`
  - `tests/rpc/trpc-fullstack.test.ts`
- **Modify (Task 2 tests):**
  - `tests/skills/skills.test.ts`
  - `tests/site/site-docs.test.ts`
  - `tests/ui/landing-page.test.tsx`
- **Modify (Task 2 docs, skills, glossary, site, demo, scripts):**
  - `GLOSSARY.md`
  - `AGENTS.md`
  - `README.md`
  - `skills/pelen-themes/SKILL.md`
  - `skills/pelen/SKILL.md`
  - `site/content/themes.md`
  - `site/content/index.md`
  - `site/content/getting-started.md`
  - `site/content/components.md`
  - `site/src/routes/home.tsx`
  - `site/src/registry/demo-data.ts`
  - `demo/README.md`
  - `scripts/lib/site-docs.mjs`
  - `scripts/verify-package.mjs`

---

### Task 1: Add `lothendil` and `lothendil-light` Palettes, CSS Build, and Core Tests

**Glossary terms & seams preserved:** `Theme`, `Theme Group`, `Semantic Token`, `Chart Token`, `Syntax Token`, `Pre-paint Script`, zero-dependency `src/themes` import boundary.

**Files:**
- Create: `src/themes/palettes/lothendil.ts`
- Modify: `src/themes/palettes.ts:1-62`
- Test: `tests/themes/palettes.test.ts`, `tests/themes/editorial-themes.test.ts`, `tests/themes/css.test.ts`, `tests/themes/runtime.dom.test.ts`, `tests/public-api.test.ts`, `tests/rpc/trpc-fullstack.test.ts`

- [ ] **Step 1: Write failing tests (`tester` red step, uncommitted)**

1. In `tests/themes/palettes.test.ts`:
   - Update the expected `THEME_IDS` list and `THEMES` length from 18 to 20 (3 core + 10 Omarchy + 7 editorial), appending `"lothendil"` and `"lothendil-light"` after `"obsidian"`:
   ```ts
   it("exports all 20 supported theme ids and metadata (3 core + 10 Omarchy + 7 editorial)", () => {
     expect(THEME_IDS).toEqual([
       ...expectedCoreAndOmarchy,
       "gallery",
       "white-cube",
       "atelier",
       "parchment",
       "obsidian",
       "lothendil",
       "lothendil-light",
     ]);
     expect(THEMES).toHaveLength(20);
   ```
   - Add a test asserting the exact signature colors, schemes, groups, and labels for `lothendil` and `lothendil-light`:
   ```ts
   it("registers lothendil dark and light signature colors, schemes, and editorial group", () => {
     expect(PALETTES.lothendil.label).toBe("Lothendil");
     expect(PALETTES.lothendil.scheme).toBe("dark");
     expect(PALETTES.lothendil.group).toBe("editorial");
     expect(PALETTES.lothendil.colors.background).toBe("#0e2026");
     expect(PALETTES.lothendil.colors.primary).toBe("#edc27f");

     expect(PALETTES["lothendil-light"].label).toBe("Lothendil Light");
     expect(PALETTES["lothendil-light"].scheme).toBe("light");
     expect(PALETTES["lothendil-light"].group).toBe("editorial");
     expect(PALETTES["lothendil-light"].colors.background).toBe("#fbf6eb");
     expect(PALETTES["lothendil-light"].colors.primary).toBe("#143e3d");
   });
   ```

2. In `tests/themes/editorial-themes.test.ts`:
   - Extend `EDITORIAL_IDS` to include `"lothendil"` and `"lothendil-light"`:
   ```ts
   const EDITORIAL_IDS = [
     "gallery",
     "white-cube",
     "atelier",
     "parchment",
     "obsidian",
     "lothendil",
     "lothendil-light",
   ] as const;
   ```
   - Add entries to `EXPECTED_RADII` (`lothendil: "0.625rem"`, `"lothendil-light": "0.625rem"`) and `EXPECTED_SCHEMES` (`lothendil: "dark"`, `"lothendil-light": "light"`).
   - Update `expect(THEME_IDS).toHaveLength(20)` (line 207) and test titles referencing 7 editorial / 20 themes.
   - In the `themeInlineScript()` test (around line 287), also assert `expect(script).toContain("lothendil");` and `expect(script).toContain("lothendil-light");`.

3. In `tests/themes/css.test.ts`:
   - Update line 81 from `expect(THEME_IDS).toHaveLength(18);` to `expect(THEME_IDS).toHaveLength(20);`.

4. In `tests/themes/runtime.dom.test.ts`:
   - Extend the editorial dark loop (line 123) to `["gallery", "atelier", "obsidian", "lothendil"] as const` and the editorial light loop (line 131) to `["white-cube", "parchment", "lothendil-light"] as const`.

5. In `tests/public-api.test.ts`:
   - Update lines 141-144:
   ```ts
   expect(themes.THEME_IDS).toHaveLength(20);
   expect(themes.THEME_IDS).toEqual(
     expect.arrayContaining([
       "gallery",
       "white-cube",
       "atelier",
       "parchment",
       "obsidian",
       "lothendil",
       "lothendil-light",
     ]),
   );
   ```

6. In `tests/rpc/trpc-fullstack.test.ts`:
   - After line 584 (`expect(ThemeIdSchema.safeParse("obsidian").success).toBe(true);`), add:
   ```ts
   expect(ThemeIdSchema.safeParse("lothendil").success).toBe(true);
   expect(ThemeIdSchema.safeParse("lothendil-light").success).toBe(true);
   ```

- [ ] **Step 2: Run targeted tests to verify they fail (`tester`)**

Run: `npx vitest run tests/themes/palettes.test.ts tests/themes/editorial-themes.test.ts tests/themes/css.test.ts tests/themes/runtime.dom.test.ts tests/public-api.test.ts tests/rpc/trpc-fullstack.test.ts`
Expected: FAIL because `"lothendil"` and `"lothendil-light"` are not yet in `THEME_IDS` / `PALETTES` (length 18 !== 20, `PALETTES.lothendil` undefined).

- [ ] **Step 3: Implement `src/themes/palettes/lothendil.ts` and wire into `src/themes/palettes.ts` (`implementer`)**

Create `src/themes/palettes/lothendil.ts`:

```ts
import type { ThemePalette } from "../tokens.js";

export const LOTHENDIL_THEME_IDS = ["lothendil", "lothendil-light"] as const;

export type LothendilThemeId = (typeof LOTHENDIL_THEME_IDS)[number];

export const LOTHENDIL_PALETTES: Readonly<
  Record<LothendilThemeId, ThemePalette<LothendilThemeId>>
> = {
  lothendil: {
    id: "lothendil",
    label: "Lothendil",
    description: "Deep pine green, warm gold",
    scheme: "dark",
    group: "editorial",
    radius: "0.625rem",
    colors: {
      background: "#0e2026",
      foreground: "#f6eedb",
      surface: "#122528",
      card: "#162c32",
      "card-foreground": "#f6eedb",
      popover: "#1b343b",
      "popover-foreground": "#f6eedb",
      primary: "#edc27f",
      "primary-foreground": "#122528",
      secondary: "#20383e",
      "secondary-foreground": "#f6eedb",
      muted: "#20383e",
      "muted-foreground": "#b8c5c3",
      accent: "#284046",
      "accent-foreground": "#f6eedb",
      destructive: "#f47974",
      "destructive-foreground": "#14110c",
      border: "#334549",
      input: "#3f555a",
      ring: "#edc27f",
      success: "#7ac49a",
      "success-foreground": "#122528",
      warning: "#f6ce70",
      "warning-foreground": "#122528",
      info: "#84c4db",
      "info-foreground": "#122528",
    },
    charts: [
      "#edc27f",
      "#7ac49a",
      "#f6ce70",
      "#c9a8e6",
      "#f47974",
      "#84c4db",
      "#6cc7be",
      "#e8a88a",
    ],
  },
  "lothendil-light": {
    id: "lothendil-light",
    label: "Lothendil Light",
    description: "Warm parchment, pine & gold",
    scheme: "light",
    group: "editorial",
    radius: "0.625rem",
    colors: {
      background: "#fbf6eb",
      foreground: "#172f30",
      surface: "#f2e9d6",
      card: "#f5eddc",
      "card-foreground": "#172f30",
      popover: "#fbf6eb",
      "popover-foreground": "#172f30",
      primary: "#143e3d",
      "primary-foreground": "#fbf6eb",
      secondary: "#eee5d3",
      "secondary-foreground": "#172f30",
      muted: "#eee5d3",
      "muted-foreground": "#566560",
      accent: "#e9deca",
      "accent-foreground": "#172f30",
      destructive: "#a82a2a",
      "destructive-foreground": "#fcf9f2",
      border: "#dcd4c3",
      input: "#cfc4ae",
      ring: "#143e3d",
      success: "#1f6a4f",
      "success-foreground": "#fcf9f2",
      warning: "#86541a",
      "warning-foreground": "#fcf9f2",
      info: "#30637c",
      "info-foreground": "#fcf9f2",
    },
    charts: [
      "#143e3d",
      "#86541a",
      "#1f6a4f",
      "#6d458a",
      "#a82a2a",
      "#30637c",
      "#234c59",
      "#9a4e2a",
    ],
  },
};
```

Update `src/themes/palettes.ts`:
- Import `{ LOTHENDIL_PALETTES, LOTHENDIL_THEME_IDS } from "./palettes/lothendil.js";`
- Update TSDoc on `THEME_IDS` to `/** Ids of all 20 built-in Themes: core first, then Omarchy, then editorial. */`
- Append `...LOTHENDIL_THEME_IDS` into `THEME_IDS` and `...LOTHENDIL_PALETTES` into `PALETTES`.

- [ ] **Step 4: Build and run targeted tests (`implementer`)**

Run:
```bash
npm run build && npm run build:check-themes && npx vitest run tests/themes/ tests/public-api.test.ts tests/rpc/trpc-fullstack.test.ts tests/boundaries.test.ts
```
Expected: PASS across all tests, WCAG AA contrast >= 4.5, syntax contrast >= 4.5, inline script < 800 bytes, boundary rules intact, generated CSS synced.

- [ ] **Step 5: Commit (`implementer`)**

```bash
git add src/themes/palettes/lothendil.ts src/themes/palettes.ts tests/themes/palettes.test.ts tests/themes/editorial-themes.test.ts tests/themes/css.test.ts tests/themes/runtime.dom.test.ts tests/public-api.test.ts tests/rpc/trpc-fullstack.test.ts
git commit -m "feat(themes): add lothendil and lothendil-light editorial palettes"
```

---

### Task 2: Synchronize Docs, Skills, Glossary, Site, Demo Copy, Scripts, and Sync Tests

**Glossary terms & seams preserved:** `Theme`, `Theme Group`, `Docs Claim`, `Docs Drift Report`, `AGENTS.md` Rule 6 (`docs:check`) and package verification (`verify:package`).

**Files:**
- Modify (tests): `tests/skills/skills.test.ts:250-253`, `tests/site/site-docs.test.ts:294-335`, `tests/ui/landing-page.test.tsx:330-338`
- Modify (docs/skills/glossary): `GLOSSARY.md:235`, `AGENTS.md:12`, `README.md:31,345,368`, `skills/pelen-themes/SKILL.md:8,12,92-96,108,115`, `skills/pelen/SKILL.md:8,18,55`, `src/skills/data.ts` (regenerated by `npm run build`)
- Modify (site/demo/scripts): `site/content/themes.md:3,22-27,112`, `site/content/index.md:3,34,41`, `site/content/getting-started.md:227`, `site/content/components.md:3,141`, `site/src/routes/home.tsx:55`, `site/src/registry/demo-data.ts:99`, `demo/README.md:9`, `scripts/lib/site-docs.mjs:186`, `scripts/verify-package.mjs:642-643,1634,1843`

- [ ] **Step 1: Write failing tests (`tester` red step, uncommitted)**

1. In `tests/skills/skills.test.ts`:
   - Update lines 250-253 to require `\b20\b` (and reject stale `\b18\s+(?:built-in|core)\b` or `\b13\s+(?:built-in|core)\b`) and check that `pelen-themes` documents `"lothendil"` and `"lothendil-light"`:
   ```ts
   if (skill.name === "pelen" || skill.name === "pelen-themes") {
     expect(skill.content, `${skill.name} should document 20 themes`).toMatch(/\b20\b/);
     expect(skill.content, `${skill.name} has stale 13 theme count`).not.toMatch(/\b13\s+(?:built-in|core)\b/i);
   }
   if (skill.name === "pelen-themes") {
     expect(skill.content).toContain("`lothendil`");
     expect(skill.content).toContain("`lothendil-light`");
   }
   ```

2. In `tests/site/site-docs.test.ts`:
   - Update line 294-296 from `"18 built-in themes"` to `"20 built-in themes"` (and test title).
   - In the `themes.md` test (around lines 320-334), also assert that `themeRow("lothendil")` and `themeRow("lothendil-light")` are defined.

3. In `tests/ui/landing-page.test.tsx`:
   - Update line 334 from `.toContain("18 built-in themes")` to `.toContain("20 built-in themes")`.

- [ ] **Step 2: Run targeted tests to verify they fail (`tester`)**

Run: `npx vitest run tests/skills/skills.test.ts tests/site/site-docs.test.ts tests/ui/landing-page.test.tsx`
Expected: FAIL because skills, site docs, and demo-data still report 18 themes and omit `lothendil` / `lothendil-light`.

- [ ] **Step 3: Update all docs, skills, glossary, site, demo copy, and verification scripts (`implementer`)**

1. **`GLOSSARY.md` (line 235):**
   Update `"18 built-in themes"` -> `"20 built-in themes"` and `5 editorial (...)` -> ``7 editorial (`gallery`, `white-cube`, `atelier`, `parchment`, `obsidian`, `lothendil`, `lothendil-light`)``.

2. **`AGENTS.md` (line 12):**
   Update `"18 built-in palettes (3 core + 10 Omarchy + 5 editorial)"` -> `"20 built-in palettes (3 core + 10 Omarchy + 7 editorial)"`.

3. **`README.md` (lines 31, 345, 368):**
   - Line 31: `18 built-in themes` -> `20 built-in themes`
   - Line 345: `18 built-in themes` -> `20 built-in themes` and ``5 editorial (`gallery`, `white-cube`, `atelier`, `parchment`, `obsidian`)`` -> ``7 editorial (`gallery`, `white-cube`, `atelier`, `parchment`, `obsidian`, `lothendil`, `lothendil-light`)``
   - Line 368: `18 themes` -> `20 themes`

4. **`skills/pelen-themes/SKILL.md`:**
   - Line 8: `18 built-in themes` -> `20 built-in themes`; ``5 editorial palettes (`gallery`, `white-cube`, `atelier`, `parchment`, `obsidian`)`` -> ``7 editorial palettes (`gallery`, `white-cube`, `atelier`, `parchment`, `obsidian`, `lothendil`, `lothendil-light`)``
   - Line 12: `all 18 themes` -> `all 20 themes`
   - Line 92: `18 themes` -> `20 themes`
   - Line 95: ``- Editorial (7): `gallery`, `white-cube`, `atelier`, `parchment`, `obsidian`, `lothendil`, `lothendil-light` ``
   - Line 108: `all 18 themes` -> `all 20 themes`
   - Line 115: include `` `lothendil-light` `` in the light/editorial palette list.

5. **`skills/pelen/SKILL.md`:**
   - Line 8: `18 built-in themes` -> `20 built-in themes`
   - Line 18: `18 themes (3 core + 10 Omarchy + 5 editorial)` -> `20 themes (3 core + 10 Omarchy + 7 editorial)`
   - Line 55: `18 themes` -> `20 themes`

6. **`site/content/themes.md`:**
   - Line 3: `18 hand-tuned built-in themes (3 core + 10 Omarchy + 5 editorial palettes)` -> `20 hand-tuned built-in themes (3 core + 10 Omarchy + 7 editorial palettes)`
   - After the `obsidian` table row (line 26), add:
     ```markdown
     | `lothendil` | dark | editorial | Deep pine-green surfaces with warm antique gold accents. |
     | `lothendil-light` | light | editorial | Warm ivory parchment with deep forest-pine and burnished gold accents. |
     ```
   - Line 112 (`THEME_IDS` list): append `"lothendil", "lothendil-light"` after `"obsidian"`.

7. **`site/content/index.md` (lines 3, 34, 41):** `18 built-in themes` -> `20 built-in themes`.
8. **`site/content/getting-started.md` (line 227):** `18 built-in themes` -> `20 built-in themes`.
9. **`site/content/components.md` (lines 3, 141):** `18 built-in themes` -> `20 built-in themes`.
10. **`site/src/routes/home.tsx` (line 55):** `"18 built-in themes ..."` -> `"20 built-in themes ..."`.
11. **`site/src/registry/demo-data.ts` (line 99):**
    Update `**18 built-in themes** (3 core + 10 Omarchy + 5 editorial palettes)` -> `**20 built-in themes** (3 core + 10 Omarchy + 7 editorial palettes)` and include `Lothendil` in the example list.
12. **`demo/README.md` (line 9):** `18 built-in themes` -> `20 built-in themes`.
13. **`scripts/lib/site-docs.mjs` (line 186):** `18 themes` -> `20 themes`.
14. **`scripts/verify-package.mjs` (lines 642-643, 1634, 1843):**
    - Line 642-643: `THEMES.length !== 20` and message `20 themes`
    - Line 1634: `THEMES.length !== 20 || !PALETTES.gallery?.colors?.background || !PALETTES.lothendil?.colors?.background`
    - Line 1843: `THEMES.length !== 20 || typeof THEME_INLINE_SCRIPT !== "string"`
    (Do NOT touch line 1747 `<ProgressBar value={18} max={20}`.)

- [ ] **Step 4: Build, regenerate skills data, and verify all tests + docs-sync + site build (`implementer`)**

Run:
```bash
npm run build && npm run build:check-themes && npm run docs:check && npm run docs:coverage && npx vitest run tests/skills/skills.test.ts tests/site/ tests/ui/landing-page.test.tsx tests/docs-sync/
```
Expected: PASS with zero drift, `src/skills/data.ts` regenerated and clean, all skill/site/docs-sync tests green.

- [ ] **Step 5: Commit (`implementer`)**

```bash
git add GLOSSARY.md AGENTS.md README.md skills/pelen-themes/SKILL.md skills/pelen/SKILL.md src/skills/data.ts site/content/themes.md site/content/index.md site/content/getting-started.md site/content/components.md site/src/routes/home.tsx site/src/registry/demo-data.ts demo/README.md scripts/lib/site-docs.mjs scripts/verify-package.mjs tests/skills/skills.test.ts tests/site/site-docs.test.ts tests/ui/landing-page.test.tsx
git commit -m "docs(themes): sync 20-theme catalog, skills, site, and verification for lothendil"
```

---

## Verification & Visual Demo Gate (Phase 4)

After Task 1 and Task 2 complete and pass T2 merged per-task reviews:
1. Run full automated verification suite via `tester` (script runner): `npm run build`, `npm run build:check-themes`, `npm run typecheck`, `npm run lint`, `npm run guard`, `npm run test`, `npm run docs:coverage`, `npm run docs:check`, `npm run site:build`, `npm run verify:package`.
2. Run Live Visual Verification in the Pelenloth demo app (`npm run demo` in Offline Mode):
   - Launch `demo/` in Offline Mode, switch to `lothendil` (dark) and `lothendil-light` (light) via `<ThemeSwitcher>`.
   - Capture full visual screenshots under gitignored `demo/.verify/` for both `lothendil` and `lothendil-light` (covering Overview/Tasks, Chat Sidebar, AI Settings, and Eval Lab / System surfaces).
   - Inspect every screenshot via `read_file` to confirm deep pine-green + antique-gold dark aesthetics, warm ivory parchment + forest-pine + gold light aesthetics, legible inputs/borders/badges/code blocks, and zero layout/contrast regressions.
   - Cleanly terminate the demo server and verify zero leaked child processes before leaving Phase 4.

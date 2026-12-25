# Missing UI Primitives Implementation Plan

> **For agentic workers:** REQUIRED SKILL: invoke the dispatch skill via the skill tool to implement this plan task-by-task. Execution is subagent-driven only: never execute inline. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add six missing accessible UI primitives (`Combobox`, `ScrollArea`/`ScrollBar`, `RadioGroup`/`RadioGroupItem`/`RadioInput`, `Slider`/`RangeInput`, `ColorInput`, and `FileInput`/`FileDropzone`) to `@pelen/kit/ui` with zero new dependencies, full TSDoc/examples, unit + `vitest-axe` tests, docs/skills/site previews, and Verification Matrix updates.

**Auto-approved:** auto-approve: true

**Architecture:** Build rich interactive primitives on the already-installed `@kobalte/core@^0.13.15` subpaths (`combobox`, `radio-group`, `slider`) alongside lightweight semantic-token native inputs (`RadioInput`, `RangeInput`, `ColorInput`) and clean wrappers (`ScrollArea`/`ScrollBar`, `FileInput`/`FileDropzone`). Style exclusively with `@pelen/kit/themes` semantic tokens and `.pelen-scrollbar` rules in `src/ui/tailwind.css`. Keep all edits strictly outside sibling-owned files (`select.tsx`, `checkbox.tsx`, `switch.tsx`, `tabs.tsx`, `dialog.tsx`, `sheet.tsx`, `input.tsx`, `button.tsx`, `src/ui/media/*`).

**Tech Stack:** SolidJS 1.9, `@kobalte/core` 0.13.15, Tailwind v4, TypeScript 6, Vitest + `@solidjs/testing-library` + `@testing-library/user-event` + `vitest-axe`.

---

## Glossary Terms Preserved

- **UI Primitive:** low-level accessible SolidJS building block exported from `@pelen/kit/ui`, styled exclusively with Semantic Tokens.
- **Semantic Tokens:** `@pelen/kit/themes` CSS variables (`--color-border`, `--color-muted-foreground`, etc.) exposed via Tailwind v4 utilities.
- **Verification Matrix / Demo Surface:** path classification rules in `scripts/lib/verification-matrix.mjs` verified by `verification-matrix.test.ts` and `verification-reach.test.ts`.

---

### Task 1: `Combobox` primitive

**Files:**
- Create: `src/ui/primitives/combobox.tsx`
- Test: `tests/ui/combobox.test.tsx`

- [ ] **Step 1: Write failing tests (`tester` red step)**
  In `tests/ui/combobox.test.tsx`, test:
  - Renders visible `label` (with `labelClass`), `placeholder`, `id`, `data-testid`, `aria-describedby`, and `aria-label` when no visible label is given.
  - Controlled `value` displays matching option label; typing filters options by `contains` and selecting an option emits string `value` to `onChange`.
  - Uncontrolled `defaultValue` initializes selected option and updates on selection.
  - Respects `disabled` options and root `disabled` state.
  - Renders `emptyText` (default `"No matching options."` and custom `emptyText`) when filter matches zero options.
  - Supports controlled `open` / `defaultOpen` and calls `onOpenChange`.
  - Renders option `description` and `icon` when provided.
  - Applies responsive mobile touch target classes (`min-h-11 md:min-h-0`) on control/trigger/items and `max-w-[calc(100vw-1rem)]` on content.
  - Passes `axe(container)` with zero accessibility violations (both closed and open states, and with visible `label` or `aria-label`).

- [ ] **Step 2: Verify tests fail**
  Run: `npx vitest run --project ui tests/ui/combobox.test.tsx`
  Expected: FAIL (module `../../src/ui/primitives/combobox.js` does not exist).

- [ ] **Step 3: Implement `src/ui/primitives/combobox.tsx` (`implementer` green step)**
  - Export `export type ComboboxOption = SelectOption;` (imported as `type { SelectOption }` from `./select.js`).
  - Export `export interface ComboboxProps` with complete TSDoc on every property (`options`, `value?`, `defaultValue?`, `onChange?`, `label?`, `labelClass?`, `"aria-label"?`, `"aria-describedby"?`, `placeholder?`, `emptyText?`, `disabled?`, `open?`, `defaultOpen?`, `onOpenChange?`, `id?`, `name?`, `"data-testid"?`, `class?`).
  - Export `export function Combobox(props: ComboboxProps): JSX.Element` with TSDoc summary and runnable `tsx` `@example` importing from `"@pelen/kit/ui"`.
  - Use `Combobox as KobalteCombobox, useComboboxContext` from `"@kobalte/core/combobox"`.
  - Map string `value` / `defaultValue` to matching `ComboboxOption` (`props.options.find(...) ?? null` when `props.value !== undefined`). Emit `next.value` in `onChange`.
  - Render `KobalteCombobox.Label`, `KobalteCombobox.HiddenSelect`, `KobalteCombobox.Control` (`min-h-11 md:min-h-0 h-9`), `KobalteCombobox.Input` (forwarding `id`, `aria-label` when no `label`, `aria-describedby`, `data-testid`), `KobalteCombobox.Trigger` (`min-h-11 md:min-h-0`, `IconChevronDown` rotating on `data-[expanded]`), and `KobalteCombobox.Portal` -> `<div role="region" data-kb-top-layer="" aria-label={...}>` -> `KobalteCombobox.Content` (`max-w-[calc(100vw-1rem)]`) -> `KobalteCombobox.Listbox` + empty state `<Show when={ctx.collection().size === 0}>` rendering `emptyText ?? "No matching options."`.
  - Item component renders `min-h-11 md:min-h-0`, `icon`, `ItemLabel`, optional `ItemDescription`, and `ItemIndicator` with `IconCheck`.

- [ ] **Step 4: Run tests and verify green**
  Run: `npx vitest run --project ui tests/ui/combobox.test.tsx`
  Expected: PASS.

- [ ] **Step 5: Commit**
  ```bash
  git add src/ui/primitives/combobox.tsx tests/ui/combobox.test.tsx
  git commit -m "feat(ui): add Combobox primitive"
  ```

---

### Task 2: `ScrollArea`/`ScrollBar` and `ColorInput` primitives

**Files:**
- Create: `src/ui/primitives/scroll-area.tsx`
- Modify: `src/ui/tailwind.css`
- Create: `src/ui/primitives/color-input.tsx`
- Test: `tests/ui/scroll-area.test.tsx`
- Test: `tests/ui/color-input.test.tsx`

- [ ] **Step 1: Write failing tests (`tester` red step)**
  - In `tests/ui/scroll-area.test.tsx`, test:
    - `ScrollArea` defaults to `orientation="vertical"` (`overflow-y-auto overflow-x-hidden pelen-scrollbar`), supports `orientation="horizontal"` (`overflow-x-auto overflow-y-hidden`), and `orientation="both"` (`overflow-auto`).
    - Forwards `JSX.HTMLAttributes<HTMLDivElement>` (`id`, `role`, `aria-label`, `tabindex`, `data-testid`, custom `class`) and renders children.
    - `ScrollBar` renders decorative `data-slot="scroll-bar"`, `aria-hidden="true"`, `data-orientation` (`vertical` default, `horizontal` when set), and merges `class`.
    - `src/ui/tailwind.css` defines `.pelen-scrollbar` with `scrollbar-width: thin` and semantic token colors (`--color-border`, `--color-muted-foreground`).
    - Passes `axe(container)` with zero accessibility violations.
  - In `tests/ui/color-input.test.tsx`, test:
    - `ColorInput` renders `<input type="color">` with semantic token border/background/focus classes.
    - Forwards native attributes (`value`, `name`, `id`, `disabled`, `aria-label`, `data-testid`, `onInput`, `onChange`).
    - Sets `aria-invalid="true"` when `invalid={true}` and preserves explicit `aria-invalid` otherwise.
    - Passes `axe(container)` with zero accessibility violations.

- [ ] **Step 2: Verify tests fail**
  Run: `npx vitest run --project ui tests/ui/scroll-area.test.tsx tests/ui/color-input.test.tsx`
  Expected: FAIL (modules do not exist).

- [ ] **Step 3: Implement `ScrollArea`, `ScrollBar`, `.pelen-scrollbar` CSS, and `ColorInput` (`implementer` green step)**
  - Create `src/ui/primitives/scroll-area.tsx`:
    - Export `ScrollAreaOrientation = "vertical" | "horizontal" | "both"`, `ScrollAreaProps`, `ScrollArea`, `ScrollBarProps`, `ScrollBar` with complete TSDoc and runnable `@example` blocks.
  - Modify `src/ui/tailwind.css`:
    - Add `.pelen-scrollbar` thin themed scrollbar styles (`scrollbar-width: thin`, `scrollbar-color`, `::-webkit-scrollbar*` using `var(--color-border)` and `var(--color-muted-foreground)`).
  - Create `src/ui/primitives/color-input.tsx`:
    - Export `ColorInputProps` (`Omit<JSX.InputHTMLAttributes<HTMLInputElement>, "type"> & { invalid?: boolean; "data-testid"?: string }`) and `ColorInput` with complete TSDoc and runnable `@example` block.

- [ ] **Step 4: Run tests and verify green**
  Run: `npx vitest run --project ui tests/ui/scroll-area.test.tsx tests/ui/color-input.test.tsx`
  Expected: PASS.

- [ ] **Step 5: Commit**
  ```bash
  git add src/ui/primitives/scroll-area.tsx src/ui/tailwind.css src/ui/primitives/color-input.tsx tests/ui/scroll-area.test.tsx tests/ui/color-input.test.tsx
  git commit -m "feat(ui): add ScrollArea, ScrollBar, and ColorInput primitives"
  ```

---

### Task 3: `RadioGroup`, `RadioGroupItem`, and `RadioInput` primitives

**Files:**
- Create: `src/ui/primitives/radio-group.tsx`
- Test: `tests/ui/radio-group.test.tsx`

- [ ] **Step 1: Write failing tests (`tester` red step)**
  In `tests/ui/radio-group.test.tsx`, test:
  - `RadioGroup` + `RadioGroupItem` renders accessible `radiogroup` with visible `label`, `description`, `name`, `id`, `data-testid`, `aria-label`, `aria-describedby`.
  - Controlled `value` + `onChange` and uncontrolled `defaultValue` update selection on click and keyboard arrow navigation.
  - Supports `orientation="vertical"` (default) and `orientation="horizontal"`.
  - Respects group-level `disabled` and item-level `disabled`.
  - Renders item `description` when provided.
  - `RadioInput` renders `<input type="radio">` forwarding native props (`name`, `value`, `checked`, `disabled`, `aria-label`, `data-testid`, `onChange`) and `invalid` (`aria-invalid="true"`).
  - Passes `axe(container)` with zero violations for both `RadioGroup` and `RadioInput`.

- [ ] **Step 2: Verify tests fail**
  Run: `npx vitest run --project ui tests/ui/radio-group.test.tsx`
  Expected: FAIL (module does not exist).

- [ ] **Step 3: Implement `src/ui/primitives/radio-group.tsx` (`implementer` green step)**
  - Export `RadioGroupOrientation`, `RadioGroupProps`, `RadioGroup`, `RadioGroupItemProps`, `RadioGroupItem`, `RadioInputProps`, `RadioInput` with complete TSDoc and runnable `@example` blocks.
  - Back `RadioGroup` and `RadioGroupItem` with `RadioGroup as KobalteRadioGroup` from `"@kobalte/core/radio-group"`.
  - Style `RadioInput` with `size-4 shrink-0 cursor-pointer border-input accent-primary` + focus-visible ring + disabled + `aria-[invalid=true]` styling.

- [ ] **Step 4: Run tests and verify green**
  Run: `npx vitest run --project ui tests/ui/radio-group.test.tsx`
  Expected: PASS.

- [ ] **Step 5: Commit**
  ```bash
  git add src/ui/primitives/radio-group.tsx tests/ui/radio-group.test.tsx
  git commit -m "feat(ui): add RadioGroup, RadioGroupItem, and RadioInput primitives"
  ```

---

### Wave 1 Checkpoint (T2 Merged Task Review)

Dispatch a fresh `task-reviewer` (`dispatch/merged-reviewer-prompt.md`) over Wave 1 (`<wave1-base>..HEAD`) to verify spec compliance and code quality across Tasks 1-3 before starting Wave 2.

---

### Task 4: `Slider` and `RangeInput` primitives

**Files:**
- Create: `src/ui/primitives/slider.tsx`
- Test: `tests/ui/slider.test.tsx`

- [ ] **Step 1: Write failing tests (`tester` red step)**
  In `tests/ui/slider.test.tsx`, test:
  - `Slider` renders single-thumb slider (`defaultValue={[40]}`, `min={0}`, `max={100}`, `step={5}`) with accessible `slider` role, `aria-valuemin`/`aria-valuemax`/`aria-valuenow`.
  - Controlled `value` and `onChange` update on keyboard `ArrowRight`/`ArrowLeft`.
  - Multi-thumb range mode (`value={[20, 80]}`) renders 2 thumbs with distinct `aria-valuenow` values.
  - `label`, `showValue`, and `formatValue` render formatted value text.
  - Supports `disabled`, `aria-label` (without visible `label`), `data-testid`, `id`, `name`, `class`.
  - `RangeInput` applies `min`, `max`, and `step` BEFORE `value` on mount AND on reactive signal updates so values above default `100` (e.g. `min={0}`, `max={500}`, `step={10}`, `value={350}`) are NOT clamped to `100` by jsdom/browser!
  - `RangeInput` supports callback `ref`, `disabled`, `invalid`, `aria-label`, `data-testid`, `onInput`.
  - Passes `axe(container)` with zero accessibility violations for single `Slider`, dual-thumb `Slider`, and `RangeInput`.

- [ ] **Step 2: Verify tests fail**
  Run: `npx vitest run --project ui tests/ui/slider.test.tsx`
  Expected: FAIL (module does not exist).

- [ ] **Step 3: Implement `src/ui/primitives/slider.tsx` (`implementer` green step)**
  - Export `SliderProps`, `Slider`, `RangeInputProps`, `RangeInput` with complete TSDoc and runnable `@example` blocks.
  - Back `Slider` with `Slider as KobalteSlider` from `"@kobalte/core/slider"`.
  - Use `<Index each={thumbIndices()}>` or `<For each={...}>` to render one `KobalteSlider.Thumb` + `KobalteSlider.Input` per value entry (defaulting to 1 thumb). Pass `aria-label` to `KobalteSlider.Input` when no visible `label` is supplied (using thumb-specific suffix when multiple thumbs exist).
  - Implement `RangeInput` using `createEffect` that sets `element.min`, `element.max`, `element.step` before `element.value` so reactive values outside `[0, 100]` are never clamped.

- [ ] **Step 4: Run tests and verify green**
  Run: `npx vitest run --project ui tests/ui/slider.test.tsx`
  Expected: PASS.

- [ ] **Step 5: Commit**
  ```bash
  git add src/ui/primitives/slider.tsx tests/ui/slider.test.tsx
  git commit -m "feat(ui): add Slider and RangeInput primitives"
  ```

---

### Task 5: `FileInput` and `FileDropzone` primitives

**Files:**
- Create: `src/ui/primitives/file-input.tsx`
- Test: `tests/ui/file-input.test.tsx`

- [ ] **Step 1: Write failing tests (`tester` red step)**
  In `tests/ui/file-input.test.tsx`, test:
  - `FileInput` renders accessible trigger button (default label `"Choose file"` / `"Choose files"` when `multiple`, or custom `children`), clicking trigger opens hidden `<input type="file">`.
  - Selecting file(s) calls `onFiles(files)` with a `File[]` array AND resets `input.value = ""` so re-selecting the exact same file fires `onFiles` a second time.
  - Empty selection does not invoke `onFiles`.
  - Forwards `accept`, `multiple`, `disabled`, `id`, `name`, `data-testid`, `aria-label`. Clicking when `disabled` does not trigger file selection.
  - `FileDropzone` renders keyboard-accessible drop zone (`<button type="button">`), displays default/custom `title` and `description` / accept hint, triggers file input on click/keyboard activation.
  - Dragging files over `FileDropzone` sets `data-dragging="true"` highlight state; `dragleave` clears it; `drop` clears it and calls `onFiles(files)` (slicing to 1 file when `!multiple`, ignoring drop when `disabled`).
  - Hidden `<input type="file">` inside `FileDropzone` also resets `input.value = ""` after pick.
  - Passes `axe(container)` with zero accessibility violations for both `FileInput` and `FileDropzone`.

- [ ] **Step 2: Verify tests fail**
  Run: `npx vitest run --project ui tests/ui/file-input.test.tsx`
  Expected: FAIL (module does not exist).

- [ ] **Step 3: Implement `src/ui/primitives/file-input.tsx` (`implementer` green step)**
  - Export `FileInputProps`, `FileInput`, `FileDropzoneProps`, `FileDropzone` with complete TSDoc and runnable `@example` blocks.
  - Use `IconUpload` from `../icons.js` and `cn` from `../cn.js`.
  - Ensure `input.value = ""` executes immediately after extracting `Array.from(input.files ?? [])` in both components.
  - Use a drag depth counter in `FileDropzone` (`dragDepth`) so entering/leaving child elements does not flicker `data-dragging`.

- [ ] **Step 4: Run tests and verify green**
  Run: `npx vitest run --project ui tests/ui/file-input.test.tsx`
  Expected: PASS.

- [ ] **Step 5: Commit**
  ```bash
  git add src/ui/primitives/file-input.tsx tests/ui/file-input.test.tsx
  git commit -m "feat(ui): add FileInput and FileDropzone primitives"
  ```

---

### Task 6: Barrel exports and Public API snapshot

**Files:**
- Modify: `src/ui/index.ts`
- Modify: `tests/ui/public-api.test.tsx`
- Modify: `tests/ui/__snapshots__/public-api.test.tsx.snap`

- [ ] **Step 1: Export all new primitives and types in `src/ui/index.ts` and update public API tests**
  - Export in alphabetical order alongside existing primitives in `src/ui/index.ts`:
    - `ColorInput, type ColorInputProps` from `./primitives/color-input.js`
    - `Combobox, type ComboboxOption, type ComboboxProps` from `./primitives/combobox.js`
    - `FileDropzone, FileInput, type FileDropzoneProps, type FileInputProps` from `./primitives/file-input.js`
    - `RadioGroup, RadioGroupItem, RadioInput, type RadioGroupItemProps, type RadioGroupOrientation, type RadioGroupProps, type RadioInputProps` from `./primitives/radio-group.js`
    - `ScrollArea, ScrollBar, type ScrollAreaOrientation, type ScrollAreaProps, type ScrollBarProps` from `./primitives/scroll-area.js`
    - `RangeInput, Slider, type RangeInputProps, type SliderProps` from `./primitives/slider.js`
  - Add all new value exports to `tests/ui/public-api.test.tsx` and update snapshot (`npx vitest run --project ui tests/ui/public-api.test.tsx -u`).

- [ ] **Step 2: Build and run doc coverage & UI tests**
  Run: `npm run build && npm run docs:coverage -- --entry ui && npx vitest run --project ui`
  Expected: PASS with zero missing TSDoc or failing `@example` compilations.

- [ ] **Step 3: Commit**
  ```bash
  git add src/ui/index.ts tests/ui/public-api.test.tsx tests/ui/__snapshots__/public-api.test.tsx.snap
  git commit -m "feat(ui): export new primitives from @pelen/kit/ui"
  ```

---

### Wave 2 Checkpoint (T2 Merged Task Review)

Dispatch a fresh `task-reviewer` (`dispatch/merged-reviewer-prompt.md`) over Wave 2 (`<wave2-base>..HEAD`) to verify spec compliance and code quality across Tasks 4-6 before starting Wave 3.

---

### Task 7: Docs, Site Previews, Skills, and Glossary

**Files:**
- Modify: `site/content/components.json`
- Modify: `site/content/components.md`
- Modify: `site/src/registry/previews.tsx`
- Modify: `tests/site/site-docs.test.ts`
- Modify: `skills/pelen-ui/SKILL.md`
- Regenerate: `src/skills/data.ts` (via `npm run skills:write`)
- Modify: `GLOSSARY.md`

- [ ] **Step 1: Add component catalog entries, live previews, skill docs, and glossary updates**
  - Add 10 `primitives` entries to `site/content/components.json`: `combobox`, `scroll-area`, `scroll-bar`, `radio-group`, `radio-input`, `slider`, `range-input`, `color-input`, `file-input`, `file-dropzone`. Each usage snippet must import from `"@pelen/kit/ui"` and compile cleanly under `docs:check`.
  - Add matching interactive previews in `site/src/registry/previews.tsx` and register all 10 slugs in the preview map.
  - Add all 10 slugs to `slugs` in `tests/site/site-docs.test.ts`.
  - Update `site/content/components.md` primitives list.
  - Update `skills/pelen-ui/SKILL.md` to mention `Combobox`, `ScrollArea`, `ScrollBar`, `RadioGroup`, `RadioInput`, `Slider`, `RangeInput`, `ColorInput`, `FileInput`, `FileDropzone` while keeping `skills/pelen-ui/SKILL.md` strictly <= 12,000 bytes (verify `wc -c skills/pelen-ui/SKILL.md`).
  - Run `npm run skills:write` to regenerate `src/skills/data.ts`.
  - Update `GLOSSARY.md` (`UI Primitive` description and entries for the new primitives if appropriate, zero emdashes).

- [ ] **Step 2: Verify docs, skills, and site build**
  Run: `npm run build && npm run docs:check && npx vitest run tests/site tests/skills && npm run site:build && npm run guard:bundle -- --bundle site/dist`
  Expected: PASS.

- [ ] **Step 3: Commit**
  ```bash
  git add site/content/components.json site/content/components.md site/src/registry/previews.tsx tests/site/site-docs.test.ts skills/pelen-ui/SKILL.md src/skills/data.ts GLOSSARY.md
  git commit -m "docs(ui,site,skills): document and preview new UI primitives"
  ```

---

### Task 8: Verification Matrix classification and tests

**Files:**
- Modify: `scripts/lib/verification-matrix.mjs`
- Modify: `tests/scripts/verification-matrix.test.ts`
- Regenerate: `AGENTS.md` (only if `npm run matrix:write` changes it)

- [ ] **Step 1: Add the 6 new primitive files to `"UI without a Demo Surface"` and test cases**
  - Add `src/ui/primitives/color-input.tsx`, `src/ui/primitives/combobox.tsx`, `src/ui/primitives/file-input.tsx`, `src/ui/primitives/radio-group.tsx`, `src/ui/primitives/scroll-area.tsx`, `src/ui/primitives/slider.tsx` to `"UI without a Demo Surface"` in `scripts/lib/verification-matrix.mjs`.
  - Add assertions for all 6 paths in `tests/scripts/verification-matrix.test.ts` (expecting `"V0 V1 V6"`, `""`, `""`).
  - Run `npm run matrix:write`.

- [ ] **Step 2: Run verification matrix and reach tests**
  Run: `npx vitest run tests/scripts/verification-matrix.test.ts tests/scripts/verification-reach.test.ts`
  Expected: PASS.

- [ ] **Step 3: Commit**
  ```bash
  git add scripts/lib/verification-matrix.mjs tests/scripts/verification-matrix.test.ts AGENTS.md
  git commit -m "chore(verify): classify new UI primitives in verification matrix"
  ```

---

### Wave 3 Checkpoint (T2 Merged Task Review)

Dispatch a fresh `task-reviewer` (`dispatch/merged-reviewer-prompt.md`) over Wave 3 (`<wave3-base>..HEAD`), then proceed to Phase 4 (full verification, demo V3 screenshots + inspection + publish-media, and `verify:check`).

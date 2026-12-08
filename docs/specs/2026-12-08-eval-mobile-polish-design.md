# EvalLab Desktop & Mobile UI Polish — Design Spec

auto-approve: true — "full autonomy, no questions asked, and merge the PR into `main` once CI and Council pass (auto-approve: true — user explicitly approved design, plan, implementation, and merge into `main`)"

**Date:** 2026-12-08
**Branch:** `fix/eval-mobile-polish`
**Risk Tier:** `T2` (Standard — cohesive UI/mobile polish inside `pelen/ui`, no security/auth/billing/migration/public-boundary changes)

---

## Purpose & Scope

Fix 7 concrete desktop (`1280×800`) and mobile (`390×844`) UI defects found during live Playwright inspection of `pelen`'s Evaluation Lab (`/evals`):

1. **Inset dropdown carets & unified `<Select>` primitive (`src/ui/primitives/select.tsx`, `src/ui/eval/`):** Replace all 7 raw native `<select>` elements across `EvalCompareView`, `EvalDatasetWorkspace`, `EvalRunLaunchDialog`, and `EvalScorerStudio` with `pelen/ui`'s `@kobalte/core/select`-backed `<Select>` component, and polish `<Select>`'s chevron icon wrapper (`inline-flex shrink-0 items-center`) for balanced inset spacing across all 18 themes.
2. **Responsive, clipping-free horizontal `<BarChart>` (`src/ui/data/bar-chart.tsx`):** Eliminate left/right SVG text clipping and tiny scaled labels on 390px viewports while preserving full `<svg role="img">` accessibility, dashed threshold lines, interactive bar selection, and crisp desktop presentation.
3. **Mobile-friendly `<TabsTrigger>` sizing (`src/ui/primitives/tabs.tsx`):** Tighten mobile trigger padding and typography (`px-2.5 text-xs sm:px-3 sm:text-sm`) so all 5 `EvalLab` tabs (`Overview`, `Datasets`, `Scorers`, `Runs`, `Compare`) fit cleanly within a 390px viewport without mid-word clipping while retaining clean horizontal scroll for larger tab sets.
4. **Mobile stacked case cards for `EvalDatasetWorkspace` (`src/ui/eval/eval-dataset-workspace.tsx`):** Render stacked mobile cards (`sm:hidden`) with non-wrapping case IDs, prompt/reference previews, wrapping modality/tag badges, and accessible delete actions, while preserving the multi-column `DataTable` (`hidden sm:block`) with `whitespace-nowrap` case IDs and horizontal scroll on `sm+`.
5. **Responsive `Config (JSON)` header in `EvalScorerStudio` (`src/ui/eval/eval-scorer-studio.tsx`):** Stack label and JSON hint cleanly on narrow screens (`flex-col gap-1 sm:flex-row sm:items-center sm:justify-between`) with `break-words` instead of truncating/squishing on 390px.
6. **Readable mobile run titles & Eval Copilot FAB clearance (`src/ui/eval/eval-overview.tsx`, `src/ui/eval/eval-run-workspace.tsx`, `src/ui/eval/eval-lab.tsx`):** Stack run metadata beneath full run titles on `< sm` in `Recent Runs` and `Runs` lists, and add bottom padding (`pb-20 sm:pb-6`) to `<EvalLab>` whenever `copilotTransport` is active so the fixed bottom-right `Open Eval Copilot` FAB never obstructs bottom cards or controls.
7. **Initial-load Concordance hydration (`src/ui/eval/eval-lab.tsx`):** Automatically hydrate the active dataset's pinned `baselineRunId` (falling back to the latest completed run if any) when `EvalLab` mounts or switches datasets with no run selected yet, so `Overview` displays real Judge-Human Concordance (`κ` and agreement %) on first paint.

---

## Assumptions

- Derived from the audit prompt (`auto-approve: true`):
  - Only the 7 raw `<select>` controls inside `src/ui/eval/` are in scope (the compact playback-rate `<select>` inside `src/ui/media/video-player.tsx` is unrelated and intentionally left untouched).
  - All `pelen` architectural invariants in `AGENTS.md` remain strict: zero new hard dependencies, zero hardcoded Tailwind color palettes (semantic theme tokens only), isomorphic client boundaries, and public `pelen/*` imports in `demo/` and `site/`.
  - Global test coverage stays at `>= 90%` lines and `>= 85%` branches.
  - `demo/` already mounts `<EvalLab client={evalClient} copilotTransport={copilotTransport} initialDatasetId="music-assistant-v1" ... />` and needs no structural changes unless verification reveals a demo-specific layout issue.

---

## Approaches & Trade-offs

### 1. Replacing the 7 raw `<select>` controls in `src/ui/eval/`

- **Approach A (Recommended — Adopted): Migrate all 7 controls to `pelen/ui`'s `<Select>` primitive.**
  - *Pros:* Uniform Kobalte popover listbox, keyboard navigation, hover/focus ring, inset `IconChevronDown` (`shrink-0`), and full 18-theme visual consistency across OSes and browsers. `tests/ui/eval-lab.test.tsx` already includes a `chooseSelectOption` helper supporting `role="combobox"`.
  - *Cons:* Requires updating a handful of test assertions that cast `HTMLSelectElement` and read `.value`, and using non-empty sentinel values internally for "All tags" / "All modalities" / "Select baseline run…" clearable options so Kobalte's `disallowEmptySelection` works reliably.
- **Approach B: Styled native `<select>` wrapper with `appearance-none` + absolute `IconChevronDown`.**
  - *Pros:* Preserves native `<select>` element in DOM.
  - *Cons:* Native OS dropdown popups still ignore `pelen/themes` dark/Omarchy/editorial styling and clash visually with `<Select>` used elsewhere in `pelen/ui`.

### 2. Fixing horizontal `<BarChart>` label clipping on mobile

- **Approach A (Recommended — Adopted): Stacked label-above-bar SVG horizontal layout (`viewWidth = 440`) with smart truncation (`<title>` full tooltip), threshold callout anchor clamping, and `overflow-hidden`.**
  - *Pros:* Keeps `<svg role="img" aria-label="...">`, `line[stroke-dasharray]`, and SVG interactive bar buttons (`[role="button"]`/`[tabindex="0"]`), preserving 100% compatibility with existing `BarChart` contracts and tests. Long labels like `"Music Assistant Envelope JSON Schema"` get the full width of the chart (`~380px`) and render completely untruncated and readable at both 390px mobile and 1280px desktop. Very long labels (>54 chars) truncate cleanly with `…` and expose full text via `<title>`. Threshold callout text clamps its `text-anchor` near chart edges so it never clips.
  - *Cons:* Slightly taller SVG per row (~18px label line above bar track), which improves visual hierarchy and tap targets.
- **Approach B: Fixed 2-column SVG with truncated `132px` left label column.**
  - *Pros:* Compact height.
  - *Cons:* Truncates `"Music Assistant Envelope JSON Schema"` to ~17 chars even on wide desktops, and scaling a `560px` SVG down to `326px` on mobile makes axis text uncomfortably small (~7px).
- **Approach C: Replace horizontal `<BarChart>` SVG with HTML flexbox bars.**
  - *Pros:* Native CSS text wrapping.
  - *Cons:* Breaks existing `<svg role="img">` and `line[stroke-dasharray]` DOM/test contracts.

### 3. Mobile case cards in `EvalDatasetWorkspace`

- **Approach A (Recommended — Adopted): Dedicated responsive stacked card list (`sm:hidden`, `data-eval-cases-view="cards"`) paired with desktop `DataTable` (`hidden sm:block`) and shared single `EmptyState`.**
  - *Pros:* Purpose-built card layout tailored to eval cases (mono `whitespace-nowrap` case ID + delete button header, full-width readable prompt/reference preview, wrapping modality and tag badges). On `sm+`, `DataTable` keeps sorting, alignment, `overflow-auto`, and `whitespace-nowrap` case IDs. Single shared `EmptyState` avoids duplicate empty-state DOM nodes.
  - *Cons:* Both mobile cards and desktop table exist in JSDOM simultaneously when rows are non-empty, so `EvalDatasetWorkspace` tests that assert unique row text/buttons should scope queries cleanly (e.g., `within(table)` or `within(mobileCards)`).
- **Approach B: Enable `DataTable responsive="stack"`.**
  - *Pros:* Zero extra JSX in `EvalDatasetWorkspace`.
  - *Cons:* Generic `<dl>` label/value rows render an awkward empty label for the action column and don't present case ID + delete action as a compact mobile card header.

### 4. Auto-hydrating default run & Concordance on load

- **Approach A (Recommended — Adopted): Hydrate default run (`baselineRunId` -> latest completed run) inside `EvalLab` when mounting or switching datasets without an active run.**
  - *Pros:* Immediately populates `selectedRunId()`, `caseResults()`, `reviews()`, and `concordance()` on first paint whether `EvalLab` is mounted with `initialDatasetId` (as in `demo/`) or without it, and also when switching datasets inside `EvalLab`. Preserves `createEvalLab`'s standalone `selectDataset()` unit-test contract (which explicitly verifies switching datasets clears stale `selectedRunId()`). Respects explicit `initialRunId` and never overrides a user-selected run or external `props.controller`.
  - *Cons:* Adds one `getRun()` fetch on initial `EvalLab` mount when runs exist (desired so Concordance is live on Overview).
- **Approach B: Auto-select inside `createEvalLab.selectDataset()`.**
  - *Pros:* Applies to headless controller callers too.
  - *Cons:* Breaks existing unit-test invariants (`selectDataset` clearing `selectedRunId`) and triggers extra `getRun()` calls in headless tests that only inspect dataset cases.

---

## Detailed Design (`auto-approved`)

### 1. `<Select>` Primitive & 7 Eval Select Migrations

- **`src/ui/primitives/select.tsx`:**
  - Add optional `labelClass?: string` and `ariaLabel?: string` to `SelectProps` (backward-compatible).
  - Pass `aria-label={props.label ? undefined : props.ariaLabel}` on `<KobalteSelect.Trigger>` if `label` is omitted.
  - Update `<KobalteSelect.Icon>` class to `"inline-flex shrink-0 items-center text-muted-foreground transition-transform duration-150 data-[expanded]:rotate-180"` so the chevron never compresses and keeps symmetric `px-3` right inset.
  - Keep `<KobalteSelect.Trigger>` `px-3 py-1 gap-2` and `<SelectValueDisplay>` `min-w-0 flex-1 truncate text-left` so long run/dataset names truncate cleanly before the chevron.
  - Keep `<KobalteSelect.Label>` linked to the combobox trigger (accessible by `getByRole("combobox", { name })`). Note: Kobalte renders `<KobalteSelect.HiddenSelect />` for form submission; tests using `getByRole("combobox", { name })` (or updated `chooseSelectOption`) target the interactive combobox cleanly without colliding with the hidden native select.
- **7 migrations in `src/ui/eval/`:**
  1. `src/ui/eval/eval-compare-view.tsx`: Baseline run & Candidate run `<Select>`s. Use sentinel `EMPTY_RUN_VALUE = "__none__"` for the `"Select baseline run…"` / `"Select candidate run…"` option so users and tests can both select a run and clear back to `""` cleanly.
  2. `src/ui/eval/eval-dataset-workspace.tsx`: Tag filter & Modality filter `<Select>`s with `labelClass="text-xs text-muted-foreground"`. Use sentinel `ALL_FILTER_VALUE = "__all__"` for `"All tags"` / `"All modalities"`, mapping `"" <-> ALL_FILTER_VALUE`.
  3. `src/ui/eval/eval-run-launch-dialog.tsx`: Dataset & Target `<Select>`s with `disabled={launching() || list.length === 0}` and `placeholder` fallback when empty.
  4. `src/ui/eval/eval-scorer-studio.tsx`: Scorer Kind `<Select>` bound to `SCORER_KIND_OPTIONS` (`kind()` / `setKind`).

### 2. Responsive Horizontal `<BarChart>` (`src/ui/data/bar-chart.tsx`)

- Update `horizontalLayout` to a clean stacked-label-above-bar geometry:
  - `viewWidth = 440`, `plotX = 2`, `valueWidth = 48`, `plotWidth = viewWidth - plotX - valueWidth - 8` (`= 382`).
  - `labelLineHeight = 16`, `labelBarGap = 5`, `barHeight = seriesCount > 1 ? 12 : 18`, `barGap = 4`, `rowGap = 14`.
  - Truncate labels strictly exceeding `52` characters (`truncateLabel(label, 52)` -> `${label.slice(0, 51)}…`) while keeping full untruncated label in `<title>{row.item.label}</title>` and `aria-label` on interactive bars.
  - Render `<text x={plotX} y={row.labelY} text-anchor="start" fill="var(--foreground)" class="text-[12px] font-medium">` (left-aligned within `0..viewWidth`, never negative `x`).
  - Render threshold vertical dashed line BEFORE row labels (so text stays legible above the dash) and clamp threshold callout `text-anchor`: `"end"` when `threshold.x > plotX + plotWidth * 0.78`, `"start"` when `threshold.x < plotX + plotWidth * 0.22`, else `"middle"`.
  - Change horizontal `<svg>` class from `overflow-visible` to `overflow-hidden` so no SVG primitive can ever bleed outside the card.

### 3. Mobile `<TabsTrigger>` Sizing (`src/ui/primitives/tabs.tsx`)

- Update `TabsTrigger` classes from `px-3 py-1 text-sm` to `px-2.5 py-1 text-xs sm:px-3 sm:text-sm`.
- Keep `TabsList` with `inline-flex h-9 max-w-full items-center justify-start overflow-x-auto rounded-lg bg-muted p-1 text-muted-foreground [scrollbar-width:none]` so 5 `EvalLab` tabs fit completely on 390px without scrolling or clipping, while larger tab bars still scroll smoothly.

### 4. Mobile Stacked Case Cards (`src/ui/eval/eval-dataset-workspace.tsx`)

- Add `whitespace-nowrap` to the Case ID cell in desktop `columns` so IDs never wrap across multiple lines in desktop table view.
- Wrap the cases display in `<Show when={filteredCases().length > 0} fallback={<EmptyState ... />}>`:
  - Mobile (`<div data-eval-cases-view="cards" class="flex flex-col gap-2.5 sm:hidden">`): render a card per `EvalCase` with:
    - Header row: `<span class="whitespace-nowrap font-mono text-xs font-medium text-foreground">{row.externalId ?? row.id}</span>` + delete `<Button aria-label={...}>`.
    - Content: prompt (`text-xs font-medium text-foreground break-words`) + optional expected reference (`text-[11px] text-muted-foreground break-words`).
    - Badges footer (`flex flex-wrap items-center gap-1`): modality `secondary` badges + tag `outline` badges.
  - Desktop (`<div class="hidden sm:block">`): existing `<DataTable rows={filteredCases()} columns={columns} getRowId={(row) => row.id} />`.

### 5. `EvalScorerStudio` `Config (JSON)` Header (`src/ui/eval/eval-scorer-studio.tsx`)

- Change header wrapper to `flex flex-col gap-1 sm:flex-row sm:items-center sm:justify-between sm:gap-2`.
- Add `shrink-0` on `<Label>` and replace `truncate` on the hint `<span>` with `break-words font-mono text-[11px] text-muted-foreground sm:text-right`.

### 6. Mobile Run Titles & Copilot FAB Clearance

- **`src/ui/eval/eval-overview.tsx` (`Recent Runs`):**
  - Update row button to `flex w-full cursor-pointer flex-col gap-2 rounded-lg border px-3 py-2.5 text-left transition-colors sm:flex-row sm:items-center sm:justify-between`.
  - Render full title (`text-xs font-semibold text-foreground break-words sm:truncate`) + dataset subtitle in the primary block (`min-w-0`), and `Baseline` badge + pass rate + status badge in a wrapping metadata row (`flex flex-wrap items-center gap-1.5 sm:shrink-0 sm:justify-end`).
- **`src/ui/eval/eval-run-workspace.tsx` (`Runs` list):**
  - Apply the same responsive stacking pattern (`flex-col gap-2 sm:flex-row sm:items-center sm:justify-between`) so full run names are readable on 390px and metadata sits cleanly below on `< sm` and right-aligned on `sm+`.
- **`src/ui/eval/eval-lab.tsx` (FAB clearance):**
  - Update root container class to `cn("flex flex-col gap-5", hasCopilot() && "pb-20 sm:pb-6", props.class)`.

### 7. Initial-Load & Dataset-Switch Concordance Hydration (`src/ui/eval/eval-lab.tsx`)

- Add pure helper `pickDefaultRunId(runs: readonly EvalRun[], dataset: EvalDataset | undefined): string | undefined`:
  1. If `dataset?.baselineRunId` exists in `runs`, return it.
  2. Otherwise filter `runs` with `status === "completed"`, sort descending by `completedAt ?? createdAt` (handling finite `Date.parse` with lexical tie-break), and return the latest completed run ID.
  3. Otherwise return `undefined`.
- Track `lastAutoHydratedDatasetId` inside `EvalLab` (only active when `!props.controller`):
  - In `onMount`: after `refresh()` (and initial `selectDataset(datasets[0].id)` if no dataset was selected), when no `initialRunId` is set and `!controller.selectedRunId()`, pick `pickDefaultRunId(controller.runs(), activeDataset())`, mark `lastAutoHydratedDatasetId = controller.selectedDatasetId()`, and `await controller.selectRun(defaultRunId)`.
  - If `initialRunId` WAS provided, mark `lastAutoHydratedDatasetId = controller.selectedDatasetId()` after hydrating `initialRunId` so auto-hydration never overrides it.
  - Add a reactive `createEffect` (when `!props.controller` and after initial mount hydration completes): if `controller.selectedDatasetId()` changed to a dataset `id !== lastAutoHydratedDatasetId`, `!controller.selectedRunId()`, and `controller.runs()` has runs belonging to `id`, mark `lastAutoHydratedDatasetId = id` and call `void controller.selectRun(defaultRunId)`.

---

## Verification & Testing Plan

- **TDD Unit & Component Tests (Vitest + `@solidjs/testing-library` + `vitest-axe`):**
  - `tests/ui/primitives-b.test.tsx`: verify `<Select>` chevron wrapper has `shrink-0` and supports `labelClass` / keyboard navigation.
  - `tests/ui/primitives-polish.test.tsx`: verify `<TabsTrigger>` applies compact mobile sizing (`px-2.5`, `text-xs`, `sm:px-3`, `sm:text-sm`).
  - `tests/ui/eval-primitives.test.tsx`: verify horizontal `<BarChart>` renders left-aligned labels (`x >= 0`), truncates ultra-long labels with `…` and full `<title>`, clamps threshold callout anchors, and uses `overflow-hidden` SVG without losing interactive bar selection or threshold line.
  - `tests/ui/eval-lab.test.tsx` & `tests/ui/eval-lab-core.test.tsx`:
    - Verify all 7 eval selectors render Kobalte `<Select role="combobox">` (zero raw `<select>` elements visible inside `EvalCompareView`, `EvalDatasetWorkspace`, `EvalRunLaunchDialog`, `EvalScorerStudio`) and work via mouse AND keyboard (`ArrowDown` + `Enter`).
    - Verify `EvalDatasetWorkspace` renders mobile stacked cards (`[data-eval-cases-view="cards"]`, `sm:hidden`, `whitespace-nowrap` IDs, delete button) and desktop `DataTable` (`hidden sm:block`).
    - Verify `EvalScorerStudio` stacks `Config (JSON)` label and hint cleanly (`flex-col`, `sm:flex-row`, `break-words`).
    - Verify `EvalOverview` and `EvalRunWorkspace` run rows stack cleanly on mobile and `<EvalLab copilotTransport={...}>` applies `pb-20 sm:pb-6`.
    - Verify `<EvalLab client={...} />` and `<EvalLab client={...} initialDatasetId="ds-music" />` auto-select `baselineRunId` (and fall back to latest completed run when `baselineRunId` is null) so Overview displays real Judge-Human Concordance (`κ` and agreement %) immediately on initial mount and after switching datasets.
- **Full Verification Suite:**
  - `npm run build`
  - `npm run typecheck`
  - `npm run lint`
  - `npm run test:coverage` (verify global `>= 90%` lines, `>= 85%` branches)
  - `npm --prefix demo run test && npm --prefix demo run typecheck && npm --prefix demo run build`
  - `npm run site:build`
  - `npm run verify:package`
- **Live Playwright Visual Inspection (Desktop `1280×800` + Mobile `390×844`):**
  - Launch `demo/` server on an ephemeral port (with tracked PID/cleanup), inspect all 5 `/evals` tabs + `New Run` dialog at both viewports, verify zero horizontal overflow (`documentElement.scrollWidth <= window.innerWidth`), inset dropdown carets, zero clipped chart labels, all 5 tabs visible without clipping at 390px, clean mobile case cards & run titles, FAB bottom clearance, and live Concordance populated on Overview first paint.

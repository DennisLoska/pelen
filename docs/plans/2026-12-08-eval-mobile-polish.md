# EvalLab Desktop & Mobile UI Polish Implementation Plan

> **For agentic workers:** REQUIRED SKILL: invoke the dispatch skill via the skill tool to implement this plan task-by-task. Execution is subagent-driven only: never execute inline. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Resolve all 7 verified desktop (`1280×800`) and mobile (`390×844`) UI defects across `pelen/ui` primitives, `<BarChart>`, and the Evaluation Lab (`/evals`) workspace with full TDD coverage and zero architectural regressions.

**Auto-approved:** `auto-approve: true`

**Architecture:** All changes remain strictly inside `src/ui/` (primitives, data, eval) and `tests/ui/` — preserving `pelen`'s isomorphic client boundaries, semantic theme token discipline (zero hardcoded Tailwind palettes), and `openai`-only hard dependency. Each task starts with failing tests written by `tester`, followed by minimal implementation by `implementer` and a T2 merged spec + quality review by `task-reviewer`.

**Tech Stack:** TypeScript 5, SolidJS 1.9, `@kobalte/core` (`select`, `tabs`), Tailwind CSS v4, Vitest + `@solidjs/testing-library` + `@testing-library/user-event` + `vitest-axe`, Playwright.

---

## File Structure

| File | Responsibility |
| --- | --- |
| `src/ui/primitives/select.tsx` | Polish `<Select>` trigger icon (`inline-flex shrink-0 items-center`), value truncation (`min-w-0 flex-1 text-left`), optional `labelClass` and `ariaLabel` |
| `src/ui/primitives/tabs.tsx` | Tighten `<TabsTrigger>` mobile sizing (`px-2.5 py-1 text-xs sm:px-3 sm:text-sm`) |
| `src/ui/data/bar-chart.tsx` | Stacked label-above-bar horizontal SVG layout (`viewWidth = 440`), smart label truncation with `<title>`, threshold anchor clamping, `overflow-hidden` |
| `src/ui/eval/eval-compare-view.tsx` | Migrate Baseline & Candidate run `<select>` elements to `<Select>` |
| `src/ui/eval/eval-dataset-workspace.tsx` | Migrate Tag & Modality filter `<select>` elements to `<Select>`; add mobile stacked case cards (`sm:hidden`) + desktop `DataTable` (`hidden sm:block`) with `whitespace-nowrap` case IDs |
| `src/ui/eval/eval-run-launch-dialog.tsx` | Migrate Dataset & Target `<select>` elements to `<Select>` |
| `src/ui/eval/eval-scorer-studio.tsx` | Migrate Scorer Kind `<select>` element to `<Select>`; stack `Config (JSON)` label and hint cleanly on `< sm` |
| `src/ui/eval/eval-overview.tsx` | Stack `Recent Runs` metadata below full run title on `< sm` |
| `src/ui/eval/eval-run-workspace.tsx` | Stack `Runs` list metadata below full run title on `< sm` |
| `src/ui/eval/eval-lab.tsx` | Add `pb-20 sm:pb-6` bottom clearance when `copilotTransport` is active; auto-select `baselineRunId` (fallback: latest completed run) on initial mount and dataset switch so `Overview` shows live Concordance |
| `tests/ui/primitives-b.test.tsx`, `tests/ui/primitives-polish.test.tsx`, `tests/ui/eval-primitives.test.tsx`, `tests/ui/eval-lab.test.tsx`, `tests/ui/eval-lab-core.test.tsx` | Unit, accessibility, keyboard/mouse interaction, and responsive layout tests |

---

### Task 1: Polish `<Select>` & `<TabsTrigger>` Primitives and Responsive Horizontal `<BarChart>`

**Files:**
- Modify: `src/ui/primitives/select.tsx:21-143`
- Modify: `src/ui/primitives/tabs.tsx:65-77`
- Modify: `src/ui/data/bar-chart.tsx:76-210`, `src/ui/data/bar-chart.tsx:449-558`
- Test: `tests/ui/primitives-b.test.tsx`
- Test: `tests/ui/primitives-polish.test.tsx`
- Test: `tests/ui/eval-primitives.test.tsx`

- [ ] **Step 1: Write the failing tests (`tester` red step)**

1. In `tests/ui/primitives-b.test.tsx` inside `describe("Select", ...)`, add a test verifying:
   - The trigger chevron wrapper has `shrink-0` and balanced `px-3` trigger inset, and the value span has `min-w-0 flex-1 text-left` for safe truncation.
   - Optional `labelClass` applies to the rendered label element, and `ariaLabel` names the combobox when `label` is omitted.
   - Keyboard selection (`ArrowDown` + `Enter`) updates selection.

```tsx
it("keeps chevron shrink-0 with inset padding, supports labelClass and ariaLabel, and selects via keyboard", async () => {
  const user = userEvent.setup();
  const onChange = vi.fn();
  const { container } = render(() => (
    <Select
      label="Filter tag"
      labelClass="text-xs text-muted-foreground"
      options={[
        { value: "all", label: "All tags" },
        { value: "music", label: "Music" },
      ]}
      defaultValue="all"
      onChange={onChange}
    />
  ));

  const labelEl = screen.getByText("Filter tag");
  expect(labelEl).toHaveClass("text-xs", "text-muted-foreground");

  const trigger = screen.getByRole("combobox", { name: "Filter tag" });
  expect(trigger).toHaveClass("px-3");
  const iconWrapper = trigger.querySelector("svg")?.parentElement;
  expect(iconWrapper).not.toBeNull();
  expect(iconWrapper).toHaveClass("shrink-0");

  trigger.focus();
  await user.keyboard("{ArrowDown}{Enter}");
  expect(onChange).toHaveBeenCalledWith("music");
  expect(trigger).toHaveTextContent("Music");

  // Unlabeled select with ariaLabel
  render(() => (
    <Select
      ariaLabel="Dataset filter"
      options={[{ value: "a", label: "Alpha" }]}
      defaultValue="a"
    />
  ));
  expect(screen.getByRole("combobox", { name: "Dataset filter" })).toBeInTheDocument();
  expect(container).toBeTruthy();
});
```

2. In `tests/ui/primitives-polish.test.tsx` inside the `TabsList` test suite, add a test verifying `TabsTrigger` uses compact mobile sizing (`px-2.5`, `text-xs`, `sm:px-3`, `sm:text-sm`):

```tsx
it("uses compact mobile padding and typography on TabsTrigger so 5 tabs fit 390px viewports cleanly", () => {
  render(() => (
    <Tabs defaultValue="overview">
      <TabsList>
        <TabsTrigger value="overview">Overview</TabsTrigger>
        <TabsTrigger value="datasets">Datasets</TabsTrigger>
        <TabsTrigger value="scorers">Scorers</TabsTrigger>
        <TabsTrigger value="runs">Runs</TabsTrigger>
        <TabsTrigger value="compare">Compare</TabsTrigger>
      </TabsList>
    </Tabs>
  ));

  const trigger = screen.getByRole("tab", { name: "Compare" });
  expect(trigger).toHaveClass("px-2.5", "text-xs", "sm:px-3", "sm:text-sm");
});
```

3. In `tests/ui/eval-primitives.test.tsx` inside `describe("BarChart", ...)`, add a test verifying horizontal `<BarChart>`:
   - Uses `overflow-hidden` on the horizontal `<svg>` (never `overflow-visible`).
   - Renders long labels left-aligned (`text-anchor="start"`, `x >= 0`) above bars so labels like `"Music Assistant Envelope JSON Schema"` never clip off the left edge.
   - Truncates ultra-long labels (> 52 chars) with `…` while preserving the full untruncated label in an SVG `<title>`.
   - Clamps near-edge threshold callout `text-anchor` to `"end"` (when threshold is high, e.g. 90%) and `"start"` (when threshold is low, e.g. 10%).

```tsx
it("renders left-aligned stacked horizontal labels inside overflow-hidden SVG, truncates extreme labels with <title>, and clamps edge threshold callouts", () => {
  const veryLongLabel =
    "Music Assistant Structured Envelope JSON Schema Compliance Validation Gate";
  const { container } = render(() => (
    <BarChart
      title="Scorer Performance"
      orientation="horizontal"
      maxValue={100}
      thresholdLine={{ value: 90, label: "Threshold 90%" }}
      formatValue={(v) => `${v}%`}
      data={[
        { id: "envelope", label: "Music Assistant Envelope JSON Schema", value: 95 },
        { id: "ultra-long", label: veryLongLabel, value: 82 },
      ]}
    />
  ));

  const svg = container.querySelector('svg[role="img"]');
  expect(svg).not.toBeNull();
  expect(svg).toHaveClass("overflow-hidden");

  // Full moderate-length scorer name renders cleanly left-aligned inside viewBox
  const moderateText = screen.getByText("Music Assistant Envelope JSON Schema");
  expect(moderateText.getAttribute("text-anchor")).toBe("start");
  expect(Number(moderateText.getAttribute("x"))).toBeGreaterThanOrEqual(0);

  // Ultra-long label is truncated with ellipsis while preserving full <title>
  const texts = Array.from(svg!.querySelectorAll("text"));
  const truncatedEl = texts.find((el) => el.textContent?.includes("…"));
  expect(truncatedEl).toBeDefined();
  expect(truncatedEl?.querySelector("title")?.textContent).toBe(veryLongLabel);

  // High threshold callout clamps text-anchor to "end" so it never clips right
  const thresholdLabel = screen.getByText("Threshold 90%");
  expect(thresholdLabel.getAttribute("text-anchor")).toBe("end");
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `npx vitest run tests/ui/primitives-b.test.tsx tests/ui/primitives-polish.test.tsx tests/ui/eval-primitives.test.tsx`
Expected: FAIL (new assertions fail on missing `shrink-0`/`labelClass`/`ariaLabel`, missing `px-2.5`/`text-xs` on `TabsTrigger`, and `text-anchor="end"` + `overflow-visible` on horizontal `BarChart`).

- [ ] **Step 3: Write minimal implementation (`implementer` green step)**

1. In `src/ui/primitives/select.tsx`:
   - Add optional `labelClass?: string` and `ariaLabel?: string` to `SelectProps`.
   - In `SelectValueDisplay`, render `<span class="min-w-0 flex-1 truncate text-left ...">`.
   - On `<KobalteSelect.Label>`, use `class={cn("text-sm font-medium leading-none text-foreground", props.labelClass)}`.
   - On `<KobalteSelect.Trigger>`, add `aria-label={props.label ? undefined : props.ariaLabel}`.
   - On `<KobalteSelect.Icon>`, update class to `"inline-flex shrink-0 items-center text-muted-foreground transition-transform duration-150 data-[expanded]:rotate-180"`.
2. In `src/ui/primitives/tabs.tsx`:
   - Update `TabsTrigger` class to replace `px-3 py-1 text-sm` with `px-2.5 py-1 text-xs sm:px-3 sm:text-sm`.
3. In `src/ui/data/bar-chart.tsx`:
   - Add helper `truncateAxisLabel(label: string, maxChars = 52): { display: string; truncated: boolean }`:
     ```ts
     function truncateAxisLabel(label: string, maxChars = 52): { display: string; truncated: boolean } {
       if (label.length <= maxChars) return { display: label, truncated: false };
       return { display: `${label.slice(0, maxChars - 1).trimEnd()}…`, truncated: true };
     }
     ```
   - Update `horizontalLayout`:
     - `viewWidth = 440`, `plotX = 2`, `valueWidth = 48`, `plotWidth = viewWidth - plotX - valueWidth - 8` (`= 382`).
     - `labelLineHeight = 15`, `labelBarGap = 5`, `barHeight = seriesCount > 1 ? 12 : 18`, `barGap = 4`, `rowGap = 14`.
     - `barsHeight = seriesCount * barHeight + Math.max(0, seriesCount - 1) * barGap`.
     - `rowHeight = labelLineHeight + labelBarGap + barsHeight`.
     - `barStartY = rowY + labelLineHeight + labelBarGap`.
     - `labelY = rowY + 12`.
     - For each row, compute `const { display: displayLabel, truncated: labelTruncated } = truncateAxisLabel(item.label, 52)`.
     - For `threshold`: compute `ratio = Math.max(0, Math.min(1, props.thresholdLine.value / max))`, `anchor = ratio > 0.78 ? "end" : ratio < 0.22 ? "start" : "middle"`, `labelX = anchor === "end" ? Math.min(viewWidth - 2, x) : anchor === "start" ? Math.max(plotX, x) : x`.
   - Update horizontal `<svg>` JSX:
     - Change `class="block h-auto w-full overflow-visible"` to `class="block h-auto w-full overflow-hidden"`.
     - Render threshold `<line>` and `<text>` first (with `text-anchor={threshold().anchor}` and `x={threshold().labelX}`), then render `<For each={layout().rows}>` so row labels sit cleanly on top of the dashed vertical line.
     - Render each row label as:
       ```tsx
       <text
         x={layout().plotX}
         y={row.labelY}
         text-anchor="start"
         fill="var(--foreground)"
         class="text-[12px] font-medium"
       >
         {row.displayLabel}
         <Show when={row.labelTruncated}>
           <title>{row.item.label}</title>
         </Show>
       </text>
       ```

- [ ] **Step 4: Run tests to verify they pass**

Run: `npx vitest run tests/ui/primitives-b.test.tsx tests/ui/primitives-polish.test.tsx tests/ui/eval-primitives.test.tsx`
Expected: PASS (all tests green).

- [ ] **Step 5: Commit**

```bash
git add src/ui/primitives/select.tsx src/ui/primitives/tabs.tsx src/ui/data/bar-chart.tsx tests/ui/primitives-b.test.tsx tests/ui/primitives-polish.test.tsx tests/ui/eval-primitives.test.tsx
git commit -m "fix(ui): polish Select chevron, mobile TabsTrigger sizing, and clipping-free horizontal BarChart"
```

---

### Task 2: Replace All 7 Raw `<select>` Elements in `src/ui/eval/` With `pelen/ui` `<Select>`

**Files:**
- Modify: `src/ui/eval/eval-compare-view.tsx:1-50`, `src/ui/eval/eval-compare-view.tsx:308-360`
- Modify: `src/ui/eval/eval-dataset-workspace.tsx:1-60`, `src/ui/eval/eval-dataset-workspace.tsx:485-535`
- Modify: `src/ui/eval/eval-run-launch-dialog.tsx:1-50`, `src/ui/eval/eval-run-launch-dialog.tsx:220-265`
- Modify: `src/ui/eval/eval-scorer-studio.tsx:1-60`, `src/ui/eval/eval-scorer-studio.tsx:465-486`
- Test: `tests/ui/eval-lab.test.tsx`
- Test: `tests/ui/eval-lab-core.test.tsx`

- [ ] **Step 1: Write the failing tests (`tester` red step)**

1. In `tests/ui/eval-lab.test.tsx`:
   - Update `chooseSelectOption` so when `screen.queryByRole("combobox", { name: labelPattern })` exists, it clicks the combobox and selects the matching option (avoiding any collision with Kobalte's `HiddenSelect`), while keeping native `<select>` fallback if ever needed.
   - Update existing assertions that cast raw `HTMLSelectElement` (lines ~943, ~1523-1524, ~2168, ~2579) to assert `role="combobox"` text content / accessible name.
   - Add dedicated tests verifying:
     - `EvalCompareView` renders `combobox` triggers for `"Baseline run"` and `"Candidate run"` (zero visible raw `<select>` elements outside `[aria-hidden="true"]`), and supports both mouse click and keyboard (`ArrowDown`/`Enter`) selection plus clearing back to `"Select baseline run…"`.
     - `EvalDatasetWorkspace` renders `combobox` triggers for `"Tag"` and `"Modality"` (zero visible raw `<select>`), with mouse + keyboard selection and `"All tags"` / `"All modalities"` reset.
     - `EvalScorerStudio` renders a `combobox` trigger for `"Kind"` (zero visible raw `<select>`), supporting mouse + keyboard selection.
2. In `tests/ui/eval-lab-core.test.tsx`:
   - Update `chooseSelectOption` and `EvalRunLaunchDialog` tests (lines ~2735-2736) to check `combobox` triggers for `"Dataset"` and `"Target"` (zero visible raw `<select>`), verifying disabled state when lists are empty and selection via mouse + keyboard.

- [ ] **Step 2: Run tests to verify they fail**

Run: `npx vitest run tests/ui/eval-lab.test.tsx tests/ui/eval-lab-core.test.tsx`
Expected: FAIL (components still render raw `<select>` instead of `role="combobox"`).

- [ ] **Step 3: Write minimal implementation (`implementer` green step)**

1. **`src/ui/eval/eval-compare-view.tsx`:**
   - Import `Select, type SelectOption` from `../primitives/select.js`.
   - Define `const EMPTY_RUN_OPTION = "__pelen_empty_run__";`.
   - Build reactive `baselineOptions` (`[{ value: EMPTY_RUN_OPTION, label: "Select baseline run…" }, ...runs.map((r) => ({ value: r.id, label: r.label ?? r.id }))]`) and `candidateOptions` (`[{ value: EMPTY_RUN_OPTION, label: "Select candidate run…" }, ...runs]`).
   - Replace both raw `<select>` blocks with:
     ```tsx
     <div class="sm:col-span-5">
       <Select
         label="Baseline run"
         options={baselineOptions()}
         value={props.controller.baselineRunId() ?? EMPTY_RUN_OPTION}
         onChange={(next) => handleBaselineChange(next === EMPTY_RUN_OPTION ? "" : next)}
         placeholder="Select baseline run…"
       />
     </div>
     ```
     (and matching `Candidate run` `<Select>`). Remove unused `baselineFieldId`, `candidateFieldId`, and `Label` import if no longer used.

2. **`src/ui/eval/eval-dataset-workspace.tsx`:**
   - Import `Select, type SelectOption` from `../primitives/select.js`.
   - Define `const ALL_FILTER_OPTION = "__pelen_all__";`.
   - Build reactive `tagOptions`: `[{ value: ALL_FILTER_OPTION, label: "All tags" }, ...availableTags().map((tag) => ({ value: tag, label: tag }))]`.
   - Build constant `MODALITY_OPTIONS`: `[{ value: ALL_FILTER_OPTION, label: "All modalities" }, ...ALL_MODALITIES.map((mod) => ({ value: mod, label: mod }))]`.
   - Replace Tag & Modality raw `<select>` blocks with `<Select label="Tag" labelClass="text-xs text-muted-foreground" ... />` and `<Select label="Modality" labelClass="text-xs text-muted-foreground" ... />`, mapping `"" <-> ALL_FILTER_OPTION`. Remove unused `tagSelectId` and `modalitySelectId`.

3. **`src/ui/eval/eval-run-launch-dialog.tsx`:**
   - Import `Select, type SelectOption` from `../primitives/select.js`.
   - Build reactive `datasetOptions` and `targetOptions` from `props.datasets` and `props.targets`.
   - Replace Dataset & Target raw `<select>` blocks with `<Select label="Dataset" options={datasetOptions()} value={datasetId()} disabled={launching() || props.datasets.length === 0} onChange={setDatasetId} placeholder="No datasets available" />` and matching Target `<Select>`. Remove unused `datasetFieldId` and `targetFieldId`.

4. **`src/ui/eval/eval-scorer-studio.tsx`:**
   - Import `Select, type SelectOption` from `../primitives/select.js`.
   - Build `SCORER_KIND_SELECT_OPTIONS: SelectOption[] = SCORER_KIND_OPTIONS.map((opt) => ({ value: opt.value, label: opt.label }))`.
   - Replace Scorer Kind raw `<select>` block with `<Select label="Kind" options={SCORER_KIND_SELECT_OPTIONS} value={kind()} onChange={(next) => setKind(next as EvalScorerKind)} />`. Remove unused `kindFieldId`.

- [ ] **Step 4: Run tests to verify they pass**

Run: `npx vitest run tests/ui/eval-lab.test.tsx tests/ui/eval-lab-core.test.tsx`
Expected: PASS (all tests green, zero raw `<select>` outside Kobalte hidden select).

- [ ] **Step 5: Commit**

```bash
git add src/ui/eval/eval-compare-view.tsx src/ui/eval/eval-dataset-workspace.tsx src/ui/eval/eval-run-launch-dialog.tsx src/ui/eval/eval-scorer-studio.tsx tests/ui/eval-lab.test.tsx tests/ui/eval-lab-core.test.tsx
git commit -m "fix(ui): migrate all EvalLab dropdowns to pelen/ui Select primitive"
```

---

### Task 3: Responsive Mobile Case Cards, `Config (JSON)` Header, and Run List Stacking

**Files:**
- Modify: `src/ui/eval/eval-dataset-workspace.tsx:207-220`, `src/ui/eval/eval-dataset-workspace.tsx:540-562`
- Modify: `src/ui/eval/eval-scorer-studio.tsx:525-545`
- Modify: `src/ui/eval/eval-overview.tsx:295-340`
- Modify: `src/ui/eval/eval-run-workspace.tsx:300-348`
- Test: `tests/ui/eval-lab.test.tsx`
- Test: `tests/ui/eval-lab-core.test.tsx`

- [ ] **Step 1: Write the failing tests (`tester` red step)**

1. In `tests/ui/eval-lab.test.tsx`:
   - Add test for `EvalDatasetWorkspace` mobile cards (`[data-eval-cases-view="cards"]`):
     - Has `sm:hidden` class while desktop table wrapper has `hidden sm:block`.
     - Renders non-wrapping case ID (`whitespace-nowrap`), prompt, expected reference, modality + tag badges, and working delete button (clicking delete calls `controller.deleteCase`).
     - Desktop table Case ID cell also includes `whitespace-nowrap`.
     - When filters match 0 cases, renders a single `EmptyState` ("No matching cases").
   - Ensure existing `EvalDatasetWorkspace` tests that query case prompt text or delete button scope cleanly (e.g. `within(screen.getByRole("table"))` where asserting table rows so dual-rendered mobile cards + desktop table in JSDOM don't cause ambiguous `getByText` errors).
   - Add test for `EvalScorerStudio` `Config (JSON)` header:
     - Header wrapper has `flex-col` and `sm:flex-row` (stacked on mobile, side-by-side on `sm+`).
     - Hint text has `break-words` (not `truncate`).
   - Add test for `EvalRunWorkspace` run list buttons:
     - Each run row uses `flex-col` on mobile and `sm:flex-row` on `sm+` with `break-words` title so full run names are readable on 390px screens.
2. In `tests/ui/eval-lab-core.test.tsx`:
   - Add test for `EvalOverview` `Recent Runs` buttons:
     - Each run row uses `flex-col` on mobile and `sm:flex-row` on `sm+` with `break-words` title so full run names are readable on 390px screens.

- [ ] **Step 2: Run tests to verify they fail**

Run: `npx vitest run tests/ui/eval-lab.test.tsx tests/ui/eval-lab-core.test.tsx`
Expected: FAIL (missing `[data-eval-cases-view="cards"]`, `Config (JSON)` header still single-row with `truncate`, run rows still single-row `items-center justify-between`).

- [ ] **Step 3: Write minimal implementation (`implementer` green step)**

1. **`src/ui/eval/eval-dataset-workspace.tsx`:**
   - Update `columns[0]` (`id`) cell to include `whitespace-nowrap`:
     `<span class="whitespace-nowrap font-mono text-xs font-medium text-foreground">{row.externalId ?? row.id}</span>`
   - Replace the `<DataTable ... />` block with a shared `<Show when={filteredCases().length > 0} fallback={<EmptyState ... />}>`:
     - Mobile stacked cards (`<div data-eval-cases-view="cards" class="flex flex-col gap-2.5 sm:hidden">`) rendering a `<Card>` / bordered card per case:
       - Top row: `whitespace-nowrap font-mono text-xs font-medium text-foreground` case ID + delete `<Button aria-label={...}>`.
       - Prompt (`text-xs font-medium text-foreground break-words`) + optional expected reference (`text-[11px] text-muted-foreground break-words`).
       - Wrapping badges row (`flex flex-wrap items-center gap-1`): modality `Badge` (`secondary`) + tag `Badge` (`outline`).
     - Desktop table wrapper (`<div class="hidden sm:block">`) containing `<DataTable rows={filteredCases()} columns={columns} getRowId={(row) => row.id} />`.

2. **`src/ui/eval/eval-scorer-studio.tsx`:**
   - Update the `Config (JSON)` header container to:
     ```tsx
     <div class="flex flex-col gap-1 sm:flex-row sm:items-center sm:justify-between sm:gap-2">
       <Label for={configFieldId} class="shrink-0">Config (JSON)</Label>
       <span class="break-words font-mono text-[11px] text-muted-foreground sm:text-right">
         {activeKindMeta().hint}
       </span>
     </div>
     ```

3. **`src/ui/eval/eval-overview.tsx`:**
   - Update `Recent Runs` `<button>` layout:
     ```tsx
     class={cn(
       "flex w-full cursor-pointer flex-col gap-2 rounded-lg border px-3 py-2.5 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:flex-row sm:items-center sm:justify-between",
       isSelected()
         ? "border-primary bg-primary/10 text-foreground"
         : "border-border/70 bg-background text-foreground hover:bg-accent/50",
     )}
     ```
   - Primary block: `<span class="break-words text-xs font-semibold text-foreground sm:truncate">{run.label ?? run.id}</span>` + dataset subtitle.
   - Metadata block: `<div class="flex flex-wrap items-center gap-1.5 sm:shrink-0 sm:justify-end">` with `<Show when={isBaseline()}><Badge ...>Baseline</Badge></Show>`, pass rate, and status `<Badge>`.

4. **`src/ui/eval/eval-run-workspace.tsx`:**
   - Apply the exact same responsive stacking layout (`flex-col gap-2 ... sm:flex-row sm:items-center sm:justify-between`, `break-words sm:truncate` title, and wrapping metadata row with `Baseline`, pass rate, and status badge) to the `Runs` list `<button>`.

- [ ] **Step 4: Run tests to verify they pass**

Run: `npx vitest run tests/ui/eval-lab.test.tsx tests/ui/eval-lab-core.test.tsx`
Expected: PASS (all tests green).

- [ ] **Step 5: Commit**

```bash
git add src/ui/eval/eval-dataset-workspace.tsx src/ui/eval/eval-scorer-studio.tsx src/ui/eval/eval-overview.tsx src/ui/eval/eval-run-workspace.tsx tests/ui/eval-lab.test.tsx tests/ui/eval-lab-core.test.tsx
git commit -m "fix(ui): add mobile case cards and responsive EvalLab layout stacking"
```

---

### Task 4: `EvalLab` Copilot FAB Clearance & Initial-Load Concordance Auto-Hydration

**Files:**
- Modify: `src/ui/eval/eval-lab.tsx:1-210`
- Test: `tests/ui/eval-lab.test.tsx`

- [ ] **Step 1: Write the failing tests (`tester` red step)**

In `tests/ui/eval-lab.test.tsx` inside `describe("EvalLab", ...)`, add tests covering:
1. **Copilot FAB clearance:**
   - `<EvalLab client={client} copilotTransport={transport} />` root container has `pb-20` and `sm:pb-6`.
   - `<EvalLab client={client} />` (without `copilotTransport`) does NOT add `pb-20`.
2. **Initial-load Concordance hydration (pinned baseline):**
   - `<EvalLab client={client} initialDatasetId="ds-music" />` automatically calls `client.getRun("run-base", ...)` (pinned `baselineRunId`) on mount and displays real Concordance (`90.0%` and `κ 0.78 · 10 reviewed`) on Overview without clicking Runs!
   - `<EvalLab client={client} />` (no `initialDatasetId`) selects the first dataset (`ds-music`) and automatically hydrates `run-base` so Overview displays `90.0%` and `κ 0.78 · 10 reviewed`.
3. **Fallback to latest completed run when `baselineRunId` is null:**
   - When the active dataset has `baselineRunId: null` and multiple runs (one failed/queued, two completed with different `completedAt` timestamps), `<EvalLab>` auto-selects the latest completed run and populates Overview Concordance.
4. **Dataset switch hydration:**
   - Switching from `ds-music` to `ds-telos` inside `Datasets` tab and returning to `Overview` hydrates `ds-telos`'s default run and displays `ds-telos`'s Concordance (not `"No human reviews yet"`).

- [ ] **Step 2: Run tests to verify they fail**

Run: `npx vitest run tests/ui/eval-lab.test.tsx`
Expected: FAIL (missing `pb-20 sm:pb-6`, `Overview` displays `"No human reviews yet"` instead of `90.0%` / `κ 0.78 · 10 reviewed` on initial mount and dataset switch).

- [ ] **Step 3: Write minimal implementation (`implementer` green step)**

In `src/ui/eval/eval-lab.tsx`:
1. Import `createEffect` from `"solid-js"`.
2. Add pure helper `pickDefaultRunId(runs: readonly EvalRun[], dataset: EvalDataset | undefined): string | undefined`:
   ```ts
   function pickDefaultRunId(
     runs: readonly EvalRun[],
     dataset: EvalDataset | undefined,
   ): string | undefined {
     if (runs.length === 0) return undefined;
     const baselineId = dataset?.baselineRunId;
     if (baselineId && runs.some((r) => r.id === baselineId)) {
       return baselineId;
     }
     const completedRuns = runs.filter((r) => r.status === "completed");
     if (completedRuns.length === 0) return undefined;
     const sorted = [...completedRuns].sort((a, b) => {
       const aTs = a.completedAt ?? a.createdAt;
       const bTs = b.completedAt ?? b.createdAt;
       const ta = Date.parse(aTs);
       const tb = Date.parse(bTs);
       if (Number.isFinite(ta) && Number.isFinite(tb) && ta !== tb) {
         return tb - ta;
       }
       return bTs.localeCompare(aTs);
     });
     return sorted[0]?.id;
   }
   ```
3. Inside `EvalLab`, track `let initialHydrationDone = false;` and `let lastAutoHydratedDatasetId: string | undefined;`:
   - In `onMount` (inside `if (!props.controller)`):
     - After `initialRunId` hydration finishes, record `lastAutoHydratedDatasetId = controller.selectedDatasetId(); initialHydrationDone = true;`.
     - Otherwise, after optional `selectDataset(controller.datasets()[0]!.id)`, if `mounted && !controller.selectedRunId()`:
       - Resolve `const dsId = controller.selectedDatasetId();`
       - `const ds = dsId ? controller.datasets().find((d) => d.id === dsId) : undefined;`
       - `const datasetRuns = dsId ? controller.runs().filter((r) => r.datasetId === dsId) : controller.runs();`
       - `const defaultRunId = pickDefaultRunId(datasetRuns, ds);`
       - `lastAutoHydratedDatasetId = dsId;`
       - If `defaultRunId`, `await controller.selectRun(defaultRunId);`
     - Mark `initialHydrationDone = true;`.
   - Add `createEffect` (when `!props.controller`):
     - Read `const dsId = controller.selectedDatasetId();`
     - Read `const runs = controller.runs();`
     - Read `const selectedRunId = controller.selectedRunId();`
     - Read `const ds = activeDataset();`
     - If `!initialHydrationDone || !mounted || !dsId || selectedRunId || dsId === lastAutoHydratedDatasetId` -> return.
     - Filter `const datasetRuns = runs.filter((r) => r.datasetId === dsId);`
     - If `datasetRuns.length === 0` -> return (wait for `selectDataset`'s `listRuns` response).
     - `const defaultRunId = pickDefaultRunId(datasetRuns, ds);`
     - `lastAutoHydratedDatasetId = dsId;`
     - If `defaultRunId`, `void controller.selectRun(defaultRunId);`
4. Update root `<div>` class to:
   `class={cn("flex flex-col gap-5", hasCopilot() && "pb-20 sm:pb-6", props.class)}`

- [ ] **Step 4: Run tests to verify they pass**

Run: `npx vitest run tests/ui/eval-lab.test.tsx`
Expected: PASS (all tests green).

- [ ] **Step 5: Commit**

```bash
git add src/ui/eval/eval-lab.tsx tests/ui/eval-lab.test.tsx
git commit -m "fix(ui): hydrate EvalLab default run concordance on load and add Copilot FAB clearance"
```

---

## Verification & Playwright Audit (Phase 4)

After all 4 tasks pass their T2 merged reviews:
1. Run full deterministic verification via `tester`:
   - `npm run build`
   - `npm run typecheck`
   - `npm run lint`
   - `npm run test:coverage` (verify global >= 90% lines, >= 85% branches)
   - `npm --prefix demo run test && npm --prefix demo run typecheck && npm --prefix demo run build`
   - `npm run site:build`
   - `npm run verify:package`
2. Run live Playwright visual audit against `demo/` at Desktop (`1280×800`) and Mobile (`390×844`) across all 5 `/evals` tabs + `New Run` dialog, verifying zero horizontal overflow, inset dropdown carets, zero clipped chart labels, all 5 tabs visible cleanly on 390px, clean mobile case cards & run titles, FAB bottom clearance, and live Concordance populated on Overview first paint. Tear down the temporary demo server and verify cleanup.

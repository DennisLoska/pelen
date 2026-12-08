# Eval UI Polish & Docs Markdown Hygiene Implementation Plan

> **For agentic workers:** REQUIRED SKILL: invoke the dispatch skill via the skill tool to implement this plan task-by-task. Execution is subagent-driven only: never execute inline. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Fix the multi-dataset discovery gap, misaligned and stretched Evaluation Lab workspace layouts, the table/inspector selection contradiction, scan friction in case and scorer lists, and inline-Markdown/table-wrapping defects on the docs site, per `docs/specs/2026-12-08-eval-ui-docs-polish-design.md`.

**Auto-approved:** `auto-approve: true`

**Architecture:** Library changes stay inside `src/ui/eval/` (one new internal, non-exported helper module `eval-format.ts`; `@container` on each workspace root, never on `EvalLab`'s root). Docs changes stay inside `site/` and `skills/`, importing only public `pelen/*` specifiers. No new public exports except the additive `EvalLabProps.headingLevel`; `pickDefaultDatasetId` is exported from `create-eval-lab.ts` for tests but is not re-exported from `src/ui/index.ts`. Each task is `tester` red, then `implementer` green, then one T2 merged review.

**Tech Stack:** TypeScript 5, SolidJS 1.9, `@kobalte/core` (`select`), Tailwind CSS v4 container queries (`@container`, `@3xl`/`@4xl`/`@5xl`/`@7xl`), `marked`, Vitest + `@solidjs/testing-library` + `@testing-library/user-event`.

---

## File Structure

| File | Responsibility |
| --- | --- |
| `src/ui/eval/eval-format.ts` (new) | Internal `formatPercent`, `formatLatency`, `runStatusVariant`, `shortId`, `stripSharedPrefix`, `formatTimestamp` |
| `src/ui/eval/create-eval-lab.ts` | `pickDefaultDatasetId`; failure-first `selectedCaseId` in `loadRunDetail` |
| `src/ui/eval/eval-lab.tsx` | Smart default dataset, header dataset `<Select>`, short run badge, `headingLevel` |
| `src/ui/eval/eval-run-workspace.tsx` | Unified `@container` master-detail grid; remove `inspectorActive`; run and case formatting |
| `src/ui/eval/eval-case-inspector.tsx` | Two-row header, failed-scorer pills, `@3xl` Input/Output grid, failure-first Scorer Breakdown |
| `src/ui/eval/eval-overview.tsx` | Semantic bar colors, ascending sort, `@container` grids, Case Outcomes above Recent Runs |
| `src/ui/eval/eval-dataset-workspace.tsx`, `eval-scorer-studio.tsx`, `eval-compare-view.tsx` | `@container` root, `items-start` grids, scrollable catalogs |
| `src/ui/eval/eval-run-launch-dialog.tsx` | `max-w-2xl`, selected counter, Select all / Clear, two-column scorer grid, validation hint |
| `site/src/docs/doc-prose.tsx`, `doc-page.tsx`, `props-table.tsx`, `site/src/styles.css` | `renderInlineMarkdown`, `<InlineMarkdown>`, inline code in empty state, word-wrap fixes |
| `site/src/registry/previews.tsx`, `site/content/eval.md`, `skills/pelen-eval/SKILL.md`, `src/skills/data.ts` | `headingLevel={2}` preview and docs sync |
| `tests/ui/eval-format.test.tsx` (new), `tests/ui/eval-lab-core.test.tsx`, `tests/ui/eval-lab.test.tsx`, `tests/ui/site-docs-ui.test.tsx`, `tests/site/site-docs.test.ts` | Tests |

**Conventions for every task**

- Fixtures, tests, docs and comments use generic names only (Support Triage, Billing Disputes, Onboarding FAQ, Music Assistant). Refer to pre-existing fixtures by constant and index (`SAMPLE_DATASETS[1]`), never by retyping their names.
- `tester` never touches `src/` or `site/src/`. `implementer` never weakens a test.
- Test hooks are `data-eval-*` attributes on plain `<div>`/`<p>` elements; keep them exactly as named.

---

### Task 1: Internal eval formatting helpers

**Files:**
- Create: `src/ui/eval/eval-format.ts`
- Create: `tests/ui/eval-format.test.tsx` (must be `.tsx`; the `ui` Vitest project only includes `tests/ui/**/*.test.tsx`)

- [ ] **Step 1: Write the failing tests (`tester`)**

```tsx
import { describe, expect, it } from "vitest";
import {
  formatLatency,
  formatPercent,
  formatTimestamp,
  runStatusVariant,
  shortId,
  stripSharedPrefix,
} from "../../src/ui/eval/eval-format.js";

describe("eval-format", () => {
  it("formatPercent renders one decimal and an em dash for missing values", () => {
    expect(formatPercent(0.9)).toBe("90.0%");
    expect(formatPercent(0.8549)).toBe("85.5%");
    expect(formatPercent(1)).toBe("100.0%");
    expect(formatPercent(undefined)).toBe("—");
    expect(formatPercent(Number.NaN)).toBe("—");
  });

  it("formatLatency uses ms below one second and one-decimal seconds at or above it", () => {
    expect(formatLatency(0)).toBe("0 ms");
    expect(formatLatency(345)).toBe("345 ms");
    expect(formatLatency(999.4)).toBe("999 ms");
    expect(formatLatency(999.6)).toBe("1.0 s");
    expect(formatLatency(1000)).toBe("1.0 s");
    expect(formatLatency(4100)).toBe("4.1 s");
    expect(formatLatency(12360)).toBe("12.4 s");
    expect(formatLatency(undefined)).toBe("—");
    expect(formatLatency(Number.POSITIVE_INFINITY)).toBe("—");
    expect(formatLatency(12360)).not.toMatch(/\n/);
  });

  it("runStatusVariant maps every run status to a badge variant", () => {
    expect(runStatusVariant("completed")).toBe("success");
    expect(runStatusVariant("failed")).toBe("destructive");
    expect(runStatusVariant("running")).toBe("info");
    expect(runStatusVariant("queued")).toBe("info");
    expect(runStatusVariant("cancelled")).toBe("warning");
  });

  it("shortId shortens UUID-shaped ids only", () => {
    expect(shortId("3f2b8c1e-9a4d-4e7b-8c21-5d6f7a8b9c0d")).toBe("3f2b8c1e");
    expect(shortId("3F2B8C1E-9A4D-4E7B-8C21-5D6F7A8B9C0D")).toBe("3F2B8C1E");
    expect(shortId("run-baseline-v1")).toBe("run-baseline-v1");
    expect(shortId("3f2b8c1e-9a4d")).toBe("3f2b8c1e-9a4d");
    expect(shortId("")).toBe("");
  });

  it("stripSharedPrefix strips a shared delimiter-terminated prefix of at least 6 characters", () => {
    const strip = stripSharedPrefix([
      "support-triage:refund-001",
      "support-triage:refund-002",
      "support-triage:escalation-003",
    ]);
    expect(strip("support-triage:refund-001")).toBe("refund-001");
    expect(strip("support-triage:escalation-003")).toBe("escalation-003");
    expect(strip("other-suite:case-9")).toBe("other-suite:case-9");
    expect(strip("support-triage:")).toBe("support-triage:");

    // Common prefix runs past the delimiter ("…:refund-00") but is cut back to it.
    const partial = stripSharedPrefix(["support-triage:refund-001", "support-triage:refund-002"]);
    expect(partial("support-triage:refund-001")).toBe("refund-001");

    const slash = stripSharedPrefix(["datasets/support/case-1", "datasets/support/case-2"]);
    expect(slash("datasets/support/case-2")).toBe("case-2");
  });

  it("stripSharedPrefix leaves ids untouched without a qualifying shared prefix", () => {
    expect(stripSharedPrefix(["music-001", "music-002"])("music-001")).toBe("music-001");
    expect(stripSharedPrefix(["a:1", "a:2"])("a:1")).toBe("a:1");
    expect(stripSharedPrefix(["support-triage:refund-001"])("support-triage:refund-001")).toBe(
      "support-triage:refund-001",
    );
    expect(stripSharedPrefix([])("anything")).toBe("anything");
  });

  it("formatTimestamp returns a short locale string or undefined", () => {
    expect(formatTimestamp(undefined)).toBeUndefined();
    expect(formatTimestamp("")).toBeUndefined();
    expect(formatTimestamp("not-a-date")).toBeUndefined();
    const stamp = formatTimestamp("2026-12-07T12:00:12.000Z");
    expect(typeof stamp).toBe("string");
    expect(stamp).toMatch(/\d/);
    expect(stamp).not.toContain("Invalid");
  });
});
```

- [ ] **Step 2: Run red**

`npx vitest run tests/ui/eval-format.test.tsx`
Expected: suite fails to load with `Failed to resolve import "../../src/ui/eval/eval-format.js"`.

- [ ] **Step 3: Implement (`implementer`)**

Create `src/ui/eval/eval-format.ts` with type-only imports (keeps `src/ui` boundaries and avoids runtime coupling):

```ts
import type { EvalRunStatus } from "../../eval/index.js";
import type { BadgeProps } from "../primitives/badge.js";

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MIN_SHARED_PREFIX = 6;

export function formatPercent(ratio: number | undefined): string {
  if (ratio === undefined || !Number.isFinite(ratio)) return "—";
  return `${(ratio * 100).toFixed(1)}%`;
}

export function formatLatency(ms: number | undefined): string {
  if (ms === undefined || !Number.isFinite(ms)) return "—";
  const rounded = Math.round(ms);
  return rounded < 1000 ? `${rounded} ms` : `${(ms / 1000).toFixed(1)} s`;
}

export function runStatusVariant(status: EvalRunStatus): BadgeProps["variant"] {
  switch (status) {
    case "completed": return "success";
    case "failed": return "destructive";
    case "running":
    case "queued": return "info";
    case "cancelled": return "warning";
  }
}

export function shortId(id: string): string {
  return UUID_PATTERN.test(id) ? id.slice(0, 8) : id;
}

export function stripSharedPrefix(ids: readonly string[]): (id: string) => string {
  const identity = (id: string): string => id;
  if (ids.length < 2) return identity;
  let prefix = ids[0] ?? "";
  for (const id of ids) {
    let i = 0;
    const max = Math.min(prefix.length, id.length);
    while (i < max && prefix.charCodeAt(i) === id.charCodeAt(i)) i += 1;
    prefix = prefix.slice(0, i);
    if (prefix.length === 0) return identity;
  }
  const cut = Math.max(prefix.lastIndexOf(":"), prefix.lastIndexOf("/")) + 1;
  if (cut < MIN_SHARED_PREFIX) return identity;
  const shared = prefix.slice(0, cut);
  return (id) => (id.length > shared.length && id.startsWith(shared) ? id.slice(shared.length) : id);
}

export function formatTimestamp(iso: string | undefined): string | undefined {
  if (!iso) return undefined;
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return undefined;
  return new Intl.DateTimeFormat(undefined, {
    month: "short", day: "numeric", hour: "2-digit", minute: "2-digit",
  }).format(new Date(ms));
}
```

Add a one-line JSDoc per function. Do not export anything from `src/ui/index.ts`.

- [ ] **Step 4: Run green**

`npx vitest run tests/ui/eval-format.test.tsx tests/boundaries.test.ts` — 7 new tests pass, boundaries stay green.

- [ ] **Step 5: Commit**

`feat(ui): add internal eval formatting helpers`

---

### Task 2: `EvalLab` + `createEvalLab` — default dataset, header switcher, short run badge, `headingLevel`, failure-first case

**Files:**
- Modify: `src/ui/eval/create-eval-lab.ts:136-145` (add `pickDefaultDatasetId`), `:330-334` (`loadRunDetail`)
- Modify: `src/ui/eval/eval-lab.tsx:1-36` (imports), `:39-64` (props), `:151-160` (memos), `:188-206` (hydration), `:302-322` (header)
- Test: `tests/ui/eval-lab-core.test.tsx` (import at `:29`; new `describe` after `:784`; new test inside `describe("createEvalLab")`)
- Test: `tests/ui/eval-lab.test.tsx` (new tests inside `describe("EvalLab")` at `:1738`; update `:2748`)

- [ ] **Step 1: Write the failing tests (`tester`)**

**1a. `tests/ui/eval-lab-core.test.tsx`** — change line 29 to `import { createEvalLab, pickDefaultDatasetId } from "../../src/ui/eval/create-eval-lab.js";` and add:

```tsx
describe("pickDefaultDatasetId", () => {
  const ds = (id: string): EvalDataset => ({ ...SAMPLE_DATASETS[0]!, id, name: id, baselineRunId: null });
  const run = (id: string, datasetId: string): EvalRun => ({ ...SAMPLE_RUNS[0]!, id, datasetId });

  it("returns the first dataset in catalog order that has at least one run", () => {
    const datasets = [ds("ds-billing"), ds("ds-onboarding"), ds("ds-triage")];
    expect(pickDefaultDatasetId(datasets, [run("r1", "ds-triage")])).toBe("ds-triage");
  });

  it("breaks ties by catalog order, not run order", () => {
    const datasets = [ds("ds-billing"), ds("ds-onboarding"), ds("ds-triage")];
    const runs = [run("r1", "ds-triage"), run("r2", "ds-onboarding")];
    expect(pickDefaultDatasetId(datasets, runs)).toBe("ds-onboarding");
  });

  it("falls back to the first dataset with zero or unrelated runs, and undefined for an empty catalog", () => {
    const datasets = [ds("ds-billing"), ds("ds-onboarding")];
    expect(pickDefaultDatasetId(datasets, [])).toBe("ds-billing");
    expect(pickDefaultDatasetId(datasets, [run("r1", "ds-deleted")])).toBe("ds-billing");
    expect(pickDefaultDatasetId([], [run("r1", "ds-billing")])).toBeUndefined();
  });
});
```

Inside `describe("createEvalLab")`:

```tsx
it("selectRun defaults selectedCaseId to the first non-passed result, keeps a still-valid selection, and falls back to the first result", async () => {
  const passed: EvalCaseResult = {
    ...SAMPLE_CASE_RESULT, caseId: "case-pass", externalId: "support-001",
    status: "passed", score: 1, hardFailed: false,
  };
  const errored: EvalCaseResult = {
    ...SAMPLE_CASE_RESULT, caseId: "case-error", externalId: "support-002",
    status: "error", score: 0, hardFailed: false, error: "Target timed out",
  };
  const failed: EvalCaseResult = { ...SAMPLE_CASE_RESULT, caseId: "case-fail", externalId: "support-003" };
  const allPassed: EvalCaseResult[] = [passed, { ...passed, caseId: "case-pass-2", externalId: "support-004" }];

  const client = createMockEvalClient({
    getRun: vi.fn(async (runId: string): Promise<EvalRunDetail> => ({
      run: SAMPLE_RUNS.find((r) => r.id === runId) ?? SAMPLE_RUNS[0]!,
      results: runId === "run-cand" ? allPassed : [passed, errored, failed],
      reviews: [],
    })),
  });

  let dispose!: () => void;
  const lab = createRoot((d) => {
    dispose = d;
    return createEvalLab({ client });
  });
  await lab.refresh();

  await lab.selectRun("run-base");
  expect(lab.selectedCaseId()).toBe("case-error");

  lab.setSelectedCaseId("case-fail");
  await lab.selectRun("run-base");
  expect(lab.selectedCaseId()).toBe("case-fail");

  await lab.selectRun("run-cand");
  expect(lab.selectedCaseId()).toBe("case-pass");

  dispose();
});
```

**1b. `tests/ui/eval-lab.test.tsx`** — inside `describe("EvalLab")`:

```tsx
const TRIAGE_RUN_ID = "3f2b8c1e-9a4d-4e7b-8c21-5d6f7a8b9c0d";
const TRIAGE_DATASETS: EvalDataset[] = [
  { ...SAMPLE_DATASETS[0]!, id: "ds-billing", name: "Billing Disputes", revision: 1, caseCount: 0, baselineRunId: null },
  { ...SAMPLE_DATASETS[0]!, id: "ds-onboarding", name: "Onboarding FAQ", revision: 4, caseCount: 12, baselineRunId: null },
  { ...SAMPLE_DATASETS[0]!, id: "ds-triage", name: "Support Triage", revision: 2, caseCount: 3, baselineRunId: null },
];
const TRIAGE_RUN: EvalRun = {
  ...SAMPLE_RUNS[0]!, id: TRIAGE_RUN_ID, datasetId: "ds-triage", datasetRevision: 2, label: undefined,
};

function createTriageClient(): EvalClient {
  return createMockEvalClient({
    listDatasets: vi.fn(async () => [...TRIAGE_DATASETS]),
    listCases: vi.fn(async () => [...SAMPLE_CASES_MUSIC]),
    listRuns: vi.fn(async (datasetId?: string) =>
      datasetId ? [TRIAGE_RUN].filter((r) => r.datasetId === datasetId) : [TRIAGE_RUN],
    ),
    getRun: vi.fn(async (): Promise<EvalRunDetail> => ({
      run: TRIAGE_RUN,
      results: SAMPLE_CASE_RESULTS_BASE.map((r) => ({ ...r, runId: TRIAGE_RUN_ID })),
      reviews: [],
      concordance: SAMPLE_CONCORDANCE,
    })),
  });
}

it("opens on the first dataset that has runs and switches datasets from the header Select", async () => {
  const user = userEvent.setup();
  const client = createTriageClient();
  render(() => <EvalLab client={client} />);

  const switcher = await screen.findByRole("combobox", { name: "Active dataset" });
  await waitFor(() => {
    expect(switcher).toHaveTextContent("Support Triage · v2");
    expect(client.listCases).toHaveBeenCalledWith("ds-triage", expect.anything());
    expect(client.getRun).toHaveBeenCalledWith(TRIAGE_RUN_ID, expect.anything());
  });
  expect(client.listCases).not.toHaveBeenCalledWith("ds-billing", expect.anything());

  const runBadge = await screen.findByText("Run · 3f2b8c1e");
  expect(runBadge).toHaveAttribute("title", TRIAGE_RUN_ID);

  await user.click(switcher);
  const option = await screen.findByRole("option", { name: /Onboarding FAQ · v4/ });
  expect(option).toHaveTextContent("12 cases");
  await user.click(option);

  await waitFor(() => {
    expect(client.listCases).toHaveBeenCalledWith("ds-onboarding", expect.anything());
    expect(switcher).toHaveTextContent("Onboarding FAQ · v4");
  });
});

it("keeps the static dataset badge for single-dataset catalogs", async () => {
  const client = createMockEvalClient({ listDatasets: vi.fn(async () => [SAMPLE_DATASETS[0]!]) });
  render(() => <EvalLab client={client} />);
  await waitFor(() => {
    expect(screen.getByText("Music Assistant Guardrails · v3")).toBeInTheDocument();
  });
  expect(screen.queryByRole("combobox", { name: "Active dataset" })).toBeNull();
});

it("renders the title at the requested headingLevel and defaults to h1", () => {
  const client = createMockEvalClient();
  const first = render(() => <EvalLab client={client} title="Support Evals" />);
  expect(screen.getByRole("heading", { level: 1, name: "Support Evals" })).toBeInTheDocument();
  first.unmount();

  const second = render(() => <EvalLab client={client} title="Support Evals" headingLevel={2} />);
  expect(screen.getByRole("heading", { level: 2, name: "Support Evals" })).toBeInTheDocument();
  expect(second.container.querySelector("h1")).toBeNull();
  second.unmount();
});
```

The single-dataset test is a regression guard and is green before and after.

**1c. Required update to an existing test** — `tests/ui/eval-lab.test.tsx:2748`. The header badge becomes a `<Select>` whose hidden native `<option>` repeats the label, so the unscoped regex query matches twice. Replace that one line with:

```tsx
expect(screen.getByRole("combobox", { name: "Active dataset" })).toHaveTextContent(
  `${SAMPLE_DATASETS[1]!.name} · v2`,
);
```

- [ ] **Step 2: Run red**

`npx vitest run tests/ui/eval-lab-core.test.tsx tests/ui/eval-lab.test.tsx`
Expected failures:
- `pickDefaultDatasetId` tests: `pickDefaultDatasetId is not a function`.
- Failure-first test: `expected 'case-pass' to be 'case-error'`.
- Switcher test: no element with role `combobox` and name `Active dataset`.
- `headingLevel` test: no level-2 heading named `Support Evals`.
- Line 2748: fails for the same missing combobox.

All other existing tests stay green.

- [ ] **Step 3: Implement (`implementer`)**

`src/ui/eval/create-eval-lab.ts`:

```ts
/** Picks the first dataset in catalog order that has at least one run, else the first dataset. @internal */
export function pickDefaultDatasetId(
  datasets: readonly EvalDataset[],
  runs: readonly EvalRun[],
): string | undefined {
  const withRuns = new Set(runs.map((r) => r.datasetId));
  return datasets.find((d) => withRuns.has(d.id))?.id ?? datasets[0]?.id;
}
```

`loadRunDetail` (`:330-334`):

```ts
setSelectedCaseId((prev) =>
  prev && detail.results.some((r) => r.caseId === prev)
    ? prev
    : (detail.results.find((r) => r.status !== "passed") ?? detail.results[0])?.caseId,
);
```

`src/ui/eval/eval-lab.tsx`:

1. Imports: `Dynamic` from `"solid-js/web"`; `Select, type SelectOption` from `"../primitives/select.js"`; `pickDefaultDatasetId` from `"./create-eval-lab.js"`; `shortId` from `"./eval-format.js"`.
2. Props: add `/** Semantic heading level for the lab title; use 2 or 3 when embedding under an existing page heading. @default 1 */ headingLevel?: 1 | 2 | 3;`.
3. Hydration:
   - `:192` becomes `hydratedRun?.datasetId ?? pickDefaultDatasetId(controller.datasets(), controller.runs())`.
   - `:203-206` becomes:

```ts
if (!controller.selectedDatasetId() && controller.datasets().length > 0) {
  const defaultDatasetId = pickDefaultDatasetId(controller.datasets(), controller.runs());
  if (defaultDatasetId) {
    await controller.selectDataset(defaultDatasetId);
    if (!mounted) return;
  }
}
```

   This costs no extra requests: the initial `refresh()` already calls `listRuns(undefined)`.

4. Memos:

```ts
const datasetOptions = createMemo<SelectOption[]>(() =>
  controller.datasets().map((ds) => ({
    value: ds.id,
    label: `${ds.name} · v${ds.revision}`,
    description: ds.caseCount !== undefined ? `${ds.caseCount} cases` : undefined,
  })),
);
const headingTag = (): "h1" | "h2" | "h3" => `h${props.headingLevel ?? 1}` as "h1" | "h2" | "h3";
```

5. Header (`:305-321`):

```tsx
<Dynamic component={headingTag()} class="truncate text-xl font-semibold tracking-tight text-foreground">
  {props.title ?? "Evaluation Lab"}
</Dynamic>
<Show
  when={controller.datasets().length > 1}
  fallback={
    <Show when={activeDataset()}>
      {(ds) => (
        <Badge variant="outline" class="font-mono text-xs">{`${ds().name} · v${ds().revision}`}</Badge>
      )}
    </Show>
  }
>
  <Select
    ariaLabel="Active dataset"
    class="w-64 max-w-full"
    options={datasetOptions()}
    value={controller.selectedDatasetId() ?? ""}
    placeholder="Select dataset"
    onChange={(next) => {
      if (next !== controller.selectedDatasetId()) void controller.selectDataset(next);
    }}
  />
</Show>
<Show when={selectedRun()}>
  {(run) => (
    <Badge variant="secondary" class="max-w-full truncate font-mono text-xs" title={run().id}>
      {`Run · ${run().label ?? shortId(run().id)}`}
    </Badge>
  )}
</Show>
```

   If `Badge` does not forward `title`, wrap the text in `<span title={run().id}>` inside the badge so the element holding the text carries the title.

6. Do not add `@container` to the `EvalLab` root.

- [ ] **Step 4: Run green**

`npx vitest run tests/ui/eval-lab-core.test.tsx tests/ui/eval-lab.test.tsx tests/boundaries.test.ts` then `npx tsc --noEmit -p tsconfig.json`. All pass.

- [ ] **Step 5: Commit**

`feat(ui): smart default dataset, header dataset switcher, headingLevel, and failure-first case selection in EvalLab`

---

### Task 3: `EvalCaseInspector` + `EvalRunWorkspace` — unified master-detail layout

**Files:**
- Modify: `src/ui/eval/eval-case-inspector.tsx:1-18` (imports), `:64-122` (row), `:165-179` (memos), `:192-245` (header, grid), `:248`/`:334` (cards), `:430`, `:539-551` (breakdown)
- Modify: `src/ui/eval/eval-run-workspace.tsx:1-20`, `:34-56` (delete local helpers), `:60-75`, `:205-266` (columns), `:275-507` (layout)
- Test: `tests/ui/eval-lab-core.test.tsx` (`describe("EvalCaseInspector")` at `:1032`; add `within` to the line-1 import; update `:1068-1069`)
- Test: `tests/ui/eval-lab.test.tsx` (`describe("EvalRunWorkspace")` at `:1229`; update `:1832`, `:1834`, `:1888`, `:1890`, `:2747`, `:3111`)

- [ ] **Step 1: Write the failing tests (`tester`)**

**1a. Inspector tests** in `tests/ui/eval-lab-core.test.tsx`:

```tsx
type ScorerRow = EvalCaseResult["scorerResults"][number];
const scorerRow = (scorerId: string, scorerName: string, passed: boolean, hardFail: boolean): ScorerRow => ({
  scorerId, scorerName, kind: "guardrail_compliance", score: passed ? 1 : 0,
  passed, hardFail, reason: `${scorerName} reason`, latencyMs: 12,
});
const TRIAGE_RESULT: EvalCaseResult = {
  ...SAMPLE_CASE_RESULT,
  externalId: "support-triage:refund-001",
  latencyMs: 12360,
  output: { text: "Refund issued.", latencyMs: 12360, inputTokens: 1200, outputTokens: 345, costUsd: 0 },
  scorerResults: [
    scorerRow("sc-pass-a", "Tone Check", true, false),
    scorerRow("sc-soft-1", "Policy Citation", false, false),
    scorerRow("sc-hard", "Refund Policy Gate", false, true),
    scorerRow("sc-soft-2", "Answer Relevance", false, false),
    scorerRow("sc-soft-3", "Empathy Rubric", false, false),
    scorerRow("sc-pass-b", "JSON Schema", true, true),
  ],
};

it("renders a two-row header with single-line latency, token badge, failed-scorer pills, and a container-query Input/Output grid", () => {
  const { container } = render(() => (
    <EvalCaseInspector evalCase={SAMPLE_CASES_MUSIC[0]} result={TRIAGE_RESULT} onDiagnose={() => undefined} />
  ));

  expect(container.firstElementChild).toHaveClass("@container");

  const header = container.querySelector<HTMLElement>("[data-eval-case-header]");
  expect(header).not.toBeNull();
  const heading = within(header!).getByRole("heading", { level: 3 });
  expect(heading).toHaveTextContent("support-triage:refund-001");
  expect(heading).toHaveAttribute("title", "support-triage:refund-001");
  expect(heading).toHaveClass("truncate");
  expect(within(header!).getByRole("button", { name: /diagnose failure/i })).toHaveClass("shrink-0");

  expect(within(header!).getByText("12.4 s")).toHaveClass("whitespace-nowrap");
  expect(header!.textContent).not.toContain("12360");
  expect(within(header!).getByText("1,545 tok")).toBeInTheDocument();
  expect(header!.textContent).not.toContain("$0");

  // Failure-first: hard fail, then soft fails in original order; 3 pills + overflow.
  expect(within(header!).getByText("Refund Policy Gate")).toBeInTheDocument();
  expect(within(header!).getByText("Policy Citation")).toBeInTheDocument();
  expect(within(header!).getByText("Answer Relevance")).toBeInTheDocument();
  expect(within(header!).queryByText("Empathy Rubric")).toBeNull();
  expect(within(header!).getByText("+1")).toBeInTheDocument();
  expect(within(header!).queryByText("Tone Check")).toBeNull();

  const grid = screen.getByText("Input").closest("div.grid");
  expect(grid).toHaveClass("grid-cols-1", "@3xl:grid-cols-2");
  expect(grid).not.toHaveClass("lg:grid-cols-2");
  for (const card of Array.from(grid!.children)) {
    expect(card).toHaveClass("min-w-0");
  }
});

it("shows a cost badge instead of tokens when no token usage is recorded", () => {
  const { container } = render(() => (
    <EvalCaseInspector
      result={{ ...TRIAGE_RESULT, output: { text: "ok", latencyMs: 120, costUsd: 0.05 }, latencyMs: 120 }}
    />
  ));
  const header = container.querySelector<HTMLElement>("[data-eval-case-header]")!;
  expect(within(header).getByText("$0.050")).toBeInTheDocument();
  expect(header.textContent).not.toContain("tok");
  expect(within(header).getByText("120 ms")).toBeInTheDocument();
});

it("sorts Scorer Breakdown failure-first with failed/passed summary badges and compact passed rows", () => {
  const { container } = render(() => <EvalCaseInspector result={TRIAGE_RESULT} />);

  const rows = Array.from(container.querySelectorAll<HTMLElement>("[data-eval-scorer-row]"));
  expect(rows.map((row) => row.getAttribute("data-scorer-id"))).toEqual([
    "sc-hard", "sc-soft-1", "sc-soft-2", "sc-soft-3", "sc-pass-a", "sc-pass-b",
  ]);

  const breakdownHeader = screen.getByText("Scorer Breakdown").parentElement as HTMLElement;
  expect(within(breakdownHeader).getByText("4 failed")).toBeInTheDocument();
  expect(within(breakdownHeader).getByText("2 passed")).toBeInTheDocument();

  expect(rows[0]).toHaveClass("p-3");
  expect(within(rows[0]!).getByText("Refund Policy Gate reason")).not.toHaveClass("line-clamp-2");
  expect(rows[4]).toHaveClass("p-2.5");
  expect(within(rows[4]!).getByText("Tone Check reason")).toHaveClass("line-clamp-2");
});

it("omits the failed summary badge when every scorer passed", () => {
  render(() => (
    <EvalCaseInspector
      result={{ ...TRIAGE_RESULT, status: "passed", hardFailed: false, scorerResults: [scorerRow("sc-a", "Tone Check", true, false)] }}
    />
  ));
  const breakdownHeader = screen.getByText("Scorer Breakdown").parentElement as HTMLElement;
  expect(within(breakdownHeader).queryByText(/failed/)).toBeNull();
  expect(within(breakdownHeader).getByText("1 passed")).toBeInTheDocument();
});
```

**1b. Required update, `tests/ui/eval-lab-core.test.tsx:1068-1069`** — both scorers in `SAMPLE_CASE_RESULT` fail, so each name now appears as a header pill and as a breakdown row:

```tsx
expect(screen.getAllByText("Guardrail Compliance")).toHaveLength(2);
expect(screen.getAllByText("Quality Judge Panel")).toHaveLength(2);
```

Line 1070 (`getByText(/hard fail/i)`) stays as is.

**1c. Run-workspace tests** in `tests/ui/eval-lab.test.tsx`:

```tsx
it("shows the auto-selected failing case in the inspector on mount without a row click", async () => {
  const client = createMockEvalClient();
  let dispose!: () => void;
  const lab = createRoot((d) => {
    dispose = d;
    return createEvalLab({ client, initialDatasetId: "ds-music" });
  });
  await lab.refresh();
  await lab.selectRun("run-cand");

  render(() => <EvalRunWorkspace controller={lab} />);

  expect(lab.selectedCaseId()).toBe("case-2");
  expect(screen.queryByText(/no case selected/i)).toBeNull();
  expect(screen.getByRole("heading", { level: 3, name: "music-002" })).toBeInTheDocument();
  expect(screen.getByText("Sorry, I cannot queue music tracks right now.")).toBeInTheDocument();
  dispose();
});

it("uses one container-query master-detail grid with Runs and Case Results on the left and the inspector on the right", async () => {
  const client = createMockEvalClient();
  let dispose!: () => void;
  const lab = createRoot((d) => {
    dispose = d;
    return createEvalLab({ client, initialDatasetId: "ds-music" });
  });
  await lab.refresh();
  await lab.selectRun("run-base");

  const { container } = render(() => <EvalRunWorkspace controller={lab} />);

  expect(container.firstElementChild).toHaveClass("@container");
  const grids = container.querySelectorAll<HTMLElement>("[data-eval-runs-grid]");
  expect(grids).toHaveLength(1);
  const grid = grids[0]!;
  expect(grid).toHaveClass("grid", "grid-cols-1", "items-start", "@5xl:grid-cols-12");
  expect(grid.className).not.toMatch(/(^|\s)(lg|xl):grid-cols-12(\s|$)/);
  expect(grid.children).toHaveLength(2);

  const left = grid.children[0] as HTMLElement;
  const right = grid.children[1] as HTMLElement;
  expect(left).toHaveClass("@5xl:col-span-5", "@7xl:col-span-4");
  expect(right).toHaveClass("@5xl:col-span-7", "@7xl:col-span-8");

  expect(within(left).getByText("Runs")).toBeInTheDocument();
  expect(within(left).getByText("Case Results")).toBeInTheDocument();
  const table = within(left).getByRole("table");
  expect(table.closest(".overflow-y-auto")).toHaveClass("max-h-[28rem]");
  expect(within(left).getByText("Music Baseline v1").closest(".overflow-y-auto")).toHaveClass("max-h-64");

  expect(within(right).getByRole("heading", { level: 3, name: "music-001" })).toBeInTheDocument();
  expect(within(right).queryByRole("table")).toBeNull();
  expect(screen.queryByText("Selected Run")).toBeNull();
  dispose();
});

it("summarizes the selected run with pass fraction, single-line latency, short run id, and prefix-stripped case labels", async () => {
  const RUN_ID = "7c9e6679-7425-40de-944b-e07fc1f90ae7";
  const slowRun: EvalRun = {
    ...SAMPLE_RUNS[0]!,
    id: RUN_ID,
    label: undefined,
    metrics: {
      ...SAMPLE_METRICS_BASE,
      totalCases: 20, passCount: 18, failCount: 2, errorCount: 0, passRate: 0.9,
      latencyMs: { p50: 4100, p95: 12360, mean: 5000 },
    },
  };
  const results: EvalCaseResult[] = [
    { ...SAMPLE_CASE_RESULTS_BASE[0]!, runId: RUN_ID, externalId: "support-triage:refund-001", latencyMs: 12360 },
    { ...SAMPLE_CASE_RESULTS_BASE[1]!, runId: RUN_ID, externalId: "support-triage:escalation-002", latencyMs: 4100 },
  ];
  const client = createMockEvalClient({
    listRuns: vi.fn(async () => [slowRun]),
    getRun: vi.fn(async (): Promise<EvalRunDetail> => ({ run: slowRun, results, reviews: [] })),
  });
  let dispose!: () => void;
  const lab = createRoot((d) => {
    dispose = d;
    return createEvalLab({ client, initialDatasetId: "ds-music" });
  });
  await lab.refresh();
  await lab.selectRun(RUN_ID);

  const { container } = render(() => <EvalRunWorkspace controller={lab} />);

  const runButton = screen.getByRole("button", { name: /7c9e6679/ });
  expect(within(runButton).getByText("7c9e6679")).toHaveAttribute("title", RUN_ID);
  expect(runButton.textContent).not.toContain(RUN_ID);
  expect(runButton).toHaveTextContent("v3 · target-v1");
  expect(runButton).toHaveTextContent("18/20");
  expect(runButton.querySelector("time")).toHaveAttribute("datetime", "2026-12-07T12:00:12.000Z");

  expect(container.querySelector("[data-eval-run-summary]")).toHaveTextContent(
    "18/20 passed · 90.0% · p50 4.1 s",
  );

  const table = screen.getByRole("table");
  const caseCell = within(table).getByText("refund-001");
  expect(caseCell).toHaveAttribute("title", "support-triage:refund-001");
  expect(caseCell).toHaveClass("line-clamp-2", "break-all");
  expect(within(table).getByText("12.4 s")).toHaveClass("whitespace-nowrap", "tabular-nums");
  expect(within(table).getByText("4.1 s")).toBeInTheDocument();
  expect(table.textContent).not.toContain("12360");
  dispose();
});
```

**1d. Required updates to existing tests in `tests/ui/eval-lab.test.tsx`** — the inspector now shows the selected case on mount, so unscoped case-ID queries match the table cell and the inspector `<h3>`:

| Lines | Change |
| --- | --- |
| `1832`, `1834` | `screen.getByText("music-001")` → `within(screen.getByRole("table")).getByText("music-001")` (both lines) |
| `1888`, `1890` | Same replacement (both lines) |
| `2747` | Wrap the existing query in `within(screen.getByRole("table"))`; keep its string literal unchanged |
| `3111` | `const row = within(await screen.findByRole("table")).getByText("music-001");` |

These must stay untouched and green; the implementation below preserves what they rely on:
- `:1230-1299` — queries are already scoped with `within(table)`.
- `:1512` — needs the stream card's inner `div.flex.flex-col.gap-3`.
- `:1539-1540` — needs `flex-col sm:flex-row` on run buttons and `break-words` on the title.
- `:2872-2877` — must never see a `N / N cases` string outside the progress bar, so the run summary says "passed", not "cases".

- [ ] **Step 2: Run red**

`npx vitest run tests/ui/eval-lab-core.test.tsx tests/ui/eval-lab.test.tsx`
Expected failures:
- New inspector tests: `container.firstElementChild` lacks `@container`; `[data-eval-case-header]` is null; scorer row order mismatch.
- Run-workspace tests: "No case selected" is present on mount; `[data-eval-runs-grid]` count is 0; `[data-eval-run-summary]` is null.
- Core `:1068-1069`: `getAllByText` length 1 instead of 2.

The scoped rewrites in 1d stay green before and after.

- [ ] **Step 3: Implement (`implementer`)**

**`src/ui/eval/eval-case-inspector.tsx`**

1. Import `formatLatency` from `"./eval-format.js"`.
2. Add memos in `EvalCaseInspector`:

```ts
const sortedScorers = createMemo<EvalScorerResult[]>(() => {
  const rank = (s: EvalScorerResult): number => (s.passed ? 2 : s.hardFail ? 0 : 1);
  return (props.result?.scorerResults ?? [])
    .map((scorer, index) => ({ scorer, index }))
    .sort((a, b) => rank(a.scorer) - rank(b.scorer) || a.index - b.index)
    .map((entry) => entry.scorer);
});
const failedScorers = createMemo(() => sortedScorers().filter((s) => !s.passed));
const passedCount = createMemo(() => sortedScorers().length - failedScorers().length);
const tokenCount = createMemo<number | undefined>(() => {
  const out = props.result?.output;
  if (!out || (out.inputTokens === undefined && out.outputTokens === undefined)) return undefined;
  return (out.inputTokens ?? 0) + (out.outputTokens ?? 0);
});
const costLabel = createMemo<string | undefined>(() => {
  const cost = props.result?.output?.costUsd;
  if (cost === undefined || !Number.isFinite(cost)) return undefined;
  if (cost <= 0 && tokenCount() !== undefined) return undefined;
  return formatCostUsd(cost);
});
```

3. Root (`:192`): `<div class={cn("@container flex flex-col gap-4", props.class)}>`. Keep the `EmptyState` fallback text unchanged.
4. Header (`:194-242`):

```tsx
<div
  data-eval-case-header
  class="flex flex-col gap-2 rounded-xl border border-border bg-card px-4 py-3 text-card-foreground shadow-xs"
>
  <div class="flex items-center justify-between gap-3">
    <div class="flex min-w-0 items-center gap-2">
      <h3 class="truncate font-mono text-sm font-semibold text-foreground" title={displayId()}>
        {displayId()}
      </h3>
      <Show when={props.result}>
        {(res) => (
          <Badge variant={statusBadgeVariant(res().status)} class="shrink-0">{res().status}</Badge>
        )}
      </Show>
    </div>
    <Show when={props.onDiagnose && props.result}>
      <Button variant="secondary" size="sm" class="shrink-0" onClick={/* unchanged handler */}>
        <IconSparkles size={14} />
        <span>Diagnose failure</span>
      </Button>
    </Show>
  </div>

  <div class="flex flex-wrap items-center gap-1.5">
    <Show when={props.result}>
      {(res) => (
        <>
          <Badge variant="secondary" class="font-mono tabular-nums">{`Score ${res().score.toFixed(2)}`}</Badge>
          <Badge variant="outline" class="whitespace-nowrap font-mono tabular-nums">{formatLatency(res().latencyMs)}</Badge>
        </>
      )}
    </Show>
    <Show when={costLabel()}>
      {(cost) => <Badge variant="outline" class="font-mono tabular-nums">{cost()}</Badge>}
    </Show>
    <Show when={tokenCount() !== undefined}>
      <Badge variant="outline" class="whitespace-nowrap font-mono tabular-nums">
        {`${tokenCount()!.toLocaleString("en-US")} tok`}
      </Badge>
    </Show>
    <For each={failedScorers().slice(0, 3)}>
      {(scorer) => (
        <Badge variant="outline" class="border-destructive/50 text-[11px] text-destructive">{scorer.scorerName}</Badge>
      )}
    </For>
    <Show when={failedScorers().length > 3}>
      <Badge variant="outline" class="border-destructive/50 text-[11px] text-destructive">
        {`+${failedScorers().length - 3}`}
      </Badge>
    </Show>
    <For each={props.evalCase?.tags ?? []}>
      {(tag) => <Badge variant="outline" class="text-[11px]">{tag}</Badge>}
    </For>
  </div>
</div>
```

5. Input/Output grid (`:245`): `class="grid grid-cols-1 gap-4 @3xl:grid-cols-2"`; both cards (`:248`, `:334`) become `<Card class="min-w-0">`.
6. Expected Reference (`:430`): `` `Max latency: ${formatLatency(expected().maxLatencyMs)}` `` (still "750 ms" for the existing test).
7. Scorer Breakdown (`:540-551`):

```tsx
<CardHeader class="flex flex-row flex-wrap items-center justify-between gap-2 p-4 pb-2">
  <CardTitle class="text-sm">Scorer Breakdown</CardTitle>
  <div class="flex items-center gap-1.5">
    <Show when={failedScorers().length > 0}>
      <Badge variant="destructive" class="text-[10px]">{`${failedScorers().length} failed`}</Badge>
    </Show>
    <Badge variant={failedScorers().length > 0 ? "secondary" : "success"} class="text-[10px]">
      {`${passedCount()} passed`}
    </Badge>
  </div>
</CardHeader>
<CardContent class="flex flex-col gap-2.5 p-4 pt-2">
  <For each={sortedScorers()}>{(scorer) => <ScorerBreakdownRow scorer={scorer} />}</For>
</CardContent>
```

   `CardTitle` must stay a direct child of `CardHeader`; the tests use `parentElement`.

8. `ScorerBreakdownRow` (`:67-122`):
   - Root div gains `data-eval-scorer-row`, `data-scorer-id={props.scorer.scorerId}`, and padding `props.scorer.passed ? "p-2.5" : "p-3"` in place of the fixed `p-3`.
   - Latency span becomes `whitespace-nowrap` with `formatLatency(props.scorer.latencyMs)`.
   - Reason `<p>` gets `props.scorer.passed && "line-clamp-2"` and `title={props.scorer.passed ? props.scorer.reason : undefined}`; the full text stays in the DOM.

**`src/ui/eval/eval-run-workspace.tsx`**

1. Imports:
   - Delete the local `runStatusVariant` and `formatPercent` (`:34-56`).
   - Import `formatLatency, formatPercent, formatTimestamp, runStatusVariant, shortId, stripSharedPrefix` from `"./eval-format.js"`.
   - Drop the now-unused `EvalRunStatus` import; keep `type BadgeProps` for `caseStatusVariant`.
2. State: delete `inspectorActive` (`:64`). The effect (`:66-75`) keeps only `setStatusFilter("all")`.
3. Add `const displayCaseId = createMemo(() => stripSharedPrefix(props.controller.caseResults().map((r) => r.externalId ?? r.caseId)));`
4. Columns:
   - Case cell: `<span title={fullId} class={cn("line-clamp-2 break-all font-mono text-xs", /* existing selected classes */)}>{displayCaseId()(fullId)}</span>` with `const fullId = row.externalId ?? row.caseId`.
   - Score span: add `whitespace-nowrap`.
   - Latency span: `whitespace-nowrap` and `formatLatency(row.latencyMs)`.
5. Layout (`:275-507`) — replace both grids with:

```tsx
<div class={cn("@container flex flex-col gap-4", props.class)}>
  <Show when={isStreaming()}>
    {/* existing stream <Card class="p-4"> moved here VERBATIM, including inner <div class="flex flex-col gap-3"> */}
  </Show>

  <div data-eval-runs-grid class="grid grid-cols-1 items-start gap-4 @5xl:grid-cols-12">
    <div class="flex min-w-0 flex-col gap-4 @5xl:col-span-5 @7xl:col-span-4">
      <Card class="flex flex-col">
        {/* existing Runs CardHeader unchanged */}
        <CardContent class="flex max-h-64 flex-col gap-1.5 overflow-y-auto p-4 pt-2">
          {/* existing empty state + <For> run buttons, see item 6 */}
        </CardContent>
      </Card>

      <Show
        when={selectedRun() || props.controller.caseResults().length > 0}
        fallback={
          <EmptyState
            title="Select a run"
            description="Choose a run from the list or use New Run to inspect case outcomes."
          />
        }
      >
        <Card class="flex flex-col">
          <CardHeader class="flex flex-col gap-3 p-4 pb-2">
            <div class="flex flex-wrap items-center justify-between gap-2">
              <div class="flex min-w-0 flex-wrap items-center gap-2">
                <CardTitle class="text-sm">Case Results</CardTitle>
                <Show when={selectedRun()}>
                  {(run) => (
                    <>
                      <Badge variant="outline" class="font-mono text-[11px]" title={run().id}>{shortId(run().id)}</Badge>
                      <Badge variant={runStatusVariant(run().status)}>{run().status}</Badge>
                      <Show when={isSelectedRunBaseline()}>
                        <Badge variant="info">Pinned Baseline</Badge>
                      </Show>
                    </>
                  )}
                </Show>
              </div>
              <Show when={selectedRun()}>
                {/* existing Pin/Unpin <Button variant="outline" size="sm"> with class="shrink-0" */}
              </Show>
            </div>
            <Show when={selectedRun()?.metrics}>
              {(m) => (
                <p data-eval-run-summary class="font-mono text-xs text-muted-foreground tabular-nums">
                  {`${m().passCount}/${m().totalCases} passed · ${formatPercent(m().passRate)} · p50 ${formatLatency(m().latencyMs.p50)}`}
                </p>
              )}
            </Show>
            {/* existing status filter chip group; drop its border-t/pt-3 classes */}
          </CardHeader>
          <CardContent class="max-h-[28rem] overflow-y-auto p-4 pt-2">
            <DataTable
              rows={filteredResults()}
              columns={resultColumns}
              getRowId={(row) => row.caseId}
              density="compact"
              stickyHeader
              onRowClick={(row) => props.controller.setSelectedCaseId(row.caseId)}
              emptyState={/* unchanged */}
            />
          </CardContent>
        </Card>
      </Show>
    </div>

    <div class="min-w-0 @5xl:col-span-7 @7xl:col-span-8">
      <EvalCaseInspector
        evalCase={selectedCase()}
        result={selectedResult()}
        review={selectedReview()}
        onSubmitReview={/* unchanged */}
        onDiagnose={props.onDiagnose}
      />
    </div>
  </div>

  {/* existing <EvalRunLaunchDialog> unchanged */}
</div>
```

6. Run buttons:
   - Keep the existing button classes, including `flex-col … sm:flex-row`.
   - Title span keeps `break-words … sm:truncate`, gains `title={run.id}`, and renders `{run.label ?? shortId(run.id)}`.
   - Keep the `` `v${run.datasetRevision} · ${run.targetId}` `` line.
   - Below it add `<Show when={formatTimestamp(run.completedAt ?? run.createdAt)}>{(stamp) => <time datetime={run.completedAt ?? run.createdAt} class="text-[11px] text-muted-foreground">{stamp()}</time>}</Show>`.
   - In the right cluster, before the percent span, add `<span class="whitespace-nowrap font-mono text-[11px] text-muted-foreground tabular-nums">{`${m().passCount}/${m().totalCases}`}</span>` inside the existing `<Show when={run.metrics}>`.
7. Do not render the literal strings "Selected Run" or "Pass rate" anywhere in this file.

- [ ] **Step 4: Run green**

`npx vitest run tests/ui/eval-lab-core.test.tsx tests/ui/eval-lab.test.tsx tests/ui/eval-format.test.tsx` then `npx eslint src/ui/eval tests/ui`. All pass with no unused-import warnings.

- [ ] **Step 5: Commit**

`feat(ui): unify EvalRunWorkspace master-detail layout and failure-first EvalCaseInspector`

---

### Task 4: Overview, Dataset, Scorer and Compare grids + launch dialog scorer controls

**Files:**
- Modify: `src/ui/eval/eval-overview.tsx:1-17`, `:39-69` (delete local helpers), `:153-166`, `:207-342`
- Modify: `src/ui/eval/eval-dataset-workspace.tsx:300-319`, `:408`
- Modify: `src/ui/eval/eval-scorer-studio.tsx:349-364`, `:434`
- Modify: `src/ui/eval/eval-compare-view.tsx:320`, `:414-415`, `:513`
- Modify: `src/ui/eval/eval-run-launch-dialog.tsx:161-177`, `:215`, `:250-286`
- Test: `tests/ui/eval-lab-core.test.tsx` (`describe("EvalOverview")` at `:1274`, `describe("EvalRunLaunchDialog")` at `:1101`)
- Test: `tests/ui/eval-lab.test.tsx` (`describe("EvalDatasetWorkspace")` `:709`, `describe("EvalScorerStudio")` `:1036`, `describe("EvalCompareView")` `:1546`)

- [ ] **Step 1: Write the failing tests (`tester`)**

**1a. `EvalOverview`** (core file):

```tsx
it("colors scorer bars semantically against the pass threshold and lists the weakest scorers first", () => {
  const summary = (scorerId: string, scorerName: string, passRate: number) => ({
    scorerId, scorerName, kind: "guardrail_compliance" as const,
    passCount: Math.round(passRate * 20), failCount: 20 - Math.round(passRate * 20),
    passRate, averageScore: passRate,
  });
  const metrics: EvalRunMetrics = {
    ...SAMPLE_METRICS,
    byScorer: {
      "sc-perfect": summary("sc-perfect", "Schema Gate", 1),
      "sc-weak": summary("sc-weak", "Tone Rubric", 0.4),
      "sc-edge": summary("sc-edge", "Citation Check", 0.85),
      "sc-mid": summary("sc-mid", "Latency Budget", 0.7),
    },
  };
  const run: EvalRun = { ...SAMPLE_RUNS[0]!, metrics }; // passThreshold 0.85

  const { container } = render(() => (
    <EvalOverview runs={[run]} selectedRun={run} datasets={SAMPLE_DATASETS} />
  ));

  const chart = container.querySelector('svg[role="img"]')!;
  expect(chart.querySelectorAll('rect[fill="var(--success)"]')).toHaveLength(2);
  expect(chart.querySelectorAll('rect[fill="var(--destructive)"]')).toHaveLength(2);
  expect(chart.querySelectorAll('rect[fill^="var(--chart-"]')).toHaveLength(0);

  const text = container.textContent ?? "";
  const positions = ["Tone Rubric", "Latency Budget", "Citation Check", "Schema Gate"].map((label) =>
    text.indexOf(label),
  );
  expect(positions.every((index) => index >= 0)).toBe(true);
  expect([...positions].sort((a, b) => a - b)).toEqual(positions);
});

it("stacks Case Outcomes above a scrollable Recent Runs list inside items-start container-query grids", () => {
  const { container } = render(() => (
    <EvalOverview runs={SAMPLE_RUNS} selectedRun={SAMPLE_RUNS[0]} datasets={SAMPLE_DATASETS} />
  ));

  expect(container.firstElementChild).toHaveClass("@container");
  expect(container.querySelector("[data-eval-overview-kpis]")).toHaveClass(
    "grid-cols-1", "@xl:grid-cols-2", "@4xl:grid-cols-4",
  );

  const grid = container.querySelector<HTMLElement>("[data-eval-overview-grid]")!;
  expect(grid).toHaveClass("grid-cols-1", "items-start", "@4xl:grid-cols-5");
  expect(grid.children).toHaveLength(2);
  expect(grid.children[0]).toHaveClass("@4xl:col-span-3");
  const side = grid.children[1] as HTMLElement;
  expect(side).toHaveClass("@4xl:col-span-2", "flex", "flex-col", "gap-4");

  const sideText = side.textContent ?? "";
  expect(sideText.indexOf("Case Outcomes")).toBeGreaterThanOrEqual(0);
  expect(sideText.indexOf("Case Outcomes")).toBeLessThan(sideText.indexOf("Recent Runs"));
  expect(screen.getByText("Music Baseline v1").closest(".overflow-y-auto")).toHaveClass("max-h-[28rem]");
});

it("shows short ids, pass fractions, and <time> stamps in Recent Runs", () => {
  const RUN_ID = "9b2d5f3a-1c4e-4a6b-8d7f-0e1a2b3c4d5e";
  const unlabeled: EvalRun = { ...SAMPLE_RUNS[1]!, id: RUN_ID, label: undefined };
  render(() => (
    <EvalOverview runs={[SAMPLE_RUNS[0]!, unlabeled]} selectedRun={SAMPLE_RUNS[0]} datasets={SAMPLE_DATASETS} />
  ));

  const title = screen.getByText("9b2d5f3a");
  expect(title).toHaveAttribute("title", RUN_ID);
  const button = title.closest("button") as HTMLElement;
  expect(button).toHaveClass("flex-col", "sm:flex-row");
  expect(button).toHaveTextContent("19/20");
  expect(button.querySelector("time")).toHaveAttribute("datetime", "2026-12-07T12:15:10.000Z");
  expect(screen.getByText("Music Baseline v1").closest("button")).toHaveTextContent("17/20");
});
```

**1b. `EvalRunLaunchDialog`** (core file):

```tsx
it("shows a selected-scorer counter with Select all / Clear in a two-column scrollable grid", async () => {
  const user = userEvent.setup();
  const onLaunch = vi.fn<(request: EvalStartRunRequest) => Promise<void>>(async () => undefined);
  const [scorers, setScorers] = createSignal<EvalScorerSpec[]>([...SAMPLE_SCORERS]);

  render(() => (
    <EvalRunLaunchDialog
      open={true}
      onOpenChange={() => undefined}
      datasets={SAMPLE_DATASETS}
      targets={SAMPLE_TARGETS}
      scorers={scorers()}
      defaultDatasetId="ds-music"
      onLaunch={onLaunch}
    />
  ));

  const dialog = await screen.findByRole("dialog");
  expect(document.querySelector(".max-w-2xl")).not.toBeNull();
  expect(document.querySelector(".max-w-xl")).toBeNull();
  expect(within(dialog).getByText("2 of 3 selected")).toBeInTheDocument();
  expect(dialog.querySelector("[data-eval-launch-scorers]")).toHaveClass(
    "grid", "grid-cols-1", "sm:grid-cols-2", "max-h-64", "overflow-y-auto",
  );

  const selectAll = within(dialog).getByRole("button", { name: "Select all" });
  const clear = within(dialog).getByRole("button", { name: "Clear" });
  expect(selectAll).toHaveAttribute("type", "button");
  expect(clear).toHaveAttribute("type", "button");

  await user.click(selectAll);
  expect(within(dialog).getByText("3 of 3 selected")).toBeInTheDocument();
  expect(within(dialog).getByRole("checkbox", { name: /Latency Budget/i })).toBeChecked();
  expect(onLaunch).not.toHaveBeenCalled();

  await user.click(clear);
  expect(within(dialog).getByText("0 of 3 selected")).toBeInTheDocument();
  expect(within(dialog).getByRole("checkbox", { name: /Guardrail Compliance/i })).not.toBeChecked();
  expect(within(dialog).getByText("Select at least one scorer to launch a run.")).toBeInTheDocument();
  expect(within(dialog).getByRole("button", { name: /launch run/i })).toBeDisabled();

  // Clear is an explicit choice: a props refresh must not re-check defaults.
  setScorers([...SAMPLE_SCORERS]);
  await waitFor(() => {
    expect(within(dialog).getByText("0 of 3 selected")).toBeInTheDocument();
  });

  await user.click(selectAll);
  expect(within(dialog).queryByText("Select at least one scorer to launch a run.")).toBeNull();
  await user.click(within(dialog).getByRole("button", { name: /launch run/i }));
  await waitFor(() => {
    expect(onLaunch).toHaveBeenCalledTimes(1);
  });
  expect((onLaunch.mock.calls[0]?.[0] as EvalStartRunRequest).scorerIds).toEqual([
    "sc-guardrail", "sc-panel", "sc-latency",
  ]);
});
```

**1c. Workspace grids** (`tests/ui/eval-lab.test.tsx`, one test per `describe`):

```tsx
// describe("EvalDatasetWorkspace")
it("uses an items-start container-query grid with a scrollable dataset catalog", async () => {
  const client = createMockEvalClient();
  let dispose!: () => void;
  const lab = createRoot((d) => {
    dispose = d;
    return createEvalLab({ client, initialDatasetId: "ds-music" });
  });
  await lab.refresh();
  const { container } = render(() => <EvalDatasetWorkspace controller={lab} />);

  expect(container.firstElementChild).toHaveClass("@container");
  const grid = container.querySelector<HTMLElement>("[data-eval-dataset-grid]")!;
  expect(grid).toHaveClass("grid-cols-1", "items-start", "@5xl:grid-cols-12");
  expect(grid.className).not.toContain("lg:grid-cols-12");
  const catalog = grid.children[0] as HTMLElement;
  expect(catalog).toHaveClass("@5xl:col-span-4");
  expect(grid.children[1]).toHaveClass("@5xl:col-span-8");
  expect(
    within(catalog).getByText("Music Assistant Guardrails").closest(".overflow-y-auto"),
  ).toHaveClass("max-h-[32rem]");
  dispose();
});

// describe("EvalScorerStudio")
it("uses an items-start container-query grid with a scrollable scorer catalog", async () => {
  const client = createMockEvalClient();
  let dispose!: () => void;
  const lab = createRoot((d) => {
    dispose = d;
    return createEvalLab({ client, initialDatasetId: "ds-music" });
  });
  await lab.refresh();
  const { container } = render(() => <EvalScorerStudio controller={lab} />);

  expect(container.firstElementChild).toHaveClass("@container");
  const grid = container.querySelector<HTMLElement>("[data-eval-scorer-grid]")!;
  expect(grid).toHaveClass("grid-cols-1", "items-start", "@5xl:grid-cols-12");
  expect(grid.className).not.toContain("lg:grid-cols-12");
  const catalog = grid.children[0] as HTMLElement;
  expect(catalog).toHaveClass("@5xl:col-span-4");
  expect(grid.children[1]).toHaveClass("@5xl:col-span-8");
  expect(
    within(catalog).getByText("Guardrail Compliance").closest(".overflow-y-auto"),
  ).toHaveClass("max-h-[32rem]");
  dispose();
});

// describe("EvalCompareView")
it("uses an items-start container-query grid for case comparisons and output diff", async () => {
  const user = userEvent.setup();
  const client = createMockEvalClient();
  let dispose!: () => void;
  const lab = createRoot((d) => {
    dispose = d;
    return createEvalLab({ client, initialDatasetId: "ds-music" });
  });
  await lab.refresh();
  const { container } = render(() => <EvalCompareView controller={lab} />);
  expect(container.firstElementChild).toHaveClass("@container");

  await chooseSelectOption(user, /candidate run/i, "Music Candidate v2", "run-cand");
  await waitFor(() => {
    expect(container.querySelector("[data-eval-compare-grid]")).not.toBeNull();
  });
  const grid = container.querySelector<HTMLElement>("[data-eval-compare-grid]")!;
  expect(grid).toHaveClass("grid-cols-1", "items-start", "@5xl:grid-cols-12");
  expect(grid.className).not.toContain("xl:grid-cols-12");
  expect(grid.children[0]).toHaveClass("@5xl:col-span-5");
  expect(grid.children[1]).toHaveClass("@5xl:col-span-7");
  dispose();
});
```

No existing tests need updating in this task. Verified against the following, which must stay green:
- Core `:1275-1340` (overview metrics, labels, `sm:flex-row`).
- Core `:1824-1930` (stream progress, empty states).
- Core `:2400-2421` (Case Outcomes while another run streams).
- Core `:1773-1822` (single `role="alert"`, `/cancel/i` button).
- Core `:2348-2398` (unchecked scorers persist).

- [ ] **Step 2: Run red**

`npx vitest run tests/ui/eval-lab-core.test.tsx tests/ui/eval-lab.test.tsx`
Expected failures:
- Chart test: `rect[fill="var(--success)"]` count is 0.
- Layout tests: root lacks `@container`; `[data-eval-*-grid]` elements are null.
- Recent Runs test: `getByText("9b2d5f3a")` not found.
- Dialog test: `.max-w-2xl` is null and "2 of 3 selected" not found.

- [ ] **Step 3: Implement (`implementer`)**

**`eval-overview.tsx`**

1. Imports:
   - Delete the local `formatPercent`, `formatMs`, `runStatusVariant`.
   - Import `formatLatency, formatPercent, formatTimestamp, runStatusVariant, shortId` from `"./eval-format.js"`.
   - Replace `formatMs(` with `formatLatency(` at all three call sites.
   - Drop the unused `EvalRunStatus` and `type BadgeProps` imports.
2. `scorerChartData`. First confirm `src/ui/data/bar-chart.tsx:180-210` preserves input order; if it sorts, sort there is out of scope — report it instead.

```ts
return Object.values(m.byScorer)
  .map((summary, index) => ({
    summary, index, rate: Number.isFinite(summary.passRate) ? summary.passRate : 0,
  }))
  .sort((a, b) => a.rate - b.rate || a.index - b.index)
  .map(({ summary, rate }) => ({
    id: summary.scorerId,
    label: summary.scorerName,
    value: rate * 100,
    color: rate >= threshold ? "var(--success)" : "var(--destructive)",
  }));
```

3. Root: `cn("@container flex flex-col gap-4", props.class)`.
4. KPI grid: add `data-eval-overview-kpis`, class `grid grid-cols-1 gap-4 @xl:grid-cols-2 @4xl:grid-cols-4`.
5. Lower section — remove the standalone progress/outcomes block (`:234-259`) and replace the grid (`:262-341`):

```tsx
<div data-eval-overview-grid class="grid grid-cols-1 items-start gap-4 @4xl:grid-cols-5">
  <div class="min-w-0 @4xl:col-span-3">
    {/* existing <Show> BarChart / fallback Card; drop h-full from the fallback */}
  </div>
  <div class="flex min-w-0 flex-col gap-4 @4xl:col-span-2">
    {/* the moved <Show when={isStreamingActive()}> progress / Case Outcomes block, unchanged inside */}
    <Card class="flex flex-col">
      <CardHeader class="p-4 pb-2">
        <CardTitle class="text-sm">Recent Runs</CardTitle>
      </CardHeader>
      <CardContent class="flex max-h-[28rem] flex-col gap-1.5 overflow-y-auto p-4 pt-2">
        {/* existing <For each={props.runs}> */}
      </CardContent>
    </Card>
  </div>
</div>
```

6. Recent run item: same four changes as Task 3 item 6 (short id with `title`, `<time datetime>`, pass-fraction span); keep `flex-col … sm:flex-row` and `break-words`.

**`eval-dataset-workspace.tsx` and `eval-scorer-studio.tsx`**

1. New root: `<div class={cn("@container", props.class)}>`.
2. Inside it, the grid: `<div data-eval-dataset-grid class="grid grid-cols-1 items-start gap-4 @5xl:grid-cols-12">` (scorer studio uses `data-eval-scorer-grid`).
3. Catalog card `lg:col-span-4` → `@5xl:col-span-4`; detail column `lg:col-span-8` → `@5xl:col-span-8` plus `min-w-0`.
4. Catalog `CardContent`: `flex max-h-[32rem] flex-col gap-2 overflow-y-auto p-4 pt-2`.
5. Any dialogs currently rendered as children of the old root move under the new `@container` root as siblings of the grid, so the grid's first two children are catalog and detail.

**`eval-compare-view.tsx`**

1. Root (`:320`): `cn("@container flex flex-col gap-4", props.class)`.
2. Grid (`:414`): add `data-eval-compare-grid`, class `grid grid-cols-1 items-start gap-4 @5xl:grid-cols-12`.
3. Cards: `xl:col-span-5` → `min-w-0 @5xl:col-span-5`; `xl:col-span-7` → `min-w-0 @5xl:col-span-7`.
4. Leave the picker and summary grids untouched.

**`eval-run-launch-dialog.tsx`**

1. `DialogContent` class: `cn("max-w-2xl", props.class)`.
2. Add after `toggleScorer`:

```ts
const selectAllScorers = (): void => {
  initializedForOpen = true;
  setSelectedScorerIds(props.scorers.map((s) => s.id));
};
const clearScorers = (): void => {
  initializedForOpen = true;
  setSelectedScorerIds([]);
};
```

3. Fieldset (`:250-286`). `<legend>` stays the first child. No `role="alert"` on the hint, because existing tests expect a single alert.

```tsx
<fieldset class="flex flex-col gap-2">
  <legend class="text-sm font-medium text-foreground">Scorers</legend>
  <Show when={props.scorers.length > 0} fallback={/* unchanged */}>
    <div class="flex flex-wrap items-center justify-between gap-2">
      <span aria-live="polite" class="text-xs text-muted-foreground tabular-nums">
        {`${selectedScorerIds().length} of ${props.scorers.length} selected`}
      </span>
      <div class="flex items-center gap-1">
        <Button
          type="button" variant="ghost" size="sm"
          disabled={launching() || selectedScorerIds().length === props.scorers.length}
          onClick={selectAllScorers}
        >
          Select all
        </Button>
        <Button
          type="button" variant="ghost" size="sm"
          disabled={launching() || selectedScorerIds().length === 0}
          onClick={clearScorers}
        >
          Clear
        </Button>
      </div>
    </div>
    <div
      data-eval-launch-scorers
      class="grid max-h-64 grid-cols-1 gap-2 overflow-y-auto rounded-lg border border-border bg-muted/30 p-3 sm:grid-cols-2"
    >
      {/* existing <For>; each item wrapper becomes "flex min-w-0 items-center justify-between gap-2" */}
    </div>
    <Show when={selectedScorerIds().length === 0}>
      <p class="text-xs font-medium text-destructive">Select at least one scorer to launch a run.</p>
    </Show>
  </Show>
</fieldset>
```

- [ ] **Step 4: Run green**

`npx vitest run tests/ui/eval-lab-core.test.tsx tests/ui/eval-lab.test.tsx` then `npx eslint src/ui/eval`. All pass.

- [ ] **Step 5: Commit**

`feat(ui): semantic scorer chart, container-query workspace grids, and launch dialog scorer controls`

---

### Task 5: Docs site inline Markdown, wrapping, single `<h1>`, and docs sync

**Files:**
- Modify: `site/src/docs/doc-prose.tsx:60-133` (factory, `renderInlineMarkdown`), add `InlineMarkdown` after `:156`
- Modify: `site/src/docs/doc-page.tsx:4`, `:28-31`
- Modify: `site/src/docs/props-table.tsx:34-38`
- Modify: `site/src/styles.css:11`, `:27`, `:50`, append `.doc-inline` rules
- Modify: `site/src/registry/previews.tsx:934-940`
- Modify: `site/content/eval.md` (after `:134`), `skills/pelen-eval/SKILL.md:146`
- Regenerate: `src/skills/data.ts` via `npm run skills:write`
- Test: `tests/ui/site-docs-ui.test.tsx`, `tests/site/site-docs.test.ts`

**Build prerequisite:** `tests/ui/site-docs-ui.test.tsx` resolves `pelen/ui` from `dist/`. Run `npm run build` before both the red and the green run so `dist/` contains Task 2's `headingLevel`.

- [ ] **Step 1: Write the failing tests (`tester`)**

**1a. `tests/ui/site-docs-ui.test.tsx`** — extend imports:

```tsx
import { DocPage } from "../../site/src/docs/doc-page.js";
import { DocProse, renderInlineMarkdown, renderMarkdown } from "../../site/src/docs/doc-prose.js";
import { PropsTable } from "../../site/src/docs/props-table.js";
```

Add:

```tsx
describe("inline Markdown in docs chrome", () => {
  it("renderInlineMarkdown renders code, emphasis, and allowlisted links without block wrappers and escapes raw HTML", () => {
    const html = renderInlineMarkdown(
      "Evaluation Lab (`pelen/eval`) with **bold**, *em*, [AI](ai.md), [bad](ftp://example.com/x) <script>alert(1)</script>",
    );
    expect(html).toContain("<code>pelen/eval</code>");
    expect(html).toContain("<strong>bold</strong>");
    expect(html).toContain("<em>em</em>");
    expect(html).toMatch(/<a href="[^"]*\/ai">AI<\/a>/);
    expect(html).toContain("<span>bad</span>");
    expect(html).not.toContain("ftp://");
    expect(html).not.toContain("<script>");
    expect(html).toContain("&lt;script&gt;");
    expect(html).not.toMatch(/<p>|<h1/);
    expect(html).not.toContain("`");
  });

  it("DocPage renders inline Markdown in the title and summary with exactly one h1", () => {
    const markdown = [
      "# Evaluation Lab (`pelen/eval`)",
      "",
      "Isomorphic **evaluation** helpers such as `createEvalClient`.",
      "",
      "## Usage",
      "",
      "Body text.",
    ].join("\n");
    const { container } = render(() => <DocPage markdown={markdown} docPath="docs/eval.md" />);

    const h1s = container.querySelectorAll("h1");
    expect(h1s).toHaveLength(1);
    const h1 = h1s[0]!;
    expect(h1.querySelector("code")?.textContent).toBe("pelen/eval");
    expect(h1.textContent).toBe("Evaluation Lab (pelen/eval)");
    expect(h1.querySelector(".doc-inline")).not.toBeNull();

    const summary = screen.getByText(/Isomorphic/).closest(".doc-inline") as HTMLElement;
    expect(summary.querySelector("strong")?.textContent).toBe("evaluation");
    expect(summary.querySelector("code")?.textContent).toBe("createEvalClient");
    expect(summary.textContent).not.toMatch(/[`*]/);
  });

  it("keeps a single h1 when DocPage embeds the EvalLab preview", () => {
    const { container } = render(() => (
      <DocPage markdown={"# Evaluation Lab (`pelen/eval`)\n\nSummary."} docPath="docs/eval.md">
        <DemoEvalLab />
      </DocPage>
    ));
    expect(container.querySelectorAll("h1")).toHaveLength(1);
    expect(
      screen.getByRole("heading", { level: 2, name: "Evaluation Lab · Offline Preview" }),
    ).toBeInTheDocument();
  });

  it("PropsTable empty state renders the build hint as inline code", () => {
    const { container } = render(() => <PropsTable props={[]} interfaceName="SeparatorProps" />);
    expect(screen.getByText("npm run site:build").tagName).toBe("CODE");
    expect(container.textContent).toContain("SeparatorProps only forwards native attributes.");
    expect(container.textContent).not.toContain("`");
  });
});
```

**1b. `tests/site/site-docs.test.ts`** — inside `describe("site docs")`:

```ts
it("wraps docs prose by word, keeps inline code breakable, and styles inline doc code", () => {
  const stylesSource = readFileSync(resolve(repoRoot, "site/src/styles.css"), "utf8");
  expect(stylesSource).toMatch(/\.doc-prose\s*\{[^}]*overflow-wrap:\s*break-word/);
  expect(stylesSource).not.toMatch(/\.doc-prose\s*\{[^}]*overflow-wrap:\s*anywhere/);
  expect(stylesSource).toMatch(/\.doc-prose\s+:not\(pre\)\s*>\s*code\s*\{[^}]*overflow-wrap:\s*anywhere/);
  expect(stylesSource).toMatch(/\.doc-prose\s+th\s*\{[^}]*white-space:\s*nowrap/);
  expect(stylesSource).toMatch(/\.doc-inline\s+code\s*\{[^}]*font-family:\s*var\(--font-mono\)/);
});

it("embeds EvalLab previews at headingLevel 2 and documents headingLevel and smart dataset selection", () => {
  const previews = readFileSync(resolve(repoRoot, "site/src/registry/previews.tsx"), "utf8");
  expect(previews).toMatch(/<EvalLab[^>]*headingLevel=\{2\}/);

  const docPage = readFileSync(resolve(repoRoot, "site/src/docs/doc-page.tsx"), "utf8");
  expect(docPage).toContain("InlineMarkdown");
  expect(docPage).not.toContain("plainInline(");

  for (const path of ["site/content/eval.md", "skills/pelen-eval/SKILL.md"]) {
    const source = readFileSync(resolve(repoRoot, path), "utf8");
    expect(source, path).toContain("headingLevel");
    expect(source, path).toMatch(/first dataset[^.]*has at least one run/i);
  }
});
```

- [ ] **Step 2: Run red**

`npm run build && npx vitest run tests/ui/site-docs-ui.test.tsx tests/site/site-docs.test.ts`
Expected failures:
- `renderInlineMarkdown is not a function`.
- `DocPage` h1 has no `<code>`.
- Embedded preview test finds 2 `<h1>` elements.
- `PropsTable`: `getByText("npm run site:build")` not found.
- Both `site-docs.test.ts` tests fail on the first assertion.

- [ ] **Step 3: Implement (`implementer`)**

**`site/src/docs/doc-prose.tsx`**

1. Extract the `new Marked({...})` construction from `renderMarkdown` unchanged into `function createDocMarked(options?: RenderMarkdownOptions): Marked`. It owns `normalizedPrefix`, `prefix` and a fresh `usedIds` per call.
2. Add:

```tsx
export function renderMarkdown(markdown: string, options?: RenderMarkdownOptions): string {
  return createDocMarked(options).parse(markdown) as string;
}

/** Renders one line of trusted repository Markdown as inline HTML (no block wrappers), with raw HTML escaped and links allowlisted. */
export function renderInlineMarkdown(markdown: string, options?: RenderMarkdownOptions): string {
  return createDocMarked(options).parseInline(markdown) as string;
}

export interface InlineMarkdownProps {
  /** Single-line Markdown source (trusted repo content). */
  markdown: string;
  class?: string;
}

/** Inline Markdown span for titles and summaries (code, emphasis, allowlisted links). */
export function InlineMarkdown(props: InlineMarkdownProps): JSX.Element {
  const html = createMemo(() => renderInlineMarkdown(props.markdown));
  return <span class={cn("doc-inline", props.class)} innerHTML={html()} />;
}
```

3. Keep `plainInline` exported.

**`site/src/docs/doc-page.tsx`** — import `{ DocProse, InlineMarkdown, splitDoc }`:

```tsx
title={<InlineMarkdown markdown={doc().title} />}
description={
  doc().summary ? <InlineMarkdown markdown={doc().summary} class="text-base leading-relaxed" /> : undefined
}
```

**`site/src/docs/props-table.tsx:37`**

```tsx
description={
  <InlineCode
    text={`${props.interfaceName} only forwards native attributes. Run \`npm run site:build\` if you expected a table here.`}
  />
}
```

**`site/src/styles.css`**

- Line 11: `overflow-wrap: anywhere` → `overflow-wrap: break-word`.
- Line 27: append `overflow-wrap: anywhere;` inside the `.doc-prose :not(pre) > code` rule.
- Line 50: append `white-space: nowrap;` inside the `.doc-prose th` rule.
- Append:

```css
.doc-inline code { font-family: var(--font-mono); font-size: 0.85em; border-radius: 0.25rem; background: var(--muted); padding: 0.15em 0.35em; overflow-wrap: anywhere; }
h1 .doc-inline code { font-size: 0.8em; font-weight: 600; letter-spacing: -0.01em; }
.doc-inline a { color: var(--primary); text-decoration: underline; }
```

**`site/src/registry/previews.tsx:934`** — add `headingLevel={2}` to `<EvalLab>` in `DemoEvalLab`. This covers `/eval` and `/components/eval-lab`, which both render `DemoEvalLab`.

**`site/content/eval.md`** — after the code block ending at line 134:

```md
`<EvalLab>` renders its title as an `<h1>` by default. Pass `headingLevel={2}` (or `3`) when you embed the lab under an existing page heading so the page keeps a single `<h1>`. Without `initialDatasetId` or `initialRunId`, the lab opens on the first dataset in catalog order that already has at least one run (falling back to the first dataset), and catalogs with more than one dataset get an **Active dataset** switcher in the header.
```

**`skills/pelen-eval/SKILL.md:146`** — append to the existing `client={client}` composition rule:

```md
Without `initialDatasetId` or `initialRunId`, `<EvalLab />` opens on the first dataset in catalog order that already has at least one run (falling back to the first dataset) and shows an **Active dataset** switcher when the catalog has more than one dataset. Pass `headingLevel={2}` (or `3`) when the lab sits under an existing page `<h1>`.
```

Then run `npm run skills:write` and stage the regenerated `src/skills/data.ts`. `npm run build` fails its `--check` otherwise.

- [ ] **Step 4: Run green**

`npm run build && npx vitest run tests/ui/site-docs-ui.test.tsx tests/site/site-docs.test.ts tests/skills && npx tsc --noEmit -p site/tsconfig.json`
All pass, including the existing `site-docs.test.ts:294-337` assertions on `doc-prose.tsx`, `styles.css`, `eval.md` and `SKILL.md`.

- [ ] **Step 5: Commit**

`feat(site): inline Markdown in doc headers, word-safe prose wrapping, single h1 on EvalLab previews, and eval docs sync`

---

## Final Verification Gate (driver, after Task 5; not a TDD task)

- [ ] `npm run typecheck`
- [ ] `npm run lint`
- [ ] `npm run test`
- [ ] `npm run site:build`
- [ ] `npm run verify:package`
- [ ] Visual check against built `site/dist` per spec §Verification:
  - Viewports `1440×900`, `1280×900`, `1024×900`, `390×844`, in light and dark.
  - Views: `/eval` headline and scorer table; Overview, Runs (initial and failed case), Datasets, Scorers, Compare tabs; Launch Run dialog; `/components/eval-lab`.
  - All 12 doc pages: zero raw Markdown tokens, exactly one `<h1>`, zero console errors, zero horizontal overflow.
- [ ] Confirm the diff stays within the 1,200–1,800 changed-line target (hard limit 5,000) with `git diff --stat main...HEAD`.

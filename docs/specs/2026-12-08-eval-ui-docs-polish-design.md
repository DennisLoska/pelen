# Design Spec: Evaluation Lab UI Polish & Docs Markdown Hygiene

auto-approve: true (trigger: "Work fully autonomously ... full auto mod, do not ask more questions. Once the council has approved it, get it merged and redeployed")

## Purpose & Problem Statement

Auditing a real multi-dataset evaluation deployment (7 datasets, 12 scorers, 20-case completed run) alongside `pelen`'s live documentation site (`/eval` and sibling doc pages) surfaced concrete layout, ergonomics, and Markdown-rendering defects:

1. **Multi-dataset discovery gap:** On mount without an explicit `initialDatasetId`, `EvalLab` always selects `datasets[0]`. When runs exist on another dataset, Overview and Runs open to empty states, and the header only shows a static dataset badge with no switcher.
2. **Misaligned cards on the Runs workspace:** `EvalRunWorkspace` uses two separate grids with mismatched breakpoints and spans (`lg:col-span-4/8` on Row 1 vs `xl:col-span-5/7` on Row 2), creating jagged vertical seams, awkward empty voids below the `Selected Run` card, and squished side-by-side `Input`/`Actual Output` cards inside narrower host containers (such as the docs site's ~1050px content column).
3. **Selection contradiction & scan friction:** `createEvalLab` auto-selects a case ID on run load (highlighting Row 1 in `DataTable`), while `EvalRunWorkspace`'s local `inspectorActive` flag starts `false`, showing `"No case selected"` beside a highlighted row. In addition, long case IDs and latencies (`12360\nms`) wrap poorly, `Scorer Breakdown` buries failing scorers below passing ones, `Scorer Performance` colors 100%-passing bars with arbitrary rainbow palette slots (including coral/red in dark themes), and `EvalRunLaunchDialog` clips large scorer suites without count or Select All / Clear controls.
4. **Stretched sidebar cards:** Two-column workspace grids in `EvalOverview`, `EvalDatasetWorkspace`, `EvalScorerStudio`, and `EvalCompareView` default to `items-stretch`, stretching short catalog cards down into large empty boxes alongside tall tables or charts.
5. **Docs site inline Markdown & table hygiene:** `DocPage` passes raw Markdown title strings directly to `<PageHeader>`, rendering literal backticks in `Evaluation Lab (\`pelen/eval\`)`; `DocPage` strips inline formatting from summaries; `PropsTable` empty state renders literal backticks; `.doc-prose` sets `overflow-wrap: anywhere`, breaking table words mid-syllable (`Determinis-tic (10)`); and `EvalLab` hardcodes `<h1>`, creating duplicate `<h1>` elements when embedded in docs pages.

## Constraints

- **Import boundaries (`AGENTS.md` Rule 2):** `src/ui` imports only `themes`, `chat` (client), `system` (client), `eval` (client), and UI optional peers. `site/` imports only public `pelen/*` specifiers.
- **Backward compatibility:** Existing public `EvalLab*` props remain backward-compatible; new props (`headingLevel`) are additive with existing defaults.
- **No private project references:** Fixtures, tests, docs, and comments use only generic domain names (e.g. Support Triage, Music Assistant).
- **Diff budget:** Target ~1,200–1,800 changed lines total (well under 5,000 lines).

## Approaches Considered

### 1. Runs Workspace Layout (`EvalRunWorkspace`)

| Approach | Summary | Trade-offs |
| --- | --- | --- |
| A: Align two-row grid spans | Keep Row 1 (`Runs` + `Selected Run`) and Row 2 (`Table` + `Inspector`) on matching breakpoints/spans. | Minimal diff, fixes vertical seam only; leaves dead space under `Selected Run` and leaves `Table` + `Inspector` squeezed. |
| B: Left Runs rail, stacked right column | Put `Runs` in a left rail and stack `Selected Run`, `Table`, and `Inspector` on the right. | Aligned seam, but forces vertical scrolling between `Table` and `Inspector` when stepping through cases. |
| **C: Unified two-column master-detail with `@container` queries (Chosen)** | Single `items-start` container-query grid: **Left column** stacks `Runs` (max-height scrollable) and `Case Results` (Selected Run summary, Pin Baseline, status filter chips, sticky-header scrollable `DataTable`). **Right column** holds `EvalCaseInspector` exclusively. Full-width live-progress card renders above the grid only while streaming. | Single clean vertical seam at every width; zero floating dead space; case list stays beside the inspector for fast triage; container breakpoints (`@5xl` 5/7, `@7xl` 4/8) adapt to host container width rather than viewport width. |

**Decision:** Choose **Approach C** (`auto-approved`). Crucially, `@container` is placed on each individual workspace root (`EvalRunWorkspace`, `EvalOverview`, `EvalDatasetWorkspace`, `EvalScorerStudio`, `EvalCompareView`, `EvalCaseInspector`), **never** on `EvalLab`'s root, so fixed-position `ChatLauncher`/`ChatSidebar` positioning is unaffected.

### 2. Docs Inline Markdown Rendering (`DocPage` & `PropsTable`)

| Approach | Summary | Trade-offs |
| --- | --- | --- |
| A: `renderMarkdown(title)` + strip `<p>` | Run full block Markdown and regex-unwrap outer `<p>`. | Fragile; block rules can fire on unusual titles. |
| **B: Dedicated `renderInlineMarkdown` + `<InlineMarkdown>` on shared `Marked` config (Chosen for `DocPage`)** | Factor `createDocMarked()` in `site/src/docs/doc-prose.tsx`, expose `renderInlineMarkdown(markdown)` via `marked.parseInline(...)` with identical HTML-escaping and link-allowlisting, and wrap in `<InlineMarkdown>`. | Full inline support (`code`, `strong`, `em`, `del`, allowlisted links) with zero raw HTML execution. |
| C: Backtick-only `InlineCode` splitter | Split on `` `...` `` only. | Drops bold/links in page summaries; ideal and minimal for `PropsTable`'s empty-state description. |

**Decision:** Choose **Approach B** for `DocPage` (`title` and `description`) and **Approach C** for `PropsTable` empty state (`auto-approved`).

## Detailed Design (`auto-approved`)

### 1. Shared Internal Eval Formatting (`src/ui/eval/eval-format.ts`)
Internal (non-exported) helper module eliminating duplicated formatting logic across `eval-lab.tsx`, `eval-overview.tsx`, `eval-run-workspace.tsx`, and `eval-case-inspector.tsx`:
- `formatPercent(ratio: number | undefined): string`
- `formatLatency(ms: number | undefined): string` — `< 1000` -> `${Math.round(ms)} ms`; `>= 1000` -> `${(ms / 1000).toFixed(1)} s` (single-line, human-readable for real LLM latencies like `4.1 s` / `12.4 s`).
- `runStatusVariant(status: EvalRunStatus): BadgeProps["variant"]`
- `shortId(id: string): string` — shortens UUID-shaped IDs (`^[0-9a-f]{8}-[0-9a-f]{4}-...`) to their 8-character prefix while leaving readable IDs like `run-baseline-v1` untouched.
- `stripSharedPrefix(ids: readonly string[]): (id: string) => string` — strips a common prefix shared by all IDs in a run only when it ends with `:` or `/` and has length `>= 6`, preventing repetitive `dataset-slug:` noise in narrow case tables while keeping full IDs in `title` tooltips.
- `formatTimestamp(iso: string | undefined): string | undefined` — short locale timestamp rendered inside `<time dateTime={iso}>`.

### 2. `EvalLab` & `createEvalLab` (`src/ui/eval/eval-lab.tsx`, `src/ui/eval/create-eval-lab.ts`)
- **Smart default dataset:** Pure `pickDefaultDatasetId(datasets, runs)` returns the first dataset in catalog order that has at least one run in `runs`, else `datasets[0]?.id`. Used on initial internal-controller hydration when neither `initialDatasetId` nor `initialRunId` resolved a dataset. Costs zero extra API calls because initial `refresh()` already fetches `listRuns(undefined)`.
- **Header dataset switcher:** When `datasets().length > 1`, render a compact `<Select>` (`ariaLabel="Active dataset"`, option label `${name} · v${revision}`, description `${caseCount} cases`) in the `EvalLab` header wired to `controller.selectDataset`. Keep the static `<Badge>` when `datasets().length <= 1`.
- **Header run badge:** Display `Run · ${run.label ?? shortId(run.id)}` with full `run.id` in `title`.
- **Semantic heading level:** Add optional prop `headingLevel?: 1 | 2 | 3` (default `1`) to `EvalLabProps`, rendered via `<Dynamic component={...}>`.
- **Failure-first default case selection:** In `createEvalLab.loadRunDetail`, when no valid previous `selectedCaseId` exists, pick the first non-passed result (`status !== "passed"`), falling back to `detail.results[0]?.caseId`.

### 3. `EvalRunWorkspace` (`src/ui/eval/eval-run-workspace.tsx`)
- Wrap root in `@container`.
- Render full-width streaming progress card above the grid only while `isStreaming()`.
- Main workspace grid: `grid grid-cols-1 items-start gap-4 @5xl:grid-cols-12` (left column `@5xl:col-span-5 @7xl:col-span-4`, right column `@5xl:col-span-7 @7xl:col-span-8`).
- **Left column:**
  1. `Runs` card (`CardContent` capped at `max-h-64 overflow-y-auto`): each run button preserves `v${run.datasetRevision} · ${run.targetId}` and adds pass fraction (`18/20`) and `<time dateTime={...}>` when available; unlabelled runs display `shortId(run.id)` with full ID in `title`.
  2. `Case Results` card (shown when a run is selected or `caseResults().length > 0`, otherwise clean `EmptyState`): header shows `"Case Results"`, short run ID badge (full ID in `title`), status badge, `"Pinned Baseline"` badge if pinned, `"Pin as Baseline"` / `"Unpin Baseline"` button, run KPI summary (`18/20 passed · 90.0% · p50 4.1 s`), status filter chips (`All`, `Passed`, `Failed`, `Error`), and a scrollable `max-h-[28rem] overflow-y-auto` `DataTable` with `stickyHeader`.
  - Case column uses `stripSharedPrefix` display label with `line-clamp-2 break-all` and full ID `title`. Score and latency cells use `whitespace-nowrap tabular-nums` and `formatLatency`.
- **Right column:** `<EvalCaseInspector>` directly bound to `selectedCase()`, `selectedResult()`, `selectedReview()` — **remove the local `inspectorActive` flag** so the highlighted table row and inspector are always in sync.

### 4. `EvalCaseInspector` (`src/ui/eval/eval-case-inspector.tsx`)
- Wrap root in `@container`.
- **Case header:** Structured 2-row header:
  - Row 1: truncated case ID (`title` for full ID) + status badge on the left; `shrink-0` `"Diagnose failure"` button on the right (never awkwardly wrapped under tags).
  - Row 2: Score, latency (`formatLatency`), cost (when `> 0` or tokens absent) / token count badge (when tokens present), up to 3 destructive-outline badges naming failed scorers (`+N` overflow), and case tags.
- **Input & Actual Output:** `grid grid-cols-1 gap-4 @3xl:grid-cols-2` with `min-w-0` on both cards so `output.json` scrolls cleanly inside `CodeBlock` and never clips horizontally when the inspector is < 768px wide.
- **Scorer Breakdown:**
  - Stable sort: hard-fail failures -> soft failures -> passed scorers.
  - Header displays summary badges (`N failed` in destructive when > 0, `M passed` in success/secondary).
  - Passed rows use tighter vertical spacing (`p-2.5`) and `line-clamp-2` on reason text while preserving full text in DOM.

### 5. `EvalOverview` (`src/ui/eval/eval-overview.tsx`)
- Wrap root in `@container`.
- KPI grid: `grid grid-cols-1 gap-4 @xl:grid-cols-2 @4xl:grid-cols-4`.
- Lower grid: `grid grid-cols-1 items-start gap-4 @4xl:grid-cols-5`.
  - Left (`@4xl:col-span-3`): `Scorer Performance` `BarChart` with **semantic colors** (`var(--success)` when `passRate >= threshold`, `var(--destructive)` when `< threshold`) and ascending sort by `passRate` (stable) so failing/weakest scorers appear at the top.
  - Right (`@4xl:col-span-2`, flex column gap-4): `Case Outcomes` (or `Active Run Progress` when streaming) card stacked directly above `Recent Runs` (`max-h-[28rem] overflow-y-auto`), balancing the column heights cleanly when a run has many scorers.
- Recent run items display `shortId` for unlabelled runs, pass fraction (`18/20`), and `<time dateTime={...}>` while preserving `flex-col sm:flex-row` and `break-words`.

### 6. Supporting Eval Workspaces & Launch Dialog
- `EvalDatasetWorkspace`, `EvalScorerStudio`, `EvalCompareView`: add `@container` wrapper, `items-start` on two-column grids, `@5xl:grid-cols-12` (left 4 / right 8 on Dataset & Scorer; left 5 / right 7 on Compare), and `max-h-[32rem] overflow-y-auto` on dataset and scorer catalog lists.
- `EvalRunLaunchDialog`: widen to `max-w-2xl`, add Scorers legend bar showing `{selected} of {total} selected` plus ghost `"Select all"` and `"Clear"` buttons (`type="button"`, updating `initializedForOpen = true`), render checkboxes in `grid grid-cols-1 sm:grid-cols-2 gap-2 max-h-64 overflow-y-auto`, and show an inline validation hint when 0 scorers are selected.

### 7. Docs Site (`site/`)
- `site/src/docs/doc-prose.tsx`: extract `createDocMarked(options)` factory; export `renderInlineMarkdown(markdown, options?)` using `marked.parseInline` and `<InlineMarkdown markdown={...} class={...} />` (`<span class={cn("doc-inline", props.class)} innerHTML={...} />`). Keep `plainInline` exported for plain-text consumers.
- `site/src/docs/doc-page.tsx`: render `title={<InlineMarkdown markdown={doc().title} />}` and `description={<InlineMarkdown markdown={doc().summary} class="text-base leading-relaxed" />}`.
- `site/src/docs/props-table.tsx`: render `<InlineCode text={...} />` in the `EmptyState` description so `` `npm run site:build` `` renders as `<code>` instead of raw backticks.
- `site/src/styles.css`:
  - Change `.doc-prose` from `overflow-wrap: anywhere` to `overflow-wrap: break-word` so normal words in narrow table columns (`Deterministic (10)`) never split mid-syllable.
  - Apply `overflow-wrap: anywhere` specifically to `.doc-prose :not(pre) > code` so long inline identifiers wrap cleanly.
  - Add `white-space: nowrap` on `.doc-prose th`.
  - Add `.doc-inline code` pill styling matching `.doc-prose :not(pre) > code` (with balanced sizing inside `h1`).
- `site/src/routes/eval.tsx` & `site/src/registry/previews.tsx`: pass `headingLevel={2}` to `<EvalLab>` previews so `/eval` and `/components/eval-lab` each contain strictly one `<h1>`.
- `site/content/eval.md` & `skills/pelen-eval/SKILL.md`: document `headingLevel` and smart initial dataset selection.

## Data Flow & Edge Cases

- **Streaming launch (`launchRun`):** Clears `selectedCaseId`, so both the table highlight and `EvalCaseInspector` show unselected/empty state consistently until case results arrive or a user clicks a case.
- **Status filter excludes selected case:** Inspector continues showing the currently selected case until the user clicks another row or switches runs.
- **External `controller` prop:** `EvalLab` skips auto-hydration (unchanged), while the header dataset switcher remains functional whenever `controller.datasets().length > 1`.
- **Single-dataset apps:** Header continues showing the compact dataset badge (no redundant single-option dropdown).
- **XSS safety in `renderInlineMarkdown`:** Raw HTML tokens are escaped through the exact same `html()` renderer override as `renderMarkdown`, and link hrefs pass through `resolveDocHref`.

## Verification & Visual Testing Plan

1. **Automated checks:** `npm run typecheck`, `npm run lint`, `npm run test`, `npm run site:build`, `npm run verify:package`.
2. **Unit & UI tests (TDD red-first):**
   - `eval-format.test.ts`: `formatLatency`, `shortId`, `stripSharedPrefix`, `formatPercent`.
   - `eval-lab-core.test.tsx` / `eval-lab.test.tsx`: `pickDefaultDatasetId` (run on dataset #3, first-dataset tie, zero runs), header dataset `<Select>` switching, `headingLevel`, inspector populated on initial mount without extra click, failure-first `selectedCaseId`, failure-first scorer sorting + summary badges, semantic `BarChart` bar colors (`var(--success)` / `var(--destructive)`), launch dialog Select all / Clear / selected counter.
   - `site-docs.test.ts` / `site-docs-ui.test.tsx`: `renderInlineMarkdown` rendering `Evaluation Lab (\`pelen/eval\`)` into `<code>` while escaping `<script>`, `DocPage` H1 rendering `<code>pelen/eval</code>` with zero literal backticks, `PropsTable` empty state rendering `<code>npm run site:build</code>`.
3. **Visual screenshot verification (headless Playwright against built `site/dist`):**
   - Viewports: `1440×900`, `1280×900`, `1024×900`, `390×844` in light and dark themes.
   - Inspect screenshots directly: `/eval` headline & scorer table, `/eval` Overview tab, Runs tab (initial + failed case), Datasets tab, Scorers tab, Compare tab, Launch Run dialog, `/components/eval-lab`, and all 12 doc pages verified for zero raw Markdown tokens, single `<h1>`, zero console errors, and zero horizontal overflow.

## Assumptions

- Derived from user prompt under `auto-approve: true`:
  1. Target repository changes are strictly in `pelen` (library UI components, docs site, tests, skills) — do not modify the external live music app.
  2. Council review uses `codex/gpt-6.1-sol` instead of `gpt-6.2-sol` per explicit user instruction.
  3. After CI passes and council approves, merge the PR and confirm GitHub Pages deployment workflow succeeds.
  4. `var(--success)` is defined across all 18 `pelen/themes` palettes (verified by `Badge` and `ProgressBar` success variants).
  5. `GLOSSARY.md` requires no new glossary terms since no new domain concepts are introduced.

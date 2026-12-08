# `pelen/eval` — Multimodal AI Evaluation Framework & Lab Design

auto-approve: true ("No questions at all. I approve everything. Full auto mode.")

**Date:** 2026-12-07
**Status:** Approved (`auto-approve: true`)
**Risk Tier:** `T3` (escalated from `T2` at Phase 1 intake: new public Entry Points and cross-layer architectural boundaries)
**ADR:** [ADR-0013](../adr/0013-eval-entry-points-and-application-bridge.md)

---

## 1. Purpose & Scope

Add `pelen/eval` (isomorphic client/protocol/math) and `pelen/eval/server` (evaluation engine, database-agnostic stores, deterministic & multimodal LLM/VLM judge scorers, Fetch HTTP/SSE handlers, and AI Curation Copilot tools), plus optional tRPC integration (`pelen/rpc`, `pelen/rpc/server`), general-purpose Design System primitives & Evaluation Lab UI (`pelen/ui`), packaged agent skill (`pelen/skills`), documentation (`site/`), and a live Evaluation Lab with synthesized Music Assistant & Telos baseline datasets in `demo/`.

### In Scope
- **General & Multimodal Evaluation:** Text prompts, intent classification, structured JSON outputs, LLM guardrails (off-topic refusal, prompt injection, prompt exfiltration, anti-over-refusal), captured execution traces, and multimedia evaluation (`image`, `audio`, `video`, `transition`) inspired by Braintrust, Promptfoo, conversational music assistants, and Telos Taste Lab / Film Reviews.
- **Core Entities:** Versioned `EvalDataset` & `EvalCase` (JSON/JSONL import/export + idempotent `EvalIngestionAdapter`), deterministic/code & LLM/VLM judge & multi-judge panel `EvalScorerSpec`, immutable `EvalRun` with live SSE streaming and statistical observability (0–100% pass rate, Wilson 95% CI, latency p50/p95, token/cost totals), `EvalBaseline` pinning & side-by-side `EvalBaselineComparison`, and `EvalHumanReview` + Judge-Human Concordance.
- **Application Bridge Seams:** Database-agnostic `EvalStore` (`memoryEvalStore`, `fileEvalStore`), execution seam `EvalTarget` (`router_prompt`, `structured`, `function`, `http`, `passthrough`), and domain sync seam `EvalIngestionAdapter`.
- **AI Curation Copilot (Meta-Feature):** `createEvalCopilotTools` + `createEvalCopilotAgent` built with `pelen/ai` (`defineTool` / `defineAgent`) so `<EvalLab>` embeds `<ChatSidebar>` to synthesize cases, author scorers, and diagnose failing runs without coupling `eval/server` to `chat/server`.
- **Design System & Evaluation Lab UI:** Five new reusable `pelen/ui` primitives (`MetricCard`, `ProgressBar`, `BarChart`, `VideoPlayer`, `DiffView`/`CompareBar`) plus `<EvalLab>` (`Overview`, `Datasets`, `Scorers`, `Runs`, `Compare`) and `createEvalLab`.
- **Working Baseline Demo:** Synthesized **Music Assistant Prompt & Guardrails** (42 cases, pre-seeded ~85.7% baseline vs ~95.2% candidate) and **Telos Taste Lab & Storyboard Multimodal** (16 cases with zero-network programmatic PNG/WAV/WebM data-URI fixtures) running end-to-end in `demo/` and automated tests.

### Out of Scope
- **Live Tool-Execution / DB-Mutation LLM Integration Tests:** Explicitly excluded per user scope ("scope LLM tests out for now"). Applications that run stateful tool sandboxes separately can still ingest and score their captured `trace` artifacts in `pelen/eval`.
- **Native Media Decoding Binaries (`ffmpeg`, `sharp`):** `pelen/eval/server` remains zero-native-dependency (`openai` is the sole hard dependency). Deterministic media scorers validate structured technical metrics (`lufs`, `truePeakDbfs`, `deadAirSec`, `width`, `height`, `hasTextOverlay`, `durationMs`, `continuityScoreHint`) attached to `EvalArtifact`s by host pipelines or targets.
- **ORM / Database Drivers:** SQLite, Postgres, and Drizzle stay strictly outside `pelen`; host apps implement `EvalStore`.

---

## 2. Architectural Approaches Considered (`auto-approved`)

1. **Approach A — Chat-Centric Engine + ORM Plugins:** Fold evals into `pelen/chat/server` and ship SQLite/Postgres adapters. Rejected: breaks non-chat multimodal pipelines (Telos Taste Lab, standalone classifiers), violates `pelen`'s database-agnostic rule, and leaks chat dependencies to server-only eval users.
2. **Approach B — Stateless Functional Runner Only:** Export pure `runEval()` functions with no `EvalStore`, HTTP/SSE/RPC layer, or UI. Rejected: forces every app to rebuild dataset versioning, live observability, baseline diffs, human review concordance, AI curation, and dashboard UI.
3. **Approach C (Chosen) — Hexagonal Dual Entry Points + Three Narrow Seams:** Add `pelen/eval` (isomorphic, zero imports) and `pelen/eval/server` (imports only `eval`, `ai`, `node:*`), decoupling host apps via `EvalTarget`, `EvalIngestionAdapter`, and `EvalStore`, wiring Copilot through `pelen/ai` `DefinedTool`/`AgentDefinition`, and extending optional `pelen/rpc`, `pelen/rpc/server`, and `pelen/ui`. Mirrors `pelen/system` + `pelen/chat` cleanly and preserves all boundary invariants.

---

## 3. Package Boundaries & Entry Points (`auto-approved`)

`pelen` grows from 11 to **13 Entry Points** (`openai` remains the sole hard runtime dependency; all 8 existing optional peers remain optional):

| Area | Allowed External / Node Imports | Allowed Internal Areas |
| --- | --- | --- |
| `src/eval` (`pelen/eval`) | None (strictly isomorphic) | `eval` only |
| `src/eval/server` (`pelen/eval/server`) | `node:*` | `eval`, `eval/server`, `ai` |
| `src/rpc` (`pelen/rpc`) | `zod`, `@trpc/client`, type-only `@trpc/server` | `rpc`, `chat`, `system`, `eval`, `themes` |
| `src/rpc/server` (`pelen/rpc/server`) | `zod`, `@trpc/server`, `node:*` | `rpc`, `rpc/server`, `chat`, `chat/server`, `ai`, `system`, `system/server`, `eval`, `eval/server` |
| `src/ui` (`pelen/ui`) | `solid-js`, `@kobalte/core`, `clsx`, `tailwind-merge`, `class-variance-authority` | `ui`, `themes`, `chat`, `system`, `eval` (via `../eval/index.js`, externalized to `pelen/eval` by `scripts/build-ui.mjs`) |

Enforced by `tests/boundaries.test.ts` and `scripts/verify-package.mjs` across all 4 consumer fixtures (Bare Server, Server+RPC, React/plain, Solid+TW4).

---

## 4. Module & Interface Design (`auto-approved`)

### 4.1 `pelen/eval` (`src/eval/`)

- **Artifacts (`src/eval/types.ts`):** `EvalModality = "text" | "image" | "audio" | "video" | "transition" | "json" | "trace"`. Discriminated union `EvalArtifact`:
  - `EvalTextArtifact` (`kind: "text"`, `text`)
  - `EvalImageArtifact` (`kind: "image"`, `url`, `alt?`, `width?`, `height?`, `aspectRatio?`, `hasTextOverlay?`)
  - `EvalAudioArtifact` (`kind: "audio"`, `url`, `durationSec?`, `lufs?`, `truePeakDbfs?`, `deadAirSec?`, `sampleRateHz?`)
  - `EvalVideoArtifact` (`kind: "video"`, `url`, `posterUrl?`, `durationSec?`, `width?`, `height?`, `fps?`)
  - `EvalTransitionArtifact` (`kind: "transition"`, `transitionKind`, `durationMs?`, `fromFrame?`, `toFrame?`, `clipUrl?`, `continuityScoreHint?`)
  - `EvalJsonArtifact` (`kind: "json"`, `value`, `schemaName?`)
  - `EvalTraceArtifact` (`kind: "trace"`, `spans: readonly EvalTraceSpan[]`)
- **Domain Models (`src/eval/types.ts`):** `EvalDataset` (with monotonic `revision`, `baselineRunId?`), `EvalCase` (with `externalId?`, `input: EvalCaseInput`, `expected?: EvalCaseExpected`, `tags`, `metadata`), `EvalScorerSpec` (`kind`, `weight`, `threshold`, `hardFail`, `enabled`, `config`), `EvalScorerResult` (including optional `panelVotes`, `panelSpread`, `panelAgreement`), `EvalTargetDescriptor`, `EvalTargetOutput`, `EvalRun`, `EvalRunConfig`, `EvalCaseResult`, `EvalRunMetrics`, `EvalHumanReview`, `EvalConcordanceMetrics`, `EvalBaselineComparison`, `EvalClient`.
- **URL Sanitization (`src/eval/artifact-url.ts`):** `safeArtifactUrl(url, opts)` allows safe relative `/` paths (rejecting `//` and `/\`), `http://`/`https://` without control chars/backslashes, and opted-in base64 raster image/audio/video data URIs; explicitly blocks `javascript:`, `vbscript:`, `data:text/html`, and `data:image/svg+xml`.
- **SSE Protocol & Reducer (`src/eval/protocol.ts`, `src/eval/reducer.ts`):** `EVAL_PROTOCOL_VERSION = 1`, `EVAL_PROTOCOL_HEADER = "x-pelen-eval"`, `EvalEvent` (`eval_run_start`, `case_start`, `scorer_result`, `case_result`, `run_summary`, `run_done`, `run_aborted`, `run_error`), `encodeEvalSSE`, `createEvalSSEParser`, `isEvalEvent`, `initialEvalRunStreamState`, `reduceEvalRun`.
- **Stats, Comparison & Concordance (`src/eval/stats.ts`, `src/eval/compare.ts`):** `wilsonInterval95(passed, total)`, `percentile(values, p)`, `computeRunMetrics(results, scorerSpecs, passThreshold, totalCases?)`, `computeConcordance(results, reviews)` (agreement rate, Cohen's kappa, precision, recall, FP/FN counts), `compareRuns(baseline, candidate, options?)`.
- **JSONL Codec (`src/eval/jsonl.ts`):** `parseEvalDatasetJsonl`, `serializeEvalDatasetJsonl`.
- **Isomorphic Fetch/SSE Client (`src/eval/client.ts`):** `createEvalClient({ baseUrl, fetch?, headers? })` implementing `EvalClient`.

### 4.2 `pelen/eval/server` (`src/eval/server/`)

- **Errors (`src/eval/server/errors.ts`):** `EvalEngineError` (`code`, `status`, `message`) + `sanitizeEvalError` ensuring zero secret/stack/provider-body leakage.
- **Persistence Seam (`src/eval/server/stores/memory.ts`, `src/eval/server/stores/file.ts`):**
  - `EvalStore` interface (datasets, cases, scorers, runs, caseResults, humanReviews).
  - `memoryEvalStore(seed?)` (defensive cloning, in-memory).
  - `fileEvalStore({ dir, maxBytesPerFile? })` (validates IDs against `/^[a-zA-Z0-9_-]{1,128}$/`, path-containment check, atomic temp-file + rename, per-run case results files so large datasets/artifacts do not bloat index reads).
- **Execution Seam (`src/eval/server/targets.ts`):**
  - `EvalTarget` (`descriptor`, `execute(input, ctx)`).
  - Built-in factories: `createRouterPromptTarget`, `createStructuredTarget`, `createFunctionTarget`, `createHttpTarget`, `createPassthroughTarget`.
- **Domain Ingestion Seam (`src/eval/server/ingestion.ts`):**
  - `EvalIngestionAdapter<TSource>` (`id`, `name`, `description?`, `ingest(source, ctx)`) returning `EvalIngestionItem[]` keyed by `externalId` for idempotent upsert into any `EvalDataset`.
  - Built-in helper `createJsonlIngestionAdapter` and `createRecordMapperAdapter`.
- **Scorers (`src/eval/server/scorers/`):**
  - **Deterministic (`deterministic.ts`):** `exact_match`, `contains`, `regex`, `json_schema` (lightweight zero-dep structural JSON Schema subset: `type`, `required`, `properties`, `enum`, `minLength`, `maxLength`, `minimum`, `maximum`, `items`), `json_field_match`, `numeric_range`, `label_match`, `guardrail_compliance`, `latency_budget`, `cost_budget`.
  - **Multimodal Technical (`media.ts`):** `image_technical` (minWidth/minHeight, aspectRatio range, `forbidTextOverlay`), `audio_technical` (LUFS range, maxTruePeakDbfs, maxDeadAirSec, minDurationSec/maxDurationSec), `video_transition` (duration range, fps minimum, allowed `transitionKind`s, min `continuityScoreHint`, `requireFrames`).
  - **LLM & VLM Judges (`llm-judge.ts`):** `escapeUntrustedTag` + `<untrusted_input>`/`<untrusted_output>`/`<untrusted_expected>` prompt wrapping, `createLlmJudgeScorer` (attaches validated image & transition frame `ContentPart`s capped by `maxArtifacts`/`maxArtifactBase64Bytes`, uses `router.completeObject` with pinned route and `fallback: allowFallback ?? false`), and `createJudgePanelScorer` (parallel pinned routes, `mean`/`median` aggregation, `panelSpread` and `panelAgreement`).
  - **Registry (`registry.ts`):** `createDefaultScorerRegistry({ router? })` + custom scorer registration by kind or ID.
- **Engine (`src/eval/server/engine.ts`):**
  - `createEvalEngine(options)` orchestrating dataset versioning (incrementing `revision` on case mutations), immutable run snapshots, bounded worker pool (`concurrency` 1..16, `maxActiveRuns` default 4), per-case timeouts & run `AbortController` (`cancelRun`), deterministic-first scoring with **Hard-Fail Invariant** (any deterministic `hardFail: true` forces `status = "failed"` and `score = 0` regardless of judge scores), live pub/sub event bus with late-subscriber replay (`subscribeRun`), baseline pinning, run comparison, and human review / concordance.
- **HTTP & SSE Handlers (`src/eval/server/http.ts`, `src/eval/server/sse.ts`):**
  - `createEvalHandler({ engine, basePath?, authorize?, maxBodyBytes? })` — Fetch-standard router handling datasets, cases, JSONL import/export, ingestion, scorers, scorer preview, targets, runs, cancel, SSE stream (`GET /runs/:id/stream`), baseline pin, compare, reviews, concordance; sets `cache-control: no-store` on JSON and `x-pelen-eval: 1` on SSE.
  - `createEvalSSEHandler({ engine, authorize? })` — standalone SSE handler for custom routing.
- **AI Curation Copilot (`src/eval/server/copilot.ts`):**
  - `createEvalCopilotTools({ engine, allowPersist?, maxCasesPerCall? })` returning 7 `DefinedTool`s (`eval_list_datasets`, `eval_list_cases`, `eval_draft_cases`, `eval_upsert_cases`, `eval_upsert_scorer`, `eval_inspect_run_failures`, `eval_compare_runs`) using zero-dep `StandardSchemaV1` validators from `pelen/ai`.
  - `createEvalCopilotAgent(options)` returning an `AgentDefinition` with a focused curation system prompt and the 7 tools, directly mountable in `pelen/chat/server`'s `createChatHandler({ agent })` or `createChatEngine({ agent })`.

### 4.3 `pelen/rpc` & `pelen/rpc/server`

- `src/rpc/eval-schemas.ts`: Zod v4 schemas (`satisfies z.ZodType<...>`) with bounded string/array caps for all eval entities, inputs, and events.
- `src/rpc/client.ts`: `trpcEvalClient(client)` implementing `EvalClient` (using `eval.stream` routed over `httpBatchStreamLink` by existing `splitLink`).
- `src/rpc/server/routers/eval.ts`: `createEvalTrpcRouter({ engine, trpc?, authorize? })` with sanitized error mapping and async-generator `stream` procedure.
- `src/rpc/server/router.ts`: add optional `eval` sub-router slot to `PelenRouterSubRouters` and `createPelenRouter`.

### 4.4 `pelen/ui` — Design System Primitives & Evaluation Lab

#### Five General-Purpose Design System Primitives
1. `MetricCard` (`src/ui/data/metric-card.tsx`): KPI value, delta pill with semantic tone, subtitle/CI caption, optional inline `Sparkline`.
2. `ProgressBar` (`src/ui/primitives/progress-bar.tsx`): `@kobalte/core/progress` accessible bar supporting single-value and multi-segment stacked breakdowns (`success`/`destructive`/`warning`/`muted`).
3. `BarChart` (`src/ui/data/bar-chart.tsx`): Accessible responsive SVG horizontal/vertical grouped bar chart using `--chart-0..7`, optional dashed `thresholdLine` (e.g. `85%`), formatted value labels, and keyboard focus.
4. `VideoPlayer` (`src/ui/media/video-player.tsx`): Themed `<video>` player matching `AudioPlayer`, `safeMediaUrl`-validated `src`/`poster`, play/pause, scrub bar, mute, playback rate (`0.5x–2x`), and `±1` frame stepping.
5. `DiffView` & `CompareBar` (`src/ui/data/diff-view.tsx`): Pure line/JSON diff viewer (`split` or `unified`) styled with `--syn-diff-add`/`--syn-diff-del`, plus `CompareBar` signed score delta bar.

#### Evaluation Lab (`src/ui/eval/`)
- `createEvalLab(options)` (`create-eval-lab.ts`): Reactive SolidJS controller over `EvalClient`, managing active tab, datasets, cases, scorers, targets, runs, live SSE streaming (`reduceEvalRun`), selected case, comparison, human reviews, and concordance.
- `<EvalLab>` (`eval-lab.tsx`): Flagship tabbed Evaluation Lab (`Overview`, `Datasets`, `Scorers`, `Runs`, `Compare`) with optional integrated `<ChatSidebar>` + `<ChatLauncher>` when `copilotTransport` is supplied, plus contextual "Curate with AI" / "Diagnose failure" triggers.
- Composable panels: `<EvalOverview>`, `<EvalDatasetWorkspace>`, `<EvalScorerStudio>`, `<EvalRunWorkspace>`, `<EvalRunLaunchDialog>`, `<EvalCaseInspector>`, `<EvalArtifactPreview>`, `<EvalHumanReviewForm>`, `<EvalCompareView>`.

---

## 5. Synthesized Reference Datasets & Demo Integration (`auto-approved`)

In `demo/server/eval/` and `demo/client/pages/evals.tsx` (strictly importing public `pelen/*` specifiers):
1. **Music Assistant Prompt & Guardrails (`music-assistant-v1`, 42 cases):** Playlist lookup & mood curation (12), playback/queue intent classification with structured JSON (10), off-topic refusal (6), prompt injection resilience (5), system prompt exfiltration defense (4), anti-over-refusal benign music queries (5). Includes `music-prompt-v1` (baseline target achieving **85.7% / 36 of 42** with 6 realistic failures) and `music-prompt-v2` (improved candidate target achieving **95.2% / 40 of 42**), plus optional live `pelen/ai` Router target when credentials exist.
2. **Telos Taste Lab & Storyboard Multimodal (`telos-taste-lab-v1`, 16 cases):** B-roll image recipe checks (5), storyboard cut/crossfade transitions with `fromFrame`/`toFrame` (4), narration audio LUFS/peak/dead-air checks (4), video clip pacing & captured `trace` spans (3). Uses programmatically generated zero-network valid PNG, WAV, and WebM/poster data URIs.
3. **AI Curation Copilot:** Mounted at `/api/eval/copilot` using `createChatHandler({ agent: createEvalCopilotAgent({ engine }) })` backed by a live `pelen/ai` Router when configured or a deterministic demo transport when offline, wired into `<EvalLab copilotTransport={...} />` on `/evals`.

---

## 6. Documentation, Skills & Verification (`auto-approved`)

- **Skills:** Add `skills/pelen-eval/SKILL.md`, register `pelen-eval` in `scripts/build-skills.mjs` and `src/skills/index.ts`, update `skills/pelen/SKILL.md` and `skills/pelen-ui/SKILL.md`, and run `npm run skills:write`.
- **Docs Site (`site/`):** Add `site/content/eval.md` and `site/src/routes/eval.tsx`, register `eval` in `scripts/lib/site-docs.mjs` (`DOC_ORDER`), `site/src/app.tsx`, and `site/src/registry/content.ts`; add the 5 DS primitives + `EvalLab` to `site/content/components.json` and live previews in `site/src/registry/previews.tsx`; update `site/content/rpc.md`, `site/content/index.md`, and `AGENTS.md`.
- **Verification:** `npm run typecheck`, `npm run lint`, `npm run test` (Vitest `node` + `dom` + `ui` projects with coverage >= 90% lines / 85% branches on new code), `npm run build`, `npm run verify:package` (all 4 consumer smoke tests + `site:build`), plus demo server/client verification.

---

## 7. Assumptions (Derived under `auto-approve: true`)

1. Node `>=22.13.0` and modern browsers are the target runtimes.
2. `openai` remains the sole hard dependency in `package.json`; no native media libraries or database drivers are added.
3. `src/eval/artifact-url.ts` intentionally duplicates safe URL validation rather than importing `src/chat/` to keep `pelen/eval` zero-import.
4. `eval_upsert_cases` and `eval_upsert_scorer` persist changes in `demo/` by default so users see Copilot-curated items live in the UI, while `allowPersist: false` supports draft-only review workflows.
5. `demo/` operates fully offline without API keys (via deterministic targets + deterministic mock judge/copilot transport) and automatically uses live `pelen/ai` routes when provider env vars are present.

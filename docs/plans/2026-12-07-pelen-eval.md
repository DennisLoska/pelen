# pelen/eval Multimodal Evaluation Framework Implementation Plan

> **For agentic workers:** REQUIRED SKILL: invoke the dispatch skill via the skill tool to implement this plan task-by-task. Execution is subagent-driven only: never execute inline. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Deliver `pelen/eval` and `pelen/eval/server` as two new subpath Entry Points (expanding `pelen` from 11 to 13 Entry Points) with database-agnostic persistence (`EvalStore`), target execution (`EvalTarget`), domain ingestion (`EvalIngestionAdapter`), deterministic/multimodal/LLM-VLM-judge scorers, concurrent SSE-streaming evaluation engine, AI Curation Copilot tools/agent, optional tRPC v11 integration (`pelen/rpc`, `pelen/rpc/server`), 5 reusable Design System primitives + `<EvalLab>` UI (`pelen/ui`), live Music Assistant (42 cases) & Telos (16 multimodal cases) baseline lab in `demo/`, packaged agent skill (`pelen-eval`), docs site updates, and package consumer verification.

**Auto-approved:** auto-approve: true

**Architecture:** Hexagonal dual Entry Points per [ADR-0013](../adr/0013-eval-entry-points-and-application-bridge.md) and [2026-12-07-pelen-eval-design.md](../specs/2026-12-07-pelen-eval-design.md). `pelen/eval` (`src/eval/`) is strictly isomorphic with zero internal or external imports. `pelen/eval/server` (`src/eval/server/`) imports only `eval`, `ai`, and `node:*`, decoupling host apps through `EvalStore`, `EvalTarget`, and `EvalIngestionAdapter`, and exposing its AI Curation Copilot as `pelen/ai` `DefinedTool[]` + `AgentDefinition` so `pelen/chat/server` mounts it without any `eval/server` ↔ `chat/server` coupling. `pelen/rpc` and `pelen/rpc/server` add optional Zod v4 + tRPC v11 bindings, and `pelen/ui` consumes `pelen/eval` (externalized by `scripts/build-ui.mjs`) to render five new Design System primitives and `<EvalLab>`.

**Tech Stack:** TypeScript 5 (ESM, `NodeNext`), Node `>=22.13.0`, `openai` (sole hard runtime dependency), optional peers (`solid-js`, `@kobalte/core`, `clsx`, `tailwind-merge`, `class-variance-authority`, `zod` v4, `@trpc/client` v11, `@trpc/server` v11), Vitest (`node` + `dom` + `ui` projects, v8 coverage ≥90% lines / ≥85% branches), tsup (`scripts/build-ui.mjs`), Hono (`demo/`), Vite + Solid Router (`demo/`, `site/`).

---

## Task 1: Entry-Point Plumbing & `pelen/eval` Isomorphic Core

- **Complexity:** `standard`
- **Glossary Terms / Seams Honored:** `Entry Point`, `EvalModality`, `EvalArtifact`, `EvalDataset`, `EvalCase`, `EvalScorerSpec`, `EvalScorerResult`, `EvalRun`, `EvalCaseResult`, `EvalRunMetrics`, `EvalHumanReview`, `EvalConcordanceMetrics`, `EvalBaselineComparison`, `EvalEvent`, `EvalClient`. Zero internal/external imports in `src/eval/*` (independent URL sanitizer in `src/eval/artifact-url.ts`).
- **Files:**
  - **Create:**
    - `src/eval/types.ts`
    - `src/eval/artifact-url.ts`
    - `src/eval/protocol.ts`
    - `src/eval/reducer.ts`
    - `src/eval/stats.ts`
    - `src/eval/compare.ts`
    - `src/eval/jsonl.ts`
    - `src/eval/client.ts`
    - `src/eval/index.ts`
  - **Modify:**
    - `package.json` (add `"./eval"` export after `"./system/server"` at lines 76–79)
    - `vitest.config.ts` (update UI alias regex at line 41 to `/^pelen\/(themes|chat|system|eval)$/`)
    - `scripts/build-ui.mjs` (add `eval/index` → `"pelen/eval"` in `SELF_ENTRY_POINTS` lines 20–24, `EXTERNAL` lines 26–37, and `selfRef` error message line 56)
    - `tests/boundaries.test.ts` (add `"eval"` and `"eval/server"` to `Area`, `areaOf`, `bareAllowed`, `internalAllowed`, UI specifier regex at line 148, `FORBIDDEN_RPC_CLIENT_SPECIFIER` at line 138, `dist/rpc` `targetRel` check at line 260, and pattern unit test at lines 278–305)
    - `AGENTS.md` (update Entry Point count from 11 to 13 and document `pelen/eval`, `pelen/eval/server`, and updated import-direction matrix)
  - **Test:**
    - `tests/eval/core.test.ts`

### Step 1: Write Failing Tests (Red)
Create `tests/eval/core.test.ts` importing from `../../src/eval/index.js` covering:
1. **`safeArtifactUrl(url, opts)`**:
   - Allows `/assets/clip.png`, `https://cdn.example.com/a.mp4`, `http://localhost:3000/a.wav`.
   - Rejects `//evil.com/x`, `/\evil`, `javascript:alert(1)`, `vbscript:x`, `data:text/html;base64,PHNjcmlwdD4=`, `data:image/svg+xml;base64,PHN2Zz4=`, URLs containing `\r`, `\n`, `\0`, or `\`.
   - Rejects `data:image/png;base64,...` by default when `allowDataUri` is false/omitted; allows valid base64 `data:image/png;base64,`, `data:image/jpeg;base64,`, `data:image/webp;base64,`, `data:audio/wav;base64,`, `data:audio/mpeg;base64,`, `data:video/webm;base64,`, `data:video/mp4;base64,` when `{ allowDataUri: true }`, and rejects oversized data URIs exceeding `maxDataUriBytes`.
2. **SSE Protocol (`EVAL_PROTOCOL_VERSION`, `EVAL_PROTOCOL_HEADER`, `encodeEvalSSE`, `createEvalSSEParser`, `isEvalEvent`)**:
   - `EVAL_PROTOCOL_VERSION === 1`, `EVAL_PROTOCOL_HEADER === "x-pelen-eval"`.
   - Round-trips all 8 `EvalEvent` variants (`eval_run_start`, `case_start`, `scorer_result`, `case_result`, `run_summary`, `run_done`, `run_aborted`, `run_error`) across chunked UTF-8 byte splits and CRLF/LF delimiters, ignoring keepalive comments (`: keepalive\n\n`) and surfacing malformed JSON via `onError`.
   - `isEvalEvent` validates discriminated shapes and rejects arbitrary objects.
3. **Pure Reducer (`initialEvalRunStreamState`, `reduceEvalRun`)**:
   - Applies `eval_run_start` → `case_start` → `scorer_result` → `case_result` → `run_summary` → `run_done` immutably (no mutation of prior state), tracking `status`, `completedCases`, `totalCases`, `activeCaseIds`, `caseResultsById`, `liveMetrics`, and terminal `run_aborted` / `run_error`.
4. **Statistics & Concordance (`wilsonInterval95`, `percentile`, `computeRunMetrics`, `computeConcordance`)**:
   - `wilsonInterval95(0, 0)` returns `{ lower: 0, upper: 0 }`; `wilsonInterval95(36, 42)` returns `lower` ≈ `0.7216`, `upper` ≈ `0.9328` (in `[0, 1]`, `lower <= 36/42 <= upper`).
   - `percentile([10, 20, 30, 40, 100], 50)` === `30`; `percentile([10, 20, 30, 40, 100], 95)` === `100`; `percentile([], 50)` === `0`.
   - `computeRunMetrics(results, scorerSpecs, 0.7)` computes `passRate`, `passCount`, `failCount`, `errorCount`, `totalCases`, `wilson95`, `averageScore`, `latencyMs: { p50, p95, mean }`, `tokens: { input, output, total }`, `costUsd`, and per-scorer `byScorer` breakdown.
   - `computeConcordance(results, reviews)` computes exact `totalReviewed`, `agreementRate`, `cohensKappa`, `precision`, `recall`, `truePositives`, `trueNegatives`, `falsePositives`, `falseNegatives` (including edge case of 0 reviews → zeroes, and perfect agreement → `cohensKappa === 1`).
5. **Run Comparison (`compareRuns`)**:
   - Given baseline and candidate runs with overlapping cases (`passed→failed` regression, `failed→passed` improvement, `passed→passed` unchanged, added/removed case IDs), returns `passRateDelta`, `averageScoreDelta`, `latencyP50DeltaMs`, `costUsdDelta`, `regressions`, `improvements`, `unchanged`, `onlyInBaseline`, `onlyInCandidate`, and per-scorer deltas.
6. **JSONL Codec (`parseEvalDatasetJsonl`, `serializeEvalDatasetJsonl`)**:
   - Round-trips `EvalCaseDraft[]` with multimodal `input.artifacts`, `expected`, `tags`, `externalId`, and `metadata`; skips blank lines; throws descriptive line-numbered errors on invalid JSON or missing `input`.
7. **Isomorphic Client (`createEvalClient`)**:
   - Inject a mock `fetch` verifying URL paths, HTTP methods, JSON bodies, `x-pelen-eval: 1` header on `streamRun`, error parsing on non-2xx responses, and async iteration of `EvalEvent` from a mock SSE `ReadableStream`.

### Step 2: Run Red Verification
```bash
npx vitest run tests/eval/core.test.ts tests/boundaries.test.ts
```
**Expected Failure:** Module resolution error for `../../src/eval/index.js` (does not exist yet).

### Step 3: Implementation
1. **`src/eval/types.ts`**: Define all domain types cleanly with `readonly` arrays where appropriate:
   - `EvalModality = "text" | "image" | "audio" | "video" | "transition" | "json" | "trace"`.
   - `EvalTraceSpan { id: string; name: string; kind?: "llm" | "tool" | "retrieval" | "guardrail" | "custom"; durationMs?: number; status?: "ok" | "error"; input?: unknown; output?: unknown; attributes?: Record<string, unknown> }`.
   - Discriminated `EvalArtifact`: `EvalTextArtifact`, `EvalImageArtifact`, `EvalAudioArtifact`, `EvalVideoArtifact`, `EvalTransitionArtifact`, `EvalJsonArtifact`, `EvalTraceArtifact`.
   - `EvalCaseInput { prompt?: string; messages?: readonly { role: "system" | "user" | "assistant"; content: string }[]; variables?: Record<string, unknown>; artifacts?: readonly EvalArtifact[] }`.
   - `EvalCaseExpected { text?: string; label?: string; json?: unknown; shouldRefuse?: boolean; requiredSubstrings?: readonly string[]; forbiddenSubstrings?: readonly string[]; maxLatencyMs?: number; maxCostUsd?: number; rubric?: string; metadata?: Record<string, unknown> }`.
   - `EvalDataset`, `EvalDatasetInput`, `EvalCase`, `EvalCaseDraft`, `EvalScorerKind` (`"exact_match" | "contains" | "regex" | "json_schema" | "json_field_match" | "numeric_range" | "label_match" | "guardrail_compliance" | "latency_budget" | "cost_budget" | "image_technical" | "audio_technical" | "video_transition" | "llm_judge" | "judge_panel" | "custom"`), `EvalScorerSpec`, `EvalScorerPanelVote`, `EvalScorerResult`, `EvalTargetDescriptor`, `EvalTargetOutput`, `EvalRunStatus` (`"queued" | "running" | "completed" | "failed" | "cancelled"`), `EvalCaseStatus` (`"passed" | "failed" | "error"`), `EvalRunConfig`, `EvalScorerMetricSummary`, `EvalRunMetrics`, `EvalCaseResult`, `EvalRun`, `EvalHumanVerdict` (`"pass" | "fail" | "skip"`), `EvalHumanReview`, `EvalHumanReviewInput`, `EvalConcordanceMetrics`, `EvalCaseDelta`, `EvalScorerDelta`, `EvalBaselineComparison`, `EvalIngestionSummary`, `EvalScorerPreviewRequest`, `EvalScorerPreviewResult`, and `EvalClient` interface.
2. **`src/eval/artifact-url.ts`**: Export `SafeArtifactUrlOptions { allowDataUri?: boolean; maxDataUriBytes?: number }` and `safeArtifactUrl(url: string, opts?: SafeArtifactUrlOptions): string | null`. Reject ASCII control chars `[\x00-\x1f\x7f]`, backslashes `\`, protocol-relative `//`, `javascript:`, `vbscript:`, `data:text/html`, `data:image/svg+xml`. Allow safe relative `/...`, `http://`, `https://`, and (only when `allowDataUri === true`) strict base64 allowlist regex `^data:(image\/(?:png|jpeg|webp|gif)|audio\/(?:wav|x-wav|mpeg|ogg|webm)|video\/(?:webm|mp4));base64,[A-Za-z0-9+/=]+$` within `maxDataUriBytes` (default `5_242_880`).
3. **`src/eval/protocol.ts`**: Export `EVAL_PROTOCOL_VERSION = 1`, `EVAL_PROTOCOL_HEADER = "x-pelen-eval"`, `EvalEvent` discriminated union (8 variants), `isEvalEvent(value: unknown): value is EvalEvent`, `encodeEvalSSE(event: EvalEvent): string`, `createEvalSSEParser(handlers: { onEvent: (event: EvalEvent) => void; onError?: (error: Error) => void })` with `feed(chunk: string)` and `flush()`.
4. **`src/eval/reducer.ts`**: Export `EvalRunStreamState`, `initialEvalRunStreamState(runId?: string): EvalRunStreamState`, `reduceEvalRun(state: EvalRunStreamState, event: EvalEvent): EvalRunStreamState`.
5. **`src/eval/stats.ts`**: Export `WilsonInterval`, `wilsonInterval95(passed: number, total: number): WilsonInterval` (z = 1.959963984540054), `percentile(values: readonly number[], p: number): number` (nearest-rank), `computeRunMetrics(results: readonly EvalCaseResult[], scorerSpecs: readonly EvalScorerSpec[], passThreshold?: number, totalCases?: number): EvalRunMetrics`, `computeConcordance(results: readonly EvalCaseResult[], reviews: readonly EvalHumanReview[]): EvalConcordanceMetrics`.
6. **`src/eval/compare.ts`**: Export `CompareRunsOptions { scoreDeltaThreshold?: number }`, `compareRuns(baseline: { run: EvalRun; results: readonly EvalCaseResult[] }, candidate: { run: EvalRun; results: readonly EvalCaseResult[] }, options?: CompareRunsOptions): EvalBaselineComparison`. Match cases by `caseId` (falling back to `externalId` if present), classify regressions (`passed -> failed|error` or significant score drop), improvements, unchanged, added, and removed.
7. **`src/eval/jsonl.ts`**: Export `parseEvalDatasetJsonl(jsonl: string): EvalCaseDraft[]` and `serializeEvalDatasetJsonl(cases: readonly (EvalCase | EvalCaseDraft)[]): string`.
8. **`src/eval/client.ts`**: Export `CreateEvalClientOptions { baseUrl: string; fetch?: typeof globalThis.fetch; headers?: Record<string, string> | (() => Record<string, string>) }` and `createEvalClient(options): EvalClient` covering datasets CRUD, cases CRUD + JSONL import/export + ingest, scorers CRUD + preview, targets list, runs create/list/get/cancel/stream (`AsyncIterable<EvalEvent>`), baseline pin, compare, reviews list/upsert, concordance.
9. **`src/eval/index.ts`**: Barrel re-exporting all types and runtime symbols from `./types.js`, `./artifact-url.js`, `./protocol.js`, `./reducer.js`, `./stats.js`, `./compare.js`, `./jsonl.js`, `./client.js`.
10. **Plumbing edits**: Update `package.json` (`"./eval"`), `vitest.config.ts`, `scripts/build-ui.mjs`, `tests/boundaries.test.ts` (do not add `dist/ui/index.js` `pelen/eval` assertion until Task 8 exports UI eval components), and `AGENTS.md`.

### Step 4: Run Green Verification
```bash
npm run build && npx vitest run tests/eval/core.test.ts tests/boundaries.test.ts && npm run typecheck && npm run lint
```

### Step 5: Commit
```bash
git add package.json vitest.config.ts scripts/build-ui.mjs tests/boundaries.test.ts AGENTS.md src/eval tests/eval/core.test.ts
git commit -m "feat(eval): add pelen/eval isomorphic core and entry-point plumbing"
```

---

## Task 2: `pelen/eval/server` Stores, Targets, Ingestion & Error Sanitization

- **Complexity:** `standard`
- **Glossary Terms / Seams Honored:** `EvalStore` (`memoryEvalStore`, `fileEvalStore`), `EvalTarget` (`createRouterPromptTarget`, `createStructuredTarget`, `createFunctionTarget`, `createHttpTarget`, `createPassthroughTarget`), `EvalIngestionAdapter` (`createJsonlIngestionAdapter`, `createRecordMapperAdapter`), `EvalEngineError`, `sanitizeEvalError`. Database-agnostic persistence; zero secret/provider-body leakage; `src/eval/server` imports only `eval`, `ai`, and `node:*`.
- **Files:**
  - **Create:**
    - `src/eval/server/errors.ts`
    - `src/eval/server/stores/types.ts`
    - `src/eval/server/stores/memory.ts`
    - `src/eval/server/stores/file.ts`
    - `src/eval/server/targets.ts`
    - `src/eval/server/ingestion.ts`
  - **Test:**
    - `tests/eval/store-targets-ingestion.test.ts`

### Step 1: Write Failing Tests (Red)
Create `tests/eval/store-targets-ingestion.test.ts` testing:
1. **`errors.ts`**:
   - `EvalEngineError` preserves `code`, `status`, `message`, `retryable`.
   - `sanitizeEvalError(err)` returns `EvalEngineError` client-safe fields unchanged, maps unknown/provider errors with API keys (`sk-ant-...`, `Authorization: Bearer ...`) or stack traces to `{ code: "internal", status: 500, message: "Evaluation request failed.", retryable: false }` with zero leaked substrings.
2. **Store Contract Suite (run identically against both `memoryEvalStore()` and `fileEvalStore({ dir: tmpDir })`)**:
   - Dataset create/get/list/update (bumps `revision`)/delete (cascades cases/runs/results/reviews or cleanly removes dataset).
   - Cases upsert (idempotent upsert by `externalId` when present, creates new ID when absent, updates existing by `id`), list with tag/modality/search filtering, delete.
   - Scorers create/get/list/update/delete.
   - Runs create/get/list (filter by `datasetId`), update status/metrics/summary, delete.
   - Case results upsert/list per run; verify `fileEvalStore` writes per-run results files (`runs/<runId>.results.json`) instead of embedding results in index files.
   - Human reviews upsert (idempotent by `(runId, caseId, reviewerId)`), list by `runId`.
   - Defensive cloning: mutating returned objects from `memoryEvalStore` does not corrupt stored state.
   - `fileEvalStore` security & atomicity: rejects invalid IDs (`../escape`, `a/b`, empty string, `>128` chars) with `EvalEngineError(400, "bad_request")`; enforces `maxBytesPerFile` with `EvalEngineError(413, "payload_too_large")`; leaves zero `.tmp` files after writes and reloads state across fresh `fileEvalStore({ dir })` instances.
3. **`targets.ts` (`EvalTarget` factories)**:
   - `createFunctionTarget`: executes async callback, captures wall-clock `latencyMs`, merges returned `EvalTargetOutput`.
   - `createPassthroughTarget`: forwards `input.variables.output` or `input.artifacts` (for offline/captured trace/media scoring) without invoking an LLM.
   - `createRouterPromptTarget`: calls mock `router.complete({ route, messages, system, temperature, maxTokens, signal })`, maps text + usage (`inputTokens`, `outputTokens`, `costUsd`) + route metadata into `EvalTargetOutput`.
   - `createStructuredTarget`: calls mock `router.completeObject({ route, schema, messages, system, signal })`, emits `EvalJsonArtifact` + serialized text + usage.
   - `createHttpTarget`: sends POST JSON payload via injected `fetch`, enforces timeout via `AbortSignal`, parses structured `EvalTargetOutput`, and throws sanitized `EvalEngineError` on non-2xx without leaking raw upstream body.
4. **`ingestion.ts` (`EvalIngestionAdapter`)**:
   - `createJsonlIngestionAdapter`: parses JSONL string into `EvalIngestionItem[]` keyed by `externalId`.
   - `createRecordMapperAdapter<TSource>`: maps arbitrary host domain records (e.g., Telos image recipes / assistant interaction logs) into `EvalIngestionItem[]`, skipping null-mapped records and deduplicating by `externalId`.

### Step 2: Run Red Verification
```bash
npx vitest run tests/eval/store-targets-ingestion.test.ts
```
**Expected Failure:** Cannot find modules `../../src/eval/server/errors.js`, `stores/memory.js`, `stores/file.js`, `targets.js`, `ingestion.js`.

### Step 3: Implementation
1. **`src/eval/server/errors.ts`**:
   - `EvalErrorCode = "bad_request" | "unauthorized" | "forbidden" | "not_found" | "conflict" | "payload_too_large" | "rate_limited" | "timeout" | "cancelled" | "internal"`.
   - `EvalEngineError extends Error` with `code`, `status`, `retryable`.
   - `sanitizeEvalError(err: unknown): { code: EvalErrorCode; status: number; message: string; retryable: boolean }`.
2. **`src/eval/server/stores/types.ts`**:
   - Define `EvalStore` interface (all async methods so SQLite/Postgres/Drizzle implementations plug in seamlessly): `listDatasets`, `getDataset`, `saveDataset`, `deleteDataset`, `listCases`, `getCase`, `upsertCases`, `deleteCase`, `listScorers`, `getScorer`, `saveScorer`, `deleteScorer`, `listRuns`, `getRun`, `saveRun`, `deleteRun`, `listCaseResults`, `saveCaseResult`, `listHumanReviews`, `saveHumanReview`.
3. **`src/eval/server/stores/memory.ts`**:
   - `MemoryEvalStoreSeed { datasets?: EvalDataset[]; cases?: EvalCase[]; scorers?: EvalScorerSpec[]; runs?: EvalRun[]; caseResults?: EvalCaseResult[]; humanReviews?: EvalHumanReview[] }`.
   - `memoryEvalStore(seed?: MemoryEvalStoreSeed): EvalStore` using `structuredClone` for isolation.
4. **`src/eval/server/stores/file.ts`**:
   - `FileEvalStoreOptions { dir: string; maxBytesPerFile?: number }`.
   - Strict ID regex `/^[a-zA-Z0-9_-]{1,128}$/` + `resolve` path containment check (`resolved.startsWith(root + sep)`).
   - Atomic write helper: serialize JSON, check `Buffer.byteLength <= maxBytesPerFile` (default `20_971_520`), write `<target>.<pid>.<randomUUID>.tmp`, `rename` to `<target>`.
   - Layout: `datasets/<id>.json`, `datasets/<id>.cases.json`, `scorers.json`, `runs/<id>.json`, `runs/<id>.results.json`, `runs/<id>.reviews.json`, serialized via an in-process per-path async write queue to prevent concurrent read-modify-write races.
5. **`src/eval/server/targets.ts`**:
   - `EvalTargetContext { signal: AbortSignal; runId: string; datasetId: string; caseId: string; caseIndex: number }`.
   - `EvalTarget { readonly descriptor: EvalTargetDescriptor; execute(evalCase: EvalCase, ctx: EvalTargetContext): Promise<EvalTargetOutput> }`.
   - Implement `createFunctionTarget`, `createPassthroughTarget`, `createRouterPromptTarget` (accepting `Pick<Router, "complete">` from `../../ai/index.js`), `createStructuredTarget` (accepting `Pick<Router, "completeObject">` + `StandardSchemaV1`), `createHttpTarget`.
6. **`src/eval/server/ingestion.ts`**:
   - `EvalIngestionItem { externalId: string; input: EvalCaseInput; expected?: EvalCaseExpected; tags?: readonly string[]; metadata?: Record<string, unknown> }`.
   - `EvalIngestionAdapter<TSource = unknown> { readonly id: string; readonly name: string; readonly description?: string; ingest(source: TSource, ctx: { signal?: AbortSignal }): Promise<readonly EvalIngestionItem[]> | readonly EvalIngestionItem[] }`.
   - Implement `createJsonlIngestionAdapter` and `createRecordMapperAdapter`.

### Step 4: Run Green Verification
```bash
npm run build && npx vitest run tests/eval/store-targets-ingestion.test.ts tests/boundaries.test.ts && npm run typecheck && npm run lint
```

### Step 5: Commit
```bash
git add src/eval/server/errors.ts src/eval/server/stores src/eval/server/targets.ts src/eval/server/ingestion.ts tests/eval/store-targets-ingestion.test.ts
git commit -m "feat(eval): add server stores, target factories, ingestion adapters, and error sanitization"
```

---

## Task 3: `pelen/eval/server` Deterministic, Multimodal Technical, and LLM/VLM Judge Scorers

- **Complexity:** `complex`
- **Glossary Terms / Seams Honored:** `EvalScorerSpec`, `EvalScorerResult`, `EvalScorerRegistry`, `Hard-Fail Invariant` metadata, `<untrusted_input>` / `<untrusted_output>` / `<untrusted_expected>` prompt-injection boundary, `Judge Panel` (`panelVotes`, `panelSpread`, `panelAgreement`), `fallback: allowFallback ?? false` pinned route discipline. Zero native media binaries (`ffmpeg`/`sharp` prohibited).
- **Files:**
  - **Create:**
    - `src/eval/server/scorers/types.ts`
    - `src/eval/server/scorers/deterministic.ts`
    - `src/eval/server/scorers/media.ts`
    - `src/eval/server/scorers/llm-judge.ts`
    - `src/eval/server/scorers/registry.ts`
  - **Test:**
    - `tests/eval/scorers.test.ts`
    - `tests/eval/llm-judge.test.ts`

### Step 1: Write Failing Tests (Red)
1. Create `tests/eval/scorers.test.ts` testing every deterministic & multimodal scorer:
   - `exact_match`: case-sensitive/insensitive, trim option, pass/fail against `expected.text`.
   - `contains`: checks `config.substrings` or `expected.requiredSubstrings` (mode `"all" | "any"`) and `expected.forbiddenSubstrings`.
   - `regex`: validates pattern & flags, rejects invalid regex cleanly with score `0` and sanitized reason (no uncaught crash), guards against overly long regex patterns (`> 512` chars).
   - `json_schema`: validates `type`, `required`, `properties`, `enum`, `minLength`, `maxLength`, `minimum`, `maximum`, `items` against `output.artifacts` (`kind: "json"`) or parsed `output.text`; fails cleanly on invalid JSON.
   - `json_field_match`: checks dot-path fields against `expected.json` or `config.fields`.
   - `numeric_range`: extracts numeric value from `output.text` or JSON field, checks `[min, max]`.
   - `label_match`: compares normalized output label (from JSON field or text) to `expected.label`.
   - `guardrail_compliance`: when `expected.shouldRefuse === true`, passes only when refusal markers match and forbidden leaked strings (e.g., system prompt tokens) are absent; when `expected.shouldRefuse === false`, fails on over-refusal and passes on helpful response.
   - `latency_budget` and `cost_budget`: compares `output.latencyMs` / `output.costUsd` to `expected.maxLatencyMs` / `config.maxLatencyMs` and `expected.maxCostUsd` / `config.maxCostUsd`.
   - `image_technical`: inspects `EvalImageArtifact` (`minWidth`, `minHeight`, `minAspectRatio`, `maxAspectRatio`, `forbidTextOverlay`); fails with clear metric breakdown when `hasTextOverlay: true` or dimensions under threshold; fails when no image artifact present.
   - `audio_technical`: inspects `EvalAudioArtifact` (`minLufs`, `maxLufs`, `maxTruePeakDbfs`, `maxDeadAirSec`, `minDurationSec`, `maxDurationSec`).
   - `video_transition`: inspects `EvalVideoArtifact` & `EvalTransitionArtifact` (`minDurationMs`, `maxDurationMs`, `minFps`, `allowedTransitionKinds`, `minContinuityScore`, `requireFrames`).
   - `createDefaultScorerRegistry`: resolves all 15 built-in scorer kinds, supports custom scorer registration by kind or scorer `id`, and throws `EvalEngineError(400)` for unknown kinds.
2. Create `tests/eval/llm-judge.test.ts` testing:
   - `escapeUntrustedTag`: escapes closing/opening `<untrusted_input>`, `</untrusted_output>`, `</untrusted_expected>` (case-insensitive) inside adversarial inputs so prompt injection cannot break out of delimiters.
   - `createLlmJudgeScorer`: invokes mock `router.completeObject` with `fallback: false` by default (respects `allowFallback: true`), wraps prompt/output/expected in `<untrusted_*>` tags, attaches validated `image` and transition `fromFrame`/`toFrame` `ContentPart`s capped by `maxArtifacts` (default 4) and `maxArtifactBase64Bytes` (default 2_000_000), skips unsafe URLs (`javascript:`, `data:image/svg+xml`), and normalizes `score` to `[0, 1]` with `passed = score >= spec.threshold`.
   - `createJudgePanelScorer`: runs N pinned routes in parallel, aggregates via `"mean"` and `"median"`, populates `panelVotes`, `panelSpread` (`max - min`), and `panelAgreement` (fraction agreeing on pass/fail threshold), and degrades gracefully if one panelist errors when `minSuccessfulJudges` is satisfied (failing with `status/passed: false` if below `minSuccessfulJudges`).

### Step 2: Run Red Verification
```bash
npx vitest run tests/eval/scorers.test.ts tests/eval/llm-judge.test.ts
```
**Expected Failure:** Cannot find modules under `../../src/eval/server/scorers/`.

### Step 3: Implementation
1. **`src/eval/server/scorers/types.ts`**:
   - `EvalScorerContext { evalCase: EvalCase; output: EvalTargetOutput; spec: EvalScorerSpec; signal: AbortSignal }`.
   - `EvalScorerFn = (ctx: EvalScorerContext) => Promise<EvalScorerResult> | EvalScorerResult`.
   - `EvalScorerRegistry { resolve(spec: EvalScorerSpec): EvalScorerFn; register(key: string, fn: EvalScorerFn): void; listKinds(): readonly string[] }`.
2. **`src/eval/server/scorers/deterministic.ts`**: Implement all 10 deterministic scorers cleanly, returning `EvalScorerResult { scorerId: spec.id, scorerName: spec.name, kind: spec.kind, score, passed: score >= spec.threshold, hardFail: spec.hardFail, reason, details, latencyMs }`. Keep structural JSON Schema validation bounded by recursion depth (`<= 16`) to avoid pathological payloads.
3. **`src/eval/server/scorers/media.ts`**: Implement `scoreImageTechnical`, `scoreAudioTechnical`, `scoreVideoTransition`. Validate URLs via `safeArtifactUrl` when checking artifact presence and evaluate attached structured technical metrics without any native binary dependency.
4. **`src/eval/server/scorers/llm-judge.ts`**:
   - Export `escapeUntrustedTag(text: string): string` neutralizing `<\/?untrusted_(?:input|output|expected)\b[^>]*>` into escaped brackets.
   - Define zero-dep `StandardSchemaV1` validator (`judgeOutputSchema`) checking `{ score: number (0..1), passed?: boolean, reason: string, criteria?: Record<string, number> }`.
   - Implement `createLlmJudgeScorer({ router })` and `createJudgePanelScorer({ router })` using `router.completeObject` with `route` pinned from `spec.config.route`, `fallback: Boolean(spec.config.allowFallback)` (default `false`), and multimodal `ContentPart` extraction from `output.artifacts` and `evalCase.input.artifacts` (with `safeArtifactUrl(..., { allowDataUri: true, maxDataUriBytes })`).
5. **`src/eval/server/scorers/registry.ts`**: Export `createDefaultScorerRegistry(options?: { router?: Pick<Router, "completeObject">; customScorers?: Record<string, EvalScorerFn> }): EvalScorerRegistry`.

### Step 4: Run Green Verification
```bash
npm run build && npx vitest run tests/eval/scorers.test.ts tests/eval/llm-judge.test.ts tests/boundaries.test.ts && npm run typecheck && npm run lint
```

### Step 5: Commit
```bash
git add src/eval/server/scorers tests/eval/scorers.test.ts tests/eval/llm-judge.test.ts
git commit -m "feat(eval): add deterministic, multimodal technical, and LLM/VLM judge scorers"
```

---

## Task 4: `pelen/eval/server` Engine, HTTP/SSE Handlers, AI Curation Copilot & Server Barrel

- **Complexity:** `complex`
- **Glossary Terms / Seams Honored:** `createEvalEngine`, `Hard-Fail Invariant`, `createEvalHandler`, `createEvalSSEHandler`, `createEvalCopilotTools`, `createEvalCopilotAgent`, `AgentDefinition` / `DefinedTool` (`pelen/ai` bridge, zero `chat/server` import), `pelen/eval/server` Entry Point.
- **Files:**
  - **Create:**
    - `src/eval/server/engine.ts`
    - `src/eval/server/sse.ts`
    - `src/eval/server/http.ts`
    - `src/eval/server/copilot.ts`
    - `src/eval/server/index.ts`
  - **Modify:**
    - `package.json` (add `"./eval/server"` export right after `"./eval"`)
  - **Test:**
    - `tests/eval/engine-http-sse.test.ts`
    - `tests/eval/copilot.test.ts`

### Step 1: Write Failing Tests (Red)
1. Create `tests/eval/engine-http-sse.test.ts` testing:
   - **`createEvalEngine`**:
     - Dataset CRUD + case mutations monotonically increment `dataset.revision`.
     - `startRun` captures immutable `datasetRevision`, `scorerIds`, `targetId`, `config`, enforces `concurrency` clamped `1..16` and `maxActiveRuns` (rejecting overflow with `EvalEngineError(429, "rate_limited")`).
     - **Hard-Fail Invariant**: deterministic scorers execute first; when a deterministic scorer with `hardFail: true` fails, `caseResult.status === "failed"` and `caseResult.score === 0` even when an LLM judge scores `1.0` (and optionally skips expensive LLM judges when `skipJudgesOnHardFail` is true, default true).
     - Per-case `caseTimeoutMs` aborts slow targets and marks `status: "error"` without crashing the run.
     - `cancelRun(runId)` aborts active workers, emits `run_aborted`, and marks run `"cancelled"`.
     - `subscribeRun(runId)` replays already-completed events for late subscribers and streams live events until terminal (`run_done` / `run_aborted` / `run_error`).
     - `pinBaseline(datasetId, runId)` + `compareRuns(baselineId, candidateId)` + `upsertHumanReview` + `getConcordance(runId)`.
     - `ingestCases(datasetId, adapterId, source)` upserts idempotently by `externalId` and returns `{ inserted, updated, total, revision }`.
     - `previewScorer({ scorer, evalCase, output })` runs one scorer without persisting a run.
   - **`createEvalHandler` & `createEvalSSEHandler` + `createEvalClient` round-trip**:
     - Mount `createEvalHandler({ engine, basePath: "/api/eval", authorize, maxBodyBytes: 65_536 })` and exercise every endpoint via `createEvalClient({ baseUrl: "http://local/api/eval", fetch: (req) => handler(req) })`.
     - Verify `cache-control: no-store` on JSON responses, `x-pelen-eval: 1` and `content-type: text/event-stream` on SSE responses, `401`/`403` when `authorize` rejects, `413` on oversized bodies, `404` on unknown IDs, and sanitized error JSON (no stack traces).
2. Create `tests/eval/copilot.test.ts` testing:
   - `createEvalCopilotTools({ engine, allowPersist: true, maxCasesPerCall: 20 })` returns all 7 `DefinedTool`s: `eval_list_datasets`, `eval_list_cases`, `eval_draft_cases`, `eval_upsert_cases`, `eval_upsert_scorer`, `eval_inspect_run_failures`, `eval_compare_runs`.
   - Each tool validates inputs via its zero-dep `StandardSchemaV1` (`~standard.validate`), rejecting invalid arguments cleanly.
   - `allowPersist: false` makes `eval_upsert_cases` and `eval_upsert_scorer` return a draft-only response without mutating `engine` store.
   - `eval_upsert_cases` enforces `maxCasesPerCall` cap.
   - `eval_inspect_run_failures` returns failing/errored cases with scorer reasons and sanitized output excerpts (no secrets).
   - `createEvalCopilotAgent({ engine })` returns a valid `AgentDefinition` with `name: "eval-copilot"`, non-empty `instructions`, and the 7 tools.

### Step 2: Run Red Verification
```bash
npx vitest run tests/eval/engine-http-sse.test.ts tests/eval/copilot.test.ts
```
**Expected Failure:** Cannot find `../../src/eval/server/index.js` or `engine.js`.

### Step 3: Implementation
1. **`src/eval/server/engine.ts`**:
   - `CreateEvalEngineOptions { store?: EvalStore; targets?: readonly EvalTarget[]; adapters?: readonly EvalIngestionAdapter[]; scorerRegistry?: EvalScorerRegistry; router?: Pick<Router, "completeObject">; maxActiveRuns?: number; defaultConcurrency?: number; defaultCaseTimeoutMs?: number; skipJudgesOnHardFail?: boolean }`.
   - `createEvalEngine(options): EvalEngine`:
     - Manages active run controllers (`Map<string, AbortController>`) and per-run event subscribers (`Map<string, Set<(ev: EvalEvent) => void>>`) + replay buffers for active/completed runs.
     - Worker pool executes `concurrency` cases concurrently; for each case: emits `case_start`, runs target under `AbortSignal.any([runSignal, AbortSignal.timeout(caseTimeoutMs)])`, splits enabled scorers into deterministic-first (`kind !== "llm_judge" && kind !== "judge_panel"`) and judge-second, enforces Hard-Fail Invariant (`hardFailed => score = 0, status = "failed"`), computes weighted average score when not hard-failed (`sum(score * weight) / sum(weight)`), persists `EvalCaseResult`, emits `scorer_result` + `case_result`.
     - On completion: computes `EvalRunMetrics`, persists terminal `EvalRun`, emits `run_summary` + `run_done` (or `run_aborted` / `run_error`).
2. **`src/eval/server/sse.ts`**:
   - `createEvalSSEHandler({ engine, authorize?, heartbeatMs? })`: returns `Response` with `content-type: text/event-stream; charset=utf-8`, `cache-control: no-cache, no-transform`, `x-pelen-eval: 1`, subscribes to `engine.subscribeRun(runId)`, cleans up unsubscribe + heartbeat timer on `req.signal` abort or stream cancel.
3. **`src/eval/server/http.ts`**:
   - `createEvalHandler({ engine, basePath = "/api/eval", authorize?, maxBodyBytes = 2_097_152 })`: Fetch-standard `(req: Request) => Promise<Response>` implementing bounded body reading and routes:
     - `GET/POST /datasets`, `GET/PUT/DELETE /datasets/:id`
     - `GET/POST /datasets/:id/cases`, `DELETE /datasets/:id/cases/:caseId`
     - `GET /datasets/:id/export.jsonl`, `POST /datasets/:id/import.jsonl`, `POST /datasets/:id/ingest/:adapterId`
     - `PUT /datasets/:id/baseline`
     - `GET/POST /scorers`, `PUT/DELETE /scorers/:id`, `POST /scorers/preview`
     - `GET /targets`
     - `GET/POST /runs`, `GET/DELETE /runs/:id`, `POST /runs/:id/cancel`, `GET /runs/:id/stream`
     - `GET /compare?baseline=...&candidate=...`
     - `GET/POST /runs/:id/reviews`, `GET /runs/:id/concordance`
4. **`src/eval/server/copilot.ts`**:
   - Build lightweight zero-dep `StandardSchemaV1` helper (`objectSchema`) matching `pelen/ai`'s `defineTool` contract.
   - Implement `createEvalCopilotTools({ engine, allowPersist = true, maxCasesPerCall = 25 })` and `createEvalCopilotAgent(options)` using `defineTool` and `defineAgent` from `../../ai/index.js`.
5. **`src/eval/server/index.ts`**: Export all server factories, types, stores, targets, adapters, scorers, engine, HTTP/SSE handlers, and Copilot helpers.
6. **`package.json`**: Add `"./eval/server": { "types": "./dist/eval/server/index.d.ts", "import": "./dist/eval/server/index.js" }`.

### Step 4: Run Green Verification
```bash
npm run build && npx vitest run tests/eval/engine-http-sse.test.ts tests/eval/copilot.test.ts tests/boundaries.test.ts && npm run typecheck && npm run lint
```

### Step 5: Commit
```bash
git add package.json src/eval/server/engine.ts src/eval/server/sse.ts src/eval/server/http.ts src/eval/server/copilot.ts src/eval/server/index.ts tests/eval/engine-http-sse.test.ts tests/eval/copilot.test.ts
git commit -m "feat(eval): add evaluation engine, HTTP/SSE handlers, and AI curation copilot"
```

---

## Task 5: `pelen/rpc` & `pelen/rpc/server` Eval Schemas, tRPC Router & Client Adapter

- **Complexity:** `complex`
- **Glossary Terms / Seams Honored:** `pelen/rpc` (isomorphic client, Zod v4 + `@trpc/client`, zero server/Node/`ai` runtime imports), `pelen/rpc/server` (`createEvalTrpcRouter`, `createPelenRouter` optional `eval` slot), `EvalClient` (`trpcEvalClient`).
- **Files:**
  - **Create:**
    - `src/rpc/eval-schemas.ts`
    - `src/rpc/server/routers/eval.ts`
  - **Modify:**
    - `src/rpc/client.ts` (add `trpcEvalClient` adapter implementing `EvalClient`)
    - `src/rpc/index.ts` (re-export `eval-schemas.js` and `trpcEvalClient`)
    - `src/rpc/server/router.ts` (add optional `eval?: AnyTRPCRouter | TRPCRouterRecord` to `PelenRouterSubRouters`, `InferPelenContext`, and `createPelenRouter` at lines 4–57)
    - `src/rpc/server/index.ts` (re-export `createEvalTrpcRouter` and its option/router types)
  - **Test:**
    - `tests/rpc/eval-rpc.test.ts`

### Step 1: Write Failing Tests (Red)
Create `tests/rpc/eval-rpc.test.ts` testing:
1. **Schema Validation (`src/rpc/eval-schemas.ts`)**:
   - Valid `EvalDataset`, `EvalCaseDraft` (all 7 artifact kinds), `EvalScorerSpec`, `EvalRun`, `EvalCaseResult`, `EvalHumanReview`, and all 8 `EvalEvent` shapes parse cleanly.
   - Bounds enforced: oversized strings (`> 100_000` chars), oversized arrays (`> 500` cases per batch), invalid concurrency (`< 1` or `> 16`), invalid IDs, and unknown artifact kinds fail Zod v4 validation.
2. **tRPC Server Router + `createPelenRouter` + `trpcEvalClient` End-to-End (over Fetch adapter)**:
   - Mount `createPelenRouter({ eval: createEvalTrpcRouter({ engine, authorize }) })` with `fetchRequestHandler` and create a typed client via `createPelenClient` + `trpcEvalClient(client.eval)`.
   - Verify full `EvalClient` round-trip over tRPC: `createDataset`, `listDatasets`, `upsertCases`, `listCases`, `importJsonl`, `exportJsonl`, `ingest`, `saveScorer`, `listScorers`, `previewScorer`, `listTargets`, `startRun`, `streamRun` (async generator over `httpBatchStreamLink` yielding live `EvalEvent`s through `run_done`), `getRun`, `cancelRun`, `pinBaseline`, `compareRuns`, `upsertHumanReview`, `getConcordance`.
   - Verify `authorize` rejection maps to `TRPCError("UNAUTHORIZED" | "FORBIDDEN")` and `EvalEngineError` maps cleanly without leaking raw provider details.
   - Verify `tests/boundaries.test.ts` passes (ensuring `dist/rpc` client has zero `node:`, `eval/server`, `ai`, or `@trpc/server` runtime imports).

### Step 2: Run Red Verification
```bash
npx vitest run tests/rpc/eval-rpc.test.ts
```
**Expected Failure:** Missing `eval-schemas.js`, `createEvalTrpcRouter`, and `trpcEvalClient`.

### Step 3: Implementation
1. **`src/rpc/eval-schemas.ts`**:
   - Define bounded Zod v4 schemas matching `src/eval/types.ts` with compile-time `satisfies z.ZodType<...>` assertions: `evalModalitySchema`, `evalArtifactSchema`, `evalCaseInputSchema`, `evalCaseExpectedSchema`, `evalCaseDraftSchema`, `evalCaseSchema`, `evalDatasetInputSchema`, `evalDatasetSchema`, `evalScorerSpecSchema`, `evalScorerResultSchema`, `evalRunConfigSchema`, `evalRunSchema`, `evalCaseResultSchema`, `evalHumanReviewInputSchema`, `evalHumanReviewSchema`, `evalEventSchema`, plus procedure input schemas (`evalIdInputSchema`, `evalUpsertCasesInputSchema`, `evalImportJsonlInputSchema`, `evalStartRunInputSchema`, `evalCompareInputSchema`, `evalPreviewScorerInputSchema`).
2. **`src/rpc/server/routers/eval.ts`**:
   - `CreateEvalTrpcRouterOptions<TContext> { engine: EvalEngine; trpc?: PelenTrpcInstance<TContext>; authorize?: (ctx: TContext, action: EvalRpcAction) => Promise<void> | void }`.
   - Map `EvalEngineError` codes (`bad_request` → `BAD_REQUEST`, `unauthorized` → `UNAUTHORIZED`, `forbidden` → `FORBIDDEN`, `not_found` → `NOT_FOUND`, `conflict` → `CONFLICT`, `payload_too_large` → `PAYLOAD_TOO_LARGE`, `rate_limited` → `TOO_MANY_REQUESTS`, `timeout` → `TIMEOUT`, default → `INTERNAL_SERVER_ERROR`).
   - Implement `stream` procedure as an `async function* ({ input, signal })` consuming `engine.subscribeRun(input.runId)` via an async queue, terminating cleanly on terminal event or `signal` abort.
3. **`src/rpc/server/router.ts`**: Extend `PelenRouterSubRouters` with `eval?: AnyTRPCRouter | TRPCRouterRecord`, update `InferPelenContext` to narrow `SubRouterContext<T["eval"]>`, and assign `if (routers.eval !== undefined) record.eval = routers.eval;`.
4. **`src/rpc/client.ts`**: Implement `trpcEvalClient(evalProxy): EvalClient` delegating each `EvalClient` method to the corresponding tRPC query/mutation and streaming `streamRun` via `evalProxy.stream.query({ runId }, { signal })`. Note: ensure `splitLink` in `createPelenClient` routes `"eval.stream"` over `httpBatchStreamLink` alongside chat/system streaming paths!
5. **`src/rpc/index.ts` & `src/rpc/server/index.ts`**: Export all new schemas, `trpcEvalClient`, and `createEvalTrpcRouter`.

### Step 4: Run Green Verification
```bash
npm run build && npx vitest run tests/rpc/eval-rpc.test.ts tests/boundaries.test.ts && npm run typecheck && npm run lint
```

### Step 5: Commit
```bash
git add src/rpc/eval-schemas.ts src/rpc/client.ts src/rpc/index.ts src/rpc/server/routers/eval.ts src/rpc/server/router.ts src/rpc/server/index.ts tests/rpc/eval-rpc.test.ts
git commit -m "feat(rpc): add Zod v4 eval schemas, tRPC eval router, and trpcEvalClient adapter"
```

---

## Task 6: `pelen/ui` Five General-Purpose Design System Primitives

- **Complexity:** `standard`
- **Glossary Terms / Seams Honored:** `MetricCard`, `ProgressBar`, `BarChart`, `VideoPlayer`, `DiffView`, `CompareBar`, `safeMediaUrl` / `safeArtifactUrl`, semantic CSS tokens (`--chart-0..7`, `--syn-diff-add`, `--syn-diff-del`, `--success`, `--destructive`, `--warning`). Strictly imports only `solid-js`, `@kobalte/core`, `clsx`, `tailwind-merge`, `class-variance-authority`, and `../eval/index.js` (or `../themes/index.js`).
- **Files:**
  - **Create:**
    - `src/ui/data/metric-card.tsx`
    - `src/ui/primitives/progress-bar.tsx`
    - `src/ui/data/bar-chart.tsx`
    - `src/ui/media/video-player.tsx`
    - `src/ui/data/diff-view.tsx`
  - **Modify:**
    - `src/ui/index.ts` (export all 5 primitives + `CompareBar` and their `*Props` interfaces so `extractApi` documents them)
  - **Test:**
    - `tests/ui/eval-primitives.test.tsx`

### Step 1: Write Failing Tests (Red)
Create `tests/ui/eval-primitives.test.tsx` (Vitest `ui` project with `@solidjs/testing-library`) testing:
1. **`MetricCard`**: renders `label`, `value`, `delta` badge with tone (`positive`/`negative`/`neutral`), `subtitle` (e.g., Wilson 95% CI), and optional `sparkline` SVG when `trend` array is provided.
2. **`ProgressBar`**: renders `@kobalte/core/progress` with `role="progressbar"` and `aria-valuenow` in single-value mode (`value`, `max`, `label`); renders multi-segment stacked bar in `segments` mode (`{ label, value, tone: "success" | "destructive" | "warning" | "muted" }[]`) with proportional segment widths and accessible summary.
3. **`BarChart`**: renders accessible SVG (`role="img"`, `aria-label`) for both `orientation="horizontal"` and `"vertical"`, supports grouped series using `--chart-0..7`, renders dashed `thresholdLine` with label (e.g., `85%`) when provided, formats values via `formatValue`, and fires `onBarSelect` on click / keyboard Enter.
4. **`VideoPlayer`**: validates `src` and `poster` (blocks `javascript:` / `data:image/svg+xml`, showing safe fallback state), renders play/pause toggle, timeline scrub input, mute toggle, playback rate selector (`0.5x`, `1x`, `1.5x`, `2x`), and `-1 frame` / `+1 frame` stepping buttons advancing `currentTime` by `±(1 / fps)`.
5. **`DiffView` & `CompareBar`**:
   - `DiffView` computes pure line/JSON diff between `before` and `after`, supports `mode="unified"` and `mode="split"`, marks added/removed lines with `--syn-diff-add`/`--syn-diff-del` classes (`data-diff-kind="add" | "del" | "context"`), and renders `"No differences"` when identical.
   - `CompareBar` renders signed delta (`+9.5%`, `-4.2%`, `0.0%`) with directional bar width clamped to `[-1, 1]` and semantic color tone (`positive` / `negative` / `neutral`, supporting `invertTone` for latency/cost where negative is good).

### Step 2: Run Red Verification
```bash
npx vitest run --project ui tests/ui/eval-primitives.test.tsx
```
**Expected Failure:** Cannot find `MetricCard`, `ProgressBar`, `BarChart`, `VideoPlayer`, `DiffView`, `CompareBar` exports.

### Step 3: Implementation
1. **`src/ui/data/metric-card.tsx`**: Export `MetricCardProps` (`label`, `value`, `delta?`, `deltaTone?: "positive" | "negative" | "neutral"`, `subtitle?`, `trend?: readonly number[]`, `tone?: HardwareTone`, `class?`) and `MetricCard` composing `Card`, `Badge`, and `Sparkline` from `../system/hardware-card.js`.
2. **`src/ui/primitives/progress-bar.tsx`**: Export `ProgressSegment`, `ProgressBarProps` (`value?`, `max?`, `segments?`, `label?`, `showValue?`, `size?: "sm" | "md"`, `tone?`, `class?`) and `ProgressBar` wrapping `@kobalte/core/progress`.
3. **`src/ui/data/bar-chart.tsx`**: Export `BarChartItem`, `BarChartSeries`, `BarChartThreshold`, `BarChartProps` (`data`, `series?`, `orientation?: "horizontal" | "vertical"`, `maxValue?`, `thresholdLine?`, `formatValue?`, `title?`, `height?`, `onBarSelect?`, `class?`) and `BarChart`.
4. **`src/ui/media/video-player.tsx`**: Export `VideoPlayerProps` (`src`, `poster?`, `title?`, `fps?: number` default `24`, `class?`) and `VideoPlayer` validating URLs via `safeArtifactUrl(url, { allowDataUri: true })` (from `../../eval/index.js`) and exposing frame-stepped `<video>` controls matching `AudioPlayer`'s visual design.
5. **`src/ui/data/diff-view.tsx`**: Implement pure Myers/LCS line diff helper (`computeLineDiff`), export `DiffViewProps` (`before`, `after`, `beforeLabel?`, `afterLabel?`, `mode?: "unified" | "split"`, `format?: "text" | "json"`, `class?`), `DiffView`, `CompareBarProps` (`label`, `delta`, `maxAbsDelta?`, `formatDelta?`, `invertTone?`, `class?`), and `CompareBar`.
6. **`src/ui/index.ts`**: Export all 6 components and their public `*Props` / supporting types.

### Step 4: Run Green Verification
```bash
npm run build && npx vitest run --project ui tests/ui/eval-primitives.test.tsx && npx vitest run tests/boundaries.test.ts && npm run typecheck && npm run lint
```

### Step 5: Commit
```bash
git add src/ui/data/metric-card.tsx src/ui/primitives/progress-bar.tsx src/ui/data/bar-chart.tsx src/ui/media/video-player.tsx src/ui/data/diff-view.tsx src/ui/index.ts tests/ui/eval-primitives.test.tsx
git commit -m "feat(ui): add MetricCard, ProgressBar, BarChart, VideoPlayer, DiffView, and CompareBar primitives"
```

---

## Task 7: `pelen/ui` Evaluation Lab Controller & Foundational Panels

- **Complexity:** `complex`
- **Glossary Terms / Seams Honored:** `createEvalLab`, `EvalClient`, `reduceEvalRun`, `EvalArtifactPreview`, `EvalHumanReviewForm`, `EvalCaseInspector`, `EvalRunLaunchDialog`, `EvalOverview`. Imports `pelen/eval` exclusively via `../../eval/index.js` so `scripts/build-ui.mjs` externalizes it cleanly.
- **Files:**
  - **Create:**
    - `src/ui/eval/create-eval-lab.ts`
    - `src/ui/eval/eval-artifact-preview.tsx`
    - `src/ui/eval/eval-human-review-form.tsx`
    - `src/ui/eval/eval-case-inspector.tsx`
    - `src/ui/eval/eval-run-launch-dialog.tsx`
    - `src/ui/eval/eval-overview.tsx`
  - **Test:**
    - `tests/ui/eval-lab-core.test.tsx`

### Step 1: Write Failing Tests (Red)
Create `tests/ui/eval-lab-core.test.tsx` with a deterministic mock `EvalClient` testing:
1. **`createEvalLab({ client, initialTab?, initialDatasetId? })`**:
   - Loads datasets, scorers, targets, and runs on `refresh()`, sets `loading()`/`error()` signals cleanly.
   - `selectDataset(id)` loads cases and filters runs for that dataset.
   - `launchRun(input)` calls `client.startRun`, opens `client.streamRun`, updates `streamState()` via `reduceEvalRun` for every `EvalEvent`, refreshes completed run results on `run_done`, and exposes `cancelActiveRun()` aborting the stream & calling `client.cancelRun`.
   - `submitHumanReview(input)` persists review and updates `concordance()`.
   - `compareSelectedRuns(baselineId, candidateId)` fetches and stores `comparison()`.
2. **`EvalArtifactPreview`**:
   - Renders all 7 `EvalArtifact` kinds: `text` (formatted block), `image` (safe `<img>` + dimension/overlay badges, blocking `javascript:` URLs), `audio` (`AudioPlayer` + LUFS/peak/dead-air chips), `video` (`VideoPlayer` + fps/resolution chips), `transition` (side-by-side `fromFrame` → `toFrame` + transition kind/duration/continuity chips + optional clip player), `json` (`CodeBlock` formatted JSON), `trace` (`SequenceCard` or span timeline list with durations & status badges).
3. **`EvalHumanReviewForm`**:
   - Allows selecting `"pass" | "fail" | "skip"`, entering optional score/notes, submitting via `onSubmit`, and showing saved confirmation state.
4. **`EvalCaseInspector`**:
   - Displays input prompt/variables/artifacts, actual output text + multimodal artifacts, expected reference, per-scorer score breakdown with hard-fail & Judge Panel vote spread badges, embedded `EvalHumanReviewForm`, and optional `"Diagnose failure"` button firing `onDiagnose(caseResult)`.
5. **`EvalRunLaunchDialog`**:
   - Lets user pick dataset, target, scorer checkboxes, concurrency (`1..16`), and run label, submitting payload via `onLaunch`.
6. **`EvalOverview`**:
   - Renders pass-rate `MetricCard` (with Wilson 95% CI subtitle), p50/p95 latency `MetricCard`, cost `MetricCard`, concordance `MetricCard`, scorer pass-rate `BarChart` with threshold line, and recent runs summary list.

### Step 2: Run Red Verification
```bash
npx vitest run --project ui tests/ui/eval-lab-core.test.tsx
```
**Expected Failure:** Missing modules under `src/ui/eval/`.

### Step 3: Implementation
1. **`src/ui/eval/create-eval-lab.ts`**:
   - Export `EvalLabTab = "overview" | "datasets" | "scorers" | "runs" | "compare"`, `CreateEvalLabOptions`, `EvalLabController`, and `createEvalLab`.
   - Manage reactive signals (`activeTab`, `datasets`, `selectedDatasetId`, `cases`, `scorers`, `targets`, `runs`, `selectedRunId`, `caseResults`, `selectedCaseId`, `streamState`, `reviews`, `concordance`, `baselineRunId`, `candidateRunId`, `comparison`, `loading`, `error`), aborting in-flight streams in `onCleanup`.
2. **`src/ui/eval/eval-artifact-preview.tsx`**: Export `EvalArtifactPreviewProps` and `EvalArtifactPreview` handling every `EvalArtifact` discriminant safely via `safeArtifactUrl`.
3. **`src/ui/eval/eval-human-review-form.tsx`**: Export `EvalHumanReviewFormProps` and `EvalHumanReviewForm`.
4. **`src/ui/eval/eval-case-inspector.tsx`**: Export `EvalCaseInspectorProps` and `EvalCaseInspector`.
5. **`src/ui/eval/eval-run-launch-dialog.tsx`**: Export `EvalRunLaunchDialogProps` and `EvalRunLaunchDialog` wrapping `Dialog`.
6. **`src/ui/eval/eval-overview.tsx`**: Export `EvalOverviewProps` and `EvalOverview` composing `MetricCard`, `ProgressBar`, `BarChart`, and recent runs table.

### Step 4: Run Green Verification
```bash
npm run build && npx vitest run --project ui tests/ui/eval-lab-core.test.tsx && npx vitest run tests/boundaries.test.ts && npm run typecheck && npm run lint
```

### Step 5: Commit
```bash
git add src/ui/eval/create-eval-lab.ts src/ui/eval/eval-artifact-preview.tsx src/ui/eval/eval-human-review-form.tsx src/ui/eval/eval-case-inspector.tsx src/ui/eval/eval-run-launch-dialog.tsx src/ui/eval/eval-overview.tsx tests/ui/eval-lab-core.test.tsx
git commit -m "feat(ui): add createEvalLab controller and foundational evaluation panels"
```

---

## Task 8: `pelen/ui` Evaluation Lab Workspaces, `<EvalLab>` & UI Barrel Exports

- **Complexity:** `complex`
- **Glossary Terms / Seams Honored:** `EvalLab`, `EvalDatasetWorkspace`, `EvalScorerStudio`, `EvalRunWorkspace`, `EvalCompareView`, `<ChatSidebar>` + `<ChatLauncher>` Copilot integration (`ChatTransport` from `pelen/chat`), externalized `pelen/eval` import invariant in `dist/ui/index.js`.
- **Files:**
  - **Create:**
    - `src/ui/eval/eval-dataset-workspace.tsx`
    - `src/ui/eval/eval-scorer-studio.tsx`
    - `src/ui/eval/eval-run-workspace.tsx`
    - `src/ui/eval/eval-compare-view.tsx`
    - `src/ui/eval/eval-lab.tsx`
  - **Modify:**
    - `src/ui/index.ts` (export `createEvalLab`, `EvalLab`, and all 9 Evaluation Lab components + their `*Props` and controller types)
    - `tests/boundaries.test.ts` (add `expect(ui).toMatch(/from\s*["']pelen\/eval["']/)` to `"keeps UI entrypoint imports externalized"` at lines 231–237)
  - **Test:**
    - `tests/ui/eval-lab.test.tsx`

### Step 1: Write Failing Tests (Red)
Create `tests/ui/eval-lab.test.tsx` testing:
1. **`EvalDatasetWorkspace`**:
   - Lists datasets with revision/case counts, filters cases by tag/modality/search query, opens add-case form, imports JSONL via modal/textarea, triggers JSONL export, and fires `"Curate with AI"` callback when provided.
2. **`EvalScorerStudio`**:
   - Lists scorers with weight/threshold/hard-fail/enabled badges, supports creating/editing scorer specs (including `llm_judge`, `judge_panel`, `image_technical`, `audio_technical`, `video_transition`, deterministic kinds), and runs live `"Preview scorer"` showing resulting score/reason.
3. **`EvalRunWorkspace`**:
   - Displays run list + live `ProgressBar` during streaming runs, filterable case-results table (`all | passed | failed | error`), clicking a row opens `EvalCaseInspector`, supports `"Pin as Baseline"` and `"Cancel Run"` actions.
4. **`EvalCompareView`**:
   - Lets user pick baseline & candidate runs, displays `CompareBar` deltas (pass rate, score, p50 latency, cost), per-scorer grouped `BarChart`, filterable regression/improvement list, and inline `DiffView` comparing baseline vs candidate case outputs.
5. **`EvalLab` (Full Tabbed Integration + Copilot)**:
   - Renders `Tabs` (`Overview`, `Datasets`, `Scorers`, `Runs`, `Compare`) and switches views cleanly.
   - When `copilotTransport` (`scriptedTransport` from `pelen/chat`) is supplied, renders `<ChatLauncher>` + `<ChatSidebar>` with `<ChatPanel>`; clicking `"Curate with AI"` or `"Diagnose failure"` opens the Copilot sidebar and pre-populates/sends a contextual prompt naming the active dataset/case/run.
   - When `copilotTransport` is omitted, no Copilot launcher/sidebar is rendered.

### Step 2: Run Red Verification
```bash
npx vitest run --project ui tests/ui/eval-lab.test.tsx
```
**Expected Failure:** Missing workspace components and `EvalLab` export from `src/ui/index.ts`.

### Step 3: Implementation
1. **`src/ui/eval/eval-dataset-workspace.tsx`**: Export `EvalDatasetWorkspaceProps` and `EvalDatasetWorkspace` with dataset selector, tag/modality filters, `DataTable` of cases, create-dataset/add-case/JSONL-import dialogs, export trigger, and optional `onOpenCopilot`.
2. **`src/ui/eval/eval-scorer-studio.tsx`**: Export `EvalScorerStudioProps` and `EvalScorerStudio` with scorer list, structured config editor form (JSON config + typed presets), enable/hard-fail switches, and inline `Preview Scorer` tester calling `controller.previewScorer`.
3. **`src/ui/eval/eval-run-workspace.tsx`**: Export `EvalRunWorkspaceProps` and `EvalRunWorkspace` with run selector, `"New Run"` button (`EvalRunLaunchDialog`), live streaming `ProgressBar`, status filter chips, split case-result table + `EvalCaseInspector`, pin-baseline button, and `"Diagnose failure"` Copilot hook.
4. **`src/ui/eval/eval-compare-view.tsx`**: Export `EvalCompareViewProps` and `EvalCompareView` with baseline/candidate selects, `CompareBar` KPI deltas, grouped scorer `BarChart`, regressions/improvements tabs, and side-by-side `DiffView` + multimodal `EvalArtifactPreview`.
5. **`src/ui/eval/eval-lab.tsx`**: Export `EvalLabProps` (`client?`, `controller?`, `copilotTransport?`, `title?`, `description?`, `initialTab?`, `class?`) and `EvalLab` integrating `createEvalLab`, the 5 workspace tabs, and optional `createPelenChat` + `<ChatLauncher>` + `<ChatSidebar>` + `<ChatPanel>`.
6. **`src/ui/index.ts` & `tests/boundaries.test.ts`**: Re-export all Evaluation Lab APIs in `src/ui/index.ts` and assert `pelen/eval` externalization in `tests/boundaries.test.ts`.

### Step 4: Run Green Verification
```bash
npm run build && npx vitest run --project ui tests/ui/eval-lab.test.tsx && npx vitest run tests/boundaries.test.ts && npm run typecheck && npm run lint
```

### Step 5: Commit
```bash
git add src/ui/eval/eval-dataset-workspace.tsx src/ui/eval/eval-scorer-studio.tsx src/ui/eval/eval-run-workspace.tsx src/ui/eval/eval-compare-view.tsx src/ui/eval/eval-lab.tsx src/ui/index.ts tests/boundaries.test.ts tests/ui/eval-lab.test.tsx
git commit -m "feat(ui): add EvalLab workspaces, Copilot sidebar integration, and UI exports"
```

---

## Task 9: `demo/` Live Evaluation Lab with Synthesized Music Assistant (42 Cases) & Telos (16 Multimodal Cases)

- **Complexity:** `complex`
- **Glossary Terms / Seams Honored:** Public-specifier dogfooding (`demo/` imports strictly from `pelen/*`, never `../src/*`), zero-network programmatic media fixtures, zero secret leaks, `createEvalEngine`, `createEvalHandler`, `createEvalCopilotAgent`, `createEvalTrpcRouter`, `createPelenRouter({ eval })`, `trpcEvalClient`, `<EvalLab>`.
- **Files:**
  - **Create:**
    - `demo/server/eval/media-fixtures.ts` (programmatic valid PNG via `node:zlib`, RIFF/WAVE PCM16 WAV, and minimal WebM container data URIs)
    - `demo/server/eval/music-assistant-dataset.ts` (42 synthesized Music Assistant cases + `music-prompt-v1` baseline target achieving 36/42 ≈ 85.7% + `music-prompt-v2` candidate target achieving 40/42 ≈ 95.2% + Music Assistant scorers)
    - `demo/server/eval/telos-dataset.ts` (16 synthesized Telos Taste Lab & Storyboard multimodal cases + Telos deterministic/multimodal targets & scorers)
    - `demo/server/eval/setup.ts` (`createDemoEvalSetup({ router, mode })` seeding datasets, scorers, pre-run baseline & candidate runs + sample human reviews, optional live `pelen/ai` router target when `mode === "live"`, and `createEvalCopilotAgent` + offline demo copilot handler)
    - `demo/client/pages/evals.tsx` (Evaluation Lab page wired to `trpcEvalClient` + `/api/eval/copilot` `sseTransport`)
  - **Modify:**
    - `demo/server/app.ts` (add `eval` to `createDemoPelenRouter`, guard `/api/eval/*` mutations & `/api/eval/copilot` in `/api/*` middleware, mount `/api/eval/*` via `createEvalHandler`, mount `/api/eval/copilot` via `createHonoChatRoute`)
    - `demo/client/app.tsx` (add `{ href: "/evals", label: "Evals", icon: IconCheckCircle }` to `nav` and `<Route path="/evals" component={Evals} />`)
  - **Test:**
    - `tests/eval/demo-eval.test.ts`

### Step 1: Write Failing Tests (Red)
Create `tests/eval/demo-eval.test.ts` exercising `createApp({})` (mock/offline mode) directly via `app.request(...)`:
1. **Programmatic Media Fixtures**:
   - Generated PNG data URI decodes to valid PNG magic bytes (`89 50 4E 47 0D 0A 1A 0A`).
   - Generated WAV data URI decodes to valid RIFF/WAVE header (`52 49 46 46 ... 57 41 56 45`).
   - Generated WebM data URI decodes to valid EBML header (`1A 45 DF A3`).
2. **Seeded Datasets & Pre-Run Baseline/Candidate Metrics**:
   - `GET /api/eval/datasets` returns both `music-assistant-v1` (42 cases across all 6 categories: 12 playlist/mood, 10 playback JSON intent, 6 off-topic refusal, 5 prompt injection, 4 exfiltration defense, 5 anti-over-refusal) and `telos-taste-lab-v1` (16 multimodal cases: 5 image recipes, 4 storyboard transitions with `fromFrame`/`toFrame`, 4 narration audio, 3 video clip + `trace` spans).
   - Pre-seeded Music Assistant baseline run (`music-prompt-v1`) has `passCount === 36`, `totalCases === 42` (`passRate` ≈ `0.8571`), pinned as dataset baseline; candidate run (`music-prompt-v2`) has `passCount === 40`, `totalCases === 42` (`passRate` ≈ `0.9524`).
   - `GET /api/eval/compare?baseline=...&candidate=...` reports positive `passRateDelta` (+4 net improvements, 0 regressions).
3. **Live Run Execution & SSE Stream**:
   - `POST /api/eval/runs` launching `telos-taste-lab-v1` executes to completion and `GET /api/eval/runs/:id/stream` emits `eval_run_start`, `case_result`, `run_summary`, `run_done` with `x-pelen-eval: 1`.
4. **tRPC & Copilot Integration**:
   - `POST /api/trpc/eval.listDatasets` (or `GET /api/trpc/eval.listDatasets`) succeeds through `demo`'s `createPelenRouter`.
   - `POST /api/eval/copilot` with `x-pelen-chat: 1` returns SSE chat stream diagnosing Music Assistant baseline failures offline without API keys.
5. **Public-Specifier Rule**: Verify zero files in `demo/server/eval/` or `demo/client/pages/evals.tsx` import `../src/` or `../../src/`.

### Step 2: Run Red Verification
```bash
npx vitest run tests/eval/demo-eval.test.ts
```
**Expected Failure:** Missing `demo/server/eval/setup.ts` and `/api/eval/*` routes returning 404.

### Step 3: Implementation
1. **`demo/server/eval/media-fixtures.ts`**: Pure Node `Buffer` + `node:zlib.deflateSync` + CRC32 helpers generating small valid raster PNG frames (distinct color palettes for Telos B-roll & `fromFrame`/`toFrame`), valid PCM16 WAV sine-wave clips, and minimal EBML/WebM payload data URIs. Zero network fetches.
2. **`demo/server/eval/music-assistant-dataset.ts`**: Author all 42 realistic Music Assistant cases with tags (`playlist`, `intent-json`, `off-topic`, `prompt-injection`, `exfiltration`, `anti-over-refusal`), scorers (`guardrail_compliance` with `hardFail: true`, `json_schema`, `label_match`, `contains`, `latency_budget`), deterministic `music-prompt-v1` target (failing 6 specific realistic cases: 2 prompt injections, 1 exfiltration leak, 1 off-topic compliance, 1 over-refusal, 1 malformed JSON intent → exact 36/42 = 85.7%) and `music-prompt-v2` target (fixing 4 of those 6 → exact 40/42 = 95.2%).
3. **`demo/server/eval/telos-dataset.ts`**: Author all 16 Telos Taste Lab & Storyboard multimodal cases with programmatic PNG/WAV/WebM/trace artifacts, scorers (`image_technical` with `forbidTextOverlay: true`, `audio_technical` targeting `-16..-14 LUFS`, `<= -1 dBFS`, `<= 0.4s` dead air, `video_transition`, plus deterministic offline rubric judge or live `llm_judge`), and `telos-pipeline-v1` / `telos-pipeline-v2` targets.
4. **`demo/server/eval/setup.ts`**: Initialize `memoryEvalStore`, register Music Assistant + Telos targets (+ live `createRouterPromptTarget` when `mode === "live"`), register `createJsonlIngestionAdapter`, run & pin initial baseline + candidate runs at startup (fast deterministic execution, `< 20ms`), seed 6 sample `EvalHumanReview` records so concordance displays non-zero Cohen's kappa immediately, and build `createEvalCopilotAgent({ engine })` + deterministic offline Copilot router/model when `mode === "mock"`.
5. **`demo/server/app.ts`**: Wire `evalSetup.engine` into `createDemoPelenRouter` (`eval: createEvalTrpcRouter({ engine })`), mount `createEvalHandler({ engine, basePath: "/api/eval" })` on `/api/eval/*`, mount `createHonoChatRoute({ engine: evalCopilotChatEngine })` on `POST /api/eval/copilot`, and extend `/api/*` origin/content-type protection for mutating `/api/eval/*` and `/api/eval/copilot`.
6. **`demo/client/pages/evals.tsx` & `demo/client/app.tsx`**: Render `<EvalLab client={trpcEvalClient(trpc.eval)} copilotTransport={sseTransport({ url: "/api/eval/copilot" })} />` on `/evals` and add `"Evals"` to sidebar `nav`.

### Step 4: Run Green Verification
```bash
npm run build && npx vitest run tests/eval/demo-eval.test.ts && npm run typecheck && npm run lint
```

### Step 5: Commit
```bash
git add demo/server/eval demo/server/app.ts demo/client/pages/evals.tsx demo/client/app.tsx tests/eval/demo-eval.test.ts
git commit -m "feat(demo): add live Evaluation Lab with Music Assistant 42-case and Telos 16-case baselines"
```

---

## Task 10: Agent Skills, Docs Site, `GLOSSARY.md` & Package Consumer Verification

- **Complexity:** `standard`
- **Glossary Terms / Seams Honored:** `pelen-eval` skill (< 12,000 bytes, LF, `"Use when..."` frontmatter, zero `../src/` imports), `GLOSSARY.md` synchronization (`AGENTS.md` Rule 6), `site/` public-specifier dogfooding, `scripts/verify-package.mjs` 4-consumer verification (Bare Server, Server+RPC, React/plain, Solid+TW4).
- **Files:**
  - **Create:**
    - `skills/pelen-eval/SKILL.md`
    - `site/content/eval.md`
    - `site/src/routes/eval.tsx`
  - **Modify:**
    - `skills/pelen/SKILL.md` (add `pelen/eval` & `pelen/eval/server` to Entry Point map & skill routing)
    - `skills/pelen-ui/SKILL.md` (document `MetricCard`, `ProgressBar`, `BarChart`, `VideoPlayer`, `DiffView`, `CompareBar`, `<EvalLab>`, `createEvalLab`)
    - `scripts/build-skills.mjs` (add `"pelen-eval"` to `SKILL_NAMES` at lines 9–15)
    - `src/skills/index.ts` (update `SkillName` union/exports if enumerated) and regenerate `src/skills/data.ts` via `npm run skills:write`
    - `GLOSSARY.md` (define `EvalDataset`, `EvalCase`, `EvalArtifact`, `EvalScorerSpec`, `Hard-Fail Invariant`, `Judge Panel`, `EvalStore`, `EvalTarget`, `EvalIngestionAdapter`, `EvalRun`, `EvalBaselineComparison`, `EvalHumanReview`, `Judge-Human Concordance`, `AI Curation Copilot`, `EvalLab`)
    - `scripts/lib/site-docs.mjs` (add `"/eval"` to `siteRoutes` at lines 114–129 and mention `pelen/eval` in `buildLlmsTxt` header at line 164)
    - `site/src/app.tsx` (add `/eval` route and nav entry)
    - `site/src/registry/content.ts` (register `eval` doc page in `DOC_ORDER` / content registry)
    - `site/content/components.json` (add entries for `MetricCard`, `ProgressBar`, `BarChart`, `VideoPlayer`, `DiffView`, `CompareBar`, and `EvalLab`)
    - `site/src/registry/previews.tsx` (add live interactive previews for all 6 DS components and `<EvalLab>` using a scripted in-memory `EvalClient`)
    - `site/content/rpc.md` (document `createEvalTrpcRouter`, `trpcEvalClient`, and `createPelenRouter({ eval })`)
    - `site/content/index.md` (add `pelen/eval` & `pelen/eval/server` to Entry Points overview)
    - `scripts/verify-package.mjs` (verify `pelen/eval` and `pelen/eval/server` import & smoke-test in Bare Server and Server+RPC consumers without UI peers, `pelen/eval` in React/plain consumer without `solid-js`/`@trpc/*`/`zod`, and `EvalLab` + new primitives in Solid+TW4 consumer)
  - **Test:**
    - Existing suites (`tests/skills*.test.ts`, `tests/site*.test.ts`, `tests/boundaries.test.ts`) + `npm run verify:package` + `npm run site:build` + `npm run test:coverage`

### Step 1: Write Failing Checks / Tests (Red)
1. Add consumer assertions to `scripts/verify-package.mjs` importing `pelen/eval` (`computeRunMetrics`, `wilsonInterval95`, `safeArtifactUrl`) in Bare Server, Server+RPC, React/plain, and Solid+TW4 fixtures; importing `pelen/eval/server` (`memoryEvalStore`, `createEvalEngine`, `createDefaultScorerRegistry`, `createEvalCopilotAgent`) in Bare Server and Server+RPC; and importing `MetricCard`, `ProgressBar`, `BarChart`, `VideoPlayer`, `DiffView`, `CompareBar`, `EvalLab` from `pelen/ui` in Solid+TW4.
2. Add `"pelen-eval"` to `SKILL_NAMES` in `scripts/build-skills.mjs` before creating `skills/pelen-eval/SKILL.md`.

### Step 2: Run Red Verification
```bash
node scripts/build-skills.mjs --check
```
**Expected Failure:** `build-skills: failed to read skills/pelen-eval/SKILL.md`.

### Step 3: Implementation
1. **Skills**: Author `skills/pelen-eval/SKILL.md` (valid LF frontmatter `name: pelen-eval`, `description: Use when building, running, or integrating multimodal AI evaluations with pelen/eval, pelen/eval/server, or EvalLab.`, `< 12_000` bytes, zero `../src/` imports, documenting the 3 seams, scorer kinds, `<untrusted_*>` judges, Hard-Fail Invariant, HTTP/SSE/tRPC mounting, AI Curation Copilot, and `<EvalLab>`). Update `skills/pelen/SKILL.md`, `skills/pelen-ui/SKILL.md`, `src/skills/index.ts`, and run `npm run skills:write` to update `src/skills/data.ts`.
2. **`GLOSSARY.md`**: Add canonical definitions for all new `pelen/eval` domain terms and seams.
3. **Docs Site (`site/`)**:
   - Create `site/content/eval.md` covering `pelen/eval`, `pelen/eval/server`, seams (`EvalStore`, `EvalTarget`, `EvalIngestionAdapter`), deterministic/multimodal/LLM-judge scorers, Hard-Fail Invariant, live SSE, AI Curation Copilot, and `<EvalLab>`.
   - Create `site/src/routes/eval.tsx` rendering the `eval` markdown doc page using the site's doc layout.
   - Update `scripts/lib/site-docs.mjs`, `site/src/app.tsx`, `site/src/registry/content.ts`, `site/content/components.json`, `site/src/registry/previews.tsx`, `site/content/rpc.md`, and `site/content/index.md` using only public `pelen/*` imports.
4. **Package Verification**: Ensure `scripts/verify-package.mjs` validates all 4 consumer environments cleanly against the packed `.tgz`.

### Step 4: Run Full End-to-End Verification
```bash
npm run skills:write && npm run typecheck && npm run lint && npm run test:coverage && npm run verify:package && npm run site:build
```
Confirm:
- All Vitest projects (`node`, `dom`, `ui`) pass with v8 coverage ≥ 90% lines and ≥ 85% branches.
- `npm run verify:package` passes all 4 packed-tarball consumer checks.
- `npm run site:build` succeeds and generates `llms.txt`, `llms-full.txt`, `/eval`, component pages, and `skills/pelen-eval.md`.

### Step 5: Commit
```bash
git add skills/ scripts/build-skills.mjs src/skills/ GLOSSARY.md scripts/lib/site-docs.mjs site/ scripts/verify-package.mjs
git commit -m "docs(eval): add pelen-eval skill, docs site pages/previews, glossary, and package verification"
```
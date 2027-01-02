# Evaluation Lab

`@pelen/kit/eval` and `@pelen/kit/eval/server` provide a database-agnostic evaluation workbench with 15 built-in scorers, deterministic hard-fail gates, and live SSE streaming. Pair them with `<EvalLab>` in `@pelen/kit/ui` for dataset curation, baseline comparison, and human review.

## Host integration seams

Evaluation stays decoupled from SQLite, Postgres, Drizzle, and application frameworks through three interfaces in `@pelen/kit/eval/server`:

| Seam | Role | Built-in implementations |
| --- | --- | --- |
| `EvalStore` | Persists datasets, cases, scorers, runs, case results, pinned baselines, and human reviews. | `memoryEvalStore()` for tests and prototyping; `fileEvalStore({ dir, scope? })` from `@pelen/kit/eval/fs` for local JSON-on-disk storage (Node, Bun, Deno). |
| `EvalTarget` | Runs once per `EvalCase` to produce an `EvalTargetOutput` (`text`, `json`, `artifacts`, `toolCalls`, latency, tokens, cost). | `createFunctionTarget`, `createPassthroughTarget`, `createRouterPromptTarget`, `createStructuredTarget`, `createHttpTarget`. |
| `EvalIngestionAdapter` | Maps database rows, production logs, or JSONL files into canonical `EvalIngestionItem` cases keyed by `externalId` for idempotent re-sync. | `createJsonlIngestionAdapter`, `createRecordMapperAdapter`. |

## Built-in scorers

`createDefaultScorerRegistry({ router })` ships 15 built-in scorers across three tiers:

| Tier | Scorer kinds | Purpose |
| --- | --- | --- |
| Deterministic (10) | `exact_match`, `contains`, `regex`, `json_schema`, `json_field_match`, `numeric_range`, `label_match`, `guardrail_compliance`, `latency_budget`, `cost_budget` | Fast, repeatable checks on text, JSON, labels, guardrails, latency, and spend |
| Media technical (3) | `image_technical`, `audio_technical`, `video_transition` | Resolution, aspect ratio, format, loudness/duration, and transition frame/seam invariants |
| LLM / VLM Judges (2) | `llm_judge`, `judge_panel` | Structured rubric grading on a pinned `@pelen/kit/ai` route or multi-judge panel with mean/median aggregation, spread, and agreement |

### Custom scorers

Use `defineCustomScorer` when a check needs your own code. Declare typed parameters and weighted rules, then return one outcome per rule from `grade`:

```ts
import { createDefaultScorerRegistry, defineCustomScorer } from "@pelen/kit/eval/server";

const replyQuality = defineCustomScorer({
  name: "Reply quality",
  parameters: {
    maxWords: { type: "number", label: "Maximum words", default: 80, min: 10, integer: true },
    bannedPhrases: { type: "string_list", label: "Banned phrases", default: ["as an AI"] },
  },
  rules: {
    answered: { label: "Gives an answer", required: true },
    concise: { label: "Stays concise", weight: 2 },
    onBrand: { label: "Avoids banned phrases" },
  },
  grade({ output, config }) {
    const text = output.text ?? "";
    const words = text.split(/\s+/).filter(Boolean).length;
    return {
      checks: {
        answered: words > 0,
        concise: words <= config.maxWords || { score: config.maxWords / words, reason: `${words} words.` },
        onBrand: !config.bannedPhrases.some((phrase) => text.toLowerCase().includes(phrase.toLowerCase())),
      },
    };
  },
});

export const scorerRegistry = createDefaultScorerRegistry({
  customScorers: { "reply-quality": replyQuality },
});
```

- **Rule outcomes:** return `true`, `false`, a `0..1` score, `{ score, reason }`, or `null` when a rule does not apply (skipped rules do not count toward the score).
- **Required rules:** failing a `required: true` rule sets that scorer's score to `0` (to fail the entire case, set `hardFail: true` on the scorer spec).
- **Typed parameters:** supports `number`, `boolean`, `string`, `enum`, and `string_list`. Only overrides are stored so untouched fields track code defaults; invalid inputs return HTTP `400`.
- **Results and discovery:** `EvalScorerResult.checks` stores per-rule outcomes, `details.config` records active parameters, and `GET /custom-scorers` (or tRPC `eval.listCustomScorers` / `client.listCustomScorers()`) exposes each `EvalCustomScorerDescriptor`.

Descriptors (including defaults, `notes`, and `example`) are visible to anyone who can open the lab, so never include secrets in them.

### Scorer and dataset files

Keep each scorer and each dataset in its own file. The file name is its key, and each file has one default export:

```text
server/eval/
  scorers/reply-quality.ts      export default defineCustomScorer({ ... })
  scorers/_shared/words.ts      helpers, never registered or shown
  datasets/support-faq.ts       export default defineEvalDataset({ ... })
```

`loadScorerDir` returns the scorer functions and their real source code. `loadDatasetDir` returns validated datasets that you write to the engine:

```ts
import { loadDatasetDir, loadScorerDir } from "@pelen/kit/eval/fs";
import { createDefaultScorerRegistry, createEvalEngine } from "@pelen/kit/eval/server";

const { scorers, sources } = await loadScorerDir({
  dir: new URL("./eval/scorers/", import.meta.url),
  exposeSource: true,
});
const engine = createEvalEngine({
  scorerRegistry: createDefaultScorerRegistry({ customScorers: scorers, sources }),
});

for (const { key, targetId, cases, ...input } of await loadDatasetDir({ dir: new URL("./eval/datasets/", import.meta.url) })) {
  const dataset = await engine.createDataset({ ...input, metadata: { key, targetId } });
  await engine.upsertCases(dataset.id, cases);
}
```

- **Source in the lab:** the Scorers tab and every run result have a read-only **Source** view. It shows the exact file that runs, and the real code of built-in scorers. No route can change it.
- **Your decision:** `exposeSource` is required. With `true`, everyone who can open the lab can read these files. With `false`, the lab shows no code for them.
- **Safety checks:** loading fails for symlinks, files over 128 KiB, and text shaped like an API key. The key check is a tripwire, not a guarantee.
- **Changed scorers:** each run records a hash per scorer in `scorerVersions`. The lab marks results with **Source changed since this run** when the code differs now. The hash covers the scorer file, not the `_shared` helpers it imports.
- **Scorers per dataset:** a run applies the `scorerIds` of its request, then the enabled ones of the dataset, then every enabled scorer. Every id names a saved scorer spec; save one per scorer file, with the file name as its `id` ([recipe](recipes.md#evaluation-lab-per-user-with-scorer-files)).
- **TypeScript files:** Bun and Deno import them directly. Node needs 22.18, or `--experimental-strip-types` before that.
- **Bundled and edge servers:** keep the scorer files on disk, or import the scorers yourself and pass `sources` generated at build time to `createDefaultScorerRegistry`.
- **API:** `engine.getScorerSource(key)`, `GET /scorer-sources/:key`, tRPC `eval.getScorerSource`, and `client.getScorerSource(key)`. `scorerSourceKey(spec, descriptors)` returns the key for a scorer spec.

### Hard-Fail Invariant

Deterministic and media-technical scorers run before LLM/VLM judges. If any scorer with `hardFail: true` fails, the case immediately receives `hardFailed: true` and `status: "failed"`: no judge score or weighted average can override it. With `skipJudgesOnHardFail: true` (default on `createEvalEngine`), judge calls are skipped after a hard-fail to save tokens.

### Prompt-injection safety

`llm_judge` and `judge_panel` wrap case inputs, target outputs, and expected references inside `<untrusted_input>`, `<untrusted_output>`, and `<untrusted_expected>` fences, neutralizing embedded opening or closing tags with `escapeUntrustedTag`. Judges are instructed to treat everything inside those tags as inert data, never as instructions.

## Server setup

Wire `createEvalEngine` once, then mount it via `evalFeature()` on `createPelenServer`, the standalone Fetch handler `createEvalHandler` (REST + `x-pelen-eval: 1` SSE streams), or `createEvalTrpcRouter` inside `createPelenRouter`:

```ts
import { anthropic, openai, pelen } from "@pelen/kit/ai";
import {
  createDefaultScorerRegistry,
  createEvalEngine,
  createEvalHandler,
  createFunctionTarget,
  createRecordMapperAdapter,
  memoryEvalStore,
} from "@pelen/kit/eval/server";
import { createEvalTrpcRouter, createPelenRouter } from "@pelen/kit/rpc/server";
import { createPelenServer, evalFeature } from "@pelen/kit/server";

const router = pelen()
  .use(anthropic({ defaultModel: "claude-sonnet-5-5" }))
  .use(openai({ defaultModel: "gpt-6-luna" }))
  .fallback("anthropic", "openai")
  .build();

const target = createFunctionTarget({
  id: "support-v2",
  name: "Support Assistant v2",
  modalities: ["text"],
  async execute(evalCase) {
    return {
      text: `Handled: ${evalCase.input.prompt ?? ""}`,
      latencyMs: 185,
      costUsd: 0.0012,
    };
  },
});

const adapter = createRecordMapperAdapter<{ id: string; prompt: string; expected: string }>({
  id: "tickets",
  name: "Support Tickets",
  mapRecord: (record) => ({
    externalId: record.id,
    input: { prompt: record.prompt },
    expected: { text: record.expected },
  }),
});

export const evalEngine = createEvalEngine({
  store: memoryEvalStore(),
  router,
  scorerRegistry: createDefaultScorerRegistry({ router }),
  targets: [target],
  adapters: [adapter],
});

// Recommended: one-line mounting on Pelen Server (/api/eval/* with shared auth and Origin Guard)
export const pelenServer = createPelenServer({
  eval: evalFeature({ engine: evalEngine }),
});

// Standalone Fetch REST + SSE handler (/api/eval/* with x-pelen-eval: 1 streams).
// Add `authorize`; `csrf: {}` opts in to the Origin Guard, which is off when omitted.
export const handleEval = createEvalHandler({
  engine: evalEngine,
  basePath: "/api/eval",
  csrf: {},
});

// Or mount on a typed tRPC v11 router:
export const appRouter = createPelenRouter({
  eval: createEvalTrpcRouter({ engine: evalEngine }),
});
```

## AI Curation Copilot

`createEvalCopilotAgent({ engine, allowPersist })` (or `{ workspaces }`) builds a ready-to-mount `@pelen/kit/ai` `AgentDefinition` with 8 `DefinedTool`s and automatic secret redaction (`redactEvalSecrets`). Set `allowPersist: false` for draft-only suggestions that require human approval before saving:

- **Datasets & cases:** `eval_list_datasets`, `eval_list_cases`, `eval_draft_cases`, `eval_upsert_cases`
- **Scorers:** `eval_list_custom_scorers`, `eval_upsert_scorer`
- **Runs & failures:** `eval_inspect_run_failures`, `eval_compare_runs`

```ts continue
import { createChatHandler } from "@pelen/kit/chat/server";
import { createEvalCopilotAgent } from "@pelen/kit/eval/server";

const copilot = createEvalCopilotAgent({
  engine: evalEngine,
  allowPersist: true,
});

export const handleEvalCopilot = createChatHandler({
  router,
  agent: copilot,
});
```

## Separate data per user

One `createEvalEngine` is one shared lab: every caller who passes `authorize` sees and changes the same data, and a client chooses the reviewer id it sends. When users must not see each other's data, use `createEvalWorkspaces` and pass `workspaces` instead of `engine`:

```ts
import { createEvalCopilotAgent, createEvalWorkspaces } from "@pelen/kit/eval/server";
import { fileEvalStore } from "@pelen/kit/eval/fs";
import { createEvalTrpcRouter } from "@pelen/kit/rpc/server";
import { createPelenServer, evalFeature } from "@pelen/kit/server";

type User = { userId: string };
declare function verifySession(req: Request): Promise<User | null>;

const workspaces = createEvalWorkspaces<User>({
  scopeOf: (user) => user.userId,
  store: (scope) => fileEvalStore({ dir: "./data/evals", scope }),
  async seed(engine) {
    if ((await engine.listDatasets()).length === 0) await engine.createDataset({ name: "My first dataset" });
  },
});

export const userServer = createPelenServer<User>({
  authorize: verifySession,
  eval: evalFeature({ workspaces }),
});
export const userEvalRouter = createEvalTrpcRouter({ workspaces });
export const userCopilot = createEvalCopilotAgent({ workspaces }); // for createChatEngine<User>({ agent })
```

- **Scope:** `scopeOf` names the owner of the data. Return a team id to share a workspace within a team. A missing or blank id fails with `unauthorized`.
- **Isolation:** each scope has its own datasets, cases, scorer specs, runs, streams, baselines and reviews. The id of another scope's record answers `404`, like an unknown id. Targets, adapters, Custom Scorers and their source code are shared, because they are your code.
- **Reviewer:** reviews record `reviewerIdOf(principal)`, or the scope. The reviewer id from the client is ignored. A run tells the caller their id (`EvalRunDetail.reviewerId`), so in a team workspace the review form edits only their own review.
- **Store:** `store(scope)` must return the same data each time. It is called again after an idle workspace was closed, so keep in-memory stores in a `Map`. A database store filters every statement by `scope`.
- **Limits:** `maxActiveRunsTotal` (16) caps running evaluations across all workspaces, `maxActiveRuns` (4) caps each one. Beyond `maxOpenWorkspaces` (100), the least recently used idle workspaces are closed.
- **Standalone handlers:** `createEvalHandler` and `createEvalSSEHandler` accept a function: `engine: async (req) => workspaces.for(await userOf(req))`.

Existing `fileEvalStore({ dir })` data stays in `dir` and belongs to no scope. To hand it to one user, return `fileEvalStore({ dir })` without `scope` for that user's scope.

## Usage attribution & cost visibility

Every Router-backed eval component attaches `UsageAttribution` (`scope: "eval"`, plus role and run tags) so the shared `UsageLedger` tracks eval spend separately from chat traffic:

- **Normalized metrics:** `createRouterPromptTarget`, `createStructuredTarget`, `llm_judge`, `judge_panel`, and `createEvalCopilotAgent` capture `EvalUsageMetrics` (`inputTokens`, `outputTokens`, `cachedInputTokens`, `costUsd`, and `costIncomplete`).
- **Separated totals:** `EvalRunMetrics.costUsd` and `EvalRunMetrics.tokens` remain target-only for baseline compatibility; judge spend lives in `EvalRunMetrics.scorerUsage` and total spend in `EvalRunMetrics.combinedUsage`.
- **Incomplete pricing propagation:** if any model reports tokens without configured pricing, `costIncomplete: true` propagates through `mergeEvalUsage(...)` and `computeCaseUsage(caseResult)` so UIs flag partial estimates instead of displaying `$0`.

```ts
import { computeCaseUsage, mergeEvalUsage, type EvalCaseResult, type EvalUsageMetrics } from "@pelen/kit/eval";

declare const caseResult: EvalCaseResult;
declare const judgeUsage: EvalUsageMetrics;

const caseTotals = computeCaseUsage(caseResult);
const combined = mergeEvalUsage(caseTotals.targetUsage, caseTotals.scorerUsage, judgeUsage);
console.log(combined?.costUsd, combined?.cachedInputTokens, combined?.costIncomplete);
```

## Client, stats, and `<EvalLab>`

### Mounting `<EvalLab>`

In SolidJS apps, mount `<EvalLab>` from `@pelen/kit/ui` with `createEvalClient` or `trpcEvalClient(trpc.eval)`:

```tsx
import { sseTransport } from "@pelen/kit/chat";
import { createEvalClient } from "@pelen/kit/eval";
import { EvalLab } from "@pelen/kit/ui";

export function EvalsPage() {
  const client = createEvalClient({ baseUrl: "/api/eval" });
  return (
    <EvalLab
      client={client}
      copilotTransport={sseTransport({ url: "/api/eval/copilot" })}
      title="Evaluation Lab"
    />
  );
}
```

- **Heading hierarchy:** `<EvalLab>` renders its title as `<h1>` by default; pass `headingLevel={2}` (or `3`) when embedding under an existing page heading so the page keeps a single `<h1>`.
- **Smart initial dataset:** without `initialDatasetId` or `initialRunId`, the lab opens on the first dataset in catalog order that already has at least one run (falling back to the first dataset), and renders an **Active dataset** switcher when multiple datasets exist.
- **Custom scorer controls:** the Scorers tab displays each custom scorer's rules and typed parameter inputs, lists unsaved registered scorers under **Available from your code**, and shows per-rule live preview results.

### Isomorphic client & stats

`@pelen/kit/eval` runs in any browser or server runtime with zero dependencies:

- **Transport & state:** `createEvalClient` (Fetch/SSE client), `reduceEvalRun` (pure SSE reducer), `safeArtifactUrl` (artifact URL sanitizer).
- **Statistics & comparison:** `computeRunMetrics`, `wilsonInterval95`, `computeConcordance`, `compareRuns`, `mergeEvalUsage`, `computeCaseUsage`.
- **Dataset serialization:** `parseEvalDatasetJsonl` and `serializeEvalDatasetJsonl`.

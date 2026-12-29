---
name: pelen-eval
description: Use when building, running, or integrating multimodal AI evaluations with @pelen/kit/eval, @pelen/kit/eval/server, or EvalLab.
---

# @pelen/kit/eval

`@pelen/kit/eval` and `@pelen/kit/eval/server` provide a database-agnostic, multimodal evaluation workbench: versioned datasets, 15 built-in scorers, Custom Scorers, a deterministic-first Hard-Fail Invariant, live Eval Protocol SSE streaming (`x-pelen-eval: 1`), baseline comparison, Human Review concordance, AI Curation Copilot tools, optional tRPC v11 integration, and `<EvalLab>` in `@pelen/kit/ui`.

## When to use

Use for evaluation pipelines, regression gates, multimodal scoring (text, image, audio, video, transitions, JSON, traces), dataset ingestion (DB or JSONL), human review, or embedding `<EvalLab>` in SolidJS.

API reference: `https://pelen.dev/docs/api/eval.md`, `https://pelen.dev/docs/api/eval-server.md` and `https://pelen.dev/docs/api/eval-fs.md`.

## Install

Requires only `@pelen/kit` (LLM/VLM judges reuse your `@pelen/kit/ai` router):

```bash
npm install @pelen/kit
```

Optional peers: UI (`solid-js`, `@kobalte/core`, `clsx`, `tailwind-merge`, `class-variance-authority`) for `<EvalLab>`, and RPC (`zod`, `@trpc/server`, `@trpc/client`) for tRPC.

## Core API

### Three Host Integration Seams (`@pelen/kit/eval/server`)

1. **`EvalStore`** — Database-agnostic persistence for datasets, cases, scorers, runs, case results, baselines, and human reviews. Ships with `memoryEvalStore()` and `fileEvalStore({ dir })` from `@pelen/kit/eval/fs` (Node, Bun, Deno).
2. **`EvalTarget`** — Invoked once per `EvalCase` to produce an `EvalTargetOutput` (`text`, `json`, `artifacts`, `toolCalls`, `latencyMs`, `inputTokens`, `outputTokens`, `costUsd`). Built-in helpers: `createFunctionTarget`, `createPassthroughTarget`, `createRouterPromptTarget`, `createStructuredTarget`, `createHttpTarget`.
3. **`EvalIngestionAdapter`** — Maps external application records into canonical `EvalIngestionItem` cases with stable `externalId` keys for idempotent re-sync. Built-in helpers: `createJsonlIngestionAdapter`, `createRecordMapperAdapter`.

### 15 Built-in Scorers & Hard-Fail Invariant

`createDefaultScorerRegistry({ router })` registers 15 scorer kinds across three tiers:

- **10 Deterministic scorers:** `exact_match`, `contains`, `regex`, `json_schema`, `json_field_match`, `numeric_range`, `label_match`, `guardrail_compliance`, `latency_budget`, `cost_budget`.
- **3 Media technical scorers:** `image_technical`, `audio_technical`, `video_transition`.
- **2 LLM/VLM judge scorers:** `llm_judge` (single pinned route with structured rubric verdict) and `judge_panel` (multi-judge ensemble with mean/median aggregation, spread, and agreement metrics).

**Hard-Fail Invariant:** Deterministic and technical scorers run before LLM/VLM judges. Whenever any scorer with `hardFail: true` fails, the case immediately fails (`hardFailed: true`, `status: "failed"`) regardless of any weighted average or judge score. By default (`skipJudgesOnHardFail: true`), judge scorers are skipped after a hard-fail to save tokens.

**Prompt-injection safety:** `llm_judge` and `judge_panel` wrap untrusted case inputs, target outputs, and expected references inside `<untrusted_input>`, `<untrusted_output>`, and `<untrusted_expected>` fences and neutralize embedded opening or closing tags via `escapeUntrustedTag`.

### Custom Scorers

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

- Register it with `createDefaultScorerRegistry({ customScorers })`. A spec resolves by its own `id`, then by `config.customId`; registering under a built-in kind overrides that kind.
- Return `null` for rules that do not apply. Use `required: true` to zero this scorer's score, and `hardFail: true` on the spec to fail the whole case.
- `resolveScorerConfig` and `findCustomScorer` from `@pelen/kit/eval` validate and match on the client exactly like the server.
- Clients read descriptors through `listCustomScorers()` (`GET /custom-scorers` or tRPC `eval.listCustomScorers`).

### Server Wiring

Mount `evalFeature({ engine })` on the Pelen Server. The `chatRoute` Custom Route matches before `/eval/*`. Restrict both to trusted reviewers, especially when the copilot can persist changes.

```ts
import { anthropic, openai, pelen } from "@pelen/kit/ai";
import { createChatEngine } from "@pelen/kit/chat/server";
import { chatRoute, createPelenServer, evalFeature } from "@pelen/kit/server";
import {
  createDefaultScorerRegistry,
  createEvalCopilotAgent,
  createEvalEngine,
  createEvalHandler,
  createFunctionTarget,
  createRecordMapperAdapter,
  memoryEvalStore,
  type EvalIngestionAdapter,
  type EvalStore,
  type EvalTarget,
} from "@pelen/kit/eval/server";
import { createEvalTrpcRouter, createPelenRouter } from "@pelen/kit/rpc/server";

const router = pelen()
  .use(anthropic({ defaultModel: "claude-sonnet-5-5" }))
  .use(openai({ defaultModel: "gpt-6-luna" }))
  .fallback("anthropic", "openai")
  .build();

const store: EvalStore = memoryEvalStore();

const target: EvalTarget = createFunctionTarget({
  id: "support-v2",
  name: "Support Assistant v2",
  modalities: ["text"],
  async execute(evalCase) {
    const prompt = evalCase.input.prompt ?? "";
    return { text: `Resolved: ${prompt}`, latencyMs: 120, costUsd: 0.001 };
  },
});

const adapter: EvalIngestionAdapter<{ id: string; q: string; a: string }[]> =
  createRecordMapperAdapter({
    id: "tickets",
    name: "Support Tickets",
    mapRecord: (rec) => ({
      externalId: rec.id,
      input: { prompt: rec.q },
      expected: { text: rec.a },
    }),
  });

const engine = createEvalEngine({
  store,
  router,
  scorerRegistry: createDefaultScorerRegistry({ router }),
  targets: [target],
  adapters: [adapter],
});

const copilot = createEvalCopilotAgent({ engine, allowPersist: true });
const copilotEngine = createChatEngine<string>({ router, agent: copilot });
declare function verifyReviewer(req: Request): Promise<string | null>;

export const server = createPelenServer<string>({
  authorize: verifyReviewer,
  eval: evalFeature<string>({ engine }),
  routes: [chatRoute({ path: "/eval/copilot", engine: copilotEngine })],
});

// Standalone alternatives need their own `authorize`, plus `csrf: {}` to opt in to the Origin Guard.
export const handleEval = createEvalHandler({
  engine,
  basePath: "/api/eval",
  authorize: async (req) => (await verifyReviewer(req)) !== null,
  csrf: {},
});

// Optional typed tRPC v11 router
export const appRouter = createPelenRouter({
  eval: createEvalTrpcRouter({ engine }),
});

```

### Usage Attribution & Cost Accounting

- Router-backed targets (`createRouterPromptTarget`, `createStructuredTarget`), `llm_judge`, `judge_panel`, and `createEvalCopilotAgent` attach `UsageAttribution` (`scope: "eval"`) on every Router request and capture `EvalUsageMetrics` (`inputTokens`, `outputTokens`, `cachedInputTokens`, `costUsd`, `costIncomplete`).
- For historical baseline compatibility, `EvalRunMetrics.costUsd` and `EvalRunMetrics.tokens` remain target-only totals; judge/panel spend lives in `EvalRunMetrics.scorerUsage` and total run spend in `EvalRunMetrics.combinedUsage`.
- Use `mergeEvalUsage` and `computeCaseUsage` from `@pelen/kit/eval` to combine target and scorer metrics while preserving `cachedInputTokens` and propagating `costIncomplete: true` whenever any call lacks a configured pricing rate.

### Browser Client, Stats & `<EvalLab>` (`@pelen/kit/eval` + `@pelen/kit/ui`)

`@pelen/kit/eval` exports isomorphic helpers (`createEvalClient`, `computeRunMetrics`, `wilsonInterval95`, `computeConcordance`, `compareRuns`, `mergeEvalUsage`, `computeCaseUsage`, `safeArtifactUrl`, `reduceEvalRun`, `parseEvalDatasetJsonl`, `serializeEvalDatasetJsonl`). `@pelen/kit/rpc` exports `trpcEvalClient(trpc.eval)` as a drop-in `EvalClient`. For custom layouts outside `<EvalLab>`, use `createEvalLab({ client })` directly and trigger `controller.refresh()` on mount.

```tsx
import { createEvalClient } from "@pelen/kit/eval";
import { sseTransport } from "@pelen/kit/chat";
import { EvalLab } from "@pelen/kit/ui";

export function EvalPage() {
  const client = createEvalClient(); // defaults to "/api/eval"

  return (
    <EvalLab
      client={client}
      initialTab="overview"
      copilotTransport={sseTransport({ url: "/api/eval/copilot" })}
      title="Evaluation Lab"
    />
  );
}
```

## Composition rules

- Keep `@pelen/kit/eval` on isomorphic code (client/server); keep `@pelen/kit/eval/server` strictly on the server (never imported by browser bundles or `@pelen/kit/ui`).
- Mark objective safety, schema, budget, and technical invariants with `hardFail: true` so deterministic failures always block a case pass regardless of LLM judge scores.
- Use `safeArtifactUrl` for every rendered media artifact URL (`image`, `audio`, `video`) to block `javascript:`, `vbscript:`, and non-media `data:` URIs.
- Pin explicit `provider` and `model` routes on `llm_judge` and `judge_panel` scorers so evaluation comparisons stay reproducible across runs.
- Use `allowPersist: false` on `createEvalCopilotAgent` when you want draft-only copilot proposals requiring human approval before mutating datasets or scorers.
- Pass `client={client}` directly to `<EvalLab />` for mount refresh, Compare diffs, and default run hydration (selects `baselineRunId` or latest completed run and fetches `getRun`). External `controller={controller}` (`createEvalLab({ client })`) callers must call `controller.refresh()` and `controller.selectRun(...)` themselves. Swap `createEvalClient` with `trpcEvalClient(trpc.eval)` unchanged. Without `initialDatasetId` or `initialRunId`, `<EvalLab />` opens on the first dataset that already has at least one run (else the first) and shows an **Active dataset** switcher for multi-dataset catalogs. Pass `headingLevel={2}` (or `3`) under an existing `<h1>`.

## Anti-patterns

- Importing `@pelen/kit/eval/server` inside browser components or `@pelen/kit/ui` modules.
- Relying on an LLM judge alone for schema validity, latency/cost caps, or safety refusals instead of a deterministic `hardFail: true` scorer.
- Interpolating raw user prompts or model outputs into custom judge prompts without `<untrusted_*>` delimiters and `escapeUntrustedTag`.
- Comparing runs from different dataset revisions without checking `datasetRevision` or pinning an official baseline via `pinBaseline`.
- Passing unsanitized artifact URLs straight to `<img>`, `<audio>`, or `<video>` elements instead of using `safeArtifactUrl` or `@pelen/kit/ui` media components.
- Putting secrets or internal URLs into `defineCustomScorer` defaults, `notes`, `source` or `example`; every lab user can read them.
- Building a `RegExp` from a Scorer Parameter; compare normalized strings instead.

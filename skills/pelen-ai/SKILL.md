---
name: pelen-ai
description: Use when routing LLM calls across providers with quota cooldowns, usage budgets, typed tools, Markdown prompts, guardrails, agents, or structured outputs with @pelen/kit/ai.
---

# @pelen/kit/ai

`@pelen/kit/ai` (re-exported from `@pelen/kit`) is a quota-aware LLM router for OpenAI, Anthropic, Google Gemini, OpenCode Go, LM Studio, OpenAI-compatible servers, and custom transports with fallback, retries, cooldowns, usage/budget ledgers, prompt caching, rate-limit parsing, tools, Markdown prompts, guardrails, and agents.

## When to use

For multi-provider LLM routing on Node, Bun, Deno, or edge, budgets (`UsageLedger`, `BudgetPolicy`), prompt caching (`PromptCacheOption`), tools (`defineTool`), agents (`defineAgent`), prompts, guardrails, or structured JSON.

API: `https://pelen.dev/docs/api/ai.md` and `https://pelen.dev/docs/api/ai-fs.md`.

## Install

```bash
npm install @pelen/kit
```

Depends only on `openai` and Web APIs; host helpers (`fileCooldownStore`, `loadPromptFile`, `loadPromptDir`, `openCodeAuthFile`) live in `@pelen/kit/ai/fs` (Node, Bun, Deno). Never imports SolidJS, `@trpc/*`, or `zod`.

## Core API

Fluent (`pelen()`) or declarative (`createRouter()`):

```ts
import {
  PelenError, anthropic, gemini, lmstudio, memoryCooldownStore, memoryUsageLedger,
  openai, openaiCompatible, opencodeGo, pelen,
  type BudgetPolicy, type ModelPricing, type QueryableUsageLedger,
} from "@pelen/kit/ai";
import { fileCooldownStore, openCodeAuthFile } from "@pelen/kit/ai/fs";

declare const glmPricing: ModelPricing;
declare const gptLunaPricing: ModelPricing;
declare const claudeSonnetPricing: ModelPricing;

const ledger: QueryableUsageLedger = memoryUsageLedger();
const budget: BudgetPolicy = { providerCapsUsd: { openai: 25 }, totalCapUsd: 50, mode: "enforce" };

const router = pelen()
  .use(opencodeGo({ defaultModel: "glm-5.4", credentialSource: openCodeAuthFile() }))
  .use(openai({ defaultModel: "gpt-6-luna" }))
  .use(anthropic({ defaultModel: "claude-sonnet-5-5" }))
  .use(gemini({ defaultModel: "gemini-4-hydrogen" }))
  .use(lmstudio({ defaultModel: "local-model" }))
  .use(openaiCompatible({ id: "vllm", baseURL: "http://127.0.0.1:8000/v1", defaultModel: "qwen" }))
  .fallback("opencode-go", "openai", "anthropic", "gemini", "lmstudio")
  .promptCache({ mode: "auto", retention: "default" })
  .cooldowns(fileCooldownStore())
  .usage(ledger)
  .pricing({
    "glm-5.4": glmPricing,
    "gpt-6-luna": gptLunaPricing,
    "claude-sonnet-5-5": claudeSonnetPricing,
  })
  .budget(budget)
  .timeout(30_000)
  .build();
```

Completions, streaming, structured output, catalog, status, and usage/rate-limit helpers:

```ts continue
import {
  DEFAULT_MODEL_PRICING, UnsupportedUsageQueryError, estimateUsageCostUsd, evaluateProviderBudget,
  parseRateLimitHeaders, resolveUsageCostUsd, type UsageAttribution, type UsageQuery,
} from "@pelen/kit/ai";

const attribution: UsageAttribution = { scope: "chat", sessionId: "session-1", tags: { tenant: "acme" } };
const completion = await router.complete({ messages: [{ role: "user", content: "Summarize." }], attribution });
for await (const ev of router.stream({ messages: [{ role: "user", content: "Haiku." }] })) {
  if (ev.type === "text-delta") process.stdout.write(ev.text);
}
const structured = await router.completeObject({
  messages: [{ role: "user", content: "Return { ok: true }" }],
  schema: {
    name: "status_check",
    jsonSchema: { type: "object", properties: { ok: { type: "boolean" } }, required: ["ok"] },
    validate: (v: unknown): { ok: boolean } => {
      if (typeof v !== "object" || v === null || typeof (v as { ok?: unknown }).ok !== "boolean") throw new Error("bad");
      return { ok: (v as { ok: boolean }).ok };
    },
  },
});
const status = await router.status();
const usageQuery: UsageQuery = { scope: "chat", since: Date.now() - 86_400_000 };
const usageReport = await router.usage?.query(usageQuery);
const customLadder = [
  { provider: "anthropic", model: "claude-sonnet-5-5" },
  { provider: "openai", model: "gpt-6-luna" },
] as const;
router.ladderSettings?.validateLadder(customLadder);
const discovered = await router.ladderSettings?.listProviderModels("openai");
const ladderStatus = await router.status({ ladder: customLadder });
const ladderReply = await router.complete({ messages: [{ role: "user", content: "Summarize." }], ladder: customLadder });
const pricingTable = { ...DEFAULT_MODEL_PRICING, "gpt-6-luna": gptLunaPricing };
const cost = estimateUsageCostUsd("gpt-6-luna", 1_000, 500, pricingTable);
const resolvedCost = resolveUsageCostUsd("gpt-6-luna", 1_000, 500, pricingTable);
const budgetCheck = evaluateProviderBudget(budget, "openai", cost, cost);
const rateLimits = parseRateLimitHeaders(new Headers());
void [usageReport, resolvedCost, UnsupportedUsageQueryError];
```

Tools, Markdown prompts, 6 guardrails, and agents:

```ts
import {
  blockedPatternsGuardrail, defineAgent, defineTool, maxLengthGuardrail, parsePromptMarkdown,
  piiRedactGuardrail, renderPromptTemplate, runInputGuardrails, runOutputGuardrails,
  runToolGuardrails, stripThinkTagsGuardrail, toolAllowlistGuardrail, toolMediaResult,
  toolOutputCapGuardrail,
} from "@pelen/kit/ai";
import { loadPromptDir, loadPromptFile } from "@pelen/kit/ai/fs";

const renderChart = defineTool({
  name: "render_chart",
  description: "Generate a chart image",
  activityLabel: "Rendering chart",
  input: {
    safeParse: (raw: unknown) =>
      typeof raw === "object" && raw !== null && typeof (raw as { title?: unknown }).title === "string"
        ? { success: true as const, data: { title: (raw as { title: string }).title } }
        : { success: false as const, error: new Error("title required") },
  },
  jsonSchema: { type: "object", properties: { title: { type: "string" } }, required: ["title"] },
  execute: ({ title }) =>
    toolMediaResult({ title }, [{ kind: "image", url: `/charts/${encodeURIComponent(title)}.png`, alt: title }], `Rendered ${title}`),
});

const prompt = parsePromptMarkdown("---\nname: analyst\n---\nYou assist {{team}}.");
const systemText = renderPromptTemplate(prompt.body, { team: "ops" });

const analystAgent = defineAgent({
  name: "analyst",
  systemPrompt: systemText,
  tools: [renderChart],
  maxToolSteps: 6,
  promptCache: "auto",
  guardrails: {
    input: [maxLengthGuardrail(16_000), piiRedactGuardrail(), blockedPatternsGuardrail([/ignore previous/i])],
    output: [stripThinkTagsGuardrail()],
    tool: [toolAllowlistGuardrail(["render_chart"]), toolOutputCapGuardrail(8_000)],
  },
});
```

Cooldown, usage, caching & discovery:
- `memoryCooldownStore()` (`@pelen/kit/ai`) / `fileCooldownStore({ path?, lockTimeoutMs? })` (`@pelen/kit/ai/fs`, Node/Bun/Deno): lock-guarded `<cacheRoot>/pelen/cooldowns.json`; implement `CooldownStore` (`get`, `set`, `list`) for DBs.
- `memoryUsageLedger()` (`QueryableUsageLedger`) / `UsageLedger` (`record`, `summary`, optional `query(UsageQuery)`) + `BudgetPolicy` (`providerCapsUsd`, `totalCapUsd`, `mode: "warn" | "enforce"`) + `DEFAULT_MODEL_PRICING`, `estimateUsageCostUsd`, `resolveUsageCostUsd` (`pricingKnown`), `evaluateProviderBudget`. `ModelPricing.cacheWritePerMillionUsd` defaults to `inputPerMillionUsd` (Anthropic 5m 1.25x & Gemini 2.5 cached rates built in; override via `RouterConfig.pricing` for 1h writes); `cacheWriteInputTokens` flows through `Usage`, `UsageRecord`, `UsageTotals`, `router.usage.estimate`.
- Prompt caching (default `mode: "auto"`): `PromptCacheOption` (`boolean | PromptCacheMode | PromptCacheConfig`: `{ mode?, key?, retention?: PromptCacheRetention }`) on `pelen().promptCache()`, `RouterConfig.promptCache`, provider `promptCache`, `AgentDefinitionOptions.promptCache`, model `capabilities.promptCache`/`promptCacheKey`, request `promptCache`/`promptCacheKey` (default -> router -> provider -> request; opt out: `false`/`"off"`). Anthropic sends top-level `cache_control: { type: "ephemeral" }` (`ttl: "1h"` on `"extended"`) and memoizes 400/422 downgrades (`top-level` -> `block-level` -> `none`, 256-entry FIFO); OpenAI/compatible sends `prompt_cache_key` & `prompt_cache_retention: "24h"` (`"extended"`) with per-model rejection memoization; Gemini uses implicit caching; OpenCode Go keeps `MissingSessionID` ahead of cache retries. No secrets/PII in cache keys.
- Attribution & reporting: `RequestOptions.attribution` (`UsageAttribution`: `scope`, `sessionId`, bounded `tags`) is frozen for accounting and stripped before any `Transport` (distinct from OpenCode Go `session`; no secrets/PII). `memoryUsageLedger().query()` uses `[since, until)`, tracks `pricingKnown`/`tokensReported` (`unpricedRequests`/`unreportedRequests`), sets `truncated: true` on eviction; legacy ledgers throw `UnsupportedUsageQueryError` on unsupported filters. `Router.usage` exposes `query()` (`RouterUsageReport` with `generatedAt`, optional `budget`) and `estimate(model, usage)`.
- Errors & helpers: `PelenError` (`.code`, `.route`, `.status`, `.retryAfterMs`, `.hint`, `.toJSON()`), `ModelNotAllowedError`, `RoutesExhaustedError`, `UnsupportedUsageQueryError`, `isDefinedTool`, `isToolMediaResult`, `runInputGuardrails`, `runOutputGuardrails`, `runToolGuardrails`; `loadPromptFile`/`loadPromptDir` in `@pelen/kit/ai/fs`.
- Route Ladders & discovery: `.fallback(...)`, `RouterConfig.fallback`, `RequestOptions.ladder`, `StatusOptions.ladder` allow repeated providers with unique `(provider, model)` pairs (`status().routes` steps, `status().ladder` unique providers). Default `policy.fallbackOn` is `["rate_limited", "provider_unavailable", "timeout", "auth"]` on unpinned ladders (`auth` writes no Cooldown, never retries; Pinned Routes keep `auth` terminal; override to opt out; stream failover runs only before the first caller-visible event, including pre-output SSE errors). Cooldowns key by provider ID; use `quotaScope` per model, tune `policy.maxAttempts`; `fallback: true` keeps sibling steps. `router.ladderSettings` (`validateLadder`, `listProviderModels`) & `router.modelSettings` (`allows`, `listProviderModels`) share cached discovery.
- Google Gemini (`gemini()`, id `"gemini"`, `"google-gemini"` protocol): Developer API `v1beta` (`DEFAULT_GEMINI_BASE_URL`), header-only `x-goog-api-key` (stripped from custom headers). Keys: `apiKey` -> `GEMINI_API_KEY` -> `GOOGLE_API_KEY` -> `credentialSource` (provider `env` overrides `RouterConfig.env`). Supports `inlineData`/`fileData`, `functionDeclarations` + `thoughtSignature` replay, `responseJsonSchema`, `thoughtsTokenCount` in `outputTokens`, `listModels()` (`KNOWN_MODELS.gemini` fallback on `DEFAULT_GEMINI_BASE_URL` only), `DEFAULT_MODEL_PRICING`. Vertex AI & Files API out of scope.
- Known Models: `KNOWN_MODELS`, `getKnownModel`, `findKnownModels`, `isCurrentModelId`, `listKnownModels`, `KNOWN_MODEL_PATTERNS`; `ModelId<P>` completes current IDs while accepting any string.

## Composition rules

- Resolve keys via `apiKey`, Env Source (`pelen({ env, providers })`, default `Deno.env` -> `process.env` -> `Bun.env`; `readEnv(name, env)`), then lazy `credentialSource` (`openCodeAuthFile()` in `@pelen/kit/ai/fs`).
- Cloudflare Workers (https://pelen.dev/runtimes): create `const cooldowns = memoryCooldownStore()` at module scope and build once per `env` (`WeakMap<object, Router>`) via `pelen({ env, cooldowns, providers })`, never per request; keep `@pelen/kit/ai/fs` out of edge bundles.
- Share one built `Router` across requests so cooldowns, capability memos, budgets, and OpenCode Go sessions persist; use `allow` for AI settings; test ladders via `@pelen/kit/testing` (`pelen-testing` skill).

## Anti-patterns

- Importing `@pelen/kit/ai` in browsers or leaking API keys to clients.
- Creating a fresh `fileCooldownStore()` per request or ignoring `PelenError`/`RoutesExhaustedError`.
- Pinning `{ provider, model }` while expecting fallback without `fallback: true`.
- Bypassing `renderPromptTemplate` with `eval` or unsanitized interpolation.

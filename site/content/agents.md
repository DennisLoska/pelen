# Agents & tools

Build tool-using agents on `@pelen/kit/ai` with zero extra dependencies. Combine validated tools, Markdown prompt templates, 6 built-in guardrails, and spend governance on one router.

## Validated tools

`defineTool` creates a `DefinedTool` that validates arguments before `execute` runs using any Zod-like (`safeParse`), Standard Schema v1 (`~standard`), or JSON Schema validator. If you already use Zod v4, [`zodChatTool`](rpc.md) from `@pelen/kit/rpc/server` wraps `defineTool` with automatic Draft-07 JSON Schema generation.

```ts
import { defineTool, toolMediaResult } from "@pelen/kit/ai";

export const renderChart = defineTool({
  name: "render_chart",
  description: "Generate a PNG chart and return its summary.",
  jsonSchema: {
    type: "object",
    properties: { metric: { type: "string" } },
    required: ["metric"],
  },
  activityLabel: "Rendering chart...",
  execute: async (input: { metric: string }) =>
    toolMediaResult(
      { metric: input.metric, peak: 94.2 },
      [
        {
          kind: "image",
          url: `/charts/${encodeURIComponent(input.metric)}.png`,
          title: `${input.metric} trend`,
          alt: `Line chart for ${input.metric}`,
        },
      ],
      `Rendered ${input.metric} chart`,
    ),
});
```

`toolMediaResult(data, media, summary?)` returns only `data` to the model while `createChatEngine` validates and streams `media` events to the UI. For application-defined Custom Parts, wrap the result in `toolCustomResult` from `@pelen/kit/chat/server` (see [Chat](chat.md)).

## Markdown prompt templates

Store prompts as version-controlled `.md` files with YAML frontmatter and Mustache placeholders (`{{var}}`, `{{#if}}`, `{{#each}}`, `{{> partial}}`). Rendering uses a pure AST evaluator with zero `eval` / `new Function` and prototype-pollution guards.

```markdown
---
name: studio-assistant
version: 1
---
You are {{appName}}, helping {{user.name}}.
{{#if guidelines}}
Follow these rules:
{{#each guidelines}}- {{this}}
{{/each}}{{/if}}
```

Parse inline Markdown with `parsePromptMarkdown` and `renderPromptTemplate`, or load prompt files from disk via `@pelen/kit/ai/fs`:

```ts continue
import { parsePromptMarkdown, renderPromptTemplate } from "@pelen/kit/ai";
import { loadPromptDir, loadPromptFile } from "@pelen/kit/ai/fs"; // Node, Bun, Deno

// Parse and render an inline prompt:
const parsed = parsePromptMarkdown("---\nname: helper\n---\nHello {{name}}!");
const text = renderPromptTemplate(parsed.body, { name: "Ada" }, { strict: true });

// Load from disk with path-traversal and symlink-escape guards:
const prompt = await loadPromptFile("assistant.md", { baseDir: "./prompts" });
const allPrompts = await loadPromptDir("./prompts");
```

## Built-in guardrails

Six composable guardrails cover input, tool calls, and streaming output:

| Guardrail | Stage | Behavior |
| --- | --- | --- |
| `maxLengthGuardrail(maxChars)` | Input | Blocks messages longer than `maxChars` characters. |
| `piiRedactGuardrail()` | Input | Redacts emails, phones, SSNs, cards, API keys, and Bearer tokens to `[REDACTED_*]`. |
| `blockedPatternsGuardrail(patterns, reason?)` | Input | Blocks messages matching any disallowed string or `RegExp`. |
| `toolAllowlistGuardrail(allowed)` | Tool (`before`) | Blocks tool calls outside `allowed`. |
| `toolOutputCapGuardrail(maxChars)` | Tool (`after`) | Truncates serialized tool output past `maxChars` characters. |
| `stripThinkTagsGuardrail()` | Output (`streamingSafe`) | Strips `<think>...</think>` across arbitrary stream chunks. |

Run guardrails standalone via `runInputGuardrails`, `runOutputGuardrails`, and `runToolGuardrails`.

## Composing an agent

`defineAgent` bundles `systemPrompt` (string, `PromptTemplate`, or async resolver), tools, guardrails, optional route pin, `maxToolSteps`, and optional `promptCache` (`AgentDefinitionOptions.promptCache`, exposed as `AgentDefinition.promptCache` and overridable per chat engine via `CreateChatEngineOptions.promptCache`) into an `AgentDefinition`:

```ts continue
import {
  blockedPatternsGuardrail,
  defineAgent,
  maxLengthGuardrail,
  piiRedactGuardrail,
  stripThinkTagsGuardrail,
  toolAllowlistGuardrail,
  toolOutputCapGuardrail,
} from "@pelen/kit/ai";
import { createChatHandler, memorySessionStore } from "@pelen/kit/chat/server";

// Host-provided: the router built in your server setup.
declare const router: import("@pelen/kit/ai").Router;

// Uses `prompt` (loaded via loadPromptFile above) and `renderChart` (defined via defineTool above).
export const supportAgent = defineAgent({
  name: "support-agent",
  description: "Answers product questions and renders metric charts.",
  systemPrompt: prompt,
  tools: [renderChart],
  maxToolSteps: 4,
  promptCache: { mode: "auto", retention: "default" },
  guardrails: {
    input: [
      maxLengthGuardrail(8000),
      piiRedactGuardrail(),
      blockedPatternsGuardrail([/ignore previous instructions/i]),
    ],
    tool: [
      toolAllowlistGuardrail(["render_chart"]),
      toolOutputCapGuardrail(16_000),
    ],
    output: [stripThinkTagsGuardrail()],
  },
});

export const handleChat = createChatHandler({
  router,
  agent: supportAgent,
  store: memorySessionStore(),
});
```

## Usage ledger and budgets

Track spend behind `UsageLedger`, enforce caps with `BudgetPolicy`, and normalize rate-limit headers with `parseRateLimitHeaders` (see [Usage attribution and cost tracking](ai.md#usage-attribution-and-cost-tracking) for scoped queries and attribution tags). `ModelPricing` uses USD per million tokens (`inputPerMillionUsd`, `outputPerMillionUsd`, optional `cachedInputPerMillionUsd`, and optional `cacheWritePerMillionUsd` defaulting to `inputPerMillionUsd`); `UsageRecord` and `UsageTotals` track `cacheWriteInputTokens` alongside `cachedInputTokens`. Supply your contracted rates instead of relying on built-in legacy defaults.

```ts
import {
  anthropic,
  memoryUsageLedger,
  openai,
  parseRateLimitHeaders,
  pelen,
  type BudgetPolicy,
  type ModelPricing,
} from "@pelen/kit/ai";

// Host-provided: upstream response and your contracted per-million-token USD rates.
declare const response: Response;
declare const claudeSonnetPricing: ModelPricing;
declare const gptLunaPricing: ModelPricing;

const usageLedger = memoryUsageLedger();
const budget: BudgetPolicy = {
  providerCapsUsd: { openai: 5.0, anthropic: 10.0 },
  totalCapUsd: 12.0,
  mode: "enforce", // or "warn"
};

const router = pelen()
  .use(anthropic({ defaultModel: "claude-sonnet-5-5" }))
  .use(openai({ defaultModel: "gpt-6-luna" }))
  .fallback("anthropic", "openai")
  .usage(usageLedger)
  // Supply contracted USD-per-million rates so ledger totals and enforce caps stay accurate.
  .pricing({
    "claude-sonnet-5-5": claudeSonnetPricing,
    "gpt-6-luna": gptLunaPricing,
  })
  .budget(budget)
  .build();

const summary = await usageLedger.summary({ provider: "anthropic" });
const report = await router.usage?.query({ provider: "anthropic" });
console.log(summary.requests, report?.totals.estimatedCostUsd);

// Normalize OpenAI, Anthropic, or credit/balance response headers:
const limits = parseRateLimitHeaders(response.headers);
console.log(limits?.remainingRequests, limits?.resetAt);
```

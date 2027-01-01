# AI router

`@pelen/kit/ai` is a quota-aware LLM router with `openai` as its sole runtime dependency. It routes completions, streaming, and structured output along a fallback ladder and cools down rate-limited providers.

## Quickstart

```ts
import { anthropic, openai, pelen } from "@pelen/kit/ai";

const router = pelen()
  .use(openai({ defaultModel: "gpt-6-luna" }))
  .use(anthropic({ defaultModel: "claude-sonnet-5-5" }))
  .fallback("openai", "anthropic")
  .build();

const completion = await router.complete({
  messages: [{ role: "user", content: "Summarize this diff." }],
});
```

Also exported from the root `@pelen/kit` Entry Point; filesystem helpers live in `@pelen/kit/ai/fs` (Node, Bun, Deno; see [Runtimes](runtimes.md)).

Credentials resolve from `OPENAI_API_KEY`, `ANTHROPIC_API_KEY`, `GEMINI_API_KEY` / `GOOGLE_API_KEY`, and OpenCode Go env vars. Build one router and share it across requests so cooldowns persist.

## Providers

| Factory | Provider |
| --- | --- |
| `openai({ defaultModel })` | OpenAI |
| `anthropic({ defaultModel })` | Anthropic Messages API |
| `gemini({ defaultModel })` | Google Gemini Developer API (`google-gemini` protocol) |
| `opencodeGo({ defaultModel })` | OpenCode Go |
| `lmstudio({ defaultModel })` | Local LM Studio server |
| `openaiCompatible({ id, baseURL, defaultModel })` | Any OpenAI-compatible server (vLLM, Ollama, ...) |
| `custom({ id, defaultModel, transport })` | Custom `Transport`; ideal for deterministic tests |

Restrict user-selectable models with each provider's `allow` list. Blocked models throw `ModelNotAllowedError`.

## Google Gemini

`gemini()` connects to the Gemini Developer API (`v1beta`, `DEFAULT_GEMINI_BASE_URL`) over the native `"google-gemini"` protocol via `fetch` with zero extra SDKs. Default provider ID is `"gemini"` (pass `id` for multiple endpoints).

```ts
import { DEFAULT_GEMINI_BASE_URL, gemini, pelen } from "@pelen/kit/ai";

const router = pelen()
  .use(gemini({ defaultModel: "gemini-4-hydrogen", allow: ["gemini-*"], baseURL: DEFAULT_GEMINI_BASE_URL }))
  .build();

const reply = await router.complete({
  messages: [{ role: "user", content: "Summarize this diff." }],
});
```

| Capability | Behavior |
| --- | --- |
| Auth & credentials | `x-goog-api-key` header only. Resolves `apiKey` -> `GEMINI_API_KEY` -> `GOOGLE_API_KEY` -> lazy `credentialSource`. |
| Multimodal inputs | Base64 -> `inlineData`; URL -> `fileData` (`fileUri`, no transport download); PDF/audio/video via `{ type: "file", source, mediaType }`. |
| Tools & replay | Native `functionDeclarations` (`parametersJsonSchema`) and `functionCallingConfig`; preserves thought signatures in `ToolCall.providerMetadata?.gemini?.thoughtSignature`. |
| Structured output | Native `responseJsonSchema` (`json_schema`) and `application/json` (`json_object`); `completeObject()` falls back to `json_object` then prompt extraction. |
| Reasoning & usage | `reasoning: "preserve"` (default) exposes `Completion.reasoning` and `reasoning-delta`; `"strip"` removes thoughts and `<think>`. `usage.outputTokens` includes `thoughtsTokenCount` (`usage.reasoningTokens`). |
| Discovery & pricing | Paginates `/models` (`generateContent`) with `KNOWN_MODELS.gemini` fallback. Override `DEFAULT_MODEL_PRICING` via `RouterConfig.pricing` or `.pricing(...)`. |

**Gotchas:**

- `x-goog-api-key` is reserved and stripped from custom headers. Unconfigured routes skip on ladders, pinned calls fail with `auth` `PelenError`, and provider-level `env: {}` blocks runtime env fallback.
- Custom proxy `baseURL`s never inherit Google's static `KNOWN_MODELS.gemini` fallback list.
- Targets the Gemini Developer API (`v1beta`) only; Vertex AI auth and Gemini Files API uploads are out of scope.

## Fallback ladders and cooldowns

`.fallback(...)` orders routes by provider ID (using `defaultModel`) or `{ provider, model }`. On unpinned ladders, the default `policy.fallbackOn` advances to the next eligible route on `rate_limited`, `provider_unavailable`, `timeout`, and `auth` (for example HTTP 401/403 credential or workspace model-access denials, plus pre-output structured SSE errors). Rate-limit and provider-unavailable errors also record a cooldown in a `CooldownStore`, whereas `auth` advances immediately without writing a cooldown or retrying the same route:

- `memoryCooldownStore()`: in-process store for serverless functions and tests.
- `fileCooldownStore({ path?, lockTimeoutMs? })` (`@pelen/kit/ai/fs`, Node/Bun/Deno): lock-guarded JSON at `$XDG_CACHE_HOME/pelen/cooldowns.json` (or `~/.cache/pelen/cooldowns.json`).
- Custom store: implement `{ get, set, list }` against Redis, SQLite, Postgres, or KV/D1.

Combine a fallback ladder with disk-backed cooldowns and a per-request timeout (`openCodeAuthFile()` is covered under [Credential Source](#credential-source)):

```ts
import { opencodeGo, openai, pelen } from "@pelen/kit/ai";
import { fileCooldownStore, openCodeAuthFile } from "@pelen/kit/ai/fs";

const router = pelen()
  .use(opencodeGo({ defaultModel: "glm-5.4", credentialSource: openCodeAuthFile() }))
  .use(openai({ defaultModel: "gpt-6-luna" }))
  .fallback("opencode-go", "openai")
  .cooldowns(fileCooldownStore())
  .timeout(30_000)
  .build();
```

Pinning `{ provider, model }` (or passing `fallback: false`) disables fallback unless `fallback: true` is passed, keeping `auth` terminal so callers receive direct `PelenError("auth")` diagnostics. Callers who want strict fail-fast on `auth` across unpinned ladders can override `policy.fallbackOn` to opt out. During streaming, fallback is permitted only before the first caller-visible event is emitted; any error after output has started terminates the stream. If every route fails or is cooling down, the router throws `RoutesExhaustedError`.

Pass `RequestOptions.ladder` to override the fallback ladder on a single call, or `StatusOptions.ladder` to inspect a candidate ladder's readiness. Use `router.ladderSettings` to validate ladders and discover provider models without mutating cooldowns, and `router.modelSettings` to check allowlists and model inventory across registered providers:

```ts continue
import type { RouteLadder } from "@pelen/kit/ai";

const customLadder: RouteLadder = [
  { provider: "openai", model: "gpt-6-luna" },
  { provider: "opencode-go", model: "glm-5.4" },
];

router.ladderSettings?.validateLadder(customLadder);
const discovered = await router.ladderSettings?.listProviderModels("openai");
const ladderStatus = await router.status({ ladder: customLadder });

const ladderCompletion = await router.complete({
  messages: [{ role: "user", content: "Summarize this diff." }],
  ladder: customLadder,
});

const candidate = { provider: "openai", model: "gpt-6.2-sol" };
if (router.modelSettings?.allows(candidate)) {
  const inventory = await router.modelSettings.listProviderModels("openai");
  console.log(inventory.models.map((m) => m.id), inventory.issues);
}
```

### Repeating a provider

A ladder may repeat a provider with different models as long as each `(provider, model)` pair is unique:

```ts
import { anthropic, openai, opencodeGo, pelen, type Route } from "@pelen/kit/ai";

const perModelQuota = ({ provider, model }: Route) => `${provider}/${model}`;

const router = pelen()
  .use(opencodeGo({ defaultModel: "glm-5.4", quotaScope: perModelQuota }))
  .use(anthropic({ defaultModel: "claude-sonnet-5-5" }))
  .use(openai({ defaultModel: "gpt-6.2-sol", quotaScope: perModelQuota }))
  .fallback(
    "opencode-go",
    { provider: "opencode-go", model: "claude-haiku-5-5" },
    "anthropic",
    "openai",
    { provider: "openai", model: "gpt-6-luna" },
  )
  .build();
```

- **Cooldowns:** Default keys use the provider ID, skipping later steps for that provider. Set `quotaScope` to isolate cooldowns per model.
- **Attempts:** Still bounded by `policy.maxAttempts` (default `8`) and per-provider `timeoutMs`.
- **Pins:** Pinning with `fallback: true` tries the pinned route first, replacing a single-step provider in the remaining ladder or deduplicating only the matching `(provider, model)` pair when repeated.

Test ladders without network calls using Scripted Providers and the Test Clock in the [Testing kit](testing.md).

## Streaming

`router.stream()` yields typed events (`text-delta`, `reasoning-delta`, `tool-call`, and `done`) as responses arrive:

```ts continue
for await (const event of router.stream({
  messages: [{ role: "user", content: "Stream a haiku." }],
})) {
  if (event.type === "text-delta") process.stdout.write(event.text);
}
```

## Structured output

Pass a JSON Schema and validator to `router.completeObject()`. With Zod v4, use `zodStructuredSchema` from `@pelen/kit/rpc` instead of writing `validate` by hand (see [RPC](rpc.md)).

```ts continue
const result = await router.completeObject({
  messages: [{ role: "user", content: "Return { ok: true }" }],
  schema: {
    name: "status_check",
    jsonSchema: { type: "object", properties: { ok: { type: "boolean" } }, required: ["ok"] },
    validate: (value): { ok: boolean } => {
      if (typeof value !== "object" || value === null || !("ok" in value) || typeof value.ok !== "boolean") {
        throw new Error("Expected { ok: boolean }");
      }
      return { ok: value.ok };
    },
  },
});
```

## Embeddings

`router.embed()` turns text into vectors on its own ladder, separate from the chat ladder:

```ts
import { lmstudio, openaiCompatible, pelen } from "@pelen/kit/ai";

const router = pelen()
  .use(lmstudio({ defaultModel: "local-chat-model" }))
  .use(openaiCompatible({ id: "cloud", baseURL: "https://example.com/v1", defaultModel: "chat-model" }))
  .embedding({
    routes: [
      { provider: "lmstudio", model: "text-embedding-nomic-embed-text-v1.5" },
      { provider: "cloud", model: "nomic-embed-text-v1.5" },
    ],
    models: [
      { provider: "lmstudio", id: "text-embedding-nomic-embed-text-v1.5", label: "Local", space: "nomic-v1.5" },
      { provider: "cloud", id: "nomic-embed-text-v1.5", label: "Cloud", space: "nomic-v1.5" },
    ],
  })
  .build();

const { embeddings, space, route } = await router.embed({ input: ["first text", "second text"] });
```

- **One Embedding Space per ladder.** Vectors from different models cannot be compared, so all steps must share one space. It defaults to the model ID, or `id@dimensions` when you request `dimensions`. Declare the same `space` only for hosts that serve the same model weights. A mixed ladder throws `configuration` at build time and `invalid_request` per request.
- **Store `space` with your index.** When it changes, re-index before you query.
- **Defaults.** Without `routes`, the ladder has one step: your `models` entry marked `default`, else your first entry, else the first registered provider with a known embedding model (`KNOWN_EMBEDDING_MODELS`). A chat `defaultModel` is never used. Anthropic has no embeddings API and rejects with `unsupported_capability`.
- **Separate cooldowns.** `embed()` cools down `provider:embedding`, so a chat rate limit does not block embeddings or the reverse. An explicit `quotaScope` always wins, and its cooldowns then also show in `router.status()`.
- **Allowlists.** A provider's `allow` list covers chat models only. Restrict embedding models with `embedding.routes`.
- **Pinning.** Pass `provider` or `model` (also `provider/model`) to use exactly one route, or `routes` for a ladder of your own.
- **Usage.** Calls are recorded in the usage ledger with `outputTokens: 0`, including the reported tokens of failed calls. Long lists are split into batches (2,048 texts for OpenAI-style APIs, 100 for Gemini).
- **Gemini.** `gemini-embedding-001` does not normalize shortened vectors. Normalize them yourself before comparing by dot product.

LM Studio must have the model loaded or just-in-time loading enabled. Otherwise the route fails with `provider_unavailable` and a hint to load the model. Loading a large model can take a while, so raise `embedding.timeoutMs` when you rely on just-in-time loading.

## Capability settings

`router.capabilitySettings` exposes `embedding`, `image` and `transcription` with the same three operations, so a settings page can treat them alike:

```ts
import { openai, pelen } from "@pelen/kit/ai";

const router = pelen()
  .use(openai({ defaultModel: "gpt-6-luna" }))
  .image({ routes: [{ provider: "openai", model: "gpt-image-2.6-sunburst" }] })
  .build();

const settings = router.capabilitySettings?.embedding;
const status = await settings?.status(); // providers, catalog and ladder
const discovered = await settings?.listProviderModels("openai", { refresh: true });
settings?.validateRoutes([{ provider: "openai", model: "text-embedding-3-large" }]); // throws when invalid
```

All capabilities share one `/v1/models` probe and its cache with chat discovery. `lmstudio()` also reads LM Studio's native `/api/v1/models`, so embedding models that are downloaded but not loaded appear with `loaded: false`. The Router lists and validates image models (`KNOWN_IMAGE_MODELS`), but your application generates the images.

## Environment

Providers resolve keys in order:

1. Explicit `apiKey` on the provider factory.
2. **Env Source:** defaults to `Deno.env` -> `process.env` -> `Bun.env`. Accepts a record, a `.get(name)` object (`Deno.env`, `Map`), or a lookup function.
3. **Credential Source:** optional lazy `credentialSource` hook called at request time.

Where there is no process environment, such as Cloudflare Workers, pass bindings explicitly:

```ts
import { memoryCooldownStore, openai, pelen, readEnv, type Router } from "@pelen/kit/ai";

// Module scope: requests served by this isolate share one router and its cooldowns.
const cooldowns = memoryCooldownStore();
const routers = new WeakMap<object, Router>();

export default {
  async fetch(request: Request, env: Record<string, unknown>): Promise<Response> {
    if (readEnv("OPENAI_API_KEY", env) === undefined) return new Response("Not configured", { status: 503 });
    // Require auth before spending your API key (`wrangler secret put API_TOKEN`).
    const token = readEnv("API_TOKEN", env);
    if (!token || request.headers.get("authorization") !== `Bearer ${token}`) {
      return new Response("Unauthorized", { status: 401 });
    }
    let router = routers.get(env);
    if (router === undefined) {
      router = pelen({ env, cooldowns, providers: [openai({ defaultModel: "gpt-6-luna" })] });
      routers.set(env, router);
    }
    const completion = await router.complete({ messages: [{ role: "user", content: await request.text() }] });
    return Response.json({ text: completion.text });
  },
};
```

Build one router per `env`, never per request, so cooldowns survive across requests. Use a KV- or D1-backed `CooldownStore` to share cooldowns across isolates.

### Credential Source

On Node, Bun, and Deno, read OpenCode's `auth.json` lazily via `openCodeAuthFile()` from `@pelen/kit/ai/fs`:

```ts
import { opencodeGo, pelen } from "@pelen/kit/ai";
import { openCodeAuthFile } from "@pelen/kit/ai/fs";

const router = pelen()
  .use(opencodeGo({ defaultModel: "glm-5.4", credentialSource: openCodeAuthFile() }))
  .build();
```

Missing keys on pinned requests throw an `auth` `PelenError` whose `hint` lists checked sources, never values. See [Runtimes](runtimes.md) for per-runtime setup and Deno permissions.

## Prompt caching

`@pelen/kit/ai` enables cost-efficient prompt caching by default (`mode: "auto"`, `retention: "default"`) across all built-in providers:

- **Anthropic (`anthropic-messages`):** sends top-level `cache_control: { type: "ephemeral" }` by default (adding `ttl: "1h"` when `retention: "extended"`). On HTTP 400 or 422 cache rejections, automatically downgrades `ttl` and placement (`top-level` -> `block-level` with up to 3 breakpoints on `system`, the last tool, and the last cacheable message block -> `none`) with bounded 256-entry FIFO per-model memoization so future calls skip rejected features immediately.
- **OpenAI and OpenAI-compatible (`openai-chat`):** forwards `prompt_cache_key` (when configured or supplied by the Chat Engine) and `prompt_cache_retention: "24h"` (only when `retention: "extended"`). Memoizes HTTP 400 or 422 rejections per model (matched by `param` or error message) so incompatible endpoints do not pay repeated failed round-trips.
- **Google Gemini (`google-gemini`):** relies on automatic implicit prefix caching via deterministic request serialization (no explicit `/cachedContents` lifecycle needed).
- **OpenCode Go:** inherits OpenAI and Anthropic caching while keeping `MissingSessionID` diagnostics strictly ahead of cache fallback retries.

Configure caching with the unified `PromptCacheOption` (`boolean | PromptCacheMode | PromptCacheConfig`, where `PromptCacheMode` is `"auto" | "off"` and `PromptCacheConfig` accepts optional `mode`, `key`, and `retention: PromptCacheRetention`, either `"default"` or `"extended"`):

- **Layers:** set at the Router (`pelen().promptCache(...)` or `RouterConfig.promptCache`), Provider (`promptCache`), Model (`capabilities: { promptCache: false }` or `capabilities: { promptCacheKey: false }`), or Request (`promptCache` or `promptCacheKey`) layer.
- **Precedence:** default -> router -> provider -> request for `mode` and `retention`; `request.promptCache.key` -> `request.promptCacheKey` -> provider `promptCache.key` -> router `promptCache.key` for cache keys.
- **Opt-out:** pass `promptCache: false` or `promptCache: "off"` at any layer to suppress all provider cache directives and `prompt_cache_key`.
- **Key safety:** never place secrets, credentials, or raw prompt text in custom cache keys.

**Usage and pricing:** `ModelPricing.cacheWritePerMillionUsd` bills cache-creation tokens separately from regular and cached input tokens (defaulting to `inputPerMillionUsd` when omitted). Built-in `DEFAULT_MODEL_PRICING` ships Anthropic 5-minute 1.25x cache-write defaults, Gemini 2.5 cached input defaults, and dated list rates for `muse-ember-1.1`, `deepseek-v4.1-flash` (peak rate) and `claude-haiku-5-5` (prompts up to 100,000 tokens); override `cacheWritePerMillionUsd` in `RouterConfig.pricing` when running 1-hour Anthropic writes. `cacheWriteInputTokens` is surfaced on `Usage`, `UsageRecord`, `UsageTotals`, `resolveUsageCostUsd`, `estimateUsageCostUsd`, and `router.usage.estimate`.

```ts
import {
  anthropic,
  memoryUsageLedger,
  openai,
  pelen,
  type ModelPricing,
  type PromptCacheOption,
} from "@pelen/kit/ai";

const extendedCache: PromptCacheOption = { mode: "auto", retention: "extended" };
const claudePricing: ModelPricing = {
  inputPerMillionUsd: 3,
  outputPerMillionUsd: 15,
  cachedInputPerMillionUsd: 0.3,
  cacheWritePerMillionUsd: 6, // custom 1-hour write rate override
};

const cachedRouter = pelen()
  .use(anthropic({ defaultModel: "claude-sonnet-5-5" }))
  .use(openai({ defaultModel: "gpt-6-luna", promptCache: { mode: "auto", key: "docs-v1" } }))
  .fallback("anthropic", "openai")
  .promptCache(extendedCache)
  .usage(memoryUsageLedger())
  .pricing({ "claude-sonnet-5-5": claudePricing })
  .build();

const reply = await cachedRouter.complete({
  messages: [{ role: "user", content: "Summarize this release." }],
  // Opt out for a single request when needed:
  promptCache: "off",
});

const estimatedUsd = cachedRouter.usage?.estimate("claude-sonnet-5-5", {
  inputTokens: 10_000,
  outputTokens: 400,
  cachedInputTokens: 6_000,
  cacheWriteInputTokens: 2_000,
});
console.log(reply.usage?.cacheWriteInputTokens, estimatedUsd);
```

## Usage attribution and cost tracking

Attach `UsageAttribution` (`scope`, optional `sessionId`, bounded string `tags`) to `complete`, `stream`, or `completeObject` to group usage by feature (`"chat"`, `"eval"`, or custom `UsageScope`) or tenant:

- **Privacy:** Attribution is cloned and frozen for the `UsageLedger`, stripped before any `Transport` call, and separate from OpenCode Go's `RequestOptions.session`. Never put secrets or unbounded PII in `tags` or `sessionId`.
- **Queryable ledgers (`QueryableUsageLedger`):** `memoryUsageLedger()` implements `query(filter?: UsageQuery)` returning `UsageReport` (`totals`, `byProvider`, `byModel`, `byScope`, `truncated`) over half-open `[since, until)` `UsageWindow`s.
- **Pricing coverage:** `UsageRecord` tracks `pricingKnown` and `tokensReported` (`unpricedRequests`, `unreportedRequests` on `UsageTotals`). `resolveUsageCostUsd` separates known `$0` rates from unlisted models.
- **Router facade:** `router.usage` exposes `query(filter)` (returning `RouterUsageReport` with `generatedAt` and optional `budget`) and `estimate(model, usage)`.
- **Legacy ledgers:** Two-method `UsageLedger` stores serve global, `provider`, and `since` queries, throwing `UnsupportedUsageQueryError` on unsupported filters (`until`, `model`, `scope`, `sessionId`, `tags`).

Record attributed usage:

```ts
import {
  memoryUsageLedger,
  openai,
  pelen,
  type ModelPricing,
  type QueryableUsageLedger,
  type UsageAttribution,
} from "@pelen/kit/ai";

declare const gptLunaPricing: ModelPricing;

const ledger: QueryableUsageLedger = memoryUsageLedger({ maxEntries: 5_000 });
const router = pelen()
  .use(openai({ defaultModel: "gpt-6-luna" }))
  .usage(ledger)
  .pricing({ "gpt-6-luna": gptLunaPricing })
  .build();

const attribution: UsageAttribution = {
  scope: "chat",
  sessionId: "session-42",
  tags: { tenant: "acme" },
};

await router.complete({
  messages: [{ role: "user", content: "Summarize this diff." }],
  attribution,
});
```

Query usage and estimate costs:

```ts continue
import {
  DEFAULT_MODEL_PRICING,
  UnsupportedUsageQueryError,
  resolveUsageCostUsd,
  type UsageQuery,
} from "@pelen/kit/ai";

const query: UsageQuery = {
  scope: "chat",
  since: Date.now() - 86_400_000,
  until: Date.now() + 1,
};

try {
  const report = await router.usage?.query(query);
  console.log(report?.totals.totalTokens, report?.byModel, report?.truncated);
} catch (err) {
  if (err instanceof UnsupportedUsageQueryError) {
    console.warn("Backing ledger does not support scoped query filters.");
  }
}

const resolved = resolveUsageCostUsd("gpt-6-luna", 2_000, 500, {
  ...DEFAULT_MODEL_PRICING,
  "gpt-6-luna": gptLunaPricing,
});
console.log(resolved.costUsd, resolved.pricingKnown);
```

## Model IDs

`KNOWN_MODELS` is a static lifecycle table (`current`, `deprecated`, `retired`) for OpenAI, Anthropic, Google Gemini, and OpenCode Go. Built-in factories type `defaultModel` as `ModelId<P>`, autocompleting `CurrentModelId` values while still accepting any string (`openaiCompatible()` and `custom()` stay `string`).

```ts
import { findKnownModels, getKnownModel, isCurrentModelId, KNOWN_MODEL_PATTERNS, listKnownModels, openai } from "@pelen/kit/ai";

const provider = openai({ defaultModel: "gpt-6.2-sol" });
const info = getKnownModel("anthropic", "claude-sonnet-5-5"); // info?.lifecycle === "current"

if (!isCurrentModelId("openai", provider.defaultModel)) {
  console.warn(`Replace with ${getKnownModel("openai", provider.defaultModel)?.replacement}`);
}

const glmProviders = findKnownModels("glm-5.4").map((m) => m.provider); // ["opencode-go"]
const looksLikeOpenAI = KNOWN_MODEL_PATTERNS.openai.some((re) => re.test("gpt-6-luna"));
const currentOpenCode = listKnownModels({ provider: "opencode-go", lifecycle: "current" }).map((m) => m.id);
```

## Catalog and status

Inspect allowed models and live provider health (including active cooldowns) directly from the router:

```ts
import type { Router } from "@pelen/kit/ai";

declare const router: Router;

const models = await router.listModels(); // allowed models per provider
const status = await router.status(); // readiness and active cooldowns
```

`createAiSettingsHandler` (`@pelen/kit/chat/server`) turns these into the snapshot consumed by the [AI settings blocks](components.md#ai-settings-blocks).

## Declarative config

Pass a single `RouterConfig` object to `createRouter(config)` or `pelen(config)` when providers and fallback ladders come from configuration:

```ts
import { anthropic, createRouter, openai } from "@pelen/kit/ai";

export const router = createRouter({
  providers: [openai({ defaultModel: "gpt-6-luna" }), anthropic({ defaultModel: "claude-sonnet-5-5" })],
  fallback: ["openai", "anthropic"],
});
```

## Errors

| Error | Meaning |
| --- | --- |
| `PelenError` | Typed error with `.code` (`auth`, `rate_limited`, `timeout`, `provider_unavailable`, ...), `.route`, `.status`, `.retryAfterMs`, and `.toJSON()`. |
| `ModelNotAllowedError` | Requested model is outside the provider's `allow` list. |
| `RoutesExhaustedError` | Every eligible route failed or is cooling down. |
| `UnsupportedUsageQueryError` | Legacy two-method `UsageLedger` received filter fields it cannot evaluate. |

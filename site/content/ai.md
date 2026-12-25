# AI router

`@pelen/kit/ai` (also exported from the root `@pelen/kit` Entry Point) is a quota-aware LLM Router built on Web-standard APIs with `openai` as its only runtime dependency. It routes completions, streaming, and structured output along a fallback ladder, puts rate-limited providers into cooldown, and retries on the next eligible route. Filesystem helpers live in the Host Entry Point `@pelen/kit/ai/fs` (Node, Bun, Deno); see [Runtimes](/runtimes) for edge bundle coverage.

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

Credentials are read from the server environment (`OPENAI_API_KEY`, `ANTHROPIC_API_KEY`, `GEMINI_API_KEY` / `GOOGLE_API_KEY`, and the OpenCode Go variables). Build one router and share it across requests so cooldown state stays consistent.

## Environment

Each provider resolves its key from an explicit `apiKey`, then the Env Source, then an optional Credential Source. Without an explicit `env`, pelen reads `Deno.env`, then `process.env`, then `Bun.env`. An Env Source is a record (`process.env`, `Bun.env`, Workers bindings), an object with `.get(name)` (`Deno.env`, a `Map`), or a lookup function. Where there is no process environment, such as Cloudflare Workers, pass the bindings explicitly:

```ts
import { memoryCooldownStore, openai, pelen, readEnv, type Router } from "@pelen/kit/ai";

// Module scope: requests served by this isolate share one router and its cooldowns.
const cooldowns = memoryCooldownStore();
const routers = new WeakMap<object, Router>();

export default {
  async fetch(request: Request, env: Record<string, unknown>): Promise<Response> {
    if (readEnv("OPENAI_API_KEY", env) === undefined) return new Response("Not configured", { status: 503 });
    // Without an auth check, anyone who finds the URL can spend your API key (`wrangler secret put API_TOKEN`).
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

Build the router once per `env`, not per request: a per-request router starts with an empty cooldown store and immediately retries rate-limited providers. In-memory cooldowns are per isolate; pass a KV- or D1-backed `CooldownStore` to share state across isolates.

A Credential Source is a lazy `credentialSource` hook called at request time when neither `apiKey` nor the Env Source supplies a key. On Node, Bun and Deno, read OpenCode's `auth.json` with `openCodeAuthFile()` from `@pelen/kit/ai/fs`:

```ts
import { opencodeGo, pelen } from "@pelen/kit/ai";
import { openCodeAuthFile } from "@pelen/kit/ai/fs";

const router = pelen()
  .use(opencodeGo({ defaultModel: "glm-5.4", credentialSource: openCodeAuthFile() }))
  .build();
```

When a pinned request finds no key, it fails with an `auth` `PelenError` whose `hint` names the sources it checked, never their values. See [Runtimes](/runtimes) for per-Runtime servers and Deno permissions.

## Providers

| Factory | Provider |
| --- | --- |
| `openai({ defaultModel })` | OpenAI |
| `anthropic({ defaultModel })` | Anthropic Messages API |
| `gemini({ defaultModel })` | Google Gemini Developer API (`google-gemini` protocol) |
| `opencodeGo({ defaultModel })` | OpenCode Go |
| `lmstudio({ defaultModel })` | Local LM Studio server |
| `openaiCompatible({ id, baseURL, defaultModel })` | Any OpenAI-compatible server (vLLM, Ollama, …) |
| `custom({ id, defaultModel, transport })` | Your own transport; ideal for deterministic tests |

Restrict user-selectable models with each provider's `allow` list. A request for a blocked model throws `ModelNotAllowedError`.

## Google Gemini

`gemini()` connects directly to the Gemini Developer API (`v1beta`, `DEFAULT_GEMINI_BASE_URL`) over the native `"google-gemini"` protocol using Web-standard `fetch` — no extra SDK dependency is required. Its default provider ID is `"gemini"`, and you can pass a custom `id` to register multiple Gemini endpoints.

```ts
import { DEFAULT_GEMINI_BASE_URL, gemini, pelen } from "@pelen/kit/ai";

const router = pelen()
  .use(
    gemini({
      defaultModel: "gemini-4-hydrogen",
      allow: ["gemini-*"],
      baseURL: DEFAULT_GEMINI_BASE_URL,
    }),
  )
  .build();

const reply = await router.complete({
  messages: [{ role: "user", content: "Summarize this diff." }],
});
```

- **Authentication and credentials:** Requests authenticate exclusively with the `x-goog-api-key` header (never URL query parameters); `x-goog-api-key` is reserved and stripped from custom headers so keys never leak across fallback providers. Credentials resolve in order: explicit `apiKey` -> `GEMINI_API_KEY` -> `GOOGLE_API_KEY` -> lazy `credentialSource`. A provider's own `env` overrides `RouterConfig.env` (even an empty `{}` blocks fallback to the runtime environment). Unconfigured providers are skipped during automatic ladder routing, while a pinned request without a key fails with an `auth` `PelenError`.
- **Multimodal inputs:** Base64 images and files map to `inlineData`, and URL images and files map to `fileData` (`fileUri`) without transport-side downloading. PDF, audio, and video inputs travel through `{ type: "file", source, mediaType }` with their MIME type.
- **Tools and replay:** `tools` map to native `functionDeclarations` using `parametersJsonSchema`, and `toolChoice` maps to `functionCallingConfig` (`AUTO`, `NONE`, `ANY` / `allowedFunctionNames`). Gemini thought signatures (`ToolCall.providerMetadata?.gemini?.thoughtSignature`) are preserved server-side for in-turn tool-call replay.
- **Structured output:** `responseFormat` supports native `responseJsonSchema` (`type: "json_schema"`) and `application/json` (`type: "json_object"`). `router.completeObject()` automatically falls back from `json_schema` to `json_object` to prompt-guided extraction when a model rejects a native mode.
- **Reasoning and usage:** `reasoning: "preserve"` (default) surfaces Gemini thought parts on `Completion.reasoning` and `reasoning-delta` stream events, while `reasoning: "strip"` removes reasoning parts and inline `<think>` blocks. Because Gemini bills thinking tokens at the output rate, `usage.outputTokens` includes `thoughtsTokenCount` (also reported separately on `usage.reasoningTokens`).
- **Model discovery:** `router.listModels({ refresh: true })` and `router.ladderSettings.listProviderModels("gemini")` paginate `/models` and keep entries supporting `generateContent`. On the default `DEFAULT_GEMINI_BASE_URL` endpoint, catalog fallback includes `KNOWN_MODELS.gemini` (`gemini-4-carbon`, `gemini-4-hydrogen`, `gemini-3.8-flash`, `gemini-3.5-flash`); custom proxy `baseURL`s never inherit Google's static model list.
- **Pricing:** `DEFAULT_MODEL_PRICING` includes standard paid-tier baseline rates for Gemini models. Pass `RouterConfig.pricing` (or `.pricing(...)`) to override rates for long-context, batch, or negotiated tiers.
- **Scope:** `gemini()` targets the Gemini Developer API (`v1beta`). Vertex AI authentication and Gemini Files API upload management are out of scope.

## Model IDs

`@pelen/kit/ai` ships **Known Models**: `KNOWN_MODELS`, a static lifecycle table for the OpenAI, Anthropic, Google Gemini and OpenCode Go model IDs pelen documents. Every entry is `current`, `deprecated` (still served, with a `replacement` and possibly a `retiresOn` date) or `retired`.

`openai()`, `anthropic()`, `gemini()`, and `opencodeGo()` type `defaultModel` as `ModelId<"openai">`, `ModelId<"anthropic">`, `ModelId<"gemini">`, and `ModelId<"opencode-go">`; `router.complete({ model })` and judge routes accept `ModelId`. Editors autocomplete `CurrentModelId` values while still accepting any string for fine-tunes, self-hosted, or new models. `openaiCompatible()` and `custom()` stay plain `string`.

```ts
import { findKnownModels, getKnownModel, isCurrentModelId, KNOWN_MODEL_PATTERNS, listKnownModels, openai } from "@pelen/kit/ai";

const provider = openai({ defaultModel: "gpt-6.2-sol" });

const info = getKnownModel("anthropic", "claude-sonnet-5-5");
console.log(info?.lifecycle); // "current"

if (!isCurrentModelId("openai", provider.defaultModel)) {
  console.warn(`${provider.defaultModel} is not current; see getKnownModel(...).replacement`);
}

const glmFamily = findKnownModels("glm-5.4").map((model) => model.provider); // ["opencode-go"]
const looksLikeModelId = KNOWN_MODEL_PATTERNS.openai.some((pattern) => pattern.test("gpt-6-luna"));
const currentOpenCode = listKnownModels({ provider: "opencode-go", lifecycle: "current" }).map((model) => model.id);
```

Vendors change lifecycles over time. pelen's own docs are kept on current IDs by `npm run docs:check` (contributors), and a weekly job flags deprecated entries whose `retiresOn` date has passed.

## Fallback ladders and cooldowns

`.fallback(...)` sets the ladder order from provider IDs (each using its `defaultModel`) or explicit `{ provider, model }` routes. When a provider returns a rate limit or quota error, the router records a cooldown and moves to the next route. Cooldowns live in a `CooldownStore`:

- `memoryCooldownStore()`: in-process, for serverless functions and tests.
- `fileCooldownStore({ path?, lockTimeoutMs? })` (from `@pelen/kit/ai/fs`, Node/Bun/Deno): an atomic, lock-guarded JSON file under `$XDG_CACHE_HOME/pelen/cooldowns.json` (or `~/.cache/pelen/cooldowns.json`).
- Your own store: implement `{ get, set, list }` against Redis, SQLite, Postgres, or anything else.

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

Pinning a route (`{ provider, model }`) disables fallback unless you also pass `fallback: true`. When every route fails or is cooling down, the router throws `RoutesExhaustedError`.

Pass a `RouteLadder` via `RequestOptions.ladder` (on `complete`, `stream`, or `completeObject`) to override provider order and models per call, or inspect readiness with `StatusOptions.ladder`. Use `router.ladderSettings.validateLadder(ladder)` to check deployment provider and allowlist rules, and `router.ladderSettings.listProviderModels(provider, { refresh?, signal? })` to discover Eligible Models with caching, request coalescing, and non-fatal `issues` fallback without mutating generation cooldowns:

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
```

`router.modelSettings` covers every registered provider, including those outside the ladder. `allows(route)` checks the allowlist without network access, and `listProviderModels(provider)` shares its cache with `ladderSettings`:

```ts continue
const candidate = { provider: "openai", model: "gpt-6.2-sol" };
if (router.modelSettings?.allows(candidate)) {
  const inventory = await router.modelSettings.listProviderModels("openai");
  console.log(inventory.models.map((model) => model.id), inventory.issues);
}
```

### Repeating a provider

A ladder may name the same provider more than once with different models, as long as each `(provider, model)` pair appears once. This supports aggregate providers that expose multiple model families under one provider ID as well as same-vendor downgrades (for example, a flagship model early on the ladder and a faster model later):

```ts
import { anthropic, openai, opencodeGo, pelen, type Route } from "@pelen/kit/ai";

const perModelQuota = ({ provider, model }: Route) => `${provider}/${model}`;

const router = pelen()
  .use(opencodeGo({ defaultModel: "glm-5.4", quotaScope: perModelQuota }))
  .use(anthropic({ defaultModel: "claude-sonnet-5-5" }))
  .use(openai({ defaultModel: "gpt-6.2-sol", quotaScope: perModelQuota }))
  .fallback(
    "opencode-go",
    { provider: "opencode-go", model: "deepseek-v4.1-flash" },
    "anthropic",
    "openai",
    { provider: "openai", model: "gpt-6-luna" },
  )
  .build();
```

- **Cooldowns:** By default, the cooldown key is the provider ID, so rate-limiting one step skips that provider's later steps. Pass `quotaScope` on a provider (for example `({ provider, model }) => `${provider}/${model}``) to isolate cooldowns per model when each model has its own quota bucket.
- **Attempts:** Long ladders still obey `policy.maxAttempts` (default `8`) and per-provider `timeoutMs`; raise `maxAttempts` or keep timeouts tight if a request may traverse many steps.
- **Pins:** Pinning a route with `fallback: true` replaces a provider's step when that provider appears once on the ladder, or removes only the exact pinned `(provider, model)` pair when that provider repeats so its sibling steps stay in ladder order.

To test a ladder without network calls or real waiting, use Scripted Providers and the Test Clock from the [Testing kit](/testing).

## Streaming

```ts continue
for await (const event of router.stream({
  messages: [{ role: "user", content: "Stream a haiku." }],
})) {
  if (event.type === "text-delta") process.stdout.write(event.text);
}
```

## Structured output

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

## Catalog and status

```ts continue
const models = await router.listModels(); // allowed models per provider
const status = await router.status(); // readiness and active cooldowns
```

`createAiSettingsHandler` from `@pelen/kit/chat/server` turns these into the AI Settings Snapshot consumed by `<AiSettingsPanel>`.

## Usage attribution, queryable ledgers & `Router.usage`

Attach `UsageAttribution` (`scope`, optional `sessionId`, and bounded string `tags`) to any `complete`, `stream`, or `completeObject` request to attribute recorded completions by feature (such as `"chat"`, `"eval"`, or a custom `UsageScope`) or tenant:

- **Normalization & security:** The router trims, bounds, clones, and freezes `attribution` for Usage Ledger accounting and strips it before invoking any provider `Transport`. Attribution never reaches upstream provider payloads and stays completely separate from OpenCode Go's `RequestOptions.session`. Never place secrets, raw tokens, or unbounded PII inside `tags` or `sessionId`.
- **Queryable ledgers (`QueryableUsageLedger`):** `memoryUsageLedger()` implements optional `query(filter?: UsageQuery)` returning `UsageReport` (`totals`, `byProvider`, `byModel`, `byScope`, and `truncated`). Time windows (`UsageWindow`) are half-open intervals `[since, until)` in epoch milliseconds. When in-memory retention evicts older entries, `truncated: true` is reported.
- **Pricing & reporting coverage:** Every `UsageRecord` records `pricingKnown` and `tokensReported`, rolling up into `unpricedRequests` and `unreportedRequests` on `UsageTotals`. Use `resolveUsageCostUsd(model, inputTokens, outputTokens, pricing, cachedInputTokens?)` to distinguish a known `$0` rate (`pricingKnown: true`) from an unlisted model (`pricingKnown: false`).
- **Legacy two-method ledgers:** Custom `UsageLedger` implementations with only `record()` and `summary()` continue to serve global, `provider`, and `since` totals through `router.usage.query()`. Filters they cannot evaluate (`until`, `model`, `scope`, `sessionId`, or non-empty `tags`) fail explicitly with `UnsupportedUsageQueryError` rather than silently returning unfiltered totals.
- **Router usage facade (`Router.usage`):** Every built router backed by a ledger or budget exposes `router.usage.query(filter)` (returning a `RouterUsageReport` stamped with `generatedAt` and optional unfiltered `budget` state) and `router.usage.estimate(model, usage)` for pricing completions against the router's effective pricing table.

```ts
import {
  DEFAULT_MODEL_PRICING,
  UnsupportedUsageQueryError,
  memoryUsageLedger,
  openai,
  pelen,
  resolveUsageCostUsd,
  type ModelPricing,
  type QueryableUsageLedger,
  type UsageAttribution,
  type UsageQuery,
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

## Declarative config

`pelen(config)` and `createRouter(config)` accept the same options as a single object when the ladder comes from configuration.

## Errors

- `PelenError`: typed errors with `.code` (`auth`, `rate_limited`, `timeout`, `provider_unavailable`, …), `.route`, `.status`, `.retryAfterMs`, and `.toJSON()`.
- `ModelNotAllowedError`: the requested model is not in the provider's allowlist.
- `RoutesExhaustedError`: no eligible route succeeded.
- `UnsupportedUsageQueryError`: a legacy two-method `UsageLedger` received filter fields it cannot evaluate.

# AI router

`@pelen/kit/ai` (also exported from the root `@pelen/kit` Entry Point) is a quota-aware LLM router for Node and Bun. It routes each request along a fallback ladder of providers, puts rate-limited providers into cooldown, retries on the next eligible route, and exposes one API for completions, streaming, and structured output. Its only runtime dependency is `openai`.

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

Credentials are read from the server environment (`OPENAI_API_KEY`, `ANTHROPIC_API_KEY`, and the OpenCode Go variables). Build one router and share it across requests so cooldown state stays consistent.

## Providers

| Factory | Provider |
| --- | --- |
| `openai({ defaultModel })` | OpenAI |
| `anthropic({ defaultModel })` | Anthropic Messages API |
| `opencodeGo({ defaultModel })` | OpenCode Go |
| `lmstudio({ defaultModel })` | Local LM Studio server |
| `openaiCompatible({ id, baseURL, defaultModel })` | Any OpenAI-compatible server (vLLM, Ollama, …) |
| `custom({ id, defaultModel, transport })` | Your own transport; ideal for deterministic tests |

Restrict user-selectable models with each provider's `allow` list. A request for a blocked model throws `ModelNotAllowedError`.

## Model IDs

`@pelen/kit/ai` ships **Known Models**: `KNOWN_MODELS`, a static lifecycle table for the OpenAI, Anthropic and OpenCode Go model IDs pelen documents. Every entry is `current`, `deprecated` (still served, with a `replacement` and possibly a `retiresOn` date) or `retired`.

`openai()`, `anthropic()` and `opencodeGo()` type `defaultModel` as `ModelId<"openai">`, `ModelId<"anthropic">` and `ModelId<"opencode-go">`; `router.complete({ model })` and judge routes accept `ModelId`. Editors autocomplete only `CurrentModelId` values, but any string still compiles, so fine-tunes, self-hosted and brand-new IDs keep working. `openaiCompatible()` and `custom()` stay plain `string`.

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

`.fallback(...)` sets the ladder order. When a provider returns a rate limit or quota error, the router records a cooldown and moves to the next route. Cooldowns live in a `CooldownStore`:

- `memoryCooldownStore()`: in-process, for serverless functions and tests.
- `fileCooldownStore({ path?, lockTimeoutMs? })`: an atomic, lock-guarded JSON file under `$XDG_CACHE_HOME/pelen/cooldowns.json` (or `~/.cache/pelen/cooldowns.json`).
- Your own store: implement `{ get, set, list }` against Redis, SQLite, Postgres, or anything else.

```ts
import { fileCooldownStore, opencodeGo, openai, pelen } from "@pelen/kit/ai";

const router = pelen()
  .use(opencodeGo({ defaultModel: "glm-5.4" }))
  .use(openai({ defaultModel: "gpt-6-luna" }))
  .fallback("opencode-go", "openai")
  .cooldowns(fileCooldownStore())
  .timeout(30_000)
  .build();
```

Pinning a route (`{ provider, model }`) disables fallback unless you also pass `fallback: true`. When every route fails or is cooling down, the router throws `RoutesExhaustedError`.

To test a ladder like this without network calls or real waiting, use scripted providers and the Test Clock from the [Testing kit](/testing).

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

## Declarative config

`pelen(config)` and `createRouter(config)` accept the same options as the builder in one object, which is handy when the ladder comes from configuration.

## Errors

- `PelenError`: typed errors with `.code` (`auth`, `rate_limited`, `timeout`, `provider_unavailable`, …), `.route`, `.status`, `.retryAfterMs`, and `.toJSON()`.
- `ModelNotAllowedError`: the requested model is not in the provider's allowlist.
- `RoutesExhaustedError`: no eligible route succeeded.

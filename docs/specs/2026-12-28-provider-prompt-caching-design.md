# Provider Prompt Caching Design Spec

**Date:** 2026-12-28
**Status:** auto-approved | auto-approve: true ("Full auto mode. You have my approval. Do not ask for permission for anything.")
**Branch:** `feat/provider-prompt-caching`

## 1. Purpose & Success Criteria

`@pelen/kit` currently parses cached input token counts across providers and forwards OpenAI's `prompt_cache_key`, but leaves major cost savings unused by default:
- `AnthropicMessagesTransport` sends zero `cache_control` directives, so Anthropic deployments get 0% prompt caching on every turn and tool-loop step.
- `createChatEngine` and `runToolLoop` never pass a session-stable `promptCacheKey` to the Router.
- `OpenAIChatTransport` retries once when an OpenAI-compatible server rejects `prompt_cache_key`, but does not memoize the rejection, causing an extra failed HTTP round-trip on every subsequent call.
- `resolveUsageCostUsd` and `UsageLedger` ignore `cacheWriteInputTokens`, undercounting Anthropic cache-write surcharges, and `DEFAULT_MODEL_PRICING` omits cached input rates for `gemini-2.5-pro` and `gemini-2.5-flash`.

**Success criteria:**
1. Cost-efficient prompt caching works **by default** (`mode: "auto"`) across all built-in providers (Anthropic, OpenAI, OpenAI-compatible, Google Gemini, OpenCode Go) and across multi-turn chat / tool-loop turns in `createChatEngine`.
2. Small, deep, provider-agnostic public surface (`PromptCacheOption`) at Router, Provider, Agent, Chat Engine, and Request levels, with effortless opt-out (`promptCache: false` or `"off"`).
3. Self-healing compatibility fallback + bounded per-model memoization so proxies, Bedrock-like adapters, OpenCode Go, and local OpenAI-compatible servers never suffer repeated failed requests and never lose `OpenCode Go` `MissingSessionID` diagnostics.
4. Accurate usage and cost accounting including `cacheWriteInputTokens` and missing Gemini cached input prices, with zero breaking changes to existing APIs, `x-pelen-chat: 1`, `UsageSnapshotTotalsSchema`, or `demo/` SQLite schemas.
5. Documentation (`site/content/`, `skills/`, `GLOSSARY.md`, `docs/adr/0030-provider-prompt-caching.md`, TSDoc) synchronized and passing `npm run docs:check`, `npm run docs:coverage`, and all required Verification Matrix rows.

## 2. Approaches Considered (auto-approved)

### Option A: Vendor-Specific Opt-In Escape Hatches
Expose raw vendor options (`providerOptions: { anthropic?, openai?, gemini? }`), off by default.
- **Trade-off:** Thin 1:1 mapping, but breaks multi-provider fallback ladders, leaks vendor details into chat/app code, and leaves default apps paying full uncached rates.

### Option B: Full Cache Lifecycle & Per-Block Annotation Framework
Add per-part `cacheControl` markers on `Message`/`ContentPart`/`ToolDefinition`, a client token counter, Gemini `POST /cachedContents` CRUD + TTL renewal, and split 5m/1h write token fields everywhere.
- **Trade-off:** Overengineered. Providers enforce minimum token floors silently; Gemini explicit `cachedContents` incurs hourly storage fees and breaks cross-provider fallback; per-part annotations leak Anthropic wire mechanics into provider-agnostic `Message` types.

### Option C: Unified Deep `PromptCacheConfig` + Smart Defaults & Memoized Fallback (Chosen)
Add one small provider-agnostic config (`PromptCacheConfig` / `PromptCacheOption`, defaulting to `"auto"`) at Router, Provider, Agent, Chat Engine, and Request levels, while hiding vendor translation, self-healing fallback, bounded per-model capability memoization, and privacy-safe Chat Engine session key derivation behind existing transport and engine seams.
- **Rationale:** Maximizes cost savings by default with minimal API surface, preserves multi-provider fallback ladders, avoids overengineering and schema churn, and keeps Web-standard runtime purity (zero `node:*` imports).

## 3. Public Type & Interface Surface (auto-approved)

### 3.1 `@pelen/kit/ai` (`src/ai/types.ts`, `src/ai/builder.ts`, `src/ai/config.ts`, `src/ai/agents/define-agent.ts`)

```ts
/** Prompt caching mode: `"auto"` enables cost-efficient provider defaults; `"off"` disables cache directives. */
export type PromptCacheMode = "auto" | "off";

/**
 * Retention preference hint for provider prompt caches.
 * - `"default"`: vendor default (Anthropic 5-minute ephemeral; OpenAI omits `prompt_cache_retention`).
 * - `"extended"`: longer retention where supported (Anthropic `ttl: "1h"`, OpenAI `prompt_cache_retention: "24h"`),
 *   with automatic downgrade and per-transport memoization when rejected.
 */
export type PromptCacheRetention = "default" | "extended";

/** Provider-agnostic prompt caching configuration. */
export interface PromptCacheConfig {
  /** Whether prompt cache directives are sent. Default: `"auto"`. */
  readonly mode?: PromptCacheMode;
  /**
   * Stable routing hint forwarded as `prompt_cache_key` by OpenAI-compatible transports.
   * Never place secrets, credentials, or raw prompt text in `key`.
   */
  readonly key?: string;
  /** Retention preference hint. Default: `"default"`. */
  readonly retention?: PromptCacheRetention;
}

/**
 * Shorthand or structured prompt caching option accepted at Router, Provider, Agent, Chat Engine, and Request levels.
 * `true` maps to `{ mode: "auto" }`; `false` and `"off"` map to `{ mode: "off" }`.
 */
export type PromptCacheOption = boolean | PromptCacheMode | PromptCacheConfig;
```

Additive config fields (all optional, zero breaking changes):
- `RouterConfig.promptCache?: PromptCacheOption` and `RouterBuilder.promptCache(option: PromptCacheOption): RouterBuilder` (snapshotted cleanly in `src/ai/config.ts`). Default: `{ mode: "auto", retention: "default" }`.
- `SharedProviderConfig.promptCache?: PromptCacheOption` (inherited by `OpenAIConfig`, `AnthropicConfig`, `GeminiConfig`, `OpenCodeGoConfig`, `CompatibleConfig`, `CustomProviderConfig`; snapshotted in `snapshotProvider`).
- `RequestOptions.promptCache?: PromptCacheOption`. Existing `RequestOptions.promptCacheKey?: string` stays fully supported as a first-class shorthand.
- `ModelCapabilities.promptCache?: boolean`: when `false`, suppresses all prompt cache wire directives (`cache_control`, `prompt_cache_key`, `prompt_cache_retention`) for that model. Existing `ModelCapabilities.promptCacheKey?: boolean` remains honored for `prompt_cache_key`. (`CAPABILITY_RECORD` in `src/ai/discovery.ts` adds `promptCache: true`.)
- `AgentDefinitionOptions.promptCache?: PromptCacheOption` and `AgentDefinition.promptCache?: PromptCacheOption` (snapshotted in `defineAgent`).

**Per-Candidate Resolution & Precedence (`src/ai/prompt-cache.ts`, called in `RequestRun.prepare`):**
1. Normalize each layer: `true` / `"auto"` -> `{ mode: "auto" }`, `false` / `"off"` -> `{ mode: "off" }`, object -> shallow copy with trimmed non-empty `key` (blank keys dropped).
2. Merge fields in order: `default({ mode: "auto", retention: "default" })` -> `router.promptCache` -> `provider.promptCache` -> `request.promptCache`.
3. Resolve `key`: `normKey(request.promptCache?.key) ?? normKey(request.promptCacheKey) ?? normKey(provider.promptCache?.key) ?? normKey(router.promptCache?.key)`.
4. When resolved `mode === "off"`, no provider cache directives are emitted and `scopedRequest.promptCacheKey` is omitted even if a key was supplied (unless a narrower scope explicitly re-enabled `mode: "auto"` / `true`).
5. `RequestRun.prepare` attaches the resolved `{ mode, retention, ...(key ? { key } : {}) }` onto a shallow-cloned `CompletionRequest` (`scopedRequest.promptCache`) and sets `scopedRequest.promptCacheKey` iff `mode === "auto"` and `key !== undefined`, never mutating the caller's request object.

### 3.2 Usage & Pricing (`src/ai/usage/types.ts`, `src/ai/usage/pricing.ts`, `src/ai/usage/memory-ledger.ts`, `src/ai/usage/reporting.ts`, `src/ai/router/router.ts`)

- `ModelPricing.cacheWritePerMillionUsd?: number` (defaults to `inputPerMillionUsd` when omitted).
- `UsageRecord.cacheWriteInputTokens?: number` and `UsageTotals.cacheWriteInputTokens?: number` (optional; omitted in `memoryUsageLedger` totals unless at least one matching record reports it).
- `resolveUsageCostUsd(model, inputTokens, outputTokens, pricing?, cachedInputTokens?, cacheWriteInputTokens?)` and `estimateUsageCostUsd(..., cachedInputTokens?, cacheWriteInputTokens?)`:
  - `safeCached = Math.min(nonNegativeFinite(cachedInputTokens), safeInput)`
  - `safeCacheWrite = Math.min(nonNegativeFinite(cacheWriteInputTokens), safeInput - safeCached)`
  - `uncachedInput = safeInput - safeCached - safeCacheWrite`
  - Bills each bucket at `cachedRate`, `cacheWriteRate`, and `inputRate`.
- `RouterUsage.estimate` widens its `usage` parameter to `Pick<Usage, "inputTokens" | "outputTokens" | "cachedInputTokens" | "cacheWriteInputTokens">`.
- `recordUsage` in `src/ai/router/router.ts` extracts finite non-negative `usage.cacheWriteInputTokens`, passes it to `resolveUsageCostUsd`, and stores it on `UsageRecord`.
- `DEFAULT_MODEL_PRICING` updates:
  - `gemini-2.5-pro`: `cachedInputPerMillionUsd: 0.125`
  - `gemini-2.5-flash`: `cachedInputPerMillionUsd: 0.03`
  - Anthropic 5-minute write rates (1.25x base input): `claude-sonnet-4-5`, `claude-sonnet-4-0`, `claude-3-5-sonnet-latest` -> `3.75`; `claude-3-5-haiku-latest` -> `1`; `claude-haiku-4-5` -> `1.25`; `claude-opus-4-1`, `claude-opus-4-0` -> `18.75`.

### 3.3 Chat & RPC (`src/chat/protocol.ts`, `src/chat/usage-aggregation.ts`, `src/chat/server/*`, `src/rpc/schemas.ts`)

- `ChatUsage.cacheWriteInputTokens?: number` (optional, backward-compatible with `x-pelen-chat: 1`), validated in `isChatUsage`, `ChatUsageSchema`, `sanitizeStoredUsage`, and summed in `cloneChatUsage` / `mergeChatUsage` (never folded into `totalTokens`).
- `CreateChatEngineOptions.promptCache?: PromptCacheOption | ((ctx: Ctx, info: { sessionId: string }) => MaybePromise<PromptCacheOption | undefined>)`.
- `RunToolLoopOptions` and `RouterStreamInput` gain optional `promptCache?: PromptCacheOption` and `promptCacheKey?: string`.
- `UsageSnapshotTotals`, `UsageSnapshotTotalsSchema` (`z.strictObject`), and `demo/server/db/database.ts` (`ai_usage` columns) stay untouched so there is zero wire or SQLite schema churn.

## 4. Per-Provider Wire Behavior & Memoized Fallback (auto-approved)

### 4.1 Bounded Per-Transport Capability Memo (`src/ai/transports/cache-memo.ts`)
- Internal helper owned per transport instance (never global) keyed by `route.model`.
- Capped at `MAX_CAPABILITY_MEMO_ENTRIES = 256` with FIFO eviction so dynamic model IDs cannot leak memory.

### 4.2 Anthropic (`AnthropicMessagesTransport` in `src/ai/transports/anthropic-messages.ts`)
- Resolve effective prompt cache from `request.promptCache` (defaulting to `{ mode: "auto", retention: "default" }` when invoked directly without a Router, matching Router defaults).
- When `mode === "off"` or `capabilities?.promptCache === false`: omit all `cache_control` fields.
- When `mode === "auto"` and `capabilities?.promptCache !== false`:
  - Per-model memo stores `{ placement: "top-level" | "block-level" | "none", ttlUnsupported?: boolean }` (default `placement: "top-level"`).
  - Desired `cache_control` payload: `{ type: "ephemeral", ...(retention === "extended" && !memo.ttlUnsupported ? { ttl: "1h" } : {}) }`.
  - `"top-level"`: attach `cache_control` at the root of `AnthropicRequestBody`.
  - `"block-level"`: clone and attach `cache_control` to at most 3 breakpoints (Anthropic cap is 4):
    1. Non-empty `system` -> `[{ type: "text", text: system, cache_control }]`
    2. Non-empty `tools` -> `cache_control` on `tools[tools.length - 1]`
    3. Last non-empty cacheable block walking `messages` backward (`text` with `text.length > 0`, `image`, `document`, `tool_result`; skip `""` text blocks; convert non-empty `string` content to `[{ type: "text", text, cache_control }]`).
  - `"none"`: emit no `cache_control`.
- **Self-healing fallback (shared `sendMessagesRequest` helper for `complete` & `stream`):**
  - Only runs on HTTP `400` or `422` when `!signal.aborted` and before any stream frame is read.
  - Read error JSON once. Check `isOpenCodeGoMissingSession(errorPayload)` FIRST; if true, fail immediately with `PelenError("configuration")` (no retry, no memo write).
  - Check explicit cache rejection (`param` is `cache_control`/`ttl`, or error message matches `/\bcache_control\b/i` or, when `ttl` was sent, `/\bttl\b/i`).
  - Monotonic transitions (at most 3 retries on first call, 0 retries on all future calls for that model):
    1. If `ttl` was sent and rejection mentions `ttl`: memoize `ttlUnsupported = true` and retry at current `placement` without `ttl`.
    2. Else if rejection mentions `cache_control` at `"top-level"`: memoize `placement = "block-level"` and retry.
    3. Else if rejection mentions `cache_control` at `"block-level"`: memoize `placement = "none"` and retry.
  - Any other 400/422 fails immediately via `classifyHttpFailure` with zero retries and zero memo mutation.

### 4.3 OpenAI & OpenAI-Compatible (`OpenAIChatTransport` in `src/ai/transports/openai-chat.ts`)
- Add `"prompt_cache_retention"` to `UNSUPPORTED_CAPABILITY_PARAMETERS` in `src/ai/transports/http-errors.ts`.
- Resolve effective cache state from `request.promptCache` + `request.promptCacheKey`.
- When `mode === "off"` or `capabilities.promptCache === false`: omit both `prompt_cache_key` and `prompt_cache_retention`.
- When `mode === "auto"` and `capabilities.promptCache !== false`:
  - Send `prompt_cache_key` when resolved key is non-empty, `capabilities.promptCacheKey !== false`, and not memoized unsupported for `route.model`.
  - Send `prompt_cache_retention: "24h"` only when `retention === "extended"` and not memoized unsupported for `route.model` (omitted on `"default"`).
- **Rejection detection & memoization (both `complete` and `stream`):**
  - On HTTP `400`/`422` when `!signal.aborted`, after confirming `openCodeGoMissingSessionPayload` is undefined:
    - Inspect `extractApiErrorParam(error)` and fall back to word-boundary token match on `error.message` (`/\bprompt_cache_key\b/i`, `/\bprompt_cache_retention\b/i`) for servers that omit `error.param`.
    - Only match fields that were actually sent in that attempt.
    - Memoize rejected field(s) in the bounded 256-entry per-model memo and retry once (dropping both if both were rejected in one validation error, or dropping only the rejected one so the other still succeeds; up to 2 retries max if one rejects first and the second rejects next).
  - Subsequent requests for that model skip unsupported fields immediately with zero wasted HTTP round-trips.

### 4.4 Google Gemini (`GoogleGeminiTransport`, `src/ai/transports/google-gemini-content.ts`)
- Relies on Gemini's automatic implicit prefix caching (Gemini 2.5+ / 3.x / 4.x).
- `buildGeminiRequest` keeps deterministic ordering for `systemInstruction`, `tools`, `contents`, tool responses, and `generationConfig`, and never emits unknown wire fields for `request.promptCache`.
- `normalizeGeminiUsage` maps `cachedContentTokenCount` -> `Usage.cachedInputTokens`.
- Explicit `/cachedContents` CRUD stays out of scope.

### 4.5 OpenCode Go & Custom Transports
- OpenCode Go routes through `OpenAIChatTransport` and `AnthropicMessagesTransport` with `providerKind: "opencode-go"`, preserving `MissingSessionID` precedence over cache retries and memoizing any unsupported model capabilities.
- Custom transports receive normalized `request.promptCache` (and `request.promptCacheKey` when enabled) on `TransportRequest.request`.

## 5. Chat Engine, Tool Loop & Agent Integration (auto-approved)

1. **Privacy-safe session key derivation (`src/chat/server/prompt-cache-key.ts`):**
   - Input: `"pelen:chat:v1\0" + principalScope + "\0" + sessionId` (where `principalScope` is `typeof scope === "string" ? scope : "default"` from `lockScopeOf(ctx)`).
   - Hash with Web Crypto `globalThis.crypto?.subtle?.digest("SHA-256", bytes)` with a pure-JS SHA-256 fallback (matching `src/ai/discovery.ts`) for restricted edge `vm` contexts without `crypto.subtle`.
   - Output: `` `pelen-chat-${hex.slice(0, 32)}` `` (43 ASCII characters, 128-bit collision resistance, tenant-isolated, zero raw user/session PII sent to LLM providers, zero `node:*` imports).
2. **Precedence in `createChatEngine` (`src/chat/server/chat-engine.ts`):**
   - Resolve explicit chat-level option: `opts.promptCache` (if function, await `opts.promptCache(ctx, { sessionId })`) ?? `opts.agent?.promptCache`.
   - If resolved chat-level option is `undefined`: forward ONLY `promptCacheKey: derivedKey` (leaving `promptCache: undefined`), so Router/Provider defaults (`"auto"`) use `derivedKey` AND Router/Provider `promptCache: false` is respected without being overridden.
   - If resolved chat-level option is defined: forward `promptCache: resolvedChatPromptCache` AND `promptCacheKey: derivedKey` (Router precedence ensures an explicit `key` in `promptCache` wins over `derivedKey`, and `mode: "off"` suppresses `derivedKey`).
3. **Tool Loop & Router Adapter (`src/chat/server/tool-loop.ts`, `src/chat/server/router-adapter.ts`):**
   - Forward `promptCache` and `promptCacheKey` identically on every step of `runToolLoop` into `streamRouterTurnInternal` -> `CompletionRequest`.
   - Map `event.usage.cacheWriteInputTokens` into `ChatUsage.cacheWriteInputTokens` alongside `cachedInputTokens`, and pass `cacheWriteInputTokens` to `router.usage.estimate(route.model, usage)`.

## 6. Error Handling, Security & Runtime Invariants (auto-approved)

- Reuse request `AbortSignal` on all transport fallback retries; never extend deadlines; never retry after streaming output begins.
- Zero `node:*` imports or Node globals in `src/ai` or `src/chat` (`web` Entry Points); verified by `tests/boundaries.test.ts` and `npm run verify:package`.
- Never mutate caller `CompletionRequest`, `messages`, `tools`, or `PromptCacheConfig`.
- Never log, persist, or emit `promptCacheKey` / `promptCache.key` in usage records, SSE events, or errors.
- TSDoc on `PromptCacheConfig.key` and `RequestOptions.promptCacheKey` warns against placing secrets or PII in custom cache keys.

## 7. Documentation, Skills, Glossary & ADR Plan (auto-approved)

All doc snippets must type-check (or carry `no-check: <reason>`) and use only current `KNOWN_MODELS` IDs (`claude-sonnet-5-5`, `gpt-6.2-sol`, `gpt-6-luna`, `gemini-4-hydrogen`, `deepseek-v4.1-flash`).
- `GLOSSARY.md`: add `### Prompt Cache` (glossary-only definition + `_Considered_`).
- `docs/adr/0030-provider-prompt-caching.md`: record the architecture decision and consequences.
- `site/content/ai.md`: add a **Prompt caching** section (default `"auto"` per provider, `PromptCacheOption` config & opt-out, retention, fallback memoization, `cacheWritePerMillionUsd` / `cacheWriteInputTokens`).
- `site/content/chat.md`: document auto-derived session `promptCacheKey`, `CreateChatEngineOptions.promptCache`, prefix-stability best practices, and `ChatUsage.cacheWriteInputTokens`.
- `site/content/agents.md`: mention `AgentDefinitionOptions.promptCache` and `ModelPricing.cacheWritePerMillionUsd`.
- `skills/pelen-ai/SKILL.md` & `skills/pelen-chat/SKILL.md`: synchronize new public API, defaults, and best practices (and regenerate `src/skills/data.ts` via `npm run build`).

## 8. Assumptions

1. Prompt caching is enabled by default (`mode: "auto"`, `retention: "default"`) across Router, Anthropic, OpenAI/compatible, Gemini, OpenCode Go, and Chat Engine, with opt-out via `promptCache: false` / `"off"`.
2. Explicit Gemini `/cachedContents` CRUD and split Anthropic 5m/1h write token fields on `Usage` are intentionally omitted to avoid overengineering; users running exclusively 1h Anthropic writes can override `cacheWritePerMillionUsd` in `RouterConfig.pricing`.
3. `UsageSnapshotTotals` / `demo/` SQLite `ai_usage` table columns stay unchanged; `ChatUsage.cacheWriteInputTokens` persists automatically inside JSON `chat_messages.message` with zero migration.
4. Existing strict `.toEqual(...)` assertions on outgoing Anthropic request bodies in `tests/ai/transports/anthropic-messages.test.ts` will be updated to reflect default top-level `cache_control: { type: "ephemeral" }`.

## 9. Testing & Verification Matrix

- TDD failing-first unit & integration tests covering: `prompt-cache.ts` resolution & Router precedence; `cache-memo.ts` 256-entry FIFO eviction; `AnthropicMessagesTransport` top-level/block-level/none/ttl fallback + memoization + OpenCode Go `MissingSessionID` precedence; `OpenAIChatTransport` `prompt_cache_key` + `prompt_cache_retention` fallback/memoization (param & message match); `GoogleGeminiTransport` deterministic prefix + no invalid fields; `resolveUsageCostUsd` / `estimateUsageCostUsd` / `memoryUsageLedger` / `router.usage.estimate` with `cacheWriteInputTokens` + updated `DEFAULT_MODEL_PRICING`; `createChatEngine` / `runToolLoop` / `router-adapter` / `defineAgent` / `ChatUsage` / `ChatUsageSchema` / `sanitizeStoredUsage` / `mergeChatUsage`; docs/skills sync & TSDoc coverage.
- Verification Matrix rows (exact set confirmed by `npm run verify:plan` after commits): `V0`, `V1`, `V2`, `V6`, `V8` (plus `V9` cleanup).

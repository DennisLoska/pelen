# Provider Prompt Caching Implementation Plan

> **For agentic workers:** REQUIRED SKILL: invoke the dispatch skill via the skill tool to implement this plan task-by-task. Execution is subagent-driven only: never execute inline. Steps use checkbox (`- [ ]`) syntax for tracking. Execute tasks 1 through 6 sequentially in dependency order using strict red-green-refactor TDD. Never import `node:*` built-ins in `web` Entry Points (`src/ai/*`, `src/chat/*`, `src/rpc/*`), never mutate caller request objects or message arrays, and never output the emdash character (U+2014) in code, comments, docs, or commit messages.

**Goal:** Enable cost-efficient-by-default (`mode: "auto"`) provider prompt caching across `@pelen/kit/ai`, `@pelen/kit/chat/server`, and `@pelen/kit/rpc` via a small provider-agnostic `PromptCacheOption` surface, automatic Anthropic and OpenAI/compatible wire translation with bounded per-model compatibility memoization, privacy-safe Chat Engine session key derivation, `cacheWriteInputTokens` cost/usage accounting, and synchronized docs, skills, and TSDoc.

**Auto-approved:** auto-approve: true

**Architecture:** A single normalized `PromptCacheConfig` (`mode`, `key`, `retention`) resolves per candidate route inside `RequestRun.prepare` (`src/ai/router/router.ts`) using `src/ai/prompt-cache.ts` (precedence: default -> router -> provider -> request, with `RequestOptions.promptCacheKey` preserved as a shorthand). Built-in transports own vendor translation and bounded 256-entry FIFO per-model capability memoization (`src/ai/transports/cache-memo.ts`): `AnthropicMessagesTransport` defaults to top-level `cache_control: { type: "ephemeral" }` (plus `ttl: "1h"` for `"extended"`) and downgrades monotonically (`ttl` drop, `"top-level"` -> `"block-level"` -> `"none"`) on explicit HTTP 400/422 cache rejections; `OpenAIChatTransport` forwards `prompt_cache_key` and optional `prompt_cache_retention: "24h"` and memoizes 400/422 rejections matched by `param` or word-boundary `error.message`; `GoogleGeminiTransport` preserves deterministic prefix serialization for implicit caching without injecting vendor-invalid fields. Both OpenAI and Anthropic transports preserve strict `OpenCode Go` `MissingSessionID` precedence over cache retries. `createChatEngine` derives a tenant-scoped, opaque SHA-256 `pelen-chat-<32-hex>` key (`src/chat/server/prompt-cache-key.ts`, Web Crypto with pure-JS fallback) without overriding Router/Provider opt-outs. `ModelPricing.cacheWritePerMillionUsd` and `cacheWriteInputTokens` flow through pricing, `UsageLedger`, `RouterUsage.estimate`, `ChatUsage`, and `ChatUsageSchema` with zero breaking changes to `x-pelen-chat: 1`, `UsageSnapshotTotalsSchema`, or `demo/` SQLite schemas.

**Tech Stack:** TypeScript 6 (ESM, strict), Vitest 5 (`node` project), `openai` SDK v7, Zod v4 (optional peer for `@pelen/kit/rpc`), Web-standard APIs (`fetch`, `AbortSignal`, `crypto.subtle`, `TextEncoder`), Vite/Markdown docs site (`site/`), and `@pelen/kit/skills` build generator (`scripts/build-skills.mjs`).

---

## Task 1: Core Prompt Cache Types, Resolution, Router/Builder/Agent Wiring & Bounded Capability Memo

**Glossary terms & seams preserved:**
- **Prompt Cache**, **Router**, **Provider**, **Route**, **Transport**, **Capability** (`GLOSSARY.md`).
- Preserves Web-standard Core purity (`src/ai/` imports only `openai`; zero `node:*` imports or Node globals) and database-agnostic seams.
- Never mutates caller `CompletionRequest`, `RouterConfig`, `ProviderConfig`, or `AgentDefinitionOptions`.

**Files:**
- Create: `src/ai/prompt-cache.ts`
- Create: `src/ai/transports/cache-memo.ts`
- Modify: `src/ai/types.ts`
- Modify: `src/ai/config.ts`
- Modify: `src/ai/builder.ts`
- Modify: `src/ai/router/router.ts`
- Modify: `src/ai/discovery.ts`
- Modify: `src/ai/agents/define-agent.ts`
- Modify: `src/ai/transports/http-errors.ts`
- Test (create): `tests/ai/prompt-cache.test.ts`

- [ ] **Step 1: Write failing tests first (`tests/ai/prompt-cache.test.ts`)**

Cover:
1. `normalizePromptCacheOption` & `isValidPromptCacheOption`:
   - `undefined` -> `undefined`; `true`/`"auto"` -> `{ mode: "auto" }`; `false`/`"off"` -> `{ mode: "off" }`.
   - `{ mode: "auto", key: "  sess-1  ", retention: "extended" }` trims `key` and clones (mutating input afterward has no effect).
   - Blank `key: "   "` is dropped.
   - Invalid shapes (non-boolean/non-string/non-object, arrays, unknown `mode`, unknown `retention`, non-string `key`) fail `isValidPromptCacheOption`.
2. `resolvePromptCache`:
   - Default (all undefined) -> `{ mode: "auto", retention: "default" }`.
   - Independent precedence: default -> router -> provider -> request for `mode` and `retention`.
   - Key precedence: `request.promptCache.key` > `request.promptCacheKey` > `provider.promptCache.key` > `router.promptCache.key` (blank higher-priority keys fall through).
   - Resolved `mode === "off"` omits `key` even if `requestKey` or provider key was supplied.
   - Narrower scope re-enabling `mode: "auto"` / `true` over router `promptCache: false` re-enables caching and preserves `key`.
3. `CapabilityMemo` (`src/ai/transports/cache-memo.ts`):
   - `get`/`set` per model, updating existing key does not grow `size`, inserting 257 keys evicts the 1st inserted key (FIFO, `MAX_CAPABILITY_MEMO_ENTRIES === 256`) and keeps 2..257.
4. `config.ts`, `builder.ts`, `defineAgent`, `http-errors.ts`, `discovery.ts`:
   - `pelen().use(...).promptCache({ mode: "auto", retention: "extended" }).build()` and `createRouter({ ..., promptCache: false })` snapshot configs cleanly.
   - Invalid `promptCache` on `RouterConfig` or `ProviderConfig` throws `PelenError("configuration")`; invalid `request.promptCache` throws `PelenError("invalid_request")`.
   - `defineAgent({ name: "a", systemPrompt: "hi", promptCache: { mode: "auto", retention: "extended" } })` snapshots `promptCache`; invalid `promptCache` throws `TypeError`.
   - `classifyHttpFailure({ status: 400, parameter: "prompt_cache_retention" })` classifies as `"unsupported_capability"` and marks non-response-format capability error.
   - `CAPABILITY_RECORD` preserves `capabilities.promptCache: false` through provider discovery / `eligibleModels`.
5. Router per-candidate resolution & immutability:
   - Multi-provider fallback ladder where provider A sets `promptCache: false` and provider B inherits router `{ mode: "auto", retention: "extended" }`: provider A fails with `rate_limited` receiving `{ mode: "off", retention: "default" }` and `promptCacheKey: undefined`; provider B receives `{ mode: "auto", retention: "extended" }` and resolved `promptCacheKey`.
   - Caller's `CompletionRequest` object is never mutated by `router.complete` or `router.stream`.

Run: `npx vitest run tests/ai/prompt-cache.test.ts` (confirm red).

- [ ] **Step 2: Implement core types, helpers, and wiring**

1. `src/ai/types.ts`:
   - Export `PromptCacheMode = "auto" | "off"`, `PromptCacheRetention = "default" | "extended"`, `PromptCacheConfig` (`mode?`, `key?`, `retention?`), `PromptCacheOption = boolean | PromptCacheMode | PromptCacheConfig` with complete TSDoc matching `docs/tsdoc-style.md` (zero emdash).
   - Add `promptCache?: boolean` to `ModelCapabilities` and update `@remarks`.
   - Add `promptCache?: PromptCacheOption` to `SharedProviderConfig`, `RouterConfig`, and `RequestOptions`.
   - Add `promptCache(option: PromptCacheOption): RouterBuilder` to `RouterBuilder` with TSDoc and `@example` using current Known Model IDs (`claude-sonnet-5-5`, `gpt-6-luna`).
   - Update `RequestOptions.promptCacheKey` TSDoc noting it is a shorthand for `promptCache.key` and warning against secrets/credentials/raw prompt text.
2. `src/ai/prompt-cache.ts`:
   - Export `ResolvedPromptCache`, `isValidPromptCacheOption`, `snapshotPromptCacheOption`, `normalizePromptCacheOption`, and `resolvePromptCache`.
3. `src/ai/transports/cache-memo.ts`:
   - Export `MAX_CAPABILITY_MEMO_ENTRIES = 256` and generic FIFO `CapabilityMemo<T>`.
4. `src/ai/config.ts`:
   - Add `readonly promptCache?: PromptCacheOption` to `NormalizedRouterConfig`.
   - Snapshot `promptCache` in `snapshotProvider` and `snapshotConfig`.
   - Validate `snapshot.promptCache` and each `provider.promptCache` with `isValidPromptCacheOption` (throwing `PelenError("configuration")`) in `normalizeConfig`.
5. `src/ai/builder.ts`:
   - Add `.promptCache(option: PromptCacheOption): RouterBuilder` and pass `draft.promptCache` in `build()`.
6. `src/ai/router/router.ts` (`RequestRun.prepare`):
   - Validate `request.promptCache` if defined (`!isValidPromptCacheOption` -> `throw new PelenError("invalid_request", { route })`).
   - Resolve `resolvedPromptCache = resolvePromptCache({ router: this.config.promptCache, provider: provider.promptCache, request: request.promptCache, requestKey: request.promptCacheKey })`.
   - Attach `promptCache: resolvedPromptCache` onto shallow-cloned `scopedRequest`; set `scopedRequest.promptCacheKey = resolvedPromptCache.key` iff `resolvedPromptCache.mode === "auto" && resolvedPromptCache.key !== undefined`, otherwise delete `scopedRequest.promptCacheKey`.
7. `src/ai/discovery.ts`: add `promptCache: true` to `CAPABILITY_RECORD`.
8. `src/ai/agents/define-agent.ts`: add `promptCache?: PromptCacheOption` to `AgentDefinitionOptions` and `AgentDefinition`, validate (throw `TypeError`), and snapshot via `snapshotPromptCacheOption`.
9. `src/ai/transports/http-errors.ts`: add `"prompt_cache_retention"` to `UNSUPPORTED_CAPABILITY_PARAMETERS`.

- [ ] **Step 3: Verify & commit**

Run:
```bash
npx vitest run tests/ai/prompt-cache.test.ts tests/ai/router/complete.test.ts tests/ai/agents/define-agent.test.ts tests/boundaries.test.ts
```
Commit: `feat(ai): add PromptCacheConfig types, resolution, memo, and router/agent wiring`

---

## Task 2: Anthropic Messages Transport Default Automatic Caching & Memoized Fallback

**Glossary terms & seams preserved:**
- **Prompt Cache**, **Transport**, **Protocol** (`anthropic-messages`), **Capability**, **Session** (OpenCode Go `MissingSessionID` diagnostic precedence).
- Reuses caller `AbortSignal` on every fallback retry; never extends deadlines; never retries after a stream frame is read.

**Files:**
- Modify: `src/ai/transports/anthropic-messages.ts`
- Test (modify): `tests/ai/transports/anthropic-messages.test.ts`

- [ ] **Step 1: Write failing tests first (`tests/ai/transports/anthropic-messages.test.ts`)**

Add `describe("AnthropicMessagesTransport prompt caching", ...)` covering:
1. Default automatic caching (`complete` & `stream`): sends top-level `cache_control: { type: "ephemeral" }` without mutating `system`, `tools`, or `messages`.
2. Extended retention (`retention: "extended"`): sends top-level `cache_control: { type: "ephemeral", ttl: "1h" }`.
3. Opt-out & capability disable: `promptCache: false` / `"off"` / `{ mode: "off" }` and `capabilities: { promptCache: false }` emit no `cache_control`.
4. Extended `ttl` downgrade + memoization: 400/422 mentioning `ttl` (via `param` or message) retries without `ttl` at current placement (2 requests); subsequent call skips `ttl` immediately (1 request).
5. Monotonic placement fallback (`"top-level"` -> `"block-level"` -> `"none"`) + memoization:
   - 400/422 mentioning `cache_control` at `"top-level"` retries at `"block-level"` with at most 3 breakpoints: non-empty `system` -> `[{ type: "text", text, cache_control }]`, last tool in non-empty `tools`, last non-empty cacheable message block walking backward (`text` with `text.length > 0`, `image`, `document`, `tool_result`; skipping `""` text and `tool_use`; converting non-empty string content to text block array).
   - Subsequent call goes straight to `"block-level"` (1 request).
   - 400/422 mentioning `cache_control` at `"block-level"` retries at `"none"` (no `cache_control`); subsequent call goes straight to `"none"` (1 request).
   - Worst-case chain (`extended` + `ttl` rejected + `top-level` rejected + `block-level` rejected) takes at most 4 total HTTP requests (3 retries) and 0 retries on future calls.
   - Caller `request.messages` and `request.tools` are never mutated.
6. Non-cache 400 fast-fail: generic 400 fails immediately in 1 HTTP request without downgrading or mutating the memo.
7. OpenCode Go `MissingSessionID` precedence: with `providerKind: "opencode-go"`, HTTP 400 `{ type: "MissingSessionID", error: { type: "invalid_request_error", param: "cache_control", message: "cache_control unsupported" } }` throws `PelenError("configuration")` in 1 request with no retry and no memo write (both `complete` and `stream`).
8. Abort & streaming: aborted signal before retry throws `PelenError("aborted")`; streaming fallback succeeds before any SSE frame; SSE `error` event after HTTP 200 never triggers a cache retry.
9. Per-model isolation: downgrading model A does not affect model B on the same transport instance.

Run: `npx vitest run tests/ai/transports/anthropic-messages.test.ts` (confirm new tests fail).

- [ ] **Step 2: Implement Anthropic prompt caching & shared `sendMessagesRequest` helper**

In `src/ai/transports/anthropic-messages.ts`:
1. Add `AnthropicCacheControl` (`{ type: "ephemeral"; ttl?: "1h" }`), `AnthropicSystemTextBlock`, optional `cache_control` on cacheable blocks, tools, and `AnthropicRequestBody`, and widen `AnthropicRequestBody.system` to `string | AnthropicSystemTextBlock[]`.
2. Add `private readonly cacheMemo = new CapabilityMemo<AnthropicCacheMemoEntry>()` (`{ placement: "top-level" | "block-level" | "none", ttlUnsupported?: boolean }`).
3. Implement `applyBlockLevelCacheControl(body, cacheControl)` placing at most 3 breakpoints (`system`, last tool, last non-empty cacheable message block) on cloned objects without mutating inputs.
4. Update `buildRequestBody(route, request, stream, effectiveCache, memo)` to return `{ body, placement, sentTtl }`.
5. Parse error responses once via `readErrorDetails(response)` returning `{ providerCode, parameter, message, errorPayload, retryAfter }`.
6. Extract shared `sendMessagesRequest(route, request, requestHeaders, stream, signal)` looping up to 4 attempts: check `signal.aborted`, build body, call `fetchImpl`, `rejectIfRedirect`, `reportRateLimits`, check `isOpenCodeGoMissingSession` FIRST before any cache retry, downgrade monotonically on explicit `400`/`422` `ttl` or `cache_control` rejections, else throw `classifyHttpFailure(...)`.

- [ ] **Step 3: Verify & commit**

Run:
```bash
npx vitest run tests/ai/transports/anthropic-messages.test.ts tests/ai/transports/opencode-go-session.test.ts
```
Commit: `feat(ai): enable default Anthropic prompt caching with memoized fallback`

---

## Task 3: OpenAI Chat Transport Retention & Memoization + Gemini Implicit Caching Verification

**Glossary terms & seams preserved:**
- **Prompt Cache**, **Transport**, **Protocol** (`openai-chat`, `google-gemini`), **Capability**, **Session**.
- Preserves `OpenCode Go` `MissingSessionID` precedence over cache retries in `OpenAIChatTransport`.
- Keeps `GoogleGeminiTransport` free of explicit `/cachedContents` CRUD and vendor-invalid fields.

**Files:**
- Modify: `src/ai/transports/capabilities.ts`
- Modify: `src/ai/transports/openai-chat.ts`
- Test (modify): `tests/ai/transports/openai-chat.test.ts`
- Test (modify): `tests/ai/transports/google-gemini.test.ts`

- [ ] **Step 1: Write failing tests first**

1. `tests/ai/transports/openai-chat.test.ts`:
   - Default retention forwards `prompt_cache_key` when present and omits `prompt_cache_retention`.
   - Extended retention (`retention: "extended"`) sends `prompt_cache_retention: "24h"`.
   - `promptCache: false` / `{ mode: "off" }` and `capabilities.promptCache: false` suppress both `prompt_cache_key` and `prompt_cache_retention`.
   - `capabilities.promptCacheKey: false` suppresses `prompt_cache_key` while still allowing `prompt_cache_retention: "24h"` when `retention: "extended"` and `promptCache !== false`.
   - Rejection detection & memoization (both `complete` and `stream`):
     - `prompt_cache_key` rejected via `param` or via `error.message` without `param` -> retries once, memoizes, subsequent call uses 1 HTTP request.
     - `prompt_cache_retention` rejected via `param` or via `error.message` without `param` -> retries without retention while preserving `prompt_cache_key`, memoizes, subsequent call uses 1 HTTP request.
     - Simultaneous rejection of both in one message -> drops both in 1 retry and memoizes both.
     - Sequential rejection (retention rejected, then key rejected) -> succeeds in 3 total requests and memoizes both.
     - Non-cache 400 fails immediately in 1 request without mutating memo.
   - OpenCode Go `MissingSessionID` precedence: 400 with `MissingSessionID` and `prompt_cache_retention` param/message throws `PelenError("configuration")` in 1 request without retry or memoization.
   - 256-entry FIFO eviction on `OpenAIChatTransport` memo.
2. `tests/ai/transports/google-gemini.test.ts`:
   - Passing `promptCache: true`, `false`, `"off"`, `{ mode: "auto", key: "k", retention: "extended" }`, and `promptCacheKey: "k"` never injects `prompt_cache_key`, `prompt_cache_retention`, `cache_control`, or `cachedContent` into Gemini JSON bodies (`complete` and `stream`).
   - Repeated calls with identical `system`, `tools`, and `messages` emit byte-identical JSON request bodies.
   - `usageMetadata.cachedContentTokenCount` maps cleanly to `usage.cachedInputTokens`.

Run: `npx vitest run tests/ai/transports/openai-chat.test.ts tests/ai/transports/google-gemini.test.ts` (confirm new OpenAI tests fail).

- [ ] **Step 2: Implement `capabilities.ts` and `OpenAIChatTransport` updates**

1. `src/ai/transports/capabilities.ts`: add `promptCache: boolean` to `ChatCapabilities`, returning `configured?.promptCache ?? true`.
2. `src/ai/transports/openai-chat.ts`:
   - Add `private readonly cacheMemo = new CapabilityMemo<OpenAICacheMemoEntry>()` (`{ keyUnsupported?: boolean; retentionUnsupported?: boolean }`).
   - Update `buildBaseParams(route, request)` using `resolvePromptCache({ request: request.promptCache, requestKey: request.promptCacheKey })` and `cacheMemo.get(route.model)`:
     - Only emit when `effective.mode === "auto" && capabilities.promptCache`.
     - Emit `prompt_cache_key` when `effective.key !== undefined && capabilities.promptCacheKey && memo?.keyUnsupported !== true`.
     - Emit `prompt_cache_retention: "24h"` when `effective.retention === "extended" && memo?.retentionUnsupported !== true`.
   - Replace `isPromptCacheKeyRejection` with `detectPromptCacheRejection(error, signal, providerKind, sent)`:
     - Check `!signal.aborted`, `APIError`, status 400/422, `openCodeGoMissingSessionPayload === undefined`, non-policy error.
     - Match `param` or word-boundary `error.message` for `prompt_cache_key` and/or `prompt_cache_retention` only among fields actually sent.
   - Use shared `executeWithCacheFallback` helper in both `complete` and `stream` (up to 3 total attempts: initial + max 2 drops), merging rejected flags into `cacheMemo`.

- [ ] **Step 3: Verify & commit**

Run:
```bash
npx vitest run tests/ai/transports/openai-chat.test.ts tests/ai/transports/google-gemini.test.ts tests/ai/transports/capabilities.test.ts
```
Commit: `feat(ai): memoize OpenAI cache capability fallbacks and support extended retention`

---

## Task 4: Usage & Pricing Accounting for `cacheWriteInputTokens` and Gemini Cached Rates

**Glossary terms & seams preserved:**
- **Usage Ledger**, **Budget Policy**, **Prompt Cache**.
- Preserves backward compatibility with two-method legacy `UsageLedger` implementations and keeps `UsageSnapshotTotals` untouched.

**Files:**
- Modify: `src/ai/usage/types.ts`
- Modify: `src/ai/usage/pricing.ts`
- Modify: `src/ai/usage/memory-ledger.ts`
- Modify: `src/ai/usage/reporting.ts`
- Modify: `src/ai/config.ts`
- Modify: `src/ai/router/router.ts`
- Test (modify): `tests/ai/usage-ledger.test.ts`
- Test (modify): `tests/ai/router-usage.test.ts`

- [ ] **Step 1: Write failing tests first**

1. `tests/ai/usage-ledger.test.ts`:
   - `resolveUsageCostUsd` and `estimateUsageCostUsd` bill `uncachedInput`, `cachedInputTokens`, and `cacheWriteInputTokens` at their respective rates; `cacheWritePerMillionUsd` defaults to `inputPerMillionUsd` when omitted; clamps `safeCached <= safeInput` and `safeCacheWrite <= safeInput - safeCached`; sanitizes negative/`NaN`/`Infinity` to `0`.
   - `DEFAULT_MODEL_PRICING`: `gemini-2.5-pro` (`cachedInputPerMillionUsd: 0.125`), `gemini-2.5-flash` (`cachedInputPerMillionUsd: 0.03`), Anthropic 5-minute write rates (`claude-sonnet-4-5`/`claude-sonnet-4-0`/`claude-3-5-sonnet-latest` = `3.75`, `claude-3-5-haiku-latest` = `1`, `claude-haiku-4-5` = `1.25`, `claude-opus-4-1`/`claude-opus-4-0` = `18.75`).
   - `createRouter` rejects negative or non-finite `pricing[model].cacheWritePerMillionUsd` with `PelenError("configuration")`.
   - `memoryUsageLedger` omits `cacheWriteInputTokens` from totals/rows when unreported, sums across records when reported, and sanitizes invalid counts to `0`.
2. `tests/ai/router-usage.test.ts`:
   - `router.complete` and `router.stream` with `usage: { inputTokens: 1_000_000, outputTokens: 0, cachedInputTokens: 200_000, cacheWriteInputTokens: 400_000 }` on `claude-sonnet-4-5` records `cacheWriteInputTokens: 400_000` in the ledger and computes cost `2.76` (`0.4 * 3 + 0.2 * 0.3 + 0.4 * 3.75`).
   - `router.usage.estimate("claude-sonnet-4-5", { inputTokens: 1_000_000, outputTokens: 0, cachedInputTokens: 200_000, cacheWriteInputTokens: 400_000 })` returns `2.76` (and returns `undefined` for negative/`NaN` `cacheWriteInputTokens`).

Run: `npx vitest run tests/ai/usage-ledger.test.ts tests/ai/router-usage.test.ts` (confirm new tests fail).

- [ ] **Step 2: Implement usage and pricing changes**

1. `src/ai/usage/types.ts`: add `cacheWritePerMillionUsd?` to `ModelPricing`, `cacheWriteInputTokens?` to `UsageRecord` and `UsageTotals`, and widen `RouterUsage.estimate` parameter to include `"cacheWriteInputTokens"`.
2. `src/ai/usage/pricing.ts`: add Gemini cached rates and Anthropic write rates in `DEFAULT_MODEL_PRICING`; add 6th argument `cacheWriteInputTokens?: number` with clamping to `resolveUsageCostUsd` and `estimateUsageCostUsd` + TSDoc `@param`.
3. `src/ai/usage/memory-ledger.ts`: track, sanitize, and sum `cacheWriteInputTokens` in accumulator and `record()`.
4. `src/ai/usage/reporting.ts`: validate and pass `usage.cacheWriteInputTokens` in `RouterUsage.estimate`.
5. `src/ai/config.ts`: validate `entry.cacheWritePerMillionUsd` with `assertNonNegativeFinite` when defined.
6. `src/ai/router/router.ts`: extract finite non-negative `cacheWriteInputTokens` in `recordUsage`, pass to `resolveUsageCostUsd`, and persist on `UsageRecord`.

- [ ] **Step 3: Verify & commit**

Run:
```bash
npx vitest run tests/ai/usage-ledger.test.ts tests/ai/router-usage.test.ts
```
Commit: `feat(ai): account for cacheWriteInputTokens and Gemini cached pricing`

---

## Task 5: Chat Engine Privacy-Safe Session Keys, Tool Loop Forwarding, ChatUsage & RPC Schema

**Glossary terms & seams preserved:**
- **Chat Protocol**, **Chat Session**, **Chat Engine**, **Tool Loop**, **Router Stream Adapter**, **Prompt Cache**.
- Preserves Web-standard Core purity in `src/chat/` and `src/chat/server/` (zero `node:*` imports; edge-safe SHA-256 fallback).
- Preserves `x-pelen-chat: 1` backward compatibility, leaves `UsageSnapshotTotalsSchema` (`z.strictObject`) untouched, and leaves `demo/` SQLite schema untouched.
- Never sends raw principal IDs or session IDs as `prompt_cache_key`.

**Files:**
- Create: `src/chat/server/prompt-cache-key.ts`
- Modify: `src/chat/protocol.ts`
- Modify: `src/chat/usage-aggregation.ts`
- Modify: `src/chat/server/message-mapper.ts`
- Modify: `src/chat/server/router-adapter.ts`
- Modify: `src/chat/server/tool-loop.ts`
- Modify: `src/chat/server/chat-engine.ts`
- Modify: `src/chat/server/handler.ts`
- Modify: `src/rpc/schemas.ts`
- Test (create): `tests/chat/server/prompt-cache.test.ts`
- Test (modify): `tests/chat/server/router-adapter.test.ts`
- Test (modify): `tests/chat/engine-usage.test.ts`

- [ ] **Step 1: Write failing tests first**

1. `tests/chat/server/prompt-cache.test.ts`:
   - `deriveChatPromptCacheKey`: matches `/^pelen-chat-[0-9a-f]{32}$/` (43 chars), deterministic for same `(scope, sessionId)`, distinct across principals and sessions, leaks neither raw `scope` nor raw `sessionId`, and produces identical digest via Web Crypto `crypto.subtle` and via the pure-JS SHA-256 fallback (with `crypto.subtle` temporarily stubbed to `undefined`).
   - `createChatEngine` precedence & forwarding:
     - Default (no `opts.promptCache`, no `agent.promptCache`): forwards `promptCacheKey: derivedKey` and `promptCache: undefined` across turns and multi-step tool loops, so Router default `"auto"` sends `derivedKey` AND Router `promptCache: false` suppresses caching cleanly.
     - `agent.promptCache` forwards both `promptCache` and `promptCacheKey: derivedKey`.
     - `CreateChatEngineOptions.promptCache` (static or async `(ctx, { sessionId }) => ...`): overrides `agent.promptCache` (returning `undefined` falls back to `agent.promptCache`); returning `false`/`"off"` suppresses `derivedKey`; returning `{ mode: "auto", key: "custom-key" }` overrides `derivedKey`.
     - Multi-turn session (turn 1 -> turn 2 -> regenerate) uses identical `derivedKey`; different principal gets a distinct key.
     - `createChatHandler({ router, promptCache })` forwards `promptCache` to the created engine.
   - `isChatUsage`, `mergeChatUsage`, `storedToUiMessages`, `ChatUsageSchema`: accept finite non-negative `cacheWriteInputTokens`, reject negative/`NaN`/`Infinity`, sum across turns without folding into `totalTokens`, preserve explicit `0`.
2. `tests/chat/server/router-adapter.test.ts`:
   - `defaultRouterStreamAdapter` forwards `promptCache` and `promptCacheKey` to `router.stream(request)` and copies `event.usage.cacheWriteInputTokens` to `turn.usage.cacheWriteInputTokens`.
3. `tests/chat/engine-usage.test.ts`:
   - Multi-step tool-loop test verifying `cacheWriteInputTokens` sums into `done.usage`, persists on `StoredChatMessage.usage`, aggregates into `ChatSessionSummary.usage`, and prices via `router.usage.estimate`.

Run: `npx vitest run tests/chat/server/prompt-cache.test.ts tests/chat/server/router-adapter.test.ts tests/chat/engine-usage.test.ts` (confirm red).

- [ ] **Step 2: Implement Chat & RPC changes**

1. `src/chat/server/prompt-cache-key.ts`: implement `deriveChatPromptCacheKey(scope: string | symbol, sessionId: string): Promise<string>` using `crypto.subtle.digest("SHA-256", bytes)` with pure-JS SHA-256 fallback, returning `` `pelen-chat-${hex.slice(0, 32)}` ``.
2. `src/chat/protocol.ts`: add optional `cacheWriteInputTokens?: number` to `ChatUsage` and validate with `isOptionalNonNegativeNumber` in `isChatUsage`.
3. `src/chat/usage-aggregation.ts`: add `"cacheWriteInputTokens"` to `NUMERIC_USAGE_KEYS` and `hasPositiveTokens`, and update `mergeChatUsage` TSDoc.
4. `src/chat/server/message-mapper.ts`: add `"cacheWriteInputTokens"` to `sanitizeStoredUsage`.
5. `src/chat/server/router-adapter.ts`: add optional `promptCache` and `promptCacheKey` to `RouterStreamInput`, forward in `streamRouterTurnInternal`, and copy `event.usage.cacheWriteInputTokens` into `usage`.
6. `src/chat/server/tool-loop.ts`: add optional `promptCache` and `promptCacheKey` to `RunToolLoopOptions`, forward in `runToolLoopInternal`.
7. `src/chat/server/chat-engine.ts`: add `promptCache` option to `CreateChatEngineOptions`, compute `promptCacheKey = await deriveChatPromptCacheKey(lock.scope, sessionId)` and `explicitPromptCache = (typeof opts.promptCache === "function" ? await opts.promptCache(ctx, { sessionId }) : opts.promptCache) ?? opts.agent?.promptCache`, and forward into `runToolLoopInternal`.
8. `src/chat/server/handler.ts`: add `promptCache?: CreateChatEngineOptions<Ctx>["promptCache"]` to `CreateChatHandlerRouterOptions` and forward to `createChatEngine`.
9. `src/rpc/schemas.ts`: add `cacheWriteInputTokens: z.number().finite().nonnegative().optional()` to `ChatUsageSchema` (leave `UsageSnapshotTotalsSchema` untouched).

- [ ] **Step 3: Verify & commit**

Run:
```bash
npx vitest run tests/chat/server/prompt-cache.test.ts tests/chat/server/router-adapter.test.ts tests/chat/engine-usage.test.ts tests/chat/protocol.test.ts tests/boundaries.test.ts
```
Commit: `feat(chat): derive privacy-safe prompt cache keys and track cacheWriteInputTokens`

---

## Task 6: Documentation, Public Skills & TSDoc Sync

**Glossary terms & seams preserved:**
- **Prompt Cache** (`GLOSSARY.md`), `docs/adr/0030-provider-prompt-caching.md`.
- Rule 6 (`npm run docs:check`), Rule 7 (`npm run docs:coverage`), Rule 8 (Known Model IDs only: `claude-sonnet-5-5`, `gpt-6.2-sol`, `gpt-6-luna`, `gemini-4-hydrogen`, `deepseek-v4.1-flash`), and `MAX_SKILL_BYTES = 12_000` in `scripts/build-skills.mjs`.

**Files:**
- Modify: `site/content/ai.md`
- Modify: `site/content/chat.md`
- Modify: `site/content/agents.md`
- Modify: `skills/pelen-ai/SKILL.md`
- Modify: `skills/pelen-chat/SKILL.md`
- Regenerate: `src/skills/data.ts` (via `npm run skills:write`)

- [ ] **Step 1: Update docs and public skills**

1. `site/content/ai.md`: add `## Prompt caching` covering default `"auto"` across Anthropic, OpenAI/compatible, Google Gemini, and OpenCode Go; `PromptCacheOption` config & opt-out across Router/Provider/Model/Request; retention & memoized fallback; `cacheWritePerMillionUsd` and `cacheWriteInputTokens`; plus a type-checking TypeScript example using only current Known Model IDs (`claude-sonnet-5-5`, `gpt-6-luna`).
2. `site/content/chat.md`: add `### Prompt caching` covering auto-derived `pelen-chat-<32-hex>` session `promptCacheKey` forwarding across Tool Loop steps (respecting Router/Provider `promptCache: false`), `CreateChatEngineOptions.promptCache`, prefix-stability tips, and `ChatUsage.cacheWriteInputTokens`.
3. `site/content/agents.md`: mention `AgentDefinitionOptions.promptCache` and `ModelPricing.cacheWritePerMillionUsd`.
4. `skills/pelen-ai/SKILL.md` and `skills/pelen-chat/SKILL.md`: sync concise API summaries while staying strictly under `12_000` bytes each.
5. Run `npm run skills:write` to regenerate `src/skills/data.ts`.

- [ ] **Step 2: Verify docs, TSDoc, site, skills & commit**

Run:
```bash
npm run skills:write && npm run build && npm run docs:check && npm run docs:coverage && npx vitest run tests/site tests/skills && npm run site:build && npm run guard:bundle -- --bundle site/dist
```
Commit: `docs(ai,chat): document default provider prompt caching and sync skills`

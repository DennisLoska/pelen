# Fallback Ladder Reliability Design Spec

**Auto-approve:** `auto-approve: true` ("full auto mode with all of my approval")
**Date:** 2026-12-28
**Status:** Auto-approved
**Branch:** `fix/fallback-ladder-runtime`

## Problem Statement

When a user configures a Fallback Ladder with OpenCode Go as the primary route and another configured provider (such as `anthropic/claude-haiku-5-5`) as the fallback, server-side chat turns fail with `"The AI service is temporarily unavailable. Please try again."` instead of falling back to Anthropic. Reordering Anthropic first makes the exact same request succeed.

Live investigation confirmed three concrete root causes in `@pelen/kit`:

1. **Default `fallbackOn` excludes `"auth"` (`src/ai/config.ts:40`):** Live application logs recorded `[pelen:chat] Provider authentication failed` (`PelenError("auth")`), and live OpenCode Go probes returned HTTP 403 `permission_error` (`"Model access is disabled for <model> in this workspace"`). Because `DEFAULT_ROUTING_POLICY.fallbackOn` only includes `["rate_limited", "provider_unavailable", "timeout"]`, `RequestRun.canFallback()` returns `false` for `"auth"` on unpinned ladders. The Router aborts instead of advancing to the fallback route, and `toChatError()` maps `"auth"` to client-facing `"unavailable"`. Meanwhile, unconfigured routes (missing API keys) already skip and fall back automatically on unpinned ladders, and `demo/server/ai/router.ts:89` had to manually add `"auth"` to work around the kit default.
2. **In-stream OpenAI Chat SSE errors are misclassified as `"internal"` (`src/ai/transports/http-errors.ts`, `src/ai/transports/openai-chat.ts`):** When an OpenAI-compatible or OpenCode Go server returns HTTP 200 `text/event-stream` and emits an SSE error event, the OpenAI SDK throws `APIError` with `status === undefined`. `classifyHttpFailure()` ignores `providerCode` whenever `status === undefined` (except OpenCode Go `MissingSessionID`) and falls through to `PelenError("internal")`, which cannot trigger fallback. `AnthropicMessagesTransport` already classifies structured SSE errors, creating transport asymmetry.
3. **Premature `{ type: "start" }` emission in `OpenAIChatTransport.stream()` (`src/ai/transports/openai-chat.ts:892`):** Live OpenCode Go SSE streams emit an empty role-only prelude chunk (`{"choices":[{"delta":{"role":"assistant"},"finish_reason":null}]}`). `OpenAIChatTransport.stream()` yields `{ type: "start", route }` immediately on that prelude chunk before any text, reasoning, tool call, or finish arrives. `RequestRun.stream()` treats any yielded event as `committed = true`, permanently blocking fallback if an SSE error or transport disconnect occurs before any caller-visible output. Both `AnthropicMessagesTransport` and `GoogleGeminiTransport` already emit `{ type: "start" }` lazily on the first real emitted event.

## Approaches Considered

### Approach 1 (Chosen): Unpinned `auth` fallback by default + pinned `auth` guard + structured SSE error classification + lazy OpenAI `start`
- Add `"auth"` to `DEFAULT_ROUTING_POLICY.fallbackOn` (`["rate_limited", "provider_unavailable", "timeout", "auth"]`), keeping `cooldownOn` (`["rate_limited", "provider_unavailable"]`) and retry eligibility unchanged.
- Guard `RequestRun.canFallback()` so pinned routes (`this.selection.pinned === true`) still treat `"auth"` as non-fallbackable and rethrow `PelenError("auth", { route, status, hint })` directly (preserving missing-credential diagnostics and pinned call contracts).
- Add conservative, exact-token SSE error classification (`status === undefined && streamEvent === true`) to `classifyHttpFailure()`, including OpenCode Go `GoUsageLimitError` across OpenAI and Anthropic transports, with zero message prose matching.
- Convert `OpenAIChatTransport.stream()` to emit `{ type: "start", route }` lazily through an `emit(event)` helper matching `AnthropicMessagesTransport` and `GoogleGeminiTransport`.
- Align `scriptedJudge` (`src/testing/eval.ts`), `demo/server/ai/router.ts`, `docs/adr/0002-classified-fallback-policy.md`, TSDoc, site docs, and public skills.
- **Trade-offs:** Unpinned ladders with broken primary credentials now fail over to subsequent ladder routes by default (visible via `attempt-failed` and `onFallback` hooks; opt-out via explicit `policy.fallbackOn`). Fixes all three root causes cleanly without introducing new `ErrorCode` values or prose matching.

### Approach 2 (Rejected): Reclassify HTTP 403 `permission_error` to another code and leave `"auth"` out of `fallbackOn`
- **Trade-offs:** Incomplete and brittle. Providers vary between HTTP 401 and 403 for expired subscription tokens, revoked keys, and workspace/model permission errors. An expired OpenCode Go credential with a healthy Anthropic fallback would still fail the user.

### Approach 3 (Rejected): Fix transports only and require apps to override `policy.fallbackOn`
- **Trade-offs:** Leaves the primary reported bug broken out of the box for every `@pelen/kit` consumer unless every app manually duplicates the `demo/` workaround.

## Detailed Design (Auto-approved)

### 1. Default `fallbackOn` and Pinned vs. Unpinned `auth` Semantics

- **`src/ai/config.ts`:**
  - Set `DEFAULT_ROUTING_POLICY.fallbackOn` to `["rate_limited", "provider_unavailable", "timeout", "auth"]`.
  - Leave `DEFAULT_ROUTING_POLICY.cooldownOn` as `["rate_limited", "provider_unavailable"]`.
- **`src/ai/router/router.ts` (`RequestRun.canFallback`):**
  - Return `false` when `error.code === "auth" && this.selection.pinned`.
  - Unpinned ladders (`this.selection.pinned === false`, including `{ provider, model, fallback: true }`, default deployment ladder, and `request.ladder`) fall back on `"auth"` when `"auth"` is in `config.policy.fallbackOn`, emitting `attempt-failed` (`code: "auth"`) and `fallback` (`reason: "auth"`), writing zero cooldowns and performing zero same-route retries.
  - Pinned routes (`this.selection.pinned === true`) rethrow `PelenError("auth", { route, status, hint })` directly, preserving value-free missing-credential hints when credentials are absent or disappear between `isConfigured()` and `transportFor()`.
  - Explicit `policy: { fallbackOn: [...] }` overrides without `"auth"` remain terminal on `"auth"` even on unpinned ladders.
  - When every route on an unpinned ladder fails or skips (including `"auth"`), `candidates()` throws `RoutesExhaustedError` containing all recorded attempts, which `toChatError()` maps to client-safe `"unavailable"`.
- **`src/testing/eval.ts` (`scriptedJudge`):**
  - Mirror `Router.completeObject()`'s pinned vs. unpinned `auth` rule: determine `const isPinned = (request.provider !== undefined || request.model !== undefined || request.fallback === false) && request.fallback !== true;`, and guard `!(error.code === "auth" && isPinned)` alongside `DEFAULT_ROUTING_POLICY.fallbackOn.includes(error.code)`. Unpinned `fail.auth()` wraps into `RoutesExhaustedError([{ route, outcome: "failed", code: "auth" }])`; pinned `fail.auth()` preserves `PelenError("auth")`.

### 2. Structured In-Stream SSE Error Classification

- **`src/ai/transports/http-errors.ts`:**
  - Add optional `providerType?: string` to `ClassifyHttpFailureInput`.
  - Add exact OpenCode Go usage-limit identifier helper `isOpenCodeGoUsageLimit(payload: unknown): boolean` checking exact `"GoUsageLimitError"` in `type`, `code`, or `name` (top-level or nested `payload.error`). Keep `isOpenCodeGoMissingSession()` strictly checking `type` and `code` only (never `name`, preserving existing `MissingSessionID` negative tests).
  - In `classifyHttpFailure()`, keep abort, network failure, and OpenCode Go `MissingSessionID` precedence unchanged.
  - When `status === undefined && input.streamEvent === true`:
    1. If `input.providerKind === "opencode-go"` and (`input.providerCode?.trim() === "GoUsageLimitError"` || `input.providerType?.trim() === "GoUsageLimitError"` || `isOpenCodeGoUsageLimit(input.errorPayload)`), return `new PelenError("rate_limited", errorOptions(route, undefined, retryAfterMs))`.
    2. Evaluate exact normalized tokens via `classifySseToken(token, parameter, route, retryAfterMs)` on `providerCode` first, then `providerType` if `providerCode` is unrecognized:
       - `rate_limit_error`, `rate_limit_exceeded`, `insufficient_quota` -> `rate_limited` (preserving `retryAfterMs`)
       - `server_error`, `overloaded_error`, `api_error`, `service_unavailable`, `upstream_error`, `internal_error` -> `provider_unavailable` (preserving `retryAfterMs`)
       - `timeout_error`, `request_timeout` -> `timeout`
       - `authentication_error`, `permission_error`, `invalid_api_key` -> `auth`
       - `POLICY_CODES` -> `policy`
       - `UNSUPPORTED_CAPABILITY_CODES` -> `unsupported_capability` (marking non-`response_format` parameter errors via `markNonResponseFormatCapabilityError`)
       - `invalid_request_error`, `not_found_error`, `request_too_large`, `context_length_exceeded` -> `invalid_request`
    3. Unknown tokens or missing `streamEvent: true` still return `PelenError("internal")`. Message prose is never inspected.
- **`src/ai/transports/openai-chat.ts`:**
  - Add `extractApiErrorType(error: APIError)` reading `error.type` / `error.error.type`, and pass `providerType` to `classifyHttpFailure()`.
  - Keep `openCodeGoMissingSessionPayload(error, providerKind)` for `MissingSessionID`, and when `providerKind === "opencode-go"` and `status === undefined` (in-stream error), also pass a minimal frozen sentinel `{ name: "GoUsageLimitError" }` if `isOpenCodeGoUsageLimit(error.error)` is true (never forwarding raw error bodies or messages).
- **`src/ai/transports/anthropic-messages.ts`:**
  - Route `classifyAnthropicSseError()` through `classifyHttpFailure({ route, providerCode: errorType, providerKind, errorPayload: payload, streamEvent: true })` so Anthropic and OpenAI transports share one exact SSE error table (preserving `MissingSessionID`, adding `GoUsageLimitError` for `opencode-go`, and eliminating duplicated mappings).

### 3. Lazy `{ type: "start" }` Emission in `OpenAIChatTransport.stream()`

- **`src/ai/transports/openai-chat.ts`:**
  - Remove the eager `if (!started) { started = true; yield { type: "start", route: routeCopy }; }` inside the chunk loop.
  - Introduce a local `function* emit(event: StreamEvent)` helper matching `AnthropicMessagesTransport.stream()` and `GoogleGeminiTransport.stream()` that checks `signal.aborted`, emits `{ type: "start", route: routeCopy }` once immediately before the first emitted event, and yields `event`.
  - Route all yielded events (`reasoningFilter` events, `tool-call-delta`, post-loop `reasoningFilter.finish()`, assembled `tool-call`, and `finish`) through `yield* emit(...)`.
  - Empty prelude chunks (`delta: { role: "assistant" }`, empty `choices`, usage-only chunks) and stripped reasoning in `reasoning: "strip"` mode do not trigger `start` or commit the stream. Pre-output SSE errors or disconnects after a prelude chunk fall back cleanly; empty completions with `finish_reason` still emit `start` then `finish`; streams truncated after only a prelude chunk throw `PelenError("invalid_output")` without emitting `start`.

### 4. Demo, ADR, TSDoc, Site Docs, and Public Skills

- **`demo/server/ai/router.ts`:** Update OpenCode Go `defaultModel` from `"gpt-6-luna"` (workspace-disabled on live OpenCode Go) to `"deepseek-v4.1-flash"` (a current `KNOWN_MODELS` ID that is live-enabled) and add its pricing entry while keeping `"gpt-6-luna"` pricing.
- **`docs/adr/0002-classified-fallback-policy.md`:** Amend to record `"auth"` in default `fallbackOn` for unpinned ladders, pinned `"auth"` fail-fast, no cooldown/retry on `"auth"`, lazy stream `start`, and structured SSE error classification.
- **`src/ai/types.ts`:** Update TSDoc on `ErrorCode` and `RoutingPolicy.fallbackOn` to list `"auth"` alongside `"rate_limited"`, `"provider_unavailable"`, and `"timeout"` (noting pinned `"auth"` stays terminal).
- **`site/content/testing.md`, `site/content/ai.md`, `skills/pelen-testing/SKILL.md`, `skills/pelen-ai/SKILL.md`:** Sync documentation for default `fallbackOn`, `fail.auth()`, and `scriptedJudge`, then rebuild embedded skills (`src/skills/data.ts`).

## Assumptions

- Derived under `auto-approve: true`: callers configuring an unpinned Fallback Ladder expect authentication/permission failures on route #1 (401/403, including OpenCode Go workspace-disabled models) to fail over seamlessly to route #2 on the server, while callers needing strict fail-fast on auth pass an explicit `policy.fallbackOn` without `"auth"`.
- `"auth"` remains excluded from `cooldownOn` and same-route retries so recovered keys and sibling models on repeated-provider ladders are never blocked by stale cooldowns.
- Consumer apps that hardcode their own `policy.fallbackOn` (such as Basho) will inherit this fix once they update to the released `@pelen/kit` patch and remove or widen their custom `fallbackOn` override.

## Verification Strategy

- Failing-first unit tests in `tests/ai/config.test.ts`, `tests/ai/router/complete.test.ts`, `tests/ai/router/stream.test.ts`, `tests/ai/transports/http-errors.test.ts`, `tests/ai/transports/openai-chat.test.ts`, `tests/ai/transports/anthropic-messages.test.ts`, `tests/ai/providers/contracts.test.ts`, `tests/chat/server/router-adapter.test.ts` / chat engine fallback test, and `tests/testing/eval.test.ts`.
- Full Verification Matrix gates per `npm run verify:plan` (V0, V1, V2, V6, V8/V9 as selected, plus live check V7 if shell credentials allow).

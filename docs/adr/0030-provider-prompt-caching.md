# ADR-0030: Cost-Efficient-by-Default Provider Prompt Caching

`@pelen/kit` enables prompt caching by default (`mode: "auto"`) via a unified `PromptCacheConfig` across Router, Provider, Agent, Chat Engine, and Request layers, with per-transport compatibility fallback and bounded capability memoization.

**Status:** accepted

**Considered Options:**
- **Opt-in provider-specific wire options:** Preserves 1:1 vendor fields, but fragments multi-provider fallback ladders, leaks vendor parameters into chat and app code, and leaves default deployments paying full uncached input rates.
- **Full cache lifecycle manager (per-block `Message` annotations, client token counting, Gemini `/cachedContents` CRUD):** Adds hourly storage billing risks, breaks cross-provider fallback when context lives server-side, and leaks vendor breakpoint mechanics into provider-agnostic `Message` types.
- **Unified `PromptCacheConfig` (`mode`, `key`, `retention`) + automatic transport defaults + memoized compatibility fallback + hashed Chat Engine session keys (chosen):** Delivers immediate cost savings across Anthropic, OpenAI/compatible, Google Gemini, and OpenCode Go with a small API surface, zero breaking changes, and zero database schema churn.

**Consequences:**
- `AnthropicMessagesTransport` sends top-level `cache_control: { type: "ephemeral" }` (plus `ttl: "1h"` for `retention: "extended"`) by default, automatically downgrading `ttl` and placement (`top-level` -> `block-level` -> `none`) on HTTP 400/422 cache rejections with bounded per-model memoization (256 entries, FIFO).
- `OpenAIChatTransport` forwards `prompt_cache_key` and optional `prompt_cache_retention: "24h"` (only for `retention: "extended"`), memoizing per-model 400/422 rejections matched by `param` or error message so incompatible endpoints pay at most one downgrade retry.
- `GoogleGeminiTransport` relies on automatic implicit prefix caching with deterministic request serialization; explicit Gemini `/cachedContents` lifecycle management remains out of scope.
- `OpenCode Go` `MissingSessionID` diagnostics retain strict precedence over cache fallback retries on both OpenAI and Anthropic protocols.
- `createChatEngine` derives an opaque SHA-256 `pelen-chat-<32-hex>` `promptCacheKey` per `(principal, sessionId)` by default without overriding Router or Provider `promptCache: false` settings.
- `ModelPricing` gains optional `cacheWritePerMillionUsd` (defaulting to `inputPerMillionUsd`), and `UsageRecord`, `UsageTotals`, `resolveUsageCostUsd`, `estimateUsageCostUsd`, `RouterUsage.estimate`, and `ChatUsage` account for `cacheWriteInputTokens`.

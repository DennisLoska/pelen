# ADR-0002: Classified Fallback Policy and Stream Cutoff

## Status

Accepted (Amended 2026-12-28: include `auth` in default unpinned `fallbackOn`, lazy stream `start`, and structured SSE error classification)

## Context

Automatic failover from a subscription provider (OpenCode Go) to pay-per-token providers (OpenAI, Anthropic) carries financial and correctness risk if triggered blindly on malformed requests, disallowed models, policy rejections, caller aborts, or half-emitted streams. At the same time, real-world fallback ladders routinely encounter per-model or workspace-level HTTP 403 `permission_error` denials (such as workspace-disabled models on OpenCode Go) or expired/revoked credentials on the primary route while a configured fallback provider is healthy. Failing the entire unpinned ladder on `auth` contradicts unconfigured-route skipping and forces every application to re-add `"auth"` manually.

## Decision

Default `fallbackOn` includes `rate_limited`, `provider_unavailable`, `timeout` (when deadline budget remains), and `auth` on unpinned ladders. Pinned routes (explicit `provider`/`model` without `fallback: true`, or `fallback: false`) never fall back and preserve direct `PelenError("auth")` diagnostics with value-free missing-credential hints. `auth` never writes a cooldown entry by default and is never retried on the same route; callers requiring strict fail-fast on broken primary credentials across unpinned ladders override `policy.fallbackOn` without `"auth"`. Malformed requests (`invalid_request`), policy rejections (`policy`), disallowed models (`model_not_allowed`), invalid structured outputs (`invalid_output`), and caller aborts (`aborted`) never fall back by default. During streaming, fallback is permitted only before the first caller-visible event is emitted: transports emit `{ type: "start" }` lazily on the first real output or finish event (never on empty role-only prelude chunks) and classify pre-output structured SSE errors conservatively by exact error code or type; any post-output error terminates the stream.

## Consequences

- Unpinned fallback ladders fail over gracefully across HTTP 401/403 credential and workspace model-access denials, pre-output structured SSE errors, rate limits, and provider outages without leaking raw provider bodies to clients.
- Callers never silently pay fallback API rates for invalid prompts, policy rejections, allowlist violations, or structured output validation failures, and can opt out of `auth` failover with one `policy.fallbackOn` override.
- Pinned routes retain direct `PelenError("auth")` errors with value-free credential source hints.
- Streams never concatenate partial responses from two different models, and empty SSE prelude chunks no longer prematurely commit a stream before output begins.
- Transport adapters classify HTTP and SSE provider errors conservatively from structured status/code/type fields rather than substring-matching arbitrary error prose.

---
name: pelen-ai
description: Use when routing LLM calls across providers with quota cooldowns, fallback ladders, structured outputs, or migrating from kerf to pelen/ai.
---

# pelen/ai

`pelen/ai` (also re-exported from the root `pelen` Entry Point) is a quota-aware LLM router supporting OpenAI, Anthropic, OpenCode Go, LM Studio, OpenAI-compatible servers, and custom transports with automatic fallback, retries, and cooldown persistence.

## When to use

Use this skill when configuring multi-provider LLM routing on Node or Bun servers, streaming completions, requesting validated structured JSON outputs, persisting rate-limit cooldowns, or migrating an existing `kerf` integration.

## Install

```bash
npm install pelen
# or: bun add pelen | pnpm add pelen | yarn add pelen
```

`pelen/ai` only depends on `openai` and Node built-ins; it never imports SolidJS or browser UI packages.

## Core API

Fluent builder (`pelen()`) or declarative config (`createRouter()`):

```ts
import {
  PelenError,
  anthropic,
  fileCooldownStore,
  lmstudio,
  memoryCooldownStore,
  openai,
  openaiCompatible,
  opencodeGo,
  pelen,
} from "pelen/ai";

const router = pelen()
  .use(opencodeGo({ defaultModel: "glm-5" }))
  .use(openai({ defaultModel: "gpt-4o-mini" }))
  .use(anthropic({ defaultModel: "claude-3-5-sonnet-latest" }))
  .use(lmstudio({ defaultModel: "local-model" }))
  .use(openaiCompatible({ id: "vllm", baseURL: "http://127.0.0.1:8000/v1", defaultModel: "qwen" }))
  .fallback("opencode-go", "openai", "anthropic", "lmstudio")
  .cooldowns(fileCooldownStore())
  .timeout(30_000)
  .build();
```

Completions, streaming, structured output, catalog, and status:

```ts
const completion = await router.complete({
  messages: [{ role: "user", content: "Summarize this diff." }],
});

for await (const event of router.stream({
  messages: [{ role: "user", content: "Stream a haiku." }],
})) {
  if (event.type === "text-delta") process.stdout.write(event.text);
}

const structured = await router.completeObject({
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

const catalog = await router.listModels();
const status = await router.status();
```

Cooldown persistence:
- `memoryCooldownStore()` — in-memory store for serverless functions and tests.
- `fileCooldownStore({ path?, lockTimeoutMs? })` — atomic lock-guarded JSON store defaulting to `<cacheRoot>/pelen/cooldowns.json` with a read-only fallback to `<cacheRoot>/kerf/cooldowns.json`, where `<cacheRoot>` is `$XDG_CACHE_HOME` if set or `<home>/.cache` (`~/.cache` on Linux/macOS, `%USERPROFILE%\.cache` / `os.homedir()/.cache` on Windows). Passing an explicit `path` disables the legacy fallback.
- Custom `CooldownStore` — implement `{ get, set, list }` against Redis, SQLite, or Postgres.

Error classes:
- `PelenError` — typed router/provider errors with `.code` (`auth`, `rate_limited`, `timeout`, `provider_unavailable`, etc.), `.route`, `.status`, `.retryAfterMs`, and `.toJSON()`.
- `ModelNotAllowedError` — thrown when a requested model is blocked by a provider allowlist.
- `RoutesExhaustedError` — thrown when every eligible route on the ladder failed or is in cooldown.

### Migrating from kerf

Deprecated compatibility aliases (`kerf`, `KerfError`, `KERF_VERSION`, `KERF_USER_AGENT`) remain exported until 1.0.0:

| Legacy `kerf` | Current `pelen/ai` | Notes |
| --- | --- | --- |
| `kerf()` | `pelen()` | Root `pelen` and `pelen/ai` export identical router symbols |
| `KerfError` | `PelenError` | `KerfError === PelenError` (same class constructor, so `err instanceof KerfError` still matches in existing catch blocks) |
| `~/.cache/kerf/cooldowns.json` | `~/.cache/pelen/cooldowns.json` | `fileCooldownStore()` resolves both paths under `<cacheRoot>` (`$XDG_CACHE_HOME`, defaulting to `<home>/.cache` such as `~/.cache`) and reads `<cacheRoot>/kerf/cooldowns.json` read-only when the `pelen` file does not exist |
| `Kerf/<version>` (`KERF_USER_AGENT`) | `Pelen/<version>` (`PELEN_USER_AGENT`) | Updated default User-Agent prefix (`Kerf/` -> `Pelen/`) |

## Composition rules

- Supply provider credentials via environment variables (`OPENAI_API_KEY`, `ANTHROPIC_API_KEY`, OpenCode Go env vars) on the server.
- Share one built `Router` instance across requests so cooldown state and OpenCode Go default sessions stay consistent.
- Use `allow` on providers when exposing user-selectable models through `createAiSettingsHandler`.
- Use `custom({ id, defaultModel, transport })` for deterministic unit tests without network calls.

## Anti-patterns

- Importing `pelen/ai` in browser bundles or passing API keys through client code.
- Creating a fresh `fileCooldownStore()` per request with conflicting lock files or ignoring `PelenError` codes.
- Pinning a route (`{ provider, model }`) while expecting automatic fallback unless `fallback: true` is explicitly set.
- Continuing to write new code with deprecated `kerf` / `KerfError` aliases instead of `pelen` / `PelenError`.

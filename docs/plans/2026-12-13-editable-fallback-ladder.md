# Editable Fallback Ladder Implementation Plan

> **For agentic workers:** REQUIRED SKILL: invoke the dispatch skill via the skill tool to implement this plan task-by-task. Execution is subagent-driven only: never execute inline. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let authenticated users edit, save, and reset the ordered Route Ladder for automatic chat routing, and choose Eligible Models from server-side provider discovery.

**Auto-approved:** auto-approve: true

**Architecture:** Pass a request-scoped `RouteLadder` through the existing `Router`. A principal-scoped `AiLadderStore` supplies the Ladder Override through the AI Settings Service. HTTP and tRPC share that service contract, and the SolidJS `<FallbackLadderEditor>` consumes the isomorphic AI Settings Client. Explicit Model Overrides take precedence over automatic routing.

**Tech Stack:** TypeScript, Web Fetch and AbortSignal APIs, OpenAI and Anthropic transport adapters, SolidJS, `@kobalte/core`, Zod v4, tRPC v11, Vitest.

**Design references:** [Committed design spec](../specs/2026-12-13-fallback-cascade-settings-design.md), [ADR-0020](../adr/0020-editable-fallback-ladder.md).

---

## File Structure

| Task | Files | Responsibility |
| --- | --- | --- |
| 1 | Modify `src/ai/types.ts`, `src/ai/router/selection.ts`, `src/ai/router/router.ts`, `src/ai/status.ts` | Define and validate a Route Ladder, select routes on existing Router paths, and report status for the selected models. |
| 1 | Modify `tests/ai/router/selection.test.ts`, `tests/ai/router/complete.test.ts`, `tests/ai/router/stream.test.ts`, `tests/ai/structured/structured.test.ts`, `tests/ai/status.test.ts` | Cover selection, generation, streaming cutoff, Structured Output, and model-scoped status. |
| 2 | Create `src/ai/discovery.ts`. Modify `src/ai/types.ts`, `src/ai/index.ts`, `src/ai/router/router.ts`, `src/ai/providers/index.ts`, `src/ai/transports/anthropic-messages.ts`, `src/ai/transports/openai-chat.ts` | Implement discovery, share provider adapter construction, handle listing responses, and expose `Router.ladderSettings`. |
| 2 | Create `tests/ai/discovery.test.ts`. Modify `tests/ai/transports/anthropic-messages.test.ts` | Cover provider inventory, policy filtering, pagination, credential rotation, cache behavior, and error hygiene. |
| 3 | Modify `src/chat/protocol.ts`, `src/chat/endpoints.ts`, `tests/chat/endpoints.test.ts` | Define Ladder client types and derive the Ladder endpoints. The existing wildcard exports in `src/chat/index.ts` publish both modules. |
| 4 | Create `src/chat/server/ladder-store.ts`. Modify `src/chat/server/ai-settings-service.ts`, `src/chat/server/ai-settings.ts`, `src/chat/server/chat-engine.ts`, `src/chat/server/router-adapter.ts`, `src/chat/server/tool-loop.ts`, `src/chat/server/index.ts` | Implement persistence, validation, snapshots, HTTP handlers, and per-turn routing. |
| 4 | Create `tests/chat/server/ladder-store.test.ts`, `tests/chat/server/ai-settings-ladder.test.ts`. Modify `tests/chat/server/ai-settings.test.ts`, `tests/chat/server/sessions-and-engine.test.ts`, `tests/chat/server/router-adapter.test.ts` | Prove concurrency, principal isolation with a custom store, drift, HTTP behavior, and stream request forwarding. |
| 5 | Modify `src/server/features/settings.ts`, `src/server/features/chat.ts`, `src/server/internal.ts` | Mount optional Ladder routes and share routing with same-Router chat. |
| 5 | Create `tests/server/ladder-settings-feature.test.ts`. Modify `tests/server/routes-drift.test.ts`, `tests/server/runtime-agnostic.test.ts` | Cover feature opt-in, authorization, Origin Guard, endpoint methods, and built import closure. |
| 6 | Modify `src/rpc/schemas.ts`, `src/rpc/index.ts`, `src/rpc/types.ts`, `src/rpc/client.ts`, `src/rpc/server/routers/ai-settings.ts` | Publish Zod schemas, nested tRPC procedures, and the client adapter. |
| 6 | Create `tests/rpc/ai-ladder.test.ts`. Exercise existing `tests/rpc/trpc-fullstack.test.ts` and `tests/rpc/trpc-edge-cases.test.ts` | Verify input and output types, real tRPC calls, and error mapping. |
| 7 | Create `src/ui/ai/fallback-ladder-editor.tsx`. Modify `src/ui/ai/validate-snapshot.ts`, `src/ui/ai/create-ai-settings.ts`, `src/ui/ai/ai-settings-panel.tsx`, `src/ui/primitives/select.tsx`, `src/ui/index.ts` | Implement validated clients, snapshot sequencing, the accessible editor, and panel integration. |
| 7 | Create `tests/ui/fallback-ladder-editor.test.tsx`. Modify `tests/ui/ai-settings.test.tsx` | Cover editing, accessibility, discovery, stale responses, cancellation, and integration modes. |
| 8 | Modify `demo/server/app.ts`, `demo/server/providers.ts`, `demo/tests/server-trpc.test.ts` | Share Ladder persistence across demo transports and exercise fallback without paid credentials. |
| 8 | Modify `GLOSSARY.md`, `docs/adr/0020-editable-fallback-ladder.md`, `skills/pelen-ai/SKILL.md`, `skills/pelen-chat/SKILL.md`, `skills/pelen-ui/SKILL.md`, `skills/pelen/SKILL.md`, `src/skills/data.ts`, `site/content/components.json`, `site/content/ai.md`, `site/content/chat.md`, `site/content/components.md`, `site/content/server.md`, `site/content/rpc.md` | Document the shipped contracts, register the UI component, and regenerate the Skills bundle. |
| 8 | Modify `tests/public-api.test.ts`, `tests/__snapshots__/public-api.test.ts.snap`, `tests/ui/public-api.test.tsx`, `tests/ui/__snapshots__/public-api.test.tsx.snap` | Verify and record the built package’s public exports and declaration shapes. |

---

### Task 1: Route Ladder selection and status [complex -> implementer-deep]

**Files:**
- Modify: `src/ai/types.ts`, `src/ai/router/selection.ts`, `src/ai/router/router.ts`, `src/ai/status.ts`
- Test: `tests/ai/router/selection.test.ts`, `tests/ai/router/complete.test.ts`, `tests/ai/router/stream.test.ts`, `tests/ai/structured/structured.test.ts`, `tests/ai/status.test.ts`

**Glossary and seams:** Ladder, Route Ladder, Route, Pinned Route, Allowlist, Cooldown, Quota Scope, Structured Output. Preserve the Router’s shared attempt engine and ADR-0002 fallback behavior.

- [ ] **Step 1: Write the failing tests (tester red step)**
  Use `fakeTransport` and existing Router test fixtures. Assert that:
  - An edited `[beta/vendor/fast, alpha/alpha-new]` Ladder selects `beta` with the literal model `vendor/fast`.
  - `fallback: false` selects only the first entry.
  - A named provider without an explicit model uses its edited model in the request Ladder, or its deployment default when absent from the request Ladder.
  - A pin (`provider` + `model`) with `fallback: true` precedes the remaining edited routes (excluding that provider from subsequent candidates).
  - Invalid Ladders reject with `PelenError("invalid_request")` and zero upstream attempts: empty array, malformed entries, duplicate providers, registered provider omitted from deployment Ladder, unknown provider, whitespace-only or padded IDs, disallowed model, and unmapped strict OpenCode Go model.
  - Edited routes work through `complete`, `stream`, and `completeObject`.
  - For streaming, first-provider failure before output falls through to the edited second model, while failure after a text delta stops the stream.
  - For `router.status({ ladder })`, the selected model controls the probe, reported `defaultModel`, and Quota Scope cooldown lookup, while a subsequent unedited `router.status()` retains deployment defaults.

- [ ] **Step 2: Run tests to verify they fail**
  Run: `npx vitest run --project node tests/ai/router/selection.test.ts tests/ai/router/complete.test.ts tests/ai/router/stream.test.ts tests/ai/structured/structured.test.ts tests/ai/status.test.ts`
  Expected: FAIL (deployment models selected instead of edited Ladder, invalid Ladders not rejected, or status ignores `options.ladder`).

- [ ] **Step 3: Implement request-scoped Route Ladder selection and status**
  Add to `src/ai/types.ts`:
  ```ts
  export type RouteLadder = readonly Route[];

  // Additive on RequestOptions and StatusOptions:
  ladder?: RouteLadder;
  ```
  - Add `validateLadder(config: NormalizedRouterConfig, ladder: RouteLadder): void` to `src/ai/router/selection.ts`. Use `config.ladder` for deployment membership, `matchesModel` for the Allowlist, and `resolveOpenCodeProtocol` from the provider leaf for strict OpenCode Go validation. Throw `PelenError("invalid_request")` on failure. Preserve literal model IDs (including `/`).
  - Use the validated request Ladder as the candidate sequence in `selectRoutes`. A provider-only pin takes its model from the matching Ladder entry, then from the provider default. On a request with an edited Ladder, count its selected models as additional evidence for bare model ownership while preserving existing provider-prefix rules for explicit model strings. With `fallback: true`, prepend the explicit pin and remove that provider from subsequent candidates.
  - Validate selection in the common `RequestRun` path before starting attempts and before allocating its deadline timer.
  - In `Router.status`, validate `options.ladder` before calling `buildStatus`. Retain `buildStatus`'s existing argument order. Use `options.ladder` to produce the status Ladder, put its providers first, append remaining deployment providers then other registered providers, and use each selected model for its probe, reported `defaultModel`, and route cooldown lookup.

- [ ] **Step 4: Run tests to verify they pass**
  Run: `npx vitest run --project node tests/ai/router/selection.test.ts tests/ai/router/complete.test.ts tests/ai/router/stream.test.ts tests/ai/structured/structured.test.ts tests/ai/status.test.ts`
  Expected: PASS.

- [ ] **Step 5: Commit**
  ```bash
  git add src/ai/types.ts src/ai/router/selection.ts src/ai/router/router.ts src/ai/status.ts tests/ai/router/selection.test.ts tests/ai/router/complete.test.ts tests/ai/router/stream.test.ts tests/ai/structured/structured.test.ts tests/ai/status.test.ts
  git commit -m "feat(ai): support request-scoped fallback ladders"
  ```

---

### Task 2: Eligible Model discovery [complex -> implementer-deep]

**Files:**
- Create: `src/ai/discovery.ts`
- Modify: `src/ai/types.ts`, `src/ai/index.ts`, `src/ai/router/router.ts`, `src/ai/providers/index.ts`, `src/ai/transports/anthropic-messages.ts`, `src/ai/transports/openai-chat.ts`
- Test: `tests/ai/discovery.test.ts`, `tests/ai/transports/anthropic-messages.test.ts`

**Glossary and seams:** Eligible Model, Catalog, Known Models, Allowlist, Protocol, Transport, Credential Source, Env Source, Cooldown, Usage Ledger. Keep discovery scoped to one Router and provider; zero `node:*` imports.

- [ ] **Step 1: Write the failing tests (tester red step)**
  Use injected `fetch` responses for built-in adapters, fake timers or Router `Clock` for time boundaries, and a Custom Transport for cancellation. Assert:
  - OpenAI uses configured fetch, base URL, headers, and key; non-chat families (`text-embedding-*`, `whisper-*`, `tts-*`, `dall-e-*`, `gpt-image-*`, `omni-moderation-*`, `text-moderation-*`, `babbage-*`, `davinci-*`, `sora-*`) are filtered unless explicitly declared/default; Allowlist applies to every source.
  - Anthropic consumes multi-page responses via `after_id`, preserves metadata and headers, and caps at 10 pages or 1,000 items; malformed `data` or missing/repeated cursors yield typed issues without unbounded retries.
  - OpenCode Go calls both configured protocol adapters under one shared deadline, deduplicates by model ID, filters strict-protocol mismatches, and preserves a successful protocol’s models with typed issue for the failing sibling.
  - Compatible/LM Studio and Custom Transports expose declared models with `unsupported` on `404`/`405` or missing `listModels`; LM Studio local placeholder works; missing keys return `unconfigured`; Known Models appear only on built-in default endpoints when live inventory is unavailable.
  - Caching & resilience: fresh hit < 5 min, refresh on expiry, stale recovery on transient failure <= 15 min, catalog fallback after 15 min; same-key coalescing with independent caller abort (`timeout` issue + catalog); explicit `refresh: true` 5s throttle; `Retry-After` backoff capped at 60s; 5s discovery deadline (or shorter provider timeout); credential rotation evicts old cache and prevents stale repopulation; `401`/`403` evicts prior live cache; serialized output never leaks keys, URLs, headers, or upstream error bodies; generation cooldowns, rate limits, and usage remain untouched.

- [ ] **Step 2: Run tests to verify they fail**
  Run: `npx vitest run --project node tests/ai/discovery.test.ts tests/ai/transports/anthropic-messages.test.ts tests/ai/catalog.test.ts`
  Expected: FAIL (missing `router.ladderSettings` and Anthropic single-page listing).

- [ ] **Step 3: Implement provider model discovery and `Router.ladderSettings`**
  Define and export in `src/ai/types.ts` (re-exported via `src/ai/index.ts`):
  ```ts
  export type ProviderModelDiscoveryIssue =
    | "unconfigured" | "unsupported" | "unauthorized"
    | "rate_limited" | "timeout" | "unavailable";

  export interface ProviderModelDiscoveryOptions {
    refresh?: boolean;
    signal?: AbortSignal;
  }

  export interface DiscoveredCatalogModel extends CatalogModel {
    source: "live" | "stale" | "catalog";
  }

  export interface ProviderModelDiscovery {
    provider: ProviderId;
    models: readonly DiscoveredCatalogModel[];
    issues: readonly ProviderModelDiscoveryIssue[];
    checkedAt: string | null;
  }

  export interface RouterLadderSettings {
    validateLadder(ladder: RouteLadder): void;
    listProviderModels(
      provider: ProviderId,
      options?: ProviderModelDiscoveryOptions,
    ): Promise<ProviderModelDiscovery>;
  }

  // Additive on Router:
  readonly ladderSettings?: RouterLadderSettings;
  ```
  - Instantiate discovery once in `createRouter` and always attach `ladderSettings`. Restrict `listProviderModels` to deployment Ladder providers (`PelenError("invalid_request")` otherwise). Keep `Router.listModels` unchanged.
  - Refactor private transport construction in `src/ai/providers/index.ts` so discovery can pass a resolved credential and select each OpenCode Go protocol independently without generation telemetry callbacks.
  - Update `AnthropicMessagesTransport.listModels` to paginate via `has_more` + `after_id` (URL-encoded, max 10 pages / 1,000 items, stop/issue on missing/repeated cursor, reject malformed `data` envelope with sanitized `PelenError`). Ensure `OpenAIChatTransport.listModels` also rejects malformed responses cleanly.
  - Implement `src/ai/discovery.ts` with: Web Crypto credential hashing (`crypto.subtle.digest` with pure-JS SHA-256 fallback if `crypto.subtle` is absent), 5m fresh TTL / 15m stale window, in-flight coalescing per `(provider, credentialHash, refresh)` with independent caller `AbortSignal` handling, Custom Transport shared-cache bypass, 5s explicit-refresh throttle, 60s-capped `Retry-After` backoff, 5s (or shorter `provider.config.timeoutMs`) deadline, chat-eligibility filtering, Allowlist + protocol filtering, source precedence `live` > `stale` > `catalog`, built-in default-endpoint Known Models fallback, and defensive return copies.

- [ ] **Step 4: Run tests to verify they pass**
  Run: `npx vitest run --project node tests/ai/discovery.test.ts tests/ai/transports/anthropic-messages.test.ts tests/ai/catalog.test.ts`
  Expected: PASS.

- [ ] **Step 5: Commit**
  ```bash
  git add src/ai/discovery.ts src/ai/types.ts src/ai/index.ts src/ai/router/router.ts src/ai/providers/index.ts src/ai/transports/anthropic-messages.ts src/ai/transports/openai-chat.ts tests/ai/discovery.test.ts tests/ai/transports/anthropic-messages.test.ts
  git commit -m "feat(ai): discover eligible provider models"
  ```

---

### Task 3: Isomorphic AI Settings contract

**Files:**
- Modify: `src/chat/protocol.ts`, `src/chat/endpoints.ts`
- Test: `tests/chat/endpoints.test.ts`

**Glossary and seams:** AI Settings Snapshot, AI Settings Client, Ladder Override, Eligible Model, Endpoint Helpers. Preserve the zero-import Chat client contract.

- [ ] **Step 1: Write the failing tests (tester red step)**
  Import `aiSettingsLadderEndpoints` and the new types from `src/chat/index.ts` in `tests/chat/endpoints.test.ts`. Assert:
  - `/api/ai/settings`, `/custom/ai/settings/`, and `https://example.test/ai/settings/` derive `{ ladder: ".../ladder", models: ".../ladder/models" }`.
  - Query or fragment in `settingsEndpoint` throws `TypeError`.
  - `chatEndpoints` still returns its exact existing keys.
  - Type-level checks for `AiLadderState`, `AiLadderWrite` (nullable `routes`), `AiProviderModels`, `AiLadderClient`, optional `AiSettingsSnapshot.ladderSettings`, and optional `AiSettingsClient.ladder`.

- [ ] **Step 2: Run tests to verify they fail**
  Run: `npx vitest run --project node tests/chat/endpoints.test.ts tests/boundaries.test.ts`
  Expected: FAIL (`aiSettingsLadderEndpoints` missing).

- [ ] **Step 3: Implement isomorphic protocol types and endpoint helper**
  - Add `AiProviderModelSource`, `AiProviderModelDiscoveryIssue`, `AiLadderState`, `AiLadderWrite`, `AiProviderModelOption`, `AiProviderModels`, `AiLadderClient`, and additive `ladderSettings?: AiLadderState` on `AiSettingsSnapshot` + `ladder?: AiLadderClient` on `AiSettingsClient` in `src/chat/protocol.ts` with complete TSDoc.
  - Add `AiSettingsLadderEndpoints` and `aiSettingsLadderEndpoints(settingsEndpoint: string)` in `src/chat/endpoints.ts`, matching `joinApiBase` query/fragment rejection and trailing-slash trimming.

- [ ] **Step 4: Run tests to verify they pass**
  Run: `npx vitest run --project node tests/chat/endpoints.test.ts tests/boundaries.test.ts`
  Expected: PASS.

- [ ] **Step 5: Commit**
  ```bash
  git add src/chat/protocol.ts src/chat/endpoints.ts tests/chat/endpoints.test.ts
  git commit -m "feat(chat): define the fallback ladder client contract"
  ```

---

### Task 4: Ladder persistence, AI Settings Service, HTTP handlers, and Chat Engine [complex -> implementer-deep]

**Files:**
- Create: `src/chat/server/ladder-store.ts`
- Modify: `src/chat/server/ai-settings-service.ts`, `src/chat/server/ai-settings.ts`, `src/chat/server/chat-engine.ts`, `src/chat/server/router-adapter.ts`, `src/chat/server/tool-loop.ts`, `src/chat/server/index.ts`
- Test: `tests/chat/server/ladder-store.test.ts`, `tests/chat/server/ai-settings-ladder.test.ts`, `tests/chat/server/ai-settings.test.ts`, `tests/chat/server/sessions-and-engine.test.ts`, `tests/chat/server/router-adapter.test.ts`

**Glossary and seams:** Ladder Override, AI Settings Service, AI Settings Snapshot, Model Override, Eligible Model, Chat Engine, Tool Loop, Router Stream Adapter. Keep persistence database-agnostic and isolate principals via `ctx`.

- [ ] **Step 1: Write the failing tests (tester red step)**
  Cover:
  - `memoryLadderStore`: initial revision `"0"` / `routes: null`, CAS write advances revision, reset (`routes: null`) advances revision, concurrent competing writes at same revision yield exactly one winner, defensive copies on read/write; custom principal-keyed store isolates principals.
  - `AiSettingsService.ladder`: saving a live-only model and seeing it as `effective` even when `router.listModels()` omits it; reordering unchanged saved pairs during a discovery outage; rejecting an unevidenced new model (`400`), stale revision (`409` without mutation), store failure (`503` sanitized); throwing `TypeError` when `ladderStore` is passed with a Router lacking `ladderSettings`.
  - Policy drift: saved routes stay visible with `invalid: true`, automatic routing falls back to deployment Ladder, repair or reset works. Valid Model Override wins on chat turns. Cooldown on selected live-only saved route advances snapshot `effective`.
  - HTTP: `createAiSettingsHandler({ service })` overload + legacy overload intact; `createAiSettingsLadderHandlers` (`PUT /ladder`, `GET /ladder/models?provider=...`, `POST /ladder/models`), missing/duplicate query params (`400`), malformed/oversized JSON (`400`/`413`), denied auth (`401`), `405` with `Allow`, `404` when disabled, `409`/`503` sanitized envelopes, `Cache-Control: no-store`, `req.signal` forwarding.
  - Chat Engine & Tool Loop: two-round tool turn resolves `resolveRouting` once and forwards the exact same `ladder` into both `router.stream` calls; precedence (`opts.route` > `agent.route` > `resolveRouting.override` > `resolveRouting.ladder` > deployment); `resolveRouting` failure reports to `onError`, returns sanitized error, and releases session lock.

- [ ] **Step 2: Run tests to verify they fail**
  Run: `npx vitest run --project node tests/chat/server/ladder-store.test.ts tests/chat/server/ai-settings-ladder.test.ts tests/chat/server/ai-settings.test.ts tests/chat/server/sessions-and-engine.test.ts tests/chat/server/router-adapter.test.ts tests/chat/server/tool-loop.test.ts`
  Expected: FAIL (missing `ladder-store.ts`, `service.ladder`, `createAiSettingsLadderHandlers`, `resolveRouting`).

- [ ] **Step 3: Implement store, service, HTTP handlers, and Chat Engine routing**
  - Create `src/chat/server/ladder-store.ts` exporting `StoredAiLadder`, `AiLadderWriteResult`, `AiLadderStore`, `memoryLadderStore`.
  - Extend `src/chat/server/ai-settings-service.ts`:
    - Add `AiChatRouting`, `AiLadderService`, `CreateAiSettingsServiceOptions.ladderStore`, `AiSettingsService.ladder`, and extend `AiSettingsErrorCode` with `"conflict"` and `"unavailable"`.
    - Validate strict write payloads (trimmed non-empty `expectedRevision` <= 200 chars; `routes: null` or non-empty unique-provider strict `{ provider, model }` array with trimmed non-empty IDs <= 200 chars).
    - Check current revision before discovery, validate non-null Ladder via `router.ladderSettings.validateLadder`, verify changed provider/model pairs against deployment defaults or one bounded discovery lookup (running changed providers concurrently), check `signal?.aborted`, execute `compareAndSet`, and return snapshot built from committed state.
    - In `models`, validate deployment membership, call `router.ladderSettings.listProviderModels`, project to `AiProviderModels`, and append the principal's saved model with `source: "saved"` if omitted.
    - In `resolveRouting`, check override first (`{ override }`), else valid saved Ladder (`{ ladder }`), else `{}` (propagating store errors).
    - In snapshot assembly, assemble deployment routes from `router.status()`, include `ladderSettings`, and when a valid saved Ladder exists call `router.status({ ladder: saved })` so `effective` & cooldowns reflect saved routes.
  - Extend `src/chat/server/ai-settings.ts`: add `CreateAiSettingsServiceHandlerOptions`, `AiSettingsLadderHandlers`, service-backed overload of `createAiSettingsHandler`, and `createAiSettingsLadderHandlers` (`PUT`, `GET`, `POST`, 16 KiB default body cap, `Cache-Control: no-store`, `req.signal` forwarding).
  - Extend `src/chat/server/chat-engine.ts`, `src/chat/server/tool-loop.ts`, and `src/chat/server/router-adapter.ts` to resolve `opts.resolveRouting` once in `resolveSessionAndConfig` (when no explicit `route` / `agent` route applies) and thread `ladder?: RouteLadder` into `router.stream`.
  - Re-export new public symbols in `src/chat/server/index.ts`.

- [ ] **Step 4: Run tests to verify they pass**
  Run: `npx vitest run --project node tests/chat/server/ladder-store.test.ts tests/chat/server/ai-settings-ladder.test.ts tests/chat/server/ai-settings.test.ts tests/chat/server/sessions-and-engine.test.ts tests/chat/server/router-adapter.test.ts tests/chat/server/tool-loop.test.ts`
  Expected: PASS.

- [ ] **Step 5: Commit**
  ```bash
  git add src/chat/server/ladder-store.ts src/chat/server/ai-settings-service.ts src/chat/server/ai-settings.ts src/chat/server/chat-engine.ts src/chat/server/router-adapter.ts src/chat/server/tool-loop.ts src/chat/server/index.ts tests/chat/server/ladder-store.test.ts tests/chat/server/ai-settings-ladder.test.ts tests/chat/server/ai-settings.test.ts tests/chat/server/sessions-and-engine.test.ts tests/chat/server/router-adapter.test.ts
  git commit -m "feat(chat): persist fallback ladders and apply them to turns"
  ```

---

### Task 5: Pelen Server opt-in and automatic routing

**Files:**
- Modify: `src/server/features/settings.ts`, `src/server/features/chat.ts`, `src/server/internal.ts`
- Create: `tests/server/ladder-settings-feature.test.ts`
- Modify: `tests/server/routes-drift.test.ts`, `tests/server/runtime-agnostic.test.ts`

**Glossary and seams:** Pelen Server, Pelen Feature, Endpoint Helpers, Origin Guard, AI Settings Service, Model Override, Ladder Override. Keep `src/server/` strictly on leaf-module imports (no barrels, no `node:*`).

- [ ] **Step 1: Write the failing tests (tester red step)**
  - In `tests/server/ladder-settings-feature.test.ts`: mount enabled (`ladder: true` and `ladder: { store }`) and disabled `aiSettingsFeature` at `/api`, `/`, and `/v1/pelen`. Assert route paths/methods match `aiSettingsLadderEndpoints`, disabled mounts omit Ladder routes, `401` before store access, Origin Guard rejects cross-origin `PUT`/`POST`, non-JSON rejected on `PUT`/`POST`, 16 KiB limit enforced, `onError` receives feature & principal. Use an offline Router with two custom providers to prove saving a second-provider model serves a same-Router chat turn when the first provider fails. Assert different Routers, explicit feature routes, agent routes, and prebuilt engine mode retain their own routing, and custom `AiLadderStore` sees the same principal across HTTP and chat.
  - Update `tests/server/routes-drift.test.ts` and `tests/server/runtime-agnostic.test.ts` to cover the optional Ladder routes and `chat/server/ladder-store` closure.

- [ ] **Step 2: Run tests to verify they fail**
  Run: `npx vitest run --project node tests/server/ladder-settings-feature.test.ts tests/server/routes-drift.test.ts`
  Expected: FAIL (`ladder` option ignored / routes not mounted).

- [ ] **Step 3: Implement Pelen Server wiring**
  - Make `AiSettingsFeatureCommonOptions<Ctx>` generic in `Ctx` and add `ladder?: true | { store: AiLadderStore<Ctx> }`.
  - In `src/server/features/settings.ts`: create one `createAiSettingsService` (passing `ladderStore` when enabled, using `memoryLadderStore()` for `true`), back the base `/ai/settings` route with `createAiSettingsHandler({ service, ... })`, and when `ladder` is enabled mount `PUT /ai/settings/ladder` and `GET, POST /ai/settings/ladder/models` via `createAiSettingsLadderHandlers` with `JSON_ONLY` on unsafe JSON methods and 16 KiB cap.
  - Add optional `resolveRouting` to `MountEnv.settings` in `src/server/internal.ts`; in `src/server/features/chat.ts` auto-wire `resolveRouting` in router mode when sharing the same Router and no explicit `route` / `agent.route` / `resolveRouting` is set (retaining legacy `getOverride` fallback when Ladder is disabled).

- [ ] **Step 4: Build and run tests to verify they pass**
  Run:
  ```bash
  npm run build
  npx vitest run --project node tests/server/ladder-settings-feature.test.ts tests/server/routes-drift.test.ts tests/server/runtime-agnostic.test.ts tests/server/features.test.ts tests/server/feature-auth.test.ts tests/server/csrf.test.ts
  ```
  Expected: PASS.

- [ ] **Step 5: Commit**
  ```bash
  git add src/server/features/settings.ts src/server/features/chat.ts src/server/internal.ts tests/server/ladder-settings-feature.test.ts tests/server/routes-drift.test.ts tests/server/runtime-agnostic.test.ts
  git commit -m "feat(server): mount optional fallback ladder routes"
  ```

---

### Task 6: tRPC Ladder procedures and client

**Files:**
- Modify: `src/rpc/schemas.ts`, `src/rpc/index.ts`, `src/rpc/types.ts`, `src/rpc/client.ts`, `src/rpc/server/routers/ai-settings.ts`
- Create: `tests/rpc/ai-ladder.test.ts`

**Glossary and seams:** AI Settings Client, AI Settings Service, Ladder Override, Eligible Model, Optional Peers. Keep `src/rpc` isomorphic (no `ai`, server, or `node:*` runtime imports).

- [ ] **Step 1: Write the failing tests (tester red step)**
  In `tests/rpc/ai-ladder.test.ts`:
  - Exercise real tRPC Fetch handler + `createPelenClient` + `trpcAiSettingsClient`: `aiSettings.ladder.save` (mutation), `aiSettings.ladder.models` (query), `aiSettings.ladder.refreshModels` (mutation).
  - Assert typed wire results, `CONFLICT` on stale revision, `SERVICE_UNAVAILABLE` on store failure, `BAD_REQUEST` on invalid input, `NOT_FOUND` when Ladder is disabled on the service, and legacy `get`/`setOverride`/`resetOverride` intact.
  - Assert Zod schema rejection for extra keys, empty or duplicate-provider routes, padded/empty/over-200-char IDs, malformed revisions, unknown source/issue enums; assert `AiSettingsSnapshotSchema` accepts snapshots with and without `ladderSettings`.
  - Assert `trpcAiSettingsClient` forwards `AbortSignal` and omits `ladder` on a structural legacy client without `ladder`.

- [ ] **Step 2: Run tests to verify they fail**
  Run: `npx vitest run --project node tests/rpc/ai-ladder.test.ts tests/rpc/trpc-fullstack.test.ts tests/rpc/trpc-edge-cases.test.ts`
  Expected: FAIL (missing schemas, tRPC `ladder` router, and client adapter).

- [ ] **Step 3: Implement Zod schemas, tRPC procedures, and client adapter**
  - Add and export `AiProviderModelSourceSchema`, `AiProviderModelDiscoveryIssueSchema`, `AiLadderStateSchema`, `AiLadderWriteSchema`, `AiProviderModelsInputSchema`, `AiProviderModelOptionSchema`, `AiProviderModelsSchema` in `src/rpc/schemas.ts` (and `src/rpc/index.ts`), plus `ladderSettings: AiLadderStateSchema.optional()` on `AiSettingsSnapshotSchema`. Enforce `MAX_ID_LEN`, strict objects, trimmed non-empty IDs, unique providers, and `satisfies z.ZodType<...>`.
  - Extend `AiSettingsTrpcClientLike["aiSettings"]` in `src/rpc/types.ts` with optional `ladder: { save, models, refreshModels }`.
  - Mount `ladder` procedures in `createAiSettingsTrpcRouter` (`src/rpc/server/routers/ai-settings.ts`), throwing `TRPCError({ code: "NOT_FOUND" })` when `service.ladder` is absent, forwarding `opts.signal`, and mapping `conflict` -> `CONFLICT`, `unavailable` -> `SERVICE_UNAVAILABLE`, validation -> `BAD_REQUEST`.
  - Adapt optional `ladder` onto `AiSettingsClient.ladder` in `trpcAiSettingsClient` (`src/rpc/client.ts`).

- [ ] **Step 4: Run tests to verify they pass**
  Run: `npx vitest run --project node tests/rpc/ai-ladder.test.ts tests/rpc/trpc-fullstack.test.ts tests/rpc/trpc-edge-cases.test.ts`
  Expected: PASS.

- [ ] **Step 5: Commit**
  ```bash
  git add src/rpc/schemas.ts src/rpc/index.ts src/rpc/types.ts src/rpc/client.ts src/rpc/server/routers/ai-settings.ts tests/rpc/ai-ladder.test.ts
  git commit -m "feat(rpc): expose fallback ladder settings procedures"
  ```

---

### Task 7: AI Settings controller, panel, and `<FallbackLadderEditor>` [complex -> implementer-deep]

**Files:**
- Create: `src/ui/ai/fallback-ladder-editor.tsx`
- Modify: `src/ui/ai/validate-snapshot.ts`, `src/ui/ai/create-ai-settings.ts`, `src/ui/ai/ai-settings-panel.tsx`, `src/ui/primitives/select.tsx`, `src/ui/index.ts`
- Create: `tests/ui/fallback-ladder-editor.test.tsx`
- Modify: `tests/ui/ai-settings.test.tsx`

**Glossary and seams:** Fallback Ladder Editor, AI Settings Snapshot, AI Settings Client, Eligible Model, Model Override, Ladder Override. Use existing SolidJS + `@kobalte/core` + Tailwind v4 primitives and semantic tokens only; zero `ai`/`rpc`/`*/server` imports.

- [ ] **Step 1: Write the failing tests (tester red step)**
  - In `tests/ui/ai-settings.test.tsx`: test `ladderEndpoints` derivation from `apiBase` and explicit `endpoint`, explicit `ladderEndpoints` override, URL-encoded provider query, client-mode `ladder` forwarding, rejection of malformed `ladderSettings` and `AiProviderModels`, fixed error messages on HTTP errors, deferred-promise sequencing (stale GET cannot overwrite Ladder save; stale target cannot overwrite new target; discovery aborts on target change & cleanup), and `<AiSettingsPanel>` rendering with/without `ladderSettings`, controlled `ladderClient`/`onLadderSaved`, and read-only mode.
  - In `tests/ui/fallback-ladder-editor.test.tsx`: test keyboard reordering (`Move <provider> up` / `down`), focus retention at top/bottom boundaries, `aria-live="polite"` position announcement, **Default** badge tracking row #1, zero discovery calls on initial mount/SSR, lazy discovery on first focus/open, per-provider **Refresh models**, source badges (**Live**, **Cached**, **Catalog**, **Saved**), typed issue messages while preserving selected model, remove & restore deployment providers with final-row disabled, pin banner (`activeOverride !== null`), drift warning (`state.invalid === true`), Save / Discard / Reset payloads, focused `role="alert"` on `409`/`400` preserving dirty draft + explicit review action to rebase revision, and `vitest-axe` accessibility checks on editable and read-only views.

- [ ] **Step 2: Run tests to verify they fail**
  Run: `npx vitest run --project ui tests/ui/fallback-ladder-editor.test.tsx tests/ui/ai-settings.test.tsx tests/ui/ai-settings-usage.test.tsx`
  Expected: FAIL (`FallbackLadderEditor` missing, controller/validator lack Ladder support).

- [ ] **Step 3: Implement validator, controller, `Select` hook, `<FallbackLadderEditor>`, and `<AiSettingsPanel>`**
  - Extend `src/ui/ai/validate-snapshot.ts` to validate optional `ladderSettings` and export `isAiProviderModels` guard.
  - Extend `src/ui/ai/create-ai-settings.ts`: add `ladderEndpoints?: AiSettingsLadderEndpoints`, expose `readonly ladder?: AiLadderClient` and `applySnapshot(snapshot: AiSettingsSnapshot): void`, implement HTTP `PUT`/`GET`/`POST` with fixed safe errors + status codes (or client forwarding), integrate write sequencing so stale GETs never clobber Ladder saves, and abort in-flight discovery on target change or `onCleanup`.
  - Add additive `onOpenChange?: (open: boolean) => void` passthrough on `Select` (`src/ui/primitives/select.tsx`).
  - Create `src/ui/ai/fallback-ladder-editor.tsx` exporting `FallbackLadderEditor` and `FallbackLadderEditorProps` (`state`, `providers`, `activeOverride`, `client?`, `onSaved?`, `onReload?`, `class?`) implementing all UX, keyboard focus, live-region, lazy discovery, refresh, source badges, advisory unsaved-status labels, remove/restore, pin/drift banners, save/discard/reset, conflict draft retention, and read-only fallback requirements.
  - Integrate `<FallbackLadderEditor>` into `src/ui/ai/ai-settings-panel.tsx` (adding `ladderClient?` and `onLadderSaved?` props) when `snapshot().ladderSettings` is present, and export `FallbackLadderEditor` + `FallbackLadderEditorProps` from `src/ui/index.ts`.

- [ ] **Step 4: Run tests to verify they pass**
  Run: `npx vitest run --project ui tests/ui/fallback-ladder-editor.test.tsx tests/ui/ai-settings.test.tsx tests/ui/ai-settings-usage.test.tsx`
  Expected: PASS.

- [ ] **Step 5: Commit**
  ```bash
  git add src/ui/ai/fallback-ladder-editor.tsx src/ui/ai/validate-snapshot.ts src/ui/ai/create-ai-settings.ts src/ui/ai/ai-settings-panel.tsx src/ui/primitives/select.tsx src/ui/index.ts tests/ui/fallback-ladder-editor.test.tsx tests/ui/ai-settings.test.tsx
  git commit -m "feat(ui): add the fallback ladder editor"
  ```

---

### Task 8: Demo, public exports, documentation, and release gates

**Files:**
- Modify: `demo/server/app.ts`, `demo/server/providers.ts`, `demo/tests/server-trpc.test.ts`
- Modify: `GLOSSARY.md`, `docs/adr/0020-editable-fallback-ladder.md`, `skills/pelen-ai/SKILL.md`, `skills/pelen-chat/SKILL.md`, `skills/pelen-ui/SKILL.md`, `skills/pelen/SKILL.md`, `src/skills/data.ts`, `site/content/components.json`, `site/content/ai.md`, `site/content/chat.md`, `site/content/components.md`, `site/content/server.md`, `site/content/rpc.md`
- Modify: `tests/public-api.test.ts`, `tests/__snapshots__/public-api.test.ts.snap`, `tests/ui/public-api.test.tsx`, `tests/ui/__snapshots__/public-api.test.tsx.snap`

**Glossary and seams:** Route Ladder, Ladder Override, Eligible Model, Fallback Ladder Editor, AI Settings Snapshot, AI Settings Client, AI Settings Service, Entry Point. Public `@pelen/kit/*` specifiers only in `demo/`; `KNOWN_MODELS` IDs only in docs/skills/site/UI.

- [ ] **Step 1: Write the failing tests (tester red step)**
  - In `tests/public-api.test.ts` and `tests/ui/public-api.test.tsx`: assert built exports for `aiSettingsLadderEndpoints`, `memoryLadderStore`, `createAiSettingsLadderHandlers`, all seven new RPC schemas, `FallbackLadderEditor`, and type exports (`RouteLadder`, `RouterLadderSettings`, `AiLadderClient`, `FallbackLadderEditorProps`).
  - In `demo/tests/server-trpc.test.ts`: using `createApp({})`, read initial Ladder via tRPC, save an edited model for the second provider (`mock-backup`) via HTTP, read matching revision/routes via tRPC, send the deterministic `demo fallback` chat prompt and verify the SSE stream reports the selected second-provider model, then reset via tRPC and verify normal chat still works.

- [ ] **Step 2: Run tests to verify they fail**
  Run:
  ```bash
  npm run build
  cd demo && npx vitest run tests/server-trpc.test.ts
  ```
  Expected: FAIL (demo lacks Ladder wiring and `mock-backup` provider).

- [ ] **Step 3: Implement demo wiring, docs, skills, component catalog, and TSDoc**
  - In `demo/server/app.ts`: create one `memoryLadderStore<undefined>()`, share it between `createAiSettingsService({ ..., ladderStore })` and `aiSettingsFeature({ ..., ladder: { store: ladderStore } })`, and wire `resolveRouting: aiSettingsService.ladder.resolveRouting` into `createChatEngine`.
  - In `demo/server/providers.ts`: add `mock-backup` Custom Provider in no-credentials mode using `MOCK_MODELS`, failing `mock` with `PelenError("provider_unavailable")` before output on exact prompt `"demo fallback"` (with a mock-only policy avoiding cooldown so subsequent turns stay clean). Public `@pelen/kit/*` imports only.
  - Update `skills/pelen-{ai,chat,ui}/SKILL.md`, `skills/pelen/SKILL.md`, run `npm run skills:write` to regenerate `src/skills/data.ts`, update `site/content/components.json` (`slug: "fallback-ladder-editor"`, `name`/`export: "FallbackLadderEditor"`, `propsInterface: "FallbackLadderEditorProps"`) and `site/content/{ai,chat,components,server,rpc}.md` (using current `KNOWN_MODELS` IDs such as `gpt-6-luna` and `claude-sonnet-5-5` in docs/examples; ensure all TS snippets type-check or carry `no-check: <reason>`).
  - Ensure 100% TSDoc coverage across all new public exports (`npm run docs:coverage`).
  - Rebuild and update public API snapshots after inspecting diff.

- [ ] **Step 4: Run verification checks**
  Run:
  ```bash
  npm run skills:write
  npm run build
  npx vitest run --project node tests/public-api.test.ts --update
  npx vitest run --project ui tests/ui/public-api.test.tsx --update
  npx vitest run --project node tests/public-api.test.ts
  npx vitest run --project ui tests/ui/public-api.test.tsx
  (cd demo && npx vitest run tests/server-trpc.test.ts tests/app.test.ts)
  npm run typecheck
  npm run lint
  npm run docs:coverage
  npm run docs:check
  npm run site:build
  ```
  Expected: PASS.

- [ ] **Step 5: Commit**
  ```bash
  git add demo/server/app.ts demo/server/providers.ts demo/tests/server-trpc.test.ts GLOSSARY.md docs/adr/0020-editable-fallback-ladder.md skills/pelen-ai/SKILL.md skills/pelen-chat/SKILL.md skills/pelen-ui/SKILL.md skills/pelen/SKILL.md src/skills/data.ts site/content/components.json site/content/ai.md site/content/chat.md site/content/components.md site/content/server.md site/content/rpc.md tests/public-api.test.ts tests/__snapshots__/public-api.test.ts.snap tests/ui/public-api.test.tsx tests/ui/__snapshots__/public-api.test.tsx.snap
  git commit -m "docs: demonstrate and document editable fallback ladders"
  ```

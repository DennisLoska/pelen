# Editable Fallback Ladder & Provider Model Discovery — Design Spec

auto-approve: true ("full approval full auto mode")
Status: auto-approved
Date: 2026-12-13
Branch: feat/fallback-cascade-settings
ADR: [ADR-0020](../adr/0020-editable-fallback-ladder.md)

## Problem & Goal

`@pelen/kit` lets applications define a server-side fallback **Ladder** (an ordered sequence of providers and per-provider default models) via `pelen(...).fallback(...)`, while AI Settings previously exposed only a single-model pin (`Model Override`) and a read-only `ProviderStatusList`. Users could not reorder the fallback cascade, pick an eligible model per provider from live provider APIs, or change the default automatic route through the Settings UI.

This design adds:
1. **Runtime-configurable Route Ladders** (`RouteLadder` / `Ladder Override`) that let authenticated users reorder their deployment's fallback providers, select an eligible model for each provider, change the default route (row #1 of the Ladder), and persist/reset those choices behind a database-agnostic seam (`AiLadderStore`).
2. **Server-side Provider Eligible Model Discovery** (`router.ladderSettings.listProviderModels`) that queries each configured provider's model-listing API safely (server-side credentials only, bounded deadline, allowlist & protocol filtering, caching + explicit refresh, typed issues, and graceful fallback to deployment Catalog / Known Models).
3. **A new `<FallbackLadderEditor>` UI component** in `@pelen/kit/ui` (integrated into `<AiSettingsPanel>` when enabled, and usable standalone) that exposes the ordered fallback Ladder, accessible Up/Down reordering, per-provider eligible model pickers with live/cached/catalog/saved source badges and refresh controls, remove/restore of deployment providers, and optimistic-concurrency Save/Discard/Reset controls.

## Assumptions

- **Principal scope & in-memory default:** Ladder settings apply per authenticated principal (`Ctx`). `memoryLadderStore()` is provided as an in-memory default for single-tenant apps/demos and resets on restart; multi-tenant apps supply a durable `AiLadderStore<Ctx>` keyed by `ctx`.
- **Deployment provider boundary:** The server's deployment Ladder (`router` configuration) defines the universe of providers a user may place on their Route Ladder. Users can reorder, remove, and restore providers from that set, and pick any eligible model per provider, but cannot inject unregistered providers or bypass a provider's Allowlist.
- **Default model semantics:** "Changing the default model" for automatic routing means editing row #1's model or moving another provider row to row #1. If an explicit **Model Override** (from `ModelPicker`) is active, that pin still takes precedence over automatic routing until cleared; `<FallbackLadderEditor>` clearly banners when a pin is active.
- **Live discovery & non-breaking rollout:** Discovery uses server-side configured credentials (`resolveCredential` / `EnvSource` / `CredentialSource`). All new fields, endpoints, tRPC procedures, and UI props are strictly additive so existing `AiModelOverride`, `getOverride`/`setOverride`, `AiSettingsPanel`, `ModelPicker`, and `ProviderStatusList` consumers work unchanged.

## Domain Model & Terminology

Updates to `GLOSSARY.md` (definitions only; architectural rationale lives in [ADR-0020](../adr/0020-editable-fallback-ladder.md)):

- **Ladder** *(existing)*: An ordered sequence of provider IDs defining fallback priority when selecting a route.
- **Route Ladder** *(new)*: An ordered sequence of provider/model Routes (`RouteLadder`) used for automatic routing, with at most one Route per configured provider; the first Route is the default route. _Considered_: Cascade, model chain, fallback list.
- **Ladder Override** *(new)*: A persisted, principal-scoped Route Ladder that supersedes the deployment Ladder for automatic chat routing until reset. _Considered_: Cascade override, default-model override.
- **Eligible Model** *(new)*: A model for a configured provider that passes its deployment Allowlist and protocol rules and is backed by live provider discovery, the deployment Catalog, or the principal's saved Ladder. _Considered_: Available model, supported model.
- **Fallback Ladder Editor** *(new)*: A SolidJS settings component (`<FallbackLadderEditor>`) for reordering providers on a Route Ladder, selecting an Eligible Model per provider, and saving or resetting a Ladder Override. _Considered_: Cascade editor, fallback settings.
- **AI Settings Snapshot / AI Settings Service / AI Settings Client** *(updated)*: Extended to note optional Route Ladder state (`ladderSettings`) and Ladder operations (`ladder`).

## Architectural Approaches Considered

| Approach | Summary | Trade-offs |
| --- | --- | --- |
| **1. Request-scoped `RouteLadder` on the existing `Router` (Chosen)** | Pass `ladder?: RouteLadder` through `RequestOptions` and `StatusOptions` into `selectRoutes` and `buildStatus`; wire `resolveRouting` in `createChatEngine` and `aiSettingsFeature`. | Reuses one `Router` instance's provider runtimes, cooldown store, quota scopes, usage ledger, retry policy, hooks, and OpenCode Go sessions. Zero cross-request mutation or cache invalidation bugs. Keeps HTTP, tRPC, and direct `Router` calls identical on deadlines, accounting, and stream cutoffs. |
| 2. Instantiate/cache a `Router` per saved Ladder | Build a fresh `pelen(...)` router per principal revision. | Duplicates provider runtimes, OpenCode Go sessions, cooldown listeners, and requires complex cache eviction/invalidation across edits. |
| 3. Walk the Ladder inside `createChatEngine` | Keep `Router` unchanged and loop over providers in the chat engine. | Duplicates attempt deadlines, retry/fallback classification (ADR-0002), pre-output stream cutoff, and usage hooks; diverges from `router.complete` / `router.completeObject`. |

**Chosen approach:** Approach 1 (auto-approved). It minimizes duplication, preserves ADR-0002 fallback guarantees across `complete`, `stream`, and `completeObject`, and keeps every persistence seam database-agnostic and per-request pure.

## Modules, Interfaces, and Seams

### 1. `@pelen/kit/ai` (`src/ai/`)

The Router Module owns request-scoped route selection, deployment policy validation, and provider-scoped model discovery. Transports remain the Adapters for each provider API. Web-standard Core only (zero `node:*`, zero Node globals).

```ts
export type RouteLadder = readonly Route[];

export type ProviderModelDiscoveryIssue =
  | "unconfigured"
  | "unsupported"
  | "unauthorized"
  | "rate_limited"
  | "timeout"
  | "unavailable";

export interface ProviderModelDiscoveryOptions {
  /** Bypass the fresh-TTL cache (subject to coalescing and throttle/backoff). */
  refresh?: boolean;
  /** Caller cancellation signal; independent of coalesced sibling callers. */
  signal?: AbortSignal;
}

export interface DiscoveredCatalogModel extends CatalogModel {
  /** Provenance of this model entry. */
  source: "live" | "stale" | "catalog";
}

export interface ProviderModelDiscovery {
  provider: ProviderId;
  models: readonly DiscoveredCatalogModel[];
  issues: readonly ProviderModelDiscoveryIssue[];
  checkedAt: string | null;
}

export interface RouterLadderSettings {
  /** Validates structure, deployment provider membership, allowlist, and protocol rules. Throws PelenError("invalid_request") on failure. */
  validateLadder(ladder: RouteLadder): void;
  /** Discovers and filters eligible models for a single configured provider. */
  listProviderModels(
    provider: ProviderId,
    options?: ProviderModelDiscoveryOptions,
  ): Promise<ProviderModelDiscovery>;
}
```

Additive members on existing `@pelen/kit/ai` interfaces:
- `RequestOptions`: `ladder?: RouteLadder`
- `StatusOptions`: `ladder?: RouteLadder`
- `Router`: `readonly ladderSettings?: RouterLadderSettings` (always populated by `createRouter`; optional so custom test/app routers remain structurally compatible)

**Selection & validation invariants (`src/ai/router/selection.ts`, `src/ai/router/router.ts`, `src/ai/status.ts`):**
- `validateLadder(ladder)` rejects empty arrays, unknown providers, providers not present in the router's deployment Ladder, duplicate provider IDs, empty/whitespace-padded model IDs, models rejected by the provider's `allow` Allowlist, and models that fail protocol resolution (e.g., `opencode-go` with `strictProtocols: true`). Provider-native model IDs containing `/` are preserved verbatim.
- When `options.ladder` is supplied on `complete`, `stream`, or `completeObject`:
  - `validateLadder(options.ladder)` runs before any attempt.
  - No explicit `provider`/`model`/`route`: candidates are `options.ladder` in order (`fallback: false` takes only `options.ladder[0]`).
  - Explicit `provider` without `model`: resolves that provider's model from `options.ladder` if present, else the provider's deployment `defaultModel`; if `fallback: true`, remaining providers from `options.ladder` follow.
  - Explicit `route` (or `provider` + `model`): runs pinned first; if `fallback: true`, remaining providers from `options.ladder` follow in order.
  - Requests without `options.ladder` keep exact existing behavior.
- `router.status({ ladder })` validates `ladder`, orders providers with `ladder` routes first followed by remaining deployment providers, sets `status.ladder` to `[...ladder.map(r => r.provider)]`, and resolves each ladder provider's `defaultModel` and cooldown scope using that provider's selected route model in `ladder`.

**Provider Model Discovery (`src/ai/discovery.ts` + transport updates):**
- Reuses existing `Transport.listModels({ signal })` adapters:
  - **OpenAI (`OpenAIChatTransport`)**: uses existing `this.client.models.list({ signal })` with configured base URL, headers, fetch, and credential.
  - **Anthropic (`AnthropicMessagesTransport`)**: extends `listModels` to follow cursor pagination (`has_more` + `after_id=${last_id}`, capped at 10 pages / 1000 items within the discovery deadline) using configured auth and `anthropic-version` headers.
  - **OpenCode Go**: queries both configured protocol transports (`openai-chat` and `anthropic-messages`, skipping a protocol only if explicitly disabled/unconfigured) under one shared discovery deadline, deduplicates by model ID, filters through `resolveOpenCodeProtocol` (honoring `strictProtocols`) and `allow`. If one protocol succeeds and the other fails, returns eligible live models plus the typed issue for the failed protocol.
  - **OpenAI-compatible / LM Studio**: calls `OpenAIChatTransport.listModels` with configured credential / local placeholder; `404`/`405` maps to `unsupported` and falls back to configured/declared models.
  - **Custom**: calls optional `Transport.listModels({ signal })`; if absent, returns `unsupported` + configured/declared models.
- **Chat-eligibility filtering:** Every candidate (live or catalog) must pass `matchesModel(id, provider.config.allow)` and protocol resolution. Models known to be non-chat/non-generation (e.g. OpenAI `text-embedding-*`, `whisper-*`, `tts-*`, `dall-e-*`, `gpt-image-*`, `omni-moderation-*`, `text-moderation-*`, `babbage-*`, `davinci-*`, `sora-*`, or `KNOWN_MODELS` entries marked incompatible) are filtered out of live discovery unless explicitly declared in `provider.config.models` or matching `provider.config.defaultModel`.
- **Caching, coalescing, deadlines, and error hygiene:**
  - Fresh cache TTL: 5 minutes per `(router, provider, credentialHash)` (resolved via `resolveCredential` before cache lookup; credential rotation invalidates cache; custom transports without inspectable credential identity bypass shared caching).
  - Stale-on-error window: 15 minutes for same credential on transient errors (`rate_limited`, `timeout`, `unavailable`), labeled `source: "stale"`.
  - In-flight requests for the same `(provider, credentialHash, refresh)` coalesce while preserving independent caller `AbortSignal` cancellation.
  - Explicit `refresh: true` bypasses fresh TTL subject to a 5-second per-scope throttle and bounded `Retry-After` backoff (capped at 60s).
  - Discovery deadline: 5,000 ms (or shorter `provider.config.timeoutMs`).
  - Failure mapping (never leaks keys, URLs, headers, or raw provider bodies; never mutates generation cooldowns or usage):
    - Missing credential -> `unconfigured` + fallback catalog.
    - HTTP 401 / 403 -> `unauthorized` (evicts cached live data for that credential) + fallback catalog.
    - HTTP 404 / 405 or no `listModels` -> `unsupported` + fallback catalog.
    - HTTP 429 -> `rate_limited` + stale (if usable) + fallback catalog.
    - Abort/timeout -> `timeout` + stale (if usable) + fallback catalog.
    - 5xx / network / malformed JSON -> `unavailable` + stale (if usable) + fallback catalog.
  - Fallback catalog choices: `provider.config.defaultModel` + `provider.config.models`, plus for built-in providers (`openai`, `anthropic`, `opencode-go`) on default endpoints when live inventory is unavailable, current chat-compatible `KNOWN_MODELS` entries for that provider that pass `allow` and protocol rules.

### 2. `@pelen/kit/chat` (`src/chat/protocol.ts`, `src/chat/endpoints.ts`)

Strictly isomorphic (zero external, `ai`, or `node:*` imports).

```ts
export type AiProviderModelSource = "live" | "stale" | "catalog" | "saved";

export type AiProviderModelDiscoveryIssue =
  | "unconfigured"
  | "unsupported"
  | "unauthorized"
  | "rate_limited"
  | "timeout"
  | "unavailable";

export interface AiLadderState {
  revision: string;
  deployment: readonly AiModelOverride[];
  saved: readonly AiModelOverride[] | null;
  invalid: boolean;
}

export interface AiLadderWrite {
  expectedRevision: string;
  routes: readonly AiModelOverride[] | null;
}

export interface AiProviderModelOption extends AiCatalogModel {
  source: AiProviderModelSource;
}

export interface AiProviderModels {
  provider: string;
  models: readonly AiProviderModelOption[];
  issues: readonly AiProviderModelDiscoveryIssue[];
  checkedAt: string | null;
}

export interface AiLadderClient {
  save(input: AiLadderWrite, signal?: AbortSignal): Promise<AiSettingsSnapshot>;
  models(provider: string, signal?: AbortSignal): Promise<AiProviderModels>;
  refreshModels(provider: string, signal?: AbortSignal): Promise<AiProviderModels>;
}

export interface AiSettingsLadderEndpoints {
  readonly ladder: string;
  readonly models: string;
}

export function aiSettingsLadderEndpoints(settingsEndpoint: string): AiSettingsLadderEndpoints;
```

Additive members:
- `AiSettingsSnapshot`: `ladderSettings?: AiLadderState`
- `AiSettingsClient`: `ladder?: AiLadderClient`

### 3. `@pelen/kit/chat/server` & `@pelen/kit/server`

**Persistence Seam (`src/chat/server/ladder-store.ts`):**
```ts
export interface StoredAiLadder {
  revision: string;
  routes: readonly AiModelOverride[] | null;
}

export type AiLadderWriteResult =
  | { ok: true; value: StoredAiLadder }
  | { ok: false };

export interface AiLadderStore<Ctx = undefined> {
  read(ctx: Ctx): MaybePromise<StoredAiLadder>;
  compareAndSet(ctx: Ctx, input: AiLadderWrite): MaybePromise<AiLadderWriteResult>;
}

export function memoryLadderStore<Ctx = undefined>(): AiLadderStore<Ctx>;
```
`memoryLadderStore` starts at `{ revision: "0", routes: null }` and atomically increments the revision on every accepted `compareAndSet` (including reset `routes: null`).

**AI Settings Service (`src/chat/server/ai-settings-service.ts`):**
- `CreateAiSettingsServiceOptions<Ctx>` gains `ladderStore?: AiLadderStore<Ctx>`. If supplied with a `router` lacking `router.ladderSettings`, throws `TypeError` immediately.
- `AiSettingsService<Ctx>` gains `ladder?: AiLadderService<Ctx>`:
  - `save(ctx, input, signal?)`: validates payload structure & `router.ladderSettings.validateLadder(routes)` (when `routes !== null`), verifies every newly selected `{ provider, model }` has eligibility evidence (unchanged pairs from the current saved revision remain valid for reordering during outages if still passing deployment policy; otherwise checks cached/live discovery or eligible catalog fallback with one bounded lookup on cold cache), calls `ladderStore.compareAndSet(ctx, input)` (throwing `AiSettingsError("conflict", 409, ...)` on mismatch, `AiSettingsError("unavailable", 503, ...)` on store error), and returns the freshly assembled `AiSettingsSnapshot`.
  - `models(ctx, provider, { refresh?, signal? })`: validates `provider` is on the deployment Ladder (else `400`), calls `router.ladderSettings.listProviderModels(provider, { refresh, signal })`, merges any saved model for that provider as `source: "saved"` if omitted from discovery, and returns sanitized `AiProviderModels`.
  - `resolveRouting(ctx)`: reads `getOverride(ctx)` and `ladderStore.read(ctx)`. If override is present, returns `{ override }` (pin takes precedence); else if saved ladder exists and passes `validateLadder`, returns `{ ladder: saved }`; else returns `{}` (deployment default). Store outages propagate cleanly rather than silently rerouting.
- `assembleAiSettingsSnapshot`: when `ladderStore` is configured, reads `StoredAiLadder`, checks validity against `validateLadder` (`invalid: true` if deployment drift invalidated the saved ladder, falling back to deployment ladder for `effective` and `snapshot.ladder` while keeping `saved` visible for UI repair/reset), calls `router.status({ ladder: activeLadder })`, and populates `snapshot.ladderSettings`.

**Chat Engine Integration (`src/chat/server/chat-engine.ts`, `src/chat/server/tool-loop.ts`, `src/chat/server/router-adapter.ts`):**
- `CreateChatEngineOptions<Ctx>` gains `resolveRouting?: (ctx: Ctx) => MaybePromise<AiChatRouting>`.
- In `resolveSessionAndConfig` (around `src/chat/server/chat-engine.ts:615-622`), resolve routing once per turn before the first model call:
  1. Explicit `opts.route` or `opts.agent` route keeps highest precedence (pin).
  2. Else if `opts.resolveRouting` is set, call `await opts.resolveRouting(ctx)`: if `override` is returned, use it as `route` (pin); else if `ladder` is returned, attach `ladder` to `ResolvedTurnConfig` and forward it through `runToolLoopInternal` -> `routerAdapter` -> `router.stream({ ..., ladder })`.
  3. Errors from `resolveRouting` surface via the existing error path (`reportError` + `ChatEngineError("internal", 500, ...)`).

**HTTP Handlers (`src/chat/server/ai-settings.ts`, `src/server/features/settings.ts`, `src/server/features/chat.ts`):**
- Add a service-backed overload to `createAiSettingsHandler` (`{ service, authorize?, onError?, maxBodyBytes? }`) while preserving all existing options unchanged.
- Export `createAiSettingsLadderHandlers({ service, authorize?, onError?, maxBodyBytes? })` returning `{ ladder, models }` Fetch handlers:
  - `PUT /ai/settings/ladder`: JSON `AiLadderWrite` -> `200` `AiSettingsSnapshot` (`400` invalid, `409` conflict, `413` too large, `503` store error). `Cache-Control: no-store`.
  - `GET /ai/settings/ladder/models?provider=<id>`: single `provider` query param -> `200` `AiProviderModels` (`400` missing/duplicate/unknown provider). `Cache-Control: no-store`.
  - `POST /ai/settings/ladder/models`: JSON `{ provider: string }` -> `200` `AiProviderModels` with `refresh: true`. `Cache-Control: no-store`.
- `AiSettingsFeatureOptions<Ctx>` gains `ladder?: true | { store: AiLadderStore<Ctx> }`. When enabled:
  - `aiSettingsFeature` mounts `PUT /ai/settings/ladder`, `GET /ai/settings/ladder/models`, and `POST /ai/settings/ladder/models` under `{basePath}` (inheriting `authorize`, Origin Guard, and `onError`).
  - `aiSettingsFeature` shares `resolveRouting` alongside `getOverride` on its internal `settings` slot; `chatFeature` wires `resolveRouting` into `createChatEngine` automatically when sharing the same Router and no explicit `route` / `agent` route is configured.

### 4. `@pelen/kit/rpc` & `@pelen/kit/rpc/server`

- `src/rpc/schemas.ts`: export `AiProviderModelSourceSchema`, `AiProviderModelDiscoveryIssueSchema`, `AiLadderStateSchema`, `AiLadderWriteSchema` (strict object, nonempty bounded revision, nullable nonempty array of strict `{ provider, model }` with unique provider refinement and trimmed non-empty bounded IDs), `AiProviderModelsInputSchema`, `AiProviderModelOptionSchema`, `AiProviderModelsSchema`; add optional `ladderSettings: AiLadderStateSchema.optional()` to `AiSettingsSnapshotSchema`.
- `src/rpc/server/routers/ai-settings.ts`: add nested `ladder` sub-router with `save` (mutation), `models` (query), and `refreshModels` (mutation). When `service.ladder` is absent, throw `TRPCError({ code: "NOT_FOUND" })`. Map `conflict` -> `CONFLICT`, `unavailable` -> `SERVICE_UNAVAILABLE`, `invalid_*` -> `BAD_REQUEST`.
- `src/rpc/client.ts` & `src/rpc/types.ts`: extend `AiSettingsTrpcClientLike` with optional `ladder` procedures; `trpcAiSettingsClient` attaches `ladder: { save, models, refreshModels }` when present.

### 5. `@pelen/kit/ui` (`src/ui/ai/`)

- **New exported component:** `FallbackLadderEditor` (`src/ui/ai/fallback-ladder-editor.tsx`, re-exported from `src/ui/index.ts`).
  ```ts
  export interface FallbackLadderEditorProps {
    state: AiLadderState;
    providers: readonly AiProviderStatus[];
    activeOverride: AiModelOverride | null;
    client?: AiLadderClient;
    onSaved?: (snapshot: AiSettingsSnapshot) => void;
    class?: string;
  }
  ```
- **UX & Accessibility:**
  - Seeds draft from `state.saved ?? state.deployment` on load and syncs when `state.revision` changes while not dirty.
  - Ordered list keyed by `provider` ID. Row #1 shows a **Default** badge.
  - Each row includes:
    - Accessible **Move up** / **Move down** buttons (`aria-label="Move <provider> up"` / `down`, disabled at boundaries), maintaining focus on the moved row (falling back to the remaining enabled move button when hitting top/bottom) and announcing `"Moved <provider> to position <n> of <total>"` in an `aria-live="polite"` status region.
    - Provider name + advisory status badge (ready / cooldown / missing key / error) from `providers` (noting when a model change is unsaved vs saved route status).
    - Per-provider **Eligible Model** `<Select>` labeled `"Model for <provider>"`. Seeds the current selected model immediately so async loading or outages never blank the selection. Loads provider models lazily on first focus/open (SSR-safe: zero fetches during SSR) and offers a **Refresh models** button per provider with loading spinner and sanitized issue notice (`unconfigured`, `unauthorized`, `unsupported`, `rate_limited`, `timeout`, `unavailable`).
    - Source badge per option/provider (**Live**, **Cached**, **Catalog**, **Saved**).
    - **Remove** button per row (disabled when only 1 row remains). Removed deployment providers appear in an **Add back to ladder** strip so users can restore them.
  - Banner when `activeOverride !== null`: *"Chat is pinned to `<model>`. Clear the model override to use this ladder."*
  - Warning banner when `state.invalid === true`: explains deployment policy drift and offers Save or Reset to repair.
  - Footer actions: **Save ladder** (disabled when clean or saving), **Discard changes** (when dirty), **Reset to defaults** (sends `routes: null` with `state.revision`).
  - On `409` conflict or `400` validation error: retains user's local draft, shows focused `role="alert"` error message, and offers reloading/reviewing the latest server state.
  - Read-only fallback when `client` is omitted (shows ordered routes without mutation buttons).
- **`createAiSettings` (`src/ui/ai/create-ai-settings.ts`) & `validate-snapshot.ts`:**
  - Extend `validate-snapshot.ts` to validate optional `ladderSettings` (dependency-free).
  - `createAiSettings` derives default `aiSettingsLadderEndpoints(settingsEndpoint)` (overridable via `ladderEndpoints`), constructs an HTTP `AiLadderClient` (when using endpoint/apiBase mode) or forwards `client.ladder` (when using client mode), exposes `controller.ladder?: AiLadderClient` and `controller.applySnapshot(snapshot)` (respecting existing request sequencing so stale GETs cannot overwrite a newer ladder save), and aborts in-flight discovery calls on target change / `onCleanup`.
- **`AiSettingsPanel` (`src/ui/ai/ai-settings-panel.tsx`):**
  - Renders `<FallbackLadderEditor>` automatically when `snapshot().ladderSettings` is present, passing `controller.ladder` (or explicit `ladderClient` / `onLadderSaved` props in controlled mode) alongside `<ModelPicker>` (labeled under **Model override**) and `<ProviderStatusList>`.

## Error Handling & Security Invariants

1. **Zero secret leakage:** Browser requests pass only `provider` IDs; server resolves credentials internally via `resolveCredential`. Upstream HTTP error bodies, URLs, auth headers, and raw exceptions are never sent to clients.
2. **Allowlist & deployment boundary enforcement:** Users cannot add providers outside the deployment Ladder or save models that fail `allow` or protocol resolution.
3. **Optimistic concurrency:** Every write requires `expectedRevision`; stale writes return `409`/`CONFLICT` without mutating state.
4. **Runtime-agnostic Core:** Zero `node:*` imports or Node globals in `src/ai`, `src/chat`, `src/chat/server`, `src/server`, `src/rpc`, `src/rpc/server`, `src/ui`.
5. **No unintended side effects:** Model discovery never triggers generation cooldowns or usage ledger entries; SSR never triggers network fetches.

## Testing, Docs, Skills & Demo Plan

- **Unit & integration tests:**
  - `tests/ai/`: `selectRoutes` with `ladder` (default, `fallback: false`, explicit provider, explicit route + `fallback: true`, validation errors), `complete`/`stream`/`completeObject` with `ladder` + pre-output stream cutoff + model-scoped cooldowns, `status({ ladder })`, and `listProviderModels` across OpenAI, Anthropic (incl. pagination), OpenCode Go (dual-protocol + partial failure + `strictProtocols`), OpenAI-compatible/LM Studio, Custom, caching, credential rotation, coalescing, stale-on-error, throttle, timeout, abort, and sanitized errors.
  - `tests/chat/server/` & `tests/server/`: `memoryLadderStore`, `AiSettingsService.ladder` (`save`, `models`, `resolveRouting`, conflict 409, invalid 400, store error 503, policy drift `invalid: true`, outage reorder of unchanged saved model), `createAiSettingsLadderHandlers`, `createChatEngine({ resolveRouting })`, `aiSettingsFeature({ ladder: true | { store } })` + auto-wiring into `chatFeature`, route drift & runtime-agnostic closure checks.
  - `tests/rpc/`: Zod schema validation, tRPC `aiSettings.ladder.{save,models,refreshModels}` end-to-end & disabled `NOT_FOUND`, `trpcAiSettingsClient`.
  - `tests/ui/`: `<FallbackLadderEditor>` (render, reorder + keyboard focus + live announcements, lazy discovery on open, refresh, source badges, issue notices, remove/restore, pin banner, invalid drift banner, save/discard/reset, conflict draft retention, axe accessibility), `<AiSettingsPanel>` integration, `createAiSettings` sequencing & abort, `validate-snapshot`.
- **Demo (`demo/`):** Enable `ladder: true` on `aiSettingsFeature` in `demo/server/app.ts` (using public `@pelen/kit/*` specifiers only, runnable without paid API keys via scripted/catalog fallback and demonstrating fallback to the second provider's selected model).
- **Docs & Sync:** Update `GLOSSARY.md`, `docs/adr/0020-editable-fallback-ladder.md`, `skills/pelen-ai/SKILL.md`, `skills/pelen-chat/SKILL.md`, `skills/pelen-ui/SKILL.md`, `skills/pelen/SKILL.md`, regenerate `src/skills/data.ts`, update `site/content/components.json` and `site/content/{ai,chat,components,server,rpc}.md`, add 100% TSDoc to every new public export (using `KNOWN_MODELS` IDs only in examples), and verify `npm run build`, `npm run typecheck`, `npm run lint`, `npm run test`, `npm run docs:coverage`, `npm run docs:check`, `npm run verify:package`, and `npm run site:build`.

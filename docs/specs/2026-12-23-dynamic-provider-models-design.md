# Dynamic Provider Models and Disabled Models for AI Settings

## Context & Problem

Today `<AiSettingsPanel>` splits model selection across two disconnected experiences:

- `<ModelPicker>` only renders `snapshot.catalog`, which `createAiSettingsService.get()` builds from static `router.listModels()` (typically just each provider's single hardcoded `defaultModel` plus any statically declared `provider.config.models`). `setOverride()` validates solely against that static catalog, rejecting newly released models discovered from providers, and `assembleAiSettingsSnapshot()` marks any saved override absent from the static catalog as `unconfigured` ("Active model unavailable") even when chat routes to it cleanly.
- `<FallbackLadderEditor>` already loads live models lazily per provider via `router.ladderSettings.listProviderModels`, but only when `ladderStore` is enabled, only for providers on `config.ladder`, and only after focusing or opening each provider's dropdown.
- When providers expose dozens of live models, users have no server-persisted way to hide/disable unwanted models from selection across pickers.

## Goals

1. **Live discovery across the entire Settings panel:** Fetch up-to-date models dynamically from every registered provider on load (server-cached, non-blocking, parallel, refreshable) so `<ModelPicker>`, `<FallbackLadderEditor>`, and `<ModelManager>` share one consistent live inventory.
2. **Override and Ladder parity:** Allow selecting and saving any live-discovered, deployment-allowed, enabled model as a Model Override or Ladder route, and report valid discovered overrides as `ready` in the snapshot.
3. **Independent of Ladder editing:** Dynamic model discovery works whenever the Router exposes `modelSettings`, with or without `ladderStore` configured.
4. **Server-persisted Disabled Models (opt-out by default):** All discovered policy-allowed models are enabled by default so new vendor releases appear automatically. Users can disable or re-enable models per provider in Settings, backed by a database-agnostic store seam (`AiDisabledModelStore`), enforced server-side on selection writes, and protected against disabling models currently in use.
5. **Backward compatibility & security:** Preserve all existing routes, props, and client contracts; never expose credentials or raw upstream error bodies; maintain strict package subpath boundaries and Web-standard runtime support.

## Approaches Considered

### Approach A (Chosen): Router-wide `modelSettings`, sibling `models` sub-service/client, and `modelSettings` snapshot slice
- Add `router.modelSettings` indexing every registered provider and sharing one discovery cache with `router.ladderSettings`.
- Add a sibling `models` surface beside `ladder` on `AiSettingsService`, HTTP (`/ai/settings/models`), tRPC (`aiSettings.models`), and `AiSettingsClient`, plus an optional `modelSettings` slice on `AiSettingsSnapshot`.
- `createAiSettings` owns one shared reactive discovery cache (`controller.models`) consumed by `<ModelPicker>`, `<FallbackLadderEditor>`, and `<ModelManager>`.
- **Why chosen:** Works with or without `ladderStore`; `GET /ai/settings` stays fast and non-blocking; toggling a model immediately updates every picker without refetching; preserves 100% compatibility with existing `ladder` APIs and older servers/clients.

### Approach B: Always expose `ladder.models`
- Fewer new symbols, but breaks the contract where `service.ladder` / `client.ladder` signals Ladder editing, excludes providers off the Ladder, and conflates model enable/disable toggles with Ladder editing.

### Approach C: Synchronously populate `snapshot.catalog` via live discovery inside `GET /ai/settings`
- Minimal UI change, but blocks initial Settings load on slow/failing upstreams (up to 5s per provider) and provides no per-provider source badges, issue diagnostics, or refresh state.

## Domain Model & ADR

- **GLOSSARY.md additions:** `Disabled Model`, `Disabled Model Store`, `Model Manager`.
- **GLOSSARY.md updates:** `Eligible Model`, `AI Settings Snapshot`, `AI Settings Service`, `AI Settings Client`, `Endpoint Helpers`.
- **ADR 0026 (`docs/adr/0026-disabled-models-selection-gate.md`):** Disabled Models gate selection writes only; the Router never drops an active route at request time (the deployment Allowlist remains the hard policy boundary).

## Architecture & Module Seams

### 1. `@pelen/kit/ai` (`src/ai/types.ts`, `src/ai/discovery.ts`, `src/ai/router/router.ts`, `src/testing/trace.ts`)

Add an optional `modelSettings` interface to `Router` (sibling of `ladderSettings`):

```ts
export interface RouterModelSettings {
  /** Synchronous deployment policy check: registered provider, Allowlist, and protocol rules. No I/O. */
  allows(route: Route): boolean;
  /** Cached live provider model discovery for any registered provider. */
  listProviderModels(
    provider: ProviderId,
    options?: ProviderModelDiscoveryOptions,
  ): Promise<ProviderModelDiscovery>;
}

export interface Router {
  // ...existing members
  readonly modelSettings?: RouterModelSettings;
}
```

- `createModelDiscovery(providers, clock)` indexes **all** registered providers in `providers` (not only `config.ladder`), preserving existing caching (5 min fresh, 15 min stale), credential-hash scoping, 5 s refresh throttle, non-chat filtering, and existing per-caller isolation for credential-less custom transports (`tests/ai/discovery.test.ts`).
- `router.modelSettings.allows(route)` verifies the provider is registered, `matchesModel(route.model, provider.config.allow)` passes, and (for `opencode-go`) `resolveOpenCodeProtocol(provider.config, route.model)` succeeds without throwing.
- `router.ladderSettings.listProviderModels(provider, options)` checks that `provider` is on `config.ladder` (throwing `PelenError("invalid_request")` if not) and delegates to the same shared discovery lookup so both surfaces share one cache and upstream request.
- `traceRouter` in `src/testing/trace.ts` forwards `ladderSettings` and `modelSettings` when present on the wrapped Router.

### 2. `@pelen/kit/chat` (`src/chat/protocol.ts`, `src/chat/endpoints.ts`, `src/chat/index.ts`)

Add protocol types and endpoint helper:

```ts
/** Route that cannot currently be disabled because active settings reference it. */
export interface AiModelInUse extends AiModelOverride {
  /** Which active routing setting references this route. */
  usedBy: "override" | "ladder";
}

/** Server-provided model discovery and enable/disable state inside {@link AiSettingsSnapshot}. */
export interface AiModelSettings {
  /** Whether the server persists enable/disable changes (`PUT .../models`). */
  editable: boolean;
  /** Models currently disabled by the principal. */
  disabled: readonly AiModelOverride[];
  /** Routes currently in use that cannot be disabled until changed. A route used by both override and ladder appears twice. */
  inUse: readonly AiModelInUse[];
}

/** Payload for enabling or disabling a single provider model. */
export interface AiModelEnabledWrite {
  /** Provider ID. */
  provider: string;
  /** Model ID on that provider. */
  model: string;
  /** `true` to enable selection; `false` to disable selection. */
  enabled: boolean;
}

/** Client for discovering Eligible Models across providers and toggling Disabled Models. */
export interface AiModelsClient {
  /** Lists Eligible Models for `provider`; `signal` cancels the request. */
  list(provider: string, signal?: AbortSignal): Promise<AiProviderModels>;
  /** Refreshes live model discovery for `provider` and resolves to {@link AiProviderModels}. */
  refresh(provider: string, signal?: AbortSignal): Promise<AiProviderModels>;
  /** Enables or disables one model and resolves to the updated {@link AiSettingsSnapshot}. */
  setEnabled(input: AiModelEnabledWrite, signal?: AbortSignal): Promise<AiSettingsSnapshot>;
}
```

- Extend `AiSettingsSnapshot` with optional `modelSettings?: AiModelSettings`.
- Extend `AiSettingsClient` with optional `models?: AiModelsClient`.
- Export `aiSettingsModelsEndpoint(settingsEndpoint: string): string` returning `${base}/models` (same validation as `aiSettingsLadderEndpoints`: rejects empty/whitespace or `?`/`#` with `TypeError`).
- `snapshot.modelSettings` is the runtime capability signal: when absent (older server), the UI behaves identically to before and performs no 404 probing. When present with `editable: false`, live discovery and refresh work while enable/disable toggles stay hidden.

### 3. `@pelen/kit/chat/server` (`src/chat/server/disabled-model-store.ts`, `ai-settings-service.ts`, `ai-settings.ts`, `index.ts`)

#### Disabled Model Store Seam (`src/chat/server/disabled-model-store.ts`)

```ts
export interface AiDisabledModelStore<Ctx = undefined> {
  /** Returns all Disabled Models persisted for `ctx`. */
  list(ctx: Ctx): MaybePromise<readonly AiModelOverride[]>;
  /** Idempotently disables (`disabled: true`) or re-enables (`disabled: false`) one model for `ctx`. */
  setDisabled(ctx: Ctx, model: AiModelOverride, disabled: boolean): MaybePromise<void>;
}

export function memoryDisabledModelStore<Ctx = undefined>(): AiDisabledModelStore<Ctx>;
```

No revision token is required because each model toggle is independent and idempotent.

#### Service Extensions (`src/chat/server/ai-settings-service.ts`)

- Extend `AiSettingsErrorCode`:
  `"invalid_request" | "unknown_model" | "model_disabled" | "model_in_use" | "conflict" | "unavailable"`
- Add `AiModelsService<Ctx = undefined>`:
  ```ts
  export interface AiModelsService<Ctx = undefined> {
    /** Whether a Disabled Model Store is configured so `setEnabled` can persist toggles. */
    readonly editable: boolean;
    list(
      ctx: Ctx,
      provider: string,
      options?: { refresh?: boolean; signal?: AbortSignal },
    ): Promise<AiProviderModels>;
    setEnabled(
      ctx: Ctx,
      input: AiModelEnabledWrite,
      signal?: AbortSignal,
    ): Promise<AiSettingsSnapshot>;
  }
  ```
- `CreateAiSettingsServiceOptions<Ctx>` gains optional `disabledModelStore?: AiDisabledModelStore<Ctx>`.
  - If `disabledModelStore` is supplied for a Router without `modelSettings`, throw `TypeError`.
- `AiSettingsService<Ctx>` gains optional `models?: AiModelsService<Ctx>` (present whenever `router.modelSettings` exists, independent of `ladderStore`), and `setOverride(ctx, override, signal?)` accepts an optional `AbortSignal`.
- **Snapshot assembly (`assembleAiSettingsSnapshot`):**
  - Reads `disabled` from `disabledModelStore.list(ctx)` (empty list if no store).
  - Computes `inUse`:
    - If `override !== null`, pushes `{ provider: override.provider, model: override.model, usedBy: "override" }`.
    - For each route on the active automatic ladder (valid saved ladder if present, otherwise `deploymentRoutes(deployment)`), pushes `{ provider, model, usedBy: "ladder" }`.
  - Excludes Disabled Models from `snapshot.catalog` and `snapshot.quickPicks` so custom UIs automatically respect the setting.
  - Populates `snapshot.modelSettings = { editable: disabledModelStore !== undefined, disabled, inUse }` whenever `router.modelSettings !== undefined`.
  - **Discovered override readiness fix:** For a saved `override` (not `opts.defaults`), `getRouteStatus` considers the route valid when `catalogAllows(rawCatalog, route) || router.modelSettings?.allows(route) === true`, so a live-discovered override reports `"ready"` (or `"cooldown"` when cooled down) rather than `"unconfigured"`.
- **Unified selection validation (`checkSelectable`):**
  Given `(ctx, route, retainedRoutes, catalog, disabledSet, signal)`:
  1. If `route` is in `retainedRoutes` -> `"ok"` (reordering an active ladder or keeping an active override never fails).
  2. If `route` is in `disabledSet` -> `"disabled"`.
  3. If `catalogAllows(catalog, route)` -> `"ok"`.
  4. If `router.modelSettings` exists, check `router.modelSettings.listProviderModels(route.provider, { signal })`:
     - If `discovery.models` contains an allowed entry matching `(provider, model)` -> `"ok"`.
     - If `discovery.issues` contains a transient issue (`rate_limited`, `timeout`, `unavailable`) -> `"unverified"`.
  5. Otherwise -> `"unknown"`.
  - `setOverride`: `"disabled"` -> `AiSettingsError("model_disabled", ..., 400)`; `"unverified"` -> `AiSettingsError("unavailable", ..., 503)`; `"unknown"` -> `AiSettingsError("unknown_model", ..., 400)`.
  - `ladder.save`: `"disabled"` -> `AiSettingsError("model_disabled", ..., 400)`; `"unverified"` or `"unknown"` -> `AiSettingsError("invalid_request", ..., 400)` (preserving existing 400 behavior for ladder validation); `routes: null` (Reset to defaults) always succeeds as the recovery path.
- **`models.list(ctx, provider, options)`:**
  - Validates `isLadderId(provider)`, calls `router.modelSettings.listProviderModels(provider, options)`.
  - Returns all allowed Eligible Models for `provider` (including disabled ones so `<ModelManager>` can show and re-enable them) with `source: entry.source`, and never injects `"saved"` synthetic rows.
- **`ladder.models(ctx, provider, options)`:**
  - Keeps existing response shape and `"saved"` row preservation, and omits Disabled Models except when matching the principal's currently saved route for that provider.
- **`models.setEnabled(ctx, input, signal)`:**
  - Requires `disabledModelStore` (`service.models.editable === true`); otherwise throws `new Error("disabledModelStore is not configured.")`. Both `createAiSettingsModelsHandler` (`PUT`) and `createAiSettingsTrpcRouter` (`models.setEnabled`) check `service.models.editable` first and return `404` / `NOT_FOUND` with `"AI Settings model management is unavailable."`.
  - Strict input validation: exact keys `{ provider, model, enabled }`, `isLadderId(provider)`, `isLadderId(model)`, `typeof enabled === "boolean"`.
  - When `enabled === true`: calls `disabledModelStore.setDisabled(ctx, { provider, model }, false)` without requiring the model to still exist upstream (so retired/vanished models can always be cleaned up), then returns the fresh snapshot.
  - When `enabled === false`:
    1. Re-reads active override, saved ladder, and deployment status; computes `inUse`. If `(provider, model)` is in `inUse`, throws `AiSettingsError("model_in_use", SERVICE_ERROR_MESSAGES.modelInUse, 409)`.
    2. Confirms `(provider, model)` is a known Eligible Model (static catalog or cached discovery; transient discovery error -> `503 unavailable`; not found -> `400 unknown_model`). This prevents storing arbitrary garbage strings in the disabled store.
    3. Calls `disabledModelStore.setDisabled(ctx, { provider, model }, true)` and returns the fresh snapshot.

#### HTTP Handlers (`src/chat/server/ai-settings.ts`)

- Export `createAiSettingsModelsHandler(opts: CreateAiSettingsServiceHandlerOptions<Ctx>): AiSettingsHandler`:
  - Methods: `GET`, `POST`, `PUT` (other methods -> `405` with `allow`).
  - Returns `404` after authorization if `service.models === undefined`.
  - `GET ?provider=<id>`: single `provider` query param validated with `isLadderId`, calls `service.models.list(ctx, provider, { signal: req.signal })`.
  - `POST { provider }`: JSON body (16 KiB cap), exact key `provider`, calls `service.models.list(ctx, provider, { refresh: true, signal: req.signal })`.
  - `PUT { provider, model, enabled }`: returns `404` if `!service.models.editable`; parses JSON body (16 KiB cap), exact keys, calls `service.models.setEnabled(ctx, input, req.signal)`.
- Fix error message pass-through in `settingsHandler`:
  - `AiSettingsError` with `code === "unavailable"` reports cause and answers `503` using `error.message` (fixed client-safe message from `SERVICE_ERROR_MESSAGES`).
  - `AiSettingsError` with `code === "conflict"` or `code === "model_in_use"` answers `409` using `error.message`.
  - `AiSettingsError` with `code === "invalid_request" | "unknown_model" | "model_disabled"` answers `error.status` (`400`) using `error.message`.
- Pass `req.signal` to `service.setOverride(ctx, body, req.signal)`.

### 4. `@pelen/kit/server` (`src/server/features/settings.ts`)

- Add `models?: true | { store: AiDisabledModelStore<Ctx> }` to `AiSettingsFeatureOptions<Ctx>`:
  - Validate option shape (throw `TypeError` if neither `undefined`, `true`, nor `{ store }` with `list`/`setDisabled` functions).
  - Resolve `disabledModelStore`:
    - `opts.models === true` -> `memoryDisabledModelStore<Ctx>()`
    - `typeof opts.models === "object"` -> `opts.models.store`
    - `opts.models === undefined` and **in-memory override mode** (`!hasGet && !hasSet`) -> `memoryDisabledModelStore<Ctx>()` (works out of the box for single-tenant/demo setups).
    - `opts.models === undefined` and **custom `getOverride`/`setOverride`** -> `undefined` (discovery works with `editable: false`; multi-user apps explicitly supply a principal-scoped `models: { store }`).
  - Whenever `service.models !== undefined`, mount `{basePath}/ai/settings/models` (`GET`, `POST`, `PUT`; JSON content-type gate for `POST`/`PUT`; 16 KiB body cap; same `authorize`, Origin Guard, `onError`).

### 5. `@pelen/kit/rpc` & `@pelen/kit/rpc/server` (`src/rpc/schemas.ts`, `types.ts`, `client.ts`, `index.ts`, `server/routers/ai-settings.ts`)

- Export Zod v4 schemas:
  - `AiModelInUseSchema`
  - `AiModelSettingsSchema`
  - `AiModelEnabledWriteSchema` (strict object, `trimmedLadderId` provider/model, boolean `enabled`)
  - Add optional `modelSettings: AiModelSettingsSchema.optional()` to `AiSettingsSnapshotSchema` (preventing `.output(AiSettingsSnapshotSchema)` on `ladder.save` from stripping `modelSettings`).
- Extend `createAiSettingsTrpcRouter` with nested `models` sub-router:
  - `models.list` (query, input `AiProviderModelsInputSchema`, output `AiProviderModelsSchema`)
  - `models.refresh` (mutation, input `AiProviderModelsInputSchema`, output `AiProviderModelsSchema`)
  - `models.setEnabled` (mutation, input `AiModelEnabledWriteSchema`, output `AiSettingsSnapshotSchema`)
  - Returns `NOT_FOUND` when `service.models` is absent (or `!service.models.editable` for `setEnabled`).
  - Maps `model_in_use` to `CONFLICT`, `model_disabled` to `BAD_REQUEST`, `unavailable` to `SERVICE_UNAVAILABLE`.
  - Passes `signal` to `service.setOverride(ctx, input, signal)`.
- Extend `AiSettingsTrpcClientLike` (`src/rpc/types.ts`) and `trpcAiSettingsClient` (`src/rpc/client.ts`) with optional `models` adapter (`list`, `refresh`, `setEnabled`).

### 6. `@pelen/kit/ui` (`src/ui/ai/`)

- **Shared internal labels (`src/ui/ai/discovery-labels.ts`):** Move `sourceLabels` (`live: "Live"`, `stale: "Cached"`, `catalog: "Catalog"`, `saved: "Saved"`) and `issueMessages` out of `fallback-ladder-editor.tsx` for reuse across `<ModelPicker>`, `<FallbackLadderEditor>`, and `<ModelManager>`.
- **Snapshot validation (`src/ui/ai/validate-snapshot.ts`):** Validate optional `snapshot.modelSettings` (`editable`, `disabled`, `inUse`) inside `isAiSettingsSnapshot`.
- **Shared reactive model controller (`src/ui/ai/create-ai-settings.ts`):**
  - Add `modelsEndpoint?: string` to endpoint/apiBase variants of `CreateAiSettingsOptions`.
  - Expose `controller.models?: AiModelsController`:
    ```ts
    export interface AiProviderDiscoveryState {
      result?: AiProviderModels;
      loading: boolean;
      refreshing: boolean;
      failed: boolean;
    }

    export interface AiModelsController {
      entry(provider: string): AiProviderDiscoveryState;
      ensure(providers: readonly string[]): void;
      refresh(provider: string): Promise<void>;
      setEnabled(input: AiModelEnabledWrite): Promise<boolean>;
      pending(route: AiModelOverride): boolean;
      error(provider: string): string | undefined;
    }
    ```
  - `ensure(providers)` fetches at most once per provider in parallel (non-blocking, coalesced across all UI components).
  - `setEnabled(input)` runs toggles sequentially (queued in click order), applies optimistic state to `modelSettings.disabled`, `catalog`, and `quickPicks`, aborts any in-flight snapshot `GET`, reconciles with the server snapshot without clobbering concurrent ladder revisions (issuing one reconciling `GET` if a save overlapped), and reverts with a clear per-provider error message on failure (refreshing the snapshot on 409 `model_in_use` so the updated lock reason renders immediately).
  - Target/endpoint changes abort in-flight requests and clear the discovery cache.
- **Pure merge helper (`src/ui/ai/merge-models.ts`):**
  - `selectableModels(snapshot, entryFor)`: merges static `snapshot.catalog` rows first, then appends live/stale/catalog discovered models not already present, excluding `snapshot.modelSettings?.disabled`, annotating each row with its `source` when discovered. Preserves stable order so late-arriving providers never jump rows under the user's pointer or focus.
- **`<ModelPicker>` (`src/ui/ai/model-picker.tsx`):**
  - `catalog` accepts `readonly (AiCatalogModel & { source?: AiProviderModelSource })[]`.
  - Add optional `discovering?: boolean` prop: displays a subtle status line `"Checking providers for new models…"` while loading without blocking interaction.
  - Displays source badge (`Live`/`Cached`/`Catalog`) on rows with `source`.
  - If the currently highlighted (unsaved) selection disappears because it was disabled, clears the pending selection so Save cannot submit a disabled model.
- **`<FallbackLadderEditor>` (`src/ui/ai/fallback-ladder-editor.tsx`):**
  - Add optional `models?: AiModelsController` and `disabled?: readonly AiModelOverride[]` props.
  - When `models` is provided, reads from the shared cache (already warmed on panel load!) and routes "Refresh models" through `models.refresh(provider)` instead of duplicating fetches. When omitted, retains existing lazy `client.models`/`client.refreshModels` behavior.
  - Filters disabled models out of dropdown choices (always keeping the route's currently selected/saved model visible so the select never loses its value).
  - "Add back" picks the deployment default if enabled, else the provider's first enabled model; if every model for that provider is disabled, disables the "Add" button with an accessible note.
- **New `<ModelManager>` component (`src/ui/ai/model-manager.tsx`, exported from `@pelen/kit/ui`):**
  - Props: `providers`, `catalog`, `modelSettings`, `models` (`AiModelsController`), `class?`.
  - Header with title `"Models"`, subtitle `"Choose which models can be selected. New models are enabled automatically."`, and `"Refresh models"` button (refreshes providers matching the current provider filter).
  - Search input + provider filter (`All providers` or specific provider).
  - Provider sections showing provider name, `"N of M enabled"` summary, last-checked timestamp (when live/stale), inline discovery issue notices (from `issueMessages`), and a bounded scrollable list of models (discovered models + any disabled/in-use models no longer returned by discovery, badged `"Saved"`).
  - When `modelSettings.editable` is `true`, each row renders an accessible `role="switch"` toggle button (`aria-label="Enable {model} from {provider}"`, `min-h-11 min-w-11` hit area on mobile):
    - Locked when in `modelSettings.inUse`: uses `aria-disabled="true"` (stays focusable), `aria-describedby` pointing to a visible inline reason (`"Used by the active model override."` / `"Used by the fallback ladder. Change the ladder first."` / both), and displays an `"In use"` badge (plus `"Disabled"` badge if a disabled default was restored via reset).
    - Inline error alert inside the provider section if a toggle fails.
  - One polite `aria-live="polite"` status region announcing refresh completions and toggle results (never announcing initial background discovery per provider).
  - Responsive: at 390px search and filter stack, badges wrap cleanly, long model IDs wrap (`break-all`), switch stays right-aligned; at 1280px search and filter sit side-by-side.
- **`<AiSettingsPanel>` (`src/ui/ai/ai-settings-panel.tsx`):**
  - Add optional `modelsClient?: AiModelsClient` and `onModelsSaved?: (snapshot: AiSettingsSnapshot) => void` for controlled mode.
  - Card order: **Active AI Model → Model override (`ModelPicker`) → Fallback ladder (`FallbackLadderEditor`) → Models (`ModelManager`, rendered when `snap().modelSettings` is present) → Providers (`ProviderStatusList`)**.
  - In self-managed mode, when `snap().modelSettings` is present, triggers `controller.models?.ensure(snap().providers.map(p => p.id))` reactively as provider IDs appear.

### 7. Demo (`demo/`)

- `demo/server/db/database.ts`: add `CREATE TABLE IF NOT EXISTS ai_disabled_models (principal TEXT NOT NULL, provider TEXT NOT NULL, model TEXT NOT NULL, PRIMARY KEY (principal, provider, model))` so both fresh databases and existing v1 databases upgrade cleanly on open.
- `demo/server/db/pelen-stores.ts`: add `createSqliteDisabledModelStore<Ctx>(db, principal?)`.
- `demo/server/app.ts`: instantiate one `disabledModelStore` and pass it to **both** `createAiSettingsService` (for tRPC) and `aiSettingsFeature({ models: { store: disabledModelStore } })` (for HTTP).
- `demo/server/ai/local-provider.ts`: implement `listModels()` on `pelenloth-local`'s transport returning `pelenloth-smart-v1`, `pelenloth-fast-v1`, plus a live-only model `pelenloth-reasoning-v1` (with `name: "Pelenloth Reasoning"`, capabilities `{ tools: true, jsonSchema: true }`) that is not statically declared in `config.models`. This makes live discovery, override selection, in-use lock, and disable/re-enable fully exercisable in Offline Mode.

### 8. Docs, Skills & Verification

- Update `GLOSSARY.md` and add `docs/adr/0026-disabled-models-selection-gate.md`.
- Update `skills/pelen/SKILL.md`, `skills/pelen-ai/SKILL.md`, `skills/pelen-chat/SKILL.md`, `skills/pelen-ui/SKILL.md`, and regenerate embedded `src/skills/data.ts` via build.
- Update `site/content/ai.md`, `site/content/chat.md`, `site/content/server.md`, `site/content/rpc.md`, `site/content/components.md`, and `site/content/components.json` (adding `ModelManager`).
- Add complete TSDoc for every new public export so `npm run docs:coverage` and `npm run docs:check` pass.
- Verification Matrix rows: V0, V1 (unit + `docs:coverage`), V2/V3 (demo Settings E2E + before/after screenshots light/dark at 390px and 1280px), V5 (SQLite round-trip/reopen/upgrade integration test), V6 (`site/` + `skills/`), V8 (`verify:package`), V9 (cleanup). V7 stays unauthorized.

## Error & Security Matrix

| Scenario | Service `AiSettingsErrorCode` | HTTP | tRPC | Client-Safe Message |
| --- | --- | --- | --- | --- |
| Malformed body/query or unknown provider | `invalid_request` | 400 | `BAD_REQUEST` | `"Invalid AI settings request."` |
| Model not found / disallowed | `unknown_model` | 400 | `BAD_REQUEST` | `"Unknown or disallowed model."` |
| Selecting a Disabled Model | `model_disabled` | 400 | `BAD_REQUEST` | `"This model is disabled. Enable it in Settings first."` |
| Disabling an in-use model | `model_in_use` | 409 | `CONFLICT` | `"This model is in use. Change the active route first."` |
| Model verification failed transiently | `unavailable` | 503 | `SERVICE_UNAVAILABLE` | `"Could not verify this model with its provider. Try again."` |
| Disabled Model Store failure | `unavailable` | 503 | `SERVICE_UNAVAILABLE` | `"Model settings are temporarily unavailable."` |
| Feature disabled (`!models` / `!editable`) | — | 404 | `NOT_FOUND` | `"AI Settings model management is unavailable."` |

All HTTP responses set `cache-control: no-store`, enforce the 16 KiB body cap, pass through `authorize` and Origin Guard, return `499` on confirmed client cancellation without invoking `onError`, and never leak provider credentials, upstream URLs, or raw error bodies.

## Assumptions & Scope Boundaries

- Disabled Models are scoped per principal (`Ctx`), matching Model Overrides and Ladder Overrides.
- Bulk enable/disable ("Disable all") is out of scope for this iteration.
- Direct `Router` calls and eval runs do not consult Disabled Models (ADR 0026).
- "Reset to defaults" on the Fallback Ladder always succeeds as a recovery path even if a deployment default is disabled (the UI marks it `Disabled` and `In use`).
- Multi-user apps supplying custom `getOverride`/`setOverride` to `aiSettingsFeature` opt in to toggle persistence via `models: { store }` so no shared process-wide mutable toggle store is silently exposed across users.

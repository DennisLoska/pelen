# Repeated Provider Fallback Ladder Design Spec

- **Status:** Auto-approved
- **Date:** 2026-12-25
- **Auto-approve:** auto-approve: true ("using oneshot in full auto mode, fully autonomously, backwards compatible of course")
- **Branch:** `feat/repeated-provider-fallback-ladder`
- **Risk tier:** `T2` (standard)

## Problem & Motivation

The fallback ladder currently allows at most one step per provider. That blocks two common setups:

- **Aggregate providers.** OpenCode Go serves several model families under one provider (for example, DeepSeek, GLM, and Kimi models on `opencode-go`, followed by `anthropic` and `openai`).
- **Downgrade within a vendor.** Placing a flagship model early on the ladder and a cheaper/faster model from the same provider later as a last resort (for example, `[opencode-go/..., anthropic/..., gemini/..., openai/modelA, openai/modelB]`).

The one-step-per-provider limit is enforced separately in `normalizeConfig`, `validateLadder`, `parseLadderWrite`, `AiLadderWriteSchema`, `isRouteList`, and `FallbackLadderEditor`. Several other places assume it by keying maps by provider ID alone.

**Goal:** A Route Ladder may contain the same provider any number of times, as long as each `(provider, model)` pair is unique.

**Hard constraint:** Existing code, stored ladders, HTTP/tRPC payloads, and UI usage keep their current behavior.

**Non-goals:**
- Registering new providers from the UI
- Weighted or parallel routing
- Per-step timeouts or policies
- Changing default cooldown scopes

## Approaches

### A. Relax the invariant to unique `(provider, model)` pairs (recommended)

`RouteLadder` is already an ordered list of `{ provider, model }`. Only the uniqueness rule and the provider-keyed lookups change. `RouterConfig.fallback` and `RouterBuilder.fallback()` also accept `Route` entries alongside `ProviderId` strings.

- **Pros:** Same wire format, same stored JSON (`ai_ladders.routes`), zero DB migration, single unified ladder concept, supports arbitrary interleaving like `[opencode-go/modelA, anthropic/modelB, opencode-go/modelC]`.
- **Cons:** Every provider-keyed lookup must be audited and updated; editor rows need a local step identity distinct from `provider`.

### B. Several models inside one step: `{ provider, models: [...] }`

- **Pros:** Keeps one step per provider.
- **Cons:** Cannot express interleaved providers (`[go/a, anthropic/b, go/c]`). Changes the wire and storage format and requires a DB migration.

### C. Register the same vendor under several provider IDs

- **Pros:** Works today using distinct `id`s (e.g., `opencode-go-glm`).
- **Cons:** Splits usage, budgets, rate limits, discovery, and credentials across fake providers. End users cannot add steps from the AI Settings UI.

### Recommendation

**Approach A.** It is the only option that supports interleaving without a new wire/storage format, and every existing ladder is already valid under the new rule.

### Sub-decision: `Route` entries in `RouterConfig.fallback`

Accept `(ProviderId | Route)[]`. Without this, users could save a repeated-provider ladder in AI Settings that the deployment itself cannot configure in code, and "Reset to defaults" could never restore a repeated-provider default ladder.

| Option | Verdict |
| --- | --- |
| Widen `fallback` to `(ProviderId \| Route)[]` | **Chosen.** One concept, and every existing call compiles unchanged. |
| Add a separate `ladder` field and builder method | Rejected. Two ways to configure one thing, plus precedence ambiguity. |
| Accept `"provider/model"` strings | Rejected. Provider IDs are arbitrary strings, so parsing is ambiguous. |

**Caveat:** Consumer code that reads `RouterConfig.fallback` and assigns it directly to `string[]` will need type narrowing. There is no runtime effect.

## Detailed Design

### 1. Domain model and types (`src/ai`)

```ts
/** Ordered sequence of Routes for automatic routing. A Provider may repeat with different Models; each Provider and Model pair appears once. */
export type RouteLadder = readonly Route[];

interface RouterConfig {
  /** Provider IDs (using their `defaultModel`) or explicit Routes, in Fallback order. */
  fallback?: readonly (ProviderId | Route)[];
}

interface RouterBuilder {
  fallback(...steps: (ProviderId | Route)[]): RouterBuilder;
}

interface RouterStatus {
  /** Unique Provider IDs in order of first appearance on the Ladder. */
  ladder?: readonly ProviderId[];
  /** Every Ladder step in order. Absent when a custom Router does not report it. */
  routes?: readonly Route[];
}
```

`ProviderStatus` stays one entry per provider. Its `defaultModel` is documented as the Model of the Provider's first step when `StatusOptions.ladder` is set, otherwise the configured `defaultModel`.

### 2. Router config, builder, and catalog (`src/ai/config.ts`, `src/ai/builder.ts`, `src/ai/catalog.ts`)

`NormalizedRouterConfig` adds `routes: RouteLadder` and preserves `ladder: readonly ProviderId[]`:
- `routes: RouteLadder` holds every configured step in order, with `ProviderId` strings resolved to `{ provider, model: provider.defaultModel }`.
- `ladder: readonly ProviderId[]` holds unique provider IDs in first-occurrence order so existing readers stay correct.

Normalization throws `PelenError("configuration")` when:
- the ladder is empty (unchanged),
- a provider is not registered (unchanged),
- a `Route` has an invalid/blank provider or model ID,
- a `Route` model fails the provider's Allowlist or OpenCode Go protocol rules,
- a resolved `(provider, model)` pair repeats (`["openai", "openai"]` still fails, as does `["openai", { provider: "openai", model: defaultModel }]`).

`snapshotConfig` and `RouterBuilder` shallow-copy `Route` objects so later caller mutation has no effect.

`buildCatalog` also includes any model referenced by a deployment `config.routes` step for that provider (with `{ id: model }` if not already in `entries`) so deployment ladder models always appear in the Catalog and `ModelPicker`.

### 3. `validateLadder` (`src/ai/router/selection.ts`)

- Track seen pairs using `${route.provider}\0${route.model}` instead of `route.provider`.
- New hint: `"Each Provider and Model pair may appear only once in the Route Ladder."`
- Keep error code `invalid_request`.
- Keep the deployment-ladder membership check against the unique deployment `ladder` (deployment ladder bounds providers; Allowlist bounds models).

### 4. `selectRoutes` (`src/ai/router/selection.ts`)

`steps` is the validated request ladder, or `config.routes` when there is no request ladder.

| Request | Behavior |
| --- | --- |
| No pin | Walk `steps` in order. |
| `fallback: false`, no pin | First step only (unchanged). |
| `provider` only, request `ladder` given | The **first** step of that provider (fix `new Map` which previously picked the last). |
| `provider` only, no request `ladder` | Provider's `defaultModel` (unchanged), even if deployment `fallback` uses `Route` entries. |
| Bare `model` | A provider owns the model if **any** of its steps selects it, or by existing rules. Count owners per unique provider so repeats never cause `route_unresolved`. |

**Pin with `fallback: true`:**
- When the pinned provider appears **once** in `steps`: the pin replaces that step (preserves exact existing behavior for single-step providers).
- When the pinned provider appears **more than once** in `steps`: only the exact pinned `(provider, model)` pair is dropped, and the provider's other steps stay in ladder order.

```ts
const siblings = steps.filter((step) => step.provider === route.provider).length;
const rest = steps.filter(
  (step) => step.provider !== route.provider || (siblings > 1 && step.model !== route.model),
);
```

### 5. Cooldowns and `quotaScope` (`src/ai/router/router.ts`)

`RequestRun.candidates()` already computes cooldown keys per route: `provider.quotaScope?.(route) ?? route.provider`.

- Without `quotaScope`: a cooldown on `provider/modelA` cools down the provider key, skipping `provider/modelB` with reason `cooldown`.
- With per-model `quotaScope: ({ provider, model }) => `${provider}/${model}``: a cooldown on `provider/modelA` only cools down `provider/modelA`, so `provider/modelB` is still tried.
- Default cooldown scope remains provider-wide for backwards compatibility. Docs, skills, and the demo highlight the per-model `quotaScope` recipe, along with `policy.maxAttempts` (default 8) and per-provider `timeoutMs` notes for longer ladders.

### 6. `status()` (`src/ai/status.ts`)

- Build `selectedModels` so the **first** step of each provider wins.
- `status.ladder` stays unique provider IDs in first-occurrence order; `status.routes` lists every step from `options.ladder` or `config.routes`.
- `providers` keeps one entry per provider; probes run once per provider against its first step's model.
- `ProviderStatus.cooldowns` already collects every active cooldown for that provider.

### 7. AI Settings protocol and service (`src/chat`)

Add an internal leaf module `src/chat/ladder-routes.ts` (not re-exported from `src/chat/index.ts`) providing:
- `MAX_LADDER_ROUTES = 64`
- `routeKey(route)` (`${route.provider}\0${route.model}`)
- `hasUniqueRoutes(routes)`
- `maxLadderRouteCount(providerCount)` (`Math.max(MAX_LADDER_ROUTES, providerCount)`)

Shared by `src/chat/server/ai-settings-service.ts`, `src/rpc/schemas.ts`, and `src/ui/ai/validate-snapshot.ts` (all permitted by `tests/boundaries.test.ts`).

Add an optional snapshot field in `src/chat/protocol.ts`:

```ts
/** Availability of one step on the active Route Ladder. */
export interface AiLadderRouteStatus extends AiModelOverride {
  state: AiProviderStatus["state"];
  cooldownUntil?: string;
}
```

Add `ladderRoutes?: AiLadderRouteStatus[]` to `AiSettingsSnapshot`.

Snapshot rules in `assembleAiSettingsSnapshot`:
- `ladder`: unique provider IDs by first occurrence.
- `ladderIndex`: index into `ladder` (`ladder[ladderIndex] === id`).
- `providers[].state`: `"ready"` if any step of that provider is ready; otherwise `"cooldown"` with the earliest step's `cooldownUntil` (or `"unconfigured"` / `"disabled"` as today).
- `ladderRoutes`: one entry per step in the active Route Ladder with that step's resolved `state` and optional `cooldownUntil`.
- `effective`: first ready step (unchanged).
- `modelSettings.inUse`: every step on the ladder (already correct).

Service updates in `src/chat/server/ai-settings-service.ts`:
- `deploymentRoutes(status)` returns `status.routes` when present, falling back to `status.ladder` + `defaultModel` for custom routers.
- `getRouteStatus` treats deployment steps as policy-validated when `status.routes` is present.
- `parseLadderWrite` checks unique `(provider, model)` pairs instead of unique providers, and enforces `routes.length <= Math.max(MAX_LADDER_ROUTES, providerCount)`.
- `ladder.models(provider)` retains **all** saved models for that provider (instead of only the first via `.find`) and includes deployment step models missed by discovery with source `"catalog"`.

### 8. RPC and HTTP (`src/rpc`, `src/server`)

- `src/rpc/schemas.ts`:
  - Replace `hasUniqueProviders` with pair uniqueness (`hasUniqueRoutes`) and add the `MAX_LADDER_ROUTES` cap on `AiLadderWriteSchema` (matching service cap semantics). Error message: `"Ladder routes must not repeat a provider and model pair."`
  - Add `AiLadderRouteStatusSchema` and export it from `src/rpc/index.ts`.
  - Add optional `ladderRoutes: z.array(AiLadderRouteStatusSchema).optional()` to `AiSettingsSnapshotSchema` so tRPC output validation does not strip it.
- `src/server/features/settings.ts`: no changes needed; endpoints, methods, and error codes stay unchanged.

### 9. UI (`src/ui/ai`)

#### `FallbackLadderEditor` (`src/ui/ai/fallback-ladder-editor.tsx`)
- **Row identity:** Draft steps are `{ id: string, provider: string, model: string }` where `id` is a local UI key that never leaves the component. `<For>` iterates over draft steps by `id` so changing a model does not recreate the row or drop focus. On draft reset after save/refresh, reuse existing `id`s by exact `(provider, model)` pair first, then by `provider`. `save()` strips `id` and sends only `{ provider, model }`.
- **Row operations:** Move up/down, model change, and remove act on step `id`, never on `provider`.
- **Model options:** Exclude models already used by OTHER steps of the same provider in the draft so the UI cannot create duplicate pairs; keep the row's own model and saved models available.
- **Per-step status:** Accept optional `routes?: readonly AiLadderRouteStatus[]` prop. Each row resolves its status badge from the matching `(provider, model)` entry in `routes`, falling back to provider status.
- **Advisory notes:** Compare the row's model against all saved steps of that provider (or all deployment steps if none saved).
- **Remove:** Disabled when `draft().length <= 1`. After removal, announce removal and move focus to "Add fallback step".
- **Accessible names:** When a provider appears once in the draft, keep existing labels (`Move OpenAI up`). When a provider repeats, include the model (`Move OpenAI <model> up`) so every control label is unique.
- **Add fallback step form:** Outline button `"Add fallback step"` below the list toggles an inline form (`Provider` Select, `Model` Select, `Add step`, `Cancel`):
  - Opening sets `aria-expanded`, focuses the provider Select, and lazily loads that provider's models.
  - Provider list comes from unique providers in `state.deployment`.
  - Model list merges discovered + deployment step models, excluding disabled models and models already in the draft for that provider; preselects the first available model.
  - `"Add step"` appends the step, announces `"Added <Provider> <model> at position N of N"`, closes the form, and returns focus to `"Add fallback step"`.
  - Handles loading state, discovery failure + `"Refresh models"`, exhausted provider (`"Every enabled <Provider> model is already on the ladder. Enable another in Models first."`), and step cap reached.
  - Responsive layout: single row at 1280 px, stacked full-width at 390 px, using existing `Select`, `Button`, `Badge` primitives and semantic tokens.
- **"Add back to ladder":** Kept as a shortcut for deployment providers with zero steps in the draft, restoring that provider's first deployment step with existing labels.
- **Cooldown hint:** When any provider appears more than once in the draft, show one muted note: `"Steps on the same provider may share a cooldown, depending on the deployment."`

#### Other UI files
- `AiSettingsPanel`: pass `routes={snapshot().ladderRoutes}` to `<FallbackLadderEditor />`. Format the `"Fallback ladder:"` summary line as `provider` when no provider repeats, and `provider/model` for each step when any provider repeats.
- `validate-snapshot.ts`: `isRouteList` checks unique `(provider, model)` pairs (no cap on reads); `isAiSettingsSnapshot` validates optional `ladderRoutes`.
- `ProviderStatusList` and `ModelManager`: no changes needed.

### 10. Testing Kit (`src/testing`)

No code changes required: `createTestRouter` inherits the wider `fallback` type, and `expectRoutes` already supports `"provider/model"` route matchers. Add a conformance test covering repeated providers with a shared Scripted Provider queue and document the shared queue in `skills/pelen-testing/SKILL.md`.

### 11. Demo (`demo/`)

- No DB migration (`ai_ladders.routes` is JSON text).
- Set per-model `quotaScope: ({ provider, model }) => `${provider}/${model}`` on OpenCode Go and `pelenloth-local` in `demo/server/ai/router.ts`.
- Keep the default deployment ladder; `pelenloth-local` already exposes `pelenloth-smart-v1`, `pelenloth-fast-v1`, and `pelenloth-reasoning-v1` offline.
- Extend `tests/e2e/settings.e2e.ts` with a repeated-provider journey: add a second `pelenloth-local` step (`pelenloth-fast-v1`), reorder it, save, reload, verify persistence, remove it, and reset.

## Backwards Compatibility Matrix

| Surface | Existing use | Result |
| --- | --- | --- |
| `fallback: ["openai", "anthropic"]`, `.fallback(...)` | Provider IDs | Identical routes |
| `fallback: ["openai", "openai"]` | Configuration error | Same error |
| Code reading `RouterConfig.fallback` as `string[]` | Type only | Needs narrowing (only source-level caveat) |
| Request `ladder` with unique providers | Any pin / fallback setting | Identical route order |
| Cooldown keys & persisted cooldowns | Provider ID or `quotaScope` | Identical |
| `RouterStatus.ladder`, `snapshot.ladder`, `ladderIndex` | Unique provider IDs | Identical |
| Custom `Router` without `status.routes` | Settings service | Falls back to `ladder` + `defaultModel` |
| Stored `ai_ladders`, custom `AiLadderStore` | Unique providers | Valid, no migration |
| HTTP & tRPC writes | Unique providers | Accepted as before |
| `FallbackLadderEditor` without `routes` prop | Existing callers | Works with provider-level status |
| Editor labels for non-repeated providers | Tests & assistive tech | Identical |

## Assumptions

1. "Multiple models per provider" means separate, freely ordered steps, not a grouped model list inside one step.
2. Exact duplicate `(provider, model)` pairs are always invalid; retrying one route belongs to `policy.retry`.
3. The deployment ladder still limits which providers users may choose, while Allowlist limits models.
4. Provider-wide cooldown remains the default so existing deployments do not change behavior silently.
5. Pin + `fallback: true` preserves existing behavior when the pinned provider has only one step in the ladder.
6. `provider` without `model` uses `defaultModel` unless the request supplies a `ladder`.
7. `snapshot.ladder` and `RouterStatus.ladder` remain unique provider IDs so consumers using them as keys do not break.
8. A 64-step write cap (`Math.max(64, uniqueProviderCount)`) is sufficient for interactive ladders while preventing unbounded writes.
9. "Add back to ladder" remains for removed deployment providers alongside the new "Add fallback step" form.
10. The type-level narrowing caveat for code reading `RouterConfig.fallback` is acceptable.

## Verification Strategy

Run `npm run verify:plan` and execute all selected Verification Matrix rows:
- **V0:** `npm run guard`, `npm run lint`, `npm run build && npm run docs:check`, PR `## Verification Evidence`, green CI.
- **V1:** Failing-first unit/DOM tests across `ai`, `chat/server`, `rpc`, `ui`, `testing`; `npm run typecheck`, `npm run test`, `npm run docs:coverage`.
- **V2:** Demo typecheck + `npm run verify:demo -- --surface settings` covering repeated-provider add, reorder, save, reload, remove, reset.
- **V3:** `--shots --before` light/dark at 1280 and 390 px, inspect every screenshot, publish with `npm run verify:publish-media`.
- **V5:** Integration test in `tests/integration/` verifying repeated ladder save/reopen in SQLite and backwards-compatible loading of existing DB rows.
- **V6:** `npx vitest run tests/site tests/skills`, `npm run site:build`, `npm run guard:bundle -- --bundle site/dist`.
- **V8:** `npm run verify:package`.
- **V9:** Stop only resources started by this run; `npm run verify:check` confirms.

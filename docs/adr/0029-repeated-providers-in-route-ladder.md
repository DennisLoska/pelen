# ADR-0029: Repeated Providers in Route Ladder

`@pelen/kit` relaxes the Route Ladder uniqueness invariant from one step per provider to one step per `(provider, model)` pair, and widens `RouterConfig.fallback` / `RouterBuilder.fallback()` to accept explicit `Route` steps alongside `ProviderId` strings.

**Status:** accepted

**Considered Options:**
- **Group multiple models inside a single provider step (`{ provider, models: [...] }`):** Preserves one step per provider, but cannot express interleaved ladders such as `[opencode-go/modelA, anthropic/modelB, opencode-go/modelC]` and requires a breaking wire and storage format migration.
- **Register the same vendor under multiple provider IDs:** Works without kit changes, but fragments usage accounting, budgets, rate limits, discovery, and credentials across artificial providers and cannot be configured by end users in AI Settings.
- **Automatically switch cooldown keys to per-model when a provider repeats:** Makes repeated ladders fall through rate limits by default, but breaks existing provider-wide cooldown semantics and causes requests with different ladders to disagree on the same cooldown state.
- **Unique `(provider, model)` pairs on `RouteLadder` + `(ProviderId | Route)` in `fallback` + explicit `quotaScope` + backwards-compatible pin filtering (chosen):** Preserves wire format, SQLite storage, and existing single-step behavior while supporting aggregate providers (such as OpenCode Go) and intra-vendor model downgrades.

**Consequences:**
- `RouteLadder`, `validateLadder`, `parseLadderWrite`, `AiLadderWriteSchema`, `isRouteList`, and `<FallbackLadderEditor>` allow repeated providers as long as every `(provider, model)` pair is unique, bounded on writes by `MAX_LADDER_ROUTES = 64` (or `uniqueProviderCount` if larger).
- `RouterStatus` gains optional `routes?: readonly Route[]` and `AiSettingsSnapshot` gains optional `ladderRoutes?: AiLadderRouteStatus[]` so per-step models and per-step cooldown states are preserved without breaking unique-provider `ladder` arrays.
- Pinning a route with `fallback: true` preserves existing single-step replacement semantics when the pinned provider appears once, and filters out only the exact pinned `(provider, model)` pair when the provider appears multiple times.
- Default cooldown scope remains provider-wide; deployments using repeated providers with independent model quotas should configure `quotaScope: ({ provider, model }) => `${provider}/${model}``.
- Rolling back to an older server or UI bundle with a persisted repeated-provider ladder causes the older validator to reject the saved ladder and fall back safely to deployment defaults without mutating stored data.

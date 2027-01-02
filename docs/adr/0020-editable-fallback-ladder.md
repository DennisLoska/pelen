# ADR-0020: Editable Fallback Ladder and Provider Model Discovery

`@pelen/kit` exposes user-configurable fallback routing as a principal-scoped, complete ordered Route Ladder (`RouteLadder`) persisted behind a database-agnostic compare-and-set `AiLadderStore` within the deployment's configured provider boundary, passed per-request through the existing `Router` (`RequestOptions.ladder` / `StatusOptions.ladder`) and backed by server-side provider model discovery (`Router.ladderSettings.listProviderModels`).

**Status:** accepted (Amended by ADR-0029: a provider may appear more than once in a Route Ladder with distinct models. Model overrides, named in the consequences, are superseded by [ADR-0032](0032-one-ladder-per-capability-and-composable-settings-blocks.md).)

**Considered Options:**
- **Construct or cache a `Router` instance per saved Ladder:** Reuses constructor configuration, but duplicates provider runtimes, OpenCode Go sessions, cooldown listeners, and usage hooks while introducing cross-request cache invalidation complexity.
- **Walk the fallback Ladder inside `createChatEngine`:** Keeps the `Router` interface smaller, but duplicates attempt deadlines, classified fallback policy (ADR-0002), pre-output streaming cutoffs, and usage accounting, causing HTTP, tRPC, and direct `Router` callers to diverge.
- **Allow users to register arbitrary providers or bypass deployment Allowlists from the UI:** Maximizes client flexibility, but breaks operator spend/provider boundaries and risks credential or endpoint exposure.
- **Request-scoped `RouteLadder` on the existing `Router` + deployment-bounded `AiLadderStore` + server-side discovery (chosen):** Shares one `Router` runtime, cooldown store, quota scopes, and ADR-0002 fallback engine across `complete`, `stream`, and `completeObject`; constrains saved Ladders to deployment-registered providers and Allowlists; and keeps credentials, endpoints, and raw upstream errors strictly server-side.

**Consequences:**
- Existing `Router`, `AiModelOverride`, `getOverride`/`setOverride`, `createAiSettingsHandler`, `aiSettingsFeature`, `createAiSettingsTrpcRouter`, and `<AiSettingsPanel>` consumers remain fully backward-compatible; Ladder editing is strictly opt-in via `ladderStore` / `aiSettingsFeature({ ladder })`.
- `AiLadderStore<Ctx>` stays database-agnostic with an atomic `expectedRevision` compare-and-set contract and an in-memory default (`memoryLadderStore()`), preventing silent lost updates under concurrent edits.
- Deployment policy changes (removing a provider or tightening an Allowlist) never mutate persisted user data; instead, routing falls back safely to the deployment Ladder while `AiLadderState.invalid` surfaces the drift in `<FallbackLadderEditor>` for repair or reset.
- Provider model discovery runs strictly server-side over Web-standard `fetch` (preserving edge/Bun/Deno compatibility), caches per `(router, provider, credentialHash)`, coalesces concurrent lookups, falls back gracefully to stale/catalog/Known Models on outages, and never mutates generation cooldowns or leaks upstream error bodies.

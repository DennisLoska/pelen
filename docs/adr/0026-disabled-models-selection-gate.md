# ADR-0026: Disabled Models Gate Selection, Not Routing

`@pelen/kit` models user-disabled provider models as a principal-scoped opt-out list persisted behind a database-agnostic `AiDisabledModelStore` seam and enforced when saving a Model Override or Ladder Override in `AiSettingsService`, rather than filtering routes inside `Router` at chat execution time.

**Status:** accepted

**Considered Options:**
- **Store an opt-in allowlist of enabled models:** Forces users to manually turn on every newly released model from a provider before it appears in AI Settings, defeating automatic live discovery of up-to-date models.
- **Enforce Disabled Models inside `Router` at request time:** Guarantees a disabled model can never execute a turn, but couples `Router` to principal-scoped settings storage and creates a cross-store race hazard: because `getOverride`/`setOverride`, `AiLadderStore`, and `AiDisabledModelStore` are independent persistence seams without a shared transaction, a concurrent toggle and save (or a Ladder reset to a disabled deployment default) would turn a UI preference into a live chat outage.
- **Store only Disabled Models (opt-out) and enforce at selection write time (chosen):** Keeps newly discovered vendor models immediately selectable, keeps `Router` free of UI preference storage, prevents concurrent tab races or Ladder resets from breaking active chat turns, and preserves the deployment Allowlist (`ProviderConfig.allow`) as the sole hard routing boundary.

**Consequences:**
- All discovered, Allowlist-permitted models are enabled by default; `AiDisabledModelStore` stores only explicitly disabled `(provider, model)` pairs per principal via idempotent `setDisabled(ctx, model, disabled)`.
- `AiSettingsService` rejects disabling any model currently referenced by the active Model Override or active Route Ladder (`409` / `CONFLICT`, `model_in_use`), rejects selecting a Disabled Model for new overrides or Ladder writes (`400` / `BAD_REQUEST`, `model_disabled`), and excludes Disabled Models from `snapshot.catalog` and `snapshot.quickPicks`.
- Resetting a Ladder Override to deployment defaults always succeeds as a recovery path; if a deployment default was previously disabled (or if a cross-tab race occurs), routing continues uninterrupted while AI Settings surfaces the model as both `Disabled` and `In use`.
- Multi-user applications using custom `getOverride`/`setOverride` callbacks in `aiSettingsFeature` default to discovery-only (`editable: false`) until they pass a principal-scoped `models: { store }`, avoiding accidental shared process-wide toggles across users.

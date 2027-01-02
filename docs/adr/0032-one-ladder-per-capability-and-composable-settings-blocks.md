# ADR-0032: One Ladder per Capability and Composable Settings Blocks

A saved Capability Ladder is the only way a principal chooses a model: its first step answers, the following steps take over. `@pelen/kit/ui` shows AI, voice, chat and usage settings as small blocks that the host arranges.

**Status:** accepted. Supersedes the model override parts of [ADR-0020](0020-editable-fallback-ladder.md) and of the AI settings contract around [ADR-0031](0031-per-capability-ladders.md).

**Considered Options:**
- **Keep model overrides next to ladders:** No migration for saved choices, but two stored values decide one thing, a pinned model skips the fallback order the user set, and every capability needs both mechanisms on every transport.
- **Keep Quick Picks and settings `defaults`:** Convenient for hosts, but both exist only to feed the override UI; the deployment ladder already says what runs first.
- **Keep the ready-made settings panels with more section props:** Less code in the host, but every new layout needs another prop, and two panels cannot share one unsaved draft.
- **One ladder per capability and composable blocks (chosen):** One store seam (`AiSettingsStore`), one service and client with `get`, `saveLadder`, `models` and `setModelEnabled`, and blocks that share drafts through `<AiSettingsProvider>`.

**Consequences:**
- Removed APIs have no aliases. Saved overrides are not read; the Upgrade Guide in `CHANGELOG.md` says how to carry them over.
- "Use this model" saves a ladder: a model that is already a step moves to the front, any other replaces the first step.
- `capabilities` on `aiSettingsFeature` defaults to chat and transcription, which the server applies itself. Embedding and image are opt-in, because the host must apply their routes through `service.routes(ctx, capability)`.
- The `route` option of chat engines, agents and `voice` stays, because it is host code and not a user setting.
- Blocks draw no card, page title or collapsible. Hosts compose the layout; the docs recipes and the demo show complete pages.

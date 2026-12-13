# ADR-0019: Custom Chat Parts and Renderer Registry

`@pelen/kit/chat` carries application-defined Custom Parts (`type: "custom"`) as bounded, prototype-safe JSON with a namespaced `kind` and assistant-message-scoped `id`, where repeated events for the same `id` and `kind` replace `data` in place, and `@pelen/kit/ui` resolves each kind through an application-supplied Chat Renderer Registry while preserving SolidJS DOM identity across live updates.

**Status:** accepted

**Considered Options:**
- **Attach card payloads to `tool_result` metadata:** Reuses tool call identity, but couples every rendered card to a tool call and leaves host-originated progress updates, multi-card tool returns, and non-tool proposals without a shared protocol seam.
- **Persist a full replayable event log in `ChatSessionStore`:** Preserves exact interleaving and every intermediate progress snapshot, but multiplies storage writes on every progress tick and expands the database-agnostic store contract beyond latest-state reload.
- **First-class `CustomPart`, turn-scoped emitter, and optional ordered `displayParts` snapshot (chosen):** Unifies tool-returned cards (`toolCustomResult`) and live host/tool emissions (`emitCustomPart` via `onTurnStart` and `ChatToolExecuteOptions`) behind one validated protocol event while persisting one finalized display snapshot on the first assistant row of turns containing custom parts.

**Consequences:**
- `@pelen/kit/chat` stays strictly isomorphic and runtime-agnostic (zero external or `node:*` imports); `@pelen/kit/rpc` shares the exact same `parseCustomPart` validator and compile-time `StoredChatMessage` parity without importing `chat/server`; SolidJS renderer code stays confined to `@pelen/kit/ui`.
- Tool and host emissions share one turn-scoped acceptance, bounds, and sanitization path, while model prompts continue using only model-facing transcript rows (excluding display-only custom turns).
- Existing `ChatSessionStore` records without `displayParts` continue loading through the legacy reconstruction path; custom stores that explicitly project columns can persist optional `displayParts` to preserve exact card ordering on reload.
- `ChatThread` and `assistant-segments.ts` preserve message and segment owners via reactive signals so in-place progress updates refresh `part.data` without unmounting cards or dropping focus and local component state; host apps own renderer semantics and action authorization.

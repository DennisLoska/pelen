# Chat Custom Renderers & Custom Parts Design

> **Status:** Approved (`auto-approve: true` — "Run it fully autonomously end to end, with no questions to the user. The user has already approved the design and the plan below.")
> **Date:** 2026-12-13
> **Risk Tier:** `T3` (escalated from `T2` at intake: public protocol/server/UI API boundary changes and `@pelen/kit` `v0.2.0` public release)
> **ADR:** [ADR-0019: Custom Chat Parts and Renderer Registry](../adr/0019-custom-chat-parts-and-renderer-registry.md)

## Goal

Extend `@pelen/kit` chat so host applications can emit, persist, update in place, and interactively render custom application-defined components inside chat messages while preserving package boundaries, error sanitization, and SolidJS DOM identity during streaming.

Primary motivating consumers:
- **Art Attack**: one-tap proposal cards (start a hunt, scrape, or task) and live job cards whose progress updates in place during an active turn and persists across session reloads.
- **Telos**: custom media layouts, video/image cards, and live job badges.

## Approaches & Trade-offs

| Approach | Benefits | Trade-offs |
| --- | --- | --- |
| **1. First-class `CustomPart`, turn-scoped emitter, ordered display snapshot, and Solid renderer registry (Chosen)** | Works before, during, and outside tool execution; SSE, tRPC, persistence, and SolidJS share identical validation and in-place update semantics; preserves card order relative to interleaved text/tools/media on reload. | Adds one `ChatEvent` / `UiMessagePart` union member, shared canonical JSON validator, and optional `displayParts` field on `StoredChatMessage`. |
| **2. Attach card payloads to `tool_result` metadata** | Reuses tool call IDs and existing tool segment rendering. | Couples every card to a tool call; cannot express host-originated progress outside a tool, multiple cards per tool, or non-tool proposal cards without ad-hoc conventions. |
| **3. Persist a full replayable event log** | Preserves every intermediate progress event and exact interleaving. | Multiplies storage write volume (one write per progress tick) and expands `ChatSessionStore` beyond the latest-state reload requirement. |

**Recommendation (auto-approved):** Approach 1. It delivers a clean, database-agnostic, runtime-agnostic seam that serves both tool-returned cards and live host-emitted progress updates with zero storage amplification.

## Architecture & Module Interfaces

### 1. Chat Protocol (`@pelen/kit/chat`)

Zero external dependencies, strictly isomorphic, runtime-agnostic (uses Web-standard `TextEncoder`, never `node:*`).

```ts
export type ChatJsonValue =
  | null
  | boolean
  | number
  | string
  | readonly ChatJsonValue[]
  | { readonly [key: string]: ChatJsonValue };

export interface CustomPart {
  readonly type: "custom";
  readonly id: string;
  readonly kind: string;
  readonly data: ChatJsonValue;
}

export type CustomChatEvent = { readonly type: "custom"; readonly part: CustomPart };

export const MAX_CUSTOM_PART_ID_LEN = 200;
export const MAX_CUSTOM_PART_KIND_LEN = 128;
export const MAX_CUSTOM_PART_BYTES = 65_536;
export const MAX_CUSTOM_PART_DEPTH = 16;
export const MAX_CUSTOM_PART_NODES = 4_096;
export const MAX_CUSTOM_PARTS_PER_MESSAGE = 64;

export function isCustomPart(value: unknown): value is CustomPart;
export function parseCustomPart(value: unknown): CustomPart | null;
```

- `ChatEvent` gains `CustomChatEvent` (`{ type: "custom"; part: CustomPart }`), following the `{ type: "media"; media: MediaPart }` precedent.
- `UiMessagePart` gains `CustomPart`.
- Validation rules (enforced uniformly by `parseCustomPart`, `isCustomPart`, `isChatEvent`, `parseChatEvent`, `encodeSSE`, `reduceChat`, RPC schemas, and server emission):
  - **`id`**: 1–200 ASCII characters matching `/^[A-Za-z0-9][A-Za-z0-9._:-]{0,199}$/`. Scoped to Custom Parts within a single assistant message (reusable in later assistant messages).
  - **`kind`**: 3–128 ASCII characters, at least two dot-separated lowercase segments matching `/^[a-z][a-z0-9_-]*(?:\.[a-z][a-z0-9_-]*)+$/` (e.g., `"art-attack.job"`, `"art-attack.hunt-proposal"`, `"telos.job_badge"`). Any well-formed unknown kind is accepted.
  - **`data`**: Plain JSON value (`null`, `boolean`, finite `number`, `string`, dense `Array`, plain record with `Object.prototype` or `null` prototype). Rejects cycles, getters/setters/accessors, symbols, `undefined`, `NaN`/`Infinity`, `BigInt`, functions, class instances (`Date`, `Map`, `RegExp`, etc.), sparse arrays, non-enumerable properties, and dangerous keys (`__proto__`, `constructor`, `prototype`) at any depth.
  - **Canonical snapshot copy**: Inspects own enumerable data descriptors (`Object.getOwnPropertyDescriptor`) without invoking user-defined `toJSON()` or getter hooks, returning a fresh deep-cloned canonical `CustomPart`.
  - **Bounds**: At most 16 nested containers (`MAX_CUSTOM_PART_DEPTH`), 4,096 JSON values (`MAX_CUSTOM_PART_NODES`), 64 KiB compact UTF-8 JSON for the canonical `CustomPart` measured via `TextEncoder` (`MAX_CUSTOM_PART_BYTES`), and 64 distinct Custom Part IDs per assistant message (`MAX_CUSTOM_PARTS_PER_MESSAGE`). Updates to existing IDs remain allowed even when the message is at the 64-ID limit.
- **`encodeSSE`**: When encoding an object with `type: "custom"`, validates `part` via `parseCustomPart` and throws a fixed `TypeError("Invalid custom chat event payload.")` before serializing if malformed (never leaking payload content).
- **`reduceChat`**:
  - Validates and copies `event.part` via `parseCustomPart` at the reducer boundary (protecting scripted and custom transports as well as SSE).
  - Applies only to the active streaming assistant message (creating one via `ensureStreamingAssistant` if a turn is active, matching `media` behavior).
  - Upsert semantics:
    - If no Custom Part with `part.id` exists in the active assistant message: append if distinct custom part count `< MAX_CUSTOM_PARTS_PER_MESSAGE`, else ignore and return input state unchanged.
    - If a Custom Part with `part.id` already exists: if `existing.kind === part.kind`, replace that slot in place with the canonical copy (preserving slot position, unrelated part references, and `activityLabel`); if `existing.kind !== part.kind`, reject the conflict and return input state unchanged.
  - Late events when no assistant turn is streaming return input state unchanged.

### 2. Shared Stored Message Types & RPC Alignment (`@pelen/kit/chat`, `@pelen/kit/rpc`)

- Move data-only `StoredToolCall` and `StoredChatMessage` declarations into an internal isomorphic module `src/chat/stored-types.ts`, re-exported from both `src/chat/index.ts` and `src/chat/server/types.ts` (zero breaking changes, zero new cross-boundary imports).
- Extend `StoredChatMessage` with optional `readonly displayParts?: readonly UiMessagePart[]` (carried only on the first assistant row of a turn that emitted at least one Custom Part).
- In `src/rpc/schemas.ts`:
  - Add `CustomPartSchema` backed by `parseCustomPart` (enforcing identical ID, kind, JSON, depth, node, and byte limits).
  - Add `{ type: "custom", part: CustomPartSchema }` to `ChatEventSchema` (preserving `satisfies z.ZodType<ChatEvent>`).
  - Add `UiMessagePartSchema` and optional `displayParts` to `StoredChatMessageSchema` (enforcing `MAX_CUSTOM_PARTS_PER_MESSAGE` and distinct-ID uniqueness within `displayParts`), and add a compile-time `satisfies z.ZodType<StoredChatMessage>` parity check.
  - Verify `trpcChatTransport` passes `custom` events through seamlessly and session reload decodes `displayParts`.

### 3. Chat Server & Persistence (`@pelen/kit/chat/server`)

```ts
export type EmitCustomPart = (part: CustomPart) => boolean;

export interface ChatTurnContext<Ctx = unknown> {
  readonly ctx: Ctx;
  readonly request: ChatRequest;
  readonly sessionId: string;
  readonly messageId: string;
  readonly signal: AbortSignal;
  readonly emitCustomPart: EmitCustomPart;
}

export type OnChatTurnStart<Ctx = unknown> = (
  turn: ChatTurnContext<Ctx>,
) => void | (() => void);

export interface ToolCustomResult<T = unknown> {
  readonly data: T;
  readonly parts: readonly CustomPart[];
  readonly summary?: string;
}

export function toolCustomResult<T>(
  data: T,
  parts: readonly CustomPart[],
  summary?: string,
): ToolCustomResult<T>;

export function isToolCustomResult(value: unknown): value is ToolCustomResult;
```

- **Host turn emission**:
  - `CreateChatEngineOptions<Ctx>` and `CreateChatHandlerOptions<Ctx>` (router form) accept optional `onTurnStart?: OnChatTurnStart<Ctx>`.
  - Inside `prepareTurn` / `streamTurn` (shared by Fetch handler and tRPC router), invoke `onTurnStart` immediately after emitting the `session` event, passing `ChatTurnContext<Ctx>`.
  - If `onTurnStart` returns a cleanup function, invoke it exactly once in a `finally` block when the turn closes (catching and ignoring cleanup errors so terminal events and persistence are never corrupted). If `onTurnStart` itself throws synchronously, emit a sanitized `error` event and abort cleanly without leaking raw error text.
  - The turn owns a single validated `emitCustomPart` function that:
    - Returns `false` if the turn is closed, aborted, or the session was deleted.
    - Validates `part` via `parseCustomPart` and checks per-message ID count (`<= 64`) and kind consistency against already-emitted IDs in this turn; returns `false` on any violation.
    - Flushes any buffered text/reasoning before emitting `{ type: "custom", part }` so display order matches emission order.
    - Feeds the event into the turn's internal display projection and emits `{ type: "custom", part }` to the stream.
- **Tool return & live execution emission**:
  - `ChatToolExecuteOptions<Ctx>` gains optional `emitCustomPart?: EmitCustomPart`. The Tool Loop creates an execution-scoped wrapper that closes as soon as that tool call settles, preventing stray late emissions after the tool finishes.
  - `toolCustomResult(data, parts, summary?)` (exported from `@pelen/kit/chat/server`, branded with `Symbol.for("@pelen/kit/tool-custom-result")`) works for both plain `ChatTool` and `defineTool` tools.
  - Composition with `toolMediaResult`: `toolCustomResult(toolMediaResult(data, media, mediaSummary), parts, customSummary)` unwraps both layers cleanly; the outer summary takes precedence over the media summary when provided, and only the inner `data` goes to the model.
  - Guardrail ordering: tool result guardrails run BEFORE publishing returned `parts` from `toolCustomResult`; invalid parts inside `parts` are skipped without breaking an otherwise valid model-facing tool result.
- **Persistence & reload**:
  - During a turn, emitted display events (`delta`, `reasoning`, `tool_call`, `tool_result`, `media`, `custom`) fold into a single ordered `UiMessagePart[]` projection using `reduceChat`.
  - Only when a turn emitted at least one valid Custom Part does the engine attach `displayParts` (the finalized snapshot with latest data per custom `id`) to the first persisted assistant row for that turn (using the turn's `messageId` from `session`).
  - If a custom-only turn has no assistant row (e.g., host emitted a card before cancellation/abort or empty text), create a display-only assistant row with `content: ""` and `displayParts`, and skip empty display-only assistant rows (`!content && !toolCalls?.length && !media?.length`) when constructing provider prompt history so display-only cards never pollute LLM context.
  - No storage writes occur per intermediate progress tick; persistence happens once at turn finalization (respecting existing partial-save, output-guardrail discard, and deleted-session rules).
  - `storedToUiMessages` (`src/chat/server/message-mapper.ts`): when the first assistant row of a turn group carries a valid `displayParts` snapshot, sanitize/copy it (validating custom parts via `parseCustomPart` and media URLs via `safeMediaUrl`, skipping invalid items) and use it as the message's `parts` while still consuming subsequent tool/assistant rows in that turn group without duplicating them. Legacy rows without `displayParts` follow the exact existing reconstruction path.
  - `memorySessionStore` (`src/chat/server/stores/memory.ts`): deep-clones `displayParts` (including `CustomPart.data`) on both `append` and `get` so callers cannot mutate stored state by reference.

### 4. SolidJS UI Rendering & Interactions (`@pelen/kit/ui`)

```ts
export interface ChatRenderIds {
  readonly sessionId: string | undefined;
  readonly messageId: string;
}

export interface ChatRenderAction {
  readonly name: string;
  readonly data?: ChatJsonValue;
}

export interface ChatRenderContext extends ChatRenderIds {
  send(text: string): Promise<boolean>;
  act(action: ChatRenderAction): Promise<boolean>;
}

export type ChatPartRenderer<Part> = (
  part: Part,
  ctx: ChatRenderContext,
) => JSX.Element;

export type ChatRendererMap<Part> = Readonly<
  Partial<Record<string, ChatPartRenderer<Part>>>
>;

export type ChatMediaSegment =
  | { readonly kind: "image"; readonly items: readonly MediaPart[] }
  | { readonly kind: "video" | "audio"; readonly item: MediaPart };

export interface ChatRendererProps {
  renderers?: ChatRendererMap<CustomPart>;
  toolRenderers?: ChatRendererMap<ToolPart>;
  renderMedia?: ChatPartRenderer<ChatMediaSegment>;
  onAction?: (
    action: ChatRenderAction,
    ids: ChatRenderIds,
  ) => void | Promise<void>;
}
```

- **Prop surface & inheritance**:
  - `ChatPanel`, `ChatThread`, `ChatMessage`, and `ChatSidebar` all accept `ChatRendererProps`.
  - `ChatThread` and `ChatMessage` also accept optional `sessionId?: string` and `onSend?: (text: string) => void | Promise<void>` for standalone usage outside `ChatPanel`.
  - `ChatSidebar` wraps its `children` in a Solid context provider (`ChatRenderersContext`) supplying its `ChatRendererProps`. Descendant `ChatPanel`, `ChatThread`, and `ChatMessage` read from the context and merge props (shallow-merging `renderers` and `toolRenderers` so child entries override/extend parent entries by own key; child `renderMedia` and `onAction` override parent when provided).
- **Interaction hooks (`ctx`)**:
  - `ctx.send(text)`: returns `Promise<boolean>`. Inside `ChatPanel`, returns `false` if text is blank or the chat is currently streaming (`status() === "streaming"`), otherwise delegates to `onSend` or `chat.send(text)` (without composer attachments) and resolves `true` upon completion. In standalone `ChatThread`/`ChatMessage`, invokes `onSend(text)` if supplied and resolves `true`, else `false`.
  - `ctx.act(action)`: returns `Promise<boolean>`. If `onAction` is supplied, invokes `await onAction(action, { sessionId: ctx.sessionId, messageId: ctx.messageId })` and resolves `true`; if no `onAction` is configured, resolves `false`. Rejections from host callbacks propagate to the caller's click handler.
- **Registry lookup & safe fallbacks**:
  - All registry lookups use `Object.hasOwn(map, key)` (never prototype keys like `toString`).
  - **Unknown custom kind**: renders an accessible, semantic fallback card (`role="region"`, `aria-label="Unsupported chat card"`) displaying `"Unsupported chat card"` and the safe kind label in muted monospace text, never rendering raw `part.data` or HTML.
  - **Throwing renderer**: each custom/tool/media renderer invocation is wrapped in Solid `<ErrorBoundary>` so a synchronous render error falls back cleanly to `"Unsupported chat card"` (or default tool/media view) without breaking neighboring parts or the thread.
  - **Tool overrides (`toolRenderers`)**: when `Object.hasOwn(toolRenderers, part.name)` matches a function, render it inline in the message's `<Switch>` even when `showToolDetails` is `false`, receiving reactive live `ToolPart` updates (`status`, `summary`, `result`, `args`, `activityLabel`). Unregistered tools preserve existing `ToolCallPill` / `ChatActivityIndicator` behavior.
  - **Media overrides (`renderMedia`)**: receives sanitized `ChatMediaSegment` (`image` group or `video`/`audio` item). Returning `null` or `undefined` falls back to the built-in `AssistantImageGallery`, `<video>`, or `<AudioPlayer>` renderer.
- **SolidJS DOM identity & reactive in-place updates (critical)**:
  - In `ChatThread`, maintain a reconciled array of stable message records keyed by `${sessionId ?? ""}:${message.id}`, each holding a reactive Solid signal `[msg, setMsg]` updated in place whenever the reducer emits a new `UiMessage` object for that ID. `<For>` iterates the stable records so `<ChatMessage>` never unmounts when a message streams or updates.
  - In `assistant-segments.ts`, add `{ readonly kind: "custom"; readonly id: string; readonly part: CustomPart }` to `GroupedAssistantSegment` (flushing any open `image-group` before a custom part).
  - Reuse a stable custom segment object keyed by `part.id` (and stable tool segment object keyed by `part.id`) per message via `segmentInternals`, updating an internal Solid signal when `part` updates in place.
  - Expose a stable reactive `part` wrapper whose getters (`data`, `kind`, `id` for `CustomPart`; `status`, `summary`, `result`, `args`, `activityLabel` for `ToolPart`) read the segment's Solid signal.
  - Mount the renderer function ONCE per `(segment, rendererFn)` pair. When a same-ID update arrives, the signal fires fine-grained updates inside JSX/memos/effects while keeping the DOM node, input focus, and local component state intact.

### 5. Themes Comparison (Art Attack vs. `@pelen/kit/themes`)

Scout compared `/home/dennis/work/art-attack/web/src/styles/app.css` against pelen's 18 built-in palettes in `src/themes/palettes/art-attack.ts`:

| Art Attack theme (`app.css`) | Pelen built-in theme (`group: "editorial"`) | Match |
| --- | --- | --- |
| `dark` ("Gallery") | `gallery` | Verbatim oklch tokens + pelen `surface`, `info`, charts, `--syn-*`, AA `destructive-foreground` |
| `light` ("White cube") | `white-cube` | Verbatim oklch tokens + pelen `surface`, `info`, charts, `--syn-*` |
| `atelier` | `atelier` | Verbatim oklch tokens + pelen `surface`, `info`, charts, `--syn-*`, AA `destructive-foreground` |
| `parchment` | `parchment` | Verbatim oklch tokens + pelen `surface`, `info`, charts, `--syn-*` |
| `obsidian` | `obsidian` | Verbatim oklch tokens + pelen `surface`, `info`, charts, `--syn-*`, AA `destructive-foreground` |

**Decision:** All 5 Art Attack themes already exist as pelen's 5 editorial themes. **Add zero new built-in themes** and keep theme count copy at 18.

### 6. Documentation, TSDoc, Skills, Site & Demo

- **Full TSDoc**: Every new or modified exported type, interface, option field (`@default`), and function/factory includes complete TSDoc (summary, `@param`, `@returns`, `@throws`, and compiling `@example` on functions/factories) to stay compliant with issue #83's coverage gate.
- **`GLOSSARY.md`**: Update `Chat Event` to include `custom`; add `Custom Part` and `Chat Renderer Registry`.
- **ADR**: Add `docs/adr/0019-custom-chat-parts-and-renderer-registry.md` (using reserved number `0019` per sibling DX coordination).
- **Skills**: Update `skills/pelen-chat/SKILL.md`, `skills/pelen-ui/SKILL.md`, and `skills/pelen/SKILL.md`, then regenerate `src/skills/data.ts` via `npm run skills:write`.
- **Docs**: Update `README.md`, `site/content/chat.md`, and `site/content/components.md` documenting custom parts, live in-place updates, `toolCustomResult`, `onTurnStart`, `renderers`/`toolRenderers`/`renderMedia`, and the reactive `part.data` getter pattern.
- **Demo**: Add an interactive custom-part example in `demo/` (deterministic server tool emitting a proposal card via `toolCustomResult` + action button triggering a second turn that streams multi-step live updates to a single job card via `emitCustomPart` + persists final state across reload).

## Data Flow & Error Handling

1. **Tool-returned card**: Tool returns `toolCustomResult(data, [card], summary)` -> Tool Loop runs tool result guardrails -> validates each card via `parseCustomPart` -> emits `{ type: "custom", part }` -> SSE or tRPC streams to client -> `reduceChat` upserts part -> Solid signal updates -> registered renderer displays card.
2. **Live host/tool progress update**: Host (`onTurnStart`) or executing tool (`options.emitCustomPart`) emits `{ type: "custom", id: "job-1", kind: "art-attack.job", data: { step: 2, pct: 50 } }` -> server validates & emits -> `reduceChat` replaces `data` in slot `"job-1"` -> Solid reactive getter updates rendered card in place without unmounting or losing focus/local state -> on turn close, final snapshot persists in `displayParts` on the first assistant row -> session reload renders final state in exact original slot.
3. **Invalid/malformed data**:
   - `parseChatEvent` / SSE drops invalid custom events (returns `null`).
   - `encodeSSE` throws a fixed `TypeError` without leaking payload contents.
   - `ChatEventSchema` / `StoredChatMessageSchema` reject invalid custom parts.
   - `reduceChat` ignores invalid/late/conflicting/over-limit custom events and returns state unchanged.
   - Server `emitCustomPart` returns `false` on invalid payload, kind mismatch, limit exceeded, closed turn, abort, or deleted session; invalid parts inside `toolCustomResult` are skipped without breaking the model-facing tool result.
   - Error sanitization stays intact: no raw provider bodies or payload contents are leaked.

## Testing Strategy (TDD)

1. **`@pelen/kit/chat` tests**: `parseCustomPart` / `isCustomPart` / `isChatEvent` / `parseChatEvent` / `encodeSSE` / `reduceChat` covering valid round trips, unknown kinds, UTF-8 byte boundary (64 KiB), depth (16), node count (4,096), dangerous keys (`__proto__`, `constructor`, `prototype`), inherited properties, getters/accessors, sparse arrays, cycles, class instances, immutability, in-place replacement across intervening text/tool/media, kind conflicts, late events, cross-message ID reuse, and the 64-ID limit.
2. **`@pelen/kit/rpc` tests**: `CustomPartSchema`, `ChatEventSchema`, `StoredChatMessageSchema` parity (compile-time + runtime), `trpcChatTransport` live `custom` event passthrough, session reload with `displayParts`, backward compatibility with legacy rows without `displayParts`, and invalid payload rejection.
3. **`@pelen/kit/chat/server` tests**: `toolCustomResult` from plain `ChatTool` and `defineTool`, composition with `toolMediaResult` (summary precedence), tool result guardrail blocking returned parts, live `emitCustomPart` during tool execution and from `onTurnStart`, cleanup invocation & error safety, closed/aborted/deleted-session gating, custom-only turns, multi-tool-round reload ordering, display-only rows excluded from LLM prompt history, and `memorySessionStore` deep-clone isolation.
4. **`@pelen/kit/ui` tests**: `ChatPanel`, `ChatThread`, `ChatMessage`, and `ChatSidebar` (context inheritance + descendant override), interactive DOM identity test (focus input, mutate local state, stream multiple same-ID updates + neighboring deltas -> assert `isSameNode`, preserved focus, preserved local state, fresh content, single mount), `ctx.send` (including streaming gate) & `ctx.act` routing with `sessionId`/`messageId`, `toolRenderers` (inline even when `showToolDetails=false`, reactive status updates), `renderMedia` override + `null`/`undefined` fallback, unknown kind accessible fallback, and throwing renderer isolation via `<ErrorBoundary>`.
5. **Boundaries, snapshots & package checks**: `tests/boundaries.test.ts` (zero new forbidden imports, zero `node:*`), updated public API snapshots (`tests/public-api.test.ts`, `tests/ui/public-api.test.tsx`), `npm run typecheck`, `npm run lint`, `npm run test`, `npm run verify:package`, `npm run site:build`, and `demo` build/typecheck.

## Assumptions (Auto-Approved)

1. **Active-turn scope for live updates**: `emitCustomPart` streams updates while a turn is open. Background job updates after a turn closes remain app-managed outside the chat turn stream.
2. **Host authority**: Protocol enforces structural/size safety; host apps own semantic authorization for `onAction` callbacks and custom renderer behavior.
3. **Kind segment syntax**: Namespaced lowercase segments allowing letters, digits, hyphens, and underscores after a leading lowercase letter (`/^[a-z][a-z0-9_-]*(?:\.[a-z][a-z0-9_-]*)+$/`), accommodating both kebab-case (`art-attack.hunt-proposal`) and snake_case (`telos.job_badge`).
4. **Backward compatibility**: Turns without Custom Parts omit `displayParts` on `StoredChatMessage`, keeping existing storage records and tests unchanged.
5. **No new themes**: All 5 Art Attack themes already match pelen's 5 editorial themes verbatim.

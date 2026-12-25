# Chat Session Actions Menu, Rename, and Extensible Custom Actions Design

**Status:** auto-approve: true ("Oneshot this with my full approval. No more questions")
**Date:** 2026-12-25
**Branch:** `feat/chat-session-actions-menu`
**Risk Tier:** `T2` (standard)

## 1. Purpose and Scope

Replace the direct hover trash-bin icon on `ChatSessionList` session cards with a three-dot actions menu (`IconMoreVertical`) that reveals on hover (and keyboard focus / open menu / touch devices), while preserving the PR #352 delete confirmation and bulk-delete (`onBulkDelete`) UX. Clicking the three-dot button opens a `DropdownMenu` with:

1. **Rename** (built-in, end-to-end across `@pelen/kit/chat`, `@pelen/kit/chat/server`, `@pelen/kit/server`, `@pelen/kit/rpc/server`, `@pelen/kit/ui`, and `demo/`).
2. **Custom consumer-defined actions** (`sessionActions` prop on `ChatSessionList`) so applications can add options such as "Learn from chat" or "Export as Markdown" with their own `onSelect` handler.
3. **Delete** (built-in, preserving the PR #352 inline confirmation overlay and bulk-delete selection mode).

## 2. Assumptions (auto-approved)

- A session rename does **not** mutate `updatedAt`, list order, or LRU eviction order.
- Session titles are whitespace-collapsed (including control characters), trimmed, and must be 1 to 200 UTF-16 code units. Empty or overlong titles are rejected with 400 (never silently truncated). The existing RPC `ChatSessionSummarySchema` continues to allow up to 500 characters for stored/derived summaries.
- Clearing a custom title back to the message-derived title is out of scope.
- Renaming a session during an active streaming turn is allowed and requires no lock.
- When only `onDelete` is provided (no `onRename` and no `sessionActions`), the session card still renders the three-dot menu trigger containing only the Delete item.
- Existing custom `ChatSessionStore` implementations remain source-compatible (`rename` is optional on `ChatSessionStore<Ctx>`).
- Bulk deletion preserves the existing `onBulkDelete` prop and selection-mode UX unchanged.

## 3. Architectural Approaches Considered

| Dimension | Approach A: Optional store seam, inline card rename, data-driven `sessionActions` (**Chosen**) | Approach B: Required `rename`, modal Dialog, `renderMenu` slot | Approach C: Generic `update(patch)`, inline rename, JSX children slot |
| --- | --- | --- | --- |
| Store seam | Optional `rename?()` on `ChatSessionStore`; returns `501` when absent | Breaking change for every custom store | Speculative generic patch surface with vague validation |
| Rename UX | Inline `<form>` inside the session card (matches PR #352 confirm UX) | Heavy modal overlay over a narrow sidebar | Same as A |
| Custom menu items | `sessionActions?: (session) => readonly ChatSessionAction[]` | Consumer can break ordering, separator, keyboard a11y, focus | Same problem as B |
| Maintenance | Minimal, composable, strictly typed | High breaking blast radius | Oversized API |

**Decision (auto-approved):** Approach A. It is strictly additive for custom stores, keeps sidebar interactions lightweight and consistent with PR #352, and preserves menu ordering, separator logic, focus handoff, and accessibility inside `@pelen/kit/ui`.

## 4. Detailed Design

### 4.1 Shared Title Normalizer (`src/chat/session-title.ts`)

Add an internal leaf module `src/chat/session-title.ts` (not re-exported from the `@pelen/kit/chat` barrel, usable by `chat/server`, `rpc`, and `ui` without violating import boundaries):

```ts
export const MAX_CHAT_SESSION_TITLE_CHARS = 200;

/**
 * Collapses ASCII control characters and whitespace runs to single spaces,
 * trims leading/trailing whitespace, and returns null if empty or longer than
 * MAX_CHAT_SESSION_TITLE_CHARS UTF-16 code units.
 */
export function normalizeChatSessionTitle(value: string): string | null;
```

### 4.2 Store, Engine, HTTP Handler, Server Feature, and RPC

1. **`ChatSessionStore<Ctx>` (`src/chat/server/types.ts`)**
   - Add optional method:
     ```ts
     /**
      * Sets an explicit title for a session. Returns `false` if the session
      * does not exist or is not visible to `ctx`. Must not change `updatedAt`
      * or list order. Later appends and truncates preserve the explicit title.
      * Optional: stores without `rename` cause rename endpoints to respond 501.
      */
     rename?(ctx: Ctx, id: string, title: string): Promise<boolean>;
     ```
2. **`memorySessionStore` (`src/chat/server/stores/memory.ts`)**
   - Implement `rename(ctx, id, title)`: look up session by `id`, verify principal visibility, set `session.title = title`, return `true` (or `false` if missing/foreign). Do **not** call `touch()` so `updatedAt`, list order, and eviction order stay unchanged. `testSessionStore` in `src/testing/stores.ts` delegates to `memorySessionStore` and inherits `rename` automatically.
3. **`ChatEngine` (`src/chat/server/chat-engine.ts`)**
   - Widen `ChatEngineErrorCode` with `"unsupported"` and HTTP status `501`.
   - Add `renameSession(ctx: Ctx, id: string, title: string): Promise<boolean>` to `ChatEngine<Ctx>`:
     - Validate `id` and normalize `title` with `normalizeChatSessionTitle`; throw `ChatEngineError("invalid_request", ..., 400)` if invalid.
     - If `!sessionStore.rename`, throw `ChatEngineError("unsupported", "Session renaming is not supported by the configured store.", 501)`.
     - Call `sessionStore.rename(ctx, id, normalized)` and return its boolean result.
4. **`createChatSessionsHandler` (`src/chat/server/sessions-handler.ts`)**
   - Support `PATCH /:id` with JSON body `{ "title": string }`.
   - Authorize before reading the request body.
   - Enforce `Content-Type: application/json` (`415`), bounded body size of 8 KiB (`413`), valid JSON object with string `title` passing `normalizeChatSessionTitle` (`400`), unknown or foreign session (`404`, identical to avoid leaking existence), unsupported store (`501`), method mismatch (`405` with `Allow: GET, PATCH, DELETE`), and sanitized `500` forwarded to `onError`.
   - On success, return `200` with `{ renamed: true }`.
   - In engine mode, map `ChatEngineError` by status (`400`, `401`, `404`, `501`, etc.) before the generic `500` catch.
   - Keep wire error code `"bad_request"` for 4xx/501 responses to avoid a chat protocol break. Update CSRF TSDoc notes to include `PATCH`.
5. **`chatFeature` (`src/server/features/chat.ts`)**
   - Add `"PATCH"` to the `/chat/sessions/:id` route `methods` (`["GET", "PATCH", "DELETE"]`).
   - `InternalRoute.contentTypes` is already checked only for `POST`/`PUT`/`PATCH` (`BODY_METHODS`), and `OriginGuard` already classifies `PATCH` as unsafe. Update TSDoc on `sessions`.
6. **`createChatTrpcRouter` (`src/rpc/server/routers/chat.ts`)**
   - Add `renameSession` mutation accepting `{ id: z.string().min(1), title: z.string().refine((v) => normalizeChatSessionTitle(v) !== null, "Title must be 1-200 characters") }` and returning `{ renamed: boolean }`.
   - Map `ChatEngineError` via `mapChatEngineError`, adding `501` / `"unsupported"` -> tRPC `"NOT_IMPLEMENTED"`.

### 4.3 UI Layer (`src/ui/primitives/dropdown-menu.tsx`, `src/ui/chat/chat-session-list.tsx`, `src/ui/index.ts`)

1. **`DropdownMenuContentProps` (`src/ui/primitives/dropdown-menu.tsx`)**
   - Add typed, TSDoc-documented `onCloseAutoFocus?: (event: Event) => void` (already forwarded to Kobalte via rest props).
2. **`ChatSessionAction` and `ChatSessionListProps` (`src/ui/chat/chat-session-list.tsx`, re-exported from `src/ui/index.ts`)**
   ```ts
   /** Consumer-defined action item rendered inside a session card's actions menu. */
   export interface ChatSessionAction {
     /** Stable identifier unique within the menu. */
     id: string;
     /** Visible menu item label. */
     label: string;
     /** Factory returning an optional leading icon element. */
     icon?: () => JSX.Element;
     /** Disables the menu item when true. @default false */
     disabled?: boolean;
     /** Styles the menu item as destructive when true. @default false */
     destructive?: boolean;
     /** Invoked with the current session summary when selected. */
     onSelect: (session: ChatSessionSummary) => void;
   }
   ```
   Add to `ChatSessionListProps`:
   - `onRename?: (id: string, title: string) => void | Promise<void>;`
   - `sessionActions?: (session: ChatSessionSummary) => readonly ChatSessionAction[];`
   Preserve `onBulkDelete`, `onDelete`, `confirmDelete`, `dateFormat`, `collapsible`, etc. unchanged.
3. **Stable Row Identity**
   - Key `<For each={sessionIds()}>` by session ID string and look up the latest `ChatSessionSummary` from a memoized `Map<string, ChatSessionSummary>` (falling back to previous value during disposal). This ensures background refetches do not recreate DOM nodes or discard an in-progress rename draft.
4. **Menu Trigger & Hover/Focus/Touch Visibility**
   - Render the trigger button (`data-slot="session-menu"`, `aria-label="Actions for ${title}"`) with `IconMoreVertical` only when at least one menu item is available (Rename, at least one custom action, or Delete) and not in bulk selection mode.
   - Reveal on `group-hover`, `group-has-[:focus-visible]`, and `group-data-[menu-open=true]` on hover-capable pointers (`[@media(hover:hover)]`); always visible on touch / coarse pointers with a 32 px target (24 px on fine pointers).
   - Menu ordering:
     1. **Rename** (when `onRename` is set), with an inline pencil SVG icon.
     2. **Custom actions** from `sessionActions(session)` in order.
     3. **Separator** (only when at least one item precedes Delete and `onDelete` is set).
     4. **Delete** (when `onDelete` is set), destructive styling with trash icon.
5. **Focus Handoff (`onCloseAutoFocus`)**
   - Store a per-interaction `afterClose` callback cleared when any menu opens.
   - Selecting **Rename** sets `afterClose` to open inline rename mode and focus+select the rename input.
   - Selecting **Delete** (with `confirmDelete` true) sets `afterClose` to open `pendingDeleteId` and focus `session-delete-cancel`; when `confirmDelete` is false, `onDelete(id)` runs immediately.
   - `DropdownMenuContent`'s `onCloseAutoFocus` calls `e.preventDefault()` and runs `afterClose()` so Kobalte's 120 ms exit animation does not steal focus back to the trigger.
   - Guard `onOpenChange` so row A closing late cannot clear row B's `openMenuId`.
   - Escape inside the menu or inline rename uses native `on:keydown` stopPropagation so an enclosing `ChatSidebar` stays open.
6. **Inline Rename UX**
   - Replaces the card's select button with `<form data-slot="session-rename">` (`li` gets `data-renaming="true"`).
   - Row 1: `<input>` (`aria-label="Rename ${title}"`, `maxlength={200}`, prefilled, focused and selected), Save button, Cancel button.
   - Row 2: metadata line normally, or `role="alert"` error text ("Could not rename. Try again.") on failure so card height stays stable.
   - Enter / Save normalizes the draft; unchanged value closes without calling `onRename`; empty value disables Save; Escape (when not IME composing) or Cancel discards and returns focus to `session-menu`; blur leaves editor open; while saving, sets `aria-busy`, makes input `readOnly` (preserving focus), disables Save, keeps Cancel available; uses a request token so a late promise settlement after cancel is ignored; on resolve, closes editor and returns focus to `session-menu` if focus is still inside the row; on rejection/throw, stays open with `aria-invalid="true"` and sanitized alert copy.
7. **State Reset**
   - Consolidate row state resets (`openMenuId`, `pendingDeleteId`, `renamingId`, draft/saving/error) into `clearRowState()`, called on session select, New chat, entering bulk selection mode, collapsing sidebar, and removal of the active row's session.

### 4.4 Demo App (`demo/server/db/pelen-stores.ts`, `demo/src/views/ChatView.tsx`)

- **`createSqliteChatSessionStore` (`demo/server/db/pelen-stores.ts`)**: implement `rename(ctx, id, title)` applying optional `redactor.redact(title)` and executing `UPDATE chat_sessions SET title = ? WHERE id = ? AND principal = ?`, returning `changes > 0` without modifying `updated_at`. No schema migration needed (`chat_sessions.title` is already nullable and preferred by `list`).
- **`demo/src/views/ChatView.tsx`**:
  - Wire `onRename` to `trpc.chat.renameSession.mutate({ id, title })` via `attempt(...)`, showing a warning toast if `{ renamed: false }`, refetching sessions, and throwing on failure so the inline editor stays open with error feedback.
  - Wire `sessionActions` with a real, offline-verifiable custom action: **"Export as Markdown"** (using `IconDownload`), which fetches the session via `trpc.chat.getSession.query({ id })`, formats messages into Markdown, and triggers a `.md` file download.
  - Change `loading` prop from `sessions.loading || selecting()` to `sessions.state === "pending" || selecting()` so background refetches keep the list mounted and preserve inline rename state.
  - Keep `onDelete` and `onBulkDelete` intact.

### 4.5 Docs, Site, Skills, and Glossary

- `site/content/components.json`: update `ChatSessionList` description and usage example with `onRename` and `sessionActions`.
- `site/src/registry/previews.tsx`: update `Sessions` preview to support interactive rename and a `"Learn from chat"` custom action writing to a local `role="status"` message.
- `site/content/chat.md`: document `PATCH /chat/sessions/:id`, title limits, `501` when store omits `rename`, and optional `ChatSessionStore.rename`.
- `skills/pelen-ui/SKILL.md` and `skills/pelen-chat/SKILL.md`: document the new props, `ChatSessionAction`, `ChatSessionStore.rename`, and `PATCH /chat/sessions/:id`; regenerate `src/skills/data.ts`.
- `GLOSSARY.md`: update Chat Session Store / Handler entries to mention renaming and add a concise **Chat Session Action** entry.
- Update TSDoc on all modified public exports and update `tests/ui/__snapshots__/public-api.test.tsx.snap` for `ChatSessionAction`.

## 5. Testing and Verification Plan

- **Unit tests (failing-first):**
  - `normalizeChatSessionTitle` edge cases (whitespace, control chars, empty, 200 vs 201 UTF-16 units).
  - `memorySessionStore.rename` (success, foreign/missing principal, unchanged `updatedAt`/order, title preserved across `append`/`truncate`).
  - `ChatEngine.renameSession` and `createChatSessionsHandler` `PATCH /:id` (200, 400, 401, 404, 405, 413, 415, 500, 501; auth before body read; rename during active stream).
  - `chatFeature` PATCH routing and Origin Guard cross-origin rejection.
  - `createChatTrpcRouter` `renameSession` (`{ renamed: true/false }`, validation, `NOT_IMPLEMENTED` on 501).
  - `ChatSessionList` UI tests: menu trigger visibility/combinations, keyboard navigation, custom `sessionActions` callback, inline rename lifecycle (save/cancel/unchanged/empty/busy/error/IME/refetch stability), delete confirmation via menu, bulk delete unchanged, Escape inside menu/editor does not close `ChatSidebar`, axe accessibility checks.
- **Integration tests (V5):** SQLite `createSqliteChatSessionStore.rename` round trip, database reopen persistence, principal isolation, secret redaction, and upgrading/renaming an existing row with `NULL` title.
- **E2E tests (V2/V3/V4):** Update `tests/e2e/chat.e2e.ts` delete journey to open the three-dot menu -> Delete -> confirm; add rename + server restart persistence + Export as Markdown download check; keep bulk delete journey passing; capture V3 light/dark 1280/390 screenshots and V4 motion recordings (hover reveal and menu-to-rename/confirm handoff, normal + reduced motion).
- **Verification Matrix:** Run `npm run verify:plan` after commits and satisfy every selected row (`V0`, `V1`, `V2`, `V3`, `V4`, `V5`, `V6`, `V8` if selected, `V9`), publish V3/V4 media via `npm run verify:publish-media`, and pass `npm run verify:check`.

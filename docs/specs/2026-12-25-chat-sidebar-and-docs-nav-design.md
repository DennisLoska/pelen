# Design Spec: Chat Sidebar Polish, Collapsible Sidebar Navigation, and Docs Site Overhaul

auto-approve: true ("full auto mode End to end, get it merged and then deployed as well")

**Date:** 2026-12-25
**Branch:** `feat/chat-sidebar-and-docs-nav`
**Risk Tier:** T2 (standard)

---

## 1. Purpose & Success Criteria

Improve two user-facing areas across `@pelen/kit/ui`, `demo/`, and `site/` (`pelen.dev`):

1. **Chat sidebar & zero default prompt starters**:
   - In `ChatSessionList`, make each conversation item a cohesive card where the session info and the delete/trash (and inline delete confirmation) controls live inside the same bordered/highlighted surface, never floating detached outside the card.
   - Guarantee that `@pelen/kit/ui` and the demo app never expose hardcoded default prompt starters to end users out of the box. Remove the hardcoded "Prompt starters" section and redundant outer "New Chat" button from `demo/src/views/ChatView.tsx`, let `ChatSessionList` fill the full height of the sidebar cleanly, and remove `DEFAULT_COPILOT_SUGGESTIONS` from `EvalLab` so `ChatPanel.suggestions` and `EvalLab.copilotSuggestions` remain strictly opt-in (`undefined` by default).
2. **Collapsible/expandable sidebar navigation primitive & `SidebarNav` support**:
   - Add a reusable accessible `Collapsible` primitive (`Collapsible`, `CollapsibleTrigger`, `CollapsibleContent`) in `@pelen/kit/ui` backed by `@kobalte/core/collapsible`.
   - Extend `SidebarNav` (`NavSection` and `NavItem`) to support collapsible sections and nested expandable submenu items, automatically inherited by `AppShell` on both desktop and mobile drawer.
3. **Documentation site (`site/`) sidebar & single-row footer**:
   - Reorganize the docs sidebar into 3 collapsible top-level sections: `Docs` (expanded by default), `Components` (collapsed by default, containing `Browse all` plus the 7 component categories as nested collapsible items, each collapsed by default), and `API Reference` at the very bottom (collapsed by default).
   - Auto-expand whichever section and category submenu contains the active `currentPath` on initial load and route transitions, while still letting users freely collapse or expand any section.
   - Place the theme switcher button, `GitHub` link, and `llms.txt` link on one horizontal row in the desktop sidebar footer while preserving clean vertical stacking for the inline theme picker in the mobile drawer.

---

## 2. Approaches Considered & Decisions (auto-approved)

### Area A: Chat Sidebar Card Polish & Prompt Starters

- **A1 (Chosen): Card-container `<li>` in `ChatSessionList` + full-height `ChatView` sidebar + zero default prompt starters across `@pelen/kit/ui` and `demo/`.**
  Move card border, fill, active highlight, hover fill, confirming-delete tint, and focus-ring onto the `<li>` wrapper while keeping the select `<button>` and trailing delete/confirm `<IconButton>` controls as non-nested siblings inside `<li>`. Remove the hardcoded `starters` array, `"Prompt starters"` section, and redundant outer `"New Chat"` button from `demo/src/views/ChatView.tsx` so `ChatSessionList` owns the full-height sidebar. Delete `DEFAULT_COPILOT_SUGGESTIONS` from `src/ui/eval/eval-lab.tsx` while keeping `suggestions?: string[]` and `copilotSuggestions?: string[]` strictly opt-in (`undefined` by default).
  - *Trade-offs:* Fixes the detached trash icon at the library primitive level for every consumer and demo, maintains valid accessible HTML (zero nested buttons), avoids breaking public API removals, and guarantees zero default prompt starters anywhere in `@pelen/kit/ui` or `demo/`.
- **A2 (Rejected): Absolutely position trash/confirm icons over the `<button>`.**
  - *Why rejected:* Wastes right-side width when idle and collides with long session titles when two-step confirm (`Check` + `X`) widens the trailing action slot.
- **A3 (Rejected): Delete `suggestions` and `copilotSuggestions` props from `@pelen/kit/ui`.**
  - *Why rejected:* Unnecessary breaking API change when making them strictly opt-in (`undefined` by default) ensures zero prompt starters are exposed unless a consumer explicitly passes them.

### Area B: Collapsible Sidebar Navigation in `@pelen/kit/ui`

- **B1 (Chosen): New `Collapsible` primitive (`@kobalte/core/collapsible`) + collapsible `NavSection` and nested `NavItem.children` inside `SidebarNav`.**
  Add `src/ui/primitives/collapsible.tsx` exporting `Collapsible`, `CollapsibleTrigger`, `CollapsibleContent` (and their `*Props` types), and wire `SidebarNav` to support collapsible `NavSection`s and nested expandable `NavItem.children` using `Collapsible`. `AppShell` inherits full desktop and mobile drawer support through its existing `nav` prop.
  - *Trade-offs:* Deep-module design (one unified `nav` interface across `SidebarNav` and `AppShell`), reusable WAI-ARIA `Collapsible` primitive for consumers, 100% backward compatible with existing flat `NavItem[]` and static `NavSection[]`.
- **B2 (Rejected): Separate `SidebarNavGroup` component parallel to `SidebarNav`.**
  - *Why rejected:* Cannot be used via `AppShell`'s `nav` prop without duplicating shell slots and mobile drawer wiring.
- **B3 (Rejected): Hand-rolled `<details>` disclosure only inside `SidebarNav`.**
  - *Why rejected:* `<details>` cannot cleanly host split link + toggle rows, has inconsistent animation/focus ergonomics, and fails to ship a reusable collapsible primitive.

### Area C: Documentation Site (`site/`) Sidebar & Footer

- **C1 (Chosen): 3 collapsible top-level sections (`Docs` open, `Components` closed with 7 nested collapsible categories, `API Reference` closed at bottom) + responsive single-row desktop footer.**
  - *Trade-offs:* Gives visitors an immediate, scannable top-level overview on load, puts `API Reference` at the bottom as requested, exercises both collapsible sections and nested submenus on `pelen.dev`, and fits the desktop icon `ThemeSwitcher` + `GitHub` + `llms.txt` on one row without breaking mobile's inline radiogroup.
- **C2 (Rejected): 10 flat top-level collapsible sections (`Docs`, `Components`, 7 category sections, `API Reference`).**
  - *Why rejected:* Leaves 10 top-level headings in the sidebar and visually detaches `Browse all` from the 7 component categories.

---

## 3. Architecture & Public Interfaces (auto-approved)

### 3.1 `ChatSessionList` (`src/ui/chat/chat-session-list.tsx`)

`ChatSessionListProps` remains 100% backward compatible.

- **Header**: `flex h-12 shrink-0 items-center justify-between gap-2 border-b border-border px-3` to align cleanly with `ChatSidebar`'s `h-12` header. Clicking `"New chat"` clears `pendingDeleteId(null)` before invoking `props.onNew()`.
- **List container**: `<nav aria-label="Conversations" class="min-h-0 flex-1 overflow-y-auto p-2">` with `<ul class="flex flex-col gap-1.5">`. Loading skeletons use `h-14 w-full rounded-lg` inside `gap-1.5 p-2`.
- **Unified session card (`<li>`)**:
  - Carries `data-active={isActive() ? "true" : undefined}` and `data-confirming={isConfirming() ? "true" : undefined}`.
  - Card container classes: `group relative flex items-center gap-1 overflow-hidden rounded-lg border transition-colors border-border/60 bg-card text-foreground hover:border-border hover:bg-accent/60 hover:text-accent-foreground data-[active=true]:border-primary/40 data-[active=true]:bg-accent data-[active=true]:text-accent-foreground data-[active=true]:shadow-xs data-[confirming=true]:border-destructive/50 data-[confirming=true]:bg-destructive/10 has-[>[data-slot=session-select]:focus-visible]:ring-2 has-[>[data-slot=session-select]:focus-visible]:ring-ring`.
  - Active accent bar inside the card: `<span aria-hidden="true" class="pointer-events-none absolute inset-y-2 left-0 w-0.5 rounded-r bg-primary" />` when `isActive()`.
  - Primary select `<button type="button" data-slot="session-select">`: `flex min-w-0 flex-1 flex-col items-start gap-0.5 py-2.5 pl-3 text-left focus-visible:outline-none` (`pr-1` when `props.onDelete` is provided, `pr-3` otherwise). Clicking clears `pendingDeleteId(null)` and calls `props.onSelect(session.id)`. Title uses `w-full truncate text-sm font-medium leading-snug`; metadata row uses `flex w-full items-center gap-1.5 truncate text-xs text-muted-foreground` with a `·` separator before `<time>`.
  - Trailing action slot (`<div class="flex shrink-0 items-center pr-2">`, rendered when `props.onDelete` is provided):
    - Idle state: `IconButton` with `IconTrash`, preserving `[@media(hover:hover)]:opacity-0 transition-opacity hover:bg-destructive/10 hover:text-destructive group-hover:opacity-100 group-focus-within:opacity-100 focus-visible:opacity-100`.
    - Confirming state (`confirmDelete` + `pendingDeleteId() === session.id`): compact inline `Check` (destructive) and `X` (ghost) `IconButton` pair inside the same card with `Escape` key handler (`e.stopPropagation(); setPendingDeleteId(null)`).

### 3.2 Zero Default Prompt Starters (`src/ui/eval/eval-lab.tsx`, `src/ui/chat/chat-panel.tsx`, `demo/src/views/ChatView.tsx`)

- **`src/ui/eval/eval-lab.tsx`**: Remove `DEFAULT_COPILOT_SUGGESTIONS`. Pass `suggestions={props.copilotSuggestions}` to `<ChatPanel>` (so omitting `copilotSuggestions` renders zero suggestion chips). Document `copilotSuggestions?: string[]` with `@default undefined` (opt-in only). Retain user-initiated contextual actions (`buildDatasetCurationPrompt` and `buildFailureDiagnosisPrompt`).
- **`src/ui/chat/chat-panel.tsx`**: Keep `suggestions?: string[]` strictly opt-in (`@default undefined`, zero starters rendered unless explicitly passed).
- **`demo/src/views/ChatView.tsx`**:
  - Remove the `starters` array, `"Prompt starters"` heading/button list, and unused `For` import.
  - Remove the redundant desktop outer `"New Chat"` button above `ChatSessionList` (`ChatSessionList` already provides `"Chats"` + `+` New chat button in its header).
  - Rename the mobile toggle button from `"History & starters"` to `"History"` (when closed) / `"Back to chat"` (when open).
  - Let `<ChatSessionList class="min-h-0 flex-1" ... />` fill the full height of `<aside class="min-h-0 w-full flex-1 flex-col border-r border-border bg-card/40 xl:flex xl:w-72 xl:flex-none">`.
  - Update the empty state subtitle to `"Ask a question or describe a task below."`.

### 3.3 New Primitive: `Collapsible` (`src/ui/primitives/collapsible.tsx`)

Exported from `src/ui/index.ts`: `Collapsible`, `CollapsibleTrigger`, `CollapsibleContent`, `CollapsibleProps`, `CollapsibleTriggerProps`, `CollapsibleContentProps`.

- Backed by `@kobalte/core/collapsible` (`Collapsible as KobalteCollapsible`).
- `CollapsibleProps`: `open?: boolean`, `defaultOpen?: boolean` (`@default false`), `onOpenChange?: (open: boolean) => void`, `disabled?: boolean` (`@default false`), `forceMount?: boolean` (`@default false`), `class?: string`, `children?: JSX.Element`.
- `CollapsibleTriggerProps`: extends `JSX.ButtonHTMLAttributes<HTMLButtonElement>` with `class?: string`, `children?: JSX.Element`. Merges focus-visible ring classes (`focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring`).
- `CollapsibleContentProps`: extends `JSX.HTMLAttributes<HTMLDivElement>` with `class?: string`, `children?: JSX.Element`. Merges `overflow-hidden`. Unmounts closed content by default unless `forceMount` is `true`, keeping hidden sidebar links out of keyboard tab order.
- Full TSDoc with compiling `@example` on all exported symbols per `docs/tsdoc-style.md`.

### 3.4 Enhanced `SidebarNav` (`src/ui/shell/sidebar-nav.tsx`)

Extend existing types (100% backward compatible):

- `NavItem`:
  - `id?: string` (stable expansion state key fallback; defaults to `href ?? label`)
  - `href?: string` (optional when `children` are provided)
  - `label: string`
  - `icon?: Component<IconProps>`
  - `badge?: JSX.Element`
  - `match?: "exact" | "prefix"` (`@default "prefix"`)
  - `children?: NavItem[]` (nested expandable submenu items)
  - `defaultOpen?: boolean` (`@default false`)
- `NavSection`:
  - `id?: string` (stable expansion state key fallback; defaults to `title ?? index`)
  - `title?: string`
  - `collapsible?: boolean` (`@default false`; only applies when `title` is provided)
  - `defaultOpen?: boolean` (`@default true`)
  - `items: NavItem[]`
- `isNavItemActive(item, currentPath)`: returns `false` when `!item.href`; otherwise unchanged exact/segment-prefix matching.
- **Expansion state machine**:
  - Signal `openOverrides: Record<string, boolean>` stores explicit user toggles and route-triggered auto-expansions.
  - Scoped keys: `section:${section.id ?? section.title ?? sectionIndex}` for sections; `${parentKey}/item:${item.id ?? item.href ?? item.label}:${itemIndex}` for nested items.
  - Effective state: `override !== undefined ? override : defaultOpen || hasActiveDescendant`.
  - Manual toggle updates only that key in `openOverrides` (users may collapse even an active section).
  - Route change effect (`createEffect(on(() => local.currentPath, ..., { defer: true }))`) finds all ancestor section/item keys containing an active route for the new path and sets those keys to `true` in `openOverrides`, leaving unrelated user-toggled sections untouched.
- **Visual & accessibility rules**:
  - Static `NavSection` (`!section.collapsible || !section.title`): renders identical markup to before.
  - Collapsible `NavSection`: `<Collapsible>` with `<CollapsibleTrigger>` styled as the section heading (`flex w-full items-center justify-between gap-2 rounded-md px-3 text-xs font-semibold uppercase tracking-wider text-muted-foreground transition-colors hover:bg-accent/60 hover:text-foreground`, `h-8` desktop / `min-h-10` mobile) with rotating `<IconChevronRight size={14} class={cn("shrink-0 transition-transform duration-150 motion-reduce:transition-none", isOpen() && "rotate-90")} />` and a subtle `size-1.5 rounded-full bg-primary` dot when collapsed with an active descendant.
  - Expandable `NavItem` without `href`: `<CollapsibleTrigger>` styled like a nav item (`h-9` desktop / `min-h-11` mobile) with optional icon, truncated label, collapsed-active dot, optional badge, and rotating chevron; children render in `<ul class="mt-0.5 ml-3 flex flex-col gap-0.5 border-l border-border/60 pl-2">`.
  - Expandable `NavItem` with `href`: non-nested flex row with sibling `<Link>` (`flex-1 min-w-0`) and sibling `<CollapsibleTrigger aria-label={`Toggle ${item.label}`}>`.
  - Mobile drawer safety: toggling a collapsible trigger never calls `local.onNavigate?.()`; only activating a navigation link calls `local.onNavigate?.()`.

### 3.5 Documentation Site (`site/src/app.tsx`)

- **Sidebar `nav` sections**:
  1. `Docs` (`id: "docs"`, `collapsible: true`, `defaultOpen: true`) - Overview and all 13 guide pages.
  2. `Components` (`id: "components"`, `collapsible: true`, `defaultOpen: false`) - `Browse all` (`/components`) plus the 7 `CATEGORIES` as nested expandable items (`id: "category-" + category.id`, `label: category.label`, `defaultOpen: false`, `children: [...]`).
  3. `API Reference` (`id: "api"`, `collapsible: true`, `defaultOpen: false`) - at the very bottom (`Overview` `/api` plus all `apiRoutePages`).
- **Sidebar footer**:
  ```tsx
  footer={
    <div class="flex flex-col gap-2 md:flex-row md:items-center md:justify-between">
      <ThemeSwitcher align="start" />
      <div class="flex items-center gap-3 px-2 text-xs text-muted-foreground md:px-1">
        <a href={GITHUB_URL} target="_blank" rel="noopener noreferrer" class="transition-colors hover:text-foreground">
          GitHub ↗
        </a>
        <a href={assetUrl("llms.txt")} rel="external" class="transition-colors hover:text-foreground">
          llms.txt ↗
        </a>
      </div>
    </div>
  }
  ```
  On desktop (`>= 48rem`), `ThemeSwitcher` renders as a 36px popover icon button aligned on the same horizontal row as `GitHub ↗` and `llms.txt ↗`. On mobile (`< 48rem`), `AppShell`'s drawer switches `ThemeSwitcher` to `"inline"` mode and `flex-col gap-2` stacks the theme list cleanly above the links.

---

## 4. Docs Sync, Package Exports & Verification Matrix

- `src/ui/index.ts`: export `Collapsible`, `CollapsibleTrigger`, `CollapsibleContent`, and their `*Props` types.
- `site/content/components.json`: add `"collapsible"` entry under `"primitives"`; update `"sidebar-nav"` and `"chat-session-list"` descriptions/usage.
- `site/src/registry/previews.tsx`: add interactive `"collapsible"` preview and showcase collapsible sections/submenus in `"sidebar-nav"`.
- `skills/pelen-ui/SKILL.md`: document `Collapsible` and collapsible `SidebarNav`; regenerate `src/skills/data.ts` via `npm run build`.
- `tests/ui/public-api.test.tsx`: update public API snapshot for `Collapsible*` exports.
- `tests/site/site-docs.test.ts`: add `"collapsible"` to `slugs` and assert docs nav order (`Docs` open, `Components` closed with nested categories, `API Reference` last and closed).
- `scripts/lib/verification-matrix.mjs`: `src/ui/primitives/collapsible.tsx` is imported by `SidebarNav` -> `AppShell` -> `demo/src/app.tsx`, so it is covered by the existing `shared UI` rule (verify with `npx vitest run tests/scripts/verification-reach.test.ts`).

---

## 5. Testing & Verification Strategy

1. **Unit tests (`tests/ui/`) via TDD**:
   - `tests/ui/collapsible.test.tsx`: uncontrolled/controlled open state, `disabled`, `forceMount`, ARIA attributes, Enter/Space toggle, `vitest-axe`.
   - `tests/ui/sidebar-nav.test.tsx`: static compatibility, collapsible `NavSection`, nested `NavItem.children` (both group-only and split link+toggle), route-aware auto-expand on mount and `currentPath` change, manual collapse of active section with dot indicator, `onNavigate` isolation, `isNavItemActive` with undefined `href`, `vitest-axe`.
   - `tests/ui/chat-session-list.test.tsx`: unified card `<li>` (`data-active`, `data-confirming`), non-nested sibling select/delete/confirm controls, Escape/select/new-chat cancel confirmation, preserved touch-visibility classes and `vitest-axe`.
   - `tests/ui/eval-lab.test.tsx`: zero default suggestion chips when `copilotSuggestions` is omitted; opt-in `copilotSuggestions` renders chips; contextual curation/diagnosis still works.
   - `tests/ui/public-api.test.tsx`: snapshot updated for `Collapsible*`.
2. **Site & skills checks (V6)**:
   - `npx vitest run tests/site tests/skills`, `npm run site:build`, `npm run guard:bundle -- --bundle site/dist`, plus Playwright visual inspection of built docs pages (desktop 1280px & mobile 390px, light & dark).
3. **Demo E2E & visual checks (V2, V3)**:
   - Update `tests/e2e/chat.e2e.ts` to assert zero `"Prompt starters"` in the chat sidebar and test session card delete/confirm flow.
   - Run `npm run verify:plan`, then `npm run verify:demo -- --surface <planned surfaces> --shots --before`, inspect all screenshots, and publish via `npm run verify:publish-media`.
4. **Repo gates (V0, V1, V8, V9)**:
   - `npm run guard`, `npm run lint`, `npm run typecheck`, `npm run test`, `npm run build && npm run docs:check`, `npm run docs:coverage`, `npm run verify:package`, `npm run verify:check`.

---

## 6. Assumptions

1. Keeping `ChatPanelProps.suggestions` and `EvalLabProps.copilotSuggestions` strictly opt-in (`undefined` by default) while removing `DEFAULT_COPILOT_SUGGESTIONS` and `demo/src/views/ChatView.tsx`'s `starters` satisfies the requirement that end users never see unwanted default prompt starters without introducing a breaking API removal.
2. Nesting the 7 component categories inside a single collapsible `Components` section (all collapsed by default, with `Docs` expanded by default and `API Reference` collapsed at the very bottom) provides the cleanest overview.
3. Single-row footer layout applies on desktop (`md:flex-row md:items-center md:justify-between`) while stacking cleanly on mobile (`flex-col gap-2`) where `AppShell` switches `ThemeSwitcher` to inline radiogroup mode.

# Chat Sidebar Polish and Collapsible Docs Navigation Implementation Plan

> **For agentic workers:** REQUIRED SKILL: invoke the dispatch skill via the skill tool to implement this plan task-by-task. Execution is subagent-driven only: never execute inline. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Unify each conversation item and its delete/confirm controls into a single cohesive card in `ChatSessionList`, eliminate all default prompt starters from `@pelen/kit/ui` and `demo/`, introduce an accessible `Collapsible` primitive and collapsible/nested `SidebarNav` support in `@pelen/kit/ui`, and reorganize the `site/` docs sidebar into 3 collapsible sections (`Docs`, `Components` with 7 nested categories, `API Reference` at bottom) with a single-row desktop footer.

**Auto-approved:** auto-approve: true

**Architecture:** Extend `@pelen/kit/ui` primitives and shell navigation in a backward-compatible, deep-module way: `ChatSessionList` moves card styling onto `<li>` with non-nested sibling select and action buttons; `EvalLab` and `ChatPanel` keep prompt suggestions strictly opt-in (`undefined` by default) while `demo/src/views/ChatView.tsx` lets `ChatSessionList` fill the full-height sidebar; a new `@kobalte/core/collapsible`-backed `Collapsible` primitive powers collapsible `NavSection`s and nested `NavItem.children` inside `SidebarNav` (automatically inherited by `AppShell` on desktop and mobile); and `site/src/app.tsx` dogfoods the public `@pelen/kit/ui` API with synchronized catalog, previews, skills, and tests.

**Tech Stack:** TypeScript, SolidJS 1.9, @kobalte/core, Tailwind v4, Vitest, Playwright

---

## Task 1: `ChatSessionList` Card-Integrated Delete/Confirm UI Polish

**Behavior to test:** Yes.

**Files:**
- Modify: `src/ui/chat/chat-session-list.tsx`
- Modify: `tests/ui/chat-session-list.test.tsx`

- [ ] **Step 1: Write failing tests for unified session card, `data-active`/`data-confirming`, and Escape/select/new-chat cancel**

Add two tests at the end of the `describe` block in `tests/ui/chat-session-list.test.tsx` (preserving all 6 existing tests, including the touch-visible delete classes assertion):

```tsx
  it("renders each session inside a unified card <li> with non-nested select and delete controls and an h-12 header", () => {
    const { container } = render(() => (
      <ChatSessionList
        sessions={SESSIONS}
        activeId="s1"
        onSelect={() => {}}
        onNew={() => {}}
        onDelete={() => {}}
      />
    ));

    const header = screen.getByText("Chats").closest("div");
    expect(header?.className).toContain("h-12");

    const items = container.querySelectorAll("nav[aria-label='Conversations'] li");
    expect(items).toHaveLength(2);

    const activeCard = items[0] as HTMLLIElement;
    const inactiveCard = items[1] as HTMLLIElement;

    expect(activeCard).toHaveAttribute("data-active", "true");
    expect(inactiveCard).not.toHaveAttribute("data-active");
    expect(activeCard.className).toContain("rounded-lg");
    expect(activeCard.className).toContain("border");

    const selectBtn = activeCard.querySelector<HTMLButtonElement>("button[data-slot='session-select']");
    const deleteBtn = screen.getByRole("button", { name: "Delete Telemetry chat" });
    expect(selectBtn).not.toBeNull();
    expect(activeCard.contains(deleteBtn)).toBe(true);
    expect(selectBtn!.contains(deleteBtn)).toBe(false);
  });

  it("marks the card data-confirming and cancels confirmation on Escape, session select, and New chat", async () => {
    const onDelete = vi.fn();
    const onSelect = vi.fn();
    const onNew = vi.fn();

    const { container } = render(() => (
      <ChatSessionList
        sessions={SESSIONS}
        activeId="s1"
        onSelect={onSelect}
        onNew={onNew}
        onDelete={onDelete}
        confirmDelete
      />
    ));

    const firstCard = container.querySelectorAll("nav[aria-label='Conversations'] li")[0] as HTMLLIElement;

    // Open confirmation and cancel with Escape
    await fireEvent.click(screen.getByRole("button", { name: "Delete Telemetry chat" }));
    expect(firstCard).toHaveAttribute("data-confirming", "true");
    const confirmBtn = screen.getByRole("button", { name: "Confirm delete Telemetry chat" });
    expect(firstCard.contains(confirmBtn)).toBe(true);

    await fireEvent.keyDown(confirmBtn, { key: "Escape" });
    expect(firstCard).not.toHaveAttribute("data-confirming");
    expect(screen.queryByRole("button", { name: "Confirm delete Telemetry chat" })).toBeNull();

    // Open confirmation and cancel by selecting another session
    await fireEvent.click(screen.getByRole("button", { name: "Delete Telemetry chat" }));
    expect(firstCard).toHaveAttribute("data-confirming", "true");
    await fireEvent.click(screen.getByRole("button", { name: "Theme polish" }));
    expect(onSelect).toHaveBeenCalledWith("s2");
    expect(firstCard).not.toHaveAttribute("data-confirming");

    // Open confirmation and cancel by clicking New chat
    await fireEvent.click(screen.getByRole("button", { name: "Delete Telemetry chat" }));
    expect(firstCard).toHaveAttribute("data-confirming", "true");
    await fireEvent.click(screen.getByRole("button", { name: /new chat/i }));
    expect(onNew).toHaveBeenCalledTimes(1);
    expect(firstCard).not.toHaveAttribute("data-confirming");
    expect(onDelete).not.toHaveBeenCalled();
  });
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `npx vitest run --project ui tests/ui/chat-session-list.test.tsx`
Expected: 2 new tests FAIL, 6 existing tests PASS.

- [ ] **Step 3: Implement card-integrated session rows in `src/ui/chat/chat-session-list.tsx`**

Update header (`h-12`, clear `pendingDeleteId(null)` on New chat), skeleton (`h-14 w-full rounded-lg`, `gap-1.5 p-2`), list container (`p-2`, `gap-1.5`), and unified card `<li>` (`data-active`, `data-confirming`, Escape handler, active left indicator bar, `data-slot="session-select"` button clearing `pendingDeleteId(null)` on select, trailing `<div class="flex shrink-0 items-center pr-2">` hosting delete / confirm buttons with preserved touch-visibility classes).

- [ ] **Step 4: Run tests to verify all `ChatSessionList` tests pass**

Run: `npx vitest run --project ui tests/ui/chat-session-list.test.tsx`
Expected: All 8 tests PASS.

- [ ] **Step 5: Commit Task 1**

```bash
git add src/ui/chat/chat-session-list.tsx tests/ui/chat-session-list.test.tsx
git commit -m "style(ui): integrate session delete and confirm controls into ChatSessionList cards"
```

---

## Task 2: Zero Default Prompt Starters in `@pelen/kit/ui` and Full-Height Demo Chat Sidebar + E2E Update

**Behavior to test:** Yes.

**Files:**
- Modify: `src/ui/eval/eval-lab.tsx`
- Modify: `src/ui/chat/chat-panel.tsx`
- Modify: `demo/src/views/ChatView.tsx`
- Modify: `tests/ui/eval-lab.test.tsx`
- Modify: `tests/e2e/chat.e2e.ts`

- [ ] **Step 1: Write failing test in `tests/ui/eval-lab.test.tsx` asserting zero default copilot suggestion chips**

Append test asserting that `<EvalLab client={client} copilotTransport={transport} />` renders zero default suggestion buttons when Eval Copilot opens, while passing `copilotSuggestions={["Inspect flaky guardrail tags"]}` renders the opt-in chip and sends it on click.

- [ ] **Step 2: Run the test to verify it fails**

Run: `npx vitest run --project ui tests/ui/eval-lab.test.tsx -t "renders zero default prompt starter chips"`
Expected: FAIL because `DEFAULT_COPILOT_SUGGESTIONS` is still rendered.

- [ ] **Step 3: Remove `DEFAULT_COPILOT_SUGGESTIONS` from `src/ui/eval/eval-lab.tsx` and update `ChatPanel` TSDoc**

In `src/ui/eval/eval-lab.tsx`: delete `DEFAULT_COPILOT_SUGGESTIONS`, pass `suggestions={props.copilotSuggestions}`, update TSDoc `@default undefined`. In `src/ui/chat/chat-panel.tsx`: clarify `suggestions?: string[]` `@default undefined`.

- [ ] **Step 4: Run `tests/ui/eval-lab.test.tsx` to verify all tests pass**

Run: `npx vitest run --project ui tests/ui/eval-lab.test.tsx`
Expected: All tests PASS (if any legacy test clicked a default chip without passing `copilotSuggestions`, update it to pass `copilotSuggestions` explicitly).

- [ ] **Step 5: Clean up `demo/src/views/ChatView.tsx` and update `tests/e2e/chat.e2e.ts`**

Remove hardcoded `starters`, `"Prompt starters"` section, unused `For` import, and redundant desktop outer `"New Chat"` button in `demo/src/views/ChatView.tsx`; rename mobile toggle label to `"History"` / `"Back to chat"`; let `<ChatSessionList class="min-h-0 flex-1" ... />` fill the full-height `<aside class="min-h-0 w-full flex-1 flex-col border-r border-border bg-card/40 xl:flex xl:w-72 xl:flex-none">`; update empty state copy to `"Ask a question or describe a task below."`. Append E2E test in `tests/e2e/chat.e2e.ts` verifying zero `"Prompt starters"` and testing inline card delete/confirm + cancel.

- [ ] **Step 6: Verify build, demo typecheck, and `chat` E2E journey**

Run: `npm run build && npm --prefix demo run typecheck && npm run verify:demo -- --surface chat`
Expected: PASS.

- [ ] **Step 7: Commit Task 2**

```bash
git add src/ui/eval/eval-lab.tsx src/ui/chat/chat-panel.tsx demo/src/views/ChatView.tsx tests/ui/eval-lab.test.tsx tests/e2e/chat.e2e.ts
git commit -m "refactor(ui,demo): remove default prompt starters and streamline demo chat sidebar"
```

---

## Task 3: New `Collapsible` Primitive in `@pelen/kit/ui`

**Behavior to test:** Yes.

**Files:**
- Create: `src/ui/primitives/collapsible.tsx`
- Modify: `src/ui/index.ts`
- Create: `tests/ui/collapsible.test.tsx`
- Modify: `tests/ui/public-api.test.tsx`
- Modify: `tests/ui/__snapshots__/public-api.test.tsx.snap`

- [ ] **Step 1: Write failing unit tests in `tests/ui/collapsible.test.tsx`**

Test uncontrolled toggling + unmounting closed content + `aria-expanded` / `aria-controls` + `axe`, `defaultOpen` + Enter/Space keyboard toggling, controlled `open`/`onOpenChange`, and `disabled` + `forceMount`.

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run --project ui tests/ui/collapsible.test.tsx`
Expected: FAIL (`Collapsible` not exported).

- [ ] **Step 3: Implement `src/ui/primitives/collapsible.tsx` and export in `src/ui/index.ts`**

Wrap `@kobalte/core/collapsible` (`Collapsible`, `CollapsibleTrigger` using `<KobalteCollapsible.Trigger<"button"> as="button" ... />`, `CollapsibleContent` with `overflow-hidden`) with full TSDoc and compiling `@example` blocks. Export symbols and prop types alphabetically in `src/ui/index.ts` after `Checkbox`, and add `"Collapsible"`, `"CollapsibleTrigger"`, `"CollapsibleContent"` to `tests/ui/public-api.test.tsx`.

- [ ] **Step 4: Run tests, build, update public API snapshot, and verify `docs:coverage`**

Run:
```bash
npx vitest run --project ui tests/ui/collapsible.test.tsx
npm run build && npx vitest run --project ui tests/ui/public-api.test.tsx -u
npx vitest run --project ui tests/ui/public-api.test.tsx
npm run docs:coverage -- --entry ui
```
Expected: All PASS.

- [ ] **Step 5: Commit Task 3**

```bash
git add src/ui/primitives/collapsible.tsx src/ui/index.ts tests/ui/collapsible.test.tsx tests/ui/public-api.test.tsx tests/ui/__snapshots__/public-api.test.tsx.snap
git commit -m "feat(ui): add accessible Collapsible primitive backed by @kobalte/core"
```

---

## Task 4: Collapsible Sections and Nested Expandable Items in `SidebarNav`

**Behavior to test:** Yes.

**Files:**
- Modify: `src/ui/shell/sidebar-nav.tsx`
- Create: `tests/ui/sidebar-nav.test.tsx`

- [ ] **Step 1: Write failing unit tests in `tests/ui/sidebar-nav.test.tsx`**

Cover:
1. `isNavItemActive` returns `false` when `item.href` is `undefined`.
2. Static `NavItem[]` and non-collapsible `NavSection[]` remain backward compatible (`axe` clean).
3. `defaultOpen` on collapsible sections and nested `children` items; collapsed links unmount.
4. Auto-expand active ancestors on initial mount and on `currentPath` change; manual user collapse of active section/submenu works and renders `[data-active-dot='true']`.
5. Split link + toggle item (`href` + `children`) renders non-nested sibling link and toggle button; toggling never invokes `onNavigate`; clicking links invokes `onNavigate`; `axe` clean.

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run --project ui tests/ui/sidebar-nav.test.tsx`
Expected: FAIL.

- [ ] **Step 3: Implement collapsible sections and nested expandable items in `src/ui/shell/sidebar-nav.tsx`**

Extend `NavItem` (`id?`, `href?`, `children?`, `defaultOpen?`) and `NavSection` (`id?`, `collapsible?`, `defaultOpen?`), guard `isNavItemActive` on `!item.href`, add `openOverrides` signal + route-change auto-expand `createEffect`, and render collapsible sections and nested `NavList` using `Collapsible`, `CollapsibleTrigger`, `CollapsibleContent`, and rotating `IconChevronRight` with `motion-reduce:transition-none`.

- [ ] **Step 4: Run tests and `docs:coverage`**

Run:
```bash
npx vitest run --project ui tests/ui/sidebar-nav.test.tsx tests/ui/app-shell.test.tsx
npm run build && npm run docs:coverage -- --entry ui
```
Expected: All PASS.

- [ ] **Step 5: Commit Task 4**

```bash
git add src/ui/shell/sidebar-nav.tsx tests/ui/sidebar-nav.test.tsx
git commit -m "feat(ui): support collapsible sections and nested submenus in SidebarNav"
```

---

## Task 5: Docs Site Collapsible Hierarchy, Single-Row Desktop Footer, and Catalog/Previews/Skills/Tests Sync

**Behavior to test:** Yes.

**Files:**
- Modify: `site/src/app.tsx`
- Modify: `site/content/components.json`
- Modify: `site/src/registry/previews.tsx`
- Modify: `skills/pelen-ui/SKILL.md`
- Regenerate: `src/skills/data.ts` (via `npm run skills:write`)
- Modify: `tests/site/site-docs.test.ts`

- [ ] **Step 1: Write failing tests in `tests/site/site-docs.test.ts`**

Add `"collapsible"` right after `"tabs"` in `slugs`, and add a test asserting `site/src/app.tsx` nav order (`docs` collapsible `defaultOpen: true` -> `components` collapsible `defaultOpen: false` with nested `CATEGORIES` `defaultOpen: false` -> `api` collapsible `defaultOpen: false` at bottom), responsive single-row desktop footer (`md:flex-row md:items-center md:justify-between` + `<ThemeSwitcher align="start" />`), and `"collapsible"` preview registration in `site/src/registry/previews.tsx`.

- [ ] **Step 2: Run site test to verify it fails**

Run: `npx vitest run --project node tests/site/site-docs.test.ts`
Expected: FAIL.

- [ ] **Step 3: Update `site/src/app.tsx`, `site/content/components.json`, `site/src/registry/previews.tsx`, `skills/pelen-ui/SKILL.md`, and regenerate `src/skills/data.ts`**

- Restructure `nav` in `site/src/app.tsx` to 3 collapsible sections (`docs` open -> `components` closed with `Browse all` + 7 nested `CATEGORIES` -> `api` closed at bottom) and update `DocsLayout` footer to `flex flex-col gap-2 md:flex-row md:items-center md:justify-between` with `<ThemeSwitcher align="start" />` and `GitHub ↗` / `llms.txt ↗`.
- Add `"collapsible"` entry (after `"tabs"`) and update `"sidebar-nav"` and `"chat-session-list"` descriptions/usage in `site/content/components.json`.
- Add `RouteDetails` preview for `"collapsible"` and update `Navigation` preview in `site/src/registry/previews.tsx`.
- Update `skills/pelen-ui/SKILL.md` for `Collapsible` and collapsible `SidebarNav`, then run `npm run skills:write`.

- [ ] **Step 4: Run site/skills/reach tests, build, docs gates, and bundle guard**

Run:
```bash
npm run skills:write
npm run build
npx vitest run tests/site tests/skills tests/scripts/verification-reach.test.ts
npm run docs:check
npm run docs:coverage
npm run site:build
npm run guard:bundle -- --bundle site/dist
```
Expected: All PASS.

- [ ] **Step 5: Commit Task 5**

```bash
git add site/src/app.tsx site/content/components.json site/src/registry/previews.tsx skills/pelen-ui/SKILL.md src/skills/data.ts tests/site/site-docs.test.ts
git commit -m "feat(site): add collapsible docs sidebar hierarchy, single-row desktop footer, and Collapsible docs"
```

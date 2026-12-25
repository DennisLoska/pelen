# AppShell Desktop Sidebar Height & Demo Layout Polish Implementation Plan

> **For agentic workers:** REQUIRED SKILL: invoke the dispatch skill via the skill tool to implement this plan task-by-task. Execution is subagent-driven only: never execute inline. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Fix `AppShell` desktop sidebar truncation on tall pages and polish the demo sidebar Theme footer and `1280px` 5-column Tasks Kanban board.

**Auto-approved:** auto-approve: true

**Architecture:** Keep `<aside>` in `src/ui/shell/app-shell.tsx` as a direct full-height flex child of the shell root (`bg-card border-r`) and move `sticky top-0 h-dvh max-h-full` onto an inner wrapper so the sidebar background/divider span tall pages while navigation and footer stay viewport-sticky and constrained previews (`[&>aside]:h-56`) clamp cleanly. In `demo/`, wrap `<ThemeSwitcher align="start" />` in a labeled Theme row and switch `.board` to `repeat(5, minmax(0, 1fr))` at `@media (min-width: 80rem)` with wrap-safe `Tile` footers.

**Tech Stack:** TypeScript, SolidJS 1.9, Tailwind CSS v4, Vitest (`@solidjs/testing-library`, `vitest-axe`), Playwright E2E.

---

### Task 1: Stretch `AppShell` desktop `<aside>` to full shell height with a sticky inner viewport frame

**Files:**
- Modify: `src/ui/shell/app-shell.tsx:157-180`
- Test: `tests/ui/app-shell.test.tsx:27-48`

- [ ] **Step 1: Write the failing unit test**

Update the desktop navigation assertion in `tests/ui/app-shell.test.tsx` (lines 27–48) to require `<aside>` to stretch full height (no `sticky` or `h-dvh` on `<aside>` itself) and place the viewport-sticky layout on its direct inner wrapper (`aside.firstElementChild`):

```tsx
  it("renders desktop navigation, active state, default theme footer, and content", () => {
    const { container } = render(() => (
      <AppShell
        brand="Acme"
        currentPath="/settings/ai"
        nav={[{ href: "/", label: "Home" }, { href: "/settings", label: "Settings" }]}
      >
        content
      </AppShell>
    ));
    const aside = container.querySelector("aside");
    expect(aside).toHaveClass("w-60", "bg-card", "border-r", "md:flex");
    expect(aside).not.toHaveClass("sticky", "h-dvh");
    const stickyFrame = aside?.firstElementChild;
    expect(stickyFrame).toHaveClass("sticky", "top-0", "flex", "h-dvh", "max-h-full", "flex-col");
    expect(stickyFrame).toContainElement(screen.getByRole("navigation", { name: "Main" }));
    expect(stickyFrame).toContainElement(screen.getByRole("button", { name: "Change theme" }));
    const settings = screen.getByRole("link", { name: "Settings" });
    expect(settings).toHaveAttribute("aria-current", "page");
    expect(screen.getByRole("link", { name: "Home" })).not.toHaveAttribute("aria-current");
    expect(settings.querySelector("span")).toHaveClass("bg-primary");
    expect(settings).toHaveClass("h-9");
    expect(screen.getByRole("button", { name: "Change theme" })).toBeInTheDocument();
    expect(screen.getByRole("main")).toHaveTextContent("content");
  });
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run --project ui tests/ui/app-shell.test.tsx`
Expected: FAIL on `"renders desktop navigation, active state, default theme footer, and content"` because `<aside>` currently has `sticky` and `h-dvh` and has no sticky inner wrapper.

- [ ] **Step 3: Write minimal implementation**

Update `<aside>` in `src/ui/shell/app-shell.tsx` (lines 157–180):

```tsx
  return (
    <div class={cn("flex min-h-dvh bg-background text-foreground", local.class)}>
      <aside
        aria-hidden={drawerOpen() ? "true" : undefined}
        class="hidden w-60 shrink-0 flex-col border-r border-border bg-card md:flex"
      >
        <div class="sticky top-0 flex h-dvh max-h-full flex-col">
          <div class="flex h-14 shrink-0 items-center border-b border-border px-4 font-semibold text-foreground">
            <Show when={isDesktop()}>{local.brand}</Show>
          </div>
          <div class="min-h-0 flex-1 overflow-y-auto px-2 py-3">
            <Show when={!drawerOpen()}>
              <SidebarNav
                nav={local.nav}
                currentPath={local.currentPath}
                link={local.link}
                size="desktop"
                label="Main"
              />
            </Show>
          </div>
          <Show when={!drawerOpen()}>
            <ShellFooter footer={local.footer} themeMode="popover" />
          </Show>
        </div>
      </aside>
```

- [ ] **Step 4: Run tests, typecheck, and lint to verify it passes**

Run: `npx vitest run --project ui tests/ui/app-shell.test.tsx tests/ui/landing-page.test.tsx && npm run typecheck && npx eslint src/ui/shell/app-shell.tsx tests/ui/app-shell.test.tsx`
Expected: PASS (all UI tests green, 0 typecheck errors, 0 lint errors).

- [ ] **Step 5: Commit**

```bash
git add src/ui/shell/app-shell.tsx tests/ui/app-shell.test.tsx
git commit -m "fix(ui): stretch AppShell desktop sidebar full height with sticky inner frame"
```

---

### Task 2: Polish demo sidebar Theme footer and responsive `1280px` 5-column Kanban board

**Files:**
- Modify: `demo/src/app.tsx:148-155`
- Modify: `demo/src/styles.css:50-60`
- Modify: `demo/src/views/TasksView.tsx:45-79`
- Test: `tests/e2e/tasks.e2e.ts:75-83`

- [ ] **Step 1: Write the failing E2E layout regression test**

Append a desktop layout regression test to `tests/e2e/tasks.e2e.ts` asserting that at desktop width (`1280px`):
1. The sidebar footer shows a visible `"Theme"` label alongside the `"Change theme"` button.
2. The desktop `<aside>` stretches to the full scrollable shell root height on `/tasks` while its inner sticky frame stays bounded to the viewport height.
3. All 5 Kanban lanes fit inside `.board` without horizontal overflow and the `Done` lane stays within the viewport right edge.

```ts
test("keeps the desktop sidebar full-height, theme footer labeled, and all five Kanban lanes visible", async ({ page, open }) => {
  await open("tasks");
  const viewport = page.viewportSize();
  expect(viewport).not.toBeNull();
  if (!viewport || viewport.width < 1280) return;

  const aside = page.locator("aside");
  await expect(aside).toBeVisible();
  await expect(aside.getByText("Theme", { exact: true })).toBeVisible();
  await expect(aside.getByRole("button", { name: "Change theme" })).toBeVisible();

  const metrics = await page.evaluate(() => {
    const asideEl = document.querySelector("aside");
    const rootEl = asideEl?.parentElement ?? null;
    const stickyEl = asideEl?.firstElementChild ?? null;
    const boardEl = document.querySelector(".board");
    return {
      rootHeight: rootEl?.getBoundingClientRect().height ?? 0,
      asideHeight: asideEl?.getBoundingClientRect().height ?? 0,
      stickyHeight: stickyEl?.getBoundingClientRect().height ?? 0,
      boardScrollWidth: boardEl?.scrollWidth ?? 0,
      boardClientWidth: boardEl?.clientWidth ?? 0,
    };
  });

  expect(metrics.rootHeight).toBeGreaterThan(viewport.height);
  expect(metrics.asideHeight).toBeGreaterThanOrEqual(metrics.rootHeight - 1);
  expect(metrics.stickyHeight).toBeLessThanOrEqual(viewport.height + 1);
  expect(metrics.boardScrollWidth).toBeLessThanOrEqual(metrics.boardClientWidth + 1);

  const doneLane = page.locator("section").filter({
    has: page.getByRole("heading", { level: 2, name: /^Done\s*\d+$/ }),
  });
  const doneBox = await doneLane.boundingBox();
  expect(doneBox).not.toBeNull();
  expect((doneBox?.x ?? 0) + (doneBox?.width ?? 0)).toBeLessThanOrEqual(viewport.width + 1);
});
```

- [ ] **Step 2: Run E2E test to verify it fails**

Run: `npm run verify:demo -- --surface tasks`
Expected: FAIL on `"keeps the desktop sidebar full-height, theme footer labeled, and all five Kanban lanes visible"` because the `"Theme"` label is missing and `.board` overflows horizontally at `1280px` (clipping `Done`).

- [ ] **Step 3: Write minimal implementation**

1. Update the `<AppShell footer={...}>` prop in `demo/src/app.tsx` (lines 148–155):

```tsx
      footer={<div class="grid gap-3">
        <SystemStatusStrip telemetry={telemetry} variant="compact" onClick={() => navigate("/system")} />
        <div class="flex flex-col gap-2 md:flex-row md:items-center md:justify-between md:px-1">
          <span class="text-xs font-medium text-muted-foreground">Theme</span>
          <ThemeSwitcher align="start" />
        </div>
      </div>}
```

2. Update `.board` and `.task-tile` in `demo/src/styles.css` (lines 50–60):

```css
  .board {
    display: grid;
    grid-template-columns: repeat(5, minmax(13rem, 1fr));
    @apply snap-x gap-3 overflow-x-auto pb-5;
  }
  @media (min-width: 80rem) {
    .board {
      grid-template-columns: repeat(5, minmax(0, 1fr));
      @apply gap-2.5;
    }
  }
  .task-tile {
    @apply relative grid min-w-0 gap-3 rounded-lg border border-border bg-card p-2.5 text-card-foreground shadow-xs transition-colors hover:border-primary/60 focus-within:border-primary;
  }
```

3. Update `Tile` header and footer rows in `demo/src/views/TasksView.tsx` (lines 45–79):

```tsx
    <article class="task-tile">
      <div class="flex flex-wrap items-center justify-between gap-1.5">
        <Priority value={props.task.priority} />
        <Show when={props.task.aiPlan.length}><Badge variant="outline" class="ml-auto gap-1"><IconSparkles size={12} />Plan</Badge></Show>
        <Checkbox class="quick-action" checked={props.task.status === "done"} disabled={props.store.busy(props.task.id)}
          label={<span class="sr-only">Complete {props.task.title}</span>}
          onChange={done => done ? props.store.complete(props.task.id) : props.store.update(props.task.id, { status: "todo" })} />
      </div>
      <button class="task-title text-left text-sm leading-snug font-semibold [overflow-wrap:anywhere]"
        classList={{ "line-through": props.task.status === "done" }} onClick={() => props.inspect(props.task.id)}>{props.task.title}</button>
      <Show when={project()}>{p =>
        <span class="inline-flex max-w-full items-center gap-1.5 justify-self-start rounded-full bg-muted px-2 py-1 text-xs">
          <span class="size-2 shrink-0 rounded-full" style={{ background: "var(" + p().colorToken + ")" }} />
          <span class="truncate">{p().name}</span>
        </span>
      }</Show>
      <TaskMeta task={props.task} />
      <div class="flex flex-wrap items-center justify-between gap-1 border-t border-border pt-2">
        <Button class="quick-action h-7 gap-1 px-1 text-xs whitespace-nowrap" variant="ghost" size="sm" loading={props.store.busy(props.task.id)}
          onClick={async () => { if (await props.store.breakdown(props.task.id)) props.inspect(props.task.id); }}><IconSparkles size={13} />Break down</Button>
        <div class="quick-action flex shrink-0">
          <For each={[-1, 1]}>{offset => {
            const destination = () => lanes[props.index + offset];
            return <Show when={destination()}>{dest => {
              const label = () => "Move to " + statusLabels[dest()];
              return <Button variant="ghost" class="size-7 p-0" title={label()} aria-label={label()} disabled={props.store.busy(props.task.id)}
                onClick={() => move(offset)}>{offset < 0 ? <IconArrowLeft size={14} /> : <IconArrowRight size={14} />}</Button>;
            }}</Show>;
          }}</For>
        </div>
      </div>
    </article>
```

- [ ] **Step 4: Run demo typecheck, lint, and E2E journey to verify it passes**

Run: `npm --prefix demo run typecheck && npx eslint demo/src/app.tsx demo/src/views/TasksView.tsx tests/e2e/tasks.e2e.ts && npm run verify:demo -- --surface tasks`
Expected: PASS (demo typecheck clean, eslint clean, all `tasks` E2E journeys pass including the new desktop layout test).

- [ ] **Step 5: Commit**

```bash
git add demo/src/app.tsx demo/src/styles.css demo/src/views/TasksView.tsx tests/e2e/tasks.e2e.ts
git commit -m "fix(demo): label sidebar Theme footer and fit 5 Kanban lanes at 1280px"
```

# AppShell Desktop Sidebar Height & Demo Layout Polish Design

auto-approve: true ("Yes, open the follow-up PR in full auto mode and one-shot it")

**Status:** Auto-approved (`T2` cohesive single-feature UI fix, inline driver spec)
**Branch:** `feat/fix-appshell-sidebar-and-demo-polish`

## Problem

Visual inspection of the PR #281 verification screenshots revealed three desktop layout defects:

1. **Broken `AppShell` desktop sidebar on tall pages (`src/ui/shell/app-shell.tsx`):** `<aside>` currently carries `sticky top-0 hidden h-dvh w-60 shrink-0 flex-col border-r border-border bg-card md:flex` inside `<div class="flex min-h-dvh ...">`. Because `h-dvh` caps `<aside>` itself to `100dvh` (`900px` at `1280x900`), any page taller than `100dvh` (`tasks`, `insights`, `settings`, `system`, and docs pages) cuts off the sidebar's `bg-card` fill and `border-r` divider partway down the page, leaving a blank `bg-background` void below `900px`.
2. **Orphaned sidebar theme button (`demo/src/app.tsx`):** `<ThemeSwitcher align="start" />` sits alone in the bottom-left of the `240px` sidebar footer beneath `<SystemStatusStrip>`, appearing as an unlabelled floating icon.
3. **Clipped `Done` Kanban column at `1280px` (`demo/src/styles.css`, `demo/src/views/TasksView.tsx`):** `.board` uses `grid-template-columns: repeat(5, minmax(13rem, 1fr))` (`1088px` minimum width) inside `976px` available desktop width at `1280px`, clipping half of the 5th (`Done`) lane behind the right viewport edge.

## Approaches Considered

### Approach A (Recommended): Stretch `<aside>` full shell height with a sticky inner viewport frame + demo footer label + `xl` 5-column Kanban grid

- Keep `<aside>` as a direct flex child of the root `<div class="flex min-h-dvh ...">` with `hidden w-60 shrink-0 flex-col border-r border-border bg-card md:flex` (removing `sticky top-0 h-dvh` from `<aside>`).
- Wrap the sidebar's brand header, scrollable navigation, and `<ShellFooter>` in an inner sticky viewport container `<div class="sticky top-0 flex h-dvh max-h-full flex-col">`.
- Add a balanced `"Theme"` label row around `<ThemeSwitcher align="start" />` in `demo/src/app.tsx`.
- Keep `.board` horizontally scrollable (`minmax(13rem, 1fr)`) below `80rem` (`1280px`), and switch to `repeat(5, minmax(0, 1fr))` with `gap-2.5` at `@media (min-width: 80rem)` with wrap-safe card footers in `TasksView.tsx`.

**Trade-offs:**
- **Pros:** Zero public prop or API changes; preserves `[&>aside]:*` selectors used by `site/src/registry/previews.tsx` (because `<aside>` stays a direct child and `max-h-full` respects `[&>aside]:h-56`); guarantees continuous `bg-card` and `border-r` down the full document height while keeping brand, nav, and footer sticky in the viewport; fixes all 5 Kanban lanes cleanly at `1280px` without cramping tablet/mobile widths.
- **Cons:** Moves `sticky` from `<aside>` to its inner frame, requiring one unit test assertion update in `tests/ui/app-shell.test.tsx`.

### Approach B: Fixed-viewport root scroll container (`h-dvh overflow-hidden` on `AppShell` root + `overflow-y-auto` on `<main>`)

- Lock `AppShell` root to `h-dvh overflow-hidden` and scroll only `<main>`.
- **Rejected:** Breaks window scrolling (`window.scrollTo`, full-page Playwright screenshots, browser URL bar hide-on-scroll, and sticky page headers/toolbars in consumer apps and `site/`).

### Approach C: Faux full-height sidebar background via `linear-gradient` on `AppShell` root

- Keep `<aside>` at `h-dvh` and paint a `240px` `bg-card` column + `1px` border gradient onto the root wrapper.
- **Rejected:** Fragile whenever consumers override sidebar width (`[&>aside]:w-32` in `site/src/registry/previews.tsx`), breaks semantic DOM box sizing, and complicates theme token overrides.

## Chosen Design (auto-approved)

### 1. `AppShell` Desktop Sidebar (`src/ui/shell/app-shell.tsx`)

- `<aside>` becomes a full-height flex column item stretching with the root `min-h-dvh` shell:
  ```tsx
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
- **Height math:**
  - Tall page (`1500px` content, `900px` viewport): `<aside>` stretches to `1500px` (`height: auto`), rendering continuous `bg-card` and `border-r`. Inner sticky wrapper computes `h-dvh` (`900px`, `max-h-full` is `none` against auto parent) and sticks at `top: 0` with `ShellFooter` anchored at the bottom of the viewport and `min-h-0 flex-1 overflow-y-auto` scrolling nav overflow cleanly.
  - Constrained preview (`site/src/registry/previews.tsx`: `[&>aside]:static [&>aside]:h-56 [&>aside]:w-32`): `<aside>` has definite `height: 14rem`; inner sticky wrapper clamps to `max-h-full` (`14rem`), fitting inside the preview card without overflow.
  - Short page (`< 900px` content): root `min-h-dvh` stretches `<aside>` to `900px`, matching inner `h-dvh`.
- No public exports, props, or types change.

### 2. Demo Sidebar Footer (`demo/src/app.tsx`)

- Replace the bare `<ThemeSwitcher align="start" />` inside the `<AppShell footer={...}>` grid with:
  ```tsx
  <div class="flex flex-col gap-2 md:flex-row md:items-center md:justify-between md:px-1">
    <span class="text-xs font-medium text-muted-foreground">Theme</span>
    <ThemeSwitcher align="start" />
  </div>
  ```
- Desktop (`md:`): displays `Theme` on the left and the `ThemeSwitcher` icon trigger on the right, with `align="start"` opening the theme popover rightward into the main content area (never clipped on the left viewport edge).
- Mobile drawer (`< md`): stacks `Theme` cleanly above the inline theme radiogroup without duplicate controls or selector collisions (`getByRole("button", { name: "Change theme" })` and `getByRole("radiogroup", { name: "Theme" })` remain unchanged).

### 3. Demo `TasksView` Responsive Kanban Board (`demo/src/styles.css`, `demo/src/views/TasksView.tsx`)

- In `demo/src/styles.css`:
  - Keep `.board` as `grid-template-columns: repeat(5, minmax(13rem, 1fr))` with `@apply snap-x gap-3 overflow-x-auto pb-5;` for viewports `< 80rem` (`< 1280px`, mobile and tablet).
  - Add `@media (min-width: 80rem)` on `.board` setting `grid-template-columns: repeat(5, minmax(0, 1fr));` and `@apply gap-2.5;`, so at `1280px` desktop (`976px` available width -> `~187px` per lane, `~171px` per card), all 5 lanes (`Inbox`, `To do`, `In progress`, `Review`, `Done`) render completely inside the viewport with zero horizontal clipping.
  - Tighten `.task-tile` padding from `p-3` to `p-2.5` so card footers have comfortable horizontal room (`~151px` inner width at `1280px`).
- In `demo/src/views/TasksView.tsx` (`Tile`):
  - Make the card header row `flex flex-wrap items-center justify-between gap-1.5` and card footer row `flex flex-wrap items-center justify-between gap-1 border-t border-border pt-2`.
  - Keep `whitespace-nowrap` on the `"Break down"` button and `shrink-0` on the move-arrow button group so controls stay aligned on a single line at `1280px` and wrap gracefully without clipping on any narrower width.

## Testing & Verification

- **Unit (`tests/ui/app-shell.test.tsx`):** Update the desktop `<aside>` structure test to assert `<aside>` carries full-height classes (`w-60`, `bg-card`, `border-r`, `md:flex`) without `sticky` or `h-dvh`, and that its inner sticky container (`aside.firstElementChild`) carries `sticky`, `top-0`, `h-dvh`, `max-h-full`, `flex-col` and contains the brand, nav, and footer.
- **E2E (`tests/e2e/tasks.e2e.ts`):** Add a desktop layout regression test on `/tasks` (at `1280px`) asserting:
  1. `<aside>` stretches to the full scrollable root height (`asideBox.height >= rootBox.height - 1`) on a tall page (`rootBox.height > viewport.height`), and its inner sticky wrapper stays bounded to the viewport (`innerBox.height <= viewport.height + 1`).
  2. All 5 Kanban lanes fit inside `.board` without horizontal overflow (`board.scrollWidth <= board.clientWidth`) and the `Done` lane's right edge stays within the viewport (`doneBox.x + doneBox.width <= viewport.width`).
- **Verification Matrix:** Run `npm run verify:plan -- --base origin/main` and complete every selected row (`V0`, `V1`, `V2`, `V3`, plus `V6` / `V8` if selected, and `V9`), visually inspecting all before/after desktop (`1280px`) and mobile (`390px`) screenshots in light and dark modes, then publishing media with `npm run verify:publish-media` and checking with `npm run verify:check`.

## Assumptions

- Derived from `"Yes, open the follow-up PR in full auto mode and one-shot it"` following our PR #281 discussion:
  1. Scope covers the three desktop visual defects identified in PR #281 screenshots (`AppShell` sidebar height cut-off, demo sidebar footer theme button polish, and demo `TasksView` `Done` column clipping at `1280px`) without changing any public `@pelen/kit/ui` component props or exports.
  2. Full auto mode (`auto-approve: true`) skips Gates 1–3 and leaves the follow-up PR open for user review after green CI and council PASS (standard `land` Gate 3 auto-approve behavior).
  3. `site/` docs previews (`[&>aside]:h-56`) must continue working without regressions because `AppShell` is a shared `@pelen/kit/ui` component.

import { createEffect, createMemo, createSignal, on, Show, splitProps, type JSX } from "solid-js";
import { cn } from "../cn.js";
import { Sheet, SheetContent, SheetTitle } from "../primitives/sheet.js";
import { ThemeSwitcher } from "../theme/theme-switcher.js";
import { MobileTopbar } from "./mobile-topbar.js";
import { SidebarNav, type NavItem, type NavSection, type ShellLink } from "./sidebar-nav.js";

/** Props for {@link AppShell}. */
export interface AppShellProps {
  /** Brand mark or application title shown in the sidebar and mobile topbar. */
  brand: JSX.Element;
  /** Flat list of navigation items or grouped navigation sections. */
  nav: NavItem[] | NavSection[];
  /** Current active route pathname; changing it closes the mobile navigation drawer. */
  currentPath: string;
  /** Custom router link component passed through to {@link SidebarNav}. */
  link?: ShellLink;
  /** Custom sidebar footer content. Defaults to {@link ThemeSwitcher} when `undefined`; pass `null` to omit. */
  footer?: JSX.Element;
  /** Optional action controls rendered on the right side of {@link MobileTopbar}. */
  topbarActions?: JSX.Element;
  /** Additional classes merged onto the root shell container. */
  class?: string;
  /** Main page content rendered inside `<main>`. */
  children: JSX.Element;
}

function ShellFooter(props: { footer: JSX.Element }): JSX.Element {
  const customFooter = createMemo(() => props.footer);
  return (
    <Show when={customFooter() !== null && customFooter() !== false}>
      <div class="border-t border-border p-3">
        {customFooter() === undefined ? <ThemeSwitcher /> : customFooter()}
      </div>
    </Show>
  );
}

/** Responsive, router-agnostic application layout with a desktop sidebar and mobile navigation drawer. */
export function AppShell(props: AppShellProps): JSX.Element {
  const [local] = splitProps(props, [
    "brand",
    "nav",
    "currentPath",
    "link",
    "footer",
    "topbarActions",
    "class",
    "children",
  ]);
  const [drawerOpen, setDrawerOpen] = createSignal(false);

  createEffect(
    on(
      () => local.currentPath,
      () => setDrawerOpen(false),
      { defer: true },
    ),
  );

  return (
    <div class={cn("flex min-h-dvh bg-background text-foreground", local.class)}>
      <aside
        aria-hidden={drawerOpen() ? "true" : undefined}
        class="sticky top-0 hidden h-dvh w-60 shrink-0 flex-col border-r border-border bg-card md:flex"
      >
        <div class="flex h-14 items-center border-b border-border px-4 font-semibold text-foreground">
          {local.brand}
        </div>
        <div class="flex-1 overflow-y-auto px-2 py-3">
          <SidebarNav
            nav={local.nav}
            currentPath={local.currentPath}
            link={local.link}
            size="desktop"
            label="Main"
          />
        </div>
        <ShellFooter footer={local.footer} />
      </aside>

      <div class="flex min-w-0 flex-1 flex-col">
        <MobileTopbar
          brand={local.brand}
          onMenu={() => setDrawerOpen(true)}
          actions={local.topbarActions}
        />
        <main class="flex-1">{local.children}</main>
      </div>

      <Sheet open={drawerOpen()} onOpenChange={setDrawerOpen}>
        <SheetContent side="left" class="p-0">
          <SheetTitle class="sr-only">Navigation</SheetTitle>
          <div class="flex h-14 items-center border-b border-border px-4 pr-12 font-semibold text-foreground">
            {local.brand}
          </div>
          <div class="flex-1 overflow-y-auto px-2 py-3">
            <SidebarNav
              nav={local.nav}
              currentPath={local.currentPath}
              link={local.link}
              size="mobile"
              label="Mobile navigation"
              onNavigate={() => setDrawerOpen(false)}
            />
          </div>
          <ShellFooter footer={local.footer} />
        </SheetContent>
      </Sheet>
    </div>
  );
}

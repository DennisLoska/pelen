import {
  children,
  createEffect,
  createMemo,
  createSignal,
  on,
  Show,
  splitProps,
  type JSX,
} from "solid-js";
import { cn } from "../cn.js";
import { usePelenUi } from "../i18n/index.js";
import { IconMenu } from "../icons.js";
import { buttonVariants } from "../primitives/button.js";
import { Sheet, SheetContent, SheetTitle, SheetTrigger } from "../primitives/sheet.js";
import { ThemeSwitcher, type ThemeSwitcherMode } from "../theme/theme-switcher.js";
import { ThemeSwitcherModeContext } from "../theme/theme-switcher-context.js";
import { AppHeader } from "./app-header.js";
import { MobileBottomNav } from "./mobile-bottom-nav.js";
import { MobileTopbar } from "./mobile-topbar.js";
import { hasResolvedContent, isPropOmitted, useIsDesktop } from "./nav-utils.js";
import { SidebarNav, type NavItem, type NavSection, type ShellLink } from "./sidebar-nav.js";
import type { TopNavVariant } from "./top-nav.js";

/** Desktop navigation layout mode for {@link AppShell}. */
export type AppShellLayout = "sidebar" | "header";

/** Mobile navigation presentation mode for {@link AppShell} below `48rem`. */
export type AppShellMobileNav = "drawer" | "bottom-bar";

/** Props for {@link AppShell}. */
export interface AppShellProps {
  /**
   * Brand mark or application title rendered live in the desktop sidebar (`>= 48rem`)
   * or mobile topbar (`< 48rem`) in `"sidebar"` layout, or in {@link AppHeader} in `"header"` layout,
   * with single slot ownership.
   */
  brand: JSX.Element;
  /** Flat list of navigation items or grouped navigation sections. */
  nav: NavItem[] | NavSection[];
  /** Current active route pathname; changing it closes the mobile navigation drawer. */
  currentPath: string;
  /** Custom router link component passed through to {@link SidebarNav}, {@link TopNav}, and {@link MobileBottomNav}. */
  link?: ShellLink;
  /**
   * Desktop layout mode:
   * - `"sidebar"` (default): sticky left sidebar (`>= 48rem`) and {@link MobileTopbar} (`< 48rem`).
   * - `"header"`: full-width sticky {@link AppHeader} with inline {@link TopNav}.
   * @default "sidebar"
   */
  layout?: AppShellLayout;
  /**
   * Mobile navigation presentation below `48rem`:
   * - `"drawer"` (default): slide-over {@link Sheet} opened from the header menu button.
   * - `"bottom-bar"`: sticky {@link MobileBottomNav} anchored to the viewport bottom.
   * @default "drawer"
   */
  mobileNav?: AppShellMobileNav;
  /**
   * Optional custom or curated list of items for {@link MobileBottomNav} when `mobileNav="bottom-bar"`.
   * Defaults to navigable items flattened from `nav`.
   */
  mobileNavItems?: NavItem[];
  /** Visual style of inline {@link TopNav} links when `layout="header"`. @default "pills" */
  navVariant?: TopNavVariant;
  /**
   * Locks the shell to the viewport height (`h-dvh overflow-hidden`) and styles `<main>` as a
   * flex column (`flex min-h-0 flex-1 flex-col overflow-hidden`) so full-viewport child views
   * such as a full-page {@link ChatPanel} fill the exact remaining height between header and
   * bottom navigation without manual `calc(100dvh - ...)` offsets.
   * @default false
   */
  fillViewport?: boolean;
  /**
   * Custom sidebar or drawer footer content. Defaults to {@link ThemeSwitcher} when `undefined`
   * in `"sidebar"` layout; pass `null` to omit.
   */
  footer?: JSX.Element;
  /** Optional action controls rendered on the right side of {@link MobileTopbar} in `"sidebar"` layout. */
  topbarActions?: JSX.Element;
  /**
   * Right-aligned utility controls rendered in {@link AppHeader} when `layout="header"`.
   * Defaults to {@link ThemeSwitcher} when `undefined` (or falls back to `topbarActions` if provided); pass `null` to omit.
   */
  headerActions?: JSX.Element;
  /**
   * Optional compact status or telemetry content aligned to the right of {@link AppHeader}
   * before `headerActions` (for example `<SystemStatusStrip variant="compact" />`) when `layout="header"`.
   */
  statusStrip?: JSX.Element;
  /** Optional status or telemetry strip rendered above `<main>`. */
  headerStrip?: JSX.Element;
  /** Optional status or telemetry strip rendered below `<main>`. */
  footerStrip?: JSX.Element;
  /** Additional classes merged onto the `<main>` content element. */
  mainClass?: string;
  /** Additional classes merged onto the root shell container. */
  class?: string;
  /** Main page content rendered inside `<main>`. */
  children: JSX.Element;
}

function ShellFooterInner(props: {
  footer: JSX.Element;
  themeMode?: ThemeSwitcherMode;
  allowDefault?: boolean;
}): JSX.Element {
  const customFooter = createMemo(() => props.footer);
  const shouldRender = () => {
    const value = customFooter();
    if (value === null || value === false) return false;
    if (value === undefined) return props.allowDefault !== false;
    return true;
  };
  return (
    <Show when={shouldRender()}>
      <div class="border-t border-border p-3">
        {customFooter() === undefined ? (
          <ThemeSwitcher mode={props.themeMode ?? "auto"} />
        ) : (
          customFooter()
        )}
      </div>
    </Show>
  );
}

function ShellFooter(props: {
  footer: JSX.Element;
  themeMode?: ThemeSwitcherMode;
  allowDefault?: boolean;
}): JSX.Element {
  return (
    <ThemeSwitcherModeContext.Provider value={props.themeMode}>
      <ShellFooterInner
        footer={props.footer}
        themeMode={props.themeMode}
        allowDefault={props.allowDefault}
      />
    </ThemeSwitcherModeContext.Provider>
  );
}

/**
 * Responsive, router-agnostic application layout supporting either a desktop sidebar or
 * full-width top header, paired with a mobile slide-over drawer or sticky bottom navigation bar.
 *
 * @remarks
 * Defaults to `layout="sidebar"` and `mobileNav="drawer"` for full backwards compatibility.
 * Below `48rem`, `mobileNav="drawer"` moves navigation into a {@link Sheet} drawer that closes when
 * `currentPath` changes or the viewport grows to desktop width; `mobileNav="bottom-bar"` renders
 * {@link MobileBottomNav} and publishes `--pelen-bottom-nav-inset` automatically.
 * On desktop (`>= 48rem`), the shell automatically reserves `--pelen-chat-inset` on its right edge
 * (in both `"sidebar"` and `"header"` layouts) when a {@link ChatSidebar} opens with `mode="push"`.
 * @example
 * ```tsx
 * import { createSignal } from "solid-js";
 * import { AppShell, IconMessage, PageHeader } from "@pelen/kit/ui";
 *
 * export function Layout() {
 *   const [path, setPath] = createSignal("/chat");
 *   return (
 *     <AppShell
 *       brand={<span class="font-semibold">Acme AI</span>}
 *       currentPath={path()}
 *       link={(props) => <a {...props} onClick={(event) => { event.preventDefault(); props.onClick?.(event); setPath(props.href); }} />}
 *       nav={[
 *         { title: "App", items: [{ href: "/", label: "Dashboard", match: "exact" }, { href: "/chat", label: "Assistant", icon: IconMessage }] },
 *       ]}
 *     >
 *       <PageHeader title="Assistant" />
 *     </AppShell>
 *   );
 * }
 * ```
 */
export function AppShell(props: AppShellProps): JSX.Element {
  const ui = usePelenUi();
  const [local] = splitProps(props, [
    "brand",
    "nav",
    "currentPath",
    "link",
    "layout",
    "mobileNav",
    "mobileNavItems",
    "navVariant",
    "fillViewport",
    "footer",
    "topbarActions",
    "headerActions",
    "statusStrip",
    "headerStrip",
    "footerStrip",
    "mainClass",
    "class",
    "children",
  ]);
  const [drawerOpen, setDrawerOpen] = createSignal(false);
  const isDesktop = useIsDesktop();
  const resolvedHeaderStrip = children(() => local.headerStrip);
  const resolvedFooterStrip = children(() => local.footerStrip);

  const layout = (): AppShellLayout => local.layout ?? "sidebar";
  const mobileNav = (): AppShellMobileNav => local.mobileNav ?? "drawer";
  const isBottomBar = () => mobileNav() === "bottom-bar";
  const fillViewport = () => Boolean(local.fillViewport);
  const mobileNavSource = () => local.mobileNavItems ?? local.nav;
  const showDesktopNav = () => (isBottomBar() ? isDesktop() : !drawerOpen());
  const showMobileBottomNav = () => isBottomBar() && !isDesktop();

  createEffect(
    on(
      () => local.currentPath,
      () => setDrawerOpen(false),
      { defer: true },
    ),
  );

  createEffect(() => {
    if (isDesktop() || isBottomBar()) setDrawerOpen(false);
  });

  const mainClass = () =>
    cn(
      "min-w-0 flex-1",
      fillViewport() && "flex min-h-0 flex-col overflow-hidden",
      local.mainClass,
    );

  const renderContentBands = () => (
    <>
      <Show when={hasResolvedContent(resolvedHeaderStrip())}>
        <div
          role="region"
          aria-label={ui.messages().shell.headerStatus}
          class="shrink-0 border-b border-border bg-card/50 px-4 py-2 md:px-6"
        >
          {resolvedHeaderStrip()}
        </div>
      </Show>
      <main class={mainClass()}>{local.children}</main>
      <Show when={hasResolvedContent(resolvedFooterStrip())}>
        <footer class="shrink-0 border-t border-border bg-card/50 px-4 py-2 md:px-6">
          {resolvedFooterStrip()}
        </footer>
      </Show>
      <Show when={showMobileBottomNav()}>
        <MobileBottomNav
          nav={mobileNavSource()}
          currentPath={local.currentPath}
          link={local.link}
        />
      </Show>
    </>
  );

  const renderDrawerContent = (allowDefaultFooter: boolean) => (
    <SheetContent side="left" class="p-0">
      <SheetTitle class="sr-only">{ui.messages().shell.navigation}</SheetTitle>
      <Show when={drawerOpen()}>
        <div class="flex-1 overflow-y-auto px-2 pb-3 pt-14">
          <SidebarNav
            nav={local.nav}
            currentPath={local.currentPath}
            link={local.link}
            size="mobile"
            label={ui.messages().shell.mobileNav}
            onNavigate={() => setDrawerOpen(false)}
          />
        </div>
        <ShellFooter
          footer={local.footer}
          themeMode="popover"
          allowDefault={allowDefaultFooter}
        />
      </Show>
    </SheetContent>
  );

  const resolvedHeaderActions = createMemo(() => {
    if (layout() !== "header") {
      return undefined;
    }
    const header = local.headerActions;
    if (header === null || header === false) {
      return undefined;
    }
    if (header !== undefined) {
      return header;
    }
    const topbar = local.topbarActions;
    if (topbar !== undefined) {
      return topbar;
    }
    return <ThemeSwitcher align="end" />;
  });

  const resolvedSidebarMobileActions = createMemo(() => {
    if (layout() !== "sidebar" || !isBottomBar()) {
      return undefined;
    }
    const topbar = local.topbarActions;
    if (topbar !== undefined) {
      return topbar;
    }
    if (!isDesktop() && isPropOmitted(props, "footer")) {
      return <ThemeSwitcher mode="sheet" />;
    }
    return undefined;
  });

  return (
    <Show
      when={layout() === "header"}
      fallback={
        <div
          class={cn(
            "flex bg-background text-foreground md:pr-[var(--pelen-chat-inset,0px)] md:transition-[padding-right] md:duration-[var(--pelen-chat-transition-duration,200ms)] md:ease-[var(--ease-out-expo)]",
            fillViewport() ? "h-dvh overflow-hidden" : "min-h-dvh",
            local.class,
          )}
        >
          <aside
            aria-hidden={drawerOpen() ? "true" : undefined}
            class="hidden w-60 shrink-0 flex-col border-r border-border bg-card md:flex"
          >
            <div class="sticky top-0 flex h-dvh max-h-full flex-col">
              <div class="flex h-14 shrink-0 items-center border-b border-border px-4 font-semibold text-foreground">
                <Show when={isDesktop()}>{local.brand}</Show>
              </div>
              <div class="min-h-0 flex-1 overflow-y-auto px-2 py-3">
                <Show when={showDesktopNav()}>
                  <SidebarNav
                    nav={local.nav}
                    currentPath={local.currentPath}
                    link={local.link}
                    size="desktop"
                    label={ui.messages().shell.mainNav}
                  />
                </Show>
              </div>
              <Show when={showDesktopNav()}>
                <ShellFooter footer={local.footer} themeMode="popover" />
              </Show>
            </div>
          </aside>

          <Show
            when={!isBottomBar()}
            fallback={
              <div class="flex min-h-0 min-w-0 flex-1 flex-col">
                <MobileTopbar
                  brand={<Show when={!isDesktop()}>{local.brand}</Show>}
                  hideMenu
                  actions={resolvedSidebarMobileActions()}
                />
                {renderContentBands()}
              </div>
            }
          >
            <Sheet open={drawerOpen()} onOpenChange={setDrawerOpen}>
              <div class="flex min-h-0 min-w-0 flex-1 flex-col">
                <MobileTopbar
                  brand={<Show when={!isDesktop()}>{local.brand}</Show>}
                  menuTrigger={
                    <SheetTrigger
                      aria-label={ui.messages().shell.openNavigation}
                      class={buttonVariants({ variant: "ghost", size: "icon" })}
                    >
                      <IconMenu />
                    </SheetTrigger>
                  }
                  actions={local.topbarActions}
                />
                {renderContentBands()}
              </div>
              {renderDrawerContent(true)}
            </Sheet>
          </Show>
        </div>
      }
    >
      <div
        class={cn(
          "flex flex-col bg-background text-foreground md:pr-[var(--pelen-chat-inset,0px)] md:transition-[padding-right] md:duration-[var(--pelen-chat-transition-duration,200ms)] md:ease-[var(--ease-out-expo)]",
          fillViewport() ? "h-dvh overflow-hidden" : "min-h-dvh",
          local.class,
        )}
      >
        <Show
          when={!isBottomBar()}
          fallback={
            <>
              <AppHeader
                brand={local.brand}
                nav={local.nav}
                currentPath={local.currentPath}
                link={local.link}
                navVariant={local.navVariant}
                hideNav={!showDesktopNav()}
                statusStrip={local.statusStrip}
                actions={resolvedHeaderActions()}
              />
              {renderContentBands()}
            </>
          }
        >
          <Sheet open={drawerOpen()} onOpenChange={setDrawerOpen}>
            <AppHeader
              brand={local.brand}
              nav={local.nav}
              currentPath={local.currentPath}
              link={local.link}
              navVariant={local.navVariant}
              hideNav={!showDesktopNav()}
              menuTrigger={
                <SheetTrigger
                  aria-label={ui.messages().shell.openNavigation}
                  class={buttonVariants({ variant: "ghost", size: "icon" })}
                >
                  <IconMenu />
                </SheetTrigger>
              }
              statusStrip={local.statusStrip}
              actions={resolvedHeaderActions()}
            />
            {renderContentBands()}
            {renderDrawerContent(false)}
          </Sheet>
        </Show>
      </div>
    </Show>
  );
}

import {
  children,
  createEffect,
  createMemo,
  createSignal,
  on,
  onCleanup,
  Show,
  splitProps,
  type JSX,
} from "solid-js";
import { cn } from "../cn.js";
import { usePelenUi } from "../i18n/index.js";
import { IconMenu, IconPanelLeftClose, IconPanelLeftOpen } from "../icons.js";
import { buttonVariants } from "../primitives/button.js";
import { Sheet, SheetContent, SheetTitle, SheetTrigger } from "../primitives/sheet.js";
import { Tooltip, TooltipContent, TooltipTrigger } from "../primitives/tooltip.js";
import { ThemeSwitcher, type ThemeSwitcherMode } from "../theme/theme-switcher.js";
import { ThemeSwitcherModeContext } from "../theme/theme-switcher-context.js";
import { AppHeader } from "./app-header.js";
import { MobileBottomNav } from "./mobile-bottom-nav.js";
import { MobileTopbar } from "./mobile-topbar.js";
import { hasResolvedContent, isPropOmitted, useIsDesktop } from "./nav-utils.js";
import { SidebarNav, type NavItem, type NavSection, type ShellLink } from "./sidebar-nav.js";
import type { TopNavVariant } from "./top-nav.js";

const SIDEBAR_INSET_PROP = "--pelen-sidebar-inset";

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
  /**
   * Optional compact brand mark (such as an icon-only logo) shown at the top of the desktop
   * sidebar when `collapsible` is enabled and the sidebar is collapsed. Pass `null` to omit the
   * brand mark while collapsed; when `undefined`, a compact clipped presentation of `brand` is shown.
   */
  collapsedBrand?: JSX.Element;
  /** Flat list of navigation items or grouped navigation sections. */
  nav: NavItem[] | NavSection[];
  /** Current active route pathname; changing it closes the mobile navigation drawer. */
  currentPath: string;
  /** Custom router link component passed through to {@link SidebarNav}, {@link TopNav}, and {@link MobileBottomNav}. */
  link?: ShellLink;
  /**
   * Desktop layout mode:
   * - `"sidebar"` (default): viewport-anchored left sidebar (`>= 48rem`) and {@link MobileTopbar} (`< 48rem`).
   * - `"header"`: full-width sticky {@link AppHeader} with inline {@link TopNav}.
   * @default "sidebar"
   */
  layout?: AppShellLayout;
  /**
   * Enables a collapse/expand toggle in the desktop `"sidebar"` header so users can minimize the
   * sidebar to a compact icon-only rail. Has no effect on mobile drawers or `layout="header"`.
   * @default false
   */
  collapsible?: boolean;
  /** Controlled collapsed state for the desktop sidebar (applies when `collapsible` is `true`). */
  collapsed?: boolean;
  /**
   * Initial collapsed state for uncontrolled desktop sidebar collapsing (applies when `collapsible`
   * is `true` and `collapsed` is `undefined`).
   * @default false
   */
  defaultCollapsed?: boolean;
  /** Called with the next collapsed state when the desktop sidebar collapse/expand toggle is activated. */
  onCollapsedChange?: (collapsed: boolean) => void;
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
  /**
   * Optional compact footer rendered in the desktop sidebar when `collapsible` is enabled and
   * the sidebar is collapsed. Pass `null` to omit the footer while collapsed; when `undefined`,
   * falls back to `footer` (or the default {@link ThemeSwitcher}) centered inside the rail.
   */
  collapsedFooter?: JSX.Element;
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
  collapsedFooter?: JSX.Element;
  hasCollapsedFooter?: boolean;
  themeMode?: ThemeSwitcherMode;
  allowDefault?: boolean;
  compact?: boolean;
}): JSX.Element {
  const customFooter = createMemo(() => {
    if (props.hasCollapsedFooter && props.compact) {
      const collapsedValue = props.collapsedFooter;
      if (collapsedValue !== undefined) {
        return collapsedValue;
      }
    }
    return props.footer;
  });
  const shouldRender = () => {
    const value = customFooter();
    if (value === null || value === false) return false;
    if (value === undefined) return props.allowDefault !== false;
    return true;
  };
  return (
    <Show when={shouldRender()}>
      <div
        class={cn(
          "border-t border-border",
          props.compact ? "flex items-center justify-center px-2 py-3" : "p-3",
        )}
      >
        {customFooter() === undefined ? (
          <ThemeSwitcher mode={props.themeMode ?? "auto"} align={props.compact ? "start" : undefined} />
        ) : (
          customFooter()
        )}
      </div>
    </Show>
  );
}

function ShellFooter(props: {
  footer: JSX.Element;
  collapsedFooter?: JSX.Element;
  hasCollapsedFooter?: boolean;
  themeMode?: ThemeSwitcherMode;
  allowDefault?: boolean;
  compact?: boolean;
}): JSX.Element {
  return (
    <ThemeSwitcherModeContext.Provider value={props.themeMode}>
      <ShellFooterInner
        footer={props.footer}
        collapsedFooter={props.collapsedFooter}
        hasCollapsedFooter={props.hasCollapsedFooter}
        themeMode={props.themeMode}
        allowDefault={props.allowDefault}
        compact={props.compact}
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
 * On desktop (`>= 48rem`), the sidebar layout publishes its rail width as `--pelen-sidebar-inset`, and the shell automatically reserves `--pelen-chat-inset` on its right edge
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
    "collapsedBrand",
    "nav",
    "currentPath",
    "link",
    "layout",
    "collapsible",
    "collapsed",
    "defaultCollapsed",
    "onCollapsedChange",
    "mobileNav",
    "mobileNavItems",
    "navVariant",
    "fillViewport",
    "footer",
    "collapsedFooter",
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
  const [internalCollapsed, setInternalCollapsed] = createSignal(Boolean(local.defaultCollapsed));
  const isDesktop = useIsDesktop();
  const resolvedHeaderStrip = children(() => local.headerStrip);
  const resolvedFooterStrip = children(() => local.footerStrip);

  const layout = (): AppShellLayout => local.layout ?? "sidebar";
  const mobileNav = (): AppShellMobileNav => local.mobileNav ?? "drawer";
  const isBottomBar = () => mobileNav() === "bottom-bar";
  const fillViewport = () => Boolean(local.fillViewport);
  const isCollapsible = () => layout() === "sidebar" && Boolean(local.collapsible);
  const isCollapsed = () =>
    isCollapsible() &&
    (local.collapsed !== undefined ? local.collapsed : internalCollapsed());
  // Floating controls anchored on the left (FloatingVadButton) stay clear of the desktop rail.
  createEffect(() => {
    if (typeof document === "undefined" || layout() !== "sidebar" || !isDesktop()) return;
    const root = document.documentElement;
    root.style.setProperty(SIDEBAR_INSET_PROP, isCollapsed() ? "4rem" : "15rem");
    onCleanup(() => root.style.removeProperty(SIDEBAR_INSET_PROP));
  });
  const updateCollapsed = (next: boolean): void => {
    if (local.collapsed === undefined) {
      setInternalCollapsed(next);
    }
    local.onCollapsedChange?.(next);
  };
  const mobileNavSource = () => local.mobileNavItems ?? local.nav;
  const showDesktopNav = () => (isBottomBar() ? isDesktop() : !drawerOpen());
  const showMobileBottomNav = () => isBottomBar() && !isDesktop();
  const desktopCollapsedBrand = createMemo(() =>
    isDesktop() && isCollapsed() ? local.collapsedBrand : undefined,
  );
  const showCollapsedBrandSlot = () => {
    const value = desktopCollapsedBrand();
    return value !== null && value !== false;
  };
  const hasCollapsedFooterProp = () => !isPropOmitted(props, "collapsedFooter");
  const sidebarContentColumnClass = () =>
    cn(
      "flex min-h-0 min-w-0 flex-1 flex-col md:transition-[padding-left] md:duration-200 md:ease-[var(--ease-out-expo)] motion-reduce:transition-none",
      isCollapsed() ? "md:pl-16" : "md:pl-60",
    );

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
    <SheetContent side="left" class="gap-0 p-0">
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
            data-collapsed={isCollapsed() ? "true" : undefined}
            class={cn(
              "hidden shrink-0 flex-col overflow-x-hidden border-r border-border bg-card md:fixed md:inset-y-0 md:left-0 md:z-30 md:flex md:transition-[width] md:duration-200 md:ease-[var(--ease-out-expo)] motion-reduce:transition-none",
              isCollapsed() ? "w-16" : "w-60",
            )}
          >
            <div class="flex h-full min-h-0 flex-col">
              <div
                class={cn(
                  "flex shrink-0 border-b border-border font-semibold text-foreground",
                  isCollapsed()
                    ? showCollapsedBrandSlot()
                      ? "flex-col items-center gap-1.5 px-2 py-2.5"
                      : "h-14 items-center justify-center px-2"
                    : cn("h-14 items-center justify-between gap-2", isCollapsible() ? "px-3" : "px-4"),
                )}
              >
                <Show when={isDesktop()}>
                  <Show
                    when={isCollapsed()}
                    fallback={
                      <div class="-m-1.5 flex min-w-0 flex-1 items-center overflow-hidden p-1.5 whitespace-nowrap">
                        {local.brand}
                      </div>
                    }
                  >
                    <Show when={showCollapsedBrandSlot()}>
                      <Show
                        when={desktopCollapsedBrand() !== undefined}
                        fallback={
                          <div class="inline-flex max-w-12 items-center overflow-hidden whitespace-nowrap">
                            {local.brand}
                          </div>
                        }
                      >
                        <div class="inline-flex items-center justify-center">
                          {desktopCollapsedBrand()}
                        </div>
                      </Show>
                    </Show>
                  </Show>
                </Show>
                <Show when={isCollapsible()}>
                  <Tooltip placement="right" gutter={8} openDelay={150} closeDelay={100}>
                    <TooltipTrigger
                      type="button"
                      aria-label={
                        isCollapsed()
                          ? ui.messages().shell.expandSidebar
                          : ui.messages().shell.collapseSidebar
                      }
                      aria-expanded={!isCollapsed()}
                      onClick={() => updateCollapsed(!isCollapsed())}
                      class={cn(
                        buttonVariants({ variant: "ghost", size: "icon" }),
                        "size-8 shrink-0 text-muted-foreground hover:text-foreground",
                      )}
                    >
                      <Show when={isCollapsed()} fallback={<IconPanelLeftClose size={16} />}>
                        <IconPanelLeftOpen size={16} />
                      </Show>
                    </TooltipTrigger>
                    <TooltipContent>
                      {isCollapsed()
                        ? ui.messages().shell.expandSidebar
                        : ui.messages().shell.collapseSidebar}
                    </TooltipContent>
                  </Tooltip>
                </Show>
              </div>
              <div class="min-h-0 flex-1 overflow-y-auto overscroll-contain px-2 py-3 pelen-scrollbar">
                <Show when={showDesktopNav()}>
                  <SidebarNav
                    nav={local.nav}
                    currentPath={local.currentPath}
                    link={local.link}
                    size="desktop"
                    collapsed={isCollapsed()}
                    label={ui.messages().shell.mainNav}
                  />
                </Show>
              </div>
              <Show when={showDesktopNav()}>
                <ShellFooter
                  footer={local.footer}
                  collapsedFooter={local.collapsedFooter}
                  hasCollapsedFooter={hasCollapsedFooterProp()}
                  themeMode="popover"
                  compact={isCollapsed()}
                />
              </Show>
            </div>
          </aside>

          <Show
            when={!isBottomBar()}
            fallback={
              <div class={sidebarContentColumnClass()}>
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
              <div class={sidebarContentColumnClass()}>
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

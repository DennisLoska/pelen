import {
  children,
  createEffect,
  createMemo,
  createSignal,
  on,
  onCleanup,
  onMount,
  Show,
  splitProps,
  type Accessor,
  type JSX,
} from "solid-js";
import { cn } from "../cn.js";
import { usePelenUi } from "../i18n/index.js";
import { IconMenu } from "../icons.js";
import { buttonVariants } from "../primitives/button.js";
import { Sheet, SheetContent, SheetTitle, SheetTrigger } from "../primitives/sheet.js";
import { ThemeSwitcher, type ThemeSwitcherMode } from "../theme/theme-switcher.js";
import { ThemeSwitcherModeContext } from "../theme/theme-switcher-context.js";
import { MobileTopbar } from "./mobile-topbar.js";
import { SidebarNav, type NavItem, type NavSection, type ShellLink } from "./sidebar-nav.js";

const DESKTOP_MEDIA_QUERY = "(min-width: 48rem)";

/** Props for {@link AppShell}. */
export interface AppShellProps {
  /**
   * Brand mark or application title rendered live in the desktop sidebar (`>= 48rem`)
   * or in the mobile topbar (`< 48rem`) with single slot ownership.
   */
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
  /** Optional status or telemetry strip rendered above `<main>`. */
  headerStrip?: JSX.Element;
  /** Optional status or telemetry strip rendered below `<main>`. */
  footerStrip?: JSX.Element;
  /** Additional classes merged onto the root shell container. */
  class?: string;
  /** Main page content rendered inside `<main>`. */
  children: JSX.Element;
}

function ShellFooterInner(props: {
  footer: JSX.Element;
  themeMode?: ThemeSwitcherMode;
}): JSX.Element {
  const customFooter = createMemo(() => props.footer);
  return (
    <Show when={customFooter() !== null && customFooter() !== false}>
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

function ShellFooter(props: { footer: JSX.Element; themeMode?: ThemeSwitcherMode }): JSX.Element {
  return (
    <ThemeSwitcherModeContext.Provider value={props.themeMode}>
      <ShellFooterInner footer={props.footer} themeMode={props.themeMode} />
    </ThemeSwitcherModeContext.Provider>
  );
}

function hasResolvedContent(value: JSX.Element): boolean {
  if (Array.isArray(value)) {
    return value.some(hasResolvedContent);
  }
  return value !== undefined && value !== null && typeof value !== "boolean" && value !== "";
}

function useIsDesktop(): Accessor<boolean> {
  const [isDesktop, setIsDesktop] = createSignal(true);
  onMount(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
      return;
    }
    const media = window.matchMedia(DESKTOP_MEDIA_QUERY);
    setIsDesktop(media.matches);
    const handleChange = (event: MediaQueryListEvent) => setIsDesktop(event.matches);
    media.addEventListener("change", handleChange);
    onCleanup(() => media.removeEventListener("change", handleChange));
  });
  return isDesktop;
}

/**
 * Responsive, router-agnostic application layout with a desktop sidebar and mobile navigation drawer.
 *
 * @remarks
 * Below `48rem` the navigation moves into a {@link Sheet} drawer opened from the {@link MobileTopbar}; the drawer closes when `currentPath` changes or the viewport grows to desktop width.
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
    "footer",
    "topbarActions",
    "headerStrip",
    "footerStrip",
    "class",
    "children",
  ]);
  const [drawerOpen, setDrawerOpen] = createSignal(false);
  const isDesktop = useIsDesktop();
  const resolvedHeaderStrip = children(() => local.headerStrip);
  const resolvedFooterStrip = children(() => local.footerStrip);

  createEffect(
    on(
      () => local.currentPath,
      () => setDrawerOpen(false),
      { defer: true },
    ),
  );

  createEffect(() => {
    if (isDesktop()) setDrawerOpen(false);
  });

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
                label={ui.messages().shell.mainNav}
              />
            </Show>
          </div>
          <Show when={!drawerOpen()}>
            <ShellFooter footer={local.footer} themeMode="popover" />
          </Show>
        </div>
      </aside>

      <Sheet open={drawerOpen()} onOpenChange={setDrawerOpen}>
        <div class="flex min-w-0 flex-1 flex-col">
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
          <Show when={hasResolvedContent(resolvedHeaderStrip())}>
            <div
              role="region"
              aria-label={ui.messages().shell.headerStatus}
              class="shrink-0 border-b border-border bg-card/50 px-4 py-2"
            >
              {resolvedHeaderStrip()}
            </div>
          </Show>
          <main class="flex-1">{local.children}</main>
          <Show when={hasResolvedContent(resolvedFooterStrip())}>
            <footer class="shrink-0 border-t border-border bg-card/50 px-4 py-2">
              {resolvedFooterStrip()}
            </footer>
          </Show>
        </div>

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
            <ShellFooter footer={local.footer} themeMode="popover" />
          </Show>
        </SheetContent>
      </Sheet>
    </div>
  );
}

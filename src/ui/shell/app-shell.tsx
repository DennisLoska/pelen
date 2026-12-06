import {
  children,
  createEffect,
  createMemo,
  createSignal,
  on,
  Show,
  splitProps,
  type JSX,
  type ResolvedChildren,
} from "solid-js";
import { cn } from "../cn.js";
import { IconMenu } from "../icons.js";
import { buttonVariants } from "../primitives/button.js";
import { Sheet, SheetContent, SheetTitle, SheetTrigger } from "../primitives/sheet.js";
import { ThemeSwitcher } from "../theme/theme-switcher.js";
import { MobileTopbar } from "./mobile-topbar.js";
import { SidebarNav, type NavItem, type NavSection, type ShellLink } from "./sidebar-nav.js";

/** Props for {@link AppShell}. */
export interface AppShellProps {
  /**
   * Brand mark or application title shown in the desktop sidebar and mirrored in the mobile topbar.
   * The sidebar owns the live nodes; the topbar renders a static clone of DOM nodes.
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

/**
 * Mirrors a resolved brand for the mobile topbar without moving the desktop sidebar's live DOM nodes.
 * DOM nodes are cloned visually; strings, numbers, and other primitives render directly.
 */
function mirrorBrand(value: ResolvedChildren): JSX.Element {
  if (Array.isArray(value)) return value.map((entry) => mirrorBrand(entry));
  if (typeof Node !== "undefined" && value instanceof Node) return value.cloneNode(true) as Node as JSX.Element;
  return value;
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
  const brand = children(() => local.brand);
  const topbarBrand = createMemo(() => mirrorBrand(brand()));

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
          {brand()}
        </div>
        <div class="flex-1 overflow-y-auto px-2 py-3">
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
          <ShellFooter footer={local.footer} />
        </Show>
      </aside>

      <Sheet open={drawerOpen()} onOpenChange={setDrawerOpen}>
        <div class="flex min-w-0 flex-1 flex-col">
          <MobileTopbar
            brand={topbarBrand()}
            menuTrigger={
              <SheetTrigger
                aria-label="Open navigation"
                class={buttonVariants({ variant: "ghost", size: "icon" })}
              >
                <IconMenu />
              </SheetTrigger>
            }
            actions={local.topbarActions}
          />
          <main class="flex-1">{local.children}</main>
        </div>

        <SheetContent side="left" class="p-0">
          <SheetTitle class="sr-only">Navigation</SheetTitle>
          <Show when={drawerOpen()}>
            <div class="flex-1 overflow-y-auto px-2 pb-3 pt-14">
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
          </Show>
        </SheetContent>
      </Sheet>
    </div>
  );
}

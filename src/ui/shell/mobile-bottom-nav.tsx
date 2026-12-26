import { createEffect, createMemo, For, onCleanup, Show, splitProps, type JSX } from "solid-js";
import { Dynamic } from "solid-js/web";
import { cn } from "../cn.js";
import { usePelenUi } from "../i18n/index.js";
import {
  DefaultShellLink,
  flattenNavItems,
  hasActiveDescendant,
  useIsDesktop,
} from "./nav-utils.js";
import { isNavItemActive, type NavItem, type NavSection, type ShellLink } from "./sidebar-nav.js";

const BOTTOM_NAV_INSET_PROP = "--pelen-bottom-nav-inset";
const DEFAULT_BOTTOM_NAV_INSET = "calc(3.75rem + env(safe-area-inset-bottom, 0px))";

const activeBottomNavInsets = new Map<symbol, string>();

function syncBottomNavInset(): void {
  if (typeof document === "undefined") {
    return;
  }
  let latest: string | undefined;
  for (const value of activeBottomNavInsets.values()) {
    latest = value;
  }
  if (latest !== undefined) {
    document.documentElement.style.setProperty(BOTTOM_NAV_INSET_PROP, latest);
  } else {
    document.documentElement.style.removeProperty(BOTTOM_NAV_INSET_PROP);
  }
}

/** Props for {@link MobileBottomNav}. */
export interface MobileBottomNavProps {
  /** Flat list of navigation items or grouped navigation sections; navigable items with an `href` are rendered. */
  nav: NavItem[] | NavSection[];
  /** Current active route pathname used to highlight the matching link with `aria-current="page"`. */
  currentPath: string;
  /** Custom router link component. Defaults to a native `<a>` element. */
  link?: ShellLink;
  /** Accessible name for the `<nav>` landmark. Defaults to localized `"Mobile navigation"`. */
  label?: string;
  /** Optional callback invoked when a navigation link is clicked. */
  onNavigate?: () => void;
  /**
   * Hides the bar at desktop widths (`>= 48rem`, `md:hidden`) and only publishes
   * `--pelen-bottom-nav-inset` below `48rem` when `true`. Set to `false` to keep
   * the bar visible at every viewport width.
   * @default true
   */
  responsive?: boolean;
  /**
   * Publishes `--pelen-bottom-nav-inset` on `document.documentElement` while visible so
   * floating elements such as {@link ChatLauncher} and {@link Toaster} clear the bar.
   * Set to `false` for static or embedded previews.
   * @default true
   */
  publishInset?: boolean;
  /** Additional classes merged onto the `<nav>` element. */
  class?: string;
}

/**
 * Sticky mobile bottom navigation bar with icons, compact labels, active indicators,
 * optional badges, and `env(safe-area-inset-bottom)` padding.
 *
 * @remarks
 * While visible, publishes `--pelen-bottom-nav-inset` on `document.documentElement` so floating
 * elements such as {@link ChatLauncher} and {@link Toaster} automatically clear the bar.
 * @example
 * ```tsx
 * import { IconCheck, IconMessage, MobileBottomNav } from "@pelen/kit/ui";
 *
 * export function BottomBar() {
 *   return (
 *     <MobileBottomNav
 *       currentPath="/chat"
 *       nav={[
 *         { href: "/", label: "Tasks", icon: IconCheck, match: "exact" },
 *         { href: "/chat", label: "AI Copilot", shortLabel: "Chat", icon: IconMessage },
 *       ]}
 *     />
 *   );
 * }
 * ```
 */
export function MobileBottomNav(props: MobileBottomNavProps): JSX.Element {
  const ui = usePelenUi();
  const [local] = splitProps(props, [
    "nav",
    "currentPath",
    "link",
    "label",
    "onNavigate",
    "responsive",
    "publishInset",
    "class",
  ]);
  const items = createMemo(() => flattenNavItems(local.nav));
  const isDesktop = useIsDesktop();
  const isResponsive = () => local.responsive !== false;
  const isInsetActive = () =>
    local.publishInset !== false && items().length > 0 && (!isResponsive() || !isDesktop());
  const linkComponent = (): ShellLink => local.link ?? DefaultShellLink;

  let navEl: HTMLElement | undefined;

  createEffect(() => {
    if (!isInsetActive() || typeof document === "undefined") {
      return;
    }
    const token = Symbol("pelen-bottom-nav");
    const measure = (): void => {
      const measured = navEl ? Math.round(navEl.getBoundingClientRect().height) : 0;
      activeBottomNavInsets.set(token, measured > 0 ? `${measured}px` : DEFAULT_BOTTOM_NAV_INSET);
      syncBottomNavInset();
    };

    measure();

    let observer: ResizeObserver | undefined;
    if (navEl && typeof ResizeObserver !== "undefined") {
      observer = new ResizeObserver(measure);
      observer.observe(navEl);
    }

    onCleanup(() => {
      observer?.disconnect();
      activeBottomNavInsets.delete(token);
      syncBottomNavInset();
    });
  });

  return (
    <Show when={items().length > 0}>
      <nav
        ref={(el) => (navEl = el)}
        aria-label={local.label ?? ui.messages().shell.mobileNav}
        class={cn(
          "sticky bottom-0 z-30 w-full shrink-0 border-t border-border bg-background/90 pb-[env(safe-area-inset-bottom,0px)] backdrop-blur",
          isResponsive() && "md:hidden",
          local.class,
        )}
      >
        <ul class="mx-auto flex w-full max-w-screen-md items-stretch overflow-x-auto px-1">
          <For each={items()}>
            {(item) => {
              const active = () =>
                isNavItemActive(item, local.currentPath) ||
                hasActiveDescendant(item.children, local.currentPath, isNavItemActive);
              const text = () => item.shortLabel ?? item.label;
              return (
                <li class="flex min-w-[3.75rem] flex-1">
                  <Dynamic
                    component={linkComponent()}
                    href={item.href!}
                    aria-current={active() ? "page" : undefined}
                    onClick={() => local.onNavigate?.()}
                    class={cn(
                      "relative flex min-h-[3.75rem] w-full flex-col items-center justify-center gap-1 rounded-md px-1.5 py-1.5 text-[0.6875rem] font-medium leading-none text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
                      active() && "font-semibold text-foreground",
                    )}
                  >
                    <Show when={active()}>
                      <span
                        aria-hidden="true"
                        class="absolute inset-x-3 top-0 h-0.5 rounded-b-full bg-primary"
                      />
                    </Show>
                    <Show
                      when={item.icon}
                      fallback={
                        <span class="flex max-w-full items-center gap-1">
                          <span class="truncate">{text()}</span>
                          <Show when={item.badge}>
                            <span class="shrink-0">{item.badge}</span>
                          </Show>
                        </span>
                      }
                    >
                      {(Icon) => (
                        <>
                          <span
                            class={cn(
                              "relative inline-flex h-7 min-w-10 items-center justify-center rounded-full px-2 transition-colors",
                              active() && "bg-accent text-accent-foreground",
                            )}
                          >
                            <Dynamic component={Icon()} size={18} />
                            <Show when={item.badge}>
                              <span class="pointer-events-none absolute -top-1 -right-1.5 shrink-0 scale-90">
                                {item.badge}
                              </span>
                            </Show>
                          </span>
                          <span class="max-w-full truncate">{text()}</span>
                        </>
                      )}
                    </Show>
                  </Dynamic>
                </li>
              );
            }}
          </For>
        </ul>
      </nav>
    </Show>
  );
}

import { children, Show, splitProps, type JSX } from "solid-js";
import { cn } from "../cn.js";
import { usePelenUi } from "../i18n/index.js";
import { hasResolvedContent } from "./nav-utils.js";
import type { NavItem, NavSection, ShellLink } from "./sidebar-nav.js";
import { TopNav, type TopNavVariant } from "./top-nav.js";

/** Props for {@link AppHeader}. */
export interface AppHeaderProps {
  /** Brand mark or application title aligned at the left of the header. */
  brand: JSX.Element;
  /** Optional primary navigation items or sections rendered inline via {@link TopNav} on desktop (`>= 48rem`). */
  nav?: NavItem[] | NavSection[];
  /** Current active route pathname used to highlight the matching {@link TopNav} link. */
  currentPath?: string;
  /** Custom router link component passed through to {@link TopNav}. */
  link?: ShellLink;
  /** Visual style of {@link TopNav} links: `"pills"` or `"tabs"`. @default "pills" */
  navVariant?: TopNavVariant;
  /** Accessible name for the inline {@link TopNav} landmark. Defaults to localized `"Main"`. */
  navLabel?: string;
  /** Hides the inline {@link TopNav} without removing the header (for single-slot ownership while a mobile nav is mounted). @default false */
  hideNav?: boolean;
  /** Optional callback invoked when an inline navigation link is clicked. */
  onNavigate?: () => void;
  /** Optional mobile menu trigger rendered before `brand` below `48rem` (`md:hidden`). */
  menuTrigger?: JSX.Element;
  /**
   * Optional compact status or telemetry content aligned to the right before `actions`
   * (for example `<SystemStatusStrip variant="compact" />`), shown from `lg` (`>= 64rem`) up
   * so tablet and mobile headers stay uncluttered.
   */
  statusStrip?: JSX.Element;
  /** Optional utility controls aligned at the far right (for example {@link ThemeSwitcher}). */
  actions?: JSX.Element;
  /** Additional classes merged onto the outer `<header>` element. */
  class?: string;
  /** Additional classes merged onto the inner horizontal container. */
  innerClass?: string;
}

/**
 * Full-width sticky application header with a left brand slot, inline desktop {@link TopNav},
 * and right-aligned status and utility slots.
 *
 * @example
 * ```tsx
 * import { AppHeader, IconMessage, ThemeSwitcher } from "@pelen/kit/ui";
 *
 * export function Header() {
 *   return (
 *     <AppHeader
 *       brand={<span class="font-semibold">Acme AI</span>}
 *       currentPath="/chat"
 *       nav={[
 *         { href: "/", label: "Dashboard", match: "exact" },
 *         { href: "/chat", label: "Assistant", icon: IconMessage },
 *       ]}
 *       actions={<ThemeSwitcher align="end" />}
 *     />
 *   );
 * }
 * ```
 */
export function AppHeader(props: AppHeaderProps): JSX.Element {
  const ui = usePelenUi();
  const [local] = splitProps(props, [
    "brand",
    "nav",
    "currentPath",
    "link",
    "navVariant",
    "navLabel",
    "hideNav",
    "onNavigate",
    "menuTrigger",
    "statusStrip",
    "actions",
    "class",
    "innerClass",
  ]);
  const menuTrigger = children(() => local.menuTrigger);
  const statusStrip = children(() => local.statusStrip);
  const actions = children(() => local.actions);
  const hasNav = () => Boolean(local.nav && local.nav.length > 0 && !local.hideNav);
  const hasMenuTrigger = () => hasResolvedContent(menuTrigger());
  const hasStatusStrip = () => hasResolvedContent(statusStrip());
  const hasActions = () => hasResolvedContent(actions());

  return (
    <header
      class={cn(
        "sticky top-0 z-30 w-full shrink-0 border-b border-border bg-background/85 backdrop-blur",
        local.class,
      )}
    >
      <div class={cn("flex h-14 w-full items-center gap-3 px-4 md:gap-4 md:px-6", local.innerClass)}>
        <div class="flex min-w-0 shrink-0 items-center gap-2">
          <Show when={hasMenuTrigger()}>
            <div class="shrink-0 md:hidden">{menuTrigger()}</div>
          </Show>
          <div class="flex min-w-0 items-center font-semibold text-foreground">{local.brand}</div>
        </div>

        <Show when={hasNav()}>
          <div class="hidden min-w-0 flex-1 items-center md:flex">
            <TopNav
              nav={local.nav!}
              currentPath={local.currentPath ?? ""}
              link={local.link}
              variant={local.navVariant}
              label={local.navLabel}
              onNavigate={local.onNavigate}
            />
          </div>
        </Show>

        <Show when={hasStatusStrip() || hasActions()}>
          <div class="ml-auto flex shrink-0 items-center gap-2">
            <Show when={hasStatusStrip()}>
              <div
                role="region"
                aria-label={ui.messages().shell.headerStatus}
                class="hidden shrink-0 items-center lg:flex"
              >
                {statusStrip()}
              </div>
            </Show>
            <Show when={hasActions()}>
              <div class="flex shrink-0 items-center gap-1.5">{actions()}</div>
            </Show>
          </div>
        </Show>
      </div>
    </header>
  );
}

import { createMemo, For, Show, splitProps, type Component, type JSX } from "solid-js";
import { Dynamic } from "solid-js/web";
import { cn } from "../cn.js";
import type { IconProps } from "../icons.js";

/** Single navigation item rendered inside {@link SidebarNav}. */
export interface NavItem {
  /** Destination path or URL for the navigation item. */
  href: string;
  /** Visible label for the navigation link. */
  label: string;
  /** Optional leading icon component. */
  icon?: Component<IconProps>;
  /** Optional trailing badge or counter element. */
  badge?: JSX.Element;
  /** Path matching strategy for active state. @default "prefix" */
  match?: "exact" | "prefix";
}

/** Grouped section of {@link NavItem} entries with an optional heading. */
export interface NavSection {
  /** Optional section heading rendered above the group's links. */
  title?: string;
  /** Navigation items belonging to this section. */
  items: NavItem[];
}

/** Props passed to a custom router link component via the `link` seam. */
export interface ShellLinkProps {
  /** Destination href for the link. */
  href: string;
  /** Computed styling classes for the link. */
  class?: string;
  /** Marks the active navigation link when matching the current route. */
  "aria-current"?: "page";
  /** Click handler invoked when the link is activated. */
  onClick?: (e: MouseEvent) => void;
  /** Link label, icon, active indicator, and optional badge. */
  children: JSX.Element;
}

/** Router-agnostic link component accepted by {@link AppShell} and {@link SidebarNav}. */
export type ShellLink = Component<ShellLinkProps>;

/** Props for {@link SidebarNav}. */
export interface SidebarNavProps {
  /** Flat list of navigation items or grouped navigation sections. */
  nav: NavItem[] | NavSection[];
  /** Current active route pathname used to highlight the matching link. */
  currentPath: string;
  /** Custom router link component. Defaults to a native `<a>` element. */
  link?: ShellLink;
  /** Density variant for desktop sidebar or touch-friendly mobile drawer links. @default "desktop" */
  size?: "desktop" | "mobile";
  /** Accessible name for the `<nav>` landmark. @default "Main" */
  label?: string;
  /** Optional callback invoked when a navigation link is clicked. */
  onNavigate?: () => void;
}

function normalizePath(path: string): string {
  const pathname = path.replace(/[?#].*$/, "");
  return pathname.replace(/\/+$/, "") || "/";
}

/**
 * Returns `true` when `item` matches `currentPath` using exact or segment-prefix rules.
 * Query strings, hash fragments, and trailing slashes are ignored on both sides.
 *
 * @param item - Navigation item whose `href` and `match` strategy are tested.
 * @param currentPath - Current route pathname, optionally with a query string or hash.
 * @returns `true` when the item should render as the active link.
 * @remarks
 * An `href` of `"/"` always matches exactly; `"prefix"` matching only accepts whole path segments (`/chat` matches `/chat/42` but not `/chatter`).
 * @example
 * ```ts
 * import { isNavItemActive } from "@pelen/kit/ui";
 *
 * const chat = isNavItemActive({ href: "/chat", label: "Chat" }, "/chat/42?tab=tools"); // true
 * const home = isNavItemActive({ href: "/", label: "Home" }, "/chat"); // false
 * const settings = isNavItemActive({ href: "/settings", label: "Settings", match: "exact" }, "/settings/ai"); // false
 * ```
 */
export function isNavItemActive(item: NavItem, currentPath: string): boolean {
  const href = normalizePath(item.href);
  const current = normalizePath(currentPath);
  if (href === "/" || item.match === "exact") {
    return current === href;
  }
  return current === href || current.startsWith(`${href}/`);
}

function isNavSection(entry: NavItem | NavSection): entry is NavSection {
  return "items" in entry;
}

function normalizeSections(nav: NavItem[] | NavSection[]): NavSection[] {
  if (nav.length === 0) return [];
  const first = nav[0];
  if (first && isNavSection(first)) {
    return nav as NavSection[];
  }
  return [{ items: nav as NavItem[] }];
}

const DefaultShellLink: ShellLink = (props) => <a {...props} />;

/**
 * Router-agnostic sidebar navigation supporting flat items, grouped sections, and active indicators.
 *
 * @example
 * ```tsx
 * import { IconMessage, SidebarNav } from "@pelen/kit/ui";
 *
 * export function Nav() {
 *   return (
 *     <SidebarNav
 *       currentPath="/chat"
 *       label="Workspace"
 *       nav={[
 *         {
 *           title: "Workspace",
 *           items: [
 *             { href: "/", label: "Dashboard", match: "exact" },
 *             { href: "/chat", label: "Assistant", icon: IconMessage },
 *           ],
 *         },
 *       ]}
 *     />
 *   );
 * }
 * ```
 */
export function SidebarNav(props: SidebarNavProps): JSX.Element {
  const [local] = splitProps(props, ["nav", "currentPath", "link", "size", "label", "onNavigate"]);
  const sections = createMemo(() => normalizeSections(local.nav));

  return (
    <nav aria-label={local.label ?? "Main"} class="flex flex-col gap-4">
      <For each={sections()}>
        {(section) => (
          <div class="flex flex-col gap-1">
            <Show when={section.title}>
              <div class="px-3 pb-1 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                {section.title}
              </div>
            </Show>
            <ul class="flex flex-col gap-0.5">
              <For each={section.items}>
                {(item) => {
                  const active = () => isNavItemActive(item, local.currentPath);
                  return (
                    <li>
                      <Dynamic
                        component={local.link ?? DefaultShellLink}
                        href={item.href}
                        aria-current={active() ? "page" : undefined}
                        onClick={() => local.onNavigate?.()}
                        class={cn(
                          "relative flex items-center gap-2 rounded-md px-3 text-sm text-muted-foreground transition-colors hover:bg-accent hover:text-accent-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                          local.size === "mobile" ? "min-h-11" : "h-9",
                          active() && "bg-accent font-medium text-accent-foreground",
                        )}
                      >
                        <Show when={active()}>
                          <span
                            aria-hidden="true"
                            class="absolute inset-y-1.5 left-0 w-1 rounded-r bg-primary"
                          />
                        </Show>
                        <Show when={item.icon}>
                          {(Icon) => <Dynamic component={Icon()} size={16} />}
                        </Show>
                        <span class="truncate">{item.label}</span>
                        <Show when={item.badge}>
                          <span class="ml-auto shrink-0">{item.badge}</span>
                        </Show>
                      </Dynamic>
                    </li>
                  );
                }}
              </For>
            </ul>
          </div>
        )}
      </For>
    </nav>
  );
}

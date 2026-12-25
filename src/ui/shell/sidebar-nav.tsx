import {
  createEffect,
  createMemo,
  createSignal,
  For,
  on,
  Show,
  splitProps,
  type Component,
  type JSX,
} from "solid-js";
import { Dynamic } from "solid-js/web";
import { cn } from "../cn.js";
import { IconChevronRight, type IconProps } from "../icons.js";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "../primitives/collapsible.js";

/** Single navigation item rendered inside {@link SidebarNav}. */
export interface NavItem {
  /** Stable key used to track expansion state across updates; defaults to `href ?? label`. */
  id?: string;
  /** Destination path or URL for the navigation link; optional when `children` are provided. */
  href?: string;
  /** Visible label for the navigation item. */
  label: string;
  /** Optional leading icon component. */
  icon?: Component<IconProps>;
  /** Optional trailing badge or counter element. */
  badge?: JSX.Element;
  /** Path matching strategy for active state. @default "prefix" */
  match?: "exact" | "prefix";
  /** Optional nested submenu items rendered inside a collapsible region. */
  children?: NavItem[];
  /** Initial expanded state when `children` are provided. @default false */
  defaultOpen?: boolean;
}

/** Grouped section of {@link NavItem} entries with an optional heading. */
export interface NavSection {
  /** Stable key used to track expansion state across updates; defaults to `title ?? index`. */
  id?: string;
  /** Optional section heading rendered above the group's links. */
  title?: string;
  /** Whether the section heading acts as a collapsible toggle when `title` is provided. @default false */
  collapsible?: boolean;
  /** Initial expanded state when `collapsible` is `true`. @default true */
  defaultOpen?: boolean;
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
 * @returns `true` when `item.href` is defined and matches `currentPath`; `false` otherwise.
 * @remarks
 * Items without an `href` (such as group-only submenu toggles) always return `false`. An `href` of `"/"` always matches exactly; `"prefix"` matching only accepts whole path segments (`/chat` matches `/chat/42` but not `/chatter`).
 * @example
 * ```ts
 * import { isNavItemActive } from "@pelen/kit/ui";
 *
 * const chat = isNavItemActive({ href: "/chat", label: "Chat" }, "/chat/42?tab=tools"); // true
 * const home = isNavItemActive({ href: "/", label: "Home" }, "/chat"); // false
 * const group = isNavItemActive({ label: "Primitives" }, "/components/button"); // false
 * ```
 */
export function isNavItemActive(item: NavItem, currentPath: string): boolean {
  if (!item.href) return false;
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

function getSectionKey(section: NavSection, index: number): string {
  return `section:${section.id ?? section.title ?? index}`;
}

function getItemKey(parentKey: string, item: NavItem, index: number): string {
  return `${parentKey}/item:${item.id ?? item.href ?? item.label}:${index}`;
}

function hasActiveDescendant(items: NavItem[] | undefined, currentPath: string): boolean {
  if (!items || items.length === 0) return false;
  for (const item of items) {
    if (isNavItemActive(item, currentPath) || hasActiveDescendant(item.children, currentPath)) {
      return true;
    }
  }
  return false;
}

function collectActiveItemKeys(
  items: NavItem[] | undefined,
  parentKey: string,
  currentPath: string,
  out: string[],
): boolean {
  if (!items || items.length === 0) return false;
  let anyActive = false;
  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    if (!item) continue;
    const itemKey = getItemKey(parentKey, item, i);
    const selfActive = isNavItemActive(item, currentPath);
    const childActive = collectActiveItemKeys(item.children, itemKey, currentPath, out);
    if (childActive) {
      out.push(itemKey);
    }
    if (selfActive || childActive) {
      anyActive = true;
    }
  }
  return anyActive;
}

function collectActiveKeys(sections: NavSection[], currentPath: string): string[] {
  const keys: string[] = [];
  for (let i = 0; i < sections.length; i++) {
    const section = sections[i];
    if (!section) continue;
    const sectionKey = getSectionKey(section, i);
    if (collectActiveItemKeys(section.items, sectionKey, currentPath, keys)) {
      if (section.collapsible && section.title) {
        keys.push(sectionKey);
      }
    }
  }
  return keys;
}

const DefaultShellLink: ShellLink = (props) => <a {...props} />;

interface NavListProps {
  items: NavItem[];
  parentKey: string;
  currentPath: string;
  link: ShellLink;
  size?: "desktop" | "mobile";
  nested?: boolean;
  onNavigate?: () => void;
  isKeyOpen: (key: string, defaultOpen: boolean, activeDescendant: boolean) => boolean;
  setKeyOpen: (key: string, open: boolean) => void;
}

function NavList(props: NavListProps): JSX.Element {
  return (
    <ul
      class={cn(
        "flex flex-col gap-0.5",
        props.nested && "mt-0.5 ml-3 border-l border-border/60 pl-2",
      )}
    >
      <For each={props.items}>
        {(item, itemIndex) => {
          const itemKey = () => getItemKey(props.parentKey, item, itemIndex());
          const active = () => isNavItemActive(item, props.currentPath);
          const childItems = () =>
            item.children && item.children.length > 0 ? item.children : undefined;
          const childActive = () => hasActiveDescendant(item.children, props.currentPath);
          const isOpen = () =>
            props.isKeyOpen(itemKey(), item.defaultOpen ?? false, childActive());

          const renderLink = (href: string, extraClass?: string) => (
            <Dynamic
              component={props.link}
              href={href}
              aria-current={active() ? "page" : undefined}
              onClick={() => props.onNavigate?.()}
              class={cn(
                "relative flex items-center gap-2 rounded-md px-3 text-sm text-muted-foreground transition-colors hover:bg-accent hover:text-accent-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                props.size === "mobile" ? "min-h-11" : "h-9",
                active() && "bg-accent font-medium text-accent-foreground",
                extraClass,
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
          );

          return (
            <li>
              <Show
                when={childItems()}
                fallback={
                  <Show
                    when={item.href}
                    fallback={
                      <div
                        class={cn(
                          "flex items-center gap-2 rounded-md px-3 text-sm text-muted-foreground",
                          props.size === "mobile" ? "min-h-11" : "h-9",
                        )}
                      >
                        <Show when={item.icon}>
                          {(Icon) => <Dynamic component={Icon()} size={16} />}
                        </Show>
                        <span class="truncate">{item.label}</span>
                        <Show when={item.badge}>
                          <span class="ml-auto shrink-0">{item.badge}</span>
                        </Show>
                      </div>
                    }
                  >
                    {(href) => renderLink(href())}
                  </Show>
                }
              >
                {(children) => (
                  <Collapsible
                    open={isOpen()}
                    onOpenChange={(open) => props.setKeyOpen(itemKey(), open)}
                  >
                    <Show
                      when={item.href}
                      fallback={
                        <CollapsibleTrigger
                          data-active-dot={!isOpen() && childActive() ? "true" : undefined}
                          class={cn(
                            "flex w-full items-center gap-2 rounded-md px-3 text-left text-sm text-muted-foreground transition-colors hover:bg-accent hover:text-accent-foreground",
                            props.size === "mobile" ? "min-h-11" : "h-9",
                          )}
                        >
                          <Show when={item.icon}>
                            {(Icon) => <Dynamic component={Icon()} size={16} />}
                          </Show>
                          <span class="min-w-0 flex-1 truncate">{item.label}</span>
                          <Show when={!isOpen() && childActive()}>
                            <span
                              aria-hidden="true"
                              class="size-1.5 shrink-0 rounded-full bg-primary"
                            />
                          </Show>
                          <Show when={item.badge}>
                            <span class="shrink-0">{item.badge}</span>
                          </Show>
                          <IconChevronRight
                            size={14}
                            class={cn(
                              "shrink-0 transition-transform duration-150 motion-reduce:transition-none",
                              isOpen() && "rotate-90",
                            )}
                          />
                        </CollapsibleTrigger>
                      }
                    >
                      {(href) => (
                        <div class="flex items-center gap-0.5">
                          {renderLink(href(), "min-w-0 flex-1")}
                          <CollapsibleTrigger
                            aria-label={`Toggle ${item.label}`}
                            data-active-dot={!isOpen() && childActive() ? "true" : undefined}
                            class={cn(
                              "relative flex shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-accent-foreground",
                              props.size === "mobile" ? "size-11" : "size-8",
                            )}
                          >
                            <Show when={!isOpen() && childActive()}>
                              <span
                                aria-hidden="true"
                                class="absolute top-1.5 right-1.5 size-1.5 rounded-full bg-primary"
                              />
                            </Show>
                            <IconChevronRight
                              size={14}
                              class={cn(
                                "shrink-0 transition-transform duration-150 motion-reduce:transition-none",
                                isOpen() && "rotate-90",
                              )}
                            />
                          </CollapsibleTrigger>
                        </div>
                      )}
                    </Show>
                    <CollapsibleContent class="overflow-visible">
                      <NavList
                        items={children()}
                        parentKey={itemKey()}
                        currentPath={props.currentPath}
                        link={props.link}
                        size={props.size}
                        nested
                        onNavigate={props.onNavigate}
                        isKeyOpen={props.isKeyOpen}
                        setKeyOpen={props.setKeyOpen}
                      />
                    </CollapsibleContent>
                  </Collapsible>
                )}
              </Show>
            </li>
          );
        }}
      </For>
    </ul>
  );
}

/**
 * Router-agnostic sidebar navigation supporting flat items, collapsible sections, nested submenus, and active indicators.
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
 *           collapsible: true,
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
  const [openOverrides, setOpenOverrides] = createSignal<Record<string, boolean>>({});

  const isKeyOpen = (key: string, defaultOpen: boolean, activeDescendant: boolean): boolean => {
    const override = openOverrides()[key];
    if (override !== undefined) return override;
    return defaultOpen || activeDescendant;
  };

  const setKeyOpen = (key: string, open: boolean): void => {
    setOpenOverrides((prev) => (prev[key] === open ? prev : { ...prev, [key]: open }));
  };

  createEffect(
    on(
      () => local.currentPath,
      (path) => {
        const activeKeys = collectActiveKeys(sections(), path);
        if (activeKeys.length === 0) return;
        setOpenOverrides((prev) => {
          let changed = false;
          for (const key of activeKeys) {
            if (prev[key] !== true) {
              changed = true;
              break;
            }
          }
          if (!changed) return prev;
          const next = { ...prev };
          for (const key of activeKeys) {
            next[key] = true;
          }
          return next;
        });
      },
      { defer: true },
    ),
  );

  return (
    <nav aria-label={local.label ?? "Main"} class="flex flex-col gap-4">
      <For each={sections()}>
        {(section, sectionIndex) => {
          const sectionKey = () => getSectionKey(section, sectionIndex());
          const isCollapsible = () => Boolean(section.collapsible && section.title);
          const activeInside = () => hasActiveDescendant(section.items, local.currentPath);
          const isOpen = () => isKeyOpen(sectionKey(), section.defaultOpen ?? true, activeInside());

          return (
            <Show
              when={isCollapsible()}
              fallback={
                <div class="flex flex-col gap-1">
                  <Show when={section.title}>
                    <div class="px-3 pb-1 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                      {section.title}
                    </div>
                  </Show>
                  <NavList
                    items={section.items}
                    parentKey={sectionKey()}
                    currentPath={local.currentPath}
                    link={local.link ?? DefaultShellLink}
                    size={local.size}
                    onNavigate={local.onNavigate}
                    isKeyOpen={isKeyOpen}
                    setKeyOpen={setKeyOpen}
                  />
                </div>
              }
            >
              <Collapsible
                open={isOpen()}
                onOpenChange={(open) => setKeyOpen(sectionKey(), open)}
                class="flex flex-col gap-1"
              >
                <CollapsibleTrigger
                  data-active-dot={!isOpen() && activeInside() ? "true" : undefined}
                  class={cn(
                    "flex w-full items-center justify-between gap-2 rounded-md px-3 text-xs font-semibold uppercase tracking-wider text-muted-foreground transition-colors hover:bg-accent/60 hover:text-foreground",
                    local.size === "mobile" ? "min-h-10" : "h-8",
                  )}
                >
                  <span class="flex min-w-0 items-center gap-2">
                    <span class="truncate">{section.title}</span>
                    <Show when={!isOpen() && activeInside()}>
                      <span aria-hidden="true" class="size-1.5 shrink-0 rounded-full bg-primary" />
                    </Show>
                  </span>
                  <IconChevronRight
                    size={14}
                    class={cn(
                      "shrink-0 transition-transform duration-150 motion-reduce:transition-none",
                      isOpen() && "rotate-90",
                    )}
                  />
                </CollapsibleTrigger>
                <CollapsibleContent class="overflow-visible">
                  <NavList
                    items={section.items}
                    parentKey={sectionKey()}
                    currentPath={local.currentPath}
                    link={local.link ?? DefaultShellLink}
                    size={local.size}
                    onNavigate={local.onNavigate}
                    isKeyOpen={isKeyOpen}
                    setKeyOpen={setKeyOpen}
                  />
                </CollapsibleContent>
              </Collapsible>
            </Show>
          );
        }}
      </For>
    </nav>
  );
}

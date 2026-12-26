import { createEffect, createMemo, createSignal, For, on, Show, splitProps, type JSX } from "solid-js";
import { Dynamic } from "solid-js/web";
import { cn } from "../cn.js";
import { usePelenUi } from "../i18n/index.js";
import { IconChevronDown } from "../icons.js";
import { Popover, PopoverContent, PopoverTrigger } from "../primitives/popover.js";
import {
  collectAllNavigableDescendants,
  DefaultShellLink,
  normalizeSections,
} from "./nav-utils.js";
import { isNavItemActive, type NavItem, type NavSection, type ShellLink } from "./sidebar-nav.js";

/** Visual presentation style for {@link TopNav} links. */
export type TopNavVariant = "pills" | "tabs";

/** Props for {@link TopNav}. */
export interface TopNavProps {
  /** Flat list of navigation items or grouped navigation sections. */
  nav: NavItem[] | NavSection[];
  /** Current active route pathname used to highlight the matching link. */
  currentPath: string;
  /** Custom router link component. Defaults to a native `<a>` element. */
  link?: ShellLink;
  /** Visual style of primary navigation items: `"pills"` or `"tabs"`. @default "pills" */
  variant?: TopNavVariant;
  /** Accessible name for the `<nav>` landmark. Defaults to localized `"Main"`. */
  label?: string;
  /** Optional callback invoked when a navigation link is clicked. */
  onNavigate?: () => void;
  /** Additional classes merged onto the `<nav>` element. */
  class?: string;
}

function hasActiveSubItem(items: NavItem[] | undefined, currentPath: string): boolean {
  if (!items || items.length === 0) return false;
  for (const item of items) {
    if (isNavItemActive(item, currentPath) || hasActiveSubItem(item.children, currentPath)) {
      return true;
    }
  }
  return false;
}

function topNavItemClass(variant: TopNavVariant, active: boolean): string {
  if (variant === "tabs") {
    return cn(
      "relative inline-flex h-9 shrink-0 items-center gap-2 whitespace-nowrap rounded-md px-3 text-sm text-muted-foreground transition-colors hover:bg-accent/50 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
      active && "font-medium text-foreground",
    );
  }
  return cn(
    "relative inline-flex h-9 shrink-0 items-center gap-2 whitespace-nowrap rounded-md px-3 text-sm text-muted-foreground transition-colors hover:bg-accent/70 hover:text-accent-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
    active && "bg-accent font-medium text-accent-foreground",
  );
}

function TopNavSubmenu(props: {
  item: NavItem;
  currentPath: string;
  link: ShellLink;
  variant: TopNavVariant;
  onNavigate?: () => void;
}): JSX.Element {
  const [open, setOpen] = createSignal(false);
  const subItems = createMemo(() => {
    const out: NavItem[] = [];
    if (props.item.href) {
      out.push(props.item);
    }
    collectAllNavigableDescendants(props.item.children, out);
    return out;
  });
  const active = () =>
    isNavItemActive(props.item, props.currentPath) ||
    hasActiveSubItem(props.item.children, props.currentPath);

  createEffect(
    on(
      () => props.currentPath,
      () => setOpen(false),
      { defer: true },
    ),
  );

  return (
    <Popover open={open()} onOpenChange={setOpen} placement="bottom-start">
      <PopoverTrigger
        aria-label={props.item.label}
        class={cn(topNavItemClass(props.variant, active()), "cursor-pointer")}
      >
        <Show when={props.item.icon}>
          {(Icon) => <Dynamic component={Icon()} size={16} class="shrink-0" />}
        </Show>
        <span>{props.item.label}</span>
        <Show when={props.item.badge}>
          <span class="shrink-0">{props.item.badge}</span>
        </Show>
        <IconChevronDown
          size={14}
          class={cn(
            "shrink-0 opacity-70 transition-transform duration-150 motion-reduce:transition-none",
            open() && "rotate-180",
          )}
        />
        <Show when={props.variant === "tabs" && active()}>
          <span
            aria-hidden="true"
            class="absolute inset-x-2 bottom-0 h-0.5 rounded-full bg-primary"
          />
        </Show>
      </PopoverTrigger>
      <PopoverContent aria-label={props.item.label} class="min-w-48 p-1.5">
        <ul class="flex flex-col gap-0.5">
          <For each={subItems()}>
            {(child) => {
              const childActive = () => isNavItemActive(child, props.currentPath);
              return (
                <li>
                  <Dynamic
                    component={props.link}
                    href={child.href!}
                    aria-current={childActive() ? "page" : undefined}
                    onClick={() => {
                      setOpen(false);
                      props.onNavigate?.();
                    }}
                    class={cn(
                      "flex h-9 items-center gap-2 rounded-md px-2.5 text-sm text-muted-foreground transition-colors hover:bg-accent hover:text-accent-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                      childActive() && "bg-accent font-medium text-accent-foreground",
                    )}
                  >
                    <Show when={child.icon}>
                      {(Icon) => <Dynamic component={Icon()} size={16} class="shrink-0" />}
                    </Show>
                    <span class="truncate">{child.label}</span>
                    <Show when={child.badge}>
                      <span class="ml-auto shrink-0">{child.badge}</span>
                    </Show>
                  </Dynamic>
                </li>
              );
            }}
          </For>
        </ul>
      </PopoverContent>
    </Popover>
  );
}

/**
 * Router-agnostic horizontal primary navigation for top-header desktop layouts.
 *
 * Accepts the same `NavItem[] | NavSection[]` and {@link ShellLink} model as {@link SidebarNav},
 * rendering pill or tab links with icons, badges, section dividers, and popover submenus.
 *
 * @example
 * ```tsx
 * import { IconMessage, TopNav } from "@pelen/kit/ui";
 *
 * export function HeaderNav() {
 *   return (
 *     <TopNav
 *       currentPath="/chat"
 *       variant="pills"
 *       nav={[
 *         { href: "/", label: "Dashboard", match: "exact" },
 *         { href: "/chat", label: "Assistant", icon: IconMessage },
 *       ]}
 *     />
 *   );
 * }
 * ```
 */
export function TopNav(props: TopNavProps): JSX.Element {
  const ui = usePelenUi();
  const [local] = splitProps(props, [
    "nav",
    "currentPath",
    "link",
    "variant",
    "label",
    "onNavigate",
    "class",
  ]);
  const sections = createMemo(() =>
    normalizeSections(local.nav).filter((section) => section.items.length > 0),
  );
  const variant = (): TopNavVariant => local.variant ?? "pills";
  const linkComponent = (): ShellLink => local.link ?? DefaultShellLink;

  return (
    <nav
      aria-label={local.label ?? ui.messages().shell.mainNav}
      class={cn("min-w-0", local.class)}
    >
      <ul class="flex min-w-0 items-center gap-1 overflow-x-auto pelen-scrollbar">
        <For each={sections()}>
          {(section, sectionIndex) => (
            <>
              <Show when={sectionIndex() > 0}>
                <li aria-hidden="true" class="mx-1 h-4 w-px shrink-0 bg-border" />
              </Show>
              <For each={section.items}>
                {(item) => {
                  const hasChildren = () => Boolean(item.children && item.children.length > 0);
                  const active = () => isNavItemActive(item, local.currentPath);
                  return (
                    <li class="shrink-0">
                      <Show
                        when={hasChildren()}
                        fallback={
                          <Show
                            when={item.href}
                            fallback={
                              <span class="inline-flex h-9 shrink-0 items-center gap-2 whitespace-nowrap rounded-md px-3 text-sm text-muted-foreground">
                                <Show when={item.icon}>
                                  {(Icon) => <Dynamic component={Icon()} size={16} class="shrink-0" />}
                                </Show>
                                <span>{item.label}</span>
                                <Show when={item.badge}>
                                  <span class="shrink-0">{item.badge}</span>
                                </Show>
                              </span>
                            }
                          >
                            {(href) => (
                              <Dynamic
                                component={linkComponent()}
                                href={href()}
                                aria-current={active() ? "page" : undefined}
                                onClick={() => local.onNavigate?.()}
                                class={topNavItemClass(variant(), active())}
                              >
                                <Show when={item.icon}>
                                  {(Icon) => <Dynamic component={Icon()} size={16} class="shrink-0" />}
                                </Show>
                                <span>{item.label}</span>
                                <Show when={item.badge}>
                                  <span class="shrink-0">{item.badge}</span>
                                </Show>
                                <Show when={variant() === "tabs" && active()}>
                                  <span
                                    aria-hidden="true"
                                    class="absolute inset-x-2 bottom-0 h-0.5 rounded-full bg-primary"
                                  />
                                </Show>
                              </Dynamic>
                            )}
                          </Show>
                        }
                      >
                        <TopNavSubmenu
                          item={item}
                          currentPath={local.currentPath}
                          link={linkComponent()}
                          variant={variant()}
                          onNavigate={local.onNavigate}
                        />
                      </Show>
                    </li>
                  );
                }}
              </For>
            </>
          )}
        </For>
      </ul>
    </nav>
  );
}

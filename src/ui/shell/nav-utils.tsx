import { createSignal, onCleanup, onMount, type Accessor, type JSX } from "solid-js";
import type { NavItem, NavSection, ShellLink } from "./sidebar-nav.js";

/** Media query matching desktop viewports (`>= 48rem`, Tailwind `md`). */
export const DESKTOP_MEDIA_QUERY = "(min-width: 48rem)";

/** Default native anchor renderer used when no custom {@link ShellLink} is provided. */
export const DefaultShellLink: ShellLink = (props) => <a {...props} />;

/** Returns `true` when `entry` is a grouped {@link NavSection}. */
export function isNavSection(entry: NavItem | NavSection): entry is NavSection {
  return "items" in entry;
}

/** Normalizes a flat {@link NavItem} list or {@link NavSection} list into sections. */
export function normalizeSections(nav: NavItem[] | NavSection[]): NavSection[] {
  if (nav.length === 0) return [];
  const first = nav[0];
  if (first && isNavSection(first)) {
    return nav as NavSection[];
  }
  return [{ items: nav as NavItem[] }];
}

/** Recursively collects navigable items with an `href` from nested children. */
export function collectNavigableItems(items: NavItem[] | undefined, out: NavItem[] = []): NavItem[] {
  if (!items || items.length === 0) return out;
  for (const item of items) {
    if (item.href) {
      out.push(item);
    } else if (item.children && item.children.length > 0) {
      collectNavigableItems(item.children, out);
    }
  }
  return out;
}

/** Recursively collects all navigable items including descendants of items that also have `href`. */
export function collectAllNavigableDescendants(items: NavItem[] | undefined, out: NavItem[] = []): NavItem[] {
  if (!items || items.length === 0) return out;
  for (const item of items) {
    if (item.href) {
      out.push(item);
    }
    if (item.children && item.children.length > 0) {
      collectAllNavigableDescendants(item.children, out);
    }
  }
  return out;
}

/** Flattens a flat or sectioned navigation config into top-level navigable items. */
export function flattenNavItems(nav: NavItem[] | NavSection[]): NavItem[] {
  const sections = normalizeSections(nav);
  const out: NavItem[] = [];
  for (const section of sections) {
    collectNavigableItems(section.items, out);
  }
  return out;
}

/** Returns `true` when any item in `items` or its descendants matches `currentPath`. */
export function hasActiveDescendant(
  items: NavItem[] | undefined,
  currentPath: string,
  isActive: (item: NavItem, path: string) => boolean,
): boolean {
  if (!items || items.length === 0) return false;
  for (const item of items) {
    if (isActive(item, currentPath) || hasActiveDescendant(item.children, currentPath, isActive)) {
      return true;
    }
  }
  return false;
}

/** Returns `true` when a prop key was omitted or passed as a plain `undefined` value without invoking JSX getters. */
export function isPropOmitted(obj: object, key: string): boolean {
  const desc = Object.getOwnPropertyDescriptor(obj, key);
  if (!desc) return true;
  return !desc.get && desc.value === undefined;
}

/** Returns `true` when a resolved JSX slot contains visible content. */
export function hasResolvedContent(value: JSX.Element): boolean {
  if (Array.isArray(value)) {
    return value.some(hasResolvedContent);
  }
  return value !== undefined && value !== null && typeof value !== "boolean" && value !== "";
}

/** Tracks whether the viewport matches desktop width (`>= 48rem`), defaulting to `true` for SSR. */
export function useIsDesktop(): Accessor<boolean> {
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

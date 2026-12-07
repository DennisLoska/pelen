import { cn } from "pelen/ui";
import { PALETTES, THEMES, type ThemeId } from "pelen/themes";
import {
  createContext,
  For,
  getOwner,
  onCleanup,
  onMount,
  Show,
  useContext,
  type Component,
  type JSX,
} from "solid-js";
import { Dynamic } from "solid-js/web";

const PreviewThemeContext = createContext<ThemeId | undefined>(undefined);
const PreviewTileContext = createContext<(() => HTMLDivElement | undefined) | undefined>(undefined);

/** Returns the active tile's theme id when rendered inside a {@link ThemeStrip}, or `undefined` outside. */
export function usePreviewTheme(): ThemeId | undefined {
  return useContext(PreviewThemeContext);
}

function isThemeId(value: string | null): value is ThemeId {
  return value !== null && Object.prototype.hasOwnProperty.call(PALETTES, value);
}

function applyPortalTheme(host: HTMLElement, themeId: ThemeId): void {
  const scheme = PALETTES[themeId].scheme;
  host.setAttribute("data-theme", themeId);
  host.classList.toggle("dark", scheme === "dark");
  host.style.colorScheme = scheme;
  host.style.display = "contents";
}

interface PendingToastScope {
  theme: ThemeId;
  active: boolean;
  cancel: () => void;
}

const pendingToastScopes: PendingToastScope[] = [];
const stampedToastItems = new WeakSet<HTMLElement>();
let toastObserver: MutationObserver | null = null;

function applyToastTheme(item: HTMLElement, themeId: ThemeId): void {
  const scheme = PALETTES[themeId].scheme;
  item.setAttribute("data-theme", themeId);
  item.classList.toggle("dark", scheme === "dark");
  item.style.colorScheme = scheme;
}

function isToastItem(node: HTMLElement): boolean {
  if (node.tagName !== "LI") return false;
  const role = node.getAttribute("role");
  if (role !== "status" && role !== "alert") return false;
  return node.closest('[role="region"]') !== null;
}

function collectAddedToastItems(node: Node, out: HTMLElement[]): void {
  if (!(node instanceof HTMLElement)) return;
  if (isToastItem(node)) {
    out.push(node);
    return;
  }
  const selector = node.closest('[role="region"]')
    ? 'li[role="status"], li[role="alert"]'
    : '[role="region"] li[role="status"], [role="region"] li[role="alert"]';
  for (const item of node.querySelectorAll<HTMLElement>(selector)) {
    out.push(item);
  }
}

function disconnectToastObserverIfIdle(): void {
  if (pendingToastScopes.length === 0 && toastObserver) {
    toastObserver.disconnect();
    toastObserver = null;
  }
}

function processToastMutations(records: MutationRecord[]): void {
  if (pendingToastScopes.length === 0) {
    disconnectToastObserverIfIdle();
    return;
  }
  const added: HTMLElement[] = [];
  for (const record of records) {
    for (const node of record.addedNodes) {
      collectAddedToastItems(node, added);
    }
  }
  for (const item of added) {
    if (stampedToastItems.has(item)) continue;
    const next = pendingToastScopes.shift();
    if (!next) break;
    next.active = false;
    stampedToastItems.add(item);
    applyToastTheme(item, next.theme);
  }
  disconnectToastObserverIfIdle();
}

function flushToastMutations(): void {
  if (!toastObserver) return;
  const records = toastObserver.takeRecords();
  if (records.length > 0) processToastMutations(records);
}

function ensureToastObserver(): void {
  if (
    toastObserver ||
    typeof document === "undefined" ||
    !document.body ||
    typeof MutationObserver === "undefined"
  ) {
    return;
  }
  toastObserver = new MutationObserver(processToastMutations);
  toastObserver.observe(document.body, { childList: true, subtree: true });
}

/**
 * Stamps the next toast item (`<li role="status" | "alert">`) inserted into the single
 * global `Toaster` region with the originating `ThemeStrip` tile's theme, leaving
 * the outer region and previously rendered toasts untouched. Returns a cleanup callback
 * that disconnects the observer if no toast is inserted. No-op when `theme` is `undefined`.
 */
export function scopeNextToastTheme(theme: ThemeId | undefined): () => void {
  flushToastMutations();
  if (
    !theme ||
    typeof document === "undefined" ||
    !document.body ||
    typeof MutationObserver === "undefined"
  ) {
    return () => {};
  }

  const entry: PendingToastScope = {
    theme,
    active: true,
    cancel: () => {
      if (!entry.active) return;
      flushToastMutations();
      if (!entry.active) return;
      entry.active = false;
      const index = pendingToastScopes.indexOf(entry);
      if (index !== -1) pendingToastScopes.splice(index, 1);
      disconnectToastObserverIfIdle();
    },
  };

  pendingToastScopes.push(entry);
  ensureToastObserver();

  if (getOwner()) onCleanup(entry.cancel);

  queueMicrotask(() => {
    if (!entry.active) return;
    flushToastMutations();
    if (!entry.active) return;
    queueMicrotask(() => {
      if (!entry.active) return;
      entry.cancel();
    });
  });

  return entry.cancel;
}

function findBodyPortalHost(node: HTMLElement, excludeContaining?: HTMLElement): HTMLElement | null {
  if (typeof document === "undefined" || !document.body) return null;
  let current: HTMLElement | null = node;
  while (current && current.parentElement && current.parentElement !== document.body) {
    current = current.parentElement;
  }
  if (!current || current.parentElement !== document.body) return null;
  if (excludeContaining && current.contains(excludeContaining)) return null;
  if (current.id === "root") return null;
  return current;
}

/**
 * Applies the enclosing `ThemeStrip` tile's theme to the `document.body` portal host
 * of portaled overlays (`Dialog`, `Sheet`, `Popover`, `DropdownMenu`, `Tooltip`).
 * No-op outside `ThemeStrip`.
 */
export function PreviewPortalTheme(props: { children: JSX.Element }): JSX.Element {
  const theme = usePreviewTheme();
  const tile = useContext(PreviewTileContext);
  const attach = (el: HTMLSpanElement) => {
    if (!theme) return;
    const sync = () => {
      if (!el.isConnected) return;
      const host = findBodyPortalHost(el, tile?.());
      if (host) applyPortalTheme(host, theme);
    };
    sync();
    queueMicrotask(sync);
  };
  return (
    <>
      <Show when={theme}>
        <span ref={attach} class="hidden" aria-hidden="true" />
      </Show>
      {props.children}
    </>
  );
}

export interface ThemeStripProps {
  /** Preview rendered once per theme. Each instance owns its own state. */
  preview: Component;
  class?: string;
}

/**
 * Renders the same preview side by side in Tokyo Night, Rosé Pine, and Light using scoped
 * `data-theme` containers (every `pelen/themes` token is defined per `[data-theme]`).
 * Also propagates each tile's theme to any Kobalte portals opened from within the tile
 * (such as `Select`, `ThemeSwitcher`, `AppShell`, `Dialog`, `Sheet`, `Popover`, `DropdownMenu`, `Tooltip`).
 */
export function ThemeStrip(props: ThemeStripProps): JSX.Element {
  let stripEl: HTMLDivElement | undefined;

  onMount(() => {
    if (!stripEl || typeof document === "undefined" || typeof MutationObserver === "undefined") return;
    const root = stripEl;
    const syncPortals = () => {
      const tiles = root.querySelectorAll<HTMLElement>("[data-pelen-theme-tile]");
      for (const tile of tiles) {
        const themeId = tile.getAttribute("data-pelen-theme-tile");
        if (!isThemeId(themeId)) continue;
        const linked = tile.querySelectorAll<HTMLElement>("[aria-controls], [aria-describedby]");
        for (const trigger of linked) {
          for (const attr of ["aria-controls", "aria-describedby"] as const) {
            const raw = trigger.getAttribute(attr);
            if (!raw) continue;
            for (const id of raw.trim().split(/\s+/)) {
              if (!id) continue;
              const target = document.getElementById(id);
              if (!target || tile.contains(target)) continue;
              const host = findBodyPortalHost(target, tile);
              if (host) applyPortalTheme(host, themeId);
            }
          }
        }
      }
    };

    const tileObserver = new MutationObserver(syncPortals);
    tileObserver.observe(root, {
      subtree: true,
      attributes: true,
      attributeFilter: ["aria-controls", "aria-describedby"],
    });
    const bodyObserver = new MutationObserver(syncPortals);
    bodyObserver.observe(document.body, { childList: true });
    syncPortals();

    onCleanup(() => {
      tileObserver.disconnect();
      bodyObserver.disconnect();
    });
  });

  return (
    <div ref={(el) => { stripEl = el; }} class={cn("grid gap-4 md:grid-cols-3", props.class)}>
      <For each={THEMES}>
        {(theme) => {
          let tileEl: HTMLDivElement | undefined;
          return (
            <div
              ref={(el) => { tileEl = el; }}
              data-theme={theme.id}
              data-pelen-theme-tile={theme.id}
              class={cn("flex min-w-0 flex-col overflow-hidden rounded-xl border border-border bg-background text-foreground", theme.scheme === "dark" && "dark")}
              style={{ "color-scheme": theme.scheme }}
            >
              <div class="flex items-center justify-between border-b border-border px-3 py-2">
                <span class="text-xs font-medium text-muted-foreground">{theme.label}</span>
                <span class="flex gap-1" aria-hidden="true">
                  <For each={theme.swatches}>
                    {(color) => <span class="size-2.5 rounded-full border border-border" style={{ background: color }} />}
                  </For>
                </span>
              </div>
              <div class="relative flex min-h-40 flex-1 items-center justify-center overflow-x-auto p-4">
                <PreviewTileContext.Provider value={() => tileEl}>
                  <PreviewThemeContext.Provider value={theme.id}>
                    <Dynamic component={props.preview} />
                  </PreviewThemeContext.Provider>
                </PreviewTileContext.Provider>
              </div>
            </div>
          );
        }}
      </For>
    </div>
  );
}

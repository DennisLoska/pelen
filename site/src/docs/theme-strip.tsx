import { Button, cn } from "@pelen/kit/ui";
import { PALETTES, THEMES, type ThemeId } from "@pelen/kit/themes";
import {
  createContext,
  createSignal,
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

const FEATURED_THEME_IDS: readonly ThemeId[] = ["tokyo-night", "rose-pine", "light"];
const FEATURED_THEMES = FEATURED_THEME_IDS.map((id) => THEMES.find((t) => t.id === id)).filter(
  (t): t is (typeof THEMES)[number] => t !== undefined,
);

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

interface PendingToastEntry {
  theme: ThemeId;
  onSettled?: () => void;
}

const pendingToastThemes = new Map<number, PendingToastEntry>();
let toastObserver: MutationObserver | null = null;

function applyToastTheme(item: HTMLElement, themeId: ThemeId): void {
  const scheme = PALETTES[themeId].scheme;
  item.setAttribute("data-theme", themeId);
  item.classList.toggle("dark", scheme === "dark");
  item.style.colorScheme = scheme;
}

function findToastById(toastId: number): HTMLElement | null {
  if (typeof document === "undefined" || !Number.isFinite(toastId)) return null;
  return document.querySelector<HTMLElement>(`[data-toast-id="${toastId}"]`);
}

function collectToastCandidates(records: MutationRecord[]): HTMLElement[] {
  const candidates: HTMLElement[] = [];
  for (const record of records) {
    if (record.type === "attributes" && record.target instanceof HTMLElement) {
      if (record.target.hasAttribute("data-toast-id")) {
        candidates.push(record.target);
      }
      continue;
    }
    for (const node of record.addedNodes) {
      if (!(node instanceof HTMLElement)) continue;
      if (node.hasAttribute("data-toast-id")) {
        candidates.push(node);
      }
      for (const descendant of node.querySelectorAll<HTMLElement>("[data-toast-id]")) {
        candidates.push(descendant);
      }
    }
  }
  return candidates;
}

function disconnectToastObserverIfIdle(): void {
  if (pendingToastThemes.size === 0 && toastObserver) {
    toastObserver.disconnect();
    toastObserver = null;
  }
}

function processToastMutations(records: MutationRecord[]): void {
  if (pendingToastThemes.size === 0) {
    disconnectToastObserverIfIdle();
    return;
  }
  const candidates = collectToastCandidates(records);
  for (const item of candidates) {
    const rawId = item.getAttribute("data-toast-id");
    if (rawId === null || rawId.trim() === "") continue;
    const toastId = Number(rawId);
    if (!Number.isFinite(toastId)) continue;
    const entry = pendingToastThemes.get(toastId);
    if (!entry) continue;
    pendingToastThemes.delete(toastId);
    applyToastTheme(item, entry.theme);
    entry.onSettled?.();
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
  toastObserver.observe(document.body, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: ["data-toast-id"],
  });
}

/**
 * Stamps the toast item matching `toastId` (`[data-toast-id]`) inside the single global
 * `Toaster` region with the originating `ThemeStrip` tile's theme, leaving the outer
 * region and unrelated toasts untouched. If the toast is already mounted it is stamped
 * synchronously; otherwise it is tracked in a map by `toastId` until it renders (including
 * toasts queued behind `Toaster`'s `limit`) or until cancelled/unmounted. Returns a
 * cleanup callback that removes the pending entry and disconnects the shared observer
 * once no pending toast ids remain. No-op when `theme` is `undefined`.
 */
export function scopeNextToastTheme(
  toastId: number,
  theme: ThemeId | undefined,
  onSettled?: () => void,
): () => void {
  if (!theme || typeof document === "undefined" || !document.body || !Number.isFinite(toastId)) {
    onSettled?.();
    return () => {};
  }

  const existing = findToastById(toastId);
  if (existing) {
    const previous = pendingToastThemes.get(toastId);
    if (previous) {
      pendingToastThemes.delete(toastId);
      disconnectToastObserverIfIdle();
      previous.onSettled?.();
    }
    applyToastTheme(existing, theme);
    onSettled?.();
    return () => {};
  }

  if (typeof MutationObserver === "undefined") {
    onSettled?.();
    return () => {};
  }

  const previous = pendingToastThemes.get(toastId);
  if (previous) {
    pendingToastThemes.delete(toastId);
    previous.onSettled?.();
  }

  const entry: PendingToastEntry = { theme, onSettled };
  pendingToastThemes.set(toastId, entry);
  ensureToastObserver();

  const cancel = () => {
    if (pendingToastThemes.get(toastId) !== entry) return;
    flushToastMutations();
    if (pendingToastThemes.get(toastId) !== entry) return;
    pendingToastThemes.delete(toastId);
    disconnectToastObserverIfIdle();
    entry.onSettled?.();
  };

  if (getOwner()) onCleanup(cancel);

  return cancel;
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
 * Renders the same preview side by side across featured themes (Tokyo Night, Rosé Pine, and Light)
 * by default, with a toggle to expand to all registered themes using scoped `data-theme` containers
 * (every `@pelen/kit/themes` token is defined per `[data-theme]`).
 * Also propagates each tile's theme to any Kobalte portals opened from within the tile
 * (such as `Select`, `ThemeSwitcher`, `AppShell`, `Dialog`, `Sheet`, `Popover`, `DropdownMenu`, `Tooltip`).
 */
export function ThemeStrip(props: ThemeStripProps): JSX.Element {
  let stripEl: HTMLDivElement | undefined;
  const [showAll, setShowAll] = createSignal(false);
  const visibleThemes = () => (showAll() ? THEMES : FEATURED_THEMES);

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
    <div class={cn("grid gap-3", props.class)}>
      <div class="flex items-center justify-end">
        <Button
          variant="outline"
          size="sm"
          aria-expanded={showAll()}
          onClick={() => setShowAll((v) => !v)}
        >
          {showAll()
            ? `Featured themes (${FEATURED_THEMES.length})`
            : `All themes (${THEMES.length})`}
        </Button>
      </div>
      <div ref={(el) => { stripEl = el; }} class="grid gap-4 md:grid-cols-3">
        <For each={visibleThemes()}>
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
    </div>
  );
}

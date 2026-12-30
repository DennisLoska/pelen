import { createMemo, createSignal, createUniqueId, For, onCleanup, onMount, Show, type JSX } from "solid-js";
import { cn } from "../cn.js";
import { Input } from "../primitives/input.js";
import { Label } from "../primitives/label.js";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "../primitives/tabs.js";

/**
 * Re-triggers Kobalte's `TabsContent` tabbable-descendant check for any visible tabpanel inside
 * `root` that still holds a stale `tabindex="0"` from when an ancestor was hidden.
 */
export function syncVisibleTabPanels(root: HTMLElement | undefined): void {
  if (!root || root.closest("[hidden]")) return;
  for (const panel of root.querySelectorAll<HTMLElement>('[role="tabpanel"][tabindex="0"]')) {
    if (panel.hidden || panel.closest("[hidden]")) continue;
    // Kobalte's TabsContent observes `attributeFilter: ["tabindex", "disabled"]` on the panel;
    // writing `tabindex` prompts Kobalte to re-run `getFocusableTreeWalker` while visible so
    // panels with focusable descendants drop `tabindex="0"` while non-focusable panels keep it.
    panel.setAttribute("tabindex", "0");
  }
}

/** Descriptor for a single provider tab in {@link ProviderModelTabs}. */
export interface ProviderModelTabItem {
  /** Stable provider identifier used as the tab value. */
  readonly id: string;
  /** Human-readable provider display name shown in the tab trigger. */
  readonly label: string;
  /** Count text shown inside the tab pill when no search query is active. */
  readonly countText: string;
  /** Number of items matching the current search query. */
  readonly matchedCount: number;
}

/** Props for {@link ProviderModelTabs}. */
export interface ProviderModelTabsProps {
  /** Ordered provider tabs with their summary counts and current search match counts. */
  tabs: readonly ProviderModelTabItem[];
  /** Controlled search query string. */
  query?: string;
  /** Called whenever the search query changes. */
  onQueryChange?: (query: string) => void;
  /** Whether to show the search/filter input above the provider tabs. @default true */
  searchable?: boolean;
  /** Visible and accessible label for the search input. */
  searchLabel: string;
  /** Placeholder text for the search input. */
  searchPlaceholder: string;
  /** Accessible label for the provider tablist. */
  tabsLabel: string;
  /** Preferred default provider tab ID when uncontrolled (falls back to the first tab). */
  defaultProvider?: string;
  /** Controlled active provider tab ID. */
  activeProvider?: string;
  /** Called when the active provider tab changes. */
  onActiveProviderChange?: (providerId: string) => void;
  /** Renders the tab body for a given provider ID and reactive search query accessor. */
  renderPanel: (providerId: string, query: () => string) => JSX.Element;
  /** Additional classes merged onto the root container. */
  class?: string;
}

/**
 * Case-insensitive substring matcher shared across provider-tabbed model lists.
 */
export function matchesProviderModelQuery(
  fields: readonly (string | undefined)[],
  needle: string,
): boolean {
  if (needle === "") return true;
  return fields.some((text) => (text ?? "").toLowerCase().includes(needle));
}

/**
 * Shared provider-tabbed, searchable model browser used by {@link ModelManager} and
 * {@link VoiceSettingsCard} Option 2.
 *
 * Groups models under a single horizontal tab row with per-provider count pills and
 * automatically switches to the first provider with matches when searching if the active
 * tab has zero matches, while preserving subsequent manual tab selections.
 */
export function ProviderModelTabs(props: ProviderModelTabsProps): JSX.Element {
  const searchId = createUniqueId();
  const [uncontrolledQuery, setUncontrolledQuery] = createSignal("");
  const [selectedProvider, setSelectedProvider] = createSignal<string | undefined>(undefined);
  let rootEl: HTMLDivElement | undefined;

  onMount(() => {
    if (!rootEl || typeof MutationObserver === "undefined") return;
    const observer = new MutationObserver(() => {
      syncVisibleTabPanels(rootEl);
    });
    let ancestor = rootEl.parentElement;
    while (ancestor && ancestor !== document.documentElement) {
      observer.observe(ancestor, { attributes: true, attributeFilter: ["hidden"] });
      ancestor = ancestor.parentElement;
    }
    onCleanup(() => observer.disconnect());
  });

  const currentQuery = (): string => props.query ?? uncontrolledQuery();

  const resolvePreferredProvider = (): string => {
    const preferred = props.defaultProvider;
    if (preferred && props.tabs.some((tab) => tab.id === preferred)) {
      return preferred;
    }
    return props.tabs[0]?.id ?? "";
  };

  const activeProvider = createMemo(() => {
    if (props.activeProvider !== undefined) {
      if (props.tabs.some((tab) => tab.id === props.activeProvider)) {
        return props.activeProvider;
      }
      return resolvePreferredProvider();
    }
    const chosen = selectedProvider();
    if (chosen !== undefined && props.tabs.some((tab) => tab.id === chosen)) {
      return chosen;
    }
    return resolvePreferredProvider();
  });

  const handleTabChange = (next: string): void => {
    if (props.activeProvider === undefined) {
      setSelectedProvider(next);
    }
    props.onActiveProviderChange?.(next);
  };

  const handleSearchInput = (value: string): void => {
    if (props.query === undefined) {
      setUncontrolledQuery(value);
    }
    props.onQueryChange?.(value);

    const needle = value.trim().toLowerCase();
    if (needle === "") return;

    const currentTabs = props.tabs;
    const current = currentTabs.find((tab) => tab.id === activeProvider());
    if (current && current.matchedCount > 0) return;

    const firstMatch = currentTabs.find((tab) => tab.matchedCount > 0);
    if (firstMatch) {
      handleTabChange(firstMatch.id);
    }
  };

  const tabIds = createMemo(() => props.tabs.map((tab) => tab.id));
  const tabById = createMemo(() => {
    const map = new Map<string, ProviderModelTabItem>();
    for (const tab of props.tabs) {
      map.set(tab.id, tab);
    }
    return map;
  });

  const isSearching = (): boolean => currentQuery().trim() !== "";

  return (
    <div ref={(el) => { rootEl = el; }} class={cn("grid min-w-0 gap-3", props.class)}>
      <Show when={props.searchable !== false}>
        <div class="grid gap-1.5">
          <Label for={searchId}>{props.searchLabel}</Label>
          <Input
            id={searchId}
            type="text"
            placeholder={props.searchPlaceholder}
            value={currentQuery()}
            onInput={(event) => handleSearchInput(event.currentTarget.value)}
          />
        </div>
      </Show>
      <Show when={tabIds().length > 0}>
        <Tabs value={activeProvider()} onChange={handleTabChange} class="gap-3">
          <TabsList aria-label={props.tabsLabel} class="w-fit max-w-full">
            <For each={tabIds()}>
              {(id) => {
                const tab = () => tabById().get(id);
                const isSelected = () => activeProvider() === id;
                const countText = () => {
                  const item = tab();
                  if (!item) return "0";
                  return isSearching() ? String(item.matchedCount) : item.countText;
                };
                const dimmed = () => isSearching() && (tab()?.matchedCount ?? 0) === 0;
                return (
                  <TabsTrigger value={id} class="gap-1.5">
                    <span>{tab()?.label ?? id}</span>
                    <span
                      aria-hidden="true"
                      data-tab-count=""
                      class={cn(
                        "rounded-full px-1.5 py-0.5 text-[11px] leading-none font-normal tabular-nums",
                        isSelected()
                          ? "bg-muted text-foreground"
                          : "bg-background/70 text-muted-foreground",
                        dimmed() && "opacity-50",
                      )}
                    >
                      {countText()}
                    </span>
                  </TabsTrigger>
                );
              }}
            </For>
          </TabsList>
          <For each={tabIds()}>
            {(id) => (
              <TabsContent value={id} class="mt-0">
                {props.renderPanel(id, currentQuery)}
              </TabsContent>
            )}
          </For>
        </Tabs>
      </Show>
    </div>
  );
}

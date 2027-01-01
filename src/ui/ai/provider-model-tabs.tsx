import { createMemo, For, onCleanup, onMount, Show, type JSX } from "solid-js";
import { cn } from "../cn.js";
import { Input } from "../primitives/input.js";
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

/** One tab of {@link ProviderModelTabs}. */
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
  query: string;
  onQueryChange: (query: string) => void;
  activeProvider: string;
  onActiveProviderChange: (providerId: string) => void;
  /** Whether to show the search field above the provider tabs. */
  searchable: boolean;
  searchLabel: string;
  searchPlaceholder: string;
  tabsLabel: string;
  /** Control next to the search field. */
  action?: JSX.Element;
  renderPanel: (providerId: string) => JSX.Element;
}

/**
 * Searchable model browser with one tab per provider. A search without a match in the active tab opens
 * the first tab that has one.
 */
export function ProviderModelTabs(props: ProviderModelTabsProps): JSX.Element {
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

  const search = (value: string): void => {
    props.onQueryChange(value);
    if (value.trim() === "") return;
    const tabs = props.tabs;
    if (tabs.some((tab) => tab.id === props.activeProvider && tab.matchedCount > 0)) return;
    const match = tabs.find((tab) => tab.matchedCount > 0);
    if (match) props.onActiveProviderChange(match.id);
  };

  const tabIds = createMemo(() => props.tabs.map((tab) => tab.id));
  const tabById = createMemo(() => new Map(props.tabs.map((tab) => [tab.id, tab])));
  const isSearching = (): boolean => props.searchable && props.query.trim() !== "";

  return (
    <div ref={(el) => { rootEl = el; }} class="grid min-w-0 gap-3">
      <div class="flex flex-wrap items-center justify-end gap-2">
        <Show when={props.searchable}>
          <Input
            type="text"
            class="min-w-48 flex-1"
            aria-label={props.searchLabel}
            placeholder={props.searchPlaceholder}
            value={props.query}
            onInput={(event) => search(event.currentTarget.value)}
          />
        </Show>
        {props.action}
      </div>
      <Show when={tabIds().length > 0}>
        <Tabs value={props.activeProvider} onChange={props.onActiveProviderChange} class="gap-3">
          <TabsList aria-label={props.tabsLabel}>
            <For each={tabIds()}>
              {(id) => {
                const tab = () => tabById().get(id);
                const dimmed = () => isSearching() && (tab()?.matchedCount ?? 0) === 0;
                return (
                  <TabsTrigger value={id} class="gap-1.5">
                    <span>{tab()?.label ?? id}</span>
                    <span
                      aria-hidden="true"
                      data-tab-count=""
                      class={cn(
                        "rounded-full px-1.5 py-0.5 text-[11px] leading-none font-normal tabular-nums",
                        props.activeProvider === id
                          ? "bg-muted text-foreground"
                          : "bg-background/70 text-muted-foreground",
                        dimmed() && "opacity-50",
                      )}
                    >
                      {isSearching() ? tab()?.matchedCount : tab()?.countText}
                    </span>
                  </TabsTrigger>
                );
              }}
            </For>
          </TabsList>
          <For each={tabIds()}>
            {(id) => (
              <TabsContent value={id} class="mt-0">
                {props.renderPanel(id)}
              </TabsContent>
            )}
          </For>
        </Tabs>
      </Show>
    </div>
  );
}

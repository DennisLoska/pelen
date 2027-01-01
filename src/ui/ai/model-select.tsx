import { createEffect, createMemo, createSignal, createUniqueId, For, on, Show, type JSX } from "solid-js";
import type { AiCapabilityModel, AiProviderModelDiscoveryIssue, AiRoute } from "../../chat/index.js";
import { cn } from "../cn.js";
import { usePelenUi } from "../i18n/index.js";
import { IconCheck, IconChevronDown, IconPlus, IconRefresh, IconSearch } from "../icons.js";
import { Button } from "../primitives/button.js";
import { Popover, PopoverContent, PopoverTrigger } from "../primitives/popover.js";
import type { AiSettingsController } from "./create-ai-settings.js";
import type { AiCapabilityController } from "./create-capability-settings.js";
import { discoveryIssueMessage, tagLabel } from "./discovery-labels.js";
import { matchesQuery, modelName, routeKey } from "./merge-models.js";

interface ModelListProps {
  settings: AiCapabilityController;
  providerName: (id: string) => string;
  label: string;
  value: AiRoute | null;
  exclude?: readonly AiRoute[];
  searchable: boolean;
  onSelect: (route: AiRoute) => void;
}

interface ModelGroup {
  readonly provider: string;
  readonly rows: readonly AiCapabilityModel[];
}

/** Searchable listbox of a capability's models, grouped by provider. */
function ModelList(props: ModelListProps): JSX.Element {
  const ui = usePelenUi();
  const t = () => ui.messages().aiCapabilities;
  const aiT = () => ui.messages().aiSettings;
  const id = createUniqueId();
  const [query, setQuery] = createSignal("");
  const [active, setActive] = createSignal<string>();
  let list: HTMLDivElement | undefined;

  const providers = () => props.settings.state()?.providers ?? [];
  const groups = createMemo<ModelGroup[]>(() => {
    const hidden = new Set((props.exclude ?? []).map(routeKey));
    const byProvider = new Map<string, AiCapabilityModel[]>(providers().map((provider) => [provider.id, []]));
    for (const row of props.settings.catalog()) {
      if (hidden.has(routeKey(row))) continue;
      if (!matchesQuery([props.providerName(row.provider), row.provider, row.model, row.label, row.description], query())) continue;
      const rows = byProvider.get(row.provider);
      if (rows) rows.push(row);
      else byProvider.set(row.provider, [row]);
    }
    return [...byProvider].filter(([, rows]) => rows.length > 0).map(([provider, rows]) => ({ provider, rows }));
  });
  const byKey = createMemo(() => new Map(groups().flatMap(({ rows }) => rows.map((row) => [routeKey(row), row] as const))));
  const keys = createMemo(() => [...byKey().keys()]);
  const providerIds = createMemo(() => groups().map(({ provider }) => provider));
  const optionId = (key: string): string => `${id}-${encodeURIComponent(key)}`;
  const selectedKey = () => (props.value ? routeKey(props.value) : undefined);

  // Typing highlights the best match. Models that are discovered later never move the highlight.
  const highlight = (key: string | undefined): void => {
    setActive(key);
    const option = key === undefined ? null : document.getElementById(optionId(key));
    if (!option || !list) return;
    // `scrollIntoView` would also scroll the page, which jumps while the popover has no position yet.
    const top = option.offsetTop;
    const bottom = top + option.offsetHeight;
    if (top < list.scrollTop) list.scrollTop = top;
    else if (bottom > list.scrollTop + list.clientHeight) list.scrollTop = bottom - list.clientHeight;
  };
  createEffect(on(query, (text) => {
    const selected = selectedKey();
    highlight(text.trim() === "" && selected !== undefined && byKey().has(selected) ? selected : keys()[0]);
  }));
  createEffect(() => {
    const key = active();
    if (key === undefined || !byKey().has(key)) setActive(keys()[0]);
  });

  const choose = (key: string | undefined): void => {
    const row = key === undefined ? undefined : byKey().get(key);
    if (row) props.onSelect({ provider: row.provider, model: row.model });
  };
  const onKeyDown = (event: KeyboardEvent): void => {
    if (event.isComposing) return;
    const all = keys();
    const index = all.indexOf(active() ?? "");
    const moves: Record<string, number> = {
      ArrowDown: index + 1,
      ArrowUp: index - 1 + all.length,
      Home: 0,
      End: all.length - 1,
    };
    const next = moves[event.key];
    if (next !== undefined) {
      event.preventDefault();
      if (all.length > 0) highlight(all[next % all.length]);
    } else if (event.key === "Enter" || (event.key === " " && !props.searchable)) {
      event.preventDefault();
      choose(active());
    }
  };
  const activeId = (): string | undefined => {
    const key = active();
    return key !== undefined && byKey().has(key) ? optionId(key) : undefined;
  };

  const discovery = (provider: string) => props.settings.models(provider);
  const loading = () => providers().some(({ id: provider }) => discovery(provider).loading);
  const refreshing = () => providers().some(({ id: provider }) => discovery(provider).refreshing);
  const issues = createMemo(() => providers().flatMap(({ id: provider }) => {
    const entry = discovery(provider);
    const found = new Set<AiProviderModelDiscoveryIssue>(entry.result?.issues);
    if (entry.failed) found.add("unavailable");
    // The list already marks providers that are not configured.
    found.delete("unconfigured");
    return [...found].map((issue) => `${props.providerName(provider)}: ${discoveryIssueMessage(issue, aiT())}`);
  }));

  const details = (row: AiCapabilityModel): string =>
    [
      ...(row.default ? [ui.messages().voice.defaultModelBadge] : []),
      ...row.capabilities.map((tag) => tagLabel(tag, aiT())),
      ...(row.dimensions ? [t().dimensions(row.dimensions)] : []),
    ].join(" · ");

  return (
    <div class="grid min-h-0 gap-2">
      <Show when={props.searchable}>
        <div class="relative">
          <IconSearch
            size={15}
            class="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground"
          />
          <input
            type="text"
            role="combobox"
            autocomplete="off"
            aria-label={t().searchModels(props.settings.capability)}
            aria-autocomplete="list"
            aria-expanded={keys().length > 0}
            aria-controls={keys().length > 0 ? `${id}-list` : undefined}
            aria-activedescendant={activeId()}
            placeholder={aiT().searchModelsPlaceholder}
            value={query()}
            onInput={(event) => setQuery(event.currentTarget.value)}
            onKeyDown={onKeyDown}
            class="h-9 w-full rounded-md border border-input bg-background pl-9 pr-3 text-sm text-foreground placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring max-md:h-11"
          />
        </div>
      </Show>
      <Show
        when={keys().length > 0}
        fallback={
          <p role="status" class="px-3 py-6 text-center text-sm text-muted-foreground">
            {loading()
              ? aiT().loadingModels
              : query().trim() === ""
                ? t().noModels(props.settings.capability)
                : t().noModelsMatch(props.settings.capability)}
          </p>
        }
      >
        <div
          ref={(element) => { list = element; }}
          id={`${id}-list`}
          role="listbox"
          aria-label={props.label}
          tabIndex={props.searchable ? -1 : 0}
          aria-activedescendant={props.searchable ? undefined : activeId()}
          onKeyDown={(event) => { if (event.target === list) onKeyDown(event); }}
          class="relative max-h-72 overflow-y-auto overscroll-contain rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <For each={providerIds()}>
            {(provider) => {
              const headingId = `${id}-${encodeURIComponent(provider)}`;
              const rows = createMemo(() =>
                (groups().find((group) => group.provider === provider)?.rows ?? []).map(routeKey));
              const unconfigured = () =>
                providers().find((entry) => entry.id === provider)?.state === "unconfigured";
              return (
                <div role="group" aria-labelledby={headingId} class="pb-1">
                  <div
                    id={headingId}
                    class="sticky top-0 z-10 flex items-baseline justify-between gap-2 bg-popover px-2 py-1.5 text-xs font-medium text-muted-foreground"
                  >
                    {props.providerName(provider)}
                    <Show when={unconfigured()}>
                      {" "}
                      <span class="font-normal text-warning">{aiT().providerStateUnconfigured}</span>
                    </Show>
                  </div>
                  <For each={rows()}>
                    {(key) => (
                      <Show when={byKey().get(key)}>
                        {(row) => (
                          <div
                            id={optionId(key)}
                            role="option"
                            aria-selected={selectedKey() === key}
                            data-model={row().model}
                            // Keeps the focus in the search field.
                            onMouseDown={(event) => event.preventDefault()}
                            onPointerMove={() => setActive(key)}
                            onClick={() => choose(key)}
                            class={cn(
                              "flex min-h-9 cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 max-md:min-h-11",
                              active() === key && "bg-accent text-accent-foreground",
                            )}
                          >
                            <span class="grid min-w-0 flex-1 gap-0.5">
                              <span class="break-words text-sm leading-snug">{row().label ?? row().model}</span>
                              <Show when={details(row()) || row().loaded === false || (row().label && row().label !== row().model)}>
                                {" "}
                                <span class={cn("flex flex-wrap gap-x-2 text-xs", active() === key ? "text-accent-foreground" : "text-muted-foreground")}>
                                  <Show when={row().label && row().label !== row().model}>
                                    <span class="break-all font-mono">{row().model}</span>
                                  </Show>
                                  <Show when={details(row())}>{(text) => <>{" "}<span>{text()}</span></>}</Show>
                                  <Show when={row().loaded === false}>{" "}<span>{t().notLoaded}</span></Show>
                                </span>
                              </Show>
                            </span>
                            <Show when={selectedKey() === key}>
                              <IconCheck size={16} class="shrink-0" />
                            </Show>
                          </div>
                        )}
                      </Show>
                    )}
                  </For>
                </div>
              );
            }}
          </For>
        </div>
      </Show>
      <div class="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-2">
        <div role="status" class="grid min-w-0 flex-1 gap-0.5 text-xs text-muted-foreground">
          <Show when={loading() && keys().length > 0}>
            <span>{aiT().loadingModels}</span>
          </Show>
          <For each={issues()}>{(issue) => <span>{issue}</span>}</For>
        </div>
        <Button
          variant="ghost"
          size="sm"
          aria-label={t().refreshModels(props.settings.capability)}
          loading={refreshing()}
          onClick={() => {
            for (const provider of providers()) void props.settings.refreshModels(provider.id);
          }}
        >
          <Show when={!refreshing()}>
            <IconRefresh size={14} />
          </Show>
          {aiT().refresh}
        </Button>
      </div>
    </div>
  );
}

/** Props for the internal {@link ModelSelect}. */
export interface ModelSelectProps {
  settings: AiSettingsController;
  current: AiCapabilityController;
  /** Accessible name of the button and its list. */
  label: string;
  /** ID of a visible label, used instead of `label` for the button. */
  labelledBy?: string;
  value: AiRoute | null;
  /** Shown instead of a model while `value` is `null`. */
  placeholder: string;
  /** Models to leave out. */
  exclude?: readonly AiRoute[];
  searchable?: boolean;
  disabled?: boolean;
  onSelect: (route: AiRoute) => void;
  /** Shown after the provider name. */
  note?: JSX.Element;
  class?: string;
}

/** Button that shows one model and opens the list to choose another one. */
export function ModelSelect(props: ModelSelectProps): JSX.Element {
  const [open, setOpen] = createSignal(false);
  const valueId = createUniqueId();
  const noteId = createUniqueId();
  let trigger: HTMLElement | null = null;

  // The list stays visible while it fades out: it keeps its rows although the choice changes them.
  const choices = createMemo<Pick<ModelSelectProps, "value" | "exclude">>(
    (shown) => (open() ? { value: props.value, exclude: props.exclude } : shown),
    { value: null },
  );

  const toggle = (next: boolean): void => {
    setOpen(next);
    if (!next) return;
    for (const provider of props.current.state()?.providers ?? []) props.current.loadModels(provider.id);
  };

  return (
    <Popover open={open()} onOpenChange={toggle} placement="bottom-start">
      <PopoverTrigger
        ref={(element: HTMLButtonElement) => { trigger = element; }}
        disabled={props.disabled}
        aria-label={props.labelledBy ? undefined : props.value ? `${props.label}: ${modelName(props.current.catalog(), props.value)}, ${props.settings.providerName(props.value.provider)}` : props.label}
        aria-labelledby={props.labelledBy ? `${props.labelledBy} ${valueId}` : undefined}
        aria-describedby={props.labelledBy ? undefined : noteId}
        data-model={props.value?.model}
        class={cn(
          "flex min-h-11 w-full min-w-0 cursor-pointer items-center gap-2 rounded-md border border-input bg-background px-3 py-1.5 text-left text-sm text-foreground transition-colors motion-reduce:transition-none hover:border-ring/50 hover:bg-accent/30 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-60",
          !props.value && "border-dashed text-muted-foreground",
          props.class,
        )}
      >
        <Show
          when={props.value}
          fallback={
            <>
              <IconPlus size={15} class="shrink-0" />
              <span id={valueId} class="min-w-0 flex-1 truncate">{props.placeholder}</span>
            </>
          }
        >
          {(route) => (
            <span id={valueId} class="grid min-w-0 flex-1 leading-snug">
              <span class="truncate font-medium">{modelName(props.current.catalog(), route())}</span>
              {" "}
              <span class="flex min-w-0 flex-wrap gap-x-2 text-xs text-muted-foreground">
                <span class="truncate">{props.settings.providerName(route().provider)}</span>
                <span id={noteId} class="empty:hidden">{props.note}</span>
              </span>
            </span>
          )}
        </Show>
        <Show when={props.value}>
          <IconChevronDown
            size={15}
            class={cn(
              "shrink-0 text-muted-foreground transition-transform duration-150 motion-reduce:transition-none",
              open() && "rotate-180",
            )}
          />
        </Show>
      </PopoverTrigger>
      <PopoverContent aria-label={props.label} class="w-[min(26rem,calc(100vw-2rem))] p-2">
        <ModelList
          settings={props.current}
          providerName={props.settings.providerName}
          label={props.label}
          value={choices().value}
          exclude={choices().exclude}
          searchable={props.searchable !== false}
          onSelect={(route) => {
            setOpen(false);
            // A dialog that opens now returns the focus to the button later.
            trigger?.focus({ preventScroll: true });
            props.onSelect(route);
          }}
        />
      </PopoverContent>
    </Popover>
  );
}

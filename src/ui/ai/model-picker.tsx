import {
  createEffect,
  createMemo,
  createSignal,
  createUniqueId,
  For,
  on,
  Show,
  type JSX,
} from "solid-js";
import type {
  AiCapabilityTag,
  AiCatalogModel,
  AiModelOverride,
  AiProviderModelSource,
  AiQuickPick,
  AiSettingsSnapshot,
} from "../../chat/index.js";
import { cn } from "../cn.js";
import { usePelenUi, type PelenUiAiSettingsMessages } from "../i18n/index.js";
import { IconCheck, IconSearch } from "../icons.js";
import { Badge } from "../primitives/badge.js";
import { Button } from "../primitives/button.js";
import { Input } from "../primitives/input.js";
import { Label } from "../primitives/label.js";
import { discoverySourceLabel } from "./discovery-labels.js";
import { routeKey } from "./merge-models.js";

/** Props for {@link ModelPicker}. */
export interface ModelPickerProps {
  /** Allowed models in the server Catalog. */
  catalog: readonly (AiCatalogModel & { source?: AiProviderModelSource })[];
  /** Curated Quick Picks presented above the searchable Catalog. */
  quickPicks: AiQuickPick[];
  /** Currently persisted Model Override, or `null` when using Deployment Defaults. */
  current: AiModelOverride | null;
  /** Whether the active route comes from `"defaults"` or an explicit `"override"`. */
  source: AiSettingsSnapshot["source"];
  /** Called with the selected `{ provider, model }` when "Save Override" is clicked. */
  onSave: (o: AiModelOverride) => void | Promise<void>;
  /** Called when "Reset to Defaults" is clicked. */
  onReset: () => void | Promise<void>;
  /** Disables save/reset actions while a mutation is in flight. */
  saving?: boolean;
  /** Shows that providers are being checked for new models. */
  discovering?: boolean;
  /** Additional classes merged onto the root container. */
  class?: string;
}

function capabilityLabel(
  cap: AiCapabilityTag,
  messages: PelenUiAiSettingsMessages,
): string {
  switch (cap) {
    case "vision":
      return messages.capabilityVision;
    case "tools":
      return messages.capabilityTools;
    case "json":
      return messages.capabilityJson;
  }
}

interface ActivePickRef {
  id: string;
  occurrence: number;
}

function isSameModel(
  a: AiModelOverride | null,
  b: { provider: string; model: string } | null,
): boolean {
  return a !== null && b !== null && a.provider === b.provider && a.model === b.model;
}

function getPickRefAt(picks: readonly AiQuickPick[], index: number, id: string): ActivePickRef {
  let occurrence = 0;
  for (let i = 0; i < index; i += 1) {
    if (picks[i]?.id === id) {
      occurrence += 1;
    }
  }
  return { id, occurrence };
}

function findPickIndexByRef(
  picks: readonly AiQuickPick[],
  ref: ActivePickRef,
  selection: AiModelOverride,
): number {
  let seen = 0;
  let firstMatchingId = -1;
  for (let i = 0; i < picks.length; i += 1) {
    const pick = picks[i];
    if (!pick || pick.id !== ref.id) {
      continue;
    }
    const matches = isSameModel(selection, pick);
    if (firstMatchingId === -1 && matches) {
      firstMatchingId = i;
    }
    if (seen === ref.occurrence && matches) {
      return i;
    }
    seen += 1;
  }
  return firstMatchingId;
}

/**
 * Renders a Lothendil-inspired model selector combining curated Quick Picks with a searchable Catalog.
 *
 * @example
 * ```tsx
 * import { ModelPicker } from "@pelen/kit/ui";
 * import type { AiModelOverride, AiSettingsSnapshot } from "@pelen/kit/chat";
 *
 * declare const snapshot: AiSettingsSnapshot;
 * declare function saveOverride(override: AiModelOverride): Promise<void>;
 * declare function resetOverride(): Promise<void>;
 *
 * const view = (
 *   <ModelPicker
 *     catalog={snapshot.catalog}
 *     quickPicks={snapshot.quickPicks}
 *     current={snapshot.override}
 *     source={snapshot.source}
 *     onSave={saveOverride}
 *     onReset={resetOverride}
 *   />
 * );
 * ```
 */
export function ModelPicker(props: ModelPickerProps): JSX.Element {
  const ui = usePelenUi();
  const t = () => ui.messages().aiSettings;
  const [selected, setSelected] = createSignal<AiModelOverride | null>(
    props.current ? { provider: props.current.provider, model: props.current.model } : null,
  );
  const [activePickRef, setActivePickRef] = createSignal<ActivePickRef | null>(null);
  const [query, setQuery] = createSignal("");
  const searchId = createUniqueId();
  let quickPicksGroupRef: HTMLDivElement | undefined;

  const currentKey = createMemo(() =>
    props.current ? `${props.current.provider}\0${props.current.model}` : null,
  );

  createEffect(
    on(
      currentKey,
      () => {
        const current = props.current;
        setActivePickRef(null);
        setSelected(current ? { provider: current.provider, model: current.model } : null);
      },
      { defer: true },
    ),
  );

  const available = createMemo(
    () => new Set([...props.catalog.map(routeKey), ...props.quickPicks.map(routeKey)]),
  );
  createEffect(on(available, (now, before) => {
    const pending = selected();
    if (pending === null || before === undefined || isSameModel(pending, props.current)) return;
    const key = routeKey(pending);
    if (!before.has(key) || now.has(key)) return;
    const current = props.current;
    setActivePickRef(null);
    setSelected(current ? { provider: current.provider, model: current.model } : null);
  }));

  const checkedPickIndex = createMemo(() => {
    const currentSelection = selected();
    if (!currentSelection) {
      return -1;
    }
    const active = activePickRef();
    if (active) {
      const refIndex = findPickIndexByRef(props.quickPicks, active, currentSelection);
      if (refIndex >= 0) {
        return refIndex;
      }
    }
    return props.quickPicks.findIndex((pick) => isSameModel(currentSelection, pick));
  });

  const focusableQuickPickIndex = createMemo(() => {
    const checkedIndex = checkedPickIndex();
    return checkedIndex >= 0 ? checkedIndex : 0;
  });

  const moveQuickPickFocusAndSelect = (targetIndex: number): void => {
    const total = props.quickPicks.length;
    if (total === 0) {
      return;
    }
    const wrapped = (targetIndex + total) % total;
    const nextPick = props.quickPicks[wrapped];
    if (!nextPick) {
      return;
    }
    setActivePickRef(getPickRefAt(props.quickPicks, wrapped, nextPick.id));
    setSelected({ provider: nextPick.provider, model: nextPick.model });
    quickPicksGroupRef?.querySelectorAll<HTMLButtonElement>('[role="radio"]')[wrapped]?.focus();
  };

  const handleQuickPickKeyDown = (index: number, event: KeyboardEvent): void => {
    switch (event.key) {
      case "ArrowRight":
      case "ArrowDown":
        event.preventDefault();
        moveQuickPickFocusAndSelect(index + 1);
        break;
      case "ArrowLeft":
      case "ArrowUp":
        event.preventDefault();
        moveQuickPickFocusAndSelect(index - 1);
        break;
      case "Home":
        event.preventDefault();
        moveQuickPickFocusAndSelect(0);
        break;
      case "End":
        event.preventDefault();
        moveQuickPickFocusAndSelect(props.quickPicks.length - 1);
        break;
    }
  };

  const filteredCatalog = createMemo(() => {
    const needle = query().trim().toLowerCase();
    if (needle.length === 0) {
      return props.catalog;
    }
    return props.catalog.filter(
      (item) =>
        item.provider.toLowerCase().includes(needle) ||
        item.model.toLowerCase().includes(needle) ||
        (item.label?.toLowerCase().includes(needle) ?? false),
    );
  });

  const byKey = createMemo(() => new Map(props.catalog.map((item) => [routeKey(item), item])));
  const filteredKeys = createMemo(() => [...new Set(filteredCatalog().map(routeKey))]);

  const canSave = (): boolean => {
    const currentSelection = selected();
    return !props.saving && currentSelection !== null && !isSameModel(currentSelection, props.current);
  };

  const canReset = (): boolean => !props.saving && props.source !== "defaults";

  const handleSave = (): void => {
    const currentSelection = selected();
    if (!currentSelection || !canSave()) {
      return;
    }
    void props.onSave({ provider: currentSelection.provider, model: currentSelection.model });
  };

  const handleReset = (): void => {
    if (!canReset()) {
      return;
    }
    void props.onReset();
  };

  return (
    <div class={cn("flex flex-col gap-5", props.class)}>
      <Show when={props.quickPicks.length > 0}>
        <div
          ref={(el) => {
            quickPicksGroupRef = el;
          }}
          role="radiogroup"
          aria-label={t().quickPicks}
          class="flex flex-col gap-2"
        >
          <span class="text-sm font-medium text-foreground">{t().quickPicks}</span>
          <div class="grid grid-cols-[repeat(auto-fit,minmax(min(100%,13rem),1fr))] gap-3">
            <For each={props.quickPicks}>
              {(pick, index) => {
                const isSelected = (): boolean => index() === checkedPickIndex();
                return (
                  <button
                    type="button"
                    role="radio"
                    aria-checked={isSelected() ? "true" : "false"}
                    tabIndex={index() === focusableQuickPickIndex() ? 0 : -1}
                    onClick={() => {
                      setActivePickRef(getPickRefAt(props.quickPicks, index(), pick.id));
                      setSelected({ provider: pick.provider, model: pick.model });
                    }}
                    onKeyDown={(event) => handleQuickPickKeyDown(index(), event)}
                    class={cn(
                      "flex min-w-0 flex-col items-start gap-2 rounded-lg border border-border bg-background p-3 text-left transition-colors",
                      "hover:bg-accent/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                      isSelected() && "border-primary bg-accent/60 ring-1 ring-primary",
                    )}
                  >
                    <div class="flex w-full min-w-0 items-start justify-between gap-2">
                      <span class="min-w-0 break-words text-sm font-medium text-foreground">{pick.label}</span>
                      <Show when={isSelected()}>
                        <IconCheck size={14} class="mt-0.5 shrink-0 text-primary" />
                      </Show>
                    </div>
                    <Show when={pick.description}>
                      {(desc) => <span class="w-full min-w-0 break-words text-xs text-muted-foreground">{desc()}</span>}
                    </Show>
                    <span class="w-full min-w-0 break-all font-mono text-xs text-muted-foreground">
                      {`${pick.provider} / ${pick.model}`}
                    </span>
                    <Show when={pick.capabilities && pick.capabilities.length > 0}>
                      <div class="flex flex-wrap gap-1 pt-0.5">
                        <For each={pick.capabilities}>
                          {(cap) => <Badge variant="secondary">{capabilityLabel(cap, t())}</Badge>}
                        </For>
                      </div>
                    </Show>
                  </button>
                );
              }}
            </For>
          </div>
        </div>
      </Show>

      <div class="flex flex-col gap-2">
        <Label for={searchId}>{t().searchModels}</Label>
        <div class="relative">
          <IconSearch
            size={15}
            class="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground"
          />
          <Input
            id={searchId}
            type="text"
            class="pl-9"
            placeholder={t().searchModelsPlaceholder}
            value={query()}
            onInput={(event) => setQuery(event.currentTarget.value)}
          />
        </div>

        <Show
          when={filteredKeys().length > 0}
          fallback={
            <p class="rounded-md border border-dashed border-border py-6 text-center text-sm text-muted-foreground">
              {t().noModelsMatch}
            </p>
          }
        >
          <ul class="max-h-64 divide-y divide-border overflow-y-auto rounded-md border border-border">
            <For each={filteredKeys()}>
              {(key) => (
                <Show when={byKey().get(key)}>
                  {(item) => {
                    const isSelected = (): boolean => isSameModel(selected(), item());
                    return (
                      <li>
                        <button
                          type="button"
                          aria-pressed={isSelected() ? "true" : "false"}
                          onClick={() => {
                            setActivePickRef(null);
                            setSelected({ provider: item().provider, model: item().model });
                          }}
                          class={cn(
                            "flex w-full flex-wrap items-center justify-between gap-2 px-3 py-2.5 text-left text-sm transition-colors",
                            "hover:bg-accent/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
                            isSelected() && "bg-accent/70",
                          )}
                        >
                          <div class="flex min-w-0 flex-col gap-0.5">
                            <div class="flex flex-wrap items-center gap-2">
                              <Show when={item().label}>
                                {(label) => <span class="font-medium text-foreground">{label()}</span>}
                              </Show>
                              <span class="break-all font-mono text-xs text-foreground">{item().model}</span>
                            </div>
                            <span class="font-mono text-xs text-muted-foreground">{item().provider}</span>
                          </div>
                          <div class="flex items-center gap-1.5">
                            <Show when={item().source}>
                              {(source) => (
                                <Badge variant="outline">
                                  {discoverySourceLabel(source(), t())}
                                </Badge>
                              )}
                            </Show>
                            <For each={item().capabilities}>
                              {(cap) => <Badge variant="secondary">{capabilityLabel(cap, t())}</Badge>}
                            </For>
                            <Show when={isSelected()}>
                              <IconCheck size={14} class="text-primary" />
                            </Show>
                          </div>
                        </button>
                      </li>
                    );
                  }}
                </Show>
              )}
            </For>
          </ul>
        </Show>
        <Show when={props.discovering}>
          <p class="text-xs text-muted-foreground">{t().checkingNewModels}</p>
        </Show>
      </div>

      <div class="flex flex-wrap items-center gap-2">
        <Button disabled={!canSave()} loading={props.saving} onClick={handleSave}>
          {t().saveOverride}
        </Button>
        <Button variant="outline" disabled={!canReset()} onClick={handleReset}>
          {t().resetToDefaults}
        </Button>
      </div>
    </div>
  );
}

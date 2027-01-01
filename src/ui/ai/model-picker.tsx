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
import type { AiCapabilityModel, AiRoute } from "../../chat/index.js";
import { cn } from "../cn.js";
import { usePelenUi } from "../i18n/index.js";
import { IconCheck, IconSearch } from "../icons.js";
import { Badge } from "../primitives/badge.js";
import { Button } from "../primitives/button.js";
import { Input } from "../primitives/input.js";
import { Label } from "../primitives/label.js";
import { discoverySourceLabel, tagLabel } from "./discovery-labels.js";
import { routeKey } from "./merge-models.js";

/** Props for {@link ModelPicker}. */
export interface ModelPickerProps {
  /** Models to choose from. */
  catalog: readonly AiCapabilityModel[];
  /** Saved choice, or `null` while Deployment Defaults apply. */
  current: AiRoute | null;
  /** Called with the selected `{ provider, model }` when "Save model" is clicked. */
  onSave: (route: AiRoute) => void | Promise<void>;
  /** Called when "Reset to Defaults" is clicked. */
  onReset: () => void | Promise<void>;
  /** Disables save/reset actions while a mutation is in flight. */
  saving?: boolean;
  /** Shows that providers are being checked for new models. */
  discovering?: boolean;
  /** Additional classes merged onto the root container. */
  class?: string;
}

function isSameModel(
  a: AiRoute | null,
  b: { provider: string; model: string } | null,
): boolean {
  return a !== null && b !== null && a.provider === b.provider && a.model === b.model;
}

/**
 * Controlled model selector with a searchable list.
 *
 * @example
 * ```tsx
 * import { ModelPicker } from "@pelen/kit/ui";
 * import type { AiCapabilityState, AiRoute } from "@pelen/kit/chat";
 *
 * declare const chat: AiCapabilityState;
 * declare function save(route: AiRoute | null): Promise<void>;
 *
 * const view = (
 *   <ModelPicker
 *     catalog={chat.catalog}
 *     current={chat.ladder?.saved?.[0] ?? null}
 *     onSave={save}
 *     onReset={() => save(null)}
 *   />
 * );
 * ```
 */
export function ModelPicker(props: ModelPickerProps): JSX.Element {
  const ui = usePelenUi();
  const t = () => ui.messages().aiSettings;
  const [selected, setSelected] = createSignal<AiRoute | null>(
    props.current ? { provider: props.current.provider, model: props.current.model } : null,
  );
  const [query, setQuery] = createSignal("");
  const searchId = createUniqueId();

  const currentKey = createMemo(() =>
    props.current ? `${props.current.provider}\0${props.current.model}` : null,
  );

  createEffect(
    on(
      currentKey,
      () => {
        const current = props.current;
        setSelected(current ? { provider: current.provider, model: current.model } : null);
      },
      { defer: true },
    ),
  );

  const available = createMemo(() => new Set(props.catalog.map(routeKey)));
  createEffect(on(available, (now, before) => {
    const pending = selected();
    if (pending === null || before === undefined || isSameModel(pending, props.current)) return;
    const key = routeKey(pending);
    if (!before.has(key) || now.has(key)) return;
    const current = props.current;
    setSelected(current ? { provider: current.provider, model: current.model } : null);
  }));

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

  const canReset = (): boolean => !props.saving && props.current !== null;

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
                              {(cap) => <Badge variant="secondary">{tagLabel(cap, t())}</Badge>}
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
          {t().saveModel}
        </Button>
        <Button variant="outline" disabled={!canReset()} onClick={handleReset}>
          {t().resetToDefaults}
        </Button>
      </div>
    </div>
  );
}

import { Combobox as KobalteCombobox, useComboboxContext } from "@kobalte/core/combobox";
import {
  createEffect,
  createMemo,
  createSignal,
  on,
  onCleanup,
  Show,
  splitProps,
  type JSX,
} from "solid-js";
import { cn } from "../cn.js";
import { usePelenUi } from "../i18n/index.js";
import { IconCheck, IconChevronDown } from "../icons.js";
import type { SelectOption } from "./select.js";

/** Single selectable option rendered by {@link Combobox}. */
export type ComboboxOption = SelectOption;

/** Props for {@link Combobox}. */
export interface ComboboxProps {
  /** Available options to filter and display in the dropdown listbox. */
  options: ComboboxOption[];
  /** Controlled selected option value. */
  value?: string;
  /** Initial selected option value in uncontrolled mode. */
  defaultValue?: string;
  /** Called with the newly selected option's `value`. */
  onChange?: (value: string) => void;
  /** Optional visible label rendered above the combobox input. */
  label?: string;
  /** Additional classes merged onto the visible label element. */
  labelClass?: string;
  /** Accessible label applied to the input when no visible `label` is provided. */
  "aria-label"?: string;
  /** Space-separated element IDs describing the combobox input. */
  "aria-describedby"?: string;
  /** Placeholder text shown in the input when empty. */
  placeholder?: string;
  /** Message rendered inside the popup when filtering matches zero options. @default "No matching options." */
  emptyText?: string;
  /** Disables typing, opening, and changing the combobox when `true`. @default false */
  disabled?: boolean;
  /** Controlled open state of the dropdown popup. */
  open?: boolean;
  /** Initial open state of the dropdown popup in uncontrolled mode. @default false */
  defaultOpen?: boolean;
  /** Called when the dropdown popup opens or closes. */
  onOpenChange?: (open: boolean) => void;
  /** DOM `id` applied to the combobox input element. */
  id?: string;
  /** Form field name forwarded to the hidden native select. */
  name?: string;
  /** Test identifier forwarded to the root wrapper element. */
  "data-testid"?: string;
  /** Additional classes merged onto the root wrapper. */
  class?: string;
}

function ComboboxEmpty(props: { text: string }): JSX.Element {
  const ctx = useComboboxContext();
  return (
    <Show when={ctx.listState().collection().getSize() === 0}>
      <div class="px-2 py-6 text-center text-sm text-muted-foreground">
        {props.text}
      </div>
    </Show>
  );
}

function ComboboxResetBridge(props: {
  options: () => ComboboxOption[];
  hiddenSelect: () => HTMLSelectElement | undefined;
  register: (reset: (() => void) | undefined) => void;
}): JSX.Element {
  const ctx = useComboboxContext();
  props.register(() => {
    ctx.resetInputValue(ctx.listState().selectionManager().selectedKeys());
  });

  // When option labels update under unchanged value keys (in either uncontrolled mode or
  // controlled mode with key-memoized selectedOption), Kobalte's selectedKeys() does not
  // emit so resetInputValue never fires on its own. Sync the input label while closed:
  // if focused, only sync when the input still equals the previous selected label so
  // in-progress typing is never clobbered while post-selection focused inputs stay synced.
  createEffect(
    on(
      () => props.options(),
      (_next, prev) => {
        if (!prev || ctx.isOpen()) return;
        const selectedKeys = ctx.listState().selectionManager().selectedKeys();
        if (selectedKeys.size === 0) return;
        if (ctx.isInputFocused()) {
          const selectedKey = [...selectedKeys][0];
          const prevOption = prev.find((opt) => opt.value === selectedKey);
          if (!prevOption || ctx.inputValue() !== prevOption.label) return;
        }
        ctx.resetInputValue(selectedKeys);
      },
    ),
  );

  // Keep Kobalte's HiddenSelect <option> labels synced when option labels update in place
  // or when the displayed collection changes.
  createEffect(() => {
    const selectEl = props.hiddenSelect();
    const currentOptions = props.options();
    ctx.listState().collection();
    if (!selectEl) return;
    const labelsByValue = new Map<string, string>();
    for (const option of currentOptions) {
      labelsByValue.set(option.value, option.label);
    }
    createEffect(() => {
      for (const optionEl of selectEl.options) {
        if (!optionEl.hasAttribute("value")) continue;
        const nextLabel = labelsByValue.get(optionEl.value);
        if (nextLabel !== undefined && optionEl.textContent !== nextLabel) {
          optionEl.textContent = nextLabel;
        }
      }
    });
  });

  onCleanup(() => {
    props.register(undefined);
  });
  return null;
}

/**
 * Native button element for {@link KobalteCombobox.Trigger} that omits Kobalte's
 * auto-injected `aria-labelledby` (which prepends the visible label to our explicit
 * field-specific `aria-label`, producing duplicated names like `"Provider Show Provider options"`).
 */
function ComboboxTriggerButton(
  props: JSX.ButtonHTMLAttributes<HTMLButtonElement>,
): JSX.Element {
  const [, rest] = splitProps(props, ["aria-labelledby"]);
  return <button {...rest} />;
}

/**
 * Accessible searchable single-value combobox backed by `@kobalte/core/combobox`.
 *
 * @example
 * ```tsx
 * import { createSignal } from "solid-js";
 * import { Combobox } from "@pelen/kit/ui";
 *
 * export function ProviderCombobox() {
 *   const [provider, setProvider] = createSignal("anthropic");
 *   return (
 *     <Combobox
 *       label="Provider"
 *       placeholder="Search providers..."
 *       value={provider()}
 *       onChange={setProvider}
 *       options={[
 *         { value: "anthropic", label: "Anthropic" },
 *         { value: "openai", label: "OpenAI" },
 *         { value: "google", label: "Google Gemini", description: "Multimodal models" },
 *       ]}
 *     />
 *   );
 * }
 * ```
 */
export function Combobox(props: ComboboxProps): JSX.Element {
  const ui = usePelenUi();
  const [hiddenSelectElement, setHiddenSelectElement] = createSignal<HTMLSelectElement>();
  let resetInput: (() => void) | undefined;

  const selectedOption = createMemo<ComboboxOption | null | undefined>(
    () => {
      if (props.value === undefined) return undefined;
      return props.options.find((opt) => opt.value === props.value) ?? null;
    },
    undefined,
    {
      equals: (prev, next) =>
        prev === next || (prev != null && next != null && prev.value === next.value),
    },
  );

  const defaultSelectedOption = (): ComboboxOption | undefined => {
    if (props.defaultValue === undefined) return undefined;
    return props.options.find((opt) => opt.value === props.defaultValue);
  };

  return (
    <KobalteCombobox<ComboboxOption>
      options={props.options}
      optionValue="value"
      optionTextValue="label"
      optionLabel="label"
      optionDisabled="disabled"
      value={selectedOption()}
      defaultValue={defaultSelectedOption()}
      onChange={(next) => {
        if (next) {
          const controlled = props.value !== undefined;
          props.onChange?.(next.value);
          if (controlled) {
            resetInput?.();
          }
        }
      }}
      open={props.open}
      defaultOpen={props.defaultOpen}
      onOpenChange={(open) => props.onOpenChange?.(open)}
      placeholder={props.placeholder}
      disabled={props.disabled}
      name={props.name}
      disallowEmptySelection
      defaultFilter="contains"
      allowsEmptyCollection={true}
      sameWidth={true}
      gutter={4}
      flip={true}
      data-testid={props["data-testid"]}
      class={cn("flex flex-col gap-1.5", props.class)}
      itemComponent={(itemProps) => (
        <KobalteCombobox.Item
          item={itemProps.item}
          class="relative flex min-h-11 w-full cursor-pointer select-none items-center justify-between gap-2 rounded-sm px-2 py-1.5 text-sm text-popover-foreground outline-none transition-colors data-[highlighted]:bg-accent data-[highlighted]:text-accent-foreground data-[disabled]:pointer-events-none data-[disabled]:opacity-50 md:min-h-0"
        >
          <div class="flex min-w-0 flex-1 items-center gap-2">
            <Show when={itemProps.item.rawValue.icon}>
              {(icon) => (
                <span class="inline-flex shrink-0 items-center text-muted-foreground">
                  {icon()}
                </span>
              )}
            </Show>
            <div class="flex min-w-0 flex-1 flex-col">
              <KobalteCombobox.ItemLabel class="truncate">
                {itemProps.item.rawValue.label}
              </KobalteCombobox.ItemLabel>
              <Show when={itemProps.item.rawValue.description}>
                <KobalteCombobox.ItemDescription class="truncate text-xs text-muted-foreground">
                  {itemProps.item.rawValue.description}
                </KobalteCombobox.ItemDescription>
              </Show>
            </div>
          </div>
          <KobalteCombobox.ItemIndicator class="shrink-0 text-primary">
            <IconCheck size={14} />
          </KobalteCombobox.ItemIndicator>
        </KobalteCombobox.Item>
      )}
    >
      <ComboboxResetBridge
        options={() => props.options}
        hiddenSelect={hiddenSelectElement}
        register={(fn) => {
          resetInput = fn;
        }}
      />
      <Show when={props.label}>
        <KobalteCombobox.Label
          class={cn("text-sm font-medium leading-none text-foreground", props.labelClass)}
        >
          {props.label}
        </KobalteCombobox.Label>
      </Show>
      <KobalteCombobox.HiddenSelect
        ref={(element: HTMLSelectElement) => {
          setHiddenSelectElement(element);
        }}
      />
      <KobalteCombobox.Control class="flex min-h-11 w-full items-center rounded-md border border-input bg-background text-sm text-foreground shadow-sm transition-colors hover:border-ring/50 focus-within:outline-none focus-within:ring-2 focus-within:ring-ring focus-within:ring-offset-2 focus-within:ring-offset-background data-[disabled]:cursor-not-allowed data-[disabled]:opacity-50 md:h-9 md:min-h-0">
        <KobalteCombobox.Input
          id={props.id}
          aria-label={props.label ? undefined : props["aria-label"]}
          aria-describedby={props["aria-describedby"]}
          class="min-h-11 w-full min-w-0 flex-1 bg-transparent px-3 py-1 text-sm text-foreground placeholder:text-muted-foreground focus:outline-none disabled:cursor-not-allowed md:h-full md:min-h-0"
        />
        <KobalteCombobox.Trigger
          as={ComboboxTriggerButton}
          aria-label={
            props.label
              ? ui.messages().primitives.comboboxShowOptionsFor(props.label)
              : props["aria-label"]
                ? ui.messages().primitives.comboboxShowOptionsFor(props["aria-label"])
                : ui.messages().primitives.comboboxToggleOptions
          }
          class="inline-flex min-h-11 shrink-0 cursor-pointer items-center justify-center px-2.5 text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-50 md:h-full md:min-h-0"
        >
          <KobalteCombobox.Icon class="inline-flex shrink-0 items-center text-muted-foreground transition-transform duration-150 data-[expanded]:rotate-180">
            <IconChevronDown size={14} />
          </KobalteCombobox.Icon>
        </KobalteCombobox.Trigger>
      </KobalteCombobox.Control>
      <KobalteCombobox.Portal>
        <div
          role="region"
          data-kb-top-layer=""
          aria-label={
            props.label
              ? ui.messages().primitives.selectOptionsFor(props.label)
              : props["aria-label"]
                ? ui.messages().primitives.selectOptionsFor(props["aria-label"])
                : ui.messages().primitives.comboboxOptions
          }
        >
          <KobalteCombobox.Content class="z-50 min-w-[8rem] max-w-[calc(100vw-1rem)] overflow-hidden rounded-md border border-border bg-popover p-1 text-popover-foreground shadow-md [transform-origin:var(--kb-popper-content-transform-origin)] data-[expanded]:animate-[pelen-pop-in_150ms_var(--ease-out-expo)] data-[closed]:animate-[pelen-pop-out_120ms_ease-in_forwards]">
            <KobalteCombobox.Listbox class="max-h-60 overflow-y-auto focus:outline-none" />
            <ComboboxEmpty text={props.emptyText ?? ui.messages().primitives.comboboxEmpty} />
          </KobalteCombobox.Content>
        </div>
      </KobalteCombobox.Portal>
    </KobalteCombobox>
  );
}

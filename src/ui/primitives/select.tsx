import { Select as KobalteSelect, useSelectContext } from "@kobalte/core/select";
import { Show, type JSX } from "solid-js";
import { cn } from "../cn.js";
import { IconCheck, IconChevronDown } from "../icons.js";

/** Single selectable option rendered by {@link Select}. */
export interface SelectOption {
  /** Stable option value emitted to `onChange`. */
  value: string;
  /** Human-readable option label shown in the trigger and listbox. */
  label: string;
  /** Optional secondary description rendered below the option label. */
  description?: string;
  /** Optional leading icon rendered beside the option label. */
  icon?: JSX.Element;
  /** Prevents selecting this option when `true`. @default false */
  disabled?: boolean;
}

/** Props for {@link Select}. */
export interface SelectProps {
  /** Available options to display in the dropdown listbox. */
  options: SelectOption[];
  /** Controlled selected option value. */
  value?: string;
  /** Initial selected option value in uncontrolled mode. */
  defaultValue?: string;
  /** Called with the newly selected option's `value`. */
  onChange?: (value: string) => void;
  /** Called when the dropdown listbox opens or closes. */
  onOpenChange?: (open: boolean) => void;
  /**
   * Whether to emit selection events for an unchanged value.
   * @default true
   * @remarks Set to `false` to keep the listbox open when async options arrive and the selection is preserved.
   */
  allowDuplicateSelectionEvents?: boolean;
  /** Optional accessible label rendered above the trigger. */
  label?: string;
  /** Additional classes merged onto the visible label element. */
  labelClass?: string;
  /** Accessible `aria-label` applied to the trigger when no visible `label` is provided. */
  ariaLabel?: string;
  /** Placeholder text shown when no option is selected. */
  placeholder?: string;
  /** Disables opening and changing the select when `true`. @default false */
  disabled?: boolean;
  /** Additional classes merged onto the root wrapper. */
  class?: string;
  /** Form field name forwarded to the hidden native select. */
  name?: string;
}

function SelectValueDisplay(props: { placeholder?: string }): JSX.Element {
  const ctx = useSelectContext();
  const current = () => ctx.selectedOptions()[0] as SelectOption | undefined;
  return (
    <Show
      when={current()}
      fallback={
        <span class="min-w-0 flex-1 truncate text-left text-muted-foreground">
          {props.placeholder}
        </span>
      }
    >
      {(opt) => <span class="min-w-0 flex-1 truncate text-left">{opt().label}</span>}
    </Show>
  );
}

/**
 * Accessible single-value dropdown select backed by `@kobalte/core/select`.
 *
 * @example
 * ```tsx
 * import { createSignal } from "solid-js";
 * import { Select } from "@pelen/kit/ui";
 *
 * export function ProviderSelect() {
 *   const [provider, setProvider] = createSignal("anthropic");
 *   return (
 *     <Select
 *       label="Provider"
 *       value={provider()}
 *       onChange={setProvider}
 *       options={[
 *         { value: "anthropic", label: "Anthropic" },
 *         { value: "openai", label: "OpenAI" },
 *         { value: "opencode-go", label: "OpenCode Go", description: "Subscription models" },
 *       ]}
 *     />
 *   );
 * }
 * ```
 */
export function Select(props: SelectProps): JSX.Element {
  const selectedOption = (): SelectOption | null | undefined => {
    if (props.value === undefined) return undefined;
    return props.options.find((opt) => opt.value === props.value) ?? null;
  };

  const defaultSelectedOption = (): SelectOption | undefined => {
    if (props.defaultValue === undefined) return undefined;
    return props.options.find((opt) => opt.value === props.defaultValue);
  };

  return (
    <KobalteSelect<SelectOption>
      options={props.options}
      optionValue="value"
      optionTextValue="label"
      optionDisabled="disabled"
      value={selectedOption()}
      defaultValue={defaultSelectedOption()}
      onChange={(next) => {
        if (next) {
          props.onChange?.(next.value);
        }
      }}
      onOpenChange={(open) => props.onOpenChange?.(open)}
      placeholder={props.placeholder}
      disabled={props.disabled}
      name={props.name}
      disallowEmptySelection
      allowDuplicateSelectionEvents={props.allowDuplicateSelectionEvents ?? true}
      sameWidth={true}
      gutter={4}
      flip={true}
      class={cn("flex flex-col gap-1.5", props.class)}
      itemComponent={(itemProps) => (
        <KobalteSelect.Item
          item={itemProps.item}
          class="relative flex w-full cursor-pointer select-none items-center justify-between gap-2 rounded-sm px-2 py-1.5 text-sm text-popover-foreground outline-none transition-colors data-[highlighted]:bg-accent data-[highlighted]:text-accent-foreground data-[disabled]:pointer-events-none data-[disabled]:opacity-50"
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
              <KobalteSelect.ItemLabel class="truncate">
                {itemProps.item.rawValue.label}
              </KobalteSelect.ItemLabel>
              <Show when={itemProps.item.rawValue.description}>
                <KobalteSelect.ItemDescription class="truncate text-xs text-muted-foreground">
                  {itemProps.item.rawValue.description}
                </KobalteSelect.ItemDescription>
              </Show>
            </div>
          </div>
          <KobalteSelect.ItemIndicator class="shrink-0 text-primary">
            <IconCheck size={14} />
          </KobalteSelect.ItemIndicator>
        </KobalteSelect.Item>
      )}
    >
      <Show when={props.label}>
        <KobalteSelect.Label
          class={cn("text-sm font-medium leading-none text-foreground", props.labelClass)}
        >
          {props.label}
        </KobalteSelect.Label>
      </Show>
      <KobalteSelect.HiddenSelect />
      <KobalteSelect.Trigger
        role="combobox"
        aria-label={props.label ? undefined : props.ariaLabel}
        class="flex h-9 w-full cursor-pointer items-center justify-between gap-2 rounded-md border border-input bg-background px-3 py-1 text-sm text-foreground shadow-sm transition-colors hover:border-ring/50 hover:bg-accent/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background disabled:cursor-not-allowed disabled:opacity-50"
      >
        <SelectValueDisplay placeholder={props.placeholder} />
        <KobalteSelect.Icon class="inline-flex shrink-0 items-center text-muted-foreground transition-transform duration-150 data-[expanded]:rotate-180">
          <IconChevronDown size={14} />
        </KobalteSelect.Icon>
      </KobalteSelect.Trigger>
      <KobalteSelect.Portal>
        <div
          role="region"
          data-kb-top-layer=""
          aria-label={
            props.label
              ? `${props.label} options`
              : props.ariaLabel
                ? `${props.ariaLabel} options`
                : "Select options"
          }
        >
          <KobalteSelect.Content class="z-50 min-w-[8rem] overflow-hidden rounded-md border border-border bg-popover p-1 text-popover-foreground shadow-md [transform-origin:var(--kb-popper-content-transform-origin)] data-[expanded]:animate-[pelen-pop-in_150ms_var(--ease-out-expo)] data-[closed]:animate-[pelen-pop-out_120ms_ease-in_forwards]">
            <KobalteSelect.Listbox class="max-h-60 overflow-y-auto focus:outline-none" />
          </KobalteSelect.Content>
        </div>
      </KobalteSelect.Portal>
    </KobalteSelect>
  );
}

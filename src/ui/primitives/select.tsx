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
  /** Optional accessible label rendered above the trigger. */
  label?: string;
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
    <span class="truncate">
      <Show
        when={current()}
        fallback={<span class="text-muted-foreground">{props.placeholder}</span>}
      >
        {(opt) => opt().label}
      </Show>
    </span>
  );
}

/** Accessible single-value dropdown select backed by `@kobalte/core/select`. */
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
      placeholder={props.placeholder}
      disabled={props.disabled}
      name={props.name}
      disallowEmptySelection
      allowDuplicateSelectionEvents
      class={cn("flex flex-col gap-1.5", props.class)}
      itemComponent={(itemProps) => (
        <KobalteSelect.Item
          item={itemProps.item}
          class="relative flex w-full cursor-default select-none items-center justify-between gap-2 rounded-sm px-2 py-1.5 text-sm text-popover-foreground outline-none data-[highlighted]:bg-accent data-[highlighted]:text-accent-foreground data-[disabled]:pointer-events-none data-[disabled]:opacity-50"
        >
          <KobalteSelect.ItemLabel>{itemProps.item.rawValue.label}</KobalteSelect.ItemLabel>
          <KobalteSelect.ItemIndicator class="text-primary">
            <IconCheck size={14} />
          </KobalteSelect.ItemIndicator>
        </KobalteSelect.Item>
      )}
    >
      <Show when={props.label}>
        <KobalteSelect.Label class="text-sm font-medium leading-none text-foreground">
          {props.label}
        </KobalteSelect.Label>
      </Show>
      <KobalteSelect.HiddenSelect />
      <KobalteSelect.Trigger
        role="combobox"
        class="flex h-9 w-full items-center justify-between gap-2 rounded-md border border-input bg-background px-3 py-1 text-sm text-foreground shadow-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background disabled:cursor-not-allowed disabled:opacity-50"
      >
        <SelectValueDisplay placeholder={props.placeholder} />
        <KobalteSelect.Icon class="text-muted-foreground">
          <IconChevronDown size={14} />
        </KobalteSelect.Icon>
      </KobalteSelect.Trigger>
      <KobalteSelect.Portal>
        <KobalteSelect.Content class="z-50 min-w-[8rem] overflow-hidden rounded-md border border-border bg-popover p-1 text-popover-foreground shadow-md">
          <KobalteSelect.Listbox class="max-h-60 overflow-y-auto focus:outline-none" />
        </KobalteSelect.Content>
      </KobalteSelect.Portal>
    </KobalteSelect>
  );
}

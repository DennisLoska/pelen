import { Checkbox as KobalteCheckbox } from "@kobalte/core/checkbox";
import type { JSX } from "solid-js";
import { cn } from "../cn.js";
import { IconCheck } from "../icons.js";

/** Props for {@link Checkbox}. */
export interface CheckboxProps {
  /** Controlled checked state of the checkbox. */
  checked?: boolean;
  /** Initial checked state in uncontrolled mode. */
  defaultChecked?: boolean;
  /** Called when the checkbox toggles to a new boolean state. */
  onChange?: (checked: boolean) => void;
  /** Accessible label rendered beside the checkbox control. */
  label: JSX.Element;
  /** Visually hides the label (keeps it accessible via `sr-only`) and removes trailing gap. @default false */
  hideLabel?: boolean;
  /** Disables interaction when `true`. @default false */
  disabled?: boolean;
  /** Additional classes merged onto the checkbox root container. */
  class?: string;
}

/**
 * Accessible checkbox with check indicator backed by `@kobalte/core/checkbox`.
 *
 * @example
 * ```tsx
 * import { createSignal } from "solid-js";
 * import { Checkbox } from "@pelen/kit/ui";
 *
 * export function Consent() {
 *   const [allowed, setAllowed] = createSignal(false);
 *   return <Checkbox label="Allow tool calls" checked={allowed()} onChange={setAllowed} />;
 * }
 * ```
 */
export function Checkbox(props: CheckboxProps): JSX.Element {
  return (
    <KobalteCheckbox
      checked={props.checked}
      defaultChecked={props.defaultChecked}
      onChange={props.onChange}
      disabled={props.disabled}
      class={cn(
        "inline-flex items-center",
        !props.hideLabel && "gap-2",
        props.class,
      )}
    >
      <KobalteCheckbox.Input class="peer sr-only" />
      <KobalteCheckbox.Control class="inline-flex size-4 shrink-0 cursor-pointer items-center justify-center rounded-[4px] border border-muted-foreground/45 bg-background text-primary-foreground shadow-2xs transition-all duration-150 hover:border-primary/75 peer-focus-visible:outline-none peer-focus-visible:ring-2 peer-focus-visible:ring-ring peer-focus-visible:ring-offset-2 peer-focus-visible:ring-offset-background data-[focus-visible]:outline-none data-[focus-visible]:ring-2 data-[focus-visible]:ring-ring data-[focus-visible]:ring-offset-2 data-[focus-visible]:ring-offset-background data-[checked]:border-primary data-[checked]:bg-primary data-[checked]:hover:bg-primary/90 data-[disabled]:cursor-not-allowed data-[disabled]:opacity-50">
        <KobalteCheckbox.Indicator class="inline-flex items-center justify-center leading-none">
          <IconCheck size={11} class="stroke-[2.75]" />
        </KobalteCheckbox.Indicator>
      </KobalteCheckbox.Control>
      <KobalteCheckbox.Label
        class={cn(
          props.hideLabel
            ? "sr-only"
            : "cursor-pointer select-none text-sm font-medium leading-none text-foreground data-[disabled]:cursor-not-allowed data-[disabled]:opacity-50",
        )}
      >
        {props.label}
      </KobalteCheckbox.Label>
    </KobalteCheckbox>
  );
}

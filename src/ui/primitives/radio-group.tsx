import { RadioGroup as KobalteRadioGroup } from "@kobalte/core/radio-group";
import { Show, splitProps, type JSX } from "solid-js";
import { cn } from "../cn.js";

/** Layout axis for items rendered inside {@link RadioGroup}. */
export type RadioGroupOrientation = "vertical" | "horizontal";

/** Props for {@link RadioGroup}. */
export interface RadioGroupProps {
  /** Controlled value of the currently selected radio item. */
  value?: string;
  /** Initial selected value in uncontrolled mode. */
  defaultValue?: string;
  /** Called with the newly selected item value when selection changes. */
  onChange?: (value: string) => void;
  /** Layout and keyboard navigation axis for radio items. @default "vertical" */
  orientation?: RadioGroupOrientation;
  /** Disables interaction on every item in the group when `true`. @default false */
  disabled?: boolean;
  /** Optional visible label rendered above the radio items. */
  label?: string;
  /** Optional helper description associated with the radio group. */
  description?: string;
  /** Form field name applied to the underlying radio inputs. */
  name?: string;
  /** Optional DOM identifier forwarded to the radiogroup root element. */
  id?: string;
  /** Test identifier forwarded to the radiogroup root element. */
  "data-testid"?: string;
  /** Accessible `aria-label` applied when no visible `label` is provided. */
  "aria-label"?: string;
  /** Additional element IDs describing the radio group. */
  "aria-describedby"?: string;
  /** Additional classes merged onto the radiogroup root container. */
  class?: string;
  /** {@link RadioGroupItem} elements rendered inside the group. */
  children?: JSX.Element;
}

/**
 * Accessible radio group backed by `@kobalte/core/radio-group`.
 *
 * @example
 * ```tsx
 * import { createSignal } from "solid-js";
 * import { RadioGroup, RadioGroupItem } from "@pelen/kit/ui";
 *
 * export function RoutingModePicker() {
 *   const [mode, setMode] = createSignal("auto");
 *   return (
 *     <RadioGroup
 *       label="Routing mode"
 *       description="Choose how requests are routed across models."
 *       value={mode()}
 *       onChange={setMode}
 *     >
 *       <RadioGroupItem value="auto" label="Auto" />
 *       <RadioGroupItem value="strict" label="Strict" />
 *     </RadioGroup>
 *   );
 * }
 * ```
 */
export function RadioGroup(props: RadioGroupProps): JSX.Element {
  const orientation = (): RadioGroupOrientation => props.orientation ?? "vertical";

  return (
    <KobalteRadioGroup
      value={props.value}
      defaultValue={props.defaultValue}
      onChange={props.onChange}
      orientation={orientation()}
      disabled={props.disabled}
      name={props.name}
      id={props.id}
      data-testid={props["data-testid"]}
      aria-label={props.label ? undefined : props["aria-label"]}
      aria-describedby={props["aria-describedby"]}
      class={cn("flex flex-col gap-2", props.class)}
    >
      <Show when={props.label || props.description}>
        <div class="flex flex-col gap-1">
          <Show when={props.label}>
            <KobalteRadioGroup.Label class="text-sm font-medium leading-none text-foreground data-[disabled]:cursor-not-allowed data-[disabled]:opacity-50">
              {props.label}
            </KobalteRadioGroup.Label>
          </Show>
          <Show when={props.description}>
            <KobalteRadioGroup.Description class="text-xs text-muted-foreground">
              {props.description}
            </KobalteRadioGroup.Description>
          </Show>
        </div>
      </Show>
      <div
        role="presentation"
        class={
          orientation() === "horizontal"
            ? "flex flex-row flex-wrap items-center gap-4"
            : "flex flex-col gap-2"
        }
      >
        {props.children}
      </div>
    </KobalteRadioGroup>
  );
}

/** Props for {@link RadioGroupItem}. */
export interface RadioGroupItemProps {
  /** Stable option value emitted to {@link RadioGroupProps.onChange}. */
  value: string;
  /** Accessible label rendered beside the radio indicator. */
  label: JSX.Element;
  /** Optional secondary description rendered below the item label. */
  description?: JSX.Element;
  /** Disables selecting this item when `true`. @default false */
  disabled?: boolean;
  /** Optional DOM identifier forwarded to the radio item container. */
  id?: string;
  /** Test identifier forwarded to the radio item container. */
  "data-testid"?: string;
  /** Additional classes merged onto the radio item container. */
  class?: string;
}

/**
 * Single selectable radio option rendered inside {@link RadioGroup}.
 *
 * @example
 * ```tsx
 * import { RadioGroup, RadioGroupItem } from "@pelen/kit/ui";
 *
 * export function PlanChoice() {
 *   return (
 *     <RadioGroup label="Plan" defaultValue="free">
 *       <RadioGroupItem value="free" label="Free" description="Up to 100 requests per day" />
 *       <RadioGroupItem value="pro" label="Pro" description="Unlimited priority routing" />
 *     </RadioGroup>
 *   );
 * }
 * ```
 */
export function RadioGroupItem(props: RadioGroupItemProps): JSX.Element {
  return (
    <KobalteRadioGroup.Item
      value={props.value}
      disabled={props.disabled}
      id={props.id}
      data-testid={props["data-testid"]}
      class={cn("inline-flex items-start gap-2.5 data-[disabled]:cursor-not-allowed", props.class)}
    >
      <KobalteRadioGroup.ItemInput class="peer sr-only" />
      <KobalteRadioGroup.ItemControl class="mt-0.5 inline-flex size-4 shrink-0 cursor-pointer items-center justify-center rounded-full border border-input bg-background transition-colors peer-focus-visible:outline-none peer-focus-visible:ring-2 peer-focus-visible:ring-ring peer-focus-visible:ring-offset-2 peer-focus-visible:ring-offset-background data-[checked]:border-primary data-[disabled]:pointer-events-none data-[disabled]:cursor-not-allowed data-[disabled]:opacity-50">
        <KobalteRadioGroup.ItemIndicator class="size-2 rounded-full bg-primary" />
      </KobalteRadioGroup.ItemControl>
      <div class="flex flex-col gap-0.5">
        <KobalteRadioGroup.ItemLabel class="cursor-pointer select-none text-sm font-medium leading-5 text-foreground data-[disabled]:cursor-not-allowed data-[disabled]:opacity-50">
          {props.label}
        </KobalteRadioGroup.ItemLabel>
        <Show when={props.description}>
          <KobalteRadioGroup.ItemDescription class="text-xs text-muted-foreground data-[disabled]:opacity-50">
            {props.description}
          </KobalteRadioGroup.ItemDescription>
        </Show>
      </div>
    </KobalteRadioGroup.Item>
  );
}

/** Props for {@link RadioInput}. */
export interface RadioInputProps extends Omit<JSX.InputHTMLAttributes<HTMLInputElement>, "type"> {
  /** Marks the control invalid (`aria-invalid="true"`) and applies error styling. @default false */
  invalid?: boolean;
  /** Additional classes merged onto the `<input>` element. */
  class?: string;
  /** Test identifier forwarded to the `<input>` element. */
  "data-testid"?: string;
}

/**
 * Lightweight token-styled native radio input (`<input type="radio">`).
 *
 * @example
 * ```tsx
 * import { RadioInput } from "@pelen/kit/ui";
 *
 * export function TableRowRadio() {
 *   return <RadioInput name="selected-row" value="row-1" aria-label="Select row 1" />;
 * }
 * ```
 */
export function RadioInput(props: RadioInputProps): JSX.Element {
  const [local, rest] = splitProps(props, ["invalid", "class", "aria-invalid"]);
  return (
    <input
      {...rest}
      type="radio"
      class={cn(
        "size-4 shrink-0 cursor-pointer border-input accent-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50 aria-[invalid=true]:border-destructive aria-[invalid=true]:focus-visible:ring-destructive",
        local.class,
      )}
      aria-invalid={local.invalid ? "true" : local["aria-invalid"]}
    />
  );
}

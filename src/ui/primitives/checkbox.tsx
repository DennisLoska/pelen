import { Checkbox as KobalteCheckbox } from "@kobalte/core/checkbox";
import { createMemo, Match, Switch as SwitchFlow, type JSX } from "solid-js";
import { cn } from "../cn.js";
import { IconCheck } from "../icons.js";
import { OVERLAY_INPUT_CLASS, OVERLAY_LABEL_CLASS, touchTargetClass } from "./touch-target.js";

/** Props for {@link Checkbox}. */
export interface CheckboxProps {
  /** Controlled checked state of the checkbox. */
  checked?: boolean;
  /** Initial checked state in uncontrolled mode. */
  defaultChecked?: boolean;
  /** Called when the checkbox toggles to a new boolean state. */
  onChange?: (checked: boolean) => void;
  /** Accessible label rendered beside the checkbox control. */
  label?: JSX.Element;
  /** Visually hides `label` while keeping it as the accessible name. @default false */
  hideLabel?: boolean;
  /** Additional classes merged onto the visible label element. */
  labelClass?: string;
  /** Vertical alignment of the control against the label: `"center"` for single-line labels, `"start"` for wrapped text. @default "center" */
  align?: "center" | "start";
  /** Mobile hit area: `"auto"` is at least 44px below `md`, `"compact"` keeps the desktop size. @default "auto" */
  touchTarget?: "auto" | "compact";
  /** Disables interaction when `true`. @default false */
  disabled?: boolean;
  /** Native `id` attribute forwarded to the underlying `<input>` element. */
  id?: string;
  /** Form field name submitted when the checkbox is inside a `<form>`. */
  name?: string;
  /** Form value submitted when the checkbox is checked. */
  value?: string;
  /** Native tooltip text forwarded to the underlying `<input>` element. */
  title?: string;
  /** Test identifier forwarded to the underlying `<input>` element. */
  "data-testid"?: string;
  /** Accessible name forwarded to the underlying `<input>`, overriding `<label>` association. */
  "aria-label"?: string;
  /** Space-separated element IDs describing the checkbox, forwarded to the underlying `<input>`. */
  "aria-describedby"?: string;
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
  const label = createMemo(() => props.label);
  const hasVisibleLabel = () => Boolean(label()) && !props.hideLabel;
  const isStart = () => props.align === "start";

  return (
    <KobalteCheckbox
      checked={props.checked}
      defaultChecked={props.defaultChecked}
      onChange={props.onChange}
      disabled={props.disabled}
      name={props.name}
      value={props.value}
      class={cn(
        "relative isolate inline-flex min-w-0 has-disabled:cursor-not-allowed",
        isStart() ? "items-start" : "items-center",
        hasVisibleLabel() ? "gap-2" : "max-md:justify-center",
        touchTargetClass(props.touchTarget, hasVisibleLabel() ? "row" : "square"),
        isStart() && props.touchTarget !== "compact" && "max-md:py-3",
        props.class,
      )}
    >
      <KobalteCheckbox.Input
        class={cn("peer", OVERLAY_INPUT_CLASS)}
        id={props.id}
        title={props.title}
        data-testid={props["data-testid"]}
        aria-label={props["aria-label"]}
        aria-describedby={props["aria-describedby"]}
      />
      <KobalteCheckbox.Control
        class={cn(
          "inline-flex size-4 shrink-0 cursor-pointer items-center justify-center rounded-[4px] border border-muted-foreground/45 bg-background text-primary-foreground shadow-2xs transition-all duration-150 hover:border-primary/75 peer-focus-visible:outline-none peer-focus-visible:ring-2 peer-focus-visible:ring-ring peer-focus-visible:ring-offset-2 peer-focus-visible:ring-offset-background peer-disabled:opacity-50 data-[focus-visible]:outline-none data-[focus-visible]:ring-2 data-[focus-visible]:ring-ring data-[focus-visible]:ring-offset-2 data-[focus-visible]:ring-offset-background data-[checked]:border-primary data-[checked]:bg-primary data-[checked]:hover:bg-primary/90 data-[disabled]:cursor-not-allowed data-[disabled]:opacity-50",
          isStart() && "mt-0.5",
        )}
      >
        <KobalteCheckbox.Indicator class="inline-flex items-center justify-center leading-none">
          <IconCheck size={11} class="stroke-[2.75]" />
        </KobalteCheckbox.Indicator>
      </KobalteCheckbox.Control>
      <SwitchFlow>
        <Match when={label() && !props["aria-label"]}>
          <KobalteCheckbox.Label
            class={props.hideLabel ? "sr-only" : cn(OVERLAY_LABEL_CLASS, props.labelClass)}
          >
            {label()}
          </KobalteCheckbox.Label>
        </Match>
        <Match when={hasVisibleLabel()}>
          <span class={cn(OVERLAY_LABEL_CLASS, props.labelClass)}>{label()}</span>
        </Match>
      </SwitchFlow>
    </KobalteCheckbox>
  );
}

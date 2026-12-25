import { Switch as KobalteSwitch } from "@kobalte/core/switch";
import { createMemo, Match, Switch as SwitchFlow, type JSX } from "solid-js";
import { cn } from "../cn.js";
import { OVERLAY_INPUT_CLASS, OVERLAY_LABEL_CLASS, touchTargetClass } from "./touch-target.js";

/** Props for {@link Switch}. */
export interface SwitchProps {
  /** Controlled checked state of the switch. */
  checked?: boolean;
  /** Initial checked state in uncontrolled mode. */
  defaultChecked?: boolean;
  /** Called when the switch toggles to a new boolean state. */
  onChange?: (checked: boolean) => void;
  /** Accessible label rendered beside the switch control. */
  label?: JSX.Element;
  /** Visually hides `label` while keeping it as the accessible name. @default false */
  hideLabel?: boolean;
  /** Additional classes merged onto the visible label element. */
  labelClass?: string;
  /** Mobile hit area: `"auto"` is at least 44px below `md`, `"compact"` keeps the desktop size. @default "auto" */
  touchTarget?: "auto" | "compact";
  /** Disables interaction when `true`. @default false */
  disabled?: boolean;
  /** Native `id` attribute forwarded to the underlying `<input>` element. */
  id?: string;
  /** Form field name submitted when the switch is inside a `<form>`. */
  name?: string;
  /** Form value submitted when the switch is checked. */
  value?: string;
  /** Native tooltip text forwarded to the underlying `<input>` element. */
  title?: string;
  /** Test identifier forwarded to the underlying `<input>` element. */
  "data-testid"?: string;
  /** Accessible name forwarded to the underlying `<input>`, overriding `<label>` association. */
  "aria-label"?: string;
  /** Space-separated element IDs describing the switch, forwarded to the underlying `<input>`. */
  "aria-describedby"?: string;
  /** Additional classes merged onto the switch root container. */
  class?: string;
}

/**
 * Accessible binary toggle backed by `@kobalte/core/switch`.
 *
 * @example
 * ```tsx
 * import { createSignal } from "solid-js";
 * import { Switch } from "@pelen/kit/ui";
 *
 * export function StreamingToggle() {
 *   const [enabled, setEnabled] = createSignal(true);
 *   return <Switch label="Stream responses" checked={enabled()} onChange={setEnabled} />;
 * }
 * ```
 */
export function Switch(props: SwitchProps): JSX.Element {
  const label = createMemo(() => props.label);
  const hasVisibleLabel = () => Boolean(label()) && !props.hideLabel;

  return (
    <KobalteSwitch
      checked={props.checked}
      defaultChecked={props.defaultChecked}
      onChange={props.onChange}
      disabled={props.disabled}
      name={props.name}
      value={props.value}
      class={cn(
        "relative isolate inline-flex min-w-0 items-center has-disabled:cursor-not-allowed",
        hasVisibleLabel() ? "gap-2.5" : "max-md:justify-center",
        touchTargetClass(props.touchTarget, hasVisibleLabel() ? "row" : "square"),
        props.class,
      )}
    >
      <KobalteSwitch.Input
        class={cn("peer", OVERLAY_INPUT_CLASS)}
        id={props.id}
        title={props.title}
        data-testid={props["data-testid"]}
        aria-label={props["aria-label"]}
        aria-describedby={props["aria-describedby"]}
      />
      <KobalteSwitch.Control class="inline-flex h-5 w-9 shrink-0 cursor-pointer items-center rounded-full border-2 border-transparent bg-input transition-colors peer-focus-visible:outline-none peer-focus-visible:ring-2 peer-focus-visible:ring-ring peer-focus-visible:ring-offset-2 peer-focus-visible:ring-offset-background peer-disabled:opacity-50 data-[checked]:bg-primary data-[disabled]:cursor-not-allowed data-[disabled]:opacity-50">
        <KobalteSwitch.Thumb class="pointer-events-none block size-4 translate-x-0 rounded-full bg-background shadow-sm transition-transform data-[checked]:translate-x-4" />
      </KobalteSwitch.Control>
      <SwitchFlow>
        <Match when={label() && !props["aria-label"]}>
          <KobalteSwitch.Label
            class={props.hideLabel ? "sr-only" : cn(OVERLAY_LABEL_CLASS, props.labelClass)}
          >
            {label()}
          </KobalteSwitch.Label>
        </Match>
        <Match when={hasVisibleLabel()}>
          <span class={cn(OVERLAY_LABEL_CLASS, props.labelClass)}>{label()}</span>
        </Match>
      </SwitchFlow>
    </KobalteSwitch>
  );
}

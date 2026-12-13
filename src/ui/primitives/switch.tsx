import { Switch as KobalteSwitch } from "@kobalte/core/switch";
import type { JSX } from "solid-js";
import { cn } from "../cn.js";

/** Props for {@link Switch}. */
export interface SwitchProps {
  /** Controlled checked state of the switch. */
  checked?: boolean;
  /** Initial checked state in uncontrolled mode. */
  defaultChecked?: boolean;
  /** Called when the switch toggles to a new boolean state. */
  onChange?: (checked: boolean) => void;
  /** Accessible label rendered beside the switch control. */
  label: JSX.Element;
  /** Disables interaction when `true`. @default false */
  disabled?: boolean;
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
  return (
    <KobalteSwitch
      checked={props.checked}
      defaultChecked={props.defaultChecked}
      onChange={props.onChange}
      disabled={props.disabled}
      class={cn("inline-flex items-center gap-2.5", props.class)}
    >
      <KobalteSwitch.Input class="peer sr-only" />
      <KobalteSwitch.Control class="inline-flex h-5 w-9 shrink-0 cursor-pointer items-center rounded-full border-2 border-transparent bg-input transition-colors peer-focus-visible:outline-none peer-focus-visible:ring-2 peer-focus-visible:ring-ring peer-focus-visible:ring-offset-2 peer-focus-visible:ring-offset-background data-[checked]:bg-primary data-[disabled]:cursor-not-allowed data-[disabled]:opacity-50">
        <KobalteSwitch.Thumb class="pointer-events-none block size-4 translate-x-0 rounded-full bg-background shadow-sm transition-transform data-[checked]:translate-x-4" />
      </KobalteSwitch.Control>
      <KobalteSwitch.Label class="cursor-pointer select-none text-sm font-medium text-foreground data-[disabled]:cursor-not-allowed data-[disabled]:opacity-50">
        {props.label}
      </KobalteSwitch.Label>
    </KobalteSwitch>
  );
}

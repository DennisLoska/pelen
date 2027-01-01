import { createUniqueId, Show, type JSX } from "solid-js";
import { Switch } from "../primitives/switch.js";

/** List of {@link SettingRow}s with a line between them. */
export const SETTING_ROWS_CLASS = "flex min-w-0 flex-col divide-y divide-border";

/** One setting: its name and explanation, and the control next to them. */
export function SettingRow(props: {
  label: string;
  description?: string;
  /** ID of the description, for the `aria-describedby` of the control. */
  descriptionId?: string;
  /** Why an action of the control failed. */
  error?: string;
  children?: JSX.Element;
}): JSX.Element {
  return (
    <div class="flex flex-wrap items-start justify-between gap-x-4 gap-y-2 py-3 first:pt-0 last:pb-0">
      <div class="flex min-w-0 flex-1 basis-48 flex-col gap-0.5">
        <span class="text-sm font-medium text-foreground">{props.label}</span>
        <Show when={props.description}>
          <p id={props.descriptionId} class="text-xs text-muted-foreground">{props.description}</p>
        </Show>
        <Show when={props.error}>
          <p role="alert" class="text-xs text-destructive">{props.error}</p>
        </Show>
      </div>
      <div class="flex flex-wrap items-center gap-1.5">{props.children}</div>
    </div>
  );
}

/** A setting that is on or off. */
export function SwitchRow(props: {
  label: string;
  description: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
}): JSX.Element {
  const descriptionId = createUniqueId();
  return (
    <SettingRow label={props.label} description={props.description} descriptionId={descriptionId}>
      <Switch
        checked={props.checked}
        onChange={props.onChange}
        aria-label={props.label}
        aria-describedby={descriptionId}
      />
    </SettingRow>
  );
}

import { splitProps, type JSX } from "solid-js";
import { cn } from "../cn.js";

/** Props for {@link ColorInput}. */
export interface ColorInputProps extends Omit<JSX.InputHTMLAttributes<HTMLInputElement>, "type"> {
  /** Marks the control invalid (`aria-invalid="true"`) and applies error styling. @default false */
  invalid?: boolean;
  /** Additional classes merged onto the `<input>` element. */
  class?: string;
  /** Test identifier forwarded to the `<input>` element. */
  "data-testid"?: string;
}

/**
 * Themed native color picker input (`<input type="color">`).
 *
 * @example
 * ```tsx
 * import { ColorInput } from "@pelen/kit/ui";
 *
 * export function AccentPicker() {
 *   return <ColorInput aria-label="Accent color" value="#3b82f6" />;
 * }
 * ```
 */
export function ColorInput(props: ColorInputProps): JSX.Element {
  const [local, rest] = splitProps(props, ["invalid", "class", "aria-invalid"]);
  return (
    <input
      {...rest}
      type="color"
      class={cn(
        "h-9 w-12 cursor-pointer rounded-md border border-input bg-background p-1 shadow-xs transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50 aria-[invalid=true]:border-destructive aria-[invalid=true]:focus-visible:ring-destructive",
        local.class,
      )}
      aria-invalid={local.invalid ? "true" : local["aria-invalid"]}
    />
  );
}

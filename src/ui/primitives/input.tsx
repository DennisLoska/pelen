import { splitProps, type JSX } from "solid-js";
import { cn } from "../cn.js";
import { touchTargetClass } from "./touch-target.js";

/** Props for {@link Input}. */
export interface InputProps extends JSX.InputHTMLAttributes<HTMLInputElement> {
  /** Marks the control invalid (`aria-invalid="true"`) and applies error styling. @default false */
  invalid?: boolean;
  /** Mobile hit area: `"auto"` is at least 44px tall below `md`, `"compact"` keeps the desktop height. @default "auto" */
  touchTarget?: "auto" | "compact";
  /** Additional classes merged onto the `<input>` element. */
  class?: string;
}

/**
 * Themed single-line native text input.
 *
 * @example
 * ```tsx
 * import { Input } from "@pelen/kit/ui";
 *
 * export function Search() {
 *   return <Input type="search" placeholder="Search models…" aria-label="Search models" invalid={false} />;
 * }
 * ```
 */
export function Input(props: InputProps): JSX.Element {
  const [local, rest] = splitProps(props, ["invalid", "touchTarget", "class", "aria-invalid"]);
  return (
    <input
      class={cn(
        "flex h-9 w-full min-w-0 rounded-md border border-input bg-background px-3 py-1 text-sm text-foreground shadow-sm transition-colors file:border-0 file:bg-transparent file:text-sm file:font-medium placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50 aria-[invalid=true]:border-destructive aria-[invalid=true]:focus-visible:ring-destructive",
        touchTargetClass(local.touchTarget),
        local.class,
      )}
      {...rest}
      aria-invalid={local.invalid ? "true" : local["aria-invalid"]}
    />
  );
}

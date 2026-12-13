import { mergeProps, splitProps, type JSX } from "solid-js";
import { cn } from "../cn.js";

/** Props for {@link Separator}. */
export interface SeparatorProps extends JSX.HTMLAttributes<HTMLDivElement> {
  /** Axis of the dividing line. @default "horizontal" */
  orientation?: "horizontal" | "vertical";
  /** Purely visual divider (`role="none"`) instead of a semantic separator. @default false */
  decorative?: boolean;
  /** Additional classes merged onto the divider element. */
  class?: string;
}

/**
 * Thin horizontal or vertical divider line.
 *
 * @example
 * ```tsx
 * import { Separator } from "@pelen/kit/ui";
 *
 * export function Divided() {
 *   return (
 *     <div class="grid gap-3">
 *       <p>Account</p>
 *       <Separator />
 *       <p>Billing</p>
 *     </div>
 *   );
 * }
 * ```
 */
export function Separator(props: SeparatorProps): JSX.Element {
  const merged = mergeProps({ orientation: "horizontal" as const, decorative: false }, props);
  const [local, rest] = splitProps(merged, ["orientation", "decorative", "class"]);
  return (
    <div
      {...rest}
      role={local.decorative ? "none" : "separator"}
      aria-orientation={local.decorative ? undefined : local.orientation}
      class={cn(
        "shrink-0 bg-border",
        local.orientation === "vertical" ? "h-full w-px" : "h-px w-full",
        local.class,
      )}
    />
  );
}

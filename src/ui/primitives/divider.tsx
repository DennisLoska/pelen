import { mergeProps, splitProps, type JSX } from "solid-js";
import { cn } from "../cn.js";

/** Props for {@link Divider}. */
export interface DividerProps extends JSX.HTMLAttributes<HTMLDivElement> {
  /** Axis of the dividing line. @default "horizontal" */
  orientation?: "horizontal" | "vertical";
  /** Purely visual divider (`role="none"`) instead of a semantic separator. @default false */
  decorative?: boolean;
  /** Additional classes merged onto the divider element. */
  class?: string;
}

/**
 * Thin horizontal or vertical dividing line between sections or controls.
 *
 * @example
 * ```tsx
 * import { Divider, VStack } from "@pelen/kit/ui";
 *
 * export function Divided() {
 *   return (
 *     <VStack gap="md">
 *       <p>Account</p>
 *       <Divider />
 *       <p>Billing</p>
 *     </VStack>
 *   );
 * }
 * ```
 */
export function Divider(props: DividerProps): JSX.Element {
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

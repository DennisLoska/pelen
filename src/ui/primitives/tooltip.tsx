import { Tooltip as KobalteTooltip, type TooltipRootProps } from "@kobalte/core/tooltip";
import { mergeProps, splitProps, type JSX } from "solid-js";
import { cn } from "../cn.js";

/** Props for {@link Tooltip}. */
export interface TooltipProps {
  /** Controlled open state of the tooltip. */
  open?: boolean;
  /** Initial open state in uncontrolled mode. */
  defaultOpen?: boolean;
  /** Called when the tooltip opens or closes. */
  onOpenChange?: (open: boolean) => void;
  /** Delay in milliseconds before showing the tooltip on hover. @default 300 */
  openDelay?: number;
  /** Delay in milliseconds before hiding the tooltip after leaving. @default 100 */
  closeDelay?: number;
  /** Preferred placement relative to the trigger. */
  placement?: TooltipRootProps["placement"];
  /** Distance in pixels between trigger and tooltip content. @default 6 */
  gutter?: number;
  /** Trigger and content children. */
  children?: JSX.Element;
}

/**
 * Accessible hover/focus hint backed by `@kobalte/core/tooltip`.
 *
 * @example
 * ```tsx
 * import { Tooltip, TooltipContent, TooltipTrigger } from "@pelen/kit/ui";
 *
 * export function Hint() {
 *   return (
 *     <Tooltip openDelay={300}>
 *       <TooltipTrigger>Hover me</TooltipTrigger>
 *       <TooltipContent>Routes through the first ready provider</TooltipContent>
 *     </Tooltip>
 *   );
 * }
 * ```
 */
export function Tooltip(props: TooltipProps): JSX.Element {
  const merged = mergeProps({ openDelay: 300, closeDelay: 100, gutter: 6 }, props);
  return <KobalteTooltip {...merged} />;
}

/** Props for {@link TooltipTrigger}. */
export interface TooltipTriggerProps
  extends Omit<JSX.ButtonHTMLAttributes<HTMLButtonElement>, "type"> {
  /** Native button type forwarded to the trigger element. */
  type?: "button" | "submit" | "reset";
  /** Additional classes merged onto the trigger element. */
  class?: string;
  /** Trigger label or element content. */
  children?: JSX.Element;
}

/**
 * Interactive element that displays {@link TooltipContent} on hover or focus.
 *
 * @example
 * ```tsx
 * import { Tooltip, TooltipContent, TooltipTrigger } from "@pelen/kit/ui";
 *
 * export function Hint() {
 *   return (
 *     <Tooltip openDelay={300}>
 *       <TooltipTrigger>Hover me</TooltipTrigger>
 *       <TooltipContent>Routes through the first ready provider</TooltipContent>
 *     </Tooltip>
 *   );
 * }
 * ```
 */
export function TooltipTrigger(props: TooltipTriggerProps): JSX.Element {
  const [local, rest] = splitProps(props, ["class"]);
  return <KobalteTooltip.Trigger class={cn(local.class)} {...rest} />;
}

/** Props for {@link TooltipContent}. */
export interface TooltipContentProps {
  /** Additional classes merged onto the tooltip surface. */
  class?: string;
  /** Brief hint text shown inside the tooltip. */
  children?: JSX.Element;
}

/**
 * Portaled tooltip bubble rendered with `role="tooltip"`.
 *
 * @example
 * ```tsx
 * import { Tooltip, TooltipContent, TooltipTrigger } from "@pelen/kit/ui";
 *
 * export function Hint() {
 *   return (
 *     <Tooltip openDelay={300}>
 *       <TooltipTrigger>Hover me</TooltipTrigger>
 *       <TooltipContent>Routes through the first ready provider</TooltipContent>
 *     </Tooltip>
 *   );
 * }
 * ```
 */
export function TooltipContent(props: TooltipContentProps): JSX.Element {
  const [local, rest] = splitProps(props, ["class"]);
  return (
    <KobalteTooltip.Portal>
      <KobalteTooltip.Content
        class={cn(
          "z-50 overflow-hidden rounded-md border border-border bg-popover px-2.5 py-1.5 text-xs text-popover-foreground shadow-md [transform-origin:var(--kb-popper-content-transform-origin)] data-[expanded]:animate-[pelen-pop-in_120ms_var(--ease-out-expo)] data-[closed]:animate-[pelen-pop-out_100ms_ease-in_forwards]",
          local.class,
        )}
        {...rest}
      />
    </KobalteTooltip.Portal>
  );
}

import { Popover as KobaltePopover, type PopoverRootProps } from "@kobalte/core/popover";
import { mergeProps, splitProps, useContext, type JSX } from "solid-js";
import { cn } from "../cn.js";
import { DialogPortalContainerContext } from "./dialog-behavior.js";

/** Props for {@link Popover}. */
export interface PopoverProps {
  /** Controlled open state of the popover. */
  open?: boolean;
  /** Initial open state in uncontrolled mode. */
  defaultOpen?: boolean;
  /** Called when the popover opens or closes. */
  onOpenChange?: (open: boolean) => void;
  /** Preferred anchor placement around the trigger. */
  placement?: PopoverRootProps["placement"];
  /** Distance in pixels between trigger and popover content. @default 6 */
  gutter?: number;
  /** Traps focus inside the popover when `true`. @default false */
  modal?: boolean;
  /** Trigger and content children. */
  children?: JSX.Element;
}

/**
 * Anchored floating panel backed by `@kobalte/core/popover`.
 *
 * @example
 * ```tsx
 * import { Popover, PopoverContent, PopoverTrigger } from "@pelen/kit/ui";
 *
 * export function RouteInfo() {
 *   return (
 *     <Popover placement="bottom-start">
 *       <PopoverTrigger>Route details</PopoverTrigger>
 *       <PopoverContent aria-label="Route details">anthropic → openai → opencode-go</PopoverContent>
 *     </Popover>
 *   );
 * }
 * ```
 */
export function Popover(props: PopoverProps): JSX.Element {
  const merged = mergeProps({ gutter: 6 }, props);
  return <KobaltePopover {...merged} />;
}

/** Props for {@link PopoverTrigger}. */
export interface PopoverTriggerProps extends JSX.ButtonHTMLAttributes<HTMLButtonElement> {
  /** Additional classes merged onto the trigger button. */
  class?: string;
  /** Trigger label or element content. */
  children?: JSX.Element;
}

/**
 * Button that toggles its parent {@link Popover}.
 *
 * @example
 * ```tsx
 * import { Popover, PopoverContent, PopoverTrigger } from "@pelen/kit/ui";
 *
 * export function RouteInfo() {
 *   return (
 *     <Popover placement="bottom-start">
 *       <PopoverTrigger>Route details</PopoverTrigger>
 *       <PopoverContent aria-label="Route details">anthropic → openai → opencode-go</PopoverContent>
 *     </Popover>
 *   );
 * }
 * ```
 */
export function PopoverTrigger(props: PopoverTriggerProps): JSX.Element {
  const [local, rest] = splitProps(props, ["class"]);
  return <KobaltePopover.Trigger class={cn(local.class)} {...rest} />;
}

/** Props for {@link PopoverContent}. */
export interface PopoverContentProps {
  /** Accessible name for the popover dialog surface. */
  "aria-label"?: string;
  /** Additional classes merged onto the popover panel. */
  class?: string;
  /** Popover body content. */
  children?: JSX.Element;
}

/**
 * Portaled surface positioned relative to {@link PopoverTrigger}.
 *
 * @example
 * ```tsx
 * import { Popover, PopoverContent, PopoverTrigger } from "@pelen/kit/ui";
 *
 * export function RouteInfo() {
 *   return (
 *     <Popover placement="bottom-start">
 *       <PopoverTrigger>Route details</PopoverTrigger>
 *       <PopoverContent aria-label="Route details">anthropic → openai → opencode-go</PopoverContent>
 *     </Popover>
 *   );
 * }
 * ```
 */
export function PopoverContent(props: PopoverContentProps): JSX.Element {
  const [local, rest] = splitProps(props, ["class"]);
  const portalContainer = useContext(DialogPortalContainerContext);
  return (
    <KobaltePopover.Portal mount={portalContainer()}>
      <KobaltePopover.Content
        class={cn(
          "z-50 min-w-48 rounded-lg border border-border bg-popover p-3 text-popover-foreground shadow-md outline-none [transform-origin:var(--kb-popper-content-transform-origin)] data-[expanded]:animate-[pelen-pop-in_150ms_var(--ease-out-expo)] data-[closed]:animate-[pelen-pop-out_120ms_ease-in_forwards]",
          local.class,
        )}
        {...rest}
      />
    </KobaltePopover.Portal>
  );
}

import { splitProps, type JSX } from "solid-js";
import { cn } from "../cn.js";

/** Scrollable axis options for {@link ScrollArea}. */
export type ScrollAreaOrientation = "vertical" | "horizontal" | "both";

/** Props for {@link ScrollArea}. */
export interface ScrollAreaProps extends JSX.HTMLAttributes<HTMLDivElement> {
  /** Scrollable axes enabled on the container. @default "vertical" */
  orientation?: ScrollAreaOrientation;
  /** Additional classes merged onto the scroll container. */
  class?: string;
  /** Content rendered inside the scrollable region. */
  children?: JSX.Element;
}

/**
 * Scrollable container with thin themed scrollbars driven by Semantic Tokens.
 *
 * @example
 * ```tsx
 * import { ScrollArea, ScrollBar } from "@pelen/kit/ui";
 *
 * export function LogPanel() {
 *   return (
 *     <ScrollArea
 *       class="h-48 rounded-md border border-border p-3"
 *       role="region"
 *       aria-label="Logs"
 *       tabIndex={0}
 *     >
 *       <p>Line 1</p>
 *       <p>Line 2</p>
 *       <ScrollBar orientation="vertical" />
 *     </ScrollArea>
 *   );
 * }
 * ```
 */
export function ScrollArea(props: ScrollAreaProps): JSX.Element {
  const [local, rest] = splitProps(props, ["orientation", "class", "children"]);
  const orientation = (): ScrollAreaOrientation => local.orientation ?? "vertical";
  const overflowClass = (): string => {
    switch (orientation()) {
      case "horizontal":
        return "overflow-x-auto overflow-y-hidden";
      case "both":
        return "overflow-auto";
      default:
        return "overflow-y-auto overflow-x-hidden";
    }
  };

  return (
    <div
      data-slot="scroll-area"
      data-orientation={orientation()}
      class={cn("relative", overflowClass(), "pelen-scrollbar", local.class)}
      {...rest}
    >
      {local.children}
    </div>
  );
}

/** Props for {@link ScrollBar}. */
export interface ScrollBarProps {
  /** Axis metadata applied to the decorative scrollbar element. @default "vertical" */
  orientation?: "vertical" | "horizontal";
  /** Additional classes merged onto the decorative scrollbar element. */
  class?: string;
}

/**
 * Decorative scrollbar marker for API symmetry with {@link ScrollArea}.
 *
 * @example
 * ```tsx
 * import { ScrollArea, ScrollBar } from "@pelen/kit/ui";
 *
 * export function WideTable() {
 *   return (
 *     <ScrollArea orientation="horizontal" class="w-full">
 *       <div class="w-[640px]">Wide content</div>
 *       <ScrollBar orientation="horizontal" />
 *     </ScrollArea>
 *   );
 * }
 * ```
 */
export function ScrollBar(props: ScrollBarProps): JSX.Element {
  return (
    <span
      data-slot="scroll-bar"
      data-orientation={props.orientation ?? "vertical"}
      aria-hidden="true"
      class={cn("hidden", props.class)}
    />
  );
}

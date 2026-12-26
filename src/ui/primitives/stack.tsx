import { mergeProps, splitProps, type JSX } from "solid-js";
import { Dynamic } from "solid-js/web";
import { cn } from "../cn.js";

/** Spacing scale for stack and grid layout components. */
export type StackGap = "none" | "xs" | "sm" | "md" | "lg" | "xl";

/** Cross-axis alignment options for {@link HStack}, {@link VStack}, and {@link Grid}. */
export type StackAlign = "start" | "center" | "end" | "stretch" | "baseline";

/** Main-axis distribution options for {@link HStack} and {@link VStack}. */
export type StackJustify = "start" | "center" | "end" | "between" | "around" | "evenly";

/** Semantic HTML element tags supported by layout primitives. */
export type StackElement =
  | "div"
  | "section"
  | "article"
  | "header"
  | "footer"
  | "main"
  | "nav"
  | "aside"
  | "ul"
  | "ol";

/** Tailwind gap class lookup shared by stack and grid primitives. */
export const GAP_CLASSES: Readonly<Record<StackGap, string>> = {
  none: "gap-0",
  xs: "gap-1",
  sm: "gap-2",
  md: "gap-3",
  lg: "gap-4",
  xl: "gap-6",
};

/** Tailwind cross-axis alignment lookup shared by stack and grid primitives. */
export const ALIGN_CLASSES: Readonly<Record<StackAlign, string>> = {
  start: "items-start",
  center: "items-center",
  end: "items-end",
  stretch: "items-stretch",
  baseline: "items-baseline",
};

const JUSTIFY_CLASSES: Readonly<Record<StackJustify, string>> = {
  start: "justify-start",
  center: "justify-center",
  end: "justify-end",
  between: "justify-between",
  around: "justify-around",
  evenly: "justify-evenly",
};

/** Props for {@link HStack}. */
export interface HStackProps extends JSX.HTMLAttributes<HTMLElement> {
  /** Spacing between child items. @default "md" */
  gap?: StackGap;
  /** Vertical alignment of items along the cross axis. @default "center" */
  align?: StackAlign;
  /** Horizontal distribution of items along the main axis. @default "start" */
  justify?: StackJustify;
  /** Allows items to wrap onto multiple lines. @default false */
  wrap?: boolean;
  /** Renders as an inline flex container (`inline-flex`) instead of block (`flex`). @default false */
  inline?: boolean;
  /** Underlying semantic HTML tag to render. @default "div" */
  as?: StackElement;
  /** Additional classes merged onto the stack container. */
  class?: string;
  /** Child elements arranged horizontally. */
  children?: JSX.Element;
}

/**
 * Horizontal flex layout container with consistent spacing, alignment, wrapping, and semantic tag support.
 *
 * @example
 * ```tsx
 * import { Button, HStack } from "@pelen/kit/ui";
 *
 * export function Toolbar() {
 *   return (
 *     <HStack gap="sm" justify="between" wrap>
 *       <span class="text-sm font-medium">Actions</span>
 *       <HStack gap="sm">
 *         <Button variant="outline" size="sm">Cancel</Button>
 *         <Button size="sm">Save</Button>
 *       </HStack>
 *     </HStack>
 *   );
 * }
 * ```
 */
export function HStack(props: HStackProps): JSX.Element {
  const merged = mergeProps(
    {
      gap: "md" as StackGap,
      align: "center" as StackAlign,
      justify: "start" as StackJustify,
      wrap: false,
      inline: false,
      as: "div" as StackElement,
    },
    props,
  );
  const [local, rest] = splitProps(merged, [
    "gap",
    "align",
    "justify",
    "wrap",
    "inline",
    "as",
    "class",
    "children",
  ]);

  return (
    <Dynamic
      component={local.as}
      {...rest}
      class={cn(
        local.inline ? "inline-flex" : "flex",
        "flex-row",
        GAP_CLASSES[local.gap],
        ALIGN_CLASSES[local.align],
        JUSTIFY_CLASSES[local.justify],
        local.wrap ? "flex-wrap" : "flex-nowrap",
        local.class,
      )}
    >
      {local.children}
    </Dynamic>
  );
}

/** Props for {@link VStack}. */
export interface VStackProps extends JSX.HTMLAttributes<HTMLElement> {
  /** Spacing between child items. @default "md" */
  gap?: StackGap;
  /** Horizontal alignment of items along the cross axis. @default "stretch" */
  align?: StackAlign;
  /** Vertical distribution of items along the main axis. @default "start" */
  justify?: StackJustify;
  /** Allows items to wrap onto multiple columns. @default false */
  wrap?: boolean;
  /** Renders as an inline flex container (`inline-flex`) instead of block (`flex`). @default false */
  inline?: boolean;
  /** Underlying semantic HTML tag to render. @default "div" */
  as?: StackElement;
  /** Additional classes merged onto the stack container. */
  class?: string;
  /** Child elements arranged vertically. */
  children?: JSX.Element;
}

/**
 * Vertical flex layout container with consistent spacing, alignment, and semantic tag support.
 *
 * @example
 * ```tsx
 * import { Badge, Divider, VStack } from "@pelen/kit/ui";
 *
 * export function ProfileSection() {
 *   return (
 *     <VStack gap="md">
 *       <Badge variant="secondary">Workspace</Badge>
 *       <Divider />
 *       <p class="text-sm text-muted-foreground">Manage routing defaults and access policies.</p>
 *     </VStack>
 *   );
 * }
 * ```
 */
export function VStack(props: VStackProps): JSX.Element {
  const merged = mergeProps(
    {
      gap: "md" as StackGap,
      align: "stretch" as StackAlign,
      justify: "start" as StackJustify,
      wrap: false,
      inline: false,
      as: "div" as StackElement,
    },
    props,
  );
  const [local, rest] = splitProps(merged, [
    "gap",
    "align",
    "justify",
    "wrap",
    "inline",
    "as",
    "class",
    "children",
  ]);

  return (
    <Dynamic
      component={local.as}
      {...rest}
      class={cn(
        local.inline ? "inline-flex" : "flex",
        "flex-col",
        GAP_CLASSES[local.gap],
        ALIGN_CLASSES[local.align],
        JUSTIFY_CLASSES[local.justify],
        local.wrap ? "flex-wrap" : "flex-nowrap",
        local.class,
      )}
    >
      {local.children}
    </Dynamic>
  );
}

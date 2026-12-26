import { mergeProps, splitProps, type JSX } from "solid-js";
import { Dynamic } from "solid-js/web";
import { cn } from "../cn.js";
import {
  ALIGN_CLASSES,
  GAP_CLASSES,
  type StackAlign,
  type StackElement,
  type StackGap,
} from "./stack.js";

/** Fixed column counts supported by {@link Grid}. */
export type GridColumnCount = 1 | 2 | 3 | 4 | 5 | 6;

/** Responsive column map keyed by Tailwind breakpoints for {@link Grid}. */
export interface ResponsiveGridColumns {
  /** Column count on all viewports (mobile-first base). */
  base?: GridColumnCount;
  /** Column count at the `sm` breakpoint (`>= 640px`). */
  sm?: GridColumnCount;
  /** Column count at the `md` breakpoint (`>= 768px`). */
  md?: GridColumnCount;
  /** Column count at the `lg` breakpoint (`>= 1024px`). */
  lg?: GridColumnCount;
  /** Column count at the `xl` breakpoint (`>= 1280px`). */
  xl?: GridColumnCount;
}

/** Column configuration accepted by {@link Grid}: fixed count, `"auto"` fluid tracks, or breakpoint map. */
export type GridColumns = GridColumnCount | "auto" | ResponsiveGridColumns;

const BASE_COLS: Readonly<Record<GridColumnCount, string>> = {
  1: "grid-cols-1",
  2: "grid-cols-2",
  3: "grid-cols-3",
  4: "grid-cols-4",
  5: "grid-cols-5",
  6: "grid-cols-6",
};

const SM_COLS: Readonly<Record<GridColumnCount, string>> = {
  1: "sm:grid-cols-1",
  2: "sm:grid-cols-2",
  3: "sm:grid-cols-3",
  4: "sm:grid-cols-4",
  5: "sm:grid-cols-5",
  6: "sm:grid-cols-6",
};

const MD_COLS: Readonly<Record<GridColumnCount, string>> = {
  1: "md:grid-cols-1",
  2: "md:grid-cols-2",
  3: "md:grid-cols-3",
  4: "md:grid-cols-4",
  5: "md:grid-cols-5",
  6: "md:grid-cols-6",
};

const LG_COLS: Readonly<Record<GridColumnCount, string>> = {
  1: "lg:grid-cols-1",
  2: "lg:grid-cols-2",
  3: "lg:grid-cols-3",
  4: "lg:grid-cols-4",
  5: "lg:grid-cols-5",
  6: "lg:grid-cols-6",
};

const XL_COLS: Readonly<Record<GridColumnCount, string>> = {
  1: "xl:grid-cols-1",
  2: "xl:grid-cols-2",
  3: "xl:grid-cols-3",
  4: "xl:grid-cols-4",
  5: "xl:grid-cols-5",
  6: "xl:grid-cols-6",
};

const DEFAULT_COLUMNS: ResponsiveGridColumns = { base: 1, sm: 2, lg: 3 };

function resolveColumnClasses(columns: GridColumns): string {
  if (columns === "auto") return "";
  if (typeof columns === "number") return BASE_COLS[columns];
  return cn(
    columns.base ? BASE_COLS[columns.base] : undefined,
    columns.sm ? SM_COLS[columns.sm] : undefined,
    columns.md ? MD_COLS[columns.md] : undefined,
    columns.lg ? LG_COLS[columns.lg] : undefined,
    columns.xl ? XL_COLS[columns.xl] : undefined,
  );
}

/** Props for {@link Grid}. */
export interface GridProps extends JSX.HTMLAttributes<HTMLElement> {
  /** Column layout: fixed count (`1`–`6`), `"auto"` fluid auto-fill tracks, or a responsive breakpoint map. @default { base: 1, sm: 2, lg: 3 } */
  columns?: GridColumns;
  /** Minimum track width used when `columns="auto"`. @default "16rem" */
  minItemWidth?: string;
  /** Spacing between grid cells. @default "lg" */
  gap?: StackGap;
  /** Vertical alignment of items within each row. */
  align?: StackAlign;
  /** Underlying semantic HTML tag to render. @default "div" */
  as?: StackElement;
  /** Additional classes merged onto the grid container. */
  class?: string;
  /** Grid items rendered inside the layout. */
  children?: JSX.Element;
}

/**
 * General-purpose responsive CSS grid container for cards, metrics, forms, and arbitrary content.
 *
 * @example
 * ```tsx
 * import { Card, CardContent, CardHeader, CardTitle, Grid } from "@pelen/kit/ui";
 *
 * export function OverviewCards() {
 *   return (
 *     <Grid columns={{ base: 1, sm: 2, lg: 3 }} gap="lg">
 *       <Card>
 *         <CardHeader><CardTitle>Latency</CardTitle></CardHeader>
 *         <CardContent>180 ms</CardContent>
 *       </Card>
 *       <Card>
 *         <CardHeader><CardTitle>Throughput</CardTitle></CardHeader>
 *         <CardContent>42 req/s</CardContent>
 *       </Card>
 *       <Card>
 *         <CardHeader><CardTitle>Uptime</CardTitle></CardHeader>
 *         <CardContent>99.98%</CardContent>
 *       </Card>
 *     </Grid>
 *   );
 * }
 * ```
 */
export function Grid(props: GridProps): JSX.Element {
  const merged = mergeProps(
    {
      columns: DEFAULT_COLUMNS as GridColumns,
      minItemWidth: "16rem",
      gap: "lg" as StackGap,
      as: "div" as StackElement,
    },
    props,
  );
  const [local, rest] = splitProps(merged, [
    "columns",
    "minItemWidth",
    "gap",
    "align",
    "as",
    "class",
    "style",
    "children",
  ]);

  const mergedStyle = (): JSX.CSSProperties | string | undefined => {
    if (local.columns !== "auto") return local.style;
    const autoTemplate = `repeat(auto-fill, minmax(min(100%, ${local.minItemWidth}), 1fr))`;
    if (!local.style) {
      return { "grid-template-columns": autoTemplate };
    }
    if (typeof local.style === "string") {
      return `grid-template-columns: ${autoTemplate}; ${local.style}`;
    }
    return { "grid-template-columns": autoTemplate, ...local.style };
  };

  return (
    <Dynamic
      component={local.as}
      {...rest}
      style={mergedStyle()}
      class={cn(
        "grid min-w-0 [&>*]:min-w-0",
        resolveColumnClasses(local.columns),
        GAP_CLASSES[local.gap],
        local.align ? ALIGN_CLASSES[local.align] : undefined,
        local.class,
      )}
    >
      {local.children}
    </Dynamic>
  );
}

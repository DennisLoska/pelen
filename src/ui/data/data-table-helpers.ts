import type { JSX } from "solid-js";

/** Sort direction for a {@link DataTable} column. */
export type DataTableSortDirection = "asc" | "desc";

/** Active sort state for {@link DataTable}, or `null` when unsorted. */
export type DataTableSort = {
  key: string;
  direction: DataTableSortDirection;
} | null;

/** Row spacing density for {@link DataTable}. */
export type DataTableDensity = "compact" | "default";

/** Responsive layout strategy for narrow viewports in {@link DataTable}. */
export type DataTableResponsiveMode = "stack" | "scroll";

/** Column definition for {@link DataTable}. */
export interface DataTableColumn<T> {
  /** Stable column key used for sorting, searching, and fallback property lookup. */
  key: string;
  /** Column header label or element. */
  header: JSX.Element | string;
  /** Enables click-to-sort cycling (`asc -> desc -> none`) on this column. */
  sortable?: boolean;
  /** Horizontal alignment for header and cells. @default "left" */
  align?: "left" | "center" | "right";
  /** Optional explicit CSS width (for example `"120px"`). */
  width?: string;
  /** Value extractor used for sorting, search filtering, and default cell rendering. */
  accessor?: (row: T) => string | number | boolean | Date | null | undefined;
  /** Custom cell renderer; overrides default accessor output. */
  cell?: (row: T) => JSX.Element;
  /** Optional custom comparator for sorting this column. */
  sortFn?: (a: T, b: T) => number;
  /** When `true`, omits this column from stacked mobile cards in `responsive="stack"` mode. */
  hideOnMobileCard?: boolean;
  /** Extra classes applied to body cells for this column. */
  class?: string;
  /** Extra classes applied to the header cell for this column. */
  headerClass?: string;
}

export function extractValue<T>(row: T, col: DataTableColumn<T>): unknown {
  if (col.accessor) return col.accessor(row);
  if (typeof row === "object" && row !== null && col.key in row) {
    return (row as Record<string, unknown>)[col.key];
  }
  return undefined;
}

export function compareValues(a: unknown, b: unknown): number {
  const aNull = a === null || a === undefined;
  const bNull = b === null || b === undefined;
  if (aNull && bNull) return 0;
  if (aNull) return 1;
  if (bNull) return -1;
  if (typeof a === "number" && typeof b === "number") return a - b;
  if (a instanceof Date && b instanceof Date) return a.getTime() - b.getTime();
  if (typeof a === "boolean" && typeof b === "boolean") return Number(a) - Number(b);
  return String(a).localeCompare(String(b), undefined, { numeric: true, sensitivity: "base" });
}

export function alignClass(align: DataTableColumn<unknown>["align"]): string {
  if (align === "right") return "text-right";
  if (align === "center") return "text-center";
  return "text-left";
}

export function renderCellContent<T>(row: T, col: DataTableColumn<T>): JSX.Element {
  if (col.cell) return col.cell(row);
  const val = extractValue(row, col);
  if (val === null || val === undefined) return "";
  return val instanceof Date ? val.toISOString() : String(val);
}

export function filterAndSortRows<T>(
  rows: readonly T[],
  columns: readonly DataTableColumn<T>[],
  rawQuery: string,
  sort: DataTableSort,
): T[] {
  const query = rawQuery.trim().toLowerCase();
  const filtered =
    query.length === 0
      ? [...rows]
      : rows.filter((row) =>
          columns.some((col) => {
            const value = extractValue(row, col);
            return value !== null && value !== undefined && String(value).toLowerCase().includes(query);
          }),
        );

  if (!sort) return filtered;
  const col = columns.find((c) => c.key === sort.key);
  if (!col) return filtered;
  const factor = sort.direction === "asc" ? 1 : -1;

  return filtered
    .map((row, index) => ({ row, index }))
    .sort((a, b) => {
      const cmp = col.sortFn
        ? col.sortFn(a.row, b.row)
        : compareValues(extractValue(a.row, col), extractValue(b.row, col));
      return cmp !== 0 ? cmp * factor : a.index - b.index;
    })
    .map((entry) => entry.row);
}

import type { JSX } from "solid-js";

/** Sort direction for a {@link DataTable} column. */
export type DataTableSortDirection = "asc" | "desc";

/** Active sort state for {@link DataTable}, or `null` when unsorted. */
export type DataTableSort = {
  /** Key of the sorted {@link DataTableColumn}. */
  key: string;
  /** Ascending or descending order. */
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
  if (typeof row === "object" && row !== null && Object.hasOwn(row, col.key)) {
    return (row as Record<string, unknown>)[col.key];
  }
  return undefined;
}

const INTERACTIVE_ROW_TARGET_SELECTOR =
  "a, button, input, select, textarea, summary, [role='button'], [role='link']";

export function isInteractiveRowClick(e: MouseEvent): boolean {
  const target = e.target;
  if (!(target instanceof Element)) return false;
  const interactive = target.closest(INTERACTIVE_ROW_TARGET_SELECTOR);
  return interactive !== null && interactive !== e.currentTarget;
}

function isNullishOrInvalid(v: unknown): boolean {
  if (v === null || v === undefined) return true;
  if (typeof v === "number" && Number.isNaN(v)) return true;
  if (v instanceof Date && !Number.isFinite(v.getTime())) return true;
  return false;
}

function compareNumbers(a: number, b: number): number {
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
}

export function compareValues(a: unknown, b: unknown): number {
  const aMissing = isNullishOrInvalid(a);
  const bMissing = isNullishOrInvalid(b);
  if (aMissing && bMissing) return 0;
  if (aMissing) return 1;
  if (bMissing) return -1;
  if (typeof a === "number" && typeof b === "number") return compareNumbers(a, b);
  if (a instanceof Date && b instanceof Date) return compareNumbers(a.getTime(), b.getTime());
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
  if (val instanceof Date) {
    return Number.isFinite(val.getTime()) ? val.toISOString() : "";
  }
  return String(val);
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
      return cmp !== 0 && Number.isFinite(cmp) ? cmp * factor : a.index - b.index;
    })
    .map((entry) => entry.row);
}

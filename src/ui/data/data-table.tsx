import {
  children,
  createMemo,
  createSignal,
  For,
  Show,
  splitProps,
  type JSX,
} from "solid-js";
import { cn } from "../cn.js";
import { usePelenUi } from "../i18n/index.js";
import { IconArrowDown, IconArrowUp, IconSearch, IconSliders } from "../icons.js";
import { Button } from "../primitives/button.js";
import { Skeleton } from "../primitives/skeleton.js";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "../primitives/table.js";
import {
  alignClass,
  filterAndSortRows,
  isInteractiveRowClick,
  renderCellContent,
  type DataTableColumn,
  type DataTableDensity,
  type DataTableResponsiveMode,
  type DataTableSort,
  type DataTableSortDirection,
} from "./data-table-helpers.js";
import { DataTableMobileCards } from "./data-table-mobile.js";

export type {
  DataTableColumn,
  DataTableDensity,
  DataTableResponsiveMode,
  DataTableSort,
  DataTableSortDirection,
};

/** Props for {@link DataTable}. */
export interface DataTableProps<T> extends Omit<JSX.HTMLAttributes<HTMLDivElement>, "children"> {
  /** Row records rendered by the table. */
  rows?: readonly T[];
  /** Optional alias for {@link DataTableProps.rows}. */
  data?: readonly T[];
  /** Column definitions. */
  columns: readonly DataTableColumn<T>[];
  /** Returns a unique key for each row. */
  getRowId: (row: T, index: number) => string;
  /** Renders a search filter input (`role="searchbox"`). @default false */
  searchable?: boolean;
  /** Placeholder text for the search input. @default "Search..." */
  searchPlaceholder?: string;
  /** Controlled search query. */
  searchQuery?: string;
  /** Fired whenever the search query changes. */
  onSearchChange?: (query: string) => void;
  /** Controlled sort state (`null` for unsorted). */
  sort?: DataTableSort;
  /** Fired whenever the sort state cycles. */
  onSortChange?: (sort: DataTableSort) => void;
  /** Row padding density. @default "default" */
  density?: DataTableDensity;
  /** Renders a toolbar toggle button between default and compact density. @default false */
  densityToggle?: boolean;
  /** Pins the table header to the top of the scroll container. @default false */
  stickyHeader?: boolean;
  /** Replaces rows with accessible skeleton placeholders. @default false */
  loading?: boolean;
  /** Number of skeleton rows rendered while loading. @default 5 */
  loadingRows?: number;
  /** Custom element shown when no rows match. Evaluated lazily when empty. */
  emptyState?: JSX.Element;
  /** Narrow viewport presentation: `"stack"` renders label/value cards below `sm:`. @default "scroll" */
  responsive?: DataTableResponsiveMode;
  /** Fired when a user clicks a data row or mobile card. */
  onRowClick?: (row: T) => void;
  /** Extra toolbar controls rendered alongside search and density toggle. */
  toolbar?: JSX.Element;
  /** Additional classes merged onto the outer wrapper. */
  class?: string;
}

/**
 * Responsive, sortable, searchable data table built on `Table` primitives.
 *
 * @example
 * ```tsx
 * import { DataTable, type DataTableColumn } from "@pelen/kit/ui";
 *
 * interface ModelRow { id: string; provider: string; latencyMs: number }
 *
 * const columns: DataTableColumn<ModelRow>[] = [
 *   { key: "id", header: "Model", sortable: true },
 *   { key: "provider", header: "Provider", sortable: true },
 *   { key: "latencyMs", header: "Latency", align: "right", sortable: true, cell: (row) => `${row.latencyMs} ms` },
 * ];
 *
 * export function ModelsTable() {
 *   return (
 *     <DataTable
 *       rows={[{ id: "claude-sonnet-5-5", provider: "anthropic", latencyMs: 420 }]}
 *       columns={columns}
 *       getRowId={(row) => row.id}
 *       searchable
 *       responsive="stack"
 *       onRowClick={(row) => console.log(row.id)}
 *     />
 *   );
 * }
 * ```
 */
export function DataTable<T>(props: DataTableProps<T>): JSX.Element {
  const ui = usePelenUi();
  const [local, rest] = splitProps(props, [
    "rows",
    "data",
    "columns",
    "getRowId",
    "searchable",
    "searchPlaceholder",
    "searchQuery",
    "onSearchChange",
    "sort",
    "onSortChange",
    "density",
    "densityToggle",
    "stickyHeader",
    "loading",
    "loadingRows",
    "emptyState",
    "responsive",
    "onRowClick",
    "toolbar",
    "class",
  ]);

  const [internalQuery, setInternalQuery] = createSignal("");
  const [internalSort, setInternalSort] = createSignal<DataTableSort>(null);
  const [densityOverride, setDensityOverride] = createSignal<DataTableDensity | undefined>(undefined);

  const toolbarSlot = children(() => local.toolbar);
  const rawRows = createMemo(() => local.rows ?? local.data ?? []);
  const activeQuery = createMemo(() =>
    local.searchQuery !== undefined ? local.searchQuery : internalQuery(),
  );
  const activeSort = createMemo<DataTableSort>(() =>
    local.sort !== undefined ? local.sort : internalSort(),
  );
  const activeDensity = createMemo<DataTableDensity>(
    () => densityOverride() ?? local.density ?? "default",
  );
  const isStack = createMemo(() => local.responsive === "stack");
  const mobileColumns = createMemo(() => local.columns.filter((col) => !col.hideOnMobileCard));
  const skeletonIndices = createMemo(() =>
    Array.from({ length: Math.max(1, local.loadingRows ?? 5) }, (_, i) => i),
  );
  const visibleRows = createMemo(() =>
    filterAndSortRows(rawRows(), local.columns, activeQuery(), activeSort()),
  );

  const cycleSort = (col: DataTableColumn<T>): void => {
    if (!col.sortable) return;
    const current = activeSort();
    const next: DataTableSort =
      !current || current.key !== col.key
        ? { key: col.key, direction: "asc" }
        : current.direction === "asc"
          ? { key: col.key, direction: "desc" }
          : null;
    if (local.sort === undefined) setInternalSort(next);
    local.onSortChange?.(next);
  };

  const handleSearch = (value: string): void => {
    if (local.searchQuery === undefined) setInternalQuery(value);
    local.onSearchChange?.(value);
  };

  const toggleDensity = (): void => {
    setDensityOverride(activeDensity() === "compact" ? "default" : "compact");
  };

  const ariaSortFor = (col: DataTableColumn<T>): "ascending" | "descending" | "none" | undefined => {
    if (!col.sortable) return undefined;
    const current = activeSort();
    if (!current || current.key !== col.key) return "none";
    return current.direction === "asc" ? "ascending" : "descending";
  };

  const cellPad = () => (activeDensity() === "compact" ? "px-2.5 py-1.5 text-xs" : "px-3 py-2.5 text-sm");
  const headPad = () => (activeDensity() === "compact" ? "h-8 px-2.5 text-xs" : "h-10 px-3 text-xs");
  const showToolbar = () => Boolean(local.searchable || local.densityToggle || toolbarSlot());

  return (
    <div
      class={cn("flex flex-col gap-3", local.class)}
      data-density={activeDensity()}
      data-loading={local.loading ? "true" : undefined}
      aria-busy={local.loading ? "true" : undefined}
      {...rest}
    >
      <Show when={showToolbar()}>
        <div class="flex flex-wrap items-center justify-between gap-2">
          <Show when={local.searchable} fallback={<div />}>
            <div class="relative w-full sm:max-w-xs">
              <IconSearch
                size={14}
                class="pointer-events-none absolute top-1/2 left-2.5 -translate-y-1/2 text-muted-foreground"
              />
              <input
                type="search"
                role="searchbox"
                value={activeQuery()}
                placeholder={local.searchPlaceholder ?? ui.messages().data.searchPlaceholder}
                aria-label={local.searchPlaceholder ?? ui.messages().data.searchTableAria}
                onInput={(e) => handleSearch(e.currentTarget.value)}
                class="flex h-8 w-full rounded-md border border-input bg-background pr-3 pl-8 text-sm text-foreground shadow-xs transition-colors placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              />
            </div>
          </Show>
          <div class="flex items-center gap-2">
            <Show when={local.densityToggle}>
              <Button
                variant="outline"
                size="sm"
                aria-pressed={activeDensity() === "compact" ? "true" : "false"}
                onClick={toggleDensity}
              >
                <IconSliders size={14} />
                <span>
                  {activeDensity() === "compact"
                    ? ui.messages().data.compact
                    : ui.messages().data.density}
                </span>
              </Button>
            </Show>
            <Show when={toolbarSlot()}>{(slot) => <>{slot()}</>}</Show>
          </div>
        </div>
      </Show>

      <Show
        when={local.loading || visibleRows().length > 0}
        fallback={
          <Show
            when={local.emptyState}
            fallback={
              <div class="rounded-lg border border-dashed border-border px-4 py-8 text-center text-sm text-muted-foreground">
                {ui.messages().data.noResults}
              </div>
            }
          >
            {(slot) => <>{slot()}</>}
          </Show>
        }
      >
        <Table
          containerClass={cn(
            "rounded-lg border border-border bg-card",
            local.stickyHeader ? "overflow-clip" : "overflow-auto",
            isStack() && "hidden sm:block",
          )}
        >
          <TableHeader class={cn(local.stickyHeader && "sticky top-0 z-10 bg-card/95 backdrop-blur-xs")}>
            <TableRow class="hover:bg-transparent">
              <For each={local.columns}>
                {(col) => (
                  <TableHead
                    aria-sort={ariaSortFor(col)}
                    style={col.width ? { width: col.width } : undefined}
                    class={cn(
                      headPad(),
                      alignClass(col.align),
                      local.stickyHeader && "sticky top-0 z-10 bg-card/95",
                      col.headerClass,
                    )}
                  >
                    <Show when={col.sortable} fallback={col.header}>
                      <button
                        type="button"
                        onClick={() => cycleSort(col)}
                        class={cn(
                          "inline-flex cursor-pointer items-center gap-1 rounded-xs font-medium text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                          col.align === "right" && "ml-auto flex-row-reverse",
                          col.align === "center" && "mx-auto",
                        )}
                      >
                        <span>{col.header}</span>
                        <Show when={activeSort()?.key === col.key}>
                          {activeSort()?.direction === "asc" ? <IconArrowUp size={13} /> : <IconArrowDown size={13} />}
                        </Show>
                      </button>
                    </Show>
                  </TableHead>
                )}
              </For>
            </TableRow>
          </TableHeader>
          <TableBody>
            <Show
              when={!local.loading}
              fallback={
                <For each={skeletonIndices()}>
                  {() => (
                    <TableRow class="hover:bg-transparent">
                      <For each={local.columns}>
                        {() => (
                          <TableCell class={cellPad()}>
                            <Skeleton class="h-4 w-full max-w-[140px]" />
                          </TableCell>
                        )}
                      </For>
                    </TableRow>
                  )}
                </For>
              }
            >
              <For each={visibleRows()}>
                {(row, index) => (
                  <TableRow
                    data-row-id={local.getRowId(row, index())}
                    tabIndex={local.onRowClick ? 0 : undefined}
                    class={cn(
                      local.onRowClick &&
                        "cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
                    )}
                    onClick={(e) => {
                      if (!local.onRowClick || isInteractiveRowClick(e)) return;
                      local.onRowClick(row);
                    }}
                    onKeyDown={(e) => {
                      if (!local.onRowClick) return;
                      if (e.target !== e.currentTarget) return;
                      if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault();
                        local.onRowClick(row);
                      }
                    }}
                  >
                    <For each={local.columns}>
                      {(col) => (
                        <TableCell class={cn(cellPad(), alignClass(col.align), col.class)}>
                          {renderCellContent(row, col)}
                        </TableCell>
                      )}
                    </For>
                  </TableRow>
                )}
              </For>
            </Show>
          </TableBody>
        </Table>

        <Show when={isStack()}>
          <DataTableMobileCards
            rows={visibleRows()}
            columns={mobileColumns()}
            getRowId={local.getRowId}
            loading={local.loading}
            skeletonIndices={skeletonIndices()}
            onRowClick={local.onRowClick}
          />
        </Show>
      </Show>
    </div>
  );
}

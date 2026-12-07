import { For, Show, type JSX } from "solid-js";
import { cn } from "../cn.js";
import { Skeleton } from "../primitives/skeleton.js";
import {
  alignClass,
  isInteractiveRowClick,
  renderCellContent,
  type DataTableColumn,
} from "./data-table-helpers.js";

function renderMobileHeader(header: unknown): JSX.Element {
  if (typeof header === "function") {
    return renderMobileHeader((header as () => unknown)());
  }
  if (Array.isArray(header)) {
    return header.map((item) => renderMobileHeader(item));
  }
  if (typeof Node !== "undefined" && header instanceof Node) {
    return header.cloneNode(true) as JSX.Element;
  }
  return header as JSX.Element;
}

export function DataTableMobileCards<T>(props: {
  rows: readonly T[];
  columns: readonly DataTableColumn<T>[];
  getRowId: (row: T, index: number) => string;
  loading?: boolean;
  skeletonIndices: readonly number[];
  onRowClick?: (row: T) => void;
}): JSX.Element {
  return (
    <div data-responsive-view="stack" class="flex flex-col gap-2 sm:hidden">
      <Show
        when={!props.loading}
        fallback={
          <For each={props.skeletonIndices}>
            {() => (
              <div class="rounded-lg border border-border bg-card p-3">
                <Skeleton class="mb-2 h-4 w-1/2" />
                <Skeleton class="h-3.5 w-3/4" />
              </div>
            )}
          </For>
        }
      >
        <For each={props.rows}>
          {(row, index) => (
            <div
              data-row-id={props.getRowId(row, index())}
              role={props.onRowClick ? "button" : undefined}
              tabIndex={props.onRowClick ? 0 : undefined}
              class={cn(
                "rounded-lg border border-border bg-card p-3 transition-colors",
                props.onRowClick &&
                  "cursor-pointer hover:bg-muted/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
              )}
              onClick={(e) => {
                if (!props.onRowClick || isInteractiveRowClick(e)) return;
                props.onRowClick(row);
              }}
              onKeyDown={(e) => {
                if (!props.onRowClick) return;
                if (e.target !== e.currentTarget) return;
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault();
                  props.onRowClick(row);
                }
              }}
            >
              <dl class="flex flex-col gap-1.5 text-sm">
                <For each={props.columns}>
                  {(col) => (
                    <div class="flex items-baseline justify-between gap-3">
                      <dt class="text-xs font-medium text-muted-foreground">
                        {renderMobileHeader(col.header)}
                      </dt>
                      <dd class={cn("min-w-0 font-medium text-foreground", alignClass(col.align))}>
                        {renderCellContent(row, col)}
                      </dd>
                    </div>
                  )}
                </For>
              </dl>
            </div>
          )}
        </For>
      </Show>
    </div>
  );
}

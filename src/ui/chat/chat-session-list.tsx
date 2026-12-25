import { createEffect, createSignal, createUniqueId, For, Index, Show, type JSX } from "solid-js";
import type { ChatSessionSummary } from "../../chat/index.js";
import { cn } from "../cn.js";
import {
  IconCheck,
  IconMessage,
  IconPanelLeftClose,
  IconPanelLeftOpen,
  IconPlus,
  IconTrash,
  IconX,
} from "../icons.js";
import { Button } from "../primitives/button.js";
import { Checkbox } from "../primitives/checkbox.js";
import { IconButton } from "../primitives/icon-button.js";
import { Skeleton } from "../primitives/skeleton.js";

/** Props for {@link ChatSessionList}. */
export interface ChatSessionListProps {
  /** Chat Sessions to list, most relevant first. */
  sessions: ChatSessionSummary[];
  /** Id of the session currently shown; marked `aria-current="true"`. */
  activeId?: string;
  /** Called with the session id when a session is chosen. */
  onSelect: (id: string) => void;
  /** Called by the "New chat" button. */
  onNew: () => void;
  /** Called with the session id when a session is deleted. */
  onDelete?: (id: string) => void;
  /** Called with the selected session ids when bulk deletion is confirmed. */
  onBulkDelete?: (ids: string[]) => void;
  /** Requires a two-step inline confirmation before calling `onDelete` or `onBulkDelete`. @default false */
  confirmDelete?: boolean;
  /**
   * Formats a session's `updatedAt` timestamp (epoch milliseconds) into a display string.
   * Return `undefined` or an empty string to omit the date for that row.
   * Defaults to a locale-aware 6-digit numeric date (`day`, `month`, `year: "2-digit"`).
   */
  formatDate?: (updatedAt: number, session: ChatSessionSummary) => string | undefined;
  /** Enables a collapse toggle button and slim collapsed vertical icon rail. @default false */
  collapsible?: boolean;
  /** Controlled collapsed state (applies when `collapsible` is `true`). */
  collapsed?: boolean;
  /** Called when the collapsed state toggles. */
  onCollapsedChange?: (collapsed: boolean) => void;
  /** Renders three skeleton rows instead of the list. */
  loading?: boolean;
  /** Additional classes merged onto the root element. */
  class?: string;
}

const SKELETON_ROWS = [0, 1, 2] as const;

/** Formats an `updatedAt` epoch-millisecond timestamp using a locale-aware 6-digit numeric date. */
function defaultFormatDate(updatedAt: number): string | undefined {
  if (!Number.isFinite(updatedAt) || updatedAt <= 0) {
    return undefined;
  }
  const date = new Date(updatedAt);
  if (Number.isNaN(date.getTime())) {
    return undefined;
  }
  return date.toLocaleDateString(undefined, {
    day: "2-digit",
    month: "2-digit",
    year: "2-digit",
  });
}

/** Resolves the formatted date label and optional ISO datetime string for a session row. */
function resolveSessionDate(
  session: ChatSessionSummary,
  formatDate?: (updatedAt: number, session: ChatSessionSummary) => string | undefined,
): { label: string; iso?: string } | undefined {
  const validDate =
    Number.isFinite(session.updatedAt) && session.updatedAt > 0
      ? new Date(session.updatedAt)
      : undefined;
  const iso = validDate && !Number.isNaN(validDate.getTime()) ? validDate.toISOString() : undefined;

  if (formatDate) {
    const custom = formatDate(session.updatedAt, session);
    if (typeof custom !== "string" || custom.trim() === "") {
      return undefined;
    }
    return { label: custom, iso };
  }

  const label = defaultFormatDate(session.updatedAt);
  return label ? { label, iso } : undefined;
}

function messageCountLabel(count: number): string {
  return `${count} ${count === 1 ? "message" : "messages"}`;
}

/**
 * Lists Chat Sessions as full-width cards with a compact header, optional collapsible vertical
 * icon rail, hover-revealed in-card delete (immediate or in-card confirmation overlay),
 * optional multi-select bulk deletion, configurable locale-aware date formatting, loading
 * skeletons, and an empty state.
 *
 * @example
 * ```tsx
 * import { ChatSessionList } from "@pelen/kit/ui";
 * import type { ChatSessionSummary } from "@pelen/kit/chat";
 * import { createSignal } from "solid-js";
 *
 * declare const sessions: ChatSessionSummary[];
 *
 * const [activeId, setActiveId] = createSignal<string>();
 * const view = (
 *   <ChatSessionList
 *     sessions={sessions}
 *     activeId={activeId()}
 *     onSelect={setActiveId}
 *     onNew={() => setActiveId(undefined)}
 *     onDelete={(id) => console.log("delete", id)}
 *     onBulkDelete={(ids) => console.log("bulk delete", ids)}
 *     formatDate={(ts) => new Date(ts).toLocaleDateString("en-GB", { day: "2-digit", month: "2-digit", year: "2-digit" })}
 *     confirmDelete
 *   />
 * );
 * ```
 */
export function ChatSessionList(props: ChatSessionListProps): JSX.Element {
  const idPrefix = createUniqueId();
  let rootEl: HTMLDivElement | undefined;
  const [internalCollapsed, setInternalCollapsed] = createSignal(false);
  const [pendingDeleteId, setPendingDeleteId] = createSignal<string | null>(null);
  const [selectionMode, setSelectionMode] = createSignal(false);
  const [selectedIds, setSelectedIds] = createSignal<Set<string>>(new Set());
  const [confirmingBulk, setConfirmingBulk] = createSignal(false);

  const focusRootSlot = (slot: string): void => {
    queueMicrotask(() => {
      if (!rootEl?.isConnected) {
        return;
      }
      rootEl.querySelector<HTMLButtonElement>(`button[data-slot="${slot}"]`)?.focus();
    });
  };

  const isCollapsed = (): boolean =>
    Boolean(props.collapsible) &&
    (props.collapsed !== undefined ? props.collapsed : internalCollapsed());

  const canBulkDelete = (): boolean =>
    Boolean(props.onBulkDelete) && props.sessions.length > 0 && !props.loading;

  const selectedCount = (): number => selectedIds().size;
  const allSelected = (): boolean =>
    props.sessions.length > 0 && selectedCount() === props.sessions.length;

  const updateCollapsed = (next: boolean): void => {
    if (props.collapsed === undefined) {
      setInternalCollapsed(next);
    }
    props.onCollapsedChange?.(next);
  };

  const exitSelectionMode = (restoreFocus = false): void => {
    setSelectionMode(false);
    setSelectedIds(new Set<string>());
    setConfirmingBulk(false);
    if (restoreFocus) {
      focusRootSlot("selection-enter");
    }
  };

  const enterSelectionMode = (): void => {
    setPendingDeleteId(null);
    setSelectedIds(new Set<string>());
    setConfirmingBulk(false);
    setSelectionMode(true);
    focusRootSlot("selection-cancel");
  };

  const toggleSelected = (id: string): void => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }
      if (next.size === 0) {
        setConfirmingBulk(false);
      }
      return next;
    });
  };

  const toggleSelectAll = (checked: boolean): void => {
    if (checked) {
      setSelectedIds(new Set(props.sessions.map((s) => s.id)));
    } else {
      setSelectedIds(new Set<string>());
      setConfirmingBulk(false);
    }
  };

  const executeBulkDelete = (): void => {
    const ids = Array.from(selectedIds());
    if (ids.length === 0) {
      return;
    }
    exitSelectionMode();
    props.onBulkDelete?.(ids);
  };

  const cancelBulkConfirm = (): void => {
    setConfirmingBulk(false);
    focusRootSlot("bulk-delete-trigger");
  };

  const handleBulkDeleteClick = (): void => {
    if (selectedCount() === 0) {
      return;
    }
    if (props.confirmDelete) {
      setConfirmingBulk(true);
      focusRootSlot("bulk-delete-cancel");
    } else {
      executeBulkDelete();
    }
  };

  createEffect(() => {
    const pending = pendingDeleteId();
    if (pending === null) {
      return;
    }
    if (isCollapsed() || !props.sessions.some((session) => session.id === pending)) {
      setPendingDeleteId(null);
    }
  });

  createEffect(() => {
    if (!selectionMode()) {
      return;
    }
    if (isCollapsed() || !props.onBulkDelete || props.sessions.length === 0) {
      exitSelectionMode();
      return;
    }
    const validIds = new Set(props.sessions.map((s) => s.id));
    setSelectedIds((prev) => {
      let changed = false;
      const next = new Set<string>();
      for (const id of prev) {
        if (validIds.has(id)) {
          next.add(id);
        } else {
          changed = true;
        }
      }
      if (changed && next.size === 0) {
        setConfirmingBulk(false);
      }
      return changed ? next : prev;
    });
  });

  return (
    <Show
      when={!isCollapsed()}
      fallback={
        <div
          data-collapsed="true"
          class={cn(
            "flex min-h-0 w-12 shrink-0 flex-col items-center gap-2 border-r border-border py-2",
            props.class,
          )}
        >
          <IconButton
            variant="ghost"
            size="sm"
            label="Expand sessions"
            onClick={() => updateCollapsed(false)}
          >
            <IconPanelLeftOpen size={14} />
          </IconButton>
          <IconButton
            variant="outline"
            size="sm"
            label="New chat"
            onClick={() => props.onNew()}
          >
            <IconPlus size={14} />
          </IconButton>
        </div>
      }
    >
      <div
        ref={(el) => {
          rootEl = el;
        }}
        class={cn("flex min-h-0 w-full flex-col", props.class)}
        on:keydown={(e) => {
          if (e.key === "Escape" && selectionMode()) {
            e.preventDefault();
            e.stopPropagation();
            if (confirmingBulk()) {
              cancelBulkConfirm();
            } else {
              exitSelectionMode(true);
            }
          }
        }}
      >
        <div class="flex h-12 shrink-0 items-center justify-between gap-2 border-b border-border px-3">
          <Show
            when={selectionMode()}
            fallback={
              <>
                <span class="truncate text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                  Chats
                </span>
                <div class="flex shrink-0 items-center gap-1">
                  <Show when={canBulkDelete()}>
                    <button
                      type="button"
                      data-slot="selection-enter"
                      onClick={enterSelectionMode}
                      class="rounded-md px-2 py-1 text-xs font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    >
                      Select
                    </button>
                  </Show>
                  <IconButton
                    variant="ghost"
                    size="sm"
                    label="New chat"
                    onClick={() => {
                      setPendingDeleteId(null);
                      props.onNew();
                    }}
                  >
                    <IconPlus size={14} />
                  </IconButton>
                  <Show when={props.collapsible}>
                    <IconButton
                      variant="ghost"
                      size="sm"
                      label="Collapse sessions"
                      onClick={() => updateCollapsed(true)}
                    >
                      <IconPanelLeftClose size={14} />
                    </IconButton>
                  </Show>
                </div>
              </>
            }
          >
            <Checkbox
              checked={allSelected()}
              onChange={toggleSelectAll}
              label={
                <span class="text-xs font-medium text-foreground">
                  {selectedCount() > 0 ? `${selectedCount()} selected` : "Select all"}
                </span>
              }
            />
            <button
              type="button"
              data-slot="selection-cancel"
              aria-label="Cancel selection"
              onClick={() => exitSelectionMode(true)}
              class="rounded-md px-2 py-1 text-xs font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              Done
            </button>
          </Show>
        </div>

        <Show
          when={!props.loading}
          fallback={
            <div class="flex flex-col gap-1.5 p-2">
              <Index each={SKELETON_ROWS}>
                {() => <Skeleton data-slot="skeleton" class="h-14 w-full rounded-lg" />}
              </Index>
            </div>
          }
        >
          <Show
            when={props.sessions.length > 0}
            fallback={
              <div
                data-slot="empty-state"
                class="flex min-h-0 flex-1 flex-col items-center justify-center gap-2 px-6 py-10 text-center"
              >
                <div
                  aria-hidden="true"
                  class="flex size-9 items-center justify-center rounded-full bg-muted/60 text-muted-foreground/70"
                >
                  <IconMessage size={16} />
                </div>
                <div class="flex flex-col items-center gap-1">
                  <p class="text-sm font-medium text-foreground/80">No conversations yet</p>
                  <p class="max-w-[20ch] text-xs leading-relaxed text-muted-foreground/80">
                    Start a new chat to see it here.
                  </p>
                </div>
              </div>
            }
          >
            <nav aria-label="Conversations" class="min-h-0 flex-1 overflow-y-auto p-2">
              <ul class="flex w-full flex-col gap-1.5">
                <For each={props.sessions}>
                  {(session, index) => {
                    let rowEl: HTMLLIElement | undefined;
                    const metaId = (): string => `${idPrefix}-meta-${index()}`;
                    const updated = (): ReturnType<typeof resolveSessionDate> =>
                      resolveSessionDate(session, props.formatDate);
                    const isActive = (): boolean => session.id === props.activeId;
                    const isSelected = (): boolean => selectedIds().has(session.id);
                    const isConfirming = (): boolean =>
                      !selectionMode() &&
                      Boolean(props.confirmDelete) &&
                      pendingDeleteId() === session.id;
                    const focusRowButton = (
                      slot: "session-delete" | "session-delete-cancel",
                    ): void => {
                      queueMicrotask(() => {
                        if (!rowEl?.isConnected) {
                          return;
                        }
                        if (slot === "session-delete-cancel" && !isConfirming()) {
                          return;
                        }
                        if (slot === "session-delete" && isConfirming()) {
                          return;
                        }
                        rowEl
                          .querySelector<HTMLButtonElement>(`button[data-slot="${slot}"]`)
                          ?.focus();
                      });
                    };
                    const cancelConfirm = (): void => {
                      setPendingDeleteId(null);
                      focusRowButton("session-delete");
                    };
                    return (
                      <li
                        ref={(el) => {
                          rowEl = el;
                        }}
                        data-active={!selectionMode() && isActive() ? "true" : undefined}
                        data-selected={selectionMode() && isSelected() ? "true" : undefined}
                        data-confirming={isConfirming() ? "true" : undefined}
                        on:keydown={(e) => {
                          if (e.key === "Escape" && isConfirming()) {
                            e.preventDefault();
                            e.stopPropagation();
                            cancelConfirm();
                          }
                        }}
                        class={cn(
                          "group relative flex w-full items-center overflow-hidden rounded-lg border transition-colors",
                          "border-border/60 bg-card text-foreground hover:border-border hover:bg-accent/60 hover:text-accent-foreground",
                          "data-[active=true]:border-primary/40 data-[active=true]:bg-accent data-[active=true]:text-accent-foreground data-[active=true]:shadow-xs",
                          "data-[selected=true]:border-primary/50 data-[selected=true]:bg-primary/10 data-[selected=true]:text-foreground",
                          "data-[confirming=true]:border-destructive/50",
                          "has-[>[data-slot=session-select]:focus-visible]:ring-2 has-[>[data-slot=session-select]:focus-visible]:ring-ring",
                        )}
                      >
                        <Show when={!selectionMode() && isActive()}>
                          <span
                            aria-hidden="true"
                            class="pointer-events-none absolute inset-y-2 left-0 w-0.5 rounded-r bg-primary"
                          />
                        </Show>

                        <Show
                          when={selectionMode()}
                          fallback={
                            <button
                              type="button"
                              data-slot="session-select"
                              aria-label={session.title}
                              aria-describedby={metaId()}
                              aria-current={isActive() ? "true" : undefined}
                              onClick={() => {
                                setPendingDeleteId(null);
                                props.onSelect(session.id);
                              }}
                              class="flex w-full min-w-0 flex-col items-start gap-0.5 px-3 py-2.5 text-left focus-visible:outline-none"
                            >
                              <span class="w-full truncate text-sm font-medium leading-snug">
                                {session.title}
                              </span>
                              <span
                                id={metaId()}
                                class="flex w-full items-center gap-1.5 truncate text-xs text-muted-foreground"
                              >
                                <span class="shrink-0">
                                  {messageCountLabel(session.messageCount)}
                                </span>
                                <Show when={updated()}>
                                  {(info) => (
                                    <>
                                      <span aria-hidden="true">·</span>
                                      <Show
                                        when={info().iso}
                                        fallback={
                                          <span class="shrink-0 tabular-nums">{info().label}</span>
                                        }
                                      >
                                        {(iso) => (
                                          <time datetime={iso()} class="shrink-0 tabular-nums">
                                            {info().label}
                                          </time>
                                        )}
                                      </Show>
                                    </>
                                  )}
                                </Show>
                              </span>
                            </button>
                          }
                        >
                          <button
                            type="button"
                            role="checkbox"
                            data-slot="session-select"
                            aria-checked={isSelected()}
                            aria-label={`Select ${session.title}`}
                            aria-describedby={metaId()}
                            onClick={() => toggleSelected(session.id)}
                            class="flex w-full min-w-0 items-center gap-2.5 px-3 py-2.5 text-left focus-visible:outline-none"
                          >
                            <span
                              aria-hidden="true"
                              class={cn(
                                "inline-flex size-4 shrink-0 items-center justify-center rounded-[4px] border transition-all duration-150 motion-reduce:transition-none",
                                isSelected()
                                  ? "border-primary bg-primary text-primary-foreground"
                                  : "border-muted-foreground/45 bg-background",
                              )}
                            >
                              <Show when={isSelected()}>
                                <IconCheck size={11} class="stroke-[2.75]" />
                              </Show>
                            </span>
                            <span class="flex min-w-0 flex-1 flex-col items-start gap-0.5">
                              <span class="w-full truncate text-sm font-medium leading-snug">
                                {session.title}
                              </span>
                              <span
                                id={metaId()}
                                class="flex w-full items-center gap-1.5 truncate text-xs text-muted-foreground"
                              >
                                <span class="shrink-0">
                                  {messageCountLabel(session.messageCount)}
                                </span>
                                <Show when={updated()}>
                                  {(info) => (
                                    <>
                                      <span aria-hidden="true">·</span>
                                      <Show
                                        when={info().iso}
                                        fallback={
                                          <span class="shrink-0 tabular-nums">{info().label}</span>
                                        }
                                      >
                                        {(iso) => (
                                          <time datetime={iso()} class="shrink-0 tabular-nums">
                                            {info().label}
                                          </time>
                                        )}
                                      </Show>
                                    </>
                                  )}
                                </Show>
                              </span>
                            </span>
                          </button>
                        </Show>

                        <Show when={!selectionMode() && props.onDelete}>
                          {(onDelete) => (
                            <Show
                              when={isConfirming()}
                              fallback={
                                <div
                                  class={cn(
                                    "pointer-events-auto absolute inset-y-0 right-0 flex items-center rounded-r-lg pl-6 pr-2",
                                    "bg-gradient-to-l from-card via-card/90 to-transparent",
                                    "group-hover:from-accent group-hover:via-accent/90",
                                    "group-data-[active=true]:from-accent group-data-[active=true]:via-accent/90",
                                    "transition-all duration-200 ease-out motion-reduce:transition-none",
                                    "[@media(hover:hover)]:pointer-events-none [@media(hover:hover)]:translate-x-1.5 [@media(hover:hover)]:opacity-0",
                                    "group-hover:pointer-events-auto group-hover:translate-x-0 group-hover:opacity-100",
                                    "group-focus-within:pointer-events-auto group-focus-within:translate-x-0 group-focus-within:opacity-100",
                                  )}
                                >
                                  <IconButton
                                    variant="ghost"
                                    size="xs"
                                    data-slot="session-delete"
                                    label={`Delete ${session.title}`}
                                    onClick={() => {
                                      if (props.confirmDelete) {
                                        setPendingDeleteId(session.id);
                                        focusRowButton("session-delete-cancel");
                                      } else {
                                        onDelete()(session.id);
                                      }
                                    }}
                                    class="shrink-0 text-muted-foreground [@media(hover:hover)]:opacity-0 transition-all duration-200 ease-out hover:scale-105 hover:bg-destructive/15 hover:text-destructive active:scale-95 group-hover:opacity-100 group-focus-within:opacity-100 focus-visible:opacity-100 motion-reduce:transition-none motion-reduce:hover:scale-100"
                                  >
                                    <IconTrash size={13} />
                                  </IconButton>
                                </div>
                              }
                            >
                              <div class="absolute inset-0 z-10 flex items-center justify-between gap-2 rounded-lg bg-card/95 px-3 backdrop-blur-xs animate-[pelen-fade-in_150ms_var(--ease-out-expo)] motion-reduce:animate-none">
                                <span
                                  aria-hidden="true"
                                  class="pointer-events-none absolute inset-0 rounded-lg bg-destructive/10"
                                />
                                <span class="relative flex min-w-0 items-center gap-1.5 truncate text-xs font-medium text-destructive">
                                  <IconTrash size={13} class="shrink-0" />
                                  <span class="truncate">Delete chat?</span>
                                </span>
                                <div class="relative flex shrink-0 items-center gap-1">
                                  <button
                                    type="button"
                                    aria-label={`Confirm delete ${session.title}`}
                                    onClick={() => {
                                      setPendingDeleteId(null);
                                      onDelete()(session.id);
                                    }}
                                    class="inline-flex h-6 shrink-0 cursor-pointer items-center gap-1 rounded-md bg-destructive px-2 text-xs font-medium text-destructive-foreground transition-colors hover:bg-destructive/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                                  >
                                    <IconCheck size={12} />
                                    Delete
                                  </button>
                                  <IconButton
                                    variant="ghost"
                                    size="xs"
                                    data-slot="session-delete-cancel"
                                    label={`Cancel delete ${session.title}`}
                                    onClick={cancelConfirm}
                                  >
                                    <IconX size={12} />
                                  </IconButton>
                                </div>
                              </div>
                            </Show>
                          )}
                        </Show>
                      </li>
                    );
                  }}
                </For>
              </ul>
            </nav>

            <Show when={selectionMode()}>
              <div
                data-slot="bulk-delete-bar"
                class="shrink-0 border-t border-border bg-card/80 px-2.5 py-2 backdrop-blur-xs animate-[pelen-slide-in-bottom_150ms_var(--ease-out-expo)] motion-reduce:animate-none"
              >
                <Show
                  when={confirmingBulk()}
                  fallback={
                    <Button
                      variant="destructive"
                      size="sm"
                      data-slot="bulk-delete-trigger"
                      class="w-full"
                      disabled={selectedCount() === 0}
                      onClick={handleBulkDeleteClick}
                    >
                      <IconTrash size={13} />
                      {selectedCount() > 0
                        ? `Delete selected (${selectedCount()})`
                        : "Select chats to delete"}
                    </Button>
                  }
                >
                  <div class="flex items-center justify-between gap-2">
                    <span class="truncate text-xs font-medium text-destructive">
                      Delete {selectedCount()} {selectedCount() === 1 ? "chat" : "chats"}?
                    </span>
                    <div class="flex shrink-0 items-center gap-1">
                      <Button
                        variant="destructive"
                        size="sm"
                        aria-label={`Confirm delete ${selectedCount()} selected ${selectedCount() === 1 ? "chat" : "chats"}`}
                        onClick={executeBulkDelete}
                      >
                        <IconCheck size={12} />
                        Delete
                      </Button>
                      <Button
                        variant="ghost"
                        size="sm"
                        data-slot="bulk-delete-cancel"
                        aria-label="Cancel bulk delete"
                        onClick={cancelBulkConfirm}
                      >
                        Cancel
                      </Button>
                    </div>
                  </div>
                </Show>
              </div>
            </Show>
          </Show>
        </Show>
      </div>
    </Show>
  );
}

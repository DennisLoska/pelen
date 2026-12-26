import {
  batch,
  createEffect,
  createMemo,
  createSignal,
  createUniqueId,
  For,
  Index,
  onCleanup,
  Show,
  type JSX,
} from "solid-js";
import {
  MAX_CHAT_SESSION_TITLE_CHARS,
  normalizeChatSessionTitle,
  type ChatSessionSummary,
} from "../../chat/index.js";
import { cn } from "../cn.js";
import { usePelenUi } from "../i18n/index.js";
import {
  IconCheck,
  IconMessage,
  IconMoreVertical,
  IconPanelLeftClose,
  IconPanelLeftOpen,
  IconPlus,
  IconTrash,
  IconX,
} from "../icons.js";
import { Button } from "../primitives/button.js";
import { Checkbox } from "../primitives/checkbox.js";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "../primitives/dropdown-menu.js";
import { IconButton } from "../primitives/icon-button.js";
import { Skeleton } from "../primitives/skeleton.js";

/** Consumer-defined action item rendered inside a session card's actions menu. */
export interface ChatSessionAction {
  /** Stable identifier unique within the menu. */
  id: string;
  /** Visible menu item label. */
  label: string;
  /** Factory returning an optional leading icon element. */
  icon?: () => JSX.Element;
  /** Disables the menu item when true. @default false */
  disabled?: boolean;
  /** Styles the menu item as destructive when true. @default false */
  destructive?: boolean;
  /** Invoked with the current session summary when selected. */
  onSelect: (session: ChatSessionSummary) => void;
}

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
  /**
   * Called with the normalized title when an inline rename is saved. A rejected promise or a
   * throw keeps the editor open with an error. Adds "Rename" to each session's actions menu.
   */
  onRename?: (id: string, title: string) => void | Promise<void>;
  /** Returns custom items for a session's actions menu, shown between "Rename" and "Delete". */
  sessionActions?: (session: ChatSessionSummary) => readonly ChatSessionAction[];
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
function defaultFormatDate(updatedAt: number, locale?: string): string | undefined {
  if (!Number.isFinite(updatedAt) || updatedAt <= 0) {
    return undefined;
  }
  const date = new Date(updatedAt);
  if (Number.isNaN(date.getTime())) {
    return undefined;
  }
  try {
    return date.toLocaleDateString(locale, {
      day: "2-digit",
      month: "2-digit",
      year: "2-digit",
    });
  } catch {
    return date.toLocaleDateString(undefined, {
      day: "2-digit",
      month: "2-digit",
      year: "2-digit",
    });
  }
}

/** Resolves the formatted date label and optional ISO datetime string for a session row. */
function resolveSessionDate(
  session: ChatSessionSummary,
  formatDate?: (updatedAt: number, session: ChatSessionSummary) => string | undefined,
  locale?: string,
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

  const label = defaultFormatDate(session.updatedAt, locale);
  return label ? { label, iso } : undefined;
}

function isComposing(e: KeyboardEvent): boolean {
  return e.isComposing || e.keyCode === 229;
}

function PencilIcon(): JSX.Element {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      width="14"
      height="14"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      stroke-width="1.75"
      stroke-linecap="round"
      stroke-linejoin="round"
      class="shrink-0"
      aria-hidden="true"
    >
      <path d="M17 3a2.85 2.83 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z" />
      <path d="m15 5 4 4" />
    </svg>
  );
}

function SessionMeta(props: {
  id: string;
  messageCount: number;
  updated?: { label: string; iso?: string };
}): JSX.Element {
  const ui = usePelenUi();
  return (
    <span
      id={props.id}
      class="flex w-full items-center gap-1.5 truncate text-xs text-muted-foreground"
    >
      <span class="shrink-0">{ui.messages().chat.messageCount(props.messageCount)}</span>
      <Show when={props.updated}>
        {(info) => (
          <>
            <span aria-hidden="true">·</span>
            <Show
              when={info().iso}
              fallback={<span class="shrink-0 tabular-nums">{info().label}</span>}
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
  );
}

/**
 * Lists Chat Sessions as full-width cards with a compact header, optional collapsible vertical
 * icon rail, a hover-revealed three-dot actions menu (supporting inline rename via `onRename`,
 * custom consumer actions via `sessionActions`, and delete with immediate or in-card confirmation
 * overlay), optional multi-select bulk deletion, configurable locale-aware date formatting,
 * loading skeletons, and an empty state.
 *
 * @example
 * ```tsx
 * import { ChatSessionList, type ChatSessionAction } from "@pelen/kit/ui";
 * import type { ChatSessionSummary } from "@pelen/kit/chat";
 * import { createSignal } from "solid-js";
 *
 * declare const sessions: ChatSessionSummary[];
 *
 * const [activeId, setActiveId] = createSignal<string>();
 * const actions = (session: ChatSessionSummary): readonly ChatSessionAction[] => [
 *   { id: "export", label: "Export chat", onSelect: () => console.log("export", session.id) },
 * ];
 * const view = (
 *   <ChatSessionList
 *     sessions={sessions}
 *     activeId={activeId()}
 *     onSelect={setActiveId}
 *     onNew={() => setActiveId(undefined)}
 *     onRename={(id, title) => console.log("rename", id, title)}
 *     sessionActions={actions}
 *     onDelete={(id) => console.log("delete", id)}
 *     onBulkDelete={(ids) => console.log("bulk delete", ids)}
 *     formatDate={(ts) => new Date(ts).toLocaleDateString("en-GB", { day: "2-digit", month: "2-digit", year: "2-digit" })}
 *     confirmDelete
 *   />
 * );
 * ```
 */
export function ChatSessionList(props: ChatSessionListProps): JSX.Element {
  const ui = usePelenUi();
  const t = () => ui.messages().chat;
  const idPrefix = createUniqueId();
  let rootEl: HTMLDivElement | undefined;
  const [internalCollapsed, setInternalCollapsed] = createSignal(false);
  const [pendingDeleteId, setPendingDeleteId] = createSignal<string | null>(null);
  const [openMenuId, setOpenMenuId] = createSignal<string | null>(null);
  const [renamingId, setRenamingId] = createSignal<string | null>(null);
  const [renameDraft, setRenameDraft] = createSignal("");
  const [renameSaving, setRenameSaving] = createSignal(false);
  const [renameFailed, setRenameFailed] = createSignal(false);
  const [selectionMode, setSelectionMode] = createSignal(false);
  const [selectedIds, setSelectedIds] = createSignal<Set<string>>(new Set());
  const [confirmingBulk, setConfirmingBulk] = createSignal(false);
  let renameToken = 0;
  let afterMenuClose: { id: string; run: () => void } | undefined;

  const sessionsById = createMemo(
    () => new Map(props.sessions.map((session) => [session.id, session])),
  );
  const sessionIds = createMemo(() => props.sessions.map((session) => session.id));

  const focusRootSlot = (slot: string): void => {
    queueMicrotask(() => {
      if (!rootEl?.isConnected) {
        return;
      }
      rootEl.querySelector<HTMLButtonElement>(`button[data-slot="${slot}"]`)?.focus();
    });
  };

  const closeRename = (): void => {
    renameToken += 1;
    batch(() => {
      setRenamingId(null);
      setRenameDraft("");
      setRenameSaving(false);
      setRenameFailed(false);
    });
  };

  const clearRowState = (): void => {
    afterMenuClose = undefined;
    batch(() => {
      setPendingDeleteId(null);
      setOpenMenuId(null);
      closeRename();
    });
  };

  const handleMenuOpenChange = (id: string, open: boolean): void => {
    if (open) {
      afterMenuClose = undefined;
      batch(() => {
        setPendingDeleteId(null);
        closeRename();
        setOpenMenuId(id);
      });
    } else {
      setOpenMenuId((current) => (current === id ? null : current));
    }
  };

  const runAfterMenuClose = (id: string): void => {
    if (afterMenuClose?.id !== id) {
      return;
    }
    const pending = afterMenuClose;
    afterMenuClose = undefined;
    pending.run();
  };

  onCleanup(() => {
    renameToken += 1;
    afterMenuClose = undefined;
  });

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
    clearRowState();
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
    const byId = sessionsById();
    const collapsed = isCollapsed();
    const loading = Boolean(props.loading);
    const pending = pendingDeleteId();
    const renaming = renamingId();
    const openMenu = openMenuId();

    if (collapsed || loading) {
      if (pending !== null || renaming !== null || openMenu !== null) {
        clearRowState();
      }
      return;
    }

    if (
      (pending !== null && (!byId.has(pending) || !props.onDelete)) ||
      (renaming !== null && (!byId.has(renaming) || !props.onRename))
    ) {
      clearRowState();
      return;
    }

    if (openMenu !== null && !byId.has(openMenu)) {
      if (afterMenuClose?.id === openMenu) {
        afterMenuClose = undefined;
      }
      setOpenMenuId(null);
    }
  });

  createEffect(() => {
    const id = openMenuId();
    if (id === null || typeof document === "undefined") {
      return;
    }
    const onKeyDown = (e: KeyboardEvent): void => {
      if (e.key !== "Escape" || isComposing(e)) {
        return;
      }
      e.preventDefault();
      e.stopPropagation();
      handleMenuOpenChange(id, false);
    };
    document.addEventListener("keydown", onKeyDown, true);
    onCleanup(() => document.removeEventListener("keydown", onKeyDown, true));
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
            label={t().expandSessions}
            onClick={() => updateCollapsed(false)}
          >
            <IconPanelLeftOpen size={14} />
          </IconButton>
          <IconButton
            variant="outline"
            size="sm"
            label={t().newChat}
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
                  {t().chats}
                </span>
                <div class="flex shrink-0 items-center gap-1">
                  <Show when={canBulkDelete()}>
                    <button
                      type="button"
                      data-slot="selection-enter"
                      onClick={enterSelectionMode}
                      class="rounded-md px-2 py-1 text-xs font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    >
                      {t().select}
                    </button>
                  </Show>
                  <IconButton
                    variant="ghost"
                    size="sm"
                    label={t().newChat}
                    onClick={() => {
                      clearRowState();
                      props.onNew();
                    }}
                  >
                    <IconPlus size={14} />
                  </IconButton>
                  <Show when={props.collapsible}>
                    <IconButton
                      variant="ghost"
                      size="sm"
                      label={t().collapseSessions}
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
                  {selectedCount() > 0 ? t().selectedCount(selectedCount()) : t().selectAll}
                </span>
              }
            />
            <button
              type="button"
              data-slot="selection-cancel"
              aria-label={t().cancelSelection}
              onClick={() => exitSelectionMode(true)}
              class="rounded-md px-2 py-1 text-xs font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              {t().done}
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
                  <p class="text-sm font-medium text-foreground/80">{t().noConversationsTitle}</p>
                  <p class="max-w-[20ch] text-xs leading-relaxed text-muted-foreground/80">
                    {t().noConversationsDescription}
                  </p>
                </div>
              </div>
            }
          >
            <nav aria-label={t().conversations} class="relative min-h-0 flex-1 overflow-y-auto p-2">
              <ul class="flex w-full flex-col gap-1.5">
                <For each={sessionIds()}>
                  {(id, index) => {
                    let rowEl: HTMLLIElement | undefined;
                    const initialSession = sessionsById().get(id)!;
                    const session = createMemo<ChatSessionSummary>(
                      (previous) => sessionsById().get(id) ?? previous,
                      initialSession,
                    );
                    const metaId = (): string => `${idPrefix}-meta-${index()}`;
                    const updated = (): ReturnType<typeof resolveSessionDate> =>
                      resolveSessionDate(session(), props.formatDate, ui.formatLocale());
                    const isActive = (): boolean => id === props.activeId;
                    const isSelected = (): boolean => selectedIds().has(id);
                    const isMenuOpen = (): boolean => openMenuId() === id;
                    const isRenaming = (): boolean => !selectionMode() && renamingId() === id;
                    const isConfirming = (): boolean =>
                      !selectionMode() &&
                      Boolean(props.confirmDelete) &&
                      pendingDeleteId() === id;
                    const actions = createMemo<readonly ChatSessionAction[]>(() =>
                      props.sessionActions ? props.sessionActions(session()) : [],
                    );
                    const hasTopGroup = (): boolean =>
                      Boolean(props.onRename || actions().length > 0);
                    const hasMenu = (): boolean => Boolean(props.onDelete || hasTopGroup());

                    createEffect(() => {
                      if (isMenuOpen() && !hasMenu()) {
                        if (afterMenuClose?.id === id) {
                          afterMenuClose = undefined;
                        }
                        setOpenMenuId((current) => (current === id ? null : current));
                      }
                    });

                    const normalizedDraft = (): string | null =>
                      normalizeChatSessionTitle(renameDraft());
                    const canSave = (): boolean => !renameSaving() && normalizedDraft() !== null;

                    const focusSlot = (
                      slot: "session-menu" | "session-delete-cancel" | "session-rename-input",
                    ): void => {
                      queueMicrotask(() => {
                        if (!rowEl?.isConnected) {
                          return;
                        }
                        if (slot === "session-delete-cancel" && !isConfirming()) {
                          return;
                        }
                        if (slot === "session-rename-input" && !isRenaming()) {
                          return;
                        }
                        if (
                          slot === "session-menu" &&
                          (isConfirming() || isRenaming() || selectionMode())
                        ) {
                          return;
                        }
                        const target = rowEl.querySelector<HTMLElement>(`[data-slot="${slot}"]`);
                        if (!target) {
                          return;
                        }
                        target.focus();
                        if (slot === "session-rename-input" && target instanceof HTMLInputElement) {
                          target.select();
                        }
                      });
                    };

                    const cancelConfirm = (): void => {
                      setPendingDeleteId(null);
                      focusSlot("session-menu");
                    };

                    const beginRename = (): void => {
                      if (!props.onRename || !sessionsById().has(id)) {
                        return;
                      }
                      renameToken += 1;
                      batch(() => {
                        setPendingDeleteId(null);
                        setRenamingId(id);
                        setRenameDraft(session().title);
                        setRenameSaving(false);
                        setRenameFailed(false);
                      });
                      focusSlot("session-rename-input");
                    };

                    const cancelRename = (): void => {
                      closeRename();
                      focusSlot("session-menu");
                    };

                    const submitRename = async (e: SubmitEvent): Promise<void> => {
                      e.preventDefault();
                      if (renameSaving()) {
                        return;
                      }
                      const next = normalizedDraft();
                      if (next === null) {
                        return;
                      }
                      const current = session();
                      const currentTitle =
                        normalizeChatSessionTitle(current.title) ?? current.title;
                      const focusInRow = (): boolean =>
                        Boolean(rowEl && rowEl.contains(rowEl.ownerDocument.activeElement));

                      if (next === currentTitle || !props.onRename) {
                        const restore = focusInRow();
                        closeRename();
                        if (restore) {
                          focusSlot("session-menu");
                        }
                        return;
                      }

                      rowEl
                        ?.querySelector<HTMLInputElement>('input[data-slot="session-rename-input"]')
                        ?.focus();
                      const token = (renameToken += 1);
                      batch(() => {
                        setRenameSaving(true);
                        setRenameFailed(false);
                      });

                      try {
                        await props.onRename(current.id, next);
                      } catch {
                        if (token !== renameToken) {
                          return;
                        }
                        batch(() => {
                          setRenameSaving(false);
                          setRenameFailed(true);
                        });
                        return;
                      }

                      if (token !== renameToken) {
                        return;
                      }
                      const restore = focusInRow();
                      closeRename();
                      if (restore) {
                        focusSlot("session-menu");
                      }
                    };

                    const requestDelete = (): void => {
                      if (!props.onDelete) {
                        return;
                      }
                      if (props.confirmDelete) {
                        afterMenuClose = {
                          id,
                          run: () => {
                            if (!props.onDelete || !sessionsById().has(id)) {
                              return;
                            }
                            setPendingDeleteId(id);
                            focusSlot("session-delete-cancel");
                          },
                        };
                      } else {
                        props.onDelete(id);
                      }
                    };

                    return (
                      <li
                        ref={(el) => {
                          rowEl = el;
                        }}
                        data-active={!selectionMode() && isActive() ? "true" : undefined}
                        data-selected={selectionMode() && isSelected() ? "true" : undefined}
                        data-confirming={isConfirming() ? "true" : undefined}
                        data-renaming={isRenaming() ? "true" : undefined}
                        data-menu-open={isMenuOpen() ? "true" : undefined}
                        on:keydown={(e) => {
                          if (isRenaming()) {
                            if (e.key === "Enter" && isComposing(e)) {
                              e.preventDefault();
                            } else if (e.key === "Escape") {
                              e.stopPropagation();
                              if (!isComposing(e)) {
                                e.preventDefault();
                                cancelRename();
                              }
                            }
                            return;
                          }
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
                          "data-[renaming=true]:border-primary/60",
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
                            <Show
                              when={isRenaming()}
                              fallback={
                                <button
                                  type="button"
                                  data-slot="session-select"
                                  aria-label={session().title}
                                  aria-describedby={metaId()}
                                  aria-current={isActive() ? "true" : undefined}
                                  onClick={() => {
                                    clearRowState();
                                    props.onSelect(session().id);
                                  }}
                                  class="flex w-full min-w-0 flex-col items-start gap-0.5 px-3 py-2.5 text-left focus-visible:outline-none"
                                >
                                  <span class="w-full truncate text-sm font-medium leading-snug">
                                    {session().title}
                                  </span>
                                  <SessionMeta
                                    id={metaId()}
                                    messageCount={session().messageCount}
                                    updated={updated()}
                                  />
                                </button>
                              }
                            >
                              <form
                                data-slot="session-rename"
                                aria-busy={renameSaving() ? "true" : undefined}
                                onSubmit={(e) => {
                                  void submitRename(e);
                                }}
                                class="flex w-full min-w-0 flex-col gap-0.5 px-3 py-2"
                              >
                                <div class="flex w-full min-w-0 items-center gap-1">
                                  <input
                                    type="text"
                                    data-slot="session-rename-input"
                                    aria-label={t().renameSession(session().title)}
                                    aria-describedby={metaId()}
                                    aria-invalid={renameFailed() ? "true" : undefined}
                                    autocomplete="off"
                                    maxlength={MAX_CHAT_SESSION_TITLE_CHARS}
                                    readOnly={renameSaving()}
                                    value={renameDraft()}
                                    onInput={(e) => {
                                      setRenameDraft(e.currentTarget.value);
                                      if (renameFailed()) {
                                        setRenameFailed(false);
                                      }
                                    }}
                                    class="min-w-0 flex-1 rounded-sm border border-border bg-background px-1.5 py-0.5 text-sm font-medium leading-snug text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring read-only:opacity-70 aria-[invalid=true]:border-destructive aria-[invalid=true]:focus-visible:ring-destructive"
                                  />
                                  <IconButton
                                    type="submit"
                                    variant="ghost"
                                    size="xs"
                                    label={t().saveTitle}
                                    disabled={!canSave()}
                                  >
                                    <IconCheck size={13} />
                                  </IconButton>
                                  <IconButton
                                    type="button"
                                    variant="ghost"
                                    size="xs"
                                    label={t().cancelRename}
                                    onClick={cancelRename}
                                  >
                                    <IconX size={13} />
                                  </IconButton>
                                </div>
                                <Show
                                  when={renameFailed()}
                                  fallback={
                                    <SessionMeta
                                      id={metaId()}
                                      messageCount={session().messageCount}
                                      updated={updated()}
                                    />
                                  }
                                >
                                  <span
                                    id={metaId()}
                                    role="alert"
                                    class="w-full truncate text-xs text-destructive"
                                  >
                                    {t().renameFailed}
                                  </span>
                                </Show>
                              </form>
                            </Show>
                          }
                        >
                          <button
                            type="button"
                            role="checkbox"
                            data-slot="session-select"
                            aria-checked={isSelected()}
                            aria-label={t().selectSession(session().title)}
                            aria-describedby={metaId()}
                            onClick={() => toggleSelected(session().id)}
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
                                {session().title}
                              </span>
                              <SessionMeta
                                id={metaId()}
                                messageCount={session().messageCount}
                                updated={updated()}
                              />
                            </span>
                          </button>
                        </Show>

                        <Show when={hasMenu() && !selectionMode() && !isRenaming() && !isConfirming()}>
                          <div
                            class={cn(
                              "pointer-events-auto absolute inset-y-0 right-0 flex items-center rounded-r-lg pl-6 pr-2",
                              "bg-gradient-to-l from-card via-card/90 to-transparent",
                              "group-hover:from-accent group-hover:via-accent/90",
                              "group-data-[active=true]:from-accent group-data-[active=true]:via-accent/90",
                              "transition-all duration-200 ease-out motion-reduce:transition-none",
                              "[@media(hover:hover)]:pointer-events-none [@media(hover:hover)]:translate-x-1.5 [@media(hover:hover)]:opacity-0",
                              "group-hover:pointer-events-auto group-hover:translate-x-0 group-hover:opacity-100",
                              "group-has-[:focus-visible]:pointer-events-auto group-has-[:focus-visible]:translate-x-0 group-has-[:focus-visible]:opacity-100",
                              "group-data-[menu-open=true]:pointer-events-auto group-data-[menu-open=true]:translate-x-0 group-data-[menu-open=true]:opacity-100",
                            )}
                          >
                            <DropdownMenu
                              open={isMenuOpen()}
                              onOpenChange={(open) => handleMenuOpenChange(id, open)}
                              placement="bottom-end"
                            >
                              <DropdownMenuTrigger
                                data-slot="session-menu"
                                aria-label={t().sessionActions(session().title)}
                                class={cn(
                                  "inline-flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-md text-muted-foreground transition-colors",
                                  "hover:bg-foreground/10 hover:text-foreground",
                                  "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                                  "data-[expanded]:bg-foreground/10 data-[expanded]:text-foreground",
                                  "[@media(pointer:fine)]:size-6",
                                )}
                              >
                                <IconMoreVertical size={14} />
                              </DropdownMenuTrigger>
                              <DropdownMenuContent onCloseAutoFocus={() => runAfterMenuClose(id)}>
                                <Show when={props.onRename}>
                                  <DropdownMenuItem
                                    icon={<PencilIcon />}
                                    onSelect={() => {
                                      afterMenuClose = { id, run: beginRename };
                                    }}
                                  >
                                    {t().rename}
                                  </DropdownMenuItem>
                                </Show>
                                <Index each={actions()}>
                                  {(action) => (
                                    <DropdownMenuItem
                                      data-action={action().id}
                                      icon={action().icon?.()}
                                      disabled={action().disabled}
                                      destructive={action().destructive}
                                      onSelect={() => action().onSelect(session())}
                                    >
                                      {action().label}
                                    </DropdownMenuItem>
                                  )}
                                </Index>
                                <Show when={props.onDelete && hasTopGroup()}>
                                  <DropdownMenuSeparator />
                                </Show>
                                <Show when={props.onDelete}>
                                  <DropdownMenuItem
                                    destructive
                                    icon={<IconTrash size={14} />}
                                    onSelect={requestDelete}
                                  >
                                    {t().delete}
                                  </DropdownMenuItem>
                                </Show>
                              </DropdownMenuContent>
                            </DropdownMenu>
                          </div>
                        </Show>

                        <Show when={isConfirming() && props.onDelete}>
                          <div class="absolute inset-0 z-10 flex items-center justify-between gap-2 rounded-lg bg-card/95 px-3 backdrop-blur-xs animate-[pelen-fade-in_150ms_var(--ease-out-expo)] motion-reduce:animate-none">
                            <span
                              aria-hidden="true"
                              class="pointer-events-none absolute inset-0 rounded-lg bg-destructive/10"
                            />
                            <span class="relative flex min-w-0 items-center gap-1.5 truncate text-xs font-medium text-destructive">
                              <IconTrash size={13} class="shrink-0" />
                              <span class="truncate">{t().deleteChatConfirm}</span>
                            </span>
                            <div class="relative flex shrink-0 items-center gap-1">
                              <button
                                type="button"
                                aria-label={t().confirmDeleteSession(session().title)}
                                onClick={() => {
                                  setPendingDeleteId(null);
                                  props.onDelete?.(session().id);
                                }}
                                class="inline-flex h-6 shrink-0 cursor-pointer items-center gap-1 rounded-md bg-destructive px-2 text-xs font-medium text-destructive-foreground transition-colors hover:bg-destructive/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                              >
                                <IconCheck size={12} />
                                {t().delete}
                              </button>
                              <IconButton
                                variant="ghost"
                                size="xs"
                                data-slot="session-delete-cancel"
                                label={t().cancelDeleteSession(session().title)}
                                onClick={cancelConfirm}
                              >
                                <IconX size={12} />
                              </IconButton>
                            </div>
                          </div>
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
                        ? t().deleteSelected(selectedCount())
                        : t().selectChatsToDelete}
                    </Button>
                  }
                >
                  <div class="flex items-center justify-between gap-2">
                    <span class="truncate text-xs font-medium text-destructive">
                      {t().deleteChatsConfirm(selectedCount())}
                    </span>
                    <div class="flex shrink-0 items-center gap-1">
                      <Button
                        variant="destructive"
                        size="sm"
                        aria-label={t().confirmBulkDelete(selectedCount())}
                        onClick={executeBulkDelete}
                      >
                        <IconCheck size={12} />
                        {t().delete}
                      </Button>
                      <Button
                        variant="ghost"
                        size="sm"
                        data-slot="bulk-delete-cancel"
                        aria-label={t().cancelBulkDelete}
                        onClick={cancelBulkConfirm}
                      >
                        {t().cancel}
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

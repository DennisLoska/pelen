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
import { EmptyState } from "../primitives/empty-state.js";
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
  /** Requires a two-step inline confirmation before calling `onDelete`. @default false */
  confirmDelete?: boolean;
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

/** Formats an `updatedAt` epoch-millisecond timestamp as a short date, or `undefined` when invalid. */
function formatUpdatedAt(updatedAt: number): { label: string; iso: string } | undefined {
  if (!Number.isFinite(updatedAt) || updatedAt <= 0) {
    return undefined;
  }
  const date = new Date(updatedAt);
  if (Number.isNaN(date.getTime())) {
    return undefined;
  }
  return {
    label: date.toLocaleDateString(undefined, { month: "short", day: "numeric" }),
    iso: date.toISOString(),
  };
}

function messageCountLabel(count: number): string {
  return `${count} ${count === 1 ? "message" : "messages"}`;
}

/**
 * Lists Chat Sessions with a compact header, optional collapsible vertical icon rail,
 * per-session delete (immediate or two-step confirmation), loading skeletons, and an empty state.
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
 *     confirmDelete
 *   />
 * );
 * ```
 */
export function ChatSessionList(props: ChatSessionListProps): JSX.Element {
  const idPrefix = createUniqueId();
  const [internalCollapsed, setInternalCollapsed] = createSignal(false);
  const [pendingDeleteId, setPendingDeleteId] = createSignal<string | null>(null);

  const isCollapsed = (): boolean =>
    Boolean(props.collapsible) &&
    (props.collapsed !== undefined ? props.collapsed : internalCollapsed());

  const updateCollapsed = (next: boolean): void => {
    if (props.collapsed === undefined) {
      setInternalCollapsed(next);
    }
    props.onCollapsedChange?.(next);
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
      <div class={cn("flex min-h-0 flex-col", props.class)}>
        <div class="flex h-12 shrink-0 items-center justify-between gap-2 border-b border-border px-3">
          <span class="truncate text-xs font-semibold uppercase tracking-wide text-muted-foreground">
            Chats
          </span>
          <div class="flex shrink-0 items-center gap-1">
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
              <EmptyState
                icon={<IconMessage size={20} />}
                title="No conversations yet"
                description="Start a new chat to see it here."
                class="p-6"
              />
            }
          >
            <nav aria-label="Conversations" class="min-h-0 flex-1 overflow-y-auto p-2">
              <ul class="flex flex-col gap-1.5">
                <For each={props.sessions}>
                  {(session, index) => {
                    let rowEl: HTMLLIElement | undefined;
                    const metaId = (): string => `${idPrefix}-meta-${index()}`;
                    const updated = (): ReturnType<typeof formatUpdatedAt> =>
                      formatUpdatedAt(session.updatedAt);
                    const isActive = (): boolean => session.id === props.activeId;
                    const isConfirming = (): boolean =>
                      Boolean(props.confirmDelete) && pendingDeleteId() === session.id;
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
                        data-active={isActive() ? "true" : undefined}
                        data-confirming={isConfirming() ? "true" : undefined}
                        on:keydown={(e) => {
                          if (e.key === "Escape" && isConfirming()) {
                            e.preventDefault();
                            e.stopPropagation();
                            cancelConfirm();
                          }
                        }}
                        class={cn(
                          "group relative flex items-center gap-1 overflow-hidden rounded-lg border transition-colors",
                          "border-border/60 bg-card text-foreground hover:border-border hover:bg-accent/60 hover:text-accent-foreground",
                          "data-[active=true]:border-primary/40 data-[active=true]:bg-accent data-[active=true]:text-accent-foreground data-[active=true]:shadow-xs",
                          "data-[confirming=true]:border-destructive/50 data-[confirming=true]:bg-destructive/10",
                          "has-[>[data-slot=session-select]:focus-visible]:ring-2 has-[>[data-slot=session-select]:focus-visible]:ring-ring",
                        )}
                      >
                        <Show when={isActive()}>
                          <span
                            aria-hidden="true"
                            class="pointer-events-none absolute inset-y-2 left-0 w-0.5 rounded-r bg-primary"
                          />
                        </Show>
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
                          class={cn(
                            "flex min-w-0 flex-1 flex-col items-start gap-0.5 py-2.5 pl-3 text-left focus-visible:outline-none",
                            props.onDelete ? "pr-1" : "pr-3",
                          )}
                        >
                          <span class="w-full truncate text-sm font-medium leading-snug">
                            {session.title}
                          </span>
                          <span
                            id={metaId()}
                            class="flex w-full items-center gap-1.5 truncate text-xs text-muted-foreground"
                          >
                            <span class="shrink-0">{messageCountLabel(session.messageCount)}</span>
                            <Show when={updated()}>
                              {(info) => (
                                <>
                                  <span aria-hidden="true">·</span>
                                  <time datetime={info().iso} class="shrink-0">
                                    {info().label}
                                  </time>
                                </>
                              )}
                            </Show>
                          </span>
                        </button>
                        <Show when={props.onDelete}>
                          {(onDelete) => (
                            <div class="flex shrink-0 items-center pr-2">
                              <Show
                                when={isConfirming()}
                                fallback={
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
                                    class="shrink-0 text-muted-foreground [@media(hover:hover)]:opacity-0 transition-opacity hover:bg-destructive/10 hover:text-destructive group-hover:opacity-100 group-focus-within:opacity-100 focus-visible:opacity-100"
                                  >
                                    <IconTrash size={13} />
                                  </IconButton>
                                }
                              >
                                <div class="flex shrink-0 items-center gap-0.5">
                                  <IconButton
                                    variant="destructive"
                                    size="xs"
                                    label={`Confirm delete ${session.title}`}
                                    onClick={() => {
                                      setPendingDeleteId(null);
                                      onDelete()(session.id);
                                    }}
                                  >
                                    <IconCheck size={12} />
                                  </IconButton>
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
                              </Show>
                            </div>
                          )}
                        </Show>
                      </li>
                    );
                  }}
                </For>
              </ul>
            </nav>
          </Show>
        </Show>
      </div>
    </Show>
  );
}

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
        <div class="flex items-center justify-between gap-2 border-b border-border px-2.5 py-2">
          <span class="truncate text-xs font-semibold uppercase tracking-wide text-muted-foreground">
            Chats
          </span>
          <div class="flex shrink-0 items-center gap-1">
            <IconButton
              variant="ghost"
              size="sm"
              label="New chat"
              onClick={() => props.onNew()}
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
            <div class="flex flex-col gap-2 p-2">
              <Index each={SKELETON_ROWS}>
                {() => <Skeleton data-slot="skeleton" class="h-12 w-full" />}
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
            <nav aria-label="Conversations" class="min-h-0 flex-1 overflow-y-auto p-1.5">
              <ul class="flex flex-col gap-1">
                <For each={props.sessions}>
                  {(session, index) => {
                    const metaId = (): string => `${idPrefix}-meta-${index()}`;
                    const updated = (): ReturnType<typeof formatUpdatedAt> =>
                      formatUpdatedAt(session.updatedAt);
                    const isConfirming = (): boolean =>
                      Boolean(props.confirmDelete) && pendingDeleteId() === session.id;
                    return (
                      <li class="group relative flex items-center gap-1 rounded-md">
                        <button
                          type="button"
                          aria-label={session.title}
                          aria-describedby={metaId()}
                          aria-current={session.id === props.activeId ? "true" : undefined}
                          onClick={() => props.onSelect(session.id)}
                          class={cn(
                            "flex min-w-0 flex-1 flex-col items-start gap-0.5 rounded-md border-l-2 border-transparent px-2.5 py-2 text-left text-sm transition-colors",
                            "hover:bg-accent hover:text-accent-foreground",
                            "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                            "aria-[current=true]:border-primary aria-[current=true]:bg-accent aria-[current=true]:text-accent-foreground",
                          )}
                        >
                          <span class="w-full truncate font-medium">{session.title}</span>
                          <span id={metaId()} class="flex gap-2 text-xs text-muted-foreground">
                            <span>{messageCountLabel(session.messageCount)}</span>
                            <Show when={updated()}>
                              {(info) => <time datetime={info().iso}>{info().label}</time>}
                            </Show>
                          </span>
                        </button>
                        <Show when={props.onDelete}>
                          {(onDelete) => (
                            <Show
                              when={isConfirming()}
                              fallback={
                                <IconButton
                                  variant="ghost"
                                  size="xs"
                                  label={`Delete ${session.title}`}
                                  onClick={() => {
                                    if (props.confirmDelete) {
                                      setPendingDeleteId(session.id);
                                    } else {
                                      onDelete()(session.id);
                                    }
                                  }}
                                  class="mr-1 shrink-0 text-muted-foreground [@media(hover:hover)]:opacity-0 transition-opacity hover:text-destructive group-hover:opacity-100 group-focus-within:opacity-100 focus-visible:opacity-100"
                                >
                                  <IconTrash size={13} />
                                </IconButton>
                              }
                            >
                              <div class="mr-1 flex shrink-0 items-center gap-0.5">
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
                                  label={`Cancel delete ${session.title}`}
                                  onClick={() => setPendingDeleteId(null)}
                                >
                                  <IconX size={12} />
                                </IconButton>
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
          </Show>
        </Show>
      </div>
    </Show>
  );
}

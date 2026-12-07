import { createUniqueId, For, Index, Show, type JSX } from "solid-js";
import type { ChatSessionSummary } from "../../chat/index.js";
import { cn } from "../cn.js";
import { IconMessage, IconPlus } from "../icons.js";
import { Button } from "../primitives/button.js";
import { EmptyState } from "../primitives/empty-state.js";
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

/** Lists Chat Sessions with a "New chat" action, loading skeletons and an empty state. */
export function ChatSessionList(props: ChatSessionListProps): JSX.Element {
  const idPrefix = createUniqueId();
  return (
    <div class={cn("flex min-h-0 flex-col gap-2", props.class)}>
      <div class="flex items-center justify-between gap-2 px-1">
        <Button variant="outline" size="sm" class="w-full justify-start gap-2" onClick={() => props.onNew()}>
          <IconPlus />
          New chat
        </Button>
      </div>
      <Show
        when={!props.loading}
        fallback={
          <div class="flex flex-col gap-2 px-1">
            <Index each={SKELETON_ROWS}>{() => <Skeleton data-slot="skeleton" class="h-12 w-full" />}</Index>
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
          <nav aria-label="Conversations" class="min-h-0 overflow-y-auto">
            <ul class="flex flex-col gap-1">
              <For each={props.sessions}>
                {(session, index) => {
                  const metaId = (): string => `${idPrefix}-meta-${index()}`;
                  const updated = (): ReturnType<typeof formatUpdatedAt> => formatUpdatedAt(session.updatedAt);
                  return (
                    <li>
                      <button
                        type="button"
                        aria-label={session.title}
                        aria-describedby={metaId()}
                        aria-current={session.id === props.activeId ? "true" : undefined}
                        onClick={() => props.onSelect(session.id)}
                        class={cn(
                          "flex w-full flex-col items-start gap-0.5 rounded-md px-3 py-2 text-left text-sm transition-colors",
                          "hover:bg-accent hover:text-accent-foreground",
                          "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                          "aria-[current=true]:bg-accent aria-[current=true]:text-accent-foreground",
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
                    </li>
                  );
                }}
              </For>
            </ul>
          </nav>
        </Show>
      </Show>
    </div>
  );
}

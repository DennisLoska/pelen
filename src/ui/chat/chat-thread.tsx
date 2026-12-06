import { children, createEffect, createSignal, For, Show, untrack, type JSX } from "solid-js";
import type { UiMessage } from "../../chat/index.js";
import { cn } from "../cn.js";
import { ChatMessage, type ChatMessageProps } from "./chat-message.js";

/** Props for {@link ChatThread}. */
export interface ChatThreadProps {
  messages: UiMessage[];
  /** Marks the log `aria-busy` while a reply streams so screen readers are not flooded per token. */
  streaming?: boolean;
  /** Forwarded to each {@link ChatMessage}. */
  onRetry?: (id: string) => void;
  /** Forwarded to each {@link ChatMessage}. */
  renderContent?: ChatMessageProps["renderContent"];
  /** Rendered when there are no messages. */
  emptyState?: JSX.Element;
  /** Additional classes merged onto the root element. */
  class?: string;
}

/** Distance from the bottom (px) within which the thread keeps following new content. */
const STICK_THRESHOLD = 32;

/** Tracks everything that can grow the last message while streaming. */
function trackLastMessage(messages: UiMessage[]): void {
  const last = messages[messages.length - 1];
  if (!last) {
    return;
  }
  void last.status;
  const lastPart = last.parts[last.parts.length - 1];
  if (lastPart?.type === "tool") {
    void lastPart.status;
    void lastPart.summary;
  } else if (lastPart) {
    void lastPart.text.length;
  }
}

/**
 * Scrollable, polite live log of chat messages that sticks to the bottom
 * while the user is there and offers a "Jump to latest" pill otherwise.
 */
export function ChatThread(props: ChatThreadProps): JSX.Element {
  const [stick, setStick] = createSignal(true);
  const emptyState = children(() => props.emptyState);
  let logEl: HTMLDivElement | undefined;

  const scrollToBottom = (): void => {
    if (logEl) {
      logEl.scrollTop = logEl.scrollHeight;
    }
  };

  const onScroll = (): void => {
    const el = logEl;
    if (!el) {
      return;
    }
    const distance = el.scrollHeight - el.scrollTop - el.clientHeight;
    setStick(distance <= STICK_THRESHOLD);
  };

  createEffect(() => {
    void props.messages.length;
    trackLastMessage(props.messages);
    if (untrack(stick)) {
      scrollToBottom();
    }
  });

  return (
    <div class={cn("relative flex min-h-0 flex-1 flex-col", props.class)}>
      <div
        ref={(el) => (logEl = el)}
        role="log"
        aria-live="polite"
        aria-relevant="additions"
        aria-busy={props.streaming ? "true" : undefined}
        onScroll={onScroll}
        class="flex-1 overflow-y-auto"
      >
        <Show
          when={props.messages.length > 0 || emptyState() == null}
          fallback={emptyState()}
        >
          <div class="flex flex-col gap-4 p-4">
            <For each={props.messages}>
              {(message) => (
                <ChatMessage
                  message={message}
                  {...(props.onRetry ? { onRetry: props.onRetry } : {})}
                  {...(props.renderContent ? { renderContent: props.renderContent } : {})}
                />
              )}
            </For>
          </div>
        </Show>
      </div>
      <Show when={!stick() && props.messages.length > 0}>
        <button
          type="button"
          onClick={() => {
            scrollToBottom();
            setStick(true);
          }}
          class="absolute bottom-3 left-1/2 -translate-x-1/2 rounded-full bg-secondary px-3 py-1 text-xs text-secondary-foreground shadow focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          Jump to latest
        </button>
      </Show>
    </div>
  );
}

import {
  children, createEffect, createMemo, createSignal, For, onCleanup, onMount, Show, untrack, type JSX,
} from "solid-js";
import type { UiMessage } from "../../chat/index.js";
import { cn } from "../cn.js";
import { usePelenUi } from "../i18n/index.js";
import { IconArrowDown, IconArrowUp } from "../icons.js";
import { ChatMessage, type ChatMessageProps } from "./chat-message.js";
import { ChatRendererScope, type ChatRendererProps } from "./chat-renderers.js";

/** Props for {@link ChatThread}. */
export interface ChatThreadProps extends ChatRendererProps {
  /** Conversation messages in chronological order. */
  messages: UiMessage[];
  /** Session ID passed to part renderers and used to reset message rows when switching sessions. @default undefined */
  sessionId?: string;
  /**
   * Receives trimmed, nonblank follow-up `text` from a renderer, even while streaming.
   * @default undefined - use the enclosing send handler, if any.
   */
  onSend?: (text: string) => void | Promise<void>;
  /** Marks the log `aria-busy` while a reply streams so screen readers are not flooded per token. */
  streaming?: boolean;
  /** Forwarded to each {@link ChatMessage}. */
  onRetry?: (id: string) => void;
  /** Forwarded to each {@link ChatMessage}. */
  renderContent?: ChatMessageProps["renderContent"];
  /** Forwarded to each {@link ChatMessage} to show raw tool call pills inline. @default false */
  showToolDetails?: boolean;
  /** Live activity label forwarded to the currently streaming assistant {@link ChatMessage}. */
  activityLabel?: string;
  /** Rendered when there are no messages. */
  emptyState?: JSX.Element;
  /** Additional classes merged onto the root element. */
  class?: string;
}

/** Distance from the bottom (px) within which the thread keeps following new content. */
const STICK_THRESHOLD = 32;
/** Top padding (px) preserved above an anchored user prompt or answer start (matches `p-4`). */
const ANCHOR_TOP_OFFSET = 16;
/** Tolerance (px) for considering the start of an answer visible inside the scroll viewport. */
const ANSWER_VISIBLE_TOLERANCE = 24;
/** Duration (ms) for which a newly completed assistant message carries the completion cue highlight. */
const COMPLETION_CUE_MS = 1400;

type FollowMode = "bottom" | "pinned-bottom" | "anchor" | "manual";
type AnswerDirection = "above" | "below";

interface CompletedAnswerCue {
  readonly id: string;
  readonly direction: AnswerDirection;
}

interface MessageRecord {
  readonly message: () => UiMessage;
  readonly setMessage: (message: UiMessage) => void;
}

/** Computes `el`'s top coordinate in `log`'s scrollable content space. */
function elementTopInLog(el: HTMLElement, log: HTMLElement): number {
  const elRect = el.getBoundingClientRect();
  const logRect = log.getBoundingClientRect();
  if (
    elRect.top === 0 &&
    elRect.height === 0 &&
    logRect.top === 0 &&
    logRect.height === 0 &&
    el.offsetTop !== 0
  ) {
    return el.offsetTop;
  }
  return elRect.top - logRect.top + log.scrollTop;
}

/** Reports whether the top of `answerEl` is currently visible inside `log`, or scrolled above/below. */
function getAnswerStartVisibility(
  answerEl: HTMLElement,
  log: HTMLElement,
): "visible" | AnswerDirection {
  const top = elementTopInLog(answerEl, log);
  const viewTop = log.scrollTop;
  const viewBottom = log.scrollTop + log.clientHeight;
  if (top < viewTop - ANSWER_VISIBLE_TOLERANCE) {
    return "above";
  }
  if (top > viewBottom - ANSWER_VISIBLE_TOLERANCE) {
    return "below";
  }
  return "visible";
}

/** Tracks everything in any message that can change the thread's height. */
function trackMessages(messages: UiMessage[]): void {
  for (const message of messages) {
    void message.status;
    void message.error;
    void message.usage;
    for (const part of message.parts) {
      if (part.type === "tool") {
        void part.status;
        void part.summary;
        void part.activityLabel;
      } else if (part.type === "media") {
        void part.url;
      } else if (part.type === "custom") {
        void part.data;
      } else {
        void part.text.length;
      }
    }
  }
}

/**
 * Renders a scrollable, polite live log of chat messages that anchors to the active turn
 * once the user's message reaches the top of the viewport, never moves the viewport when
 * the user has scrolled away, cues completed answers, and offers a centered jump pill.
 *
 * Messages inherit the thread's {@link ChatRendererProps}, including opt-in `showUsage`
 * (default `false`). Within one session, a stable message ID preserves the row across
 * updates. Renderer state also depends on the segment and renderer function keeping their
 * identities. Changing the session ID resets the rows.
 *
 * @example
 * ```tsx
 * import { ChatThread, createPelenChat } from "@pelen/kit/ui";
 * import type { ChatTransport } from "@pelen/kit/chat";
 *
 * declare const transport: ChatTransport;
 *
 * function Conversation() {
 *   const chat = createPelenChat({ transport });
 *   return (
 *     <ChatThread
 *       messages={chat.messages()}
 *       sessionId={chat.sessionId() ?? undefined}
 *       renderers={{ "app.status": part => <span>{String(part.data)}</span> }}
 *       streaming={chat.status() === "streaming"}
 *       onRetry={(id) => void chat.retry(id)}
 *       emptyState={<p>Ask anything.</p>}
 *     />
 *   );
 * }
 * ```
 */
export function ChatThread(props: ChatThreadProps): JSX.Element {
  const ui = usePelenUi();
  const [followMode, setFollowMode] = createSignal<FollowMode>("bottom");
  const [isNearBottom, setIsNearBottom] = createSignal(true);
  const [justCompletedId, setJustCompletedId] = createSignal<string | undefined>(undefined);
  const [completedAnswerCue, setCompletedAnswerCue] = createSignal<CompletedAnswerCue | undefined>(undefined);
  const emptyState = children(() => props.emptyState);
  let logEl: HTMLDivElement | undefined;
  let contentEl: HTMLDivElement | undefined;
  const messageEls = new Map<string, HTMLElement>();

  let anchorMessageId: string | undefined;
  let lastUserMessageId: string | undefined;
  let effectSessionId: string | undefined;
  let hasInitializedMessages = false;
  const streamingIds = new Set<string>();

  let programmaticScrollTop: number | undefined;
  let programmaticClearId: ReturnType<typeof setTimeout> | undefined;
  let completionCueTimer: ReturnType<typeof setTimeout> | undefined;
  let lastObservedMaxScroll = 0;

  const clearProgrammaticScroll = (): void => {
    programmaticScrollTop = undefined;
    if (programmaticClearId !== undefined) {
      clearTimeout(programmaticClearId);
      programmaticClearId = undefined;
    }
  };

  const markProgrammaticScroll = (expected: number): void => {
    programmaticScrollTop = expected;
    if (programmaticClearId !== undefined) {
      clearTimeout(programmaticClearId);
    }
    programmaticClearId = setTimeout(() => {
      programmaticScrollTop = undefined;
      programmaticClearId = undefined;
    }, 100);
  };

  const clearCompletionTimer = (): void => {
    if (completionCueTimer !== undefined) {
      clearTimeout(completionCueTimer);
      completionCueTimer = undefined;
    }
  };

  onCleanup(() => {
    clearProgrammaticScroll();
    clearCompletionTimer();
  });

  let records = new Map<string, MessageRecord>();
  let previousSessionId: string | undefined;
  const orderedRecords = createMemo(() => {
    const sessionId = props.sessionId;
    if (sessionId !== previousSessionId) {
      records.clear();
      previousSessionId = sessionId;
    }
    const next = new Map<string, MessageRecord>();
    // Keep each row's Solid owner when the reducer replaces its message.
    const ordered = props.messages.map((message): MessageRecord => {
      const key = `${sessionId ?? ""}:${message.id}`;
      let record = records.get(key);
      if (record === undefined) {
        const [getMessage, setMessage] = createSignal(message);
        record = { message: getMessage, setMessage };
      } else {
        record.setMessage(message);
      }
      next.set(key, record);
      return record;
    });
    records = next;
    return ordered;
  });

  const sendFromRenderer = async (text: string): Promise<boolean> => {
    const send = props.onSend;
    if (send === undefined) return false;
    await send(text);
    return true;
  };

  const isStreaming = (): boolean =>
    Boolean(props.streaming) ||
    props.messages.some((message) => message.role === "assistant" && message.status === "streaming");

  const updateObservedMaxScroll = (maxScroll: number): void => {
    if (
      logEl &&
      maxScroll < lastObservedMaxScroll - 0.5 &&
      Math.abs(logEl.scrollTop - maxScroll) <= 2
    ) {
      markProgrammaticScroll(logEl.scrollTop);
    }
    lastObservedMaxScroll = maxScroll;
  };

  const syncScrollMetrics = (): void => {
    if (!logEl) {
      return;
    }
    const maxScroll = Math.max(0, logEl.scrollHeight - logEl.clientHeight);
    updateObservedMaxScroll(maxScroll);
    const distance = logEl.scrollHeight - logEl.scrollTop - logEl.clientHeight;
    setIsNearBottom(distance <= STICK_THRESHOLD);
  };

  const scrollToBottom = (): void => {
    if (!logEl) {
      return;
    }
    const target = logEl.scrollHeight;
    const maxScroll = Math.max(0, logEl.scrollHeight - logEl.clientHeight);
    updateObservedMaxScroll(maxScroll);
    const expected = Math.min(target, maxScroll);
    if (Math.abs(logEl.scrollTop - expected) > 0.5) {
      markProgrammaticScroll(expected);
    }
    logEl.scrollTop = target;
    setIsNearBottom(true);
  };

  const scrollToPosition = (target: number): void => {
    if (!logEl) {
      return;
    }
    const maxScroll = Math.max(0, logEl.scrollHeight - logEl.clientHeight);
    updateObservedMaxScroll(maxScroll);
    const clamped = Math.max(0, Math.min(target, maxScroll));
    if (Math.abs(logEl.scrollTop - clamped) > 0.5) {
      markProgrammaticScroll(clamped);
      logEl.scrollTop = clamped;
    }
    const distance = logEl.scrollHeight - logEl.scrollTop - logEl.clientHeight;
    setIsNearBottom(distance <= STICK_THRESHOLD);
  };

  const applyFollowScroll = (): void => {
    if (!logEl) {
      return;
    }
    const mode = untrack(followMode);
    if (mode === "manual") {
      syncScrollMetrics();
      return;
    }
    if (mode === "anchor" && anchorMessageId !== undefined) {
      const anchorEl = messageEls.get(anchorMessageId);
      if (anchorEl) {
        const anchorTarget = Math.max(0, elementTopInLog(anchorEl, logEl) - ANCHOR_TOP_OFFSET);
        const maxScroll = Math.max(0, logEl.scrollHeight - logEl.clientHeight);
        const target = Math.min(maxScroll, anchorTarget);
        if (logEl.scrollTop < target - 0.5) {
          scrollToPosition(target);
        } else {
          syncScrollMetrics();
        }
        return;
      }
    }
    scrollToBottom();
  };

  const refreshCompletedCueVisibility = (): void => {
    const cue = untrack(completedAnswerCue);
    if (!cue || !logEl) {
      return;
    }
    const answerEl = messageEls.get(cue.id);
    if (!answerEl) {
      setCompletedAnswerCue(undefined);
      return;
    }
    const visibility = getAnswerStartVisibility(answerEl, logEl);
    if (visibility === "visible") {
      setCompletedAnswerCue(undefined);
    } else if (visibility !== cue.direction) {
      setCompletedAnswerCue({ id: cue.id, direction: visibility });
    }
  };

  const triggerCompletionCue = (messageId: string): void => {
    setJustCompletedId(messageId);
    clearCompletionTimer();
    completionCueTimer = setTimeout(() => {
      completionCueTimer = undefined;
      if (untrack(justCompletedId) === messageId) {
        setJustCompletedId(undefined);
      }
    }, COMPLETION_CUE_MS);

    if (!logEl) {
      return;
    }
    const answerEl = messageEls.get(messageId);
    if (!answerEl) {
      return;
    }
    const visibility = getAnswerStartVisibility(answerEl, logEl);
    if (visibility === "visible") {
      setCompletedAnswerCue(undefined);
    } else {
      setCompletedAnswerCue({ id: messageId, direction: visibility });
    }
  };

  const onScroll = (): void => {
    const el = logEl;
    if (!el) {
      return;
    }
    const maxScroll = Math.max(0, el.scrollHeight - el.clientHeight);
    const distance = el.scrollHeight - el.scrollTop - el.clientHeight;
    const nearBottom = distance <= STICK_THRESHOLD;
    const isProgrammatic =
      programmaticScrollTop !== undefined &&
      Math.abs(el.scrollTop - programmaticScrollTop) <= 2;
    const isLayoutClamp =
      maxScroll < lastObservedMaxScroll - 0.5 && Math.abs(el.scrollTop - maxScroll) <= 2;
    lastObservedMaxScroll = maxScroll;

    if (isLayoutClamp) {
      markProgrammaticScroll(el.scrollTop);
      setIsNearBottom(nearBottom);
      refreshCompletedCueVisibility();
      return;
    }
    if (isProgrammatic) {
      clearProgrammaticScroll();
      setIsNearBottom(nearBottom);
      refreshCompletedCueVisibility();
      return;
    }
    clearProgrammaticScroll();
    setIsNearBottom(nearBottom);
    if (isStreaming()) {
      setFollowMode("manual");
    } else {
      setFollowMode(nearBottom ? "bottom" : "manual");
    }
    refreshCompletedCueVisibility();
  };

  createEffect(() => {
    const sessionId = props.sessionId;
    const messages = props.messages;
    void messages.length;
    trackMessages(messages);

    if (sessionId !== effectSessionId) {
      const isAdoptingFirstSession =
        effectSessionId === undefined &&
        sessionId !== undefined &&
        lastUserMessageId !== undefined &&
        messages.some((message) => message.id === lastUserMessageId);
      effectSessionId = sessionId;
      if (!isAdoptingFirstSession) {
        hasInitializedMessages = false;
        lastUserMessageId = undefined;
        anchorMessageId = undefined;
        streamingIds.clear();
        clearCompletionTimer();
        setJustCompletedId(undefined);
        setCompletedAnswerCue(undefined);
        setFollowMode("bottom");
        setIsNearBottom(true);
      }
    }

    let latestUser: UiMessage | undefined;
    for (let i = messages.length - 1; i >= 0; i -= 1) {
      const candidate = messages[i];
      if (candidate?.role === "user") {
        latestUser = candidate;
        break;
      }
    }

    const streamingActive =
      messages.some((message) => message.role === "assistant" && message.status === "streaming") ||
      untrack(() => Boolean(props.streaming));
    const isNewlySentPrompt =
      hasInitializedMessages &&
      latestUser !== undefined &&
      latestUser.id !== lastUserMessageId &&
      (streamingActive || messages[messages.length - 1]?.id === latestUser.id);
    if (isNewlySentPrompt && latestUser !== undefined) {
      anchorMessageId = latestUser.id;
      setFollowMode("anchor");
      clearCompletionTimer();
      setJustCompletedId(undefined);
      setCompletedAnswerCue(undefined);
    }
    lastUserMessageId = latestUser?.id;
    hasInitializedMessages = true;

    let hasStreamingAssistant = false;
    for (const message of messages) {
      if (message.role !== "assistant") {
        continue;
      }
      if (message.status === "streaming") {
        hasStreamingAssistant = true;
        streamingIds.add(message.id);
        const mode = untrack(followMode);
        if (
          mode === "bottom" ||
          (mode === "anchor" &&
            (anchorMessageId === undefined ||
              !messages.some((candidate) => candidate.id === anchorMessageId)))
        ) {
          anchorMessageId = latestUser?.id ?? message.id;
          setFollowMode("anchor");
        }
      } else if (message.status === "done" && streamingIds.has(message.id)) {
        streamingIds.delete(message.id);
        triggerCompletionCue(message.id);
      } else if (streamingIds.has(message.id)) {
        streamingIds.delete(message.id);
      }
    }

    if (
      !hasStreamingAssistant &&
      !untrack(() => Boolean(props.streaming)) &&
      untrack(followMode) === "pinned-bottom"
    ) {
      setFollowMode("bottom");
    }

    applyFollowScroll();
  });

  createEffect(() => {
    if (
      !props.streaming &&
      !untrack(() =>
        props.messages.some(
          (message) => message.role === "assistant" && message.status === "streaming",
        ),
      ) &&
      untrack(followMode) === "pinned-bottom"
    ) {
      setFollowMode("bottom");
    }
  });

  // Layout growth that no message field reflects (expanded tool details,
  // images, fonts, or viewport resizes) respects the active follow mode and anchor clamp.
  onMount(() => {
    if (typeof ResizeObserver !== "function" || !contentEl) {
      return;
    }
    const observer = new ResizeObserver(() => {
      applyFollowScroll();
      refreshCompletedCueVisibility();
    });
    observer.observe(contentEl);
    onCleanup(() => observer.disconnect());
  });

  const jumpToCompletedAnswer = (cue: CompletedAnswerCue): void => {
    if (logEl) {
      const answerEl = messageEls.get(cue.id);
      if (answerEl) {
        const target = Math.max(0, elementTopInLog(answerEl, logEl) - ANCHOR_TOP_OFFSET);
        scrollToPosition(target);
      }
    }
    anchorMessageId = cue.id;
    setFollowMode("anchor");
    setCompletedAnswerCue(undefined);
  };

  const showJumpToLatest = (): boolean =>
    completedAnswerCue() === undefined &&
    followMode() === "manual" &&
    !isNearBottom() &&
    props.messages.length > 0;

  return (
    <div class={cn("relative flex min-h-0 flex-1 flex-col", props.class)}>
      <div
        ref={(el) => (logEl = el)}
        role="log"
        aria-live="polite"
        aria-relevant="additions"
        aria-busy={props.streaming ? "true" : undefined}
        onScroll={onScroll}
        class="relative flex-1 overflow-y-auto"
      >
        <div ref={(el) => (contentEl = el)}>
          <Show
            when={props.messages.length > 0 || emptyState() == null}
            fallback={emptyState()}
          >
            <ChatRendererScope options={props} send={props.onSend === undefined ? undefined : sendFromRenderer}>
              <div class="flex flex-col gap-4 p-4">
                <For each={orderedRecords()}>
                  {({ message }) => {
                    const id = untrack(() => message().id);
                    const registerRow = (el: HTMLDivElement): void => {
                      messageEls.set(id, el);
                      onCleanup(() => {
                        if (messageEls.get(id) === el) {
                          messageEls.delete(id);
                        }
                      });
                    };
                    return (
                      <div
                        ref={registerRow}
                        data-message-id={message().id}
                        data-answer-complete={justCompletedId() === message().id ? "true" : undefined}
                        class={cn(
                          "rounded-lg",
                          justCompletedId() === message().id &&
                            "animate-[pelen-answer-done_1200ms_var(--ease-out-expo)] motion-reduce:animate-none",
                        )}
                      >
                        <ChatMessage
                          message={message()}
                          sessionId={props.sessionId}
                          {...(props.onRetry ? { onRetry: props.onRetry } : {})}
                          {...(props.renderContent ? { renderContent: props.renderContent } : {})}
                          {...(props.showToolDetails !== undefined ? { showToolDetails: props.showToolDetails } : {})}
                          {...(message().role === "assistant" && message().status === "streaming" && props.activityLabel !== undefined
                            ? { activityLabel: props.activityLabel }
                            : {})}
                        />
                      </div>
                    );
                  }}
                </For>
              </div>
            </ChatRendererScope>
          </Show>
        </div>
      </div>
      <Show when={completedAnswerCue()}>
        {(cue) => (
          <button
            type="button"
            data-answer-cue="true"
            onClick={() => jumpToCompletedAnswer(cue())}
            class="absolute bottom-3 left-1/2 inline-flex -translate-x-1/2 cursor-pointer items-center gap-1.5 rounded-full border border-primary/30 bg-secondary px-3 py-1 text-xs font-medium text-secondary-foreground shadow-md transition-colors hover:bg-secondary/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring animate-[pelen-slide-in-bottom_200ms_var(--ease-out-expo)] motion-reduce:animate-none"
          >
            <span class="relative flex size-2 shrink-0" aria-hidden="true">
              <span class="absolute inline-flex h-full w-full rounded-full bg-primary/60 animate-[pelen-pulse-ring_1.4s_cubic-bezier(0,0,0.2,1)_2] motion-reduce:animate-none" />
              <span class="relative inline-flex size-2 rounded-full bg-primary" />
            </span>
            <Show when={cue().direction === "above"} fallback={<IconArrowDown size={14} />}>
              <IconArrowUp size={14} />
            </Show>
            <span>{ui.messages().chat.jumpToAnswer}</span>
          </button>
        )}
      </Show>
      <Show when={showJumpToLatest()}>
        <button
          type="button"
          onClick={() => {
            scrollToBottom();
            setFollowMode(isStreaming() ? "pinned-bottom" : "bottom");
            setIsNearBottom(true);
          }}
          class="absolute bottom-3 left-1/2 inline-flex -translate-x-1/2 cursor-pointer items-center gap-1.5 rounded-full bg-secondary px-3 py-1 text-xs text-secondary-foreground shadow transition-colors hover:bg-secondary/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <IconArrowDown size={14} />
          <span>{ui.messages().chat.jumpToLatest}</span>
        </button>
      </Show>
    </div>
  );
}

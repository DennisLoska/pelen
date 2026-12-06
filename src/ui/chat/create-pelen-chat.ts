import { getOwner, onCleanup, type Accessor } from "solid-js";
import { createStore, reconcile, unwrap } from "solid-js/store";
import {
  initialChatState,
  messageText,
  reduceChat,
  streamChat,
  type ChatAction,
  type ChatAttachmentRef,
  type ChatErrorCode,
  type ChatEvent,
  type ChatRequest,
  type ChatState,
  type ChatTransport,
  type UiMessage,
} from "../../chat/index.js";

/** Options for {@link createPelenChat}. */
export interface CreatePelenChatOptions {
  /** Chat Transport used to stream assistant replies (e.g. `sseTransport` or `scriptedTransport`). */
  transport: ChatTransport;
  /** Chat Session to continue; adopted from the first `session` event when omitted. */
  sessionId?: string;
  /** Messages to seed the conversation with. */
  initialMessages?: UiMessage[];
  /** Called with the session id every time the server announces a `session` event. */
  onSession?: (id: string) => void;
  /** Called for every `error` Chat Event (including synthesized stream failures). */
  onError?: (e: { code: ChatErrorCode; message: string; retryable: boolean }) => void;
  /** Generates client-side message ids. @default crypto.randomUUID (with a counter fallback) */
  idFactory?: () => string;
}

/** Reactive chat controller returned by {@link createPelenChat}. */
export interface PelenChat {
  /** Current conversation messages (reactive). */
  messages: () => UiMessage[];
  /** `"idle"`, `"streaming"`, or `"error"`. */
  status: Accessor<ChatState["status"]>;
  /** Latest human-readable status label from `status` events while streaming. */
  statusLabel: Accessor<string | undefined>;
  /** Active Chat Session id, if any. */
  sessionId: Accessor<string | undefined>;
  /** Sends a user message and streams the reply. Ignored while a reply is streaming. */
  send(text: string, attachments?: ChatAttachmentRef[]): Promise<void>;
  /** Aborts the in-flight reply and marks it `"aborted"`. */
  stop(): void;
  /**
   * Regenerates the latest assistant turn by re-sending the most recent user
   * message with `regenerate: true`, without duplicating it. When `messageId`
   * is omitted, targets the latest assistant reply after the last user message;
   * when provided, must match the latest user message or a reply after it
   * (unknown or historical ids are a no-op so client and server history stay
   * aligned).
   */
  retry(messageId?: string): Promise<void>;
  /** Aborts any in-flight reply and clears messages and the session. */
  reset(): void;
  /** Aborts any in-flight reply and replaces the session and messages. */
  loadSession(id: string, messages: UiMessage[]): void;
}

let fallbackIdCounter = 0;

/** Index of the last message before `end` matching `predicate`, or -1. */
function lastIndexWhere(
  messages: readonly UiMessage[],
  end: number,
  predicate: (m: UiMessage) => boolean,
): number {
  for (let i = end - 1; i >= 0; i -= 1) {
    const m = messages[i];
    if (m && predicate(m)) {
      return i;
    }
  }
  return -1;
}

function defaultIdFactory(): string {
  const cryptoRef = (globalThis as { crypto?: { randomUUID?: () => string } }).crypto;
  if (cryptoRef?.randomUUID) {
    return cryptoRef.randomUUID();
  }
  fallbackIdCounter += 1;
  return `msg-${Date.now().toString(36)}-${fallbackIdCounter.toString(36)}`;
}

/**
 * Creates a reactive chat controller backed by a Solid store and the pure
 * `reduceChat` reducer from `pelen/chat`. Must be called inside a reactive
 * owner (component or `createRoot`) for disposal to abort in-flight streams.
 */
export function createPelenChat(opts: CreatePelenChatOptions): PelenChat {
  const idFactory = opts.idFactory ?? defaultIdFactory;
  const [state, setState] = createStore<ChatState>(
    initialChatState({
      ...(opts.sessionId !== undefined ? { sessionId: opts.sessionId } : {}),
      ...(opts.initialMessages !== undefined ? { messages: opts.initialMessages } : {}),
    }),
  );

  // Every run gets a generation token; bumping `generation` invalidates any
  // older stream so its late events can never overwrite newer state.
  let generation = 0;
  let active: AbortController | undefined;

  const dispatch = (input: ChatEvent | ChatAction): void => {
    setState(reconcile(reduceChat(unwrap(state), input)));
  };

  const invalidate = (): void => {
    generation += 1;
    const controller = active;
    active = undefined;
    controller?.abort();
  };

  const isBusy = (): boolean => active !== undefined || state.status === "streaming";

  const run = async (req: ChatRequest): Promise<void> => {
    const runId = ++generation;
    const controller = new AbortController();
    active = controller;
    const { signal } = controller;
    const aborted = new Promise<null>((resolve) => {
      signal.addEventListener("abort", () => resolve(null), { once: true });
    });
    const iterator = streamChat(req, { transport: opts.transport, signal })[Symbol.asyncIterator]();
    try {
      for (;;) {
        // Race against abort so stop()/reset()/disposal settle `send()` promptly
        // even when a transport ignores the abort signal.
        const next = iterator.next();
        next.catch(() => undefined);
        const result = await Promise.race([next, aborted]);
        if (result === null || result.done || runId !== generation) {
          break;
        }
        const event = result.value;
        dispatch(event);
        if (event.type === "session") {
          opts.onSession?.(event.sessionId);
        } else if (event.type === "error") {
          opts.onError?.({ code: event.code, message: event.message, retryable: event.retryable });
        }
      }
    } finally {
      if (runId === generation) {
        active = undefined;
        // A throwing callback ended the loop before a terminal event: never
        // leave the controller stuck in "streaming".
        if (state.status === "streaming") {
          dispatch({ type: "abort" });
        }
      } else {
        // Detach from a superseded stream without awaiting a possibly hung transport.
        void iterator.return?.(undefined).catch(() => undefined);
      }
    }
  };

  const send = async (text: string, attachments?: ChatAttachmentRef[]): Promise<void> => {
    if (isBusy()) {
      return;
    }
    if (text.trim().length === 0 && (attachments === undefined || attachments.length === 0)) {
      return;
    }
    const id = idFactory();
    dispatch({
      type: "user_message",
      id,
      content: text,
      ...(attachments !== undefined ? { attachments } : {}),
    });
    await run({
      ...(state.sessionId !== undefined ? { sessionId: state.sessionId } : {}),
      message: { content: text, ...(attachments !== undefined ? { attachments } : {}) },
      clientMessageId: id,
    });
  };

  const stop = (): void => {
    if (!isBusy()) {
      return;
    }
    invalidate();
    dispatch({ type: "abort" });
    // Stopped before the first assistant event arrived: record an empty
    // aborted reply so the turn is visibly stopped and can be retried.
    const last = state.messages[state.messages.length - 1];
    if (last?.role === "user") {
      setState("messages", state.messages.length, {
        id: idFactory(),
        role: "assistant",
        parts: [],
        status: "aborted",
        createdAt: Date.now(),
      });
    }
  };

  const retry = async (messageId?: string): Promise<void> => {
    if (isBusy()) {
      return;
    }
    const messages = state.messages;
    const lastUserIndex = lastIndexWhere(messages, messages.length, (m) => m.role === "user");
    const userMsg = messages[lastUserIndex];
    if (!userMsg) {
      return;
    }
    if (messageId === undefined) {
      const assistantIndex = lastIndexWhere(messages, messages.length, (m) => m.role === "assistant");
      if (assistantIndex <= lastUserIndex) {
        return;
      }
    } else {
      const targetIndex = messages.findIndex((m) => m.id === messageId);
      if (targetIndex === -1 || targetIndex < lastUserIndex) {
        return;
      }
    }
    const content = messageText(userMsg);
    const attachments = userMsg.attachments ? unwrap(userMsg.attachments).map((a) => ({ ...a })) : undefined;
    const clientMessageId = userMsg.id;
    const firstRemoved = messages[lastUserIndex + 1];
    if (firstRemoved) {
      dispatch({ type: "truncate_from", messageId: firstRemoved.id });
    }
    setState("status", "streaming");
    await run({
      ...(state.sessionId !== undefined ? { sessionId: state.sessionId } : {}),
      message: { content, ...(attachments !== undefined ? { attachments } : {}) },
      regenerate: true,
      clientMessageId,
    });
  };

  const reset = (): void => {
    invalidate();
    dispatch({ type: "reset" });
  };

  const loadSession = (id: string, messages: UiMessage[]): void => {
    invalidate();
    dispatch({ type: "load", sessionId: id, messages });
  };

  if (getOwner()) {
    onCleanup(invalidate);
  }

  return {
    messages: () => state.messages,
    status: () => state.status,
    statusLabel: () => state.statusLabel,
    sessionId: () => state.sessionId,
    send,
    stop,
    retry,
    reset,
    loadSession,
  };
}

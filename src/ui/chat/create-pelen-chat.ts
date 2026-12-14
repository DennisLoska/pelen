import { getOwner, onCleanup, type Accessor } from "solid-js";
import { createStore, reconcile, unwrap } from "solid-js/store";
import {
  initialChatState,
  messageText,
  reduceChat,
  sseTransport,
  streamChat,
  type ChatAction,
  type ChatAttachmentRef,
  type ChatErrorCode,
  type ChatEvent,
  type ChatRequest,
  type ChatState,
  type ChatTransport,
  type ChatUsage,
  type UiMessage,
} from "../../chat/index.js";
import { usePelenApi } from "../api/pelen-api.js";
import {
  createChatUploads,
  type ChatUploadOptions,
  type ChatUploads,
  type InternalChatUploads,
} from "./chat-uploads.js";

export type { ChatUploadOptions, ChatUploads };

/** Options for {@link createPelenChat}. */
export interface CreatePelenChatOptions {
  /**
   * Chat Transport used to stream assistant replies (e.g. `sseTransport` or `scriptedTransport`).
   * Takes precedence over `apiBase` and the Pelen API Context.
   * @default undefined — creates an SSE transport for the resolved API Base.
   */
  transport?: ChatTransport;
  /**
   * API Base for the default `sseTransport` (ignored for chat streaming when `transport` is given)
   * and for managed uploads when `uploads.apiBase` is omitted.
   * @default undefined — uses the nearest {@link PelenApiProvider} or `"/api"`.
   */
  apiBase?: string;
  /**
   * Enables a managed draft attachment upload controller (`chat.uploads`). Pass `true` for
   * defaults or a {@link ChatUploadOptions} object to customize limits, endpoint, or handlers.
   * @default undefined — managed uploads are disabled and `chat.uploads` is `undefined`.
   */
  uploads?: true | ChatUploadOptions;
  /**
   * Chat Session to continue; adopted from the first `session` event when omitted.
   * @default undefined — the server assigns a Chat Session on the first send.
   */
  sessionId?: string;
  /**
   * Messages to seed the conversation with.
   * @default undefined — the conversation starts empty.
   */
  initialMessages?: UiMessage[];
  /** Called with the session id every time the server announces a `session` event. */
  onSession?: (id: string) => void;
  /** Called for every `error` Chat Event (including synthesized stream failures). */
  onError?: (e: { code: ChatErrorCode; message: string; retryable: boolean }) => void;
  /** Generates client-side message ids. @default crypto.randomUUID — falls back to a counter-based id when unavailable. */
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
  /** Latest human-readable activity label from `status` or `tool_call` events while streaming. */
  activityLabel?: Accessor<string | undefined>;
  /** Active Chat Session id, if any. */
  sessionId: Accessor<string | undefined>;
  /** Aggregated token usage and estimated cost across completed assistant messages in this Chat Session, if any. */
  sessionUsage?: Accessor<ChatUsage | undefined>;
  /** Managed draft upload controller, present only when `uploads` is enabled in {@link CreatePelenChatOptions}. */
  uploads?: ChatUploads;
  /** Sends a user message and streams the reply. Ignored while a reply is streaming. */
  send(text: string, attachments?: ChatAttachmentRef[]): Promise<void>;
  /** Aborts the in-flight reply and marks it `"aborted"`. */
  stop(): void;
  /**
   * Regenerates the latest assistant turn by re-sending the most recent user
   * message without duplicating it: with `regenerate: true` once the server
   * acknowledged that turn (via a `session` event or loaded history), or as a
   * plain resubmission when the turn failed before acknowledgement. When `messageId`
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

// Inspect the descriptor without evaluating a getter that may depend on browser APIs.
function hasTransportGetter(options: object): boolean {
  let current: object | null = options;
  while (current !== null && current !== Object.prototype) {
    const descriptor = Object.getOwnPropertyDescriptor(current, "transport");
    if (descriptor !== undefined) return typeof descriptor.get === "function";
    current = Object.getPrototypeOf(current) as object | null;
  }
  return false;
}

/**
 * Creates a reactive chat controller backed by a Solid store and the pure
 * `reduceChat` reducer from `@pelen/kit/chat`. Must be called inside a reactive
 * owner (component or `createRoot`) for disposal to abort in-flight streams.
 *
 * Without a `transport`, it streams over `sseTransport` to the API Base from
 * `opts.apiBase`, else the nearest `PelenApiProvider` (Pelen API Context), else `"/api"`.
 * The context and API Base are read once at creation; `opts.transport` is read on every
 * `send()`/`retry()`, so a getter-backed transport can switch between runs.
 *
 * @param opts - {@link CreatePelenChatOptions}.
 * @returns A {@link PelenChat} exposing reactive messages, status and `sessionUsage` plus `send`, `stop`, `retry`, `reset` and `loadSession`.
 * @remarks Throws a `TypeError` when the resolved API Base contains `?` or `#` (default transport only).
 * Isomorphic: works with any Chat Transport, such as `sseTransport` against a Chat Handler
 * or `scriptedTransport` for server-free previews.
 * @example
 * ```tsx
 * import { createPelenChat, PelenApiProvider } from "@pelen/kit/ui";
 *
 * const Chat = () => {
 *   const chat = createPelenChat(); // POSTs to "/v1/chat" below the provider
 *   return <button onClick={() => void chat.send("Hello")}>Send</button>;
 * };
 * const App = () => (
 *   <PelenApiProvider apiBase="/v1">
 *     <Chat />
 *   </PelenApiProvider>
 * );
 * ```
 * @example
 * ```tsx
 * import { ChatPanel, createPelenChat } from "@pelen/kit/ui";
 * import { sseTransport } from "@pelen/kit/chat";
 *
 * export function Assistant() {
 *   const chat = createPelenChat({
 *     transport: sseTransport({ url: "https://example.com/api/chat" }),
 *     onSession: (id) => console.log("Chat Session", id),
 *     onError: (error) => console.warn(error.code, error.message),
 *   });
 *   return <ChatPanel chat={chat} title="Assistant" />;
 * }
 * ```
 */
export function createPelenChat(opts: CreatePelenChatOptions = {}): PelenChat {
  // Only the default transport needs the Pelen API Context, which is readable at creation only.
  // `opts.transport` itself is read per run, as before API Base defaults existed.
  const fallbackApiBase = opts.apiBase ?? usePelenApi()?.apiBase ?? "/api";
  let fallbackTransport: ChatTransport | undefined;
  const defaultTransport = (): ChatTransport =>
    (fallbackTransport ??= sseTransport({ apiBase: fallbackApiBase }));
  if (!hasTransportGetter(opts) && opts.transport === undefined) {
    // Validate the API Base eagerly so a bad base throws at creation, not on first send.
    defaultTransport();
  }
  const internalUploads: InternalChatUploads | undefined =
    opts.uploads === undefined
      ? undefined
      : createChatUploads(
          opts.uploads === true ? {} : opts.uploads,
          (opts.uploads === true ? undefined : opts.uploads.apiBase) ?? fallbackApiBase,
        );
  const publicUploads: ChatUploads | undefined =
    internalUploads === undefined
      ? undefined
      : {
          attachments: internalUploads.attachments,
          canSend: internalUploads.canSend,
          accept: internalUploads.accept,
          add: internalUploads.add,
          remove: internalUploads.remove,
          retry: internalUploads.retry,
          clear: internalUploads.clear,
          readyRefs: internalUploads.readyRefs,
        };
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

  // User turns the server has acknowledged (a `session` event arrived for
  // them, or they came from a persisted session). Only those may be
  // regenerated; an unacknowledged turn is resubmitted instead.
  const acknowledgedTurns = new Set<string>();
  const acknowledgeHistory = (sessionId: string | undefined, messages: readonly UiMessage[]): void => {
    acknowledgedTurns.clear();
    if (sessionId === undefined) {
      return;
    }
    for (const m of messages) {
      if (m.role === "user") {
        acknowledgedTurns.add(m.id);
      }
    }
  };
  acknowledgeHistory(opts.sessionId, opts.initialMessages ?? []);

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

  const run = async (req: ChatRequest, turnId: string): Promise<void> => {
    const runId = ++generation;
    const controller = new AbortController();
    active = controller;
    const { signal } = controller;

    // Resolves with the next event, or `null` once aborted, so stop()/reset()/
    // disposal settle `send()` promptly even when a transport ignores the
    // signal. The abort listener lives only for one step: O(1) memory however
    // long the stream runs.
    const nextOrAbort = (iterator: AsyncIterator<ChatEvent>): Promise<IteratorResult<ChatEvent> | null> =>
      new Promise((resolve, reject) => {
        if (signal.aborted) {
          resolve(null);
          return;
        }
        const onAbort = (): void => resolve(null);
        signal.addEventListener("abort", onAbort, { once: true });
        iterator.next().then(
          (result) => {
            signal.removeEventListener("abort", onAbort);
            resolve(result);
          },
          (error: unknown) => {
            signal.removeEventListener("abort", onAbort);
            reject(error);
          },
        );
      });

    let iterator: AsyncIterator<ChatEvent> | undefined;
    let finished = false;
    try {
      const transport = opts.transport ?? defaultTransport();
      iterator = streamChat(req, { transport, signal })[Symbol.asyncIterator]();
      for (;;) {
        const result = await nextOrAbort(iterator);
        if (result === null || runId !== generation) {
          break;
        }
        if (result.done) {
          finished = true;
          break;
        }
        const event = result.value;
        if (event.type === "session") {
          acknowledgedTurns.add(turnId);
        }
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
        // Transport setup or a callback can throw before a terminal event.
        if (state.status === "streaming") {
          dispatch({ type: "abort" });
        }
      }
      if (!finished) {
        // Premature exit (abort, supersession or a throwing callback): signal
        // the transport and close the stream without awaiting a possibly hung
        // transport.
        controller.abort();
        void iterator?.return?.(undefined).catch(() => undefined);
      }
    }
  };

  const refsMatchQueue = (
    submitted: readonly ChatAttachmentRef[],
    ready: readonly ChatAttachmentRef[],
  ): boolean => {
    if (submitted.length !== ready.length || ready.length === 0) {
      return false;
    }
    for (let i = 0; i < ready.length; i += 1) {
      const s = submitted[i]!;
      const r = ready[i]!;
      if (
        s.id !== r.id ||
        s.name !== r.name ||
        s.mimeType !== r.mimeType ||
        s.size !== r.size ||
        s.url !== r.url
      ) {
        return false;
      }
    }
    return true;
  };

  const send = async (text: string, attachments?: ChatAttachmentRef[]): Promise<void> => {
    if (isBusy()) {
      return;
    }
    let resolvedAttachments: ChatAttachmentRef[] | undefined = attachments;
    if (internalUploads !== undefined) {
      if (attachments === undefined) {
        if (!internalUploads.canSend()) {
          return;
        }
        const ready = internalUploads.readyRefs();
        if (text.trim().length === 0 && ready.length === 0) {
          return;
        }
        resolvedAttachments = ready.length > 0 ? internalUploads.consume() : undefined;
      } else if (attachments.length === 0) {
        if (text.trim().length === 0) {
          return;
        }
      } else {
        const ready = internalUploads.readyRefs();
        if (refsMatchQueue(attachments, ready)) {
          if (!internalUploads.canSend()) {
            return;
          }
          resolvedAttachments = internalUploads.consume();
        }
      }
    } else if (text.trim().length === 0 && (attachments === undefined || attachments.length === 0)) {
      return;
    }
    const id = idFactory();
    const messageAttachments =
      resolvedAttachments !== undefined
        ? resolvedAttachments.map((a) => ({ ...a }))
        : undefined;
    const requestAttachments =
      resolvedAttachments !== undefined
        ? resolvedAttachments.map((a) => ({ ...a }))
        : undefined;
    dispatch({
      type: "user_message",
      id,
      content: text,
      ...(messageAttachments !== undefined ? { attachments: messageAttachments } : {}),
    });
    await run({
      ...(state.sessionId !== undefined ? { sessionId: state.sessionId } : {}),
      message: {
        content: text,
        ...(requestAttachments !== undefined ? { attachments: requestAttachments } : {}),
      },
      clientMessageId: id,
    }, id);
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
    // Only a turn the server acknowledged can be regenerated; otherwise the
    // failed turn is resubmitted as-is (the local user message is reused).
    const regenerate = state.sessionId !== undefined && acknowledgedTurns.has(clientMessageId);
    setState("status", "streaming");
    await run(
      {
        ...(state.sessionId !== undefined ? { sessionId: state.sessionId } : {}),
        message: { content, ...(attachments !== undefined ? { attachments } : {}) },
        ...(regenerate ? { regenerate: true } : {}),
        clientMessageId,
      },
      clientMessageId,
    );
  };

  const reset = (): void => {
    invalidate();
    internalUploads?.discard();
    acknowledgedTurns.clear();
    dispatch({ type: "reset" });
  };

  const loadSession = (id: string, messages: UiMessage[]): void => {
    invalidate();
    internalUploads?.discard();
    acknowledgeHistory(id, messages);
    dispatch({ type: "load", sessionId: id, messages });
  };

  if (getOwner()) {
    onCleanup(() => {
      invalidate();
      internalUploads?.discard();
    });
  }

  return {
    messages: () => state.messages,
    status: () => state.status,
    statusLabel: () => state.statusLabel,
    activityLabel: () => state.activityLabel,
    sessionId: () => state.sessionId,
    sessionUsage: () => state.sessionUsage,
    ...(publicUploads !== undefined ? { uploads: publicUploads } : {}),
    send,
    stop,
    retry,
    reset,
    loadSession,
  };
}

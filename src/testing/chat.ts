import type { ChatEvent, ChatRequest } from "../chat/protocol.js";
import { createChatHandler, type CreateChatHandlerOptions } from "../chat/server/handler.js";
import { createSSEParser, parseChatEvent, type SSEMessage } from "../chat/sse.js";

const DEFAULT_CHAT_URL = "http://pelen.test/chat";
const CANCELLATION_TIMEOUT_MS = 100;

type FetchHandler = (req: Request) => Promise<Response>;

/** Chat Handlers built by {@link runChatTurn}, one per options object, so multi-turn tests share the default session store. */
const handlers = new WeakMap<object, FetchHandler>();

function handlerFor<Ctx>(options: CreateChatHandlerOptions<Ctx>): FetchHandler {
  let handler = handlers.get(options);
  if (handler === undefined) {
    handler = createChatHandler<Ctx>(options);
    handlers.set(options, handler);
  }
  return handler;
}

/**
 * Waits for cancellation or the deadline, whichever comes first. With just a zero delay, yields one
 * macrotask so the server-side turn can settle (Deno can deliver a `MessageChannel` message too early).
 * `AbortSignal.timeout` advances under fake timers, while the ordinary timer keeps the event loop
 * alive in runtimes that unref timeout signals.
 */
function waitUpTo(ms: number, cancellation?: Promise<void>): Promise<void> {
  return new Promise((resolve) => {
    const signal = AbortSignal.timeout?.(ms);
    let timer: ReturnType<typeof setTimeout> | undefined;
    const finish = (): void => {
      if (timer === undefined) return;
      clearTimeout(timer);
      timer = undefined;
      signal?.removeEventListener("abort", finish);
      resolve();
    };
    timer = setTimeout(finish, ms);
    signal?.addEventListener("abort", finish);
    void cancellation?.then(finish);
  });
}

/** Request options for {@link runChatTurn}. */
export interface ChatTurnInit {
  /** Request URL. @default "http://pelen.test/chat" */
  readonly url?: string;
  /** Extra headers; `content-type: application/json` is added when absent. @default {} */
  readonly headers?: HeadersInit;
  /**
   * Abort signal for the request. When it aborts, `runChatTurn` cancels the SSE response body (as a
   * `fetch` client does, so the abort reaches the Chat Handler even if the runtime stopped forwarding it to
   * `Request.signal`), waits up to 100 ms for cancellation, then yields one macrotask before resolving so
   * the server-side turn (router stream, Scripted Provider call, trace) settles and `t.verify()` can run
   * immediately. A turn still blocked on something only the test can release (for example a Test Clock
   * created with `autoAdvance: false`) needs that release before `verify()`. @default undefined
   */
  readonly signal?: AbortSignal;
}

/** Everything one chat turn produced, as a client would see it. */
export interface ChatTurnResult {
  /** The raw Response (its body is already consumed when it was an SSE stream). */
  readonly response: Response;
  /** HTTP status. */
  readonly status: number;
  /** Parsed Chat Events (empty for non-SSE responses). */
  readonly events: readonly ChatEvent[];
  /** Concatenated `delta` text. */
  readonly text: string;
  /** Concatenated `reasoning` text. */
  readonly reasoning: string;
  /** Session id from the first `session` event. */
  readonly sessionId?: string;
  /** The final `done` event. */
  readonly done?: Extract<ChatEvent, { type: "done" }>;
  /** The final `error` event. */
  readonly error?: Extract<ChatEvent, { type: "error" }>;
}

/**
 * Reads a chat SSE response into Chat Events (heartbeats and malformed frames are dropped).
 *
 * @param response - A `text/event-stream` Response; a Response without a body yields no events.
 * @returns Resolves to the Chat Events in order, or an empty array for a missing body.
 * @remarks Rejects with a `TypeError` if another reader holds the body lock.
 * Reading starts at the body's current position and leaves the stream locked.
 * @example
 * ```ts
 * import { createChatHandler } from "@pelen/kit/chat/server";
 * import { createTestRouter, readChatEvents, reply, scriptedProvider } from "@pelen/kit/testing";
 *
 * const t = createTestRouter({ providers: [scriptedProvider("openai", [reply.text("hi")])] });
 * const handler = createChatHandler({ router: t.router });
 * const response = await handler(
 *   new Request("http://pelen.test/chat", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ message: { content: "hi" } }) }),
 * );
 * console.log((await readChatEvents(response)).map((event) => event.type));
 * ```
 */
export async function readChatEvents(response: Response): Promise<ChatEvent[]> {
  return collectChatEvents(response);
}

/**
 * Reads Chat Events like {@link readChatEvents}, cancelling the body when `signal` aborts (as a `fetch`
 * client does) so the abort reaches the server through the stream itself. Never rely on the server-side
 * `Request.signal` alone: undici stops forwarding `init.signal` to it once the `Request` object has been
 * garbage-collected, which left aborted turns open forever.
 */
async function collectChatEvents(response: Response, signal?: AbortSignal): Promise<ChatEvent[]> {
  const events: ChatEvent[] = [];
  if (response.body === null) return events;
  const parser = createSSEParser();
  const collect = (messages: readonly SSEMessage[]): void => {
    for (const message of messages) {
      const event = parseChatEvent(message.data);
      if (event !== null) events.push(event);
    }
  };
  const reader = response.body.getReader();
  let cancellation: Promise<void> | undefined;
  const cancel = (): void => {
    cancellation = reader.cancel(signal?.reason).catch(() => {});
  };
  if (signal?.aborted === true) cancel();
  else signal?.addEventListener("abort", cancel, { once: true });
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      collect(parser.push(value));
    }
  } finally {
    signal?.removeEventListener("abort", cancel);
    // A tee's cancellation can stay pending indefinitely while a handler retains the other branch.
    if (cancellation !== undefined) await waitUpTo(CANCELLATION_TIMEOUT_MS, cancellation);
  }
  collect(parser.flush());
  return events;
}

/**
 * POSTs one chat request to a Chat Handler (or to `createChatHandler(options)`) and collects the
 * client-visible result, so fallbacks and Stream Cuts can be asserted end to end and fed into `reduceChat`.
 *
 * When `handler` is an options object, the Chat Handler built from it is cached per object: passing the
 * same options object again reuses the same handler and therefore the same default session store, so a
 * follow-up turn with `sessionId: turn.sessionId` finds its session. A new options object (even an equal
 * one) builds a new handler with an empty default store; pass an explicit `store` to share sessions
 * across option objects. Do not mutate the options object after the first call: the cached handler
 * keeps the configuration it was built with, so pass a new options object to change it.
 *
 * @param handler - A Fetch-standard handler, or options for `createChatHandler` (handler cached per object;
 * never mutate it after the first call).
 * @param request - The chat request body.
 * @param init - URL, headers and abort signal. Defaults to `{}`.
 * @returns Resolves to the frozen turn result. Non-SSE responses retain their body and have no events.
 * @remarks Rejects with a `TypeError` for a foreign `engine` or a `RangeError` for an invalid
 * `maxToolSteps` when creating a Chat Handler. Request construction, handler and stream errors propagate.
 * @example
 * ```ts
 * import { createTestRouter, fail, reply, runChatTurn, scriptedProvider } from "@pelen/kit/testing";
 *
 * const t = createTestRouter({
 *   providers: [scriptedProvider("openai", [fail.unavailable()]), scriptedProvider("anthropic", [reply.text("Hello"), reply.text("Again")])],
 * });
 * const options = { router: t.router };
 * const turn = await runChatTurn(options, { message: { content: "hi" } });
 * const next = await runChatTurn(options, { sessionId: turn.sessionId, message: { content: "more" } });
 * console.log(turn.status, turn.text, next.text); // 200 "Hello" "Again"
 * ```
 */
export async function runChatTurn<Ctx = undefined>(
  handler: FetchHandler | CreateChatHandlerOptions<Ctx>,
  request: ChatRequest,
  init: ChatTurnInit = {},
): Promise<ChatTurnResult> {
  const handle = typeof handler === "function" ? handler : handlerFor<Ctx>(handler);
  const headers = new Headers(init.headers);
  if (!headers.has("content-type")) headers.set("content-type", "application/json");
  let response: Response;
  let events: ChatEvent[];
  try {
    response = await handle(
      new Request(init.url ?? DEFAULT_CHAT_URL, {
        method: "POST",
        headers,
        body: JSON.stringify(request),
        ...(init.signal !== undefined ? { signal: init.signal } : {}),
      }),
    );
    const streamed = response.headers.get("content-type")?.startsWith("text/event-stream") ?? false;
    events = streamed ? await collectChatEvents(response, init.signal) : [];
  } finally {
    if (init.signal?.aborted === true) await waitUpTo(0);
  }
  let text = "";
  let reasoning = "";
  let sessionId: string | undefined;
  let done: Extract<ChatEvent, { type: "done" }> | undefined;
  let error: Extract<ChatEvent, { type: "error" }> | undefined;
  for (const event of events) {
    if (event.type === "delta") text += event.text;
    else if (event.type === "reasoning") reasoning += event.text;
    else if (event.type === "session") sessionId ??= event.sessionId;
    else if (event.type === "done") done = event;
    else if (event.type === "error") error = event;
  }
  return Object.freeze({
    response,
    status: response.status,
    events: Object.freeze(events),
    text,
    reasoning,
    ...(sessionId !== undefined ? { sessionId } : {}),
    ...(done !== undefined ? { done } : {}),
    ...(error !== undefined ? { error } : {}),
  });
}

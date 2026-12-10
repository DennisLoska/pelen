import type { ChatEvent, ChatRequest } from "../chat/protocol.js";
import { createChatHandler, type CreateChatHandlerOptions } from "../chat/server/handler.js";
import { createSSEParser, parseChatEvent, type SSEMessage } from "../chat/sse.js";

const DEFAULT_CHAT_URL = "http://pelen.test/chat";

/** Request options for {@link runChatTurn}. */
export interface ChatTurnInit {
  /** Request URL. @default "http://pelen.test/chat" */
  readonly url?: string;
  /** Extra headers; `content-type: application/json` is added when absent. @default {} */
  readonly headers?: HeadersInit;
  /** Abort signal for the request. @default undefined */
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
 * @returns Chat Events in order.
 * @throws {TypeError} When the body was already consumed or is locked.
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
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    collect(parser.push(value));
  }
  collect(parser.flush());
  return events;
}

/**
 * POSTs one chat request to a Chat Handler (or to `createChatHandler(options)`) and collects the
 * client-visible result, so fallbacks and Stream Cuts can be asserted end to end and fed into `reduceChat`.
 *
 * @param handler - A Fetch-standard handler, or options for `createChatHandler`.
 * @param request - The chat request body.
 * @param init - URL, headers and abort signal. @default {}
 * @returns The frozen turn result.
 * @throws {PelenError} With code `configuration` when `handler` is invalid `createChatHandler` options.
 * @example
 * ```ts
 * import { createTestRouter, fail, reply, runChatTurn, scriptedProvider, testSessionStore } from "@pelen/kit/testing";
 *
 * const t = createTestRouter({ providers: [scriptedProvider("openai", [fail.unavailable()]), scriptedProvider("anthropic", [reply.text("Hello")])] });
 * const turn = await runChatTurn({ router: t.router, store: testSessionStore() }, { message: { content: "hi" } });
 * console.log(turn.status, turn.text, turn.sessionId); // 200 "Hello" "session-1"
 * ```
 */
export async function runChatTurn<Ctx = undefined>(
  handler: ((req: Request) => Promise<Response>) | CreateChatHandlerOptions<Ctx>,
  request: ChatRequest,
  init: ChatTurnInit = {},
): Promise<ChatTurnResult> {
  const handle = typeof handler === "function" ? handler : createChatHandler<Ctx>(handler);
  const headers = new Headers(init.headers);
  if (!headers.has("content-type")) headers.set("content-type", "application/json");
  const response = await handle(
    new Request(init.url ?? DEFAULT_CHAT_URL, {
      method: "POST",
      headers,
      body: JSON.stringify(request),
      ...(init.signal !== undefined ? { signal: init.signal } : {}),
    }),
  );
  const streamed = response.headers.get("content-type")?.startsWith("text/event-stream") ?? false;
  const events = streamed ? await readChatEvents(response) : [];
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

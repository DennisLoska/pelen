import type { ChatEvent, ChatRequest, ChatTransport } from "./protocol.js";

/** Options for {@link streamChat}. */
export interface StreamChatOptions {
  /** Chat Transport that sends the request and yields Chat Events. */
  transport: ChatTransport;
  /** Signal that cancels the turn; cancellation yields an `aborted` Chat Event. */
  signal: AbortSignal;
}

function isTerminalEvent(event: ChatEvent): boolean {
  return event.type === "done" || event.type === "error" || event.type === "aborted";
}

/**
 * Runs one chat turn through a Chat Transport and yields its Chat Events, guaranteeing exactly one terminal event.
 *
 * @param req - Chat request to send.
 * @param opts - Transport and abort signal.
 * @returns An async generator of Chat Events that ends after the first `done`, `aborted` or `error` event.
 * @remarks
 * Never throws for transport failures. An already-aborted `signal` yields only `aborted`. When the
 * transport throws or ends without a terminal event, the generator yields `aborted` if `signal`
 * aborted, otherwise a retryable `error` with code `"internal"`. Events after the first terminal
 * event are dropped.
 * @example
 * ```ts
 * import { initialChatState, reduceChat, sseTransport, streamChat } from "@pelen/kit/chat";
 *
 * const transport = sseTransport({ url: "https://example.com/api/chat" });
 * const controller = new AbortController();
 * let state = initialChatState();
 *
 * for await (const event of streamChat(
 *   { message: { content: "Hello" } },
 *   { transport, signal: controller.signal },
 * )) {
 *   state = reduceChat(state, event);
 * }
 * ```
 */
export async function* streamChat(
  req: ChatRequest,
  opts: StreamChatOptions,
): AsyncGenerator<ChatEvent> {
  if (opts.signal.aborted) {
    yield { type: "aborted" };
    return;
  }

  let terminated = false;
  try {
    for await (const event of opts.transport(req, opts.signal)) {
      terminated = isTerminalEvent(event);
      yield event;
      if (terminated) {
        return;
      }
    }
  } catch {
    if (terminated) {
      return;
    }
    if (opts.signal.aborted) {
      yield { type: "aborted" };
      return;
    }
    yield {
      type: "error",
      code: "internal",
      message: "The chat stream failed unexpectedly.",
      retryable: true,
    };
    return;
  }

  if (!terminated) {
    if (opts.signal.aborted) {
      yield { type: "aborted" };
      return;
    }
    yield {
      type: "error",
      code: "internal",
      message: "The chat stream ended unexpectedly.",
      retryable: true,
    };
  }
}

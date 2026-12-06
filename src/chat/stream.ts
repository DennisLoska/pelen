import type { ChatEvent, ChatRequest, ChatTransport } from "./protocol.js";

export interface StreamChatOptions {
  transport: ChatTransport;
  signal: AbortSignal;
}

function isTerminalEvent(event: ChatEvent): boolean {
  return event.type === "done" || event.type === "error" || event.type === "aborted";
}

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
      yield event;
      if (isTerminalEvent(event)) {
        terminated = true;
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

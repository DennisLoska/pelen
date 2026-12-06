import {
  CHAT_PROTOCOL_HEADER,
  CHAT_PROTOCOL_VERSION,
  type ChatErrorCode,
  type ChatEvent,
  type ChatRequest,
  type ChatTransport,
} from "../protocol.js";
import { createSSEParser, parseChatEvent } from "../sse.js";

export interface SSETransportOptions {
  url: string;
  headers?: HeadersInit | (() => HeadersInit | Promise<HeadersInit>);
  fetch?: typeof globalThis.fetch;
}

function mapHttpError(status: number): {
  code: ChatErrorCode;
  message: string;
  retryable: boolean;
} {
  if (status === 429) {
    return {
      code: "rate_limited",
      message: "Too many chat requests. Please wait a moment and try again.",
      retryable: true,
    };
  }
  if (status === 401 || status === 403) {
    return {
      code: "unauthorized",
      message: "You are not authorized to access this chat endpoint.",
      retryable: false,
    };
  }
  if (status === 400 || status === 413 || status === 422) {
    return {
      code: "bad_request",
      message: "The chat request could not be processed.",
      retryable: false,
    };
  }
  if (status >= 500 && status <= 599) {
    return {
      code: "unavailable",
      message: "The chat service is temporarily unavailable.",
      retryable: true,
    };
  }
  return {
    code: "bad_request",
    message: "The chat request failed.",
    retryable: false,
  };
}

export function sseTransport(options: SSETransportOptions): ChatTransport {
  const protocolVersion = String(CHAT_PROTOCOL_VERSION);

  return async function* (req: ChatRequest, signal: AbortSignal): AsyncIterable<ChatEvent> {
    if (signal.aborted) {
      yield { type: "aborted" };
      return;
    }

    const fetchFn = options.fetch ?? globalThis.fetch;
    const callerHeaders =
      typeof options.headers === "function" ? await options.headers() : options.headers;
    const headers = new Headers(callerHeaders);
    headers.set("content-type", "application/json");
    headers.set("accept", "text/event-stream");
    headers.set(CHAT_PROTOCOL_HEADER, protocolVersion);

    let response: Response;
    try {
      response = await fetchFn(options.url, {
        method: "POST",
        headers,
        body: JSON.stringify(req),
        signal,
      });
    } catch {
      if (signal.aborted) {
        yield { type: "aborted" };
        return;
      }
      yield {
        type: "error",
        code: "unavailable",
        message: "Unable to reach the chat service.",
        retryable: true,
      };
      return;
    }

    if (!response.ok) {
      void response.body?.cancel().catch(() => {});
      const mapped = mapHttpError(response.status);
      yield { type: "error", ...mapped };
      return;
    }

    if (response.headers.get(CHAT_PROTOCOL_HEADER) !== protocolVersion) {
      void response.body?.cancel().catch(() => {});
      yield {
        type: "error",
        code: "bad_output",
        message: "Incompatible chat protocol version from server.",
        retryable: false,
      };
      return;
    }

    if (!response.body) {
      yield {
        type: "error",
        code: "bad_output",
        message: "Empty chat stream from server.",
        retryable: false,
      };
      return;
    }

    const reader = response.body.getReader();
    const parser = createSSEParser();
    let finished = false;
    let resolveAbort: (() => void) | undefined;
    const abortPromise = new Promise<"aborted">((resolve) => {
      resolveAbort = () => resolve("aborted");
    });
    const onAbort = () => {
      resolveAbort?.();
      void reader.cancel().catch(() => {});
    };

    if (signal.aborted) {
      void reader.cancel().catch(() => {});
      reader.releaseLock();
      yield { type: "aborted" };
      return;
    }
    signal.addEventListener("abort", onAbort, { once: true });

    try {
      while (true) {
        const result = await Promise.race([reader.read(), abortPromise]);
        if (result === "aborted" || signal.aborted) {
          yield { type: "aborted" };
          return;
        }
        if (result.done) {
          finished = true;
          break;
        }
        for (const frame of parser.push(result.value)) {
          if (signal.aborted) {
            yield { type: "aborted" };
            return;
          }
          const event = parseChatEvent(frame.data);
          if (event !== null) {
            yield event;
          }
        }
      }

      for (const frame of parser.flush()) {
        if (signal.aborted) {
          yield { type: "aborted" };
          return;
        }
        const event = parseChatEvent(frame.data);
        if (event !== null) {
          yield event;
        }
      }
    } catch {
      if (signal.aborted) {
        yield { type: "aborted" };
        return;
      }
      yield {
        type: "error",
        code: "unavailable",
        message: "The chat stream connection was interrupted.",
        retryable: true,
      };
    } finally {
      signal.removeEventListener("abort", onAbort);
      if (!finished) {
        await reader.cancel().catch(() => {});
      }
      try {
        reader.releaseLock();
      } catch {
        // Ignore if reader lock was already released.
      }
    }
  };
}

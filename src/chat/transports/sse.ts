import {
  CHAT_PROTOCOL_HEADER,
  CHAT_PROTOCOL_VERSION,
  type ChatErrorCode,
  type ChatEvent,
  type ChatRequest,
  type ChatTransport,
} from "../protocol.js";
import { chatEndpoints } from "../endpoints.js";
import { createSSEParser, parseChatEvent } from "../sse.js";

/** Options for {@link sseTransport}. */
export interface SSETransportOptions {
  /**
   * Chat Handler URL. Wins over `apiBase` when both are given.
   *
   * @default undefined — uses `chatEndpoints(apiBase).chat`.
   */
  url?: string;
  /**
   * API Base the Chat Handler URL is derived from when `url` is omitted.
   *
   * @default "/api"
   */
  apiBase?: string;
  /**
   * Extra request headers, or a (possibly async) function resolving them per request.
   * `content-type`, `accept` and the chat protocol header are always set by the transport.
   *
   * @default undefined
   */
  headers?: HeadersInit | (() => HeadersInit | Promise<HeadersInit>);
  /**
   * Fetch implementation used for every request.
   *
   * @default globalThis.fetch
   */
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
  if (status === 409) {
    return {
      code: "bad_request",
      message: "Another message is currently being processed. Please try again.",
      retryable: true,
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

// Inspect only the retryability bit of a bounded JSON conflict body. Never expose its text.
async function isSupersededConflict(response: Response, signal: AbortSignal): Promise<boolean> {
  if (!response.headers.get("content-type")?.toLowerCase().includes("application/json") || !response.body) {
    void response.body?.cancel().catch(() => {});
    return false;
  }
  const reader = response.body.getReader();
  const onAbort = () => { void reader.cancel().catch(() => {}); };
  signal.addEventListener("abort", onAbort, { once: true });
  const decoder = new TextDecoder();
  let total = 0;
  let text = "";
  let finished = false;
  try {
    while (!signal.aborted) {
      const { value, done } = await reader.read();
      if (done) {
        finished = true;
        const parsed = JSON.parse(text + decoder.decode()) as { error?: { retryable?: unknown } } | null;
        return parsed?.error?.retryable === false;
      }
      total += value.byteLength;
      if (total > 4096) return false;
      text += decoder.decode(value, { stream: true });
    }
    return false;
  } catch {
    return false;
  } finally {
    signal.removeEventListener("abort", onAbort);
    if (!finished) void reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}

function isAbortError(err: unknown): boolean {
  return (
    typeof err === "object" &&
    err !== null &&
    (err as { name?: unknown }).name === "AbortError"
  );
}

function hasUrlGetter(options: object): boolean {
  let current: object | null = options;
  while (current !== null && current !== Object.prototype) {
    const descriptor = Object.getOwnPropertyDescriptor(current, "url");
    if (descriptor !== undefined) return typeof descriptor.get === "function";
    current = Object.getPrototypeOf(current) as object | null;
  }
  return false;
}

/**
 * Creates a Chat Transport that posts each request to a Chat Handler and streams Chat Events from its SSE response.
 *
 * @param options - Endpoint URL or API Base, headers and optional fetch implementation.
 * @returns A {@link ChatTransport} for `streamChat` or `createPelenChat`.
 * @remarks Uses `chatEndpoints(options.apiBase).chat` (default `"/api/chat"`) when `url` is omitted.
 * With no URL or URL getter, an API Base containing `?` or `#` throws a `TypeError` at creation.
 * A URL getter runs inside the request, so failures there become `error` Chat Events.
 * Sends `POST` with a JSON {@link ChatRequest} body plus `content-type`, `accept: text/event-stream`
 * and the {@link CHAT_PROTOCOL_HEADER} set to {@link CHAT_PROTOCOL_VERSION}; these override
 * caller headers of the same name. Request failures never throw: they are yielded as `error` Chat Events
 * with client-safe messages. HTTP 429 maps to `rate_limited`, 401/403 to `unauthorized`, 5xx
 * and network failures to `unavailable`, other non-2xx statuses to `bad_request`, and a missing
 * or mismatched protocol header or empty body to `bad_output`. Error response bodies are never
 * exposed. A stream that ends without a terminal event ends silently; `streamChat` reports that
 * case as an `error` event.
 * Aborting the signal cancels the request and yields `aborted`. Invalid SSE frames are skipped.
 * @example
 * ```ts
 * import { sseTransport } from "@pelen/kit/chat";
 *
 * const transport = sseTransport(); // posts to "/api/chat"
 * const custom = sseTransport({ apiBase: "/v1", headers: { "x-app": "demo" } }); // "/v1/chat"
 * ```
 * @example
 * ```ts
 * import { sseTransport } from "@pelen/kit/chat";
 *
 * declare function getToken(): Promise<string>;
 *
 * const transport = sseTransport({
 *   url: "https://example.com/api/chat",
 *   headers: async () => ({ authorization: `Bearer ${await getToken()}` }),
 * });
 *
 * for await (const event of transport({ message: { content: "Hi" } }, new AbortController().signal)) {
 *   console.log(event);
 * }
 * ```
 */
export function sseTransport(options: SSETransportOptions = {}): ChatTransport {
  // Validate an omitted URL's fallback eagerly without invoking browser-only getters during SSR.
  const fallbackUrl =
    !hasUrlGetter(options) && options.url === undefined
      ? chatEndpoints(options.apiBase).chat
      : undefined;
  const resolveUrl = (): string =>
    options.url ?? fallbackUrl ?? chatEndpoints(options.apiBase).chat;
  const protocolVersion = String(CHAT_PROTOCOL_VERSION);

  return async function* (req: ChatRequest, signal: AbortSignal): AsyncIterable<ChatEvent> {
    if (signal.aborted) {
      yield { type: "aborted" };
      return;
    }

    const fetchFn = options.fetch ?? globalThis.fetch;

    let response: Response;
    try {
      const callerHeaders =
        typeof options.headers === "function" ? await options.headers() : options.headers;
      if (signal.aborted) {
        yield { type: "aborted" };
        return;
      }
      const headers = new Headers(callerHeaders);
      headers.set("content-type", "application/json");
      headers.set("accept", "text/event-stream");
      headers.set(CHAT_PROTOCOL_HEADER, protocolVersion);

      response = await fetchFn(resolveUrl(), {
        method: "POST",
        headers,
        body: JSON.stringify(req),
        signal,
      });
    } catch (err) {
      if (signal.aborted || isAbortError(err)) {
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
      let superseded = false;
      if (response.status === 409) {
        superseded = await isSupersededConflict(response, signal);
      } else {
        void response.body?.cancel().catch(() => {});
      }
      if (signal.aborted) {
        yield { type: "aborted" };
        return;
      }
      const mapped = superseded
        ? { code: "bad_request" as const, message: "That message can no longer be regenerated.", retryable: false }
        : mapHttpError(response.status);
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
    // A single abort listener cancels the reader, which settles any pending
    // reader.read(); this keeps memory O(1) regardless of stream length.
    const onAbort = () => {
      void reader.cancel().catch(() => {});
    };
    signal.addEventListener("abort", onAbort, { once: true });

    try {
      while (true) {
        if (signal.aborted) {
          yield { type: "aborted" };
          return;
        }
        const result = await reader.read();
        if (signal.aborted) {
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
    } catch (err) {
      if (signal.aborted || isAbortError(err)) {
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
        if (signal.aborted) {
          void reader.cancel().catch(() => {});
        } else {
          await reader.cancel().catch(() => {});
        }
      }
      try {
        reader.releaseLock();
      } catch {
        // Ignore if reader lock was already released.
      }
    }
  };
}

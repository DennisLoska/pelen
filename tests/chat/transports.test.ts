import { afterEach, describe, expect, it, vi } from "vitest";

import {
  CHAT_PROTOCOL_HEADER,
  CHAT_PROTOCOL_VERSION,
  encodeSSE,
  scriptedReply,
  scriptedTransport,
  sseTransport,
  type ChatEvent,
  type ChatRequest,
} from "../../src/chat/index.js";

const encoder = new TextEncoder();
const request: ChatRequest = {
  sessionId: "s1",
  message: { content: "hello" },
  clientMessageId: "u1",
};
const collect = async (iterable: AsyncIterable<ChatEvent>) => {
  const result: ChatEvent[] = [];
  for await (const event of iterable) result.push(event);
  return result;
};
const response = (status: number, body = "", headers: Record<string, string> = {}) =>
  new Response(body, { status, headers });

afterEach(() => vi.useRealTimers());

describe("SSE chat transport", () => {
  it("posts protocol headers and custom headers and parses split response chunks", async () => {
    const fetchMock = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      expect(init?.method).toBe("POST");
      expect(JSON.parse(String(init?.body))).toEqual(request);
      const headers = new Headers(init?.headers);
      expect(headers.get("content-type")).toBe("application/json");
      expect(headers.get("accept")).toBe("text/event-stream");
      expect(headers.get(CHAT_PROTOCOL_HEADER)).toBe(String(CHAT_PROTOCOL_VERSION));
      expect(headers.get("x-custom")).toBe("yes");
      const bytes = encoder.encode(encodeSSE({ type: "delta", text: "hi" }));
      return new Response(
        new ReadableStream<Uint8Array>({
          start(controller) {
            controller.enqueue(bytes.slice(0, 7));
            controller.enqueue(bytes.slice(7));
            controller.close();
          },
        }),
        { status: 200, headers: { [CHAT_PROTOCOL_HEADER]: String(CHAT_PROTOCOL_VERSION) } },
      );
    });
    const transport = sseTransport({
      url: "/chat",
      fetch: fetchMock,
      headers: { "x-custom": "yes" },
    });
    expect(await collect(transport(request, new AbortController().signal))).toEqual([
      { type: "delta", text: "hi" },
    ]);
    expect(fetchMock).toHaveBeenCalledOnce();
  });

  it.each([
    [429, "rate_limited", true],
    [401, "unauthorized", false],
    [403, "unauthorized", false],
    [400, "bad_request", false],
    [413, "bad_request", false],
    [422, "bad_request", false],
    [503, "unavailable", true],
  ] as const)("maps HTTP %i to a fixed client error", async (status, code, retryable) => {
    const transport = sseTransport({
      url: "/chat",
      fetch: async () => response(status, "sk-secret-provider-error"),
    });
    const [event] = await collect(transport(request, new AbortController().signal));
    expect(event).toMatchObject({ type: "error", code, retryable });
    if (event?.type === "error") {
      expect(event.message).not.toContain("sk-secret-provider-error");
    }
  });

  it("maps fetch rejection and protocol version mismatch to safe errors", async () => {
    const offline = sseTransport({
      url: "/chat",
      fetch: async () => {
        throw new Error("sk-secret-provider-error");
      },
    });
    const offlineEvents = await collect(offline(request, new AbortController().signal));
    expect(offlineEvents).toMatchObject([{ type: "error", code: "unavailable", retryable: true }]);
    if (offlineEvents[0]?.type === "error") {
      expect(offlineEvents[0].message).not.toContain("sk-secret-provider-error");
    }

    const mismatch = sseTransport({
      url: "/chat",
      fetch: async () => response(200, "", { [CHAT_PROTOCOL_HEADER]: "2" }),
    });
    expect(await collect(mismatch(request, new AbortController().signal))).toMatchObject([
      { type: "error", code: "bad_output" },
    ]);
  });

  it("yields aborted and stops when cancelled mid-stream", async () => {
    const controller = new AbortController();
    const fetchMock = async () =>
      new Response(
        new ReadableStream<Uint8Array>({
          async start(stream) {
            stream.enqueue(encoder.encode(encodeSSE({ type: "delta", text: "one" })));
            await new Promise<void>((resolve) =>
              controller.signal.addEventListener("abort", () => resolve(), { once: true }),
            );
            stream.enqueue(encoder.encode(encodeSSE({ type: "delta", text: "two" })));
          },
        }),
        { headers: { [CHAT_PROTOCOL_HEADER]: String(CHAT_PROTOCOL_VERSION) } },
      );
    const iterator = sseTransport({ url: "/chat", fetch: fetchMock })(
      request,
      controller.signal,
    )[Symbol.asyncIterator]();
    expect(await iterator.next()).toMatchObject({ value: { type: "delta", text: "one" } });
    const pending = iterator.next();
    controller.abort();
    expect(await pending).toMatchObject({ value: { type: "aborted" } });
    expect(await iterator.next()).toMatchObject({ done: true });
  });

  it("handles pre-aborted signals, async headers, missing body, fetch abort, and stream errors", async () => {
    const preAborted = new AbortController();
    preAborted.abort();
    const neverFetch = vi.fn();
    expect(
      await collect(sseTransport({ url: "/chat", fetch: neverFetch })(request, preAborted.signal)),
    ).toEqual([{ type: "aborted" }]);
    expect(neverFetch).not.toHaveBeenCalled();

    const headerFetch = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      const h = new Headers(init?.headers);
      expect(h.get("authorization")).toBe("Bearer test");
      return new Response(null, {
        status: 200,
        headers: { [CHAT_PROTOCOL_HEADER]: String(CHAT_PROTOCOL_VERSION) },
      });
    });
    expect(
      await collect(
        sseTransport({
          url: "/chat",
          headers: async () => ({ authorization: "Bearer test" }),
          fetch: headerFetch,
        })(request, new AbortController().signal),
      ),
    ).toMatchObject([{ type: "error", code: "bad_output", retryable: false }]);

    const abortDuringFetch = new AbortController();
    const abortingFetch = async () => {
      abortDuringFetch.abort();
      throw new Error("AbortError");
    };
    expect(
      await collect(
        sseTransport({ url: "/chat", fetch: abortingFetch })(request, abortDuringFetch.signal),
      ),
    ).toEqual([{ type: "aborted" }]);

    const brokenStream = async () =>
      new Response(
        new ReadableStream<Uint8Array>({
          start(c) {
            c.error(new Error("socket reset"));
          },
        }),
        { status: 200, headers: { [CHAT_PROTOCOL_HEADER]: String(CHAT_PROTOCOL_VERSION) } },
      );
    expect(
      await collect(
        sseTransport({ url: "/chat", fetch: brokenStream })(request, new AbortController().signal),
      ),
    ).toMatchObject([{ type: "error", code: "unavailable", retryable: true }]);

    const unmapped4xx = sseTransport({
      url: "/chat",
      fetch: async () => response(404, "secret"),
    });
    expect(await collect(unmapped4xx(request, new AbortController().signal))).toMatchObject([
      { type: "error", code: "bad_request", retryable: false },
    ]);

    const trailingFrame = async () =>
      new Response(
        new ReadableStream<Uint8Array>({
          start(c) {
            c.enqueue(encoder.encode('data: {"type":"done","finishReason":"stop"}'));
            c.close();
          },
        }),
        { status: 200, headers: { [CHAT_PROTOCOL_HEADER]: String(CHAT_PROTOCOL_VERSION) } },
      );
    expect(
      await collect(
        sseTransport({ url: "/chat", fetch: trailingFrame })(request, new AbortController().signal),
      ),
    ).toEqual([{ type: "done", finishReason: "stop" }]);
  });

  it("cancels the underlying reader when the consumer breaks early", async () => {
    const streamCancel = vi.fn();
    let readerCancelSpy: ReturnType<typeof vi.spyOn> | undefined;
    const fetchMock = async () => {
      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(encoder.encode(encodeSSE({ type: "delta", text: "first" })));
          controller.enqueue(encoder.encode(encodeSSE({ type: "delta", text: "second" })));
        },
        cancel: streamCancel,
      });
      const res = new Response(stream, {
        status: 200,
        headers: { [CHAT_PROTOCOL_HEADER]: String(CHAT_PROTOCOL_VERSION) },
      });
      const body = res.body!;
      const originalGetReader = body.getReader.bind(body);
      body.getReader = (() => {
        const reader = originalGetReader();
        readerCancelSpy = vi.spyOn(reader, "cancel");
        return reader;
      }) as typeof body.getReader;
      return res;
    };

    const received: ChatEvent[] = [];
    for await (const event of sseTransport({ url: "/chat", fetch: fetchMock })(
      request,
      new AbortController().signal,
    )) {
      received.push(event);
      break;
    }

    expect(received).toEqual([{ type: "delta", text: "first" }]);
    expect(readerCancelSpy).toHaveBeenCalledOnce();
    expect(streamCancel).toHaveBeenCalledOnce();
  });
});

describe("scripted chat transport", () => {
  it("yields script events and lets a request-dependent script echo content", async () => {
    const events: ChatEvent[] = [
      { type: "delta", text: "scripted" },
      { type: "done", finishReason: "stop" },
    ];
    expect(
      await collect(scriptedTransport({ script: events, speed: 0 })(request, new AbortController().signal)),
    ).toEqual(events);
    expect(
      await collect(
        scriptedTransport({
          script: (req) => [{ type: "delta", text: req.message.content }],
        })(request, new AbortController().signal),
      ),
    ).toEqual([{ type: "delta", text: "hello" }]);
  });

  it("scales step delay by speed", async () => {
    vi.useFakeTimers();
    const iterator = scriptedTransport({
      script: [{ event: { type: "delta", text: "x" }, delayMs: 100 }],
      speed: 2,
    })(request, new AbortController().signal)[Symbol.asyncIterator]();
    const pending = iterator.next();
    await vi.advanceTimersByTimeAsync(49);
    expect(await Promise.race([pending.then(() => "done"), Promise.resolve("waiting")])).toBe(
      "waiting",
    );
    await vi.advanceTimersByTimeAsync(1);
    expect(await pending).toMatchObject({ value: { type: "delta", text: "x" } });
  });

  it("uses seeded repeatable jitter and responds to a different seed", async () => {
    const run = async (seed: number) => {
      vi.useFakeTimers();
      const it = scriptedTransport({
        seed,
        speed: 1,
        script: Array.from({ length: 4 }, (_, n) => ({
          event: { type: "delta" as const, text: String(n) },
          delayMs: 20,
        })),
      })(request, new AbortController().signal)[Symbol.asyncIterator]();
      const elapsed: number[] = [];
      for (let n = 0; n < 4; n += 1) {
        const start = Date.now();
        const pending = it.next();
        await vi.runOnlyPendingTimersAsync();
        await pending;
        elapsed.push(Date.now() - start);
      }
      vi.useRealTimers();
      return elapsed;
    };
    expect(await run(42)).toEqual(await run(42));
    expect(await run(42)).not.toEqual(await run(7));
  });

  it("aborts during a delay without yielding later events", async () => {
    vi.useFakeTimers();
    const controller = new AbortController();
    const iterable = scriptedTransport({
      script: [{ event: { type: "delta", text: "late" }, delayMs: 100 }],
      speed: 1,
    })(request, controller.signal);
    const pending = iterable[Symbol.asyncIterator]().next();
    controller.abort();
    expect(await pending).toMatchObject({ value: { type: "aborted" } });
  });

  it("builds a scripted reply with chunked text and a terminal stop event", async () => {
    expect(
      scriptedReply("Hello world", { chunkSize: 5, sessionId: "s1", messageId: "m1" }),
    ).toEqual([
      { type: "session", sessionId: "s1", messageId: "m1" },
      { type: "status", phase: "thinking" },
      { type: "delta", text: "Hello" },
      { type: "delta", text: " worl" },
      { type: "delta", text: "d" },
      expect.objectContaining({ type: "done", finishReason: "stop" }),
    ]);

    expect(
      scriptedReply("ok", {
        reasoning: "step 1",
        statusLabel: "Working",
        route: { provider: "openai", model: "gpt" },
        usage: { totalTokens: 5 },
      }),
    ).toEqual([
      { type: "session", sessionId: "scripted-session", messageId: "scripted-message" },
      { type: "status", phase: "thinking", label: "Working" },
      { type: "reasoning", text: "step 1" },
      { type: "delta", text: "ok" },
      {
        type: "done",
        finishReason: "stop",
        route: { provider: "openai", model: "gpt" },
        usage: { totalTokens: 5 },
      },
    ]);

    const preAborted = new AbortController();
    preAborted.abort();
    expect(
      await collect(
        scriptedTransport({ script: [{ type: "delta", text: "x" }], speed: Infinity })(
          request,
          preAborted.signal,
        ),
      ),
    ).toEqual([{ type: "aborted" }]);
  });
});

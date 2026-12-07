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
    [409, "bad_request", true],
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

  it.each([true, false])("honors sanitized JSON conflict retryable=%s", async (retryable) => {
    const transport = sseTransport({
      url: "/chat",
      fetch: async () => response(409, JSON.stringify({ error: { code: "bad_request", message: "private-server-error", retryable } }), { "content-type": "application/json" }),
    });
    expect(await collect(transport(request, new AbortController().signal))).toEqual([{
      type: "error", code: "bad_request", retryable,
      message: retryable ? "Another message is currently being processed. Please try again." : "That message can no longer be regenerated.",
    }]);
  });

  it("cancels oversized JSON conflicts and keeps the safe retryable fallback", async () => {
    const cancel = vi.fn();
    const transport = sseTransport({
      url: "/chat",
      fetch: async () => new Response(new ReadableStream({
        pull(controller) { controller.enqueue(encoder.encode(" ".repeat(4097))); },
        cancel,
      }), { status: 409, headers: { "content-type": "application/json" } }),
    });
    expect(await collect(transport(request, new AbortController().signal))).toMatchObject([{ type: "error", code: "bad_request", retryable: true }]);
    expect(cancel).toHaveBeenCalledOnce();
  });

  it.each(["{", "null", '{"error":{"retryable":"false"}}'])("keeps malformed JSON conflict %s retryable", async (body) => {
    const transport = sseTransport({
      url: "/chat", fetch: async () => response(409, body, { "content-type": "application/json" }),
    });
    expect(await collect(transport(request, new AbortController().signal))).toMatchObject([{ type: "error", code: "bad_request", retryable: true }]);
  });

  it("cancels a pending conflict body on abort", async () => {
    const controller = new AbortController();
    const cancel = vi.fn();
    const transport = sseTransport({
      url: "/chat",
      fetch: async () => new Response(new ReadableStream({
        pull() { controller.abort(); },
        cancel,
      }), { status: 409, headers: { "content-type": "application/json" } }),
    });
    expect(await collect(transport(request, controller.signal))).toEqual([{ type: "aborted" }]);
    expect(cancel).toHaveBeenCalledOnce();
  });

  it("allows a retry after an HTTP 409 conflict", async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(response(409))
      .mockResolvedValueOnce(response(200, encodeSSE({ type: "done", finishReason: "stop" }), { [CHAT_PROTOCOL_HEADER]: String(CHAT_PROTOCOL_VERSION) }));
    const transport = sseTransport({ url: "/chat", fetch: fetchMock });
    const signal = new AbortController().signal;
    expect(await collect(transport(request, signal))).toEqual([{
      type: "error", code: "bad_request", message: "Another message is currently being processed. Please try again.", retryable: true,
    }]);
    expect(await collect(transport(request, signal))).toEqual([{ type: "done", finishReason: "stop" }]);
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
      {
        type: "session",
        sessionId: "scripted-session",
        messageId: expect.stringMatching(/^scripted-msg-\d+$/),
      },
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

const okHeaders = { [CHAT_PROTOCOL_HEADER]: String(CHAT_PROTOCOL_VERSION) };

describe("SSE chat transport abort and header hardening", () => {
  it("treats AbortError rejections as aborted even when the signal is not aborted", async () => {
    const domAbort = sseTransport({
      url: "/chat",
      fetch: async () => {
        throw new DOMException("The operation was aborted.", "AbortError");
      },
    });
    expect(await collect(domAbort(request, new AbortController().signal))).toEqual([
      { type: "aborted" },
    ]);

    const namedAbort = sseTransport({
      url: "/chat",
      fetch: async () => {
        const err = new Error("aborted");
        err.name = "AbortError";
        throw err;
      },
    });
    expect(await collect(namedAbort(request, new AbortController().signal))).toEqual([
      { type: "aborted" },
    ]);

    const streamAbort = sseTransport({
      url: "/chat",
      fetch: async () =>
        new Response(
          new ReadableStream<Uint8Array>({
            start(c) {
              c.enqueue(encoder.encode(encodeSSE({ type: "delta", text: "one" })));
              c.error(new DOMException("aborted", "AbortError"));
            },
          }),
          { status: 200, headers: okHeaders },
        ),
    });
    const events = await collect(streamAbort(request, new AbortController().signal));
    expect(events.at(-1)).toEqual({ type: "aborted" });
  });

  it("maps rejected async headers to a retryable error or aborted without calling fetch", async () => {
    const neverFetch = vi.fn();
    const rejected = sseTransport({
      url: "/chat",
      fetch: neverFetch,
      headers: async () => {
        throw new Error("token refresh failed: sk-secret");
      },
    });
    const events = await collect(rejected(request, new AbortController().signal));
    expect(events).toMatchObject([{ type: "error", code: "unavailable", retryable: true }]);
    if (events[0]?.type === "error") {
      expect(events[0].message).not.toContain("sk-secret");
    }

    const abortedHeaders = sseTransport({
      url: "/chat",
      fetch: neverFetch,
      headers: () => Promise.reject(new DOMException("aborted", "AbortError")),
    });
    expect(await collect(abortedHeaders(request, new AbortController().signal))).toEqual([
      { type: "aborted" },
    ]);

    const controller = new AbortController();
    const abortWhileResolving = sseTransport({
      url: "/chat",
      fetch: neverFetch,
      headers: async () => {
        controller.abort();
        return { authorization: "Bearer x" };
      },
    });
    expect(await collect(abortWhileResolving(request, controller.signal))).toEqual([
      { type: "aborted" },
    ]);
    expect(neverFetch).not.toHaveBeenCalled();
  });

  it("yields aborted and cancels the reader when aborted after fetch resolves but before reading", async () => {
    const controller = new AbortController();
    const streamCancel = vi.fn();
    const transport = sseTransport({
      url: "/chat",
      fetch: async () => {
        const res = new Response(
          new ReadableStream<Uint8Array>({
            start(c) {
              c.enqueue(encoder.encode(encodeSSE({ type: "delta", text: "never" })));
            },
            cancel: streamCancel,
          }),
          { status: 200, headers: okHeaders },
        );
        controller.abort();
        return res;
      },
    });
    expect(await collect(transport(request, controller.signal))).toEqual([{ type: "aborted" }]);
    expect(streamCancel).toHaveBeenCalledOnce();
  });

  it("uses one abort listener and no per-chunk Promise.race across long streams", async () => {
    const chunkCount = 500;
    const controller = new AbortController();
    const addSpy = vi.spyOn(controller.signal, "addEventListener");
    const removeSpy = vi.spyOn(controller.signal, "removeEventListener");
    const raceSpy = vi.spyOn(Promise, "race");
    try {
      const transport = sseTransport({
        url: "/chat",
        fetch: async () =>
          new Response(
            new ReadableStream<Uint8Array>({
              start(c) {
                for (let i = 0; i < chunkCount; i += 1) {
                  c.enqueue(encoder.encode(encodeSSE({ type: "delta", text: String(i) })));
                }
                c.close();
              },
            }),
            { status: 200, headers: okHeaders },
          ),
      });
      const events = await collect(transport(request, controller.signal));
      expect(events).toHaveLength(chunkCount);
      expect(raceSpy).not.toHaveBeenCalled();
      const abortAdds = addSpy.mock.calls.filter(([type]) => type === "abort");
      expect(abortAdds).toHaveLength(1);
      const listener = abortAdds[0]?.[1];
      expect(removeSpy).toHaveBeenCalledWith("abort", listener);
    } finally {
      raceSpy.mockRestore();
    }
  });

  it("unblocks a pending read on abort by cancelling the reader", async () => {
    const controller = new AbortController();
    const streamCancel = vi.fn();
    const transport = sseTransport({
      url: "/chat",
      fetch: async () =>
        new Response(
          new ReadableStream<Uint8Array>({
            start(c) {
              c.enqueue(encoder.encode(encodeSSE({ type: "delta", text: "first" })));
            },
            cancel: streamCancel,
          }),
          { status: 200, headers: okHeaders },
        ),
    });
    const iterator = transport(request, controller.signal)[Symbol.asyncIterator]();
    expect(await iterator.next()).toMatchObject({ value: { type: "delta", text: "first" } });
    const pending = iterator.next();
    controller.abort();
    expect(await pending).toEqual({ done: false, value: { type: "aborted" } });
    expect(await iterator.next()).toMatchObject({ done: true });
    expect(streamCancel).toHaveBeenCalled();
  });

  it("completes promptly with aborted and releases the reader lock immediately even if reader.cancel never settles", async () => {
    const controller = new AbortController();
    let cancelSpy: ReturnType<typeof vi.fn> | undefined;
    let releaseLockSpy: ReturnType<typeof vi.spyOn> | undefined;
    let streamBody: ReadableStream<Uint8Array> | undefined;
    const transport = sseTransport({
      url: "/chat",
      fetch: async () => {
        const res = new Response(
          new ReadableStream<Uint8Array>({
            start(c) {
              c.enqueue(encoder.encode(encodeSSE({ type: "delta", text: "never" })));
            },
          }),
          { status: 200, headers: okHeaders },
        );
        const body = res.body!;
        streamBody = body;
        const originalGetReader = body.getReader.bind(body);
        body.getReader = (() => {
          const reader = originalGetReader();
          cancelSpy = vi.fn(() => new Promise<void>(() => {}));
          reader.cancel = cancelSpy as typeof reader.cancel;
          releaseLockSpy = vi.spyOn(reader, "releaseLock");
          return reader;
        }) as typeof body.getReader;
        controller.abort();
        return res;
      },
    });

    let timer: ReturnType<typeof setTimeout> | undefined;
    const outcome = await Promise.race([
      collect(transport(request, controller.signal)),
      new Promise<"timeout">((resolve) => {
        timer = setTimeout(() => resolve("timeout"), 100);
      }),
    ]);
    clearTimeout(timer);

    expect(outcome).toEqual([{ type: "aborted" }]);
    expect(cancelSpy).toHaveBeenCalledOnce();
    expect(releaseLockSpy).toHaveBeenCalledOnce();
    expect(streamBody?.locked).toBe(false);
  });
});

describe("scriptedReply tool calls and message ids", () => {
  it("emits tool_call and tool_result steps before text deltas", () => {
    const events = scriptedReply("Found it", {
      messageId: "m1",
      chunkSize: 100,
      toolCall: { id: "t1", name: "search", args: { q: "x" }, summary: "1 hit", result: [1] },
    });
    expect(events.map((event) => event.type)).toEqual([
      "session",
      "status",
      "tool_call",
      "tool_result",
      "delta",
      "done",
    ]);
    expect(events[2]).toEqual({ type: "tool_call", id: "t1", name: "search", args: { q: "x" } });
    expect(events[3]).toEqual({
      type: "tool_result",
      id: "t1",
      ok: true,
      summary: "1 hit",
      result: [1],
    });

    const failed = scriptedReply("", {
      reasoning: "plan",
      toolCall: { id: "t2", name: "fetch", args: null, summary: "timed out", ok: false },
    });
    expect(failed.map((event) => event.type)).toEqual([
      "session",
      "status",
      "reasoning",
      "tool_call",
      "tool_result",
      "done",
    ]);
    expect(failed[4]).toEqual({ type: "tool_result", id: "t2", ok: false, summary: "timed out" });
  });

  it("generates distinct default message ids and preserves explicit overrides", () => {
    const idOf = (events: ChatEvent[]) => (events[0]?.type === "session" ? events[0].messageId : "");
    const first = idOf(scriptedReply("a"));
    const second = idOf(scriptedReply("b"));
    const third = idOf(scriptedReply("c"));
    expect(first).toMatch(/^scripted-msg-\d+$/);
    expect(new Set([first, second, third]).size).toBe(3);
    expect(idOf(scriptedReply("d", { messageId: "custom" }))).toBe("custom");
  });
});

import { describe, expect, it } from "vitest";

import {
  streamChat,
  type ChatEvent,
  type ChatRequest,
  type ChatTransport,
} from "../../src/chat/index.js";

const request: ChatRequest = {
  sessionId: "s1",
  message: { content: "hi" },
  clientMessageId: "u1",
};
const transport =
  (events: readonly ChatEvent[]): ChatTransport =>
  async function* () {
    yield* events;
  };
const collect = async (iterable: AsyncIterable<ChatEvent>) => {
  const events: ChatEvent[] = [];
  for await (const event of iterable) events.push(event);
  return events;
};

describe("streamChat", () => {
  it.each<ChatEvent>([
    { type: "done", finishReason: "stop", route: { provider: "openai", model: "x" } },
    { type: "error", code: "unavailable", message: "Offline", retryable: true },
    { type: "aborted" },
  ])("stops after terminal event $type", async (terminal) => {
    expect(
      await collect(
        streamChat(request, {
          transport: transport([{ type: "delta", text: "a" }, terminal, { type: "delta", text: "late" }]),
          signal: new AbortController().signal,
        }),
      ),
    ).toEqual([{ type: "delta", text: "a" }, terminal]);
  });

  it("reports an unexpected end without a terminal event", async () => {
    expect(
      await collect(
        streamChat(request, {
          transport: transport([{ type: "delta", text: "partial" }]),
          signal: new AbortController().signal,
        }),
      ),
    ).toEqual([
      { type: "delta", text: "partial" },
      { type: "error", code: "internal", message: "The chat stream ended unexpectedly.", retryable: true },
    ]);
  });

  it("emits one aborted event for an already-aborted signal", async () => {
    const controller = new AbortController();
    controller.abort();
    expect(
      await collect(
        streamChat(request, {
          transport: transport([{ type: "delta", text: "must not run" }]),
          signal: controller.signal,
        }),
      ),
    ).toEqual([{ type: "aborted" }]);
  });

  it("maps thrown transport errors safely and yields aborted when signal aborts", async () => {
    const throwing: ChatTransport = async function* () {
      yield { type: "delta", text: "ok" };
      throw new Error("sk-secret-internal");
    };
    const events = await collect(
      streamChat(request, { transport: throwing, signal: new AbortController().signal }),
    );
    expect(events).toEqual([
      { type: "delta", text: "ok" },
      {
        type: "error",
        code: "internal",
        message: "The chat stream failed unexpectedly.",
        retryable: true,
      },
    ]);

    const controller = new AbortController();
    const throwingOnAbort: ChatTransport = async function* () {
      yield { type: "delta", text: "ok" };
      controller.abort();
      throw new Error("aborted");
    };
    expect(
      await collect(streamChat(request, { transport: throwingOnAbort, signal: controller.signal })),
    ).toEqual([{ type: "delta", text: "ok" }, { type: "aborted" }]);

    const controller2 = new AbortController();
    const endingOnAbort: ChatTransport = async function* () {
      yield { type: "delta", text: "ok" };
      controller2.abort();
    };
    expect(
      await collect(streamChat(request, { transport: endingOnAbort, signal: controller2.signal })),
    ).toEqual([{ type: "delta", text: "ok" }, { type: "aborted" }]);
  });

  it("suppresses cleanup errors thrown after yielding a terminal event", async () => {
    const doneEvent: ChatEvent = { type: "done", finishReason: "stop" };
    const failCleanup = () => {
      throw new Error("cleanup boom");
    };
    const throwingCleanup: ChatTransport = async function* () {
      try {
        yield doneEvent;
      } finally {
        failCleanup();
      }
    };

    expect(
      await collect(
        streamChat(request, {
          transport: throwingCleanup,
          signal: new AbortController().signal,
        }),
      ),
    ).toEqual([doneEvent]);
  });

  it("suppresses cleanup errors when consumer exits immediately on a terminal event", async () => {
    const doneEvent: ChatEvent = { type: "done", finishReason: "stop" };
    let cleanupCalls = 0;
    const failCleanup = () => {
      cleanupCalls += 1;
      throw new Error("cleanup boom");
    };
    const throwingCleanup: ChatTransport = async function* () {
      try {
        yield doneEvent;
      } finally {
        failCleanup();
      }
    };

    const iter = streamChat(request, {
      transport: throwingCleanup,
      signal: new AbortController().signal,
    });
    expect(await iter.next()).toEqual({ value: doneEvent, done: false });
    expect(await iter.return(undefined)).toEqual({ value: undefined, done: true });
    expect(cleanupCalls).toBe(1);

    const events: ChatEvent[] = [];
    for await (const event of streamChat(request, {
      transport: throwingCleanup,
      signal: new AbortController().signal,
    })) {
      events.push(event);
      if (event.type === "done") {
        break;
      }
    }
    expect(events).toEqual([doneEvent]);
    expect(cleanupCalls).toBe(2);
  });
});

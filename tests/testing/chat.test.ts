import { setFlagsFromString } from "node:v8";
import { runInNewContext } from "node:vm";

import { describe, expect, it, vi } from "vitest";

import { createChatHandler } from "../../src/chat/server/handler.js";
import { encodeSSE, SSE_HEARTBEAT } from "../../src/chat/sse.js";
import { expectRoutes } from "../../src/testing/assert.js";
import { readChatEvents, runChatTurn } from "../../src/testing/chat.js";
import { fail, reply } from "../../src/testing/outcomes.js";
import { scriptedProvider } from "../../src/testing/provider.js";
import { createTestRouter } from "../../src/testing/rig.js";
import { testSessionStore } from "../../src/testing/stores.js";

/** Forces a full garbage collection (the flaky CI abort hang was GC-dependent); Bun has no V8 `gc`, so use `Bun.gc`. */
const bun = (globalThis as { Bun?: { gc(force: boolean): void } }).Bun;
const collectGarbage: () => void = bun
  ? () => bun.gc(true)
  : (() => {
      setFlagsFromString("--expose-gc");
      return runInNewContext("gc") as () => void;
    })();

/** Fails fast instead of hitting the 5s test timeout when a turn never settles. */
function within<T>(promise: Promise<T>, ms = 2_000): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return Promise.race([
    promise,
    new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => reject(new Error(`did not settle within ${ms}ms`)), ms);
    }),
  ]).finally(() => clearTimeout(timer));
}

describe("readChatEvents", () => {
  it("parses chat events, dropping heartbeats and malformed frames", async () => {
    const body =
      SSE_HEARTBEAT + encodeSSE({ type: "delta", text: "Hel" }) + encodeSSE({ type: "delta", text: "lo" }) + "data: not json\n\n";
    const events = await readChatEvents(new Response(body, { headers: { "content-type": "text/event-stream" } }));
    expect(events).toEqual([
      { type: "delta", text: "Hel" },
      { type: "delta", text: "lo" },
    ]);
    await expect(readChatEvents(new Response(null))).resolves.toEqual([]);
  });
});

describe("runChatTurn", () => {
  it("streams a fallback turn through the real chat handler", async () => {
    const t = createTestRouter({
      providers: [scriptedProvider("openai", [fail.rateLimited()]), scriptedProvider("anthropic", [reply.text("Hello", { chunkSize: 2 })])],
    });
    const turn = await runChatTurn({ router: t.router, store: testSessionStore() }, { message: { content: "hi" } });
    expect(turn.status).toBe(200);
    expect(turn.text).toBe("Hello");
    expect(turn.sessionId).toBe("session-1");
    expect(turn.done).toMatchObject({ type: "done", finishReason: "stop" });
    expect(turn.done?.route).toMatchObject({ provider: "anthropic" });
    expect(turn.error).toBeUndefined();
    expect(turn.events.filter((event) => event.type === "delta").map((event) => (event as { text: string }).text)).toEqual(["He", "ll", "o"]);
    expectRoutes(t.trace.last()).toHaveFailedWith("openai", "rate_limited").toHaveSucceededOn("anthropic");
    t.verify();
  });

  it("reports a committed stream cut as a client-safe error event", async () => {
    const t = createTestRouter({ providers: [scriptedProvider("openai", [fail.streamCut("Hel")]), scriptedProvider("anthropic")] });
    const turn = await runChatTurn({ router: t.router }, { message: { content: "hi" } });
    expect(turn.text).toBe("Hel");
    expect(turn.error).toMatchObject({ type: "error", code: "unavailable" });
    expect(turn.done).toBeUndefined();
    t.verify();
  });

  it("posts JSON to the default URL and skips SSE parsing for non-stream responses", async () => {
    let seen: Request | undefined;
    const turn = await runChatTurn(
      async (req) => {
        seen = req;
        return new Response(JSON.stringify({ error: { code: "unauthorized" } }), {
          status: 401,
          headers: { "content-type": "application/json" },
        });
      },
      { message: { content: "hi" } },
      { headers: { authorization: "Bearer test" } },
    );
    expect(turn).toMatchObject({ status: 401, events: [], text: "", reasoning: "" });
    expect(seen?.method).toBe("POST");
    expect(seen?.url).toBe("http://pelen.test/chat");
    expect(seen?.headers.get("content-type")).toBe("application/json");
    expect(seen?.headers.get("authorization")).toBe("Bearer test");
    await expect(seen?.json()).resolves.toEqual({ message: { content: "hi" } });
  });

  it("keeps the default session store across turns that reuse the same options object", async () => {
    const t = createTestRouter({ providers: [scriptedProvider("openai", [reply.text("one"), reply.text("two")])] });
    const options = { router: t.router };
    const first = await runChatTurn(options, { message: { content: "hi" } });
    expect(first.status).toBe(200);
    expect(first.sessionId).toBeDefined();
    const second = await runChatTurn(options, { sessionId: first.sessionId, message: { content: "again" } });
    expect(second.status).toBe(200);
    expect(second.text).toBe("two");
    expect(second.sessionId).toBe(first.sessionId);
    expect(t.provider("openai").calls[1]?.request.messages.map((message) => message.content)).toEqual(["hi", "one", "again"]);
    t.verify();
  });

  it("aggregates reasoning text and honours init.url", async () => {
    const t = createTestRouter({ providers: [scriptedProvider("openai", [reply.text("answer", { reasoning: "thinking" })])] });
    let url: string | undefined;
    const handler = createChatHandler({ router: t.router });
    const turn = await runChatTurn(
      async (req) => {
        url = req.url;
        return handler(req);
      },
      { message: { content: "hi" } },
      { url: "http://example.test/api/chat" },
    );
    expect(url).toBe("http://example.test/api/chat");
    expect(turn.reasoning).toBe("thinking");
    expect(turn.text).toBe("answer");
    t.verify();
  });

  it("settles the server-side turn before resolving when init.signal aborts mid-stream", async () => {
    const t = createTestRouter({ providers: [scriptedProvider("openai", [fail.hang()])] });
    const controller = new AbortController();
    const pending = runChatTurn({ router: t.router }, { message: { content: "hi" } }, { signal: controller.signal });
    await vi.waitFor(() => expect(t.provider("openai").calls).toHaveLength(1));
    controller.abort();
    const turn = await pending;
    expect(turn.status).toBe(200);
    expect(turn.done).toBeUndefined();
    expect(t.provider("openai").calls[0]?.aborted).toBe(true);
    t.verify();
  });

  it("waits for asynchronous response cancellation before returning an aborted turn", async () => {
    const controller = new AbortController();
    const reason = new Error("stop");
    let cancelledWith: unknown;
    const body = new ReadableStream<Uint8Array>({
      async cancel(value) {
        await new Promise((resolve) => setTimeout(resolve, 10));
        cancelledWith = value;
      },
    });
    controller.abort(reason);
    await runChatTurn(
      async () => new Response(body, { headers: { "content-type": "text/event-stream" } }),
      { message: { content: "hi" } },
      { signal: controller.signal },
    );
    expect(cancelledWith).toBe(reason);
  });

  it.each([false, true])("settles an aborted turn while a tee branch stays open (fake timers: %s)", async (fakeTimers) => {
    const controller = new AbortController();
    const [body, retained] = new ReadableStream<Uint8Array>().tee();
    if (fakeTimers) vi.useFakeTimers();
    try {
      const pending = runChatTurn(
        async () => new Response(body, { headers: { "content-type": "text/event-stream" } }),
        { message: { content: "hi" } },
        { signal: controller.signal },
      );
      await vi.waitFor(() => expect(body.locked).toBe(true));
      controller.abort();
      const turn = await within(pending);
      expect(turn.status).toBe(200);
      expect(turn.done).toBeUndefined();
    } finally {
      if (fakeTimers) vi.useRealTimers();
      await retained.cancel();
    }
  });

  it("settles an aborted turn even when the Request was garbage-collected before the abort", async () => {
    // Undici's Request keeps its own signal following init.signal only while the Request object is
    // alive (WeakRef); once the handler returned the Response nothing referenced it, so a GC before
    // abort() left the server-side turn (fail.hang) and the SSE body open forever.
    const t = createTestRouter({ providers: [scriptedProvider("openai", [fail.hang()])] });
    const controller = new AbortController();
    const pending = runChatTurn({ router: t.router }, { message: { content: "hi" } }, { signal: controller.signal });
    await vi.waitFor(() => expect(t.provider("openai").calls).toHaveLength(1));
    collectGarbage();
    await new Promise((resolve) => setTimeout(resolve, 0));
    collectGarbage();
    controller.abort();
    const turn = await within(pending);
    expect(turn.status).toBe(200);
    expect(turn.done).toBeUndefined();
    expect(t.provider("openai").calls[0]?.aborted).toBe(true);
    t.verify();
  });

  it("settles a scripted stream call aborted before the Router pulls its first event", async () => {
    const controller = new AbortController();
    const t = createTestRouter({
      providers: [
        scriptedProvider("openai", () => {
          controller.abort();
          return fail.hang();
        }),
      ],
    });
    const turn = await within(runChatTurn({ router: t.router }, { message: { content: "hi" } }, { signal: controller.signal }));
    expect(turn.done).toBeUndefined();
    expect(t.provider("openai").calls[0]).toMatchObject({ aborted: true, settled: true });
    t.verify();
  });

  it("settles an aborted turn under fake timers", async () => {
    vi.useFakeTimers();
    try {
      const t = createTestRouter({ providers: [scriptedProvider("openai", [fail.hang()])] });
      const controller = new AbortController();
      const pending = runChatTurn({ router: t.router }, { message: { content: "hi" } }, { signal: controller.signal });
      await vi.waitFor(() => expect(t.provider("openai").calls).toHaveLength(1));
      controller.abort();
      await pending;
      t.verify();
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("readChatEvents framing", () => {
  it("reassembles frames split byte by byte, including multibyte text and CRLF line endings", async () => {
    const wire = ": ping\r\n\r\n" + encodeSSE({ type: "delta", text: "héllo 👋" }).replaceAll("\n", "\r\n") + encodeSSE({ type: "reasoning", text: "ü" });
    const bytes = new TextEncoder().encode(wire);
    let offset = 0;
    const body = new ReadableStream<Uint8Array>({
      pull(controller) {
        if (offset >= bytes.length) controller.close();
        else controller.enqueue(bytes.slice(offset, ++offset));
      },
    });
    const events = await readChatEvents(new Response(body, { headers: { "content-type": "text/event-stream" } }));
    expect(events).toEqual([
      { type: "delta", text: "héllo 👋" },
      { type: "reasoning", text: "ü" },
    ]);
  });
});

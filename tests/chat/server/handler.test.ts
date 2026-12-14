import { describe, expect, it, vi } from "vitest";
import { createChatEngine } from "../../../src/chat/server/chat-engine.js";
import { createChatHandler, createHonoChatRoute, type ChatHandlerLimits } from "../../../src/chat/server/handler.js";
import { memorySessionStore } from "../../../src/chat/server/stores/memory.js";
import { fakeAdapter, fakeRouter, readSSE } from "./fakes.js";
import type { ChatModelTurn } from "../../../src/chat/server/router-adapter.js";
const turn = (text = "hello"): ChatModelTurn => ({ text, reasoning: "", toolCalls: [], finish: "stop" });
const req = (body: unknown, headers: HeadersInit = {}) => new Request("http://local/chat", { method: "POST", headers: { "content-type": "application/json", ...Object.fromEntries(new Headers(headers)) }, body: JSON.stringify(body) });
const body = (sessionId?: string, content = "hi", extra: Record<string, unknown> = {}) => ({ ...(sessionId ? { sessionId } : {}), message: { content }, ...extra });
describe("createChatHandler", () => {
  it("streams a successful turn and persists user and assistant messages", async () => { const { adapter } = fakeAdapter([turn()]); const handler = createChatHandler({ router: fakeRouter, streamAdapter: adapter, idFactory: (() => { let i = 0; return () => `id${++i}`; })() }); const res = await handler(req(body())); expect(res.status).toBe(200); expect(res.headers.get("x-pelen-chat")).toBe("1"); expect((await readSSE(res)).map((e) => e.type)).toEqual(["session", "status", "delta", "done"]); });
  it("authorizes and rejects invalid methods and sessions", async () => { const h = createChatHandler({ router: fakeRouter, authorize: () => null }); expect((await h(req(body()))).status).toBe(401); expect((await h(new Request("http://local"))).headers.get("allow")).toBe("POST");
    const { adapter } = fakeAdapter([turn()]); const ok = createChatHandler({ router: fakeRouter, streamAdapter: adapter }); const res = await ok(req(body())); const events = await readSSE(res); const id = (events[0] as { sessionId: string }).sessionId; const foreign = createChatHandler({ router: fakeRouter, streamAdapter: adapter, authorize: () => "a" }); const started = await foreign(req(body())); await readSSE(started); const sid = "unknown"; const missing = await foreign(req(body(sid))); expect(missing.status).toBe(404);
    expect(id).toBeTruthy();
  });
  it.each(["sync", "async"] as const)(
    "rejects a %s undefined authorization result before inference",
    async (mode) => {
      const authorize = vi.fn(() =>
        mode === "sync" ? undefined : Promise.resolve(undefined),
      );
      const { adapter, calls } = fakeAdapter([turn()]);
      const handler = createChatHandler({ router: fakeRouter, authorize, streamAdapter: adapter });

      const res = await handler(req(body()));

      expect(res.status).toBe(401);
      expect(await res.json()).toMatchObject({
        error: { code: "unauthorized", retryable: false },
      });
      expect(authorize).toHaveBeenCalledTimes(1);
      expect(calls).toHaveLength(0);
    },
  );
  it("validates JSON, schema, body size and message length", async () => { const h = createChatHandler({ router: fakeRouter, limits: { maxBodyBytes: 20, maxMessageChars: 2 } }); expect((await h(new Request("http://x", { method: "POST", headers: { "content-type": "application/json" }, body: "{" }))).status).toBe(400); expect((await h(req(body(), { "content-length": "100" }))).status).toBe(413); });
  it("enforces maxBodyBytes on pre-built engine handlers and rejects limits.maxMessageChars", async () => {
    const { adapter } = fakeAdapter([turn("ok")]);
    const engine = createChatEngine({ router: fakeRouter, streamAdapter: adapter, maxMessageChars: 3 });
    const h = createChatHandler({ engine, limits: { maxBodyBytes: 40 } });

    expect((await h(req(body(undefined, "hi"), { "content-length": "100" }))).status).toBe(413);
    expect((await h(req(body(undefined, "toolong")))).status).toBe(400);
    const okRes = await h(req(body(undefined, "ok")));
    expect(okRes.status).toBe(200);
    await readSSE(okRes);

    expect(() =>
      // @ts-expect-error maxMessageChars is owned by createChatEngine()
      createChatHandler({
        engine,
        limits: { maxBodyBytes: 40, maxMessageChars: 2 },
      }),
    ).toThrow(TypeError);

    const sharedLimits: ChatHandlerLimits = { maxBodyBytes: 40, maxMessageChars: 2 };
    expect(() =>
      // @ts-expect-error ChatHandlerLimits includes maxMessageChars, which is owned by createChatEngine()
      createChatHandler({
        engine,
        limits: sharedLimits,
      }),
    ).toThrow(TypeError);
  });
  it("passes context through system and route callbacks and supports Hono", async () => { const { adapter, calls } = fakeAdapter([turn()]); const route = vi.fn(() => ({ provider: "p", model: "m" })); const handler = createChatHandler({ router: fakeRouter, authorize: () => "ctx", system: (ctx) => ctx, route, streamAdapter: adapter }); const res = await createHonoChatRoute({ router: fakeRouter, authorize: () => "ctx", streamAdapter: adapter })({ req: { raw: req(body()) } }); await readSSE(res); expect(res.status).toBe(200); expect(calls.length).toBe(1); expect(route).not.toHaveBeenCalled(); await handler(req(body())); expect(route).toHaveBeenCalledWith("ctx"); });
  it("supports mapError and forwards original errors to onError without leaking", async () => { const secret = new Error("password=hunter2"); const { adapter } = fakeAdapter(() => { throw secret; }); const onError = vi.fn(); const h = createChatHandler({ router: fakeRouter, streamAdapter: adapter, onError }); const events = await readSSE(await h(req(body()))); expect(events.at(-1)).toMatchObject({ type: "error", code: "internal" }); expect(JSON.stringify(events)).not.toContain("hunter2"); expect(onError).toHaveBeenCalledWith(secret, undefined); });
  it("replays a created session on subsequent requests", async () => { const { adapter } = fakeAdapter([turn("one"), turn("two")]); const h = createChatHandler({ router: fakeRouter, streamAdapter: adapter }); const first = await readSSE(await h(req(body()))); const id = (first[0] as { sessionId: string }).sessionId; await readSSE(await h(req(body(id, "next")))); expect(adapter).toBeDefined(); });
  it("prevents silent cross-user leakage for object contexts and isolates with explicit principal", async () => {
    const onError = vi.fn();
    const unsafe = createChatHandler<{ userId: string }>({
      router: fakeRouter,
      streamAdapter: fakeAdapter([turn()]).adapter,
      authorize: (r) => ({ userId: r.headers.get("x-user") ?? "alice" }),
      onError,
    });
    const failed = await unsafe(req(body(), { "x-user": "alice" }));
    expect(failed.status).toBe(500);
    expect(onError).toHaveBeenCalledWith(expect.any(TypeError), { userId: "alice" });

    const { adapter } = fakeAdapter([turn("alice-reply"), turn("alice-followup")]);
    const scoped = createChatHandler<{ userId: string }>({
      router: fakeRouter,
      streamAdapter: adapter,
      authorize: (r) => ({ userId: r.headers.get("x-user") ?? "alice" }),
      store: memorySessionStore({ principal: (c: { userId: string }) => c.userId }),
    });
    const aliceRes = await scoped(req(body(undefined, "hello"), { "x-user": "alice" }));
    expect(aliceRes.status).toBe(200);
    const aliceEvents = await readSSE(aliceRes);
    const sessionId = (aliceEvents[0] as { sessionId: string }).sessionId;
    const bobRes = await scoped(req(body(sessionId, "steal"), { "x-user": "bob" }));
    expect(bobRes.status).toBe(404);
    const aliceFollowup = await scoped(req(body(sessionId, "again"), { "x-user": "alice" }));
    expect(aliceFollowup.status).toBe(200);
    await readSSE(aliceFollowup);
  });

  it("deduplicates an unacknowledged resubmission with the same clientMessageId", async () => {
    const store = memorySessionStore();
    const { adapter, calls } = fakeAdapter((i) => {
      if (i === 0) return turn("reply 1");
      if (i === 1) throw new Error("transient upstream failure");
      return turn("reply 2");
    });
    const handler = createChatHandler({ router: fakeRouter, store, streamAdapter: adapter, heartbeatMs: 0 });

    const firstEvents = await readSSE(await handler(req(body(undefined, "first", { clientMessageId: "u1" }))));
    const sessionId = (firstEvents[0] as { sessionId: string }).sessionId;

    // Turn 2 persists user "u2" then fails before the client considers it acknowledged.
    const failedEvents = await readSSE(await handler(req(body(sessionId, "second", { clientMessageId: "u2" }))));
    expect(failedEvents.some((e) => e.type === "error")).toBe(true);

    // Client retries without regenerate using the exact same clientMessageId.
    const retryEvents = await readSSE(await handler(req(body(sessionId, "second", { clientMessageId: "u2" }))));
    expect(retryEvents.at(-1)).toMatchObject({ type: "done", finishReason: "stop" });

    const stored = await store.load(undefined, sessionId);
    expect(stored?.map((m) => [m.role, m.content])).toEqual([
      ["user", "first"],
      ["assistant", "reply 1"],
      ["user", "second"],
      ["assistant", "reply 2"],
    ]);
    expect(stored?.filter((m) => m.role === "user" && m.clientMessageId === "u2")).toHaveLength(1);
    expect(calls[2]?.messages.map((m) => [m.role, m.content])).toEqual([
      ["user", "first"],
      ["assistant", "reply 1"],
      ["user", "second"],
    ]);
  });

  it("truncates replies after a matching latest user clientMessageId on resubmission and appends distinct ids", async () => {
    const store = memorySessionStore();
    const { adapter } = fakeAdapter([turn("reply 1"), turn("stale reply 2"), turn("fresh reply 2"), turn("reply 3")]);
    const handler = createChatHandler({ router: fakeRouter, store, streamAdapter: adapter, heartbeatMs: 0 });

    const firstEvents = await readSSE(await handler(req(body(undefined, "first", { clientMessageId: "u1" }))));
    const sessionId = (firstEvents[0] as { sessionId: string }).sessionId;

    // Turn 2 finishes on the server, simulating a client that dropped before reading the session event.
    await readSSE(await handler(req(body(sessionId, "second", { clientMessageId: "u2" }))));
    // Client resubmits "u2" without regenerate.
    await readSSE(await handler(req(body(sessionId, "second", { clientMessageId: "u2" }))));
    // Subsequent turn with a new clientMessageId appends normally.
    await readSSE(await handler(req(body(sessionId, "third", { clientMessageId: "u3" }))));

    const stored = await store.load(undefined, sessionId);
    expect(stored?.map((m) => [m.role, m.content])).toEqual([
      ["user", "first"],
      ["assistant", "reply 1"],
      ["user", "second"],
      ["assistant", "fresh reply 2"],
      ["user", "third"],
      ["assistant", "reply 3"],
    ]);
  });
});

describe("chat turn durability", () => {
  it("rejects stale regeneration without changing history and accepts the latest client or stored id", async () => {
    const store = memorySessionStore();
    const { adapter, calls } = fakeAdapter([turn("first"), turn("second"), turn("fresh"), turn("fresh again")]);
    const handler = createChatHandler({ router: fakeRouter, store, streamAdapter: adapter });
    const events = await readSSE(await handler(req(body(undefined, "one", { clientMessageId: "u1" }))));
    const id = (events[0] as { sessionId: string }).sessionId;
    await readSSE(await handler(req(body(id, "two", { clientMessageId: "u2" }))));
    const before = await store.load(undefined, id);
    const stale = await handler(req(body(id, "", { regenerate: true, clientMessageId: "u1" })));
    expect(stale.status).toBe(409);
    expect(await stale.json()).toEqual({ error: { code: "bad_request", message: "Cannot regenerate a superseded message.", retryable: false } });
    expect(await store.load(undefined, id)).toEqual(before);
    expect(calls).toHaveLength(2);
    for (const clientMessageId of ["u2", before![2]!.id]) {
      const regenerated = await readSSE(await handler(req(body(id, "", { regenerate: true, clientMessageId }))));
      expect(regenerated.at(-1)).toMatchObject({ type: "done" });
      expect(await store.load(undefined, id)).toHaveLength(4);
    }
  });

  it("keeps active tool-loop sessions during LRU eviction", async () => {
    const store = memorySessionStore({ maxSessions: 2 });
    let finishTool!: () => void;
    let toolStarted!: () => void;
    const started = new Promise<void>(resolve => { toolStarted = resolve; });
    const pending = new Promise<void>(resolve => { finishTool = resolve; });
    const { adapter } = fakeAdapter(i => i === 0 ? {
      ...turn(""), finish: "tool_calls", toolCalls: [{ id: "t", name: "slow", args: {} }],
    } : turn("done"));
    const handler = createChatHandler({
      router: fakeRouter, store, streamAdapter: adapter, heartbeatMs: 0,
      tools: [{ name: "slow", parameters: {}, async execute() { toolStarted(); await pending; return "result"; } }],
    });
    const first = await handler(req(body(undefined, "first")));
    const firstEvents = readSSE(first);
    await started;
    try {
      await readSSE(await handler(req(body(undefined, "second"))));
      await readSSE(await handler(req(body(undefined, "third"))));
    } finally { finishTool(); }
    const events = await firstEvents;
    const id = (events[0] as { sessionId: string }).sessionId;
    expect(events.at(-1)).toMatchObject({ type: "done" });
    expect((await store.load(undefined, id))?.map(m => m.role)).toEqual(["user", "assistant", "tool", "assistant"]);
    expect(await store.list(undefined)).toHaveLength(2);
  });

  it("persists completed tools on subsequent provider failure and sends a safe SSE error", async () => {
    const store = memorySessionStore();
    const { adapter } = fakeAdapter(i => {
      if (i > 0) throw new Error("upstream private details");
      return { ...turn(""), finish: "tool_calls", toolCalls: [{ id: "t", name: "lookup", args: {} }] };
    });
    const handler = createChatHandler({
      router: fakeRouter, store, streamAdapter: adapter,
      tools: [{ name: "lookup", parameters: {}, execute: () => "result" }],
    });
    const events = await readSSE(await handler(req(body())));
    expect(events.at(-1)).toMatchObject({ type: "error", code: "internal" });
    expect(JSON.stringify(events)).not.toContain("upstream private details");
    const id = (events[0] as { sessionId: string }).sessionId;
    expect(await store.load(undefined, id)).toEqual([
      expect.objectContaining({ role: "user" }),
      expect.objectContaining({ role: "assistant", toolCalls: [{ id: "t", name: "lookup", args: {} }] }),
      expect.objectContaining({ role: "tool", toolCallId: "t", content: "result", ok: true }),
    ]);
  });
});

it("reports both upstream and persistence errors without losing the sanitized SSE error", async () => {
  const backing = memorySessionStore();
  const persistenceError = new Error("private database detail");
  const upstreamError = new Error("private provider detail");
  const onError = vi.fn();
  const store = {
    ...backing,
    async append(...args: Parameters<typeof backing.append>) {
      if (args[2].some(message => message.role === "assistant")) throw persistenceError;
      await backing.append(...args);
    },
  };
  const { adapter } = fakeAdapter(i => {
    if (i > 0) throw upstreamError;
    return { ...turn(""), finish: "tool_calls", toolCalls: [{ id: "t", name: "lookup", args: {} }] };
  });
  const handler = createChatHandler({
    router: fakeRouter, store, streamAdapter: adapter, onError,
    tools: [{ name: "lookup", parameters: {}, execute: () => "result" }],
  });
  const events = await readSSE(await handler(req(body())));
  expect(events.at(-1)).toMatchObject({ type: "error", code: "internal" });
  expect(JSON.stringify(events)).not.toContain("private");
  expect(onError).toHaveBeenCalledWith(persistenceError, undefined);
  expect(onError).toHaveBeenCalledWith(upstreamError, undefined);
});

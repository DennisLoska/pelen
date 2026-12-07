import { describe, expect, it, vi } from "vitest";
import { PelenError, RoutesExhaustedError } from "../../../src/ai/errors.js";
import type { Router, StreamEvent } from "../../../src/ai/types.js";
import { sanitizeChatError, toChatError } from "../../../src/chat/server/error-map.js";
import { createChatHandler } from "../../../src/chat/server/handler.js";
import { defaultRouterStreamAdapter, type ChatModelTurn, type RouterStreamAdapter } from "../../../src/chat/server/router-adapter.js";
import { createSSEResponse } from "../../../src/chat/server/sse-response.js";
import { memorySessionStore } from "../../../src/chat/server/stores/memory.js";
import { runToolLoop } from "../../../src/chat/server/tool-loop.js";
import type { ChatTool, StoredChatMessage } from "../../../src/chat/server/types.js";
import type { ChatEvent } from "../../../src/chat/protocol.js";
import { fakeAdapter, fakeRouter, readSSE } from "./fakes.js";

const turn = (patch: Partial<ChatModelTurn> = {}): ChatModelTurn => ({ text: "answer", reasoning: "", toolCalls: [], finish: "stop", ...patch });
const post = (body: unknown, init: RequestInit = {}) =>
  new Request("http://local/chat", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body), ...init });
const ids = () => { let i = 0; return () => `id${++i}`; };

describe("createChatHandler behaviors", () => {
  it("returns a fixed 404 body for unknown sessions", async () => {
    const h = createChatHandler({ router: fakeRouter });
    const res = await h(post({ sessionId: "nope", message: { content: "hi" } }));
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: { code: "bad_request", message: "Chat session not found.", retryable: false } });
  });

  it("rejects oversized streamed bodies without content-length", async () => {
    const h = createChatHandler({ router: fakeRouter, limits: { maxBodyBytes: 10 } });
    const body = new ReadableStream<Uint8Array>({
      start(c) { c.enqueue(new TextEncoder().encode('{"message":')); c.enqueue(new TextEncoder().encode('{"content":"hello"}}')); c.close(); },
    });
    const req = new Request("http://local/chat", { method: "POST", body, duplex: "half" } as RequestInit);
    expect(req.headers.get("content-length")).toBeNull();
    expect((await h(req)).status).toBe(413);
  });

  it("validates schema, message length, empty content and regenerate preconditions", async () => {
    const h = createChatHandler({ router: fakeRouter, limits: { maxMessageChars: 5 } });
    for (const bad of [null, [], { message: "x" }, { message: { content: 1 } }, { sessionId: 3, message: { content: "x" } }, { regenerate: "y", message: { content: "x" } }, { message: { content: "x", attachments: [{ id: 1 }] } }]) {
      expect((await h(post(bad))).status).toBe(400);
    }
    expect((await h(post({ message: { content: "too long" } }))).status).toBe(400);
    expect((await h(post({ message: { content: "   " } }))).status).toBe(400);
    expect((await h(post({ regenerate: true, message: { content: "" } }))).status).toBe(400);
    const body = await (await h(post({ message: { content: "x".repeat(6) } }))).json();
    expect(JSON.stringify(body)).not.toContain("xxxxxx");
  });

  it("persists user + assistant messages with attachments and supports regenerate without duplicating the user message", async () => {
    const store = memorySessionStore();
    const { adapter, calls } = fakeAdapter([turn({ text: "first" }), turn({ text: "second" })]);
    const h = createChatHandler({ router: fakeRouter, store, streamAdapter: adapter, idFactory: ids(), now: () => 7 });
    const attachments = [{ id: "a", name: "f.txt", mimeType: "text/plain", size: 3 }];
    const first = await readSSE(await h(post({ message: { content: "question", attachments } })));
    const sessionId = (first[0] as { sessionId: string }).sessionId;
    expect(await store.load(undefined, sessionId)).toMatchObject([{ role: "user", content: "question", attachments }, { role: "assistant", content: "first", id: (first[0] as { messageId: string }).messageId }]);
    const events = await readSSE(await h(post({ sessionId, regenerate: true, message: { content: "" } })));
    expect(events.map((e) => e.type)).toEqual(["session", "status", "delta", "done"]);
    expect(calls[1]!.messages.map((m) => m.role)).toEqual(["user"]);
    const stored = await store.load(undefined, sessionId);
    expect(stored!.map((m) => [m.role, m.content])).toEqual([["user", "question"], ["assistant", "second"]]);
  });

  it("returns 500 without leaks when authorize or config callbacks throw", async () => {
    const onError = vi.fn();
    const a = createChatHandler({ router: fakeRouter, authorize: () => { throw new Error("db password=hunter2"); }, onError });
    const res = await a(post({ message: { content: "hi" } }));
    expect(res.status).toBe(500); expect(await res.text()).not.toContain("hunter2"); expect(onError).toHaveBeenCalled();
    const b = createChatHandler({ router: fakeRouter, system: () => { throw new Error("hunter2"); }, onError: () => { throw new Error("logger down"); } });
    const res2 = await b(post({ message: { content: "hi" } }));
    expect(res2.status).toBe(500); expect(await res2.text()).not.toContain("hunter2");
  });

  it("passes resolved system, tools and pinned route to the adapter and emits done metadata", async () => {
    const tool: ChatTool<string> = { name: "t", description: "", parameters: {}, execute: () => "ok" };
    const { adapter, calls } = fakeAdapter([turn({ route: { provider: "p", model: "m" }, usage: { inputTokens: 1 } })]);
    const h = createChatHandler({ router: fakeRouter, authorize: async () => "u", system: "sys", tools: async () => [tool], route: async () => ({ provider: "p", model: "m" }), streamAdapter: adapter });
    const events = await readSSE(await h(post({ message: { content: "hi" } })));
    expect(calls[0]).toMatchObject({ system: "sys", route: { provider: "p", model: "m" } });
    expect(calls[0]!.tools).toEqual([tool]);
    expect(events.at(-1)).toEqual({ type: "done", finishReason: "stop", route: { provider: "p", model: "m" }, usage: { inputTokens: 1 } });
  });

  it("sanitizes custom mapError output and falls back to internal when mapError throws", async () => {
    const { adapter } = fakeAdapter(() => { throw new Error("boom"); });
    const custom = createChatHandler({ router: fakeRouter, streamAdapter: adapter, mapError: () => ({ code: "nope" as never, message: "m".repeat(900), retryable: true }) });
    const e1 = (await readSSE(await custom(post({ message: { content: "hi" } })))).at(-1) as Extract<ChatEvent, { type: "error" }>;
    expect(e1.code).toBe("internal"); expect(e1.message).toHaveLength(500);
    const throwing = createChatHandler({ router: fakeRouter, streamAdapter: adapter, mapError: () => { throw new Error("x"); } });
    const e2 = (await readSSE(await throwing(post({ message: { content: "hi" } })))).at(-1);
    expect(e2).toMatchObject({ type: "error", code: "internal", retryable: false });
  });

  it("persists partial assistant text and emits aborted when the model turn aborts", async () => {
    const store = memorySessionStore();
    const adapter: RouterStreamAdapter = async (input) => { input.onText("partial"); throw new DOMException("Aborted", "AbortError"); };
    const h = createChatHandler({ router: fakeRouter, store, streamAdapter: adapter });
    const events = await readSSE(await h(post({ message: { content: "hi" } })));
    expect(events.map((e) => e.type)).toEqual(["session", "status", "delta", "aborted"]);
    const id = (events[0] as { sessionId: string }).sessionId;
    expect((await store.load(undefined, id))!.map((m) => [m.role, m.content])).toEqual([["user", "hi"], ["assistant", "partial"]]);
  });

  it("persists partial text when the client disconnects mid-stream", async () => {
    const store = memorySessionStore();
    const client = new AbortController();
    let persisted!: () => void; const done = new Promise<void>((r) => { persisted = r; });
    const baseAppend = store.append.bind(store);
    store.append = async (ctx, id, msgs) => { await baseAppend(ctx, id, msgs); if (msgs.some((m) => m.role === "assistant")) persisted(); };
    const adapter: RouterStreamAdapter = (input) => new Promise((_, reject) => {
      input.onText("half");
      input.signal.addEventListener("abort", () => reject(new PelenError("aborted")));
      setTimeout(() => client.abort(), 5);
    });
    const h = createChatHandler({ router: fakeRouter, store, streamAdapter: adapter });
    const res = await h(post({ message: { content: "hi" } }, { signal: client.signal }));
    await done;
    const [summary] = await store.list(undefined);
    expect((await store.load(undefined, summary!.id))!.at(-1)).toMatchObject({ role: "assistant", content: "half" });
    await res.body?.cancel().catch(() => {});
  });
});

describe("defaultRouterStreamAdapter conversion", () => {
  it("converts stored history, system prompt and tool calls into a CompletionRequest", async () => {
    const stream = vi.fn(async function* (): AsyncGenerator<StreamEvent> {
      yield { type: "tool-call", toolCall: { id: "a", name: "x", arguments: "" } };
      yield { type: "tool-call", toolCall: { id: "b", name: "x", arguments: "{bad" } };
      yield { type: "reasoning-activity", active: true };
      yield { type: "text-delta", text: "" };
      yield { type: "finish", route: { provider: "p", model: "m" }, reason: "tool_calls", usage: { outputTokens: 4 } };
    });
    const history: StoredChatMessage[] = [
      { id: "1", role: "user", content: "hi", createdAt: 1 },
      { id: "2", role: "assistant", content: "", createdAt: 1, toolCalls: [{ id: "c", name: "x", args: { q: 1 } }, { id: "d", name: "x", args: "{raw" }, { id: "e", name: "x", args: undefined }] },
      { id: "3", role: "tool", content: "Tool execution failed", createdAt: 1, toolCallId: "c", ok: false },
      { id: "4", role: "tool", content: "ok", createdAt: 1, toolCallId: "d", ok: true },
      { id: "5", role: "assistant", content: "", createdAt: 1 },
      { id: "6", role: "assistant", content: "done", createdAt: 1 },
    ];
    const result = await defaultRouterStreamAdapter({ router: { stream } as unknown as Router, messages: history, system: "be nice", tools: [], signal: new AbortController().signal, onText: vi.fn(), onReasoning: vi.fn() });
    const request = (stream.mock.calls[0] as unknown[])[0] as { messages: unknown[]; tools?: unknown; provider?: string };
    expect(request.tools).toBeUndefined(); expect(request.provider).toBeUndefined();
    expect(request.messages).toEqual([
      { role: "system", content: "be nice" },
      { role: "user", content: "hi" },
      { role: "assistant", toolCalls: [{ id: "c", name: "x", arguments: '{"q":1}' }, { id: "d", name: "x", arguments: '{"_raw":"{raw"}' }, { id: "e", name: "x", arguments: "{}" }] },
      { role: "tool", toolCallId: "c", content: "Tool execution failed", isError: true },
      { role: "tool", toolCallId: "d", content: "ok" },
      { role: "assistant", content: "done" },
    ]);
    expect(result).toEqual({ text: "", reasoning: "", toolCalls: [{ id: "a", name: "x", args: {} }, { id: "b", name: "x", args: "{bad" }], finish: "tool_calls", route: { provider: "p", model: "m" }, usage: { outputTokens: 4 } });
  });
});

describe("runToolLoop edge cases", () => {
  const base = (adapter: RouterStreamAdapter, extra: Partial<Parameters<typeof runToolLoop<undefined>>[0]> = {}) => {
    const events: ChatEvent[] = [];
    const run = () => runToolLoop<undefined>({ router: fakeRouter, adapter, ctx: undefined, messages: [], signal: new AbortController().signal, emit: (e) => events.push(e), newId: ids(), ...extra });
    return { events, run };
  };

  it("stops with tool_limit when maxToolSteps is zero and keeps only text", async () => {
    const { adapter } = fakeAdapter([turn({ text: "t", toolCalls: [{ id: "x", name: "x", args: {} }], finish: "tool_calls" })]);
    const s = base(adapter, { maxToolSteps: 0 });
    const result = await s.run();
    expect(result.finishReason).toBe("tool_limit"); expect(result.produced).toHaveLength(1); expect(result.produced[0]!.toolCalls).toBeUndefined();
  });

  it("accumulates usage, keeps the last route, maps length and coalesces reasoning separately", async () => {
    const { adapter } = fakeAdapter([
      turn({ text: "ab", reasoning: "rr", toolCalls: [{ id: "x", name: "x", args: {} }], finish: "tool_calls", usage: { inputTokens: 1, totalTokens: 2 }, route: { provider: "a", model: "1" } }),
      turn({ text: "cd", finish: "length", usage: { inputTokens: 2, outputTokens: 3 }, route: { provider: "b", model: "2" } }),
    ]);
    const tool: ChatTool<undefined> = { name: "x", description: "", parameters: {}, execute: () => ({ big: 1n }), summarize: () => { throw new Error("nope"); } };
    const s = base(adapter, { tools: [tool], system: "s", route: { provider: "b", model: "2" } });
    const result = await s.run();
    expect(result).toMatchObject({ finishReason: "length", route: { provider: "b", model: "2" }, usage: { inputTokens: 3, outputTokens: 3, totalTokens: 2 } });
    expect(s.events.map((e) => e.type)).toEqual(["delta", "reasoning", "tool_call", "tool_result", "delta"]);
    expect(s.events[3]).toMatchObject({ ok: true, summary: "[unserializable result]" });
    expect(result.produced[0]).toMatchObject({ reasoning: "rr", toolCalls: [{ id: "x" }] });
  });

  it("pushes partial text into the produced sink on abort and rejects with AbortError", async () => {
    const controller = new AbortController();
    const produced: StoredChatMessage[] = [];
    const adapter: RouterStreamAdapter = async (input) => { input.onText("par"); input.onReasoning("why"); controller.abort(); throw new PelenError("aborted"); };
    const s = base(adapter, { signal: controller.signal, produced, assistantMessageId: "fixed" });
    await expect(s.run()).rejects.toMatchObject({ name: "AbortError" });
    expect(produced).toEqual([expect.objectContaining({ id: "fixed", role: "assistant", content: "par", reasoning: "why" })]);
    const pre = base(fakeAdapter([turn()]).adapter, { signal: controller.signal });
    await expect(pre.run()).rejects.toMatchObject({ name: "AbortError" });
  });

  it("rethrows non-abort adapter errors unchanged", async () => {
    const err = new PelenError("rate_limited");
    await expect(base(async () => { throw err; }).run()).rejects.toBe(err);
  });
});

describe("createSSEResponse lifecycle", () => {
  it("handles pre-aborted signals and ignores writes after close", async () => {
    const controller = new AbortController(); controller.abort();
    let writer!: { closed: boolean; signal: AbortSignal; send(e: unknown): void };
    const res = createSSEResponse({ signal: controller.signal, onStream(w) { writer = w; } });
    expect(writer.closed).toBe(true); expect(writer.signal.aborted).toBe(true);
    writer.send({ type: "aborted" });
    expect(await res.text()).toBe("");
  });

  it("closes when onStream rejects asynchronously and writes heartbeats", async () => {
    vi.useFakeTimers();
    try {
      const res = createSSEResponse({ heartbeatMs: 10, async onStream() { await new Promise((r) => setTimeout(r, 25)); throw new Error("late"); } });
      await vi.advanceTimersByTimeAsync(30);
      expect(await res.text()).toContain(": ping");
      expect(vi.getTimerCount()).toBe(0);
    } finally { vi.useRealTimers(); }
  });
});

describe("error mapping edge cases", () => {
  const route = { provider: "p", model: "m" };
  it("covers cooldown-only exhaustion, empty exhaustion, 401 and invalid sanitizer input", () => {
    expect(toChatError(new RoutesExhaustedError([{ route, outcome: "skipped", reason: "cooldown" }])).code).toBe("rate_limited");
    expect(toChatError(new RoutesExhaustedError([])).code).toBe("unavailable");
    expect(toChatError(new RoutesExhaustedError([{ route, outcome: "skipped", reason: "unconfigured" }])).code).toBe("unavailable");
    expect(toChatError(new PelenError("rate_limited", { status: 401 })).code).toBe("unavailable");
    expect(toChatError(new PelenError("configuration")).code).toBe("internal");
    expect(sanitizeChatError(null as never)).toEqual({ code: "internal", message: toChatError(null).message, retryable: false });
    expect(sanitizeChatError({ code: "timeout", message: "", retryable: "x" as never })).toMatchObject({ code: "timeout", retryable: true });
  });
});

describe("memorySessionStore edge cases", () => {
  it("uses default ids, titles, truncation errors and string principals", async () => {
    const store = memorySessionStore<string>();
    const { id } = await store.create("alice");
    expect(id).toMatch(/.+/);
    expect(await store.list("alice")).toEqual([{ id, title: "New chat", messageCount: 0, updatedAt: expect.any(Number) }]);
    await store.append("alice", id, [{ id: "m", role: "user", content: `  ${"word ".repeat(30)}`, createdAt: 1 }]);
    const [summary] = await store.list("alice");
    expect(summary!.title).toHaveLength(60); expect(summary!.title.endsWith("…")).toBe(true);
    await expect(store.truncate("bob", id, 0)).rejects.toThrow("Chat session not found.");
    const dup = memorySessionStore({ idFactory: () => "same" });
    const a = await dup.create(undefined); const b = await dup.create(undefined);
    expect(a.id).not.toBe(b.id);
  });
});

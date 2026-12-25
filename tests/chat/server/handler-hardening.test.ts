import { describe, expect, it } from "vitest";
import { createChatEngine } from "../../../src/chat/server/chat-engine.js";
import { createChatHandler } from "../../../src/chat/server/handler.js";
import { storedToUiMessages } from "../../../src/chat/server/message-mapper.js";
import type { ChatModelTurn, RouterStreamAdapter } from "../../../src/chat/server/router-adapter.js";
import { memorySessionStore } from "../../../src/chat/server/stores/memory.js";
import type { ChatSessionStore, ChatTool, StoredChatMessage } from "../../../src/chat/server/types.js";
import { fakeAdapter, fakeRouter, readSSE } from "./fakes.js";

const turn = (patch: Partial<ChatModelTurn> = {}): ChatModelTurn => ({ text: "answer", reasoning: "", toolCalls: [], finish: "stop", ...patch });
const post = (body: unknown, init: RequestInit & { headers?: Record<string, string> } = {}) =>
  new Request("http://local/chat", {
    ...init,
    method: "POST",
    headers: { "content-type": "application/json", ...init.headers },
    body: JSON.stringify(body),
  });
const msg = (id: string, role: StoredChatMessage["role"], content: string): StoredChatMessage => ({ id, role, content, createdAt: 1 });

const alwaysTool = (): ChatModelTurn => turn({ text: "", toolCalls: [{ id: "t", name: "x", args: {} }], finish: "tool_calls" });
const noopTool: ChatTool<undefined> = { name: "x", description: "", parameters: {}, execute: () => null };

describe("createChatHandler maxToolSteps", () => {
  it("defaults to 8 tool rounds", async () => {
    const { adapter, calls } = fakeAdapter(alwaysTool);
    const h = createChatHandler({ router: fakeRouter, streamAdapter: adapter, tools: [noopTool] });
    const events = await readSSE(await h(post({ message: { content: "go" } })));
    expect(calls).toHaveLength(8);
    expect(events.at(-1)).toMatchObject({ type: "done", finishReason: "tool_limit" });
  });

  it("honors a top-level maxToolSteps option", async () => {
    const { adapter, calls } = fakeAdapter(alwaysTool);
    const h = createChatHandler({ router: fakeRouter, streamAdapter: adapter, tools: [noopTool], maxToolSteps: 3 });
    const events = await readSSE(await h(post({ message: { content: "go" } })));
    expect(calls).toHaveLength(3);
    expect(events.at(-1)).toMatchObject({ type: "done", finishReason: "tool_limit" });
  });

  it("rejects non-integer or negative maxToolSteps at construction", () => {
    for (const bad of [Infinity, Number.NaN, -1, 1.5]) {
      expect(() => createChatHandler({ router: fakeRouter, maxToolSteps: bad })).toThrow(
        new RangeError("maxToolSteps must be a non-negative integer"),
      );
    }
    expect(() => createChatHandler({ router: fakeRouter, maxToolSteps: 0 })).not.toThrow();
  });
});

describe("createChatHandler concurrent session turns", () => {
  it("rejects a concurrent turn on an active session with 409 and keeps history intact", async () => {
    const store = memorySessionStore<string>();
    const { id: sessionId } = await store.create("alice");
    await store.append("alice", sessionId, [msg("q", "user", "question"), msg("a", "assistant", "reply")]);

    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    let started!: () => void;
    const inTurn = new Promise<void>((resolve) => { started = resolve; });
    let call = 0;
    const adapter: RouterStreamAdapter = async (input) => {
      call += 1;
      if (call === 1) {
        started();
        await gate;
      }
      input.onText(call === 1 ? "slow" : "later");
      return turn({ text: call === 1 ? "slow" : "later" });
    };
    const h = createChatHandler<string>({
      router: fakeRouter,
      store,
      streamAdapter: adapter,
      authorize: (r) => r.headers.get("x-user") ?? "alice",
      heartbeatMs: 0,
    });

    const first = await h(post({ sessionId, message: { content: "one" } }));
    await inTurn;

    for (const body of [
      { sessionId, message: { content: "two" } },
      { sessionId, regenerate: true, message: { content: "" } },
    ]) {
      const res = await h(post(body));
      expect(res.status).toBe(409);
      expect(await res.json()).toEqual({
        error: { code: "bad_request", message: "A chat turn is already in progress for this session.", retryable: true },
      });
    }

    // A foreign principal must not learn that the session exists.
    expect((await h(post({ sessionId, message: { content: "steal" } }, { headers: { "x-user": "bob" } }))).status).toBe(404);

    release();
    const events = await readSSE(first);
    expect(events.at(-1)).toMatchObject({ type: "done" });
    expect((await store.load("alice", sessionId))!.map((m) => [m.role, m.content])).toEqual([
      ["user", "question"],
      ["assistant", "reply"],
      ["user", "one"],
      ["assistant", "slow"],
    ]);

    // The lock is released once the turn completes.
    const next = await h(post({ sessionId, message: { content: "three" } }));
    expect(next.status).toBe(200);
    await readSSE(next);
    expect(await store.load("alice", sessionId)).toHaveLength(6);
  });

  it("releases the session lock after early rejections and failed turns", async () => {
    const store = memorySessionStore();
    const { id: sessionId } = await store.create(undefined);
    const { adapter } = fakeAdapter(() => { throw new Error("boom"); });
    const h = createChatHandler({ router: fakeRouter, store, streamAdapter: adapter });
    // regenerate with no user message: 400 after acquiring the lock
    expect((await h(post({ sessionId, regenerate: true, message: { content: "" } }))).status).toBe(400);
    // failing model turn: error event, lock released in finally
    const failed = await readSSE(await h(post({ sessionId, message: { content: "hi" } })));
    expect(failed.at(-1)).toMatchObject({ type: "error" });
    expect((await h(post({ sessionId, message: { content: "again" } }))).status).toBe(200);
  });

  it("releases the session lock when loading the session throws", async () => {
    const base = memorySessionStore();
    const { id: sessionId } = await base.create(undefined);
    let failLoad = true;
    const store: ChatSessionStore = { ...base, load: async (ctx, id) => { if (failLoad) throw new Error("db down"); return base.load(ctx, id); } };
    const h = createChatHandler({ router: fakeRouter, store, streamAdapter: fakeAdapter([turn()]).adapter });
    expect((await h(post({ sessionId, message: { content: "hi" } }))).status).toBe(500);
    failLoad = false;
    const res = await h(post({ sessionId, message: { content: "hi" } }));
    expect(res.status).toBe(200);
    await readSSE(res);
  });

  it("scopes in-flight session locks by principal and sessionId", async () => {
    type Principal = { userId: string; role: string };
    const buckets = new Map<string, StoredChatMessage[]>([
      ["alice:shared-id", []],
      ["bob:shared-id", []],
    ]);
    const store: ChatSessionStore<Principal> = {
      principal: (ctx) => ctx.userId,
      async create(ctx) {
        buckets.set(`${ctx.userId}:shared-id`, []);
        return { id: "shared-id" };
      },
      async load(ctx, id) {
        const list = buckets.get(`${ctx.userId}:${id}`);
        return list ? [...list] : null;
      },
      async append(ctx, id, messages) {
        const list = buckets.get(`${ctx.userId}:${id}`);
        if (list) list.push(...messages);
      },
      async truncate(ctx, id, keepCount) {
        const list = buckets.get(`${ctx.userId}:${id}`);
        if (list) list.length = keepCount;
      },
      async list(ctx) {
        const list = buckets.get(`${ctx.userId}:shared-id`);
        return list ? [{ id: "shared-id", title: "Shared", updatedAt: 1, messageCount: list.length }] : [];
      },
      async delete(ctx, id) {
        return buckets.delete(`${ctx.userId}:${id}`);
      },
    };

    let releaseAlice!: () => void;
    const aliceGate = new Promise<void>((resolve) => { releaseAlice = resolve; });
    let aliceStarted!: () => void;
    const aliceInTurn = new Promise<void>((resolve) => { aliceStarted = resolve; });
    const adapter: RouterStreamAdapter = async (input) => {
      const last = input.messages.at(-1)?.content ?? "";
      if (last === "from-alice") {
        aliceStarted();
        await aliceGate;
      }
      input.onText(`echo:${last}`);
      return turn({ text: `echo:${last}` });
    };

    const h = createChatHandler<Principal>({
      router: fakeRouter,
      store,
      streamAdapter: adapter,
      authorize: (r) => {
        const user = r.headers.get("x-user");
        if (user === "alice-reordered") {
          return { role: "member", userId: "alice" };
        }
        return user ? { userId: user, role: "member" } : null;
      },
      heartbeatMs: 0,
    });

    const aliceRes = await h(post({ sessionId: "shared-id", message: { content: "from-alice" } }, { headers: { "x-user": "alice" } }));
    expect(aliceRes.status).toBe(200);
    await aliceInTurn;

    // Same principal with reordered keys still collides with 409.
    const samePrincipal = await h(
      post({ sessionId: "shared-id", message: { content: "dupe" } }, { headers: { "x-user": "alice-reordered" } }),
    );
    expect(samePrincipal.status).toBe(409);

    // Distinct principal with the same sessionId runs concurrently without colliding.
    const bobRes = await h(post({ sessionId: "shared-id", message: { content: "from-bob" } }, { headers: { "x-user": "bob" } }));
    expect(bobRes.status).toBe(200);
    const bobEvents = await readSSE(bobRes);
    expect(bobEvents.at(-1)).toMatchObject({ type: "done" });

    releaseAlice();
    const aliceEvents = await readSSE(aliceRes);
    expect(aliceEvents.at(-1)).toMatchObject({ type: "done" });
  });

  it("rejects concurrent turns for the same principal even when per-request ctx metadata varies", async () => {
    type RequestCtx = { userId: string; requestId: string };
    const store = memorySessionStore<RequestCtx>({ principal: (c) => c.userId });
    const { id: sessionId } = await store.create({ userId: "alice", requestId: "req-0" });

    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    let started!: () => void;
    const inTurn = new Promise<void>((resolve) => { started = resolve; });
    const adapter: RouterStreamAdapter = async (input) => {
      started();
      await gate;
      input.onText("done");
      return turn({ text: "done" });
    };

    const h = createChatHandler<RequestCtx>({
      router: fakeRouter,
      store,
      streamAdapter: adapter,
      authorize: (r) => ({
        userId: r.headers.get("x-user") ?? "alice",
        requestId: r.headers.get("x-req") ?? "req-1",
      }),
      heartbeatMs: 0,
    });

    const first = await h(
      post({ sessionId, message: { content: "one" } }, { headers: { "x-user": "alice", "x-req": "req-1" } }),
    );
    expect(first.status).toBe(200);
    await inTurn;

    const second = await h(
      post({ sessionId, message: { content: "two" } }, { headers: { "x-user": "alice", "x-req": "req-2" } }),
    );
    expect(second.status).toBe(409);

    release();
    const firstEvents = await readSSE(first);
    expect(firstEvents.at(-1)).toMatchObject({ type: "done" });
  });

  it("falls back to a shared lock scope when a custom store omits principal()", async () => {
    type RequestCtx = { userId: string; requestId: string };
    const backing = memorySessionStore<RequestCtx>({ principal: (c) => c.userId });
    const { id: sessionId } = await backing.create({ userId: "alice", requestId: "req-0" });
    const storeWithoutPrincipal: ChatSessionStore<RequestCtx> = {
      create: (ctx, init) => backing.create(ctx, init),
      load: (ctx, id) => backing.load(ctx, id),
      append: (ctx, id, messages) => backing.append(ctx, id, messages),
      truncate: (ctx, id, keepCount) => backing.truncate(ctx, id, keepCount),
      list: (ctx) => backing.list(ctx),
      delete: (ctx, id) => backing.delete(ctx, id),
    };

    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    let started!: () => void;
    const inTurn = new Promise<void>((resolve) => { started = resolve; });
    const adapter: RouterStreamAdapter = async (input) => {
      started();
      await gate;
      input.onText("done");
      return turn({ text: "done" });
    };

    const h = createChatHandler<RequestCtx>({
      router: fakeRouter,
      store: storeWithoutPrincipal,
      streamAdapter: adapter,
      authorize: (r) => ({
        userId: r.headers.get("x-user") ?? "alice",
        requestId: r.headers.get("x-req") ?? "req-1",
      }),
      heartbeatMs: 0,
    });

    const first = await h(
      post({ sessionId, message: { content: "one" } }, { headers: { "x-user": "alice", "x-req": "req-1" } }),
    );
    expect(first.status).toBe(200);
    await inTurn;

    // Varying per-request metadata still hits 409 because the fallback lock scope is keyed by sessionId.
    const second = await h(
      post({ sessionId, message: { content: "two" } }, { headers: { "x-user": "alice", "x-req": "req-2" } }),
    );
    expect(second.status).toBe(409);

    // Foreign principal who cannot see the session still receives 404, not 409.
    const foreign = await h(
      post({ sessionId, message: { content: "steal" } }, { headers: { "x-user": "bob", "x-req": "req-3" } }),
    );
    expect(foreign.status).toBe(404);

    release();
    const firstEvents = await readSSE(first);
    expect(firstEvents.at(-1)).toMatchObject({ type: "done" });
  });

  it("releases the session lock when idFactory throws", async () => {
    const store = memorySessionStore();
    const { id: sessionId } = await store.create(undefined);
    let calls = 0;
    const h = createChatHandler({
      router: fakeRouter,
      store,
      streamAdapter: fakeAdapter([turn()]).adapter,
      idFactory: () => {
        calls += 1;
        if (calls === 1) throw new Error("id factory exploded");
        return `id-${calls}`;
      },
      heartbeatMs: 0,
    });

    const first = await h(post({ sessionId, message: { content: "first" } }));
    const firstEvents = await readSSE(first);
    expect(firstEvents.at(-1)).toMatchObject({ type: "error" });

    const second = await h(post({ sessionId, message: { content: "second" } }));
    expect(second.status).toBe(200);
    const secondEvents = await readSSE(second);
    expect(secondEvents.at(-1)).toMatchObject({ type: "done" });
  });
});

describe("createChatHandler already-aborted requests", () => {
  const spyStore = async () => {
    const base = memorySessionStore();
    const { id } = await base.create(undefined);
    await base.append(undefined, id, [msg("q", "user", "question"), msg("a", "assistant", "reply")]);
    const mutations: string[] = [];
    const store: ChatSessionStore = {
      ...base,
      create: async (ctx, init) => { mutations.push("create"); return base.create(ctx, init); },
      append: async (ctx, sid, m) => { mutations.push("append"); return base.append(ctx, sid, m); },
      truncate: async (ctx, sid, k) => { mutations.push("truncate"); return base.truncate(ctx, sid, k); },
    };
    return { base, id, mutations, store };
  };

  it("never creates, appends or truncates for an already-aborted request", async () => {
    const { base, id, mutations, store } = await spyStore();
    const { adapter, calls } = fakeAdapter([turn()]);
    const h = createChatHandler({ router: fakeRouter, store, streamAdapter: adapter });
    const aborted = new AbortController();
    aborted.abort();
    for (const body of [
      { message: { content: "new session" } },
      { sessionId: id, message: { content: "follow-up" } },
      { sessionId: id, regenerate: true, message: { content: "" } },
    ]) {
      const res = await h(post(body, { signal: aborted.signal }));
      expect(res.body).not.toBeNull();
      const events = await readSSE(res);
      expect(events.some((e) => e.type === "session")).toBe(false);
    }
    expect(mutations).toEqual([]);
    expect(calls).toHaveLength(0);
    expect((await base.load(undefined, id))!.map((m) => m.content)).toEqual(["question", "reply"]);
    expect(await base.list(undefined)).toHaveLength(1);
  });
});

describe("createChatHandler body reader", () => {
  it("releases the body reader lock when rejecting an oversized streamed body", async () => {
    const h = createChatHandler({ router: fakeRouter, limits: { maxBodyBytes: 10 } });
    const body = new ReadableStream<Uint8Array>({
      start(c) { c.enqueue(new TextEncoder().encode('{"message":')); c.enqueue(new TextEncoder().encode('{"content":"hello"}}')); c.close(); },
    });
    const req = new Request("http://local/chat", { method: "POST", body, duplex: "half" } as RequestInit);
    expect((await h(req)).status).toBe(413);
    expect(req.body!.locked).toBe(false);
  });

  it("releases the body reader lock when the body stream errors", async () => {
    const h = createChatHandler({ router: fakeRouter });
    const body = new ReadableStream<Uint8Array>({
      pull(c) { c.error(new Error("socket reset")); },
    });
    const req = new Request("http://local/chat", { method: "POST", body, duplex: "half" } as RequestInit);
    expect((await h(req)).status).toBe(400);
    expect(req.body!.locked).toBe(false);
  });
});

describe("createChatHandler attachment URL validation and sanitization", () => {
  it("accepts valid raster data:image/* attachments and rejects unsafe or oversized attachment URLs", async () => {
    const store = memorySessionStore();
    const { adapter } = fakeAdapter([turn({ text: "seen" })]);
    const h = createChatHandler({ router: fakeRouter, store, streamAdapter: adapter });

    const validDataUrl =
      "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+X2dIAAAAASUVORK5CYII=";
    const okRes = await h(
      post({
        message: {
          content: "describe this",
          attachments: [
            { id: "a1", name: "dot.png", mimeType: "image/png", size: 68, url: validDataUrl },
          ],
        },
      }),
    );
    expect(okRes.status).toBe(200);
    await readSSE(okRes);

    const invalidCases = [
      { mimeType: "image/png", url: "javascript:alert(1)" },
      { mimeType: "text/html", url: "data:text/html;base64,PHNjcmlwdD4=" },
      { mimeType: "image/svg+xml", url: "data:image/svg+xml;base64,PHN2Zz4=" },
      { mimeType: "text/plain", url: validDataUrl },
      { mimeType: "image/png", url: `https://example.com/${"x".repeat(8_200)}` },
      { mimeType: "image/png", url: `data:image/png;base64,${"A".repeat(524_300)}` },
    ];
    for (const bad of invalidCases) {
      const res = await h(
        post({
          message: {
            content: "bad attachment",
            attachments: [{ id: "bad", name: "x", size: 10, ...bad }],
          },
        }),
      );
      expect(res.status, `expected 400 for ${bad.url.slice(0, 32)}`).toBe(400);
    }
  });

  it("strips unsafe stored attachment URLs in storedToUiMessages while preserving safe ones", () => {
    const validDataUrl = "data:image/png;base64,iVBORw0KGgo=";
    const mapped = storedToUiMessages([
      {
        id: "u1",
        role: "user",
        content: "check files",
        createdAt: 1,
        attachments: [
          { id: "safe-img", name: "a.png", mimeType: "image/png", size: 10, url: validDataUrl },
          { id: "xss", name: "b.png", mimeType: "image/png", size: 10, url: "javascript:alert(1)" },
          { id: "svg", name: "c.svg", mimeType: "image/svg+xml", size: 10, url: "data:image/svg+xml;base64,PHN2Zz4=" },
          { id: "html", name: "d.html", mimeType: "text/html", size: 10, url: "data:text/html;base64,PHNjcmlwdD4=" },
        ],
      },
    ]);

    expect(mapped[0]?.attachments).toEqual([
      { id: "safe-img", name: "a.png", mimeType: "image/png", size: 10, url: validDataUrl },
      { id: "xss", name: "b.png", mimeType: "image/png", size: 10 },
      { id: "svg", name: "c.svg", mimeType: "image/svg+xml", size: 10 },
      { id: "html", name: "d.html", mimeType: "text/html", size: 10 },
    ]);
  });

  it("shares the session concurrency lock when createChatHandler reuses a pre-built ChatEngine", async () => {
    const store = memorySessionStore<undefined>();
    const { id: sessionId } = await store.create(undefined);
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    let started!: () => void;
    const inTurn = new Promise<void>((resolve) => { started = resolve; });

    const adapter: RouterStreamAdapter = async (input) => {
      started();
      await gate;
      input.onText("done");
      return turn({ text: "done" });
    };

    const engine = createChatEngine({ router: fakeRouter, store, streamAdapter: adapter });
    const handler = createChatHandler({ engine, heartbeatMs: 0 });

    const restResponse = await handler(post({ sessionId, message: { content: "from rest" } }));
    expect(restResponse.status).toBe(200);
    await inTurn;

    const iter = engine.streamTurn(undefined, { sessionId, message: { content: "from engine" } });
    await expect(iter.next()).rejects.toMatchObject({ status: 409, code: "busy" });

    release();
    const events = await readSSE(restResponse);
    expect(events.at(-1)).toMatchObject({ type: "done" });

    // Rejects a fake engine not produced by createChatEngine()
    expect(() =>
      createChatHandler({
        engine: {
          streamTurn: async function* () {},
          listSessions: async () => [],
          getSession: async () => null,
          deleteSession: async () => false,
          renameSession: async () => false,
        },
      }),
    ).toThrow(TypeError);
  });
});

import { describe, expect, it, vi } from "vitest";
import { createRouter, custom, memoryUsageLedger } from "../../../src/ai/index.js";
import type { Catalog, CompletionRequest, Router, RouterStatus, Transport } from "../../../src/ai/types.js";
import type {
  AiModelOverride,
  AiSettingsSnapshot,
  ChatEvent,
  ChatRequest,
  ChatSessionSummary,
  MediaPart,
  UiMessage,
} from "../../../src/chat/protocol.js";
import {
  AiSettingsError,
  buildAiSettingsSnapshot,
  ChatEngineError,
  ChatSessionNotFoundError,
  createAiSettingsService,
  createChatEngine,
  createChatHandler,
  createChatSessionsHandler,
  memorySessionStore,
  storedToUiMessages,
  type ChatEngine,
  type ChatSessionStore,
  type StoredChatMessage,
} from "../../../src/chat/server/index.js";
import { memorySessionControls } from "../../../src/chat/server/stores/memory.js";
import { fakeRouter, readSSE } from "./fakes.js";

interface UserCtx {
  userId: string;
}

function makeStreamingTransport(textChunks: readonly string[], usage = { inputTokens: 12, outputTokens: 8, totalTokens: 20 }): Transport {
  return {
    async complete(req) {
      return {
        route: req.route,
        text: textChunks.join(""),
        toolCalls: [],
        finishReason: "stop",
        usage,
      };
    },
    async *stream(req) {
      yield { type: "start", route: req.route };
      for (const text of textChunks) {
        yield { type: "text-delta", text };
      }
      yield { type: "finish", route: req.route, reason: "stop", usage };
    },
  };
}

describe("ChatSessionStore.delete and StoredChatMessage.media", () => {
  it("enforces principal isolation on delete and removes deleted sessions from load and list", async () => {
    let seq = 0;
    const store = memorySessionStore<UserCtx>({
      principal: (ctx) => ctx.userId,
      idFactory: () => `sess-${++seq}`,
    });

    const alice: UserCtx = { userId: "alice" };
    const bob: UserCtx = { userId: "bob" };
    const { id } = await store.create(alice);
    await store.append(alice, id, [
      { id: "m1", role: "user", content: "Hello from Alice", createdAt: 1000 },
    ]);

    expect(await store.delete(alice, "does-not-exist")).toBe(false);
    expect(await store.delete(bob, id)).toBe(false);
    expect(await store.load(alice, id)).toHaveLength(1);

    expect(await store.delete(alice, id)).toBe(true);
    expect(await store.load(alice, id)).toBeNull();
    expect(await store.list(alice)).toEqual([]);
    expect(await store.delete(alice, id)).toBe(false);
  });

  it("handles delete safely while a session is pinned for an active turn", async () => {
    const store = memorySessionStore<UserCtx>({
      principal: (ctx) => ctx.userId,
      idFactory: () => "pinned-1",
    });

    const alice: UserCtx = { userId: "alice" };
    const bob: UserCtx = { userId: "bob" };
    const { id } = await store.create(alice);
    await store.append(alice, id, [
      { id: "m1", role: "user", content: "In-flight turn", createdAt: 1000 },
    ]);

    const controls = memorySessionControls(store);
    controls?.pin("alice", id);

    expect(await store.delete(bob, id)).toBe(false);
    expect(await store.load(alice, id)).toHaveLength(1);

    expect(await store.delete(alice, id)).toBe(true);
    expect(await store.load(alice, id)).toBeNull();
    expect(await store.list(alice)).toEqual([]);

    expect(() => controls?.unpin("alice", id)).not.toThrow();
    expect(await store.load(alice, id)).toBeNull();
  });

  it("preserves StoredChatMessage.media through append and load as cloned copies", async () => {
    const store = memorySessionStore<UserCtx>({
      principal: (ctx) => ctx.userId,
      idFactory: () => "media-1",
    });
    const alice: UserCtx = { userId: "alice" };
    const { id } = await store.create(alice);

    const media: MediaPart[] = [
      {
        type: "media",
        id: "img-1",
        kind: "image",
        url: "/a.png",
        alt: "Generated chart",
        width: 800,
        height: 600,
        meta: { seed: 42 },
      },
    ];
    const message: StoredChatMessage = {
      id: "m1",
      role: "assistant",
      content: "Here is your image",
      createdAt: 1000,
      media,
    };

    await store.append(alice, id, [message]);
    media[0]!.alt = "mutated";

    const loaded = await store.load(alice, id);
    expect(loaded).toHaveLength(1);
    expect(loaded![0]!.media).toEqual([
      {
        type: "media",
        id: "img-1",
        kind: "image",
        url: "/a.png",
        alt: "Generated chart",
        width: 800,
        height: 600,
        meta: { seed: 42 },
      },
    ]);
  });

  it("isolates pins by session instance across delete+recreate with the same ID and notifies onDelete listeners", async () => {
    const ids = ["same-id", "same-id", "other-id"];
    let index = 0;
    const store = memorySessionStore<UserCtx>({
      principal: (ctx) => ctx.userId,
      maxSessions: 1,
      idFactory: () => ids[index++] ?? `extra-${index}`,
    });
    const alice: UserCtx = { userId: "alice" };
    const controls = memorySessionControls(store)!;
    const deletedEvents: Array<[string | symbol, string]> = [];
    const unsubscribe = controls.onDelete((scope, id) => {
      deletedEvents.push([scope, id]);
    });

    const first = await store.create(alice);
    expect(first.id).toBe("same-id");
    const pinOld = controls.pin("alice", "same-id");
    expect(pinOld).toBeDefined();

    expect(await store.delete(alice, "same-id")).toBe(true);
    expect(deletedEvents).toEqual([["alice", "same-id"]]);

    const recreated = await store.create(alice);
    expect(recreated.id).toBe("same-id");
    await store.append(alice, "same-id", [
      { id: "fresh", role: "user", content: "Fresh session", createdAt: 2000 },
    ]);
    const pinNew = controls.pin("alice", "same-id");
    expect(pinNew).toBeDefined();

    // Releasing the old session's pin must NOT unpin the newly recreated session with the same ID.
    controls.unpin("alice", "same-id", pinOld);
    await store.create(alice); // creates "other-id", triggering eviction check against maxSessions=1
    expect(await store.load(alice, "same-id")).toEqual([
      { id: "fresh", role: "user", content: "Fresh session", createdAt: 2000 },
    ]);

    // Releasing the new pin restores normal eviction.
    controls.unpin("alice", "same-id", pinNew);
    expect(await store.list(alice)).toHaveLength(1);

    unsubscribe();
    await store.delete(alice, "other-id");
    expect(deletedEvents).toHaveLength(1);
  });
});

describe("createChatSessionsHandler", () => {
  it.each(["sync", "async"] as const)(
    "rejects a %s undefined authorization result before listing sessions",
    async (mode) => {
      const store = memorySessionStore();
      const authorize = vi.fn(() =>
        mode === "sync" ? undefined : Promise.resolve(undefined),
      );
      const handler = createChatSessionsHandler({ store, authorize });
      const list = vi.spyOn(store, "list");

      const res = await handler(new Request("http://local/"));

      expect(res.status).toBe(401);
      expect(await res.json()).toMatchObject({
        error: { code: "unauthorized", retryable: false },
      });
      expect(authorize).toHaveBeenCalledTimes(1);
      expect(list).not.toHaveBeenCalled();
    },
  );
  it("handles GET /, GET /:id (preserving media, reasoning, tools, attachments), DELETE /:id, 404, 405, and authorize", async () => {
    const store = memorySessionStore<UserCtx>({
      principal: (ctx) => ctx.userId,
      idFactory: () => "sess-1",
    });
    const alice: UserCtx = { userId: "alice" };
    const { id } = await store.create(alice);

    await store.append(alice, id, [
      {
        id: "m-user",
        role: "user",
        content: "Plot my metrics",
        createdAt: 1000,
        attachments: [
          { id: "att-1", name: "metrics.csv", mimeType: "text/csv", size: 256 },
        ],
      },
      {
        id: "m-asst",
        role: "assistant",
        content: "Here is your chart",
        reasoning: "Summarizing metrics before rendering",
        createdAt: 1001,
        toolCalls: [{ id: "tc-1", name: "render_chart", args: { kind: "bar" } }],
        media: [{ type: "media", kind: "image", url: "/a.png", alt: "Chart A" }],
      },
      {
        id: "m-tool",
        role: "tool",
        content: "Rendered bar chart",
        createdAt: 1002,
        toolCallId: "tc-1",
        toolName: "render_chart",
        ok: true,
      },
    ]);

    const handler = createChatSessionsHandler<UserCtx>({
      store,
      basePath: "/api/sessions",
      authorize: (req) => {
        const userId = req.headers.get("x-user");
        return userId ? { userId } : null;
      },
    });

    const unauthRes = await handler(new Request("http://local/api/sessions"));
    expect(unauthRes.status).toBe(401);
    expect(unauthRes.headers.get("cache-control")).toBe("no-store");

    const listRes = await handler(
      new Request("http://local/api/sessions", { headers: { "x-user": "alice" } }),
    );
    expect(listRes.status).toBe(200);
    expect(listRes.headers.get("cache-control")).toBe("no-store");
    const listBody = (await listRes.json()) as { sessions: ChatSessionSummary[] };
    expect(listBody.sessions).toHaveLength(1);
    expect(listBody.sessions[0]).toMatchObject({
      id: "sess-1",
      title: "Plot my metrics",
      messageCount: 3,
    });

    const getRes = await handler(
      new Request("http://local/api/sessions/sess-1", { headers: { "x-user": "alice" } }),
    );
    expect(getRes.status).toBe(200);
    expect(getRes.headers.get("cache-control")).toBe("no-store");
    const detail = (await getRes.json()) as { id: string; messages: UiMessage[] };
    expect(detail.id).toBe("sess-1");
    expect(detail.messages).toHaveLength(2);

    const userMsg = detail.messages[0]!;
    expect(userMsg.role).toBe("user");
    expect(userMsg.attachments).toEqual([
      { id: "att-1", name: "metrics.csv", mimeType: "text/csv", size: 256 },
    ]);
    expect(userMsg.parts).toContainEqual({ type: "text", text: "Plot my metrics" });

    const assistantMsg = detail.messages[1]!;
    expect(assistantMsg.role).toBe("assistant");
    expect(assistantMsg.parts).toContainEqual({
      type: "reasoning",
      text: "Summarizing metrics before rendering",
    });
    expect(assistantMsg.parts).toContainEqual({
      type: "text",
      text: "Here is your chart",
    });
    expect(assistantMsg.parts).toContainEqual(
      expect.objectContaining({
        type: "tool",
        id: "tc-1",
        name: "render_chart",
        args: { kind: "bar" },
        status: "done",
      }),
    );
    expect(assistantMsg.parts).toContainEqual({
      type: "media",
      kind: "image",
      url: "/a.png",
      alt: "Chart A",
    });

    const foreignGet = await handler(
      new Request("http://local/api/sessions/sess-1", { headers: { "x-user": "bob" } }),
    );
    expect(foreignGet.status).toBe(404);

    const missingGet = await handler(
      new Request("http://local/api/sessions/missing", { headers: { "x-user": "alice" } }),
    );
    expect(missingGet.status).toBe(404);

    const methodNotAllowed = await handler(
      new Request("http://local/api/sessions", {
        method: "POST",
        headers: { "x-user": "alice" },
      }),
    );
    expect(methodNotAllowed.status).toBe(405);

    const foreignDelete = await handler(
      new Request("http://local/api/sessions/sess-1", {
        method: "DELETE",
        headers: { "x-user": "bob" },
      }),
    );
    expect(foreignDelete.status).toBe(404);

    const ownerDelete = await handler(
      new Request("http://local/api/sessions/sess-1", {
        method: "DELETE",
        headers: { "x-user": "alice" },
      }),
    );
    expect(ownerDelete.status).toBe(200);
    expect(ownerDelete.headers.get("cache-control")).toBe("no-store");
    expect(await ownerDelete.json()).toEqual({ deleted: true });

    const afterDeleteList = await handler(
      new Request("http://local/api/sessions", { headers: { "x-user": "alice" } }),
    );
    expect(await afterDeleteList.json()).toEqual({ sessions: [] });
  });

  it("works at root path when basePath is omitted", async () => {
    const store = memorySessionStore({ idFactory: () => "root-1" });
    const { id } = await store.create(undefined);
    await store.append(undefined, id, [
      { id: "m1", role: "user", content: "Root session", createdAt: 1000 },
    ]);

    const handler = createChatSessionsHandler({ store });

    const listRes = await handler(new Request("http://local/"));
    expect(listRes.status).toBe(200);
    expect(await listRes.json()).toEqual({
      sessions: [expect.objectContaining({ id: "root-1", title: "Root session" })],
    });

    const getRes = await handler(new Request("http://local/root-1"));
    expect(getRes.status).toBe(200);
    expect(await getRes.json()).toMatchObject({ id: "root-1" });

    const delRes = await handler(new Request("http://local/root-1", { method: "DELETE" }));
    expect(delRes.status).toBe(200);
    expect(await delRes.json()).toEqual({ deleted: true });
  });

  it("supports custom Response from authorize, method allowlists, and strict basePath routing", async () => {
    const store = memorySessionStore<UserCtx>({
      principal: (ctx) => ctx.userId,
      idFactory: () => "enc id",
    });
    const alice: UserCtx = { userId: "alice" };
    await store.create(alice);

    const handler = createChatSessionsHandler<UserCtx>({
      store,
      basePath: "/api/sessions/",
      authorize: (req) => {
        const role = req.headers.get("x-role");
        if (role === "forbidden-return") {
          return new Response(JSON.stringify({ error: "forbidden" }), { status: 403 });
        }
        if (role === "forbidden-throw") {
          throw new Response(JSON.stringify({ error: "forbidden" }), { status: 403 });
        }
        if (role === "explode") {
          throw new Error("sk-SECRET-AUTH-CRASH");
        }
        return alice;
      },
    });

    expect((await handler(new Request("http://local/api/sessions", { headers: { "x-role": "forbidden-return" } }))).status).toBe(403);
    expect((await handler(new Request("http://local/api/sessions", { headers: { "x-role": "forbidden-throw" } }))).status).toBe(403);
    const crashRes = await handler(new Request("http://local/api/sessions", { headers: { "x-role": "explode" } }));
    expect(crashRes.status).toBe(500);
    expect(crashRes.headers.get("cache-control")).toBe("no-store");
    expect(await crashRes.text()).not.toContain("sk-SECRET-AUTH-CRASH");

    const delCollection = await handler(new Request("http://local/api/sessions", { method: "DELETE" }));
    expect(delCollection.status).toBe(405);
    expect(delCollection.headers.get("allow")).toBe("GET");

    const postItem = await handler(new Request("http://local/api/sessions/enc%20id", { method: "POST" }));
    expect(postItem.status).toBe(405);
    expect(postItem.headers.get("allow")).toBe("GET, PATCH, DELETE");

    expect((await handler(new Request("http://local/other"))).status).toBe(404);
    expect((await handler(new Request("http://local/api/sessions/a/b"))).status).toBe(404);
    expect((await handler(new Request("http://local/api/sessions/%E0%A4%A"))).status).toBe(400);

    const encodedGet = await handler(new Request("http://local/api/sessions/enc%20id"));
    expect(encodedGet.status).toBe(200);
    expect(await encodedGet.json()).toEqual({ id: "enc id", messages: [] });
  });

  it("merges multi-step tool loop assistant messages and drops unsafe media URLs in storedToUiMessages", () => {
    const ui = storedToUiMessages([
      { id: "u1", role: "user", content: "Run check", createdAt: 100 },
      {
        id: "a1",
        role: "assistant",
        content: "",
        createdAt: 101,
        toolCalls: [
          { id: "t1", name: "ok_tool", args: { x: 1 } },
          { id: "t2", name: "fail_tool", args: {} },
          { id: "t3", name: "orphan_tool", args: {} },
        ],
      },
      { id: "r1", role: "tool", toolCallId: "t1", toolName: "ok_tool", content: "all good", ok: true, createdAt: 102 },
      { id: "r2", role: "tool", toolCallId: "t2", toolName: "fail_tool", content: "Tool execution failed", ok: false, createdAt: 103 },
      {
        id: "a2",
        role: "assistant",
        content: "Finished.",
        createdAt: 104,
        media: [
          { type: "media", kind: "image", url: "javascript:alert(1)" },
          { type: "media", kind: "image", url: "/safe.png", alt: "Safe" },
        ],
      },
    ]);

    expect(ui).toHaveLength(2);
    expect(ui[1]?.parts).toEqual([
      { type: "tool", id: "t1", name: "ok_tool", args: { x: 1 }, status: "done", summary: "all good" },
      { type: "tool", id: "t2", name: "fail_tool", args: {}, status: "failed", summary: "Tool execution failed" },
      { type: "tool", id: "t3", name: "orphan_tool", args: {}, status: "failed" },
      { type: "text", text: "Finished." },
      { type: "media", kind: "image", url: "/safe.png", alt: "Safe" },
    ]);
  });

  it("returns 500 without leaking raw errors on store failures, invokes onError, sets no-store on custom auth responses, and hardens route parsing", async () => {
    const alice: UserCtx = { userId: "alice" };
    const secretErr = new Error("postgres://admin:sk-SECRET-STORE-ERR@db/pelen failed");
    const reported: Array<{ err: unknown; ctx: UserCtx }> = [];
    const failingStore: ChatSessionStore<UserCtx> = {
      async create() {
        throw secretErr;
      },
      async load() {
        throw secretErr;
      },
      async append() {
        throw secretErr;
      },
      async truncate() {
        throw secretErr;
      },
      async list() {
        throw secretErr;
      },
      async delete() {
        throw secretErr;
      },
    };

    const failingHandler = createChatSessionsHandler<UserCtx>({
      store: failingStore,
      basePath: "/api/sessions",
      authorize: (req) => {
        if (req.headers.get("x-custom-auth") === "return") {
          return new Response(JSON.stringify({ error: "denied" }), { status: 403 });
        }
        if (req.headers.get("x-custom-auth") === "throw") {
          throw new Response(JSON.stringify({ error: "auth-required" }), { status: 401 });
        }
        return alice;
      },
      onError: (err, ctx) => {
        reported.push({ err, ctx });
      },
    });

    const returned403 = await failingHandler(
      new Request("http://local/api/sessions", { headers: { "x-custom-auth": "return" } }),
    );
    expect(returned403.status).toBe(403);
    expect(returned403.headers.get("cache-control")).toBe("no-store");

    const thrown401 = await failingHandler(
      new Request("http://local/api/sessions", { headers: { "x-custom-auth": "throw" } }),
    );
    expect(thrown401.status).toBe(401);
    expect(thrown401.headers.get("cache-control")).toBe("no-store");

    for (const req of [
      new Request("http://local/api/sessions"),
      new Request("http://local/api/sessions/s1"),
      new Request("http://local/api/sessions/s1", { method: "DELETE" }),
    ]) {
      const res = await failingHandler(req);
      expect(res.status).toBe(500);
      expect(res.headers.get("cache-control")).toBe("no-store");
      const text = await res.text();
      expect(text).not.toContain("sk-SECRET-STORE-ERR");
      expect(text).not.toContain("postgres://");
    }
    expect(reported).toHaveLength(3);
    expect(reported.every((r) => r.err === secretErr && r.ctx === alice)).toBe(true);

    // parseSessionRoute edge cases (with basePath and at root)
    const store = memorySessionStore<UserCtx>({ principal: (ctx) => ctx.userId });
    const prefixed = createChatSessionsHandler<UserCtx>({
      store,
      basePath: "/api/sessions",
      authorize: () => alice,
    });
    const rootHandler = createChatSessionsHandler<UserCtx>({
      store,
      authorize: () => alice,
    });

    expect((await prefixed(new Request("http://local/api/sessions//"))).status).toBe(404);
    expect((await rootHandler(new Request("http://local//"))).status).toBe(404);
    expect((await prefixed(new Request("http://local/api/sessions/a%2Fb"))).status).toBe(400);
    expect((await prefixed(new Request("http://local/api/sessions/a%5Cb"))).status).toBe(400);
    expect((await prefixed(new Request("http://local/api/sessions/abc%00def"))).status).toBe(400);
    expect((await prefixed(new Request("http://local/api/sessions/abc%1Fdef"))).status).toBe(400);
    expect((await prefixed(new Request(`http://local/api/sessions/${"x".repeat(201)}`))).status).toBe(400);
    expect((await prefixed(new Request(`http://local/api/sessions/${"x".repeat(200)}`))).status).toBe(404);
  });
});

describe("createChatEngine", () => {
  it("streams turns with session, delta, and done events and manages sessions end-to-end", async () => {
    const ledger = memoryUsageLedger();
    const router = createRouter({
      providers: [
        custom({
          id: "mock",
          defaultModel: "mock-1",
          models: [{ id: "mock-1", name: "Mock 1" }],
          transport: makeStreamingTransport(["hello ", "engine"]),
        }),
      ],
      usage: ledger,
      budget: { providerCapsUsd: { mock: 10 }, mode: "warn" },
    });

    const store = memorySessionStore<UserCtx>({
      principal: (ctx) => ctx.userId,
    });
    const engine = createChatEngine<UserCtx>({ router, store });

    const alice: UserCtx = { userId: "alice" };
    const bob: UserCtx = { userId: "bob" };

    const events: ChatEvent[] = [];
    for await (const event of engine.streamTurn(alice, { message: { content: "hi" } })) {
      events.push(event);
    }

    const sessionEvent = events.find((e) => e.type === "session");
    expect(sessionEvent).toBeDefined();
    const sessionId = sessionEvent!.type === "session" ? sessionEvent!.sessionId : "";
    expect(sessionId.length).toBeGreaterThan(0);

    const streamedText = events
      .filter((e): e is Extract<ChatEvent, { type: "delta" }> => e.type === "delta")
      .map((e) => e.text)
      .join("");
    expect(streamedText).toBe("hello engine");
    expect(events.at(-1)).toMatchObject({
      type: "done",
      finishReason: "stop",
      route: { provider: "mock", model: "mock-1" },
    });

    const aliceSessions = await engine.listSessions(alice);
    expect(aliceSessions).toHaveLength(1);
    expect(aliceSessions[0]).toMatchObject({ id: sessionId, title: "hi" });
    expect(await engine.listSessions(bob)).toEqual([]);

    const fetched = await engine.getSession(alice, sessionId);
    expect(fetched).not.toBeNull();
    expect(fetched!.id).toBe(sessionId);
    expect(fetched!.messages).toHaveLength(2);
    expect(fetched!.messages[0]!.parts).toContainEqual({ type: "text", text: "hi" });
    expect(fetched!.messages[1]!.parts).toContainEqual({ type: "text", text: "hello engine" });
    expect(await engine.getSession(bob, sessionId)).toBeNull();

    expect(await engine.deleteSession(bob, sessionId)).toBe(false);
    expect(await engine.deleteSession(alice, sessionId)).toBe(true);
    expect(await engine.getSession(alice, sessionId)).toBeNull();
    expect(await engine.listSessions(alice)).toEqual([]);

    // Confirm usage recorded during streamTurn surfaces through createAiSettingsService
    const settings = createAiSettingsService({ router });
    const snapshot = await settings.get(undefined);
    expect(snapshot.providers[0]?.usage).toMatchObject({
      requests: 1,
      inputTokens: 12,
      outputTokens: 8,
      capUsd: 10,
    });
  });

  it("releases session locks on early generator exit and rejects concurrent or foreign turns with ChatEngineError", async () => {
    let releaseTurn!: () => void;
    const gate = new Promise<void>((resolve) => {
      releaseTurn = resolve;
    });
    const store = memorySessionStore<UserCtx>({
      principal: (ctx) => ctx.userId,
      idFactory: () => "eng-1",
    });
    const alice: UserCtx = { userId: "alice" };
    const bob: UserCtx = { userId: "bob" };
    const { id: sessionId } = await store.create(alice);

    let callCount = 0;
    const engine = createChatEngine<UserCtx>({
      router: createRouter({
        providers: [
          custom({
            id: "mock",
            defaultModel: "mock-1",
            models: [{ id: "mock-1" }],
            transport: makeStreamingTransport(["ok"]),
          }),
        ],
      }),
      store,
      streamAdapter: async (input) => {
        callCount += 1;
        input.onText(`chunk-${callCount}`);
        if (callCount === 1) {
          await new Promise<void>((resolve, reject) => {
            input.signal.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError")), { once: true });
            void gate.then(resolve);
          });
        }
        return { text: `chunk-${callCount}`, reasoning: "", toolCalls: [], finish: "stop" };
      },
    });

    const gen = engine.streamTurn(alice, { sessionId, message: { content: "first" } });
    const firstEvent = await gen.next();
    expect(firstEvent.value).toMatchObject({ type: "session", sessionId });

    await expect(
      engine.streamTurn(alice, { sessionId, message: { content: "concurrent" } }).next(),
    ).rejects.toMatchObject({ name: "ChatEngineError", code: "busy", status: 409 });

    await expect(
      engine.streamTurn(bob, { sessionId, message: { content: "foreign" } }).next(),
    ).rejects.toThrow(ChatEngineError);

    // Breaking/returning early aborts the in-flight turn and releases the lock.
    await gen.return();
    releaseTurn();

    const followUp: ChatEvent[] = [];
    for await (const event of engine.streamTurn(alice, { sessionId, message: { content: "after-cancel" } })) {
      followUp.push(event);
    }
    expect(followUp.at(-1)).toMatchObject({ type: "done", finishReason: "stop" });
  });

  it("aborts an active turn cleanly with zero stale writes when engine.deleteSession runs mid-stream", async () => {
    const store = memorySessionStore<UserCtx>({
      principal: (ctx) => ctx.userId,
      idFactory: () => "del-mid-1",
    });
    const alice: UserCtx = { userId: "alice" };
    const { id: sessionId } = await store.create(alice);
    const onError = vi.fn();

    let started!: () => void;
    const inStream = new Promise<void>((resolve) => {
      started = resolve;
    });
    let observedSignal: AbortSignal | undefined;

    const engine = createChatEngine<UserCtx>({
      router: createRouter({
        providers: [
          custom({
            id: "mock",
            defaultModel: "mock-1",
            models: [{ id: "mock-1" }],
            transport: makeStreamingTransport(["ok"]),
          }),
        ],
      }),
      store,
      onError,
      streamAdapter: async (input) => {
        observedSignal = input.signal;
        input.onText("stale-partial");
        started();
        await new Promise<void>((_, reject) => {
          input.signal.addEventListener(
            "abort",
            () => reject(new DOMException("Aborted", "AbortError")),
            { once: true },
          );
        });
        return { text: "never", reasoning: "", toolCalls: [], finish: "stop" };
      },
    });

    const gen = engine.streamTurn(alice, { sessionId, message: { content: "hello" } });
    const events: ChatEvent[] = [];
    const collect = (async () => {
      for await (const event of gen) {
        events.push(event);
      }
    })();

    await inStream;
    expect(observedSignal?.aborted).toBe(false);
    expect(await engine.deleteSession(alice, sessionId)).toBe(true);
    expect(observedSignal?.aborted).toBe(true);

    await collect;
    expect(events.at(-1)).toEqual({ type: "aborted" });
    expect(events.some((e) => e.type === "error")).toBe(false);
    expect(onError).not.toHaveBeenCalled();
    expect(await store.load(alice, sessionId)).toBeNull();
    expect(await store.list(alice)).toEqual([]);
  });

  it("aborts an active handler turn when createChatSessionsHandler deletes the shared session and blocks stale writes on delete+recreate same ID", async () => {
    const store = memorySessionStore<UserCtx>({
      principal: (ctx) => ctx.userId,
      idFactory: () => "shared-reused",
    });
    const alice: UserCtx = { userId: "alice" };
    const { id: sessionId } = await store.create(alice);
    const onError = vi.fn();

    let started!: () => void;
    const inStream = new Promise<void>((resolve) => {
      started = resolve;
    });
    let observedSignal: AbortSignal | undefined;

    const router = createRouter({
      providers: [
        custom({
          id: "mock",
          defaultModel: "mock-1",
          models: [{ id: "mock-1" }],
          transport: makeStreamingTransport(["ok"]),
        }),
      ],
    });

    const chatHandler = createChatHandler<UserCtx>({
      router,
      store,
      heartbeatMs: 0,
      authorize: () => alice,
      onError,
      streamAdapter: async (input) => {
        observedSignal = input.signal;
        input.onText("stale-from-deleted-turn");
        started();
        await new Promise<void>((_, reject) => {
          input.signal.addEventListener(
            "abort",
            () => reject(new DOMException("Aborted", "AbortError")),
            { once: true },
          );
        });
        return { text: "stale-from-deleted-turn", reasoning: "", toolCalls: [], finish: "stop" };
      },
    });
    const sessionsHandler = createChatSessionsHandler<UserCtx>({
      store,
      basePath: "/api/sessions",
      authorize: () => alice,
    });

    const streamRes = await chatHandler(
      new Request("http://local/api/chat", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ sessionId, message: { content: "old turn" } }),
      }),
    );
    expect(streamRes.status).toBe(200);
    await inStream;

    // Delete via createChatSessionsHandler on the shared store
    const delRes = await sessionsHandler(
      new Request(`http://local/api/sessions/${sessionId}`, { method: "DELETE" }),
    );
    expect(delRes.status).toBe(200);
    expect(observedSignal?.aborted).toBe(true);

    // Immediately recreate a new session with the SAME ID and write fresh state
    const recreated = await store.create(alice);
    expect(recreated.id).toBe(sessionId);
    await store.append(alice, sessionId, [
      { id: "fresh-1", role: "user", content: "brand new session", createdAt: 5000 },
    ]);

    const events = await readSSE(streamRes);
    expect(events.at(-1)).toEqual({ type: "aborted" });
    expect(events.some((e) => e.type === "error")).toBe(false);
    expect(onError).not.toHaveBeenCalled();

    // The recreated session must contain ONLY the fresh message (zero stale writes from the deleted turn)
    expect(await store.load(alice, sessionId)).toEqual([
      { id: "fresh-1", role: "user", content: "brand new session", createdAt: 5000 },
    ]);
  });

  it("treats mid-turn ChatSessionNotFoundError on a custom store as a clean abort without calling onError", async () => {
    const alice: UserCtx = { userId: "alice" };
    const onError = vi.fn();
    let appendCalls = 0;
    const customStore: ChatSessionStore<UserCtx> = {
      principal: (ctx) => ctx.userId,
      async create() {
        return { id: "custom-1" };
      },
      async load() {
        return [];
      },
      async append() {
        appendCalls += 1;
        if (appendCalls >= 2) {
          throw new ChatSessionNotFoundError();
        }
      },
      async truncate() {},
      async list() {
        return [];
      },
      async delete() {
        return true;
      },
    };

    const engine = createChatEngine<UserCtx>({
      router: createRouter({
        providers: [
          custom({
            id: "mock",
            defaultModel: "mock-1",
            models: [{ id: "mock-1" }],
            transport: makeStreamingTransport(["hello"]),
          }),
        ],
      }),
      store: customStore,
      onError,
    });

    const events: ChatEvent[] = [];
    for await (const event of engine.streamTurn(alice, {
      sessionId: "custom-1",
      message: { content: "hi" },
    })) {
      events.push(event);
    }

    expect(events.at(-1)).toEqual({ type: "aborted" });
    expect(events.some((e) => e.type === "error")).toBe(false);
    expect(onError).not.toHaveBeenCalled();
  });
});

describe("createAiSettingsService and buildAiSettingsSnapshot telemetry", () => {
  const fixedNow = () => new Date("2025-02-03T04:05:06.000Z");

  const mockUsage = {
    requests: 3,
    inputTokens: 300,
    outputTokens: 150,
    estimatedCostUsd: 0.04,
    capUsd: 5,
    utilization: 0.008,
    exceeded: false,
  };

  const mockRateLimits = {
    limitRequests: 100,
    remainingRequests: 97,
    resetRequests: "12s",
    limitTokens: 100_000,
    remainingTokens: 98_500,
    resetTokens: "12s",
    resetAt: "2025-02-03T04:05:18.000Z",
    remainingCredits: 500,
    balanceUsd: 42.5,
    updatedAt: "2025-02-03T04:05:06.000Z",
  };

  function makeTelemetryRouter(): Router {
    const providerWithSecrets = Object.assign(
      {
        provider: "openai",
        configured: true,
        defaultModel: "gpt-x",
        cooldowns: [],
        health: "ready" as const,
        usage: mockUsage,
        rateLimits: mockRateLimits,
      },
      { apiKey: "sk-SECRET-NEVER-LEAK" },
    );

    const status: RouterStatus = {
      providers: [providerWithSecrets],
      ladder: ["openai"],
    };

    const catalog: Catalog = {
      models: [
        { provider: "openai", id: "gpt-x", name: "GPT X", allowed: true, capabilities: { tools: true } },
        { provider: "openai", id: "gpt-y", name: "GPT Y", allowed: true, capabilities: { images: true } },
        { provider: "openai", id: "gpt-denied", allowed: false },
      ],
    };

    return {
      status: async () => status,
      listModels: async () => catalog,
      complete: async () => {
        throw new Error("unused");
      },
      stream: () => {
        throw new Error("unused");
      },
      completeObject: async () => {
        throw new Error("unused");
      },
      transcribe: async () => {
        throw new Error("unused");
      },
    };
  }

  it("surfaces usage and rateLimits in buildAiSettingsSnapshot without leaking secrets", async () => {
    const router = makeTelemetryRouter();
    const snapshot: AiSettingsSnapshot = await buildAiSettingsSnapshot(router, null, {
      defaults: { provider: "openai", model: "gpt-x" },
      now: fixedNow,
    });

    expect(snapshot.providers[0]?.usage).toEqual(mockUsage);
    expect(snapshot.providers[0]?.rateLimits).toEqual(mockRateLimits);
    expect(JSON.stringify(snapshot)).not.toContain("sk-SECRET-NEVER-LEAK");
    expect(JSON.stringify(snapshot)).not.toContain("apiKey");
  });

  it("supports get, setOverride, validation, and resetOverride per principal", async () => {
    const router = makeTelemetryRouter();
    const overrides = new Map<string, AiModelOverride | null>();

    const service = createAiSettingsService<UserCtx>({
      router,
      getOverride: (ctx) => overrides.get(ctx.userId) ?? null,
      setOverride: (ctx, override) => {
        overrides.set(ctx.userId, override);
      },
      defaults: { provider: "openai", model: "gpt-x" },
      now: fixedNow,
    });

    const alice: UserCtx = { userId: "alice" };
    const bob: UserCtx = { userId: "bob" };

    const initial = await service.get(alice);
    expect(initial).toMatchObject({
      source: "defaults",
      override: null,
      effective: { provider: "openai", model: "gpt-x" },
    });
    expect(initial.providers[0]?.usage).toEqual(mockUsage);
    expect(initial.providers[0]?.rateLimits).toEqual(mockRateLimits);

    const updated = await service.setOverride(alice, { provider: "openai", model: "gpt-y" });
    expect(updated).toMatchObject({
      source: "override",
      override: { provider: "openai", model: "gpt-y" },
      effective: { provider: "openai", model: "gpt-y" },
    });
    expect((await service.get(alice)).override).toEqual({ provider: "openai", model: "gpt-y" });
    expect((await service.get(bob)).override).toBeNull();

    await expect(
      service.setOverride(alice, { provider: "openai", model: "gpt-denied" }),
    ).rejects.toThrow();
    expect((await service.get(alice)).override).toEqual({ provider: "openai", model: "gpt-y" });

    const reset = await service.resetOverride(alice);
    expect(reset).toMatchObject({
      source: "defaults",
      override: null,
      effective: { provider: "openai", model: "gpt-x" },
    });
    expect((await service.get(alice)).override).toBeNull();

    await expect(
      service.setOverride(alice, { provider: "  ", model: "gpt-x" }),
    ).rejects.toMatchObject({ name: "AiSettingsError", code: "invalid_request", status: 400 });
    await expect(
      service.setOverride(alice, { provider: "openai", model: "gpt-denied" }),
    ).rejects.toBeInstanceOf(AiSettingsError);
  });

  it("strips extra/secret fields nested on provider usage and rateLimits", async () => {
    const leakyRouter: Router = {
      status: async () => ({
        providers: [
          {
            provider: "openai",
            configured: true,
            defaultModel: "gpt-x",
            cooldowns: [],
            health: "ready",
            usage: Object.assign({}, mockUsage, { rawSecret: "sk-USAGE-LEAK" }),
            rateLimits: Object.assign({}, mockRateLimits, { rawHeaders: "Bearer sk-HEADER-LEAK" }),
          },
        ],
        ladder: ["openai"],
      }),
      listModels: async () => ({
        models: [{ provider: "openai", id: "gpt-x", allowed: true }],
      }),
      complete: async () => {
        throw new Error("unused");
      },
      stream: () => {
        throw new Error("unused");
      },
      completeObject: async () => {
        throw new Error("unused");
      },
      transcribe: async () => {
        throw new Error("unused");
      },
    };

    const snapshot = await buildAiSettingsSnapshot(leakyRouter, null, { now: fixedNow });
    expect(snapshot.providers[0]?.usage).toEqual(mockUsage);
    expect(snapshot.providers[0]?.rateLimits).toEqual(mockRateLimits);
    const serialized = JSON.stringify(snapshot);
    expect(serialized).not.toContain("sk-USAGE-LEAK");
    expect(serialized).not.toContain("sk-HEADER-LEAK");
    expect(serialized).not.toContain("rawHeaders");
  });

  it("rejects setOverride and resetOverride immediately on read-only service without invoking router", async () => {
    const status = vi.fn<Router["status"]>(async () => ({
      providers: [],
      ladder: [],
    }));
    const listModels = vi.fn<Router["listModels"]>(async () => ({
      models: [],
    }));
    const router: Router = {
      status,
      listModels,
      complete: async () => {
        throw new Error("unused");
      },
      stream: () => {
        throw new Error("unused");
      },
      completeObject: async () => {
        throw new Error("unused");
      },
      transcribe: async () => {
        throw new Error("unused");
      },
    };

    const readOnly = createAiSettingsService({ router });
    await expect(
      readOnly.setOverride(undefined, { provider: "openai", model: "gpt-x" }),
    ).rejects.toThrow("setOverride callback is not configured.");
    await expect(readOnly.resetOverride(undefined)).rejects.toThrow(
      "setOverride callback is not configured.",
    );
    expect(listModels).not.toHaveBeenCalled();
    expect(status).not.toHaveBeenCalled();
  });
});

describe("createChatEngine resolveRouting", () => {
  const alice: UserCtx = { userId: "alice" };
  const ladder = [
    { provider: "alpha", model: "alpha-live" },
    { provider: "beta", model: "beta-default" },
  ];

  const echoTool = {
    name: "echo",
    description: "Echo the request.",
    parameters: {},
    execute: async () => ({ ok: true }),
  };

  function makeRecordingRouter(
    requests: CompletionRequest[],
    withToolRound = false,
  ): Router {
    return {
      status: async () => ({ providers: [] }),
      listModels: async () => ({ models: [] }),
      complete: async () => {
        throw new Error("unused");
      },
      completeObject: async () => {
        throw new Error("unused");
      },
      transcribe: async () => {
        throw new Error("unused");
      },
      stream(request: CompletionRequest) {
        requests.push(request);
        const round = requests.length;
        const route = { provider: "mock", model: "mock-1" };
        return (async function* () {
          if (withToolRound && round === 1) {
            yield { type: "tool-call" as const, toolCall: { id: "call-1", name: "echo", arguments: "{}" } };
            yield { type: "finish" as const, route, reason: "tool_calls" as const };
            return;
          }
          yield { type: "start" as const, route };
          yield { type: "text-delta" as const, text: "done" };
          yield { type: "finish" as const, route, reason: "stop" as const };
        })();
      },
    };
  }

  function makeStore() {
    return memorySessionStore<UserCtx>({ principal: (ctx) => ctx.userId });
  }

  async function collect(
    engine: ChatEngine<UserCtx>,
    ctx: UserCtx,
    chatRequest: ChatRequest,
  ): Promise<ChatEvent[]> {
    const events: ChatEvent[] = [];
    for await (const event of engine.streamTurn(ctx, chatRequest)) {
      events.push(event);
    }
    return events;
  }

  it("resolves routing once per turn and forwards the same ladder to both tool rounds", async () => {
    const requests: CompletionRequest[] = [];
    const resolveRouting = vi.fn(async () => ({ ladder }));
    const engine = createChatEngine<UserCtx>({
      router: makeRecordingRouter(requests, true),
      store: makeStore(),
      tools: [echoTool],
      resolveRouting,
    });

    const events = await collect(engine, alice, { message: { content: "hi" } });

    expect(events.at(-1)).toMatchObject({ type: "done" });
    expect(resolveRouting).toHaveBeenCalledTimes(1);
    expect(resolveRouting).toHaveBeenCalledWith(alice);
    expect(requests).toHaveLength(2);
    expect(requests[0]?.ladder).toEqual(ladder);
    expect(requests[1]?.ladder).toEqual(ladder);
  });

  it("prefers an explicit route over resolveRouting", async () => {
    const requests: CompletionRequest[] = [];
    const resolveRouting = vi.fn(async () => ({ ladder }));
    const engine = createChatEngine<UserCtx>({
      router: makeRecordingRouter(requests),
      store: makeStore(),
      route: () => ({ provider: "pinned", model: "pinned-1" }),
      resolveRouting,
    });

    await collect(engine, alice, { message: { content: "hi" } });

    expect(requests[0]).toMatchObject({ provider: "pinned", model: "pinned-1" });
    expect(requests[0]?.ladder).toBeUndefined();
    expect(resolveRouting).not.toHaveBeenCalled();
  });

  it("prefers an agent route over resolveRouting", async () => {
    const requests: CompletionRequest[] = [];
    const resolveRouting = vi.fn(async () => ({ ladder }));
    const engine = createChatEngine<UserCtx>({
      router: makeRecordingRouter(requests),
      store: makeStore(),
      agent: {
        name: "routed",
        systemPrompt: "You are routed.",
        tools: [],
        guardrails: { input: [], output: [], tool: [] },
        route: () => ({ provider: "agent-route", model: "agent-model" }),
      },
      resolveRouting,
    });

    await collect(engine, alice, { message: { content: "hi" } });

    expect(requests[0]).toMatchObject({ provider: "agent-route", model: "agent-model" });
    expect(requests[0]?.ladder).toBeUndefined();
    expect(resolveRouting).not.toHaveBeenCalled();
  });

  it("lets a resolveRouting override win over a resolveRouting ladder", async () => {
    const requests: CompletionRequest[] = [];
    const engine = createChatEngine<UserCtx>({
      router: makeRecordingRouter(requests),
      store: makeStore(),
      resolveRouting: async () => ({
        override: { provider: "pin", model: "pin-1" },
        ladder,
      }),
    });

    await collect(engine, alice, { message: { content: "hi" } });

    expect(requests[0]).toMatchObject({ provider: "pin", model: "pin-1" });
    expect(requests[0]?.ladder).toBeUndefined();
  });

  it("forwards a resolveRouting ladder without pinning a route", async () => {
    const requests: CompletionRequest[] = [];
    const engine = createChatEngine<UserCtx>({
      router: makeRecordingRouter(requests),
      store: makeStore(),
      resolveRouting: async () => ({ ladder }),
    });

    await collect(engine, alice, { message: { content: "hi" } });

    expect(requests[0]?.ladder).toEqual(ladder);
    expect(requests[0]?.provider).toBeUndefined();
    expect(requests[0]?.model).toBeUndefined();
  });

  it("falls back to the deployment default when resolveRouting returns nothing", async () => {
    const requests: CompletionRequest[] = [];
    const engine = createChatEngine<UserCtx>({
      router: makeRecordingRouter(requests),
      store: makeStore(),
      resolveRouting: async () => ({}),
    });

    await collect(engine, alice, { message: { content: "hi" } });

    expect(requests[0]?.ladder).toBeUndefined();
    expect(requests[0]?.provider).toBeUndefined();
    expect(requests[0]?.model).toBeUndefined();
  });

  it("reports resolveRouting failures as a sanitized error and releases the session lock", async () => {
    const requests: CompletionRequest[] = [];
    const raw = new Error("ladder read failed sk-ROUTE-SECRET");
    const onError = vi.fn();
    let fail = true;
    const resolveRouting = vi.fn(async () => {
      if (fail) {
        fail = false;
        throw raw;
      }
      return {};
    });
    const store = memorySessionStore<UserCtx>({
      principal: (ctx) => ctx.userId,
      idFactory: () => "resolve-fail-1",
    });
    const engine = createChatEngine<UserCtx>({
      router: makeRecordingRouter(requests),
      store,
      onError,
      resolveRouting,
    });
    const session = await store.create(alice);

    const failure = await engine
      .streamTurn(alice, { sessionId: session.id, message: { content: "first" } })
      .next()
      .then(
        () => null,
        (err: unknown) => err,
      );

    expect(failure).toBeInstanceOf(ChatEngineError);
    expect(failure).toMatchObject({ code: "internal", status: 500 });
    expect(String((failure as Error).message)).not.toContain("sk-ROUTE-SECRET");
    expect(String((failure as Error).message)).toBe("Something went wrong. Please try again.");
    expect(onError).toHaveBeenCalledTimes(1);
    expect(onError.mock.calls[0]?.[0]).toBe(raw);
    expect(onError.mock.calls[0]?.[1]).toEqual(alice);
    expect(requests).toHaveLength(0);

    // The failed turn released the session lock, so the next turn can proceed.
    const events = await collect(engine, alice, {
      sessionId: session.id,
      message: { content: "second" },
    });
    expect(events.at(-1)).toMatchObject({ type: "done" });
    expect(requests).toHaveLength(1);
  });
});

describe("ChatEngine.renameSession", () => {
  const alice: UserCtx = { userId: "alice" };
  const bob: UserCtx = { userId: "bob" };
  const makeStore = () =>
    memorySessionStore<UserCtx>({ principal: (ctx) => ctx.userId, idFactory: () => "sess-1" });

  it("normalizes the title and isolates principals", async () => {
    const store = makeStore();
    const { id } = await store.create(alice);
    const engine = createChatEngine<UserCtx>({ router: fakeRouter, store });
    expect(await engine.renameSession(alice, id, "  Launch \n plan ")).toBe(true);
    expect((await engine.listSessions(alice))[0]!.title).toBe("Launch plan");
    expect(await engine.renameSession(bob, id, "Mine now")).toBe(false);
    expect(await engine.renameSession(alice, "missing", "Nope")).toBe(false);
  });

  it.each([
    ["sess-1", "   "],
    ["sess-1", "x".repeat(201)],
    ["", "Valid"],
    ["x".repeat(201), "Valid"],
  ])("rejects id %j with title %j before calling the store", async (id, title) => {
    const store = makeStore();
    const rename = vi.spyOn(store, "rename");
    const engine = createChatEngine<UserCtx>({ router: fakeRouter, store });
    await expect(engine.renameSession(alice, id, title)).rejects.toMatchObject({
      code: "invalid_request",
      status: 400,
      safeError: { code: "bad_request", retryable: false },
    });
    expect(rename).not.toHaveBeenCalled();
  });

  it("reports a store without rename as unsupported", async () => {
    const store = { ...makeStore() };
    delete store.rename;
    const engine = createChatEngine<UserCtx>({ router: fakeRouter, store });
    const error = await engine.renameSession(alice, "sess-1", "Valid").catch((err: unknown) => err);
    expect(error).toBeInstanceOf(ChatEngineError);
    expect(error).toMatchObject({ code: "unsupported", status: 501 });
  });

  it("renames during an active turn without aborting it", async () => {
    const store = makeStore();
    const { id } = await store.create(alice);
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    let started!: () => void;
    const inTurn = new Promise<void>((resolve) => { started = resolve; });
    const engine = createChatEngine<UserCtx>({
      router: fakeRouter,
      store,
      streamAdapter: async (input) => {
        started();
        await gate;
        input.onText("done");
        return { text: "done", reasoning: "", toolCalls: [], finish: "stop" };
      },
    });
    const events: ChatEvent[] = [];
    const turn = (async () => {
      for await (const event of engine.streamTurn(alice, { sessionId: id, message: { content: "hi" } })) {
        events.push(event);
      }
    })();
    await inTurn;
    expect(await engine.renameSession(alice, id, "Renamed live")).toBe(true);
    release();
    await turn;
    expect(events.at(-1)).toMatchObject({ type: "done" });
    expect((await store.list(alice))[0]).toMatchObject({ title: "Renamed live", messageCount: 2 });
  });
});

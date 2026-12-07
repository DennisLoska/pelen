import { describe, expect, it } from "vitest";
import { createRouter, custom, memoryUsageLedger } from "../../../src/ai/index.js";
import type { Catalog, Router, RouterStatus, Transport } from "../../../src/ai/types.js";
import type {
  AiModelOverride,
  AiSettingsSnapshot,
  ChatEvent,
  ChatSessionSummary,
  MediaPart,
  UiMessage,
} from "../../../src/chat/protocol.js";
import {
  AiSettingsError,
  buildAiSettingsSnapshot,
  ChatEngineError,
  createAiSettingsService,
  createChatEngine,
  createChatSessionsHandler,
  memorySessionStore,
  storedToUiMessages,
  type StoredChatMessage,
} from "../../../src/chat/server/index.js";
import { memorySessionControls } from "../../../src/chat/server/stores/memory.js";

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
});

describe("createChatSessionsHandler", () => {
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
    expect(postItem.headers.get("allow")).toBe("GET, DELETE");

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
    };

    const snapshot = await buildAiSettingsSnapshot(leakyRouter, null, { now: fixedNow });
    expect(snapshot.providers[0]?.usage).toEqual(mockUsage);
    expect(snapshot.providers[0]?.rateLimits).toEqual(mockRateLimits);
    const serialized = JSON.stringify(snapshot);
    expect(serialized).not.toContain("sk-USAGE-LEAK");
    expect(serialized).not.toContain("sk-HEADER-LEAK");
    expect(serialized).not.toContain("rawHeaders");
  });
});

import { describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { createRouter, custom } from "../../src/ai/index.js";
import type { Transport } from "../../src/ai/types.js";
import type { ChatEvent } from "../../src/chat/protocol.js";
import {
  createAiSettingsService,
  createChatEngine,
  createChatHandler,
  memorySessionStore,
  type AiSettingsService,
  type ChatEngine,
  type StoredChatMessage,
} from "../../src/chat/server/index.js";
import {
  ChatAttachmentRefSchema,
  ChatEventSchema,
  createPelenClient,
  StoredChatMessageSchema,
  trpcAiSettingsClient,
  trpcChatTransport,
  trpcSystemTelemetryClient,
} from "../../src/rpc/index.js";
import {
  createAiSettingsTrpcRouter,
  createChatTrpcRouter,
  createPelenFetchHandler,
  createPelenRouter,
  createPelenTrpc,
  createSystemTrpcRouter,
  zodChatTool,
} from "../../src/rpc/server/index.js";
import { createSystemSampler } from "../../src/system/server/index.js";
import type { SystemSnapshot } from "../../src/system/types.js";

function makeSnapshot(timestamp: number): SystemSnapshot {
  return {
    timestamp,
    platform: "linux",
    uptimeSec: 120,
    cpu: { usagePercent: 20, cores: [20], loadAvg: [0.1, 0.2, 0.3] },
    memory: {
      totalBytes: 1024,
      usedBytes: 512,
      freeBytes: 512,
      cachedBytes: 128,
      swapTotalBytes: 0,
      swapUsedBytes: 0,
    },
    gpus: [],
    disks: [],
  };
}

function makeIdleTransport(): Transport {
  return {
    async complete(req) {
      return { route: req.route, text: "ok", toolCalls: [], finishReason: "stop" };
    },
    async *stream(req) {
      yield { type: "start", route: req.route };
      yield { type: "finish", route: req.route, reason: "stop" };
    },
  };
}

describe("pelen/rpc edge cases", () => {
  it("enforces maxBodyBytes on chunked ReadableStream bodies without Content-Length and cancels early", async () => {
    const sampler = createSystemSampler({
      minIntervalMs: 0,
      probe: { sample: async () => makeSnapshot(1000) },
    });
    const appRouter = createPelenRouter({
      system: createSystemTrpcRouter({ sampler }),
    });
    const handler = createPelenFetchHandler({
      router: appRouter,
      endpoint: "/api/trpc",
      maxBodyBytes: 256,
    });

    let chunksProduced = 0;
    let cancelled = false;
    const chunkedStream = new ReadableStream<Uint8Array>({
      pull(controller) {
        chunksProduced += 1;
        controller.enqueue(new Uint8Array(128).fill(65));
        if (chunksProduced >= 100) {
          controller.close();
        }
      },
      cancel() {
        cancelled = true;
      },
    });

    const req = new Request("http://local/api/trpc/system.snapshot", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: chunkedStream,
      duplex: "half",
    } as RequestInit);

    const res = await handler(req);
    expect(res.status).toBe(413);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(cancelled).toBe(true);
    expect(chunksProduced).toBeLessThan(10);
  });

  it("maps AiSettingsService errors cleanly without leaking internal secrets and supports save(null)", async () => {
    const router = createRouter({
      providers: [
        custom({
          id: "mock",
          defaultModel: "mock-1",
          models: [{ id: "mock-1", name: "Mock One" }],
          transport: makeIdleTransport(),
        }),
      ],
    });

    const readOnlyService = createAiSettingsService({ router, getOverride: () => null });
    const unavailableService: AiSettingsService = {
      async get() {
        const err = new Error("secret-db-password-leak");
        err.name = "AiSettingsUnavailableError";
        throw err;
      },
      async setOverride() {
        return await readOnlyService.get(undefined);
      },
      async resetOverride() {
        return await readOnlyService.get(undefined);
      },
    };

    const roRouter = createPelenRouter({
      aiSettings: createAiSettingsTrpcRouter({ service: readOnlyService }),
    });
    const roHandler = createPelenFetchHandler({ router: roRouter, endpoint: "/api/trpc" });
    const roClient = createPelenClient<typeof roRouter>({
      url: "http://local/api/trpc",
      fetch: (input, init) => roHandler(new Request(input, init)),
    });
    const roAiClient = trpcAiSettingsClient(roClient);

    await expect(roAiClient.save({ provider: "mock", model: "mock-1" })).rejects.toMatchObject({
      data: { code: "FORBIDDEN", httpStatus: 403 },
    });
    await expect(roAiClient.save(null)).rejects.toMatchObject({
      data: { code: "FORBIDDEN", httpStatus: 403 },
    });

    const unavailRouter = createPelenRouter({
      aiSettings: createAiSettingsTrpcRouter({ service: unavailableService }),
    });
    const unavailHandler = createPelenFetchHandler({
      router: unavailRouter,
      endpoint: "/api/trpc",
    });
    const unavailRaw: string[] = [];
    const unavailClient = createPelenClient<typeof unavailRouter>({
      url: "http://local/api/trpc",
      fetch: async (input, init) => {
        const res = await unavailHandler(new Request(input, init));
        unavailRaw.push(await res.clone().text());
        return res;
      },
    });
    await expect(trpcAiSettingsClient(unavailClient).get()).rejects.toMatchObject({
      data: { code: "SERVICE_UNAVAILABLE", httpStatus: 503 },
    });
    expect(unavailRaw.at(-1)).not.toContain("secret-db-password-leak");

    // Writable service: unknown_model -> BAD_REQUEST, save(null) -> resets override
    let override: { provider: string; model: string } | null = {
      provider: "mock",
      model: "mock-1",
    };
    const writableService = createAiSettingsService({
      router,
      getOverride: () => override,
      setOverride: (_ctx, next) => {
        override = next;
      },
    });
    const wRouter = createPelenRouter({
      aiSettings: createAiSettingsTrpcRouter({ service: writableService }),
    });
    const wHandler = createPelenFetchHandler({ router: wRouter, endpoint: "/api/trpc" });
    const wClient = createPelenClient<typeof wRouter>({
      url: "http://local/api/trpc",
      fetch: (input, init) => wHandler(new Request(input, init)),
    });
    const wAiClient = trpcAiSettingsClient(wClient);

    await expect(wAiClient.save({ provider: "mock", model: "nonexistent" })).rejects.toMatchObject({
      data: { code: "BAD_REQUEST", httpStatus: 400 },
    });
    const cleared = await wAiClient.save(null);
    expect(cleared.override).toBeNull();
    expect(cleared.source).toBe("defaults");
  });

  it("handles pre-aborted signals, ChatEngineError mapping, StoredChatMessageSchema, and zodChatTool validation", async () => {
    const router = createRouter({
      providers: [custom({ id: "mock", defaultModel: "mock-1", transport: makeIdleTransport() })],
    });
    const engine = createChatEngine({ router, store: memorySessionStore() });
    const sampler = createSystemSampler({
      minIntervalMs: 0,
      probe: { sample: async () => makeSnapshot(2000) },
    });

    const appRouter = createPelenRouter({
      chat: createChatTrpcRouter({ engine }),
      system: createSystemTrpcRouter({ sampler, intervalMs: 10 }),
    });
    const handler = createPelenFetchHandler({ router: appRouter, endpoint: "/api/trpc" });
    const client = createPelenClient<typeof appRouter>({
      url: "http://local/api/trpc",
      fetch: (input, init) => handler(new Request(input, init)),
    });

    // Pre-aborted chat transport yields aborted event cleanly
    const aborted = new AbortController();
    aborted.abort();
    const abortedEvents: ChatEvent[] = [];
    for await (const ev of trpcChatTransport(client)(
      { message: { content: "hi" } },
      aborted.signal,
    )) {
      abortedEvents.push(ev);
    }
    expect(abortedEvents).toEqual([{ type: "aborted" }]);

    // Unknown session maps ChatEngineError(not_found) to ChatEvent error
    const errEvents: ChatEvent[] = [];
    for await (const ev of trpcChatTransport(client)(
      { sessionId: "does-not-exist", message: { content: "hi" } },
      new AbortController().signal,
    )) {
      errEvents.push(ev);
    }
    expect(errEvents).toHaveLength(1);
    expect(errEvents[0]).toMatchObject({ type: "error", code: "bad_request" });
    expect(ChatEventSchema.safeParse(errEvents[0]).success).toBe(true);

    // Pre-aborted system stream yields 0 items cleanly
    const sysClient = trpcSystemTelemetryClient(client);
    const items: SystemSnapshot[] = [];
    for await (const snap of sysClient.stream!(aborted.signal)) {
      items.push(snap);
    }
    expect(items).toEqual([]);

    // StoredChatMessageSchema matches StoredChatMessage statically and validates runtime payloads
    const schemaCheck: z.ZodType<StoredChatMessage> = StoredChatMessageSchema;
    expect(
      schemaCheck.safeParse({
        id: "m-1",
        role: "assistant",
        content: "hello",
        createdAt: 1000,
        toolCalls: [{ id: "tc-1", name: "echo", args: { text: "hi" } }],
      }).success,
    ).toBe(true);

    // zodChatTool rejects invalid inputs before invoking execute
    const execSpy = vi.fn(async (input: { count: number }) => input.count * 2);
    const tool = zodChatTool({
      name: "double",
      input: z.object({ count: z.number().int().positive() }),
      execute: execSpy,
    });
    await expect(tool.run({ count: -1 }, undefined)).rejects.toThrow();
    expect(execSpy).not.toHaveBeenCalled();
    expect(await tool.run({ count: 3 }, undefined)).toBe(6);
  });

  it("handles mid-stream abort of chat.send by emitting aborted and releasing the session lock", async () => {
    let turnCount = 0;
    let firstTurnAborted = false;
    let firstTurnFinished!: () => void;
    const firstTurnDone = new Promise<void>((resolve) => {
      firstTurnFinished = resolve;
    });

    const transport: Transport = {
      async complete(req) {
        return { route: req.route, text: "ok", toolCalls: [], finishReason: "stop" };
      },
      async *stream(req) {
        turnCount += 1;
        yield { type: "start", route: req.route };
        if (turnCount === 1) {
          yield { type: "text-delta", text: "partial " };
          await new Promise<void>((resolve) => {
            if (req.signal?.aborted) {
              firstTurnAborted = true;
              resolve();
              return;
            }
            req.signal?.addEventListener(
              "abort",
              () => {
                firstTurnAborted = true;
                resolve();
              },
              { once: true },
            );
          });
          firstTurnFinished();
          throw new DOMException("Aborted", "AbortError");
        }
        yield { type: "text-delta", text: "recovered reply" };
        yield { type: "finish", route: req.route, reason: "stop" };
      },
    };

    const router = createRouter({
      providers: [custom({ id: "mock", defaultModel: "mock-1", transport })],
    });
    const engine = createChatEngine({ router, store: memorySessionStore() });
    const appRouter = createPelenRouter({
      chat: createChatTrpcRouter({ engine }),
    });
    const handler = createPelenFetchHandler({ router: appRouter, endpoint: "/api/trpc" });
    const client = createPelenClient<typeof appRouter>({
      url: "http://local/api/trpc",
      fetch: (input, init) => handler(new Request(input, init)),
    });
    const chatTransport = trpcChatTransport(client);

    // Turn 1: abort mid-stream after receiving the first delta
    const abort1 = new AbortController();
    const events1: ChatEvent[] = [];
    let sessionId: string | undefined;
    for await (const ev of chatTransport({ message: { content: "turn 1" } }, abort1.signal)) {
      events1.push(ev);
      if (ev.type === "session") {
        sessionId = ev.sessionId;
      }
      if (ev.type === "delta") {
        abort1.abort();
      }
    }

    expect(sessionId).toBeDefined();
    expect(events1.some((e) => e.type === "delta" && e.text === "partial ")).toBe(true);
    expect(events1.at(-1)).toEqual({ type: "aborted" });
    expect(events1.filter((e) => e.type === "aborted")).toHaveLength(1);

    await firstTurnDone;
    expect(firstTurnAborted).toBe(true);

    // Clean-close abort: a synthetic stream that closes without yielding a terminal event
    // when signal aborts must still emit { type: "aborted" }.
    const cleanCloseAbort = new AbortController();
    const cleanCloseTransport = trpcChatTransport({
      chat: {
        send: {
          async mutate() {
            return (async function* () {
              yield { type: "delta", text: "hello" };
              cleanCloseAbort.abort();
            })();
          },
        },
      },
    });
    const cleanCloseEvents: ChatEvent[] = [];
    for await (const ev of cleanCloseTransport(
      { message: { content: "clean close" } },
      cleanCloseAbort.signal,
    )) {
      cleanCloseEvents.push(ev);
    }
    expect(cleanCloseEvents).toEqual([{ type: "delta", text: "hello" }, { type: "aborted" }]);

    // Turn 2 on the same session must succeed (lock released, no 409 CONFLICT)
    const events2: ChatEvent[] = [];
    for await (const ev of chatTransport(
      { sessionId, message: { content: "turn 2" } },
      new AbortController().signal,
    )) {
      events2.push(ev);
    }
    expect(events2.some((e) => e.type === "error")).toBe(false);
    expect(
      events2
        .filter((e): e is Extract<ChatEvent, { type: "delta" }> => e.type === "delta")
        .map((e) => e.text)
        .join(""),
    ).toBe("recovered reply");
    expect(events2.some((e) => e.type === "done" && e.finishReason === "stop")).toBe(true);
  });

  it("isolates concurrent system.stream and chat.send abort signals with maxItems=1 and stops polling timers", async () => {
    let releaseChat!: () => void;
    const chatGate = new Promise<void>((resolve) => {
      releaseChat = resolve;
    });

    const transport: Transport = {
      async complete(req) {
        return { route: req.route, text: "ok", toolCalls: [], finishReason: "stop" };
      },
      async *stream(req) {
        yield { type: "start", route: req.route };
        yield { type: "text-delta", text: "chunk-1 " };
        await chatGate;
        if (req.signal?.aborted) {
          throw new DOMException("Chat aborted unexpectedly", "AbortError");
        }
        yield { type: "text-delta", text: "chunk-2" };
        yield { type: "finish", route: req.route, reason: "stop" };
      },
    };

    let sampleCount = 0;
    const sampler = createSystemSampler({
      minIntervalMs: 0,
      probe: {
        sample: async () => {
          sampleCount += 1;
          return makeSnapshot(sampleCount * 1000);
        },
      },
    });

    const router = createRouter({
      providers: [custom({ id: "mock", defaultModel: "mock-1", transport })],
    });
    const engine = createChatEngine({ router, store: memorySessionStore() });
    const appRouter = createPelenRouter({
      chat: createChatTrpcRouter({ engine }),
      system: createSystemTrpcRouter({ sampler, intervalMs: 15 }),
    });
    const handler = createPelenFetchHandler({ router: appRouter, endpoint: "/api/trpc" });

    let fetchCount = 0;
    const client = createPelenClient<typeof appRouter>({
      url: "http://local/api/trpc",
      fetch: (input, init) => {
        fetchCount += 1;
        return handler(new Request(input, init));
      },
    });

    const chatAbort = new AbortController();
    const sysAbort1 = new AbortController();
    const sysAbort2 = new AbortController();
    const chatTransport = trpcChatTransport(client);
    const sysClient = trpcSystemTelemetryClient(client);

    // Kick off two system.stream queries and a chat.send mutation in the exact same tick.
    // Without maxItems: 1, httpBatchStreamLink coalesces same-method streams into one HTTP request
    // with a coupled AbortSignal.
    const chatPromise = (async () => {
      const evs: ChatEvent[] = [];
      for await (const ev of chatTransport(
        { message: { content: "stay alive" } },
        chatAbort.signal,
      )) {
        evs.push(ev);
      }
      return evs;
    })();

    const sysPromise1 = (async () => {
      const snaps: SystemSnapshot[] = [];
      for await (const snap of sysClient.stream!(sysAbort1.signal)) {
        snaps.push(snap);
        if (snaps.length >= 1) {
          sysAbort1.abort();
        }
      }
      return snaps;
    })();

    const sysPromise2 = (async () => {
      const snaps: SystemSnapshot[] = [];
      for await (const snap of sysClient.stream!(sysAbort2.signal)) {
        snaps.push(snap);
        if (snaps.length >= 2) {
          sysAbort2.abort();
        }
      }
      return snaps;
    })();

    const [sysSnaps1, sysSnaps2] = await Promise.all([sysPromise1, sysPromise2]);
    expect(sysSnaps1).toHaveLength(1);
    expect(sysSnaps2).toHaveLength(2);
    expect(fetchCount).toBe(3);

    // Wait several intervalMs ticks and verify server polling stopped cleanly after both aborts
    const countAfterAbort = sampleCount;
    await new Promise((resolve) => setTimeout(resolve, 75));
    expect(sampleCount).toBe(countAfterAbort);

    // Release chat.send and confirm it completes unaffected by system.stream aborts
    releaseChat();
    const chatEvents = await chatPromise;
    expect(chatEvents.some((e) => e.type === "aborted")).toBe(false);
    expect(chatEvents.some((e) => e.type === "error")).toBe(false);
    expect(
      chatEvents
        .filter((e): e is Extract<ChatEvent, { type: "delta" }> => e.type === "delta")
        .map((e) => e.text)
        .join(""),
    ).toBe("chunk-1 chunk-2");
    expect(chatEvents.some((e) => e.type === "done" && e.finishReason === "stop")).toBe(true);
  });

  it("maps ChatEngineError(superseded) to non-retryable PRECONDITION_FAILED matching sseTransport parity", async () => {
    const router = createRouter({
      providers: [custom({ id: "mock", defaultModel: "mock-1", transport: makeIdleTransport() })],
    });
    const engine = createChatEngine({ router, store: memorySessionStore() });
    const appRouter = createPelenRouter({
      chat: createChatTrpcRouter({ engine }),
    });
    const handler = createPelenFetchHandler({ router: appRouter, endpoint: "/api/trpc" });
    const client = createPelenClient<typeof appRouter>({
      url: "http://local/api/trpc",
      fetch: (input, init) => handler(new Request(input, init)),
    });
    const chatTransport = trpcChatTransport(client);

    // Turn 1 with clientMessageId "msg-1"
    const turn1: ChatEvent[] = [];
    for await (const ev of chatTransport(
      { message: { content: "first" }, clientMessageId: "msg-1" },
      new AbortController().signal,
    )) {
      turn1.push(ev);
    }
    const sessionId = turn1.find(
      (e): e is Extract<ChatEvent, { type: "session" }> => e.type === "session",
    )!.sessionId;

    // Turn 2 supersedes "msg-1" with "msg-2"
    const turn2: ChatEvent[] = [];
    for await (const ev of chatTransport(
      { sessionId, message: { content: "second" }, clientMessageId: "msg-2" },
      new AbortController().signal,
    )) {
      turn2.push(ev);
    }
    expect(turn2.some((e) => e.type === "done")).toBe(true);

    // Raw tRPC call throws PRECONDITION_FAILED (HTTP 412), not CONFLICT (409)
    await expect(async () => {
      const iterable = await client.chat.send.mutate({
        sessionId,
        message: { content: "first" },
        regenerate: true,
        clientMessageId: "msg-1",
      });
      const drained: unknown[] = [];
      for await (const ev of iterable) {
        drained.push(ev);
      }
      return drained;
    }).rejects.toMatchObject({
      data: { code: "PRECONDITION_FAILED", httpStatus: 412 },
    });

    // trpcChatTransport maps PRECONDITION_FAILED to non-retryable bad_request matching sseTransport
    const supersededEvents: ChatEvent[] = [];
    for await (const ev of chatTransport(
      {
        sessionId,
        message: { content: "first" },
        regenerate: true,
        clientMessageId: "msg-1",
      },
      new AbortController().signal,
    )) {
      supersededEvents.push(ev);
    }
    expect(supersededEvents).toEqual([
      {
        type: "error",
        code: "bad_request",
        message: "That message can no longer be regenerated.",
        retryable: false,
      },
    ]);
  });

  it("returns sanitized 400/499 JSON with cache-control: no-store on disturbed, locked, or aborted request bodies", async () => {
    const sampler = createSystemSampler({
      minIntervalMs: 0,
      probe: { sample: async () => makeSnapshot(3000) },
    });
    const appRouter = createPelenRouter({
      system: createSystemTrpcRouter({ sampler }),
    });
    const handler = createPelenFetchHandler({
      router: appRouter,
      endpoint: "/api/trpc",
      maxBodyBytes: 1024,
    });

    // Disturbed (already consumed) request body -> sanitized 400 JSON, never throws
    const disturbedReq = new Request("http://local/api/trpc/system.snapshot", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({}),
    });
    await disturbedReq.text();
    const disturbedRes = await handler(disturbedReq);
    expect(disturbedRes.status).toBe(400);
    expect(disturbedRes.headers.get("cache-control")).toBe("no-store");
    expect(disturbedRes.headers.get("content-type")).toContain("application/json");
    expect(await disturbedRes.json()).toMatchObject({
      error: {
        data: { code: "BAD_REQUEST", httpStatus: 400 },
      },
    });

    // Locked request body -> sanitized 400 JSON, never throws
    const lockedReq = new Request("http://local/api/trpc/system.snapshot", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({}),
    });
    const lockReader = lockedReq.body!.getReader();
    try {
      const lockedRes = await handler(lockedReq);
      expect(lockedRes.status).toBe(400);
      expect(lockedRes.headers.get("cache-control")).toBe("no-store");
      expect(lockedRes.headers.get("content-type")).toContain("application/json");
      expect(await lockedRes.json()).toMatchObject({
        error: {
          data: { code: "BAD_REQUEST", httpStatus: 400 },
        },
      });
    } finally {
      lockReader.releaseLock();
      await lockedReq.body?.cancel().catch(() => {});
    }

    // Aborted stream during body read -> sanitized 499 JSON, strips raw error text
    const abortCtrl = new AbortController();
    const abortingStream = new ReadableStream<Uint8Array>({
      pull() {
        abortCtrl.abort();
        throw new DOMException("raw-secret-abort-detail", "AbortError");
      },
    });
    const abortedReq = new Request("http://local/api/trpc/system.snapshot", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: abortingStream,
      signal: abortCtrl.signal,
      duplex: "half",
    } as RequestInit);
    const abortedRes = await handler(abortedReq);
    expect(abortedRes.status).toBe(499);
    expect(abortedRes.headers.get("cache-control")).toBe("no-store");
    const abortedText = await abortedRes.text();
    expect(abortedText).not.toContain("raw-secret-abort-detail");
    expect(JSON.parse(abortedText)).toMatchObject({
      error: {
        data: { code: "CLIENT_CLOSED_REQUEST", httpStatus: 499 },
      },
    });
  });

  it("defaults optional createContext to {} and enforces context type constraints", async () => {
    const t = createPelenTrpc();
    let observedCtx: unknown = Symbol("unset");
    const defaultRouter = t.router({
      ping: t.procedure.query(({ ctx }) => {
        observedCtx = ctx;
        return "pong";
      }),
    });
    const handler = createPelenFetchHandler({
      router: defaultRouter,
      endpoint: "/api/trpc",
    });
    const client = createPelenClient<typeof defaultRouter>({
      url: "http://local/api/trpc",
      fetch: (input, init) => handler(new Request(input, init)),
    });
    expect(await client.ping.query()).toBe("pong");
    expect(observedCtx).toEqual({});

    // Type-level guards verified by tsc --noEmit (never executed at runtime)
    const _typeChecks = () => {
      const strictT = createPelenTrpc<{ userId: string }>();
      const strictRouter = strictT.router({
        who: strictT.procedure.query(({ ctx }) => ctx.userId),
      });
      // @ts-expect-error createContext is required when Record<string, unknown> is not assignable to router context
      createPelenFetchHandler({ router: strictRouter });

      const primEngine = {} as ChatEngine<string>;
      // @ts-expect-error primitive Ctx (string) must be rejected by createChatTrpcRouter
      createChatTrpcRouter({ engine: primEngine });

      const primService = {} as AiSettingsService<number>;
      // @ts-expect-error primitive Ctx (number) must be rejected by createAiSettingsTrpcRouter
      createAiSettingsTrpcRouter({ service: primService });
    };
    expect(typeof _typeChecks).toBe("function");
  });

  it("validates attachment URLs consistently for raster data:image/*, unsafe schemes, and length bounds", () => {
    const validPng = {
      id: "att-1",
      name: "pixel.png",
      mimeType: "image/png",
      size: 68,
      url: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+X2dIAAAAASUVORK5CYII=",
    };
    expect(ChatAttachmentRefSchema.safeParse(validPng).success).toBe(true);

    // Non-image MIME type must reject data:image/* URLs
    expect(
      ChatAttachmentRefSchema.safeParse({ ...validPng, mimeType: "text/plain" }).success,
    ).toBe(false);

    // Unsafe schemes and non-raster data URLs must be rejected
    for (const badUrl of [
      "javascript:alert(1)",
      "data:text/html;base64,PHNjcmlwdD4=",
      "data:image/svg+xml;base64,PHN2Zz4=",
      `https://example.com/${"a".repeat(8_200)}`,
      `data:image/png;base64,${"A".repeat(524_300)}`,
    ]) {
      expect(
        ChatAttachmentRefSchema.safeParse({ ...validPng, url: badUrl }).success,
        `expected rejection for ${badUrl.slice(0, 40)}`,
      ).toBe(false);
    }
  });

  it("shares the 409 session lock across REST createChatHandler({ engine }) and tRPC chat.send", async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    let started!: () => void;
    const inTurn = new Promise<void>((resolve) => {
      started = resolve;
    });

    const slowTransport: Transport = {
      async complete(req) {
        return { route: req.route, text: "ok", toolCalls: [], finishReason: "stop" };
      },
      async *stream(req) {
        started();
        await gate;
        yield { type: "start", route: req.route };
        yield { type: "text-delta", text: "finished" };
        yield { type: "finish", route: req.route, reason: "stop" };
      },
    };
    const router = createRouter({
      providers: [
        custom({
          id: "mock",
          defaultModel: "mock-1",
          models: [{ id: "mock-1" }],
          transport: slowTransport,
        }),
      ],
    });
    const store = memorySessionStore<undefined>();
    const { id: sessionId } = await store.create(undefined);
    const engine = createChatEngine({ router, store });

    const restHandler = createChatHandler({ engine, heartbeatMs: 0 });
    const trpcRouter = createPelenRouter({ chat: createChatTrpcRouter({ engine }) });
    const trpcHandler = createPelenFetchHandler({ router: trpcRouter, endpoint: "/api/trpc" });
    const trpcClient = createPelenClient<typeof trpcRouter>({
      url: "http://local/api/trpc",
      fetch: (input, init) => trpcHandler(new Request(input, init)),
    });

    const restRes = await restHandler(
      new Request("http://local/api/chat", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ sessionId, message: { content: "rest turn" } }),
      }),
    );
    expect(restRes.status).toBe(200);
    await inTurn;

    const trpcEvents: ChatEvent[] = [];
    for await (const ev of trpcChatTransport(trpcClient)(
      { sessionId, message: { content: "trpc turn" } },
      new AbortController().signal,
    )) {
      trpcEvents.push(ev);
    }
    expect(trpcEvents).toEqual([
      {
        type: "error",
        code: "bad_request",
        message: "Another message is currently being processed. Please try again.",
        retryable: true,
      },
    ]);

    release();
    await restRes.text();

    // After REST finishes, tRPC can send a valid raster data:image/* attachment on the same session
    const validPngUrl =
      "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+X2dIAAAAASUVORK5CYII=";
    const afterEvents: ChatEvent[] = [];
    for await (const ev of trpcChatTransport(trpcClient)(
      {
        sessionId,
        message: {
          content: "with image",
          attachments: [
            { id: "img-1", name: "dot.png", mimeType: "image/png", size: 68, url: validPngUrl },
          ],
        },
      },
      new AbortController().signal,
    )) {
      afterEvents.push(ev);
    }
    expect(afterEvents.some((e) => e.type === "done")).toBe(true);
  });
});

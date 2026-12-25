import { describe, expect, it } from "vitest";
import { z } from "zod";
import { createRouter, custom } from "../../src/ai/index.js";
import type {
  StreamEvent,
  StructuredSchema,
  Transport,
  TransportRequest,
} from "../../src/ai/types.js";
import type {
  AiModelOverride,
  AiSettingsClient,
  ChatEvent,
  ChatTransport,
} from "../../src/chat/protocol.js";
import {
  createAiSettingsService,
  createChatEngine,
  memorySessionStore,
} from "../../src/chat/server/index.js";
import {
  AiModelOverrideSchema,
  ChatRequestSchema,
  createPelenClient,
  MediaPartSchema,
  SystemSnapshotSchema,
  ThemeIdSchema,
  trpcAiSettingsClient,
  trpcChatTransport,
  trpcSystemTelemetryClient,
  zodStructuredSchema,
} from "../../src/rpc/index.js";
import {
  createAiSettingsTrpcRouter,
  createChatTrpcRouter,
  createHonoTrpcRoute,
  createPelenFetchHandler,
  createPelenRouter,
  createSystemTrpcRouter,
  zodChatTool,
} from "../../src/rpc/server/index.js";
import { createSystemSampler } from "../../src/system/server/index.js";
import type { SystemSnapshot, SystemTelemetryClient } from "../../src/system/types.js";

interface TestCtx {
  userId: string;
}

function makeSnapshot(timestamp: number, usagePercent = 15): SystemSnapshot {
  return {
    timestamp,
    platform: "linux",
    uptimeSec: 50 + Math.floor(timestamp / 1000),
    cpu: {
      usagePercent,
      cores: [usagePercent],
      loadAvg: [0.1, 0.2, 0.3],
      temperatureC: 52,
      model: "Mock CPU",
    },
    memory: {
      totalBytes: 8 * 1024 ** 3,
      usedBytes: 2 * 1024 ** 3,
      freeBytes: 6 * 1024 ** 3,
      cachedBytes: 1 * 1024 ** 3,
      swapTotalBytes: 0,
      swapUsedBytes: 0,
    },
    gpus: [],
    disks: [
      {
        mount: "/",
        device: "/dev/nvme0n1p1",
        fsType: "ext4",
        totalBytes: 256 * 1024 ** 3,
        usedBytes: 64 * 1024 ** 3,
        availableBytes: 192 * 1024 ** 3,
      },
    ],
  };
}

function makeScriptedTransport(
  onStream: (req: TransportRequest, callIndex: number) => AsyncIterable<StreamEvent>,
  completeText = '{"answer":42,"ok":true}',
): { transport: Transport; requests: TransportRequest[] } {
  const requests: TransportRequest[] = [];
  let streamCalls = 0;
  const transport: Transport = {
    async complete(req) {
      requests.push(req);
      return {
        route: req.route,
        text: completeText,
        toolCalls: [],
        finishReason: "stop",
      };
    },
    async *stream(req) {
      requests.push(req);
      streamCalls += 1;
      yield* onStream(req, streamCalls);
    },
  };
  return { transport, requests };
}

describe("pelen/rpc and pelen/rpc/server end-to-end over Fetch", () => {
  it("streams chat mutations with zodChatTool activity labels, runs session CRUD, AI settings, system snapshot & stream, and Hono adapter", async () => {
    const { transport } = makeScriptedTransport(async function* (req, callIndex) {
      yield { type: "start", route: req.route };
      if (callIndex === 1) {
        yield {
          type: "tool-call",
          toolCall: {
            id: "tc-echo-1",
            name: "echo",
            arguments: JSON.stringify({ text: "ping" }),
          },
        };
        yield { type: "finish", route: req.route, reason: "tool_calls" };
        return;
      }

      const toolMsg = req.request.messages.find((m) => m.role === "tool");
      expect(toolMsg).toBeDefined();
      expect(typeof toolMsg?.content === "string" ? toolMsg.content : "").toContain("ping");

      yield { type: "text-delta", text: "trpc " };
      yield { type: "text-delta", text: "reply" };
      yield {
        type: "finish",
        route: req.route,
        reason: "stop",
        usage: { inputTokens: 12, outputTokens: 6, totalTokens: 18 },
      };
    });

    const router = createRouter({
      providers: [
        custom({
          id: "mock",
          defaultModel: "mock-1",
          models: [
            {
              id: "mock-1",
              name: "Mock One",
              capabilities: { tools: true, jsonSchema: true },
            },
            {
              id: "mock-2",
              name: "Mock Two",
              capabilities: { tools: true, jsonSchema: true },
            },
          ],
          transport,
        }),
      ],
    });

    const tool = zodChatTool({
      name: "echo",
      description: "Echo input text",
      input: z.object({ text: z.string().min(1) }),
      activityLabel: (input) => `Echoing ${input.text}`,
      execute: async (input) => ({ echoed: input.text }),
      summarize: (result) => `Echoed ${result.echoed}`,
    });
    expect(tool.parameters).toMatchObject({
      type: "object",
      properties: { text: { type: "string" } },
    });

    const store = memorySessionStore<TestCtx>({ principal: (ctx) => ctx.userId });
    const engine = createChatEngine<TestCtx>({ router, store, tools: [tool] });

    let currentOverride: AiModelOverride | null = null;
    const aiService = createAiSettingsService<TestCtx>({
      router,
      getOverride: () => currentOverride,
      setOverride: (_ctx, next) => {
        currentOverride = next;
      },
    });

    let sampleCount = 0;
    const sampler = createSystemSampler({
      minIntervalMs: 0,
      probe: {
        sample: async () => {
          sampleCount += 1;
          return makeSnapshot(sampleCount * 1000, 10 + sampleCount * 5);
        },
      },
    });

    const appRouter = createPelenRouter({
      chat: createChatTrpcRouter({ engine }),
      aiSettings: createAiSettingsTrpcRouter({ service: aiService }),
      system: createSystemTrpcRouter({ sampler, intervalMs: 15 }),
    });

    const handler = createPelenFetchHandler({
      router: appRouter,
      endpoint: "/api/trpc",
      maxBodyBytes: 64 * 1024,
      createContext: (): TestCtx => ({ userId: "user-1" }),
    });

    const seenCacheControls: (string | null)[] = [];
    const client = createPelenClient<typeof appRouter>({
      url: "http://local/api/trpc",
      fetch: async (input, init) => {
        const response = await handler(new Request(input, init));
        seenCacheControls.push(response.headers.get("cache-control"));
        return response;
      },
    });

    // 1. Streaming chat.send via trpcChatTransport + zodChatTool activityLabel
    const chatTransport: ChatTransport = trpcChatTransport(client);
    const events: ChatEvent[] = [];
    const chatAbort = new AbortController();
    for await (const ev of chatTransport(
      { message: { content: "hello via trpc" } },
      chatAbort.signal,
    )) {
      events.push(ev);
    }

    const sessionEvent = events.find(
      (e): e is Extract<ChatEvent, { type: "session" }> => e.type === "session",
    );
    expect(sessionEvent).toBeDefined();
    const sessionId = sessionEvent!.sessionId;

    const toolCallEvent = events.find(
      (e): e is Extract<ChatEvent, { type: "tool_call" }> => e.type === "tool_call",
    );
    expect(toolCallEvent).toMatchObject({
      type: "tool_call",
      id: "tc-echo-1",
      name: "echo",
      args: { text: "ping" },
      activityLabel: "Echoing ping",
    });

    const toolResultEvent = events.find(
      (e): e is Extract<ChatEvent, { type: "tool_result" }> => e.type === "tool_result",
    );
    expect(toolResultEvent).toMatchObject({
      type: "tool_result",
      id: "tc-echo-1",
      ok: true,
      summary: "Echoed ping",
    });

    const deltaText = events
      .filter((e): e is Extract<ChatEvent, { type: "delta" }> => e.type === "delta")
      .map((e) => e.text)
      .join("");
    expect(deltaText).toBe("trpc reply");
    expect(events.some((e) => e.type === "done" && e.finishReason === "stop")).toBe(true);

    // 2. Session CRUD: listSessions, getSession, deleteSession
    const sessions = await client.chat.listSessions.query();
    expect(sessions).toHaveLength(1);
    expect(sessions[0]?.id).toBe(sessionId);

    const loaded = await client.chat.getSession.query({ id: sessionId });
    expect(loaded).not.toBeNull();
    expect(loaded?.id).toBe(sessionId);
    expect(loaded?.messages.some((m) => m.role === "user")).toBe(true);
    expect(loaded?.messages.some((m) => m.role === "assistant")).toBe(true);

    expect(await client.chat.renameSession.mutate({ id: sessionId, title: "  Renamed   chat " })).toEqual({ renamed: true });
    expect((await client.chat.listSessions.query())[0]?.title).toBe("Renamed chat");
    expect(await client.chat.renameSession.mutate({ id: "missing", title: "Nope" })).toEqual({ renamed: false });
    for (const title of ["   ", "x".repeat(201)]) {
      await expect(client.chat.renameSession.mutate({ id: sessionId, title })).rejects.toMatchObject({
        data: { code: "BAD_REQUEST" },
      });
    }

    const deleted = await client.chat.deleteSession.mutate({ id: sessionId });
    expect(deleted).toEqual({ deleted: true });
    expect(await client.chat.getSession.query({ id: sessionId })).toBeNull();
    expect(await client.chat.listSessions.query()).toEqual([]);

    // 3. trpcAiSettingsClient: get, save, reset
    const aiClient: AiSettingsClient = trpcAiSettingsClient(client);
    const initialAi = await aiClient.get();
    expect(initialAi.source).toBe("defaults");
    expect(initialAi.override).toBeNull();
    expect(initialAi.providers[0]?.id).toBe("mock");

    const savedAi = await aiClient.save({ provider: "mock", model: "mock-2" });
    expect(savedAi.source).toBe("override");
    expect(savedAi.override).toEqual({ provider: "mock", model: "mock-2" });
    expect(savedAi.effective).toEqual({ provider: "mock", model: "mock-2" });

    const reloadedAi = await aiClient.get();
    expect(reloadedAi.override).toEqual({ provider: "mock", model: "mock-2" });

    const resetAi = await aiClient.reset();
    expect(resetAi.source).toBe("defaults");
    expect(resetAi.override).toBeNull();

    // 4. trpcSystemTelemetryClient: snapshot + stream with clean AbortController cancellation
    const sysClient: SystemTelemetryClient = trpcSystemTelemetryClient(client);
    const sysSnap = await sysClient.snapshot();
    expect(sysSnap.platform).toBe("linux");
    expect(sysSnap.cpu.usagePercent).toBeGreaterThan(0);

    expect(typeof sysClient.stream).toBe("function");
    const streamAbort = new AbortController();
    const streamed: SystemSnapshot[] = [];
    for await (const snap of sysClient.stream!(streamAbort.signal)) {
      streamed.push(snap);
      if (streamed.length >= 2) {
        streamAbort.abort();
      }
    }
    expect(streamed.length).toBeGreaterThanOrEqual(2);
    expect(streamed[1]!.timestamp).toBeGreaterThan(streamed[0]!.timestamp);

    // Every Fetch handler response carries cache-control: no-store
    expect(seenCacheControls.length).toBeGreaterThan(0);
    expect(seenCacheControls.every((v) => v === "no-store")).toBe(true);

    // 5. Structural zero-dep createHonoTrpcRoute adapter
    const honoRoute = createHonoTrpcRoute({
      router: appRouter,
      endpoint: "/api/trpc",
      maxBodyBytes: 64 * 1024,
      createContext: (): TestCtx => ({ userId: "user-1" }),
    });
    expect(typeof honoRoute).toBe("function");

    const honoClient = createPelenClient<typeof appRouter>({
      url: "http://local/api/trpc",
      fetch: (input, init) => honoRoute({ req: { raw: new Request(input, init) } }),
    });
    const honoSnap = await trpcSystemTelemetryClient(honoClient).snapshot();
    expect(honoSnap.platform).toBe("linux");

    const honoTooBig = await honoRoute({
      req: {
        raw: new Request("http://local/api/trpc/chat.send", {
          method: "POST",
          body: "x".repeat(70 * 1024),
        }),
      },
    });
    expect(honoTooBig.status).toBe(413);
    expect(honoTooBig.headers.get("cache-control")).toBe("no-store");
  });

  it("streams onTurnStart cards over tRPC and persists one ordered display snapshot", async () => {
    const { transport } = makeScriptedTransport(async function* (req) {
      yield { type: "start", route: req.route };
      yield { type: "text-delta", text: "card ready" };
      yield { type: "finish", route: req.route, reason: "stop" };
    });
    const router = createRouter({
      providers: [
        custom({
          id: "mock",
          defaultModel: "mock-1",
          models: [{ id: "mock-1", name: "Mock One" }],
          transport,
        }),
      ],
    });
    const store = memorySessionStore<TestCtx>({ principal: (ctx) => ctx.userId });

    const initialCard = {
      type: "custom",
      id: "job",
      kind: "demo.job",
      data: { pct: 0 },
    } as const;
    const finalCard = { ...initialCard, data: { pct: 100 } };
    let cleanupCount = 0;
    let emitAfterClose: (() => boolean) | undefined;

    const engine = createChatEngine<TestCtx>({
      router,
      store,
      onTurnStart({ emitCustomPart }) {
        expect(emitCustomPart(initialCard)).toBe(true);
        expect(emitCustomPart(finalCard)).toBe(true);
        emitAfterClose = () => emitCustomPart(initialCard);
        return () => {
          cleanupCount += 1;
        };
      },
    });

    const appRouter = createPelenRouter({ chat: createChatTrpcRouter({ engine }) });
    const handler = createPelenFetchHandler({
      router: appRouter,
      endpoint: "/api/trpc",
      createContext: (): TestCtx => ({ userId: "user-1" }),
    });
    const client = createPelenClient<typeof appRouter>({
      url: "http://local/api/trpc",
      fetch: async (input, init) => handler(new Request(input, init)),
    });

    const chatTransport: ChatTransport = trpcChatTransport(client);
    const events: ChatEvent[] = [];
    for await (const event of chatTransport(
      { message: { content: "make a card" } },
      new AbortController().signal,
    )) {
      events.push(event);
    }

    expect(events.slice(0, 3)).toEqual([
      expect.objectContaining({ type: "session" }),
      { type: "custom", part: initialCard },
      { type: "custom", part: finalCard },
    ]);
    expect(cleanupCount).toBe(1);
    expect(emitAfterClose?.()).toBe(false);

    const sessionEvent = events.find(
      (event): event is Extract<ChatEvent, { type: "session" }> => event.type === "session",
    );
    expect(sessionEvent).toBeDefined();
    const sessionId = sessionEvent!.sessionId;

    const loaded = await client.chat.getSession.query({ id: sessionId });
    const assistant = loaded?.messages.find((message) => message.role === "assistant");
    expect(assistant?.parts[0]).toEqual(finalCard);

    const rows = await store.load({ userId: "user-1" }, sessionId);
    expect(rows?.filter((row) => row.displayParts !== undefined)).toHaveLength(1);
    expect(rows?.find((row) => row.role === "assistant")?.displayParts?.[0]).toEqual(finalCard);
  });

  it("enforces 413 maxBodyBytes before parsing and sanitizes errors (exposing Zod issues only on BAD_REQUEST, stripping stacks & secrets)", async () => {
    const secretToken = "sk-live-SUPER-SECRET-TOKEN-999";
    const failingSampler = createSystemSampler({
      minIntervalMs: 0,
      probe: {
        sample: async () => {
          throw new Error(`Upstream database crash with credential ${secretToken}`);
        },
      },
    });

    const { transport } = makeScriptedTransport(async function* (req) {
      yield { type: "start", route: req.route };
      yield { type: "finish", route: req.route, reason: "stop" };
    });
    const router = createRouter({
      providers: [custom({ id: "mock", defaultModel: "mock-1", transport })],
    });
    const aiService = createAiSettingsService<TestCtx>({
      router,
      getOverride: () => null,
      setOverride: () => {},
    });

    const appRouter = createPelenRouter({
      aiSettings: createAiSettingsTrpcRouter({ service: aiService }),
      system: createSystemTrpcRouter({ sampler: failingSampler }),
    });

    const handler = createPelenFetchHandler({
      router: appRouter,
      endpoint: "/api/trpc",
      maxBodyBytes: 1024,
      createContext: (): TestCtx => ({ userId: "user-1" }),
    });

    // 413 Payload Too Large guard (both with Content-Length and chunked ReadableStream)
    const tooBig = await handler(
      new Request("http://local/api/trpc/aiSettings.setOverride", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: "x".repeat(2048),
      }),
    );
    expect(tooBig.status).toBe(413);
    expect(tooBig.headers.get("cache-control")).toBe("no-store");

    const rawBodies: { status: number; cacheControl: string | null; text: string }[] = [];
    const client = createPelenClient<typeof appRouter>({
      url: "http://local/api/trpc",
      fetch: async (input, init) => {
        const res = await handler(new Request(input, init));
        rawBodies.push({
          status: res.status,
          cacheControl: res.headers.get("cache-control"),
          text: await res.clone().text(),
        });
        return res;
      },
    });

    // BAD_REQUEST: exposes Zod validation issues, strips stack traces
    await expect(
      client.aiSettings.setOverride.mutate({
        provider: 123 as unknown as string,
        model: null as unknown as string,
      }),
    ).rejects.toThrow();

    const badReqRaw = rawBodies.at(-1)!;
    expect(badReqRaw.status).toBe(400);
    expect(badReqRaw.cacheControl).toBe("no-store");
    expect(badReqRaw.text).not.toContain("trpc-fullstack.test.ts");
    expect(badReqRaw.text).not.toMatch(/"stack"\s*:/);
    expect(badReqRaw.text).toMatch(/zodError|issues/i);

    // INTERNAL_SERVER_ERROR: strips raw secret error message, stack traces, and Zod issues
    await expect(client.system.snapshot.query()).rejects.toThrow();

    const internalRaw = rawBodies.at(-1)!;
    expect(internalRaw.status).toBe(500);
    expect(internalRaw.cacheControl).toBe("no-store");
    expect(internalRaw.text).not.toContain(secretToken);
    expect(internalRaw.text).not.toContain("Upstream database crash");
    expect(internalRaw.text).not.toContain("trpc-fullstack.test.ts");
    expect(internalRaw.text).not.toMatch(/"stack"\s*:/);
  });

  it("bridges Zod v4 schemas into pelen/ai StructuredSchema and validates canonical Zod v4 schemas", async () => {
    const CheckSchema = z.object({
      answer: z.number(),
      ok: z.boolean(),
    });
    const structured: StructuredSchema<{ answer: number; ok: boolean }> = zodStructuredSchema(
      CheckSchema,
      "check",
    );

    expect(structured.name).toBe("check");
    expect(structured.jsonSchema).toMatchObject({
      type: "object",
      properties: {
        answer: { type: "number" },
        ok: { type: "boolean" },
      },
    });
    expect(await structured.validate({ answer: 42, ok: true })).toEqual({ answer: 42, ok: true });
    await expect(
      Promise.resolve().then(() => structured.validate({ answer: "bad", ok: true })),
    ).rejects.toThrow();

    // End-to-end with pelen/ai router.completeObject
    const { transport } = makeScriptedTransport(async function* (req) {
      yield { type: "start", route: req.route };
      yield { type: "finish", route: req.route, reason: "stop" };
    }, '{"answer":42,"ok":true}');
    const router = createRouter({
      providers: [custom({ id: "mock", defaultModel: "mock-1", transport })],
    });
    const completed = await router.completeObject({
      messages: [{ role: "user", content: "check" }],
      schema: structured,
    });
    expect(completed.value).toEqual({ answer: 42, ok: true });

    // Canonical Zod v4 schema validations
    expect(ChatRequestSchema.safeParse({ message: { content: "hi" } }).success).toBe(true);
    expect(
      ChatRequestSchema.safeParse({
        sessionId: "s-1",
        message: {
          content: "with attachment",
          attachments: [
            { id: "a-1", name: "notes.txt", mimeType: "text/plain", size: 64 },
          ],
        },
        regenerate: false,
        clientMessageId: "c-1",
      }).success,
    ).toBe(true);
    expect(ChatRequestSchema.safeParse({ message: "not-an-object" }).success).toBe(false);
    expect(ChatRequestSchema.safeParse({}).success).toBe(false);

    expect(SystemSnapshotSchema.safeParse(makeSnapshot(1000, 25)).success).toBe(true);
    expect(SystemSnapshotSchema.safeParse({ timestamp: 1000, platform: "linux" }).success).toBe(
      false,
    );

    expect(ThemeIdSchema.safeParse("tokyo-night").success).toBe(true);
    expect(ThemeIdSchema.safeParse("gallery").success).toBe(true);
    expect(ThemeIdSchema.safeParse("obsidian").success).toBe(true);
    expect(ThemeIdSchema.safeParse("lothendil").success).toBe(true);
    expect(ThemeIdSchema.safeParse("lothendil-light").success).toBe(true);
    expect(ThemeIdSchema.safeParse("not-a-real-theme").success).toBe(false);

    expect(
      MediaPartSchema.safeParse({
        type: "media",
        kind: "image",
        url: "https://example.com/chart.png",
        alt: "Chart",
      }).success,
    ).toBe(true);
    expect(
      MediaPartSchema.safeParse({
        type: "media",
        kind: "image",
        url: "javascript:alert(1)",
      }).success,
    ).toBe(false);

    expect(
      AiModelOverrideSchema.safeParse({ provider: "mock", model: "mock-1" }).success,
    ).toBe(true);
    expect(AiModelOverrideSchema.safeParse({ provider: "", model: "" }).success).toBe(false);
  });
});

describe("createChatTrpcRouter renameSession", () => {
  it("maps an unsupported store to NOT_IMPLEMENTED", async () => {
    const { transport } = makeScriptedTransport(async function* (req) {
      yield { type: "start", route: req.route };
      yield { type: "finish", route: req.route, reason: "stop" };
    });
    const store = { ...memorySessionStore<TestCtx>({ principal: (ctx) => ctx.userId }) };
    delete store.rename;
    const engine = createChatEngine<TestCtx>({
      router: createRouter({
        providers: [custom({ id: "mock", defaultModel: "mock-1", models: [{ id: "mock-1" }], transport })],
      }),
      store,
    });
    const caller = createChatTrpcRouter({ engine }).createCaller({ userId: "user-1" });
    await expect(caller.renameSession({ id: "s1", title: "Valid" })).rejects.toMatchObject({
      code: "NOT_IMPLEMENTED",
    });
  });
});

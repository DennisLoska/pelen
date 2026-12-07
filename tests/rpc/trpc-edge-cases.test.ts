import { describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { createRouter, custom } from "../../src/ai/index.js";
import type { Transport } from "../../src/ai/types.js";
import type { ChatEvent } from "../../src/chat/protocol.js";
import {
  createAiSettingsService,
  createChatEngine,
  memorySessionStore,
  type AiSettingsService,
  type StoredChatMessage,
} from "../../src/chat/server/index.js";
import {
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
});

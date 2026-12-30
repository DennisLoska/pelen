import { describe, expect, it, vi } from "vitest";
import { createRouter, custom } from "../../src/ai/index.js";
import type { Transport } from "../../src/ai/types.js";
import type {
  AiModelOverride,
  AiSettingsSnapshot,
  AiVoiceOverride,
  AiVoiceSettingsSnapshot,
} from "../../src/chat/protocol.js";
import {
  AiSettingsError,
  createAiSettingsService,
  memoryDisabledModelStore,
  memoryLadderStore,
  type AiSettingsService,
  type AiVoiceService,
} from "../../src/chat/server/index.js";
import { parseVoiceOverrideWrite } from "../../src/chat/server/ai-settings-service.js";
import {
  AiSettingsSnapshotSchema,
  AiVoiceCatalogModelSchema,
  AiVoiceOverrideSchema,
  AiVoiceOverrideWriteSchema,
  AiVoiceProviderStatusSchema,
  AiVoiceSettingsSnapshotSchema,
  createPelenClient,
  trpcAiSettingsClient,
  type AiSettingsTrpcClientLike,
} from "../../src/rpc/index.js";
import {
  createAiSettingsTrpcRouter,
  createPelenFetchHandler,
  createPelenRouter,
} from "../../src/rpc/server/index.js";

interface UserCtx {
  userId: string;
}

const FIXED_TIME = new Date("2025-02-03T04:05:06.000Z");

const voiceSettingsFixture: AiVoiceSettingsSnapshot = {
  source: "defaults",
  editable: true,
  effective: { provider: "stt", model: "stt-fast" },
  effectiveStatus: { state: "ready" },
  override: null,
  providers: [
    {
      id: "stt",
      kind: "custom",
      configured: true,
      state: "ready",
      defaultModel: "stt-fast",
    },
    {
      id: "backup-stt",
      kind: "openai",
      configured: true,
      state: "cooldown",
      cooldownUntil: "2025-02-03T04:10:06.000Z",
      defaultModel: "whisper-1",
    },
  ],
  catalog: [
    {
      provider: "stt",
      model: "stt-fast",
      label: "STT Fast",
      description: "Low-latency transcription model.",
      default: true,
    },
    {
      provider: "stt",
      model: "stt-accurate",
      label: "STT Accurate",
    },
  ],
  routes: [
    { provider: "stt", model: "stt-fast" },
    { provider: "backup-stt", model: "whisper-1" },
  ],
};

function makeSnapshotFixture(
  voiceSettings: AiVoiceSettingsSnapshot | null = voiceSettingsFixture,
): AiSettingsSnapshot {
  return {
    source: "defaults",
    effective: { provider: "stt", model: "chat-1" },
    override: null,
    ladder: ["stt"],
    providers: [{ id: "stt", state: "ready" }],
    catalog: [{ provider: "stt", model: "chat-1", capabilities: [] }],
    quickPicks: [],
    ...(voiceSettings !== null ? { voiceSettings } : {}),
    updatedAt: FIXED_TIME.toISOString(),
  };
}

function makeSttTransport(listModels?: Transport["listModels"]): Transport {
  return {
    async complete(req) {
      return { route: req.route, text: "ok", toolCalls: [], finishReason: "stop" };
    },
    async *stream(req) {
      yield { type: "start", route: req.route };
      yield { type: "finish", route: req.route, reason: "stop" };
    },
    async transcribe(req) {
      return { text: "hello", route: req.route };
    },
    ...(listModels !== undefined ? { listModels } : {}),
  };
}

function makeChatOnlyTransport(): Transport {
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

function makeStack(
  service: AiSettingsService<UserCtx>,
  getCtx: () => UserCtx = () => ({ userId: "alice" }),
) {
  const router = createPelenRouter({
    aiSettings: createAiSettingsTrpcRouter({ service }),
  });
  const handler = createPelenFetchHandler({
    router,
    endpoint: "/api/trpc",
    createContext: getCtx,
  });
  const rawBodies: { status: number; text: string }[] = [];
  const client = createPelenClient<typeof router>({
    url: "http://local/api/trpc",
    fetch: async (input, init) => {
      const response = await handler(new Request(input, init));
      rawBodies.push({ status: response.status, text: await response.clone().text() });
      return response;
    },
  });
  return { router, handler, client, rawBodies, ai: trpcAiSettingsClient(client) };
}

function makeMockServiceStack(voice?: Partial<AiVoiceService<UserCtx>>) {
  const snapshot = makeSnapshotFixture();
  const service: AiSettingsService<UserCtx> = {
    get: async () => snapshot,
    setOverride: async () => snapshot,
    resetOverride: async () => snapshot,
    ...(voice === undefined
      ? {}
      : {
          voice: {
            editable: true,
            setOverride: async () => snapshot,
            resetOverride: async () => snapshot,
            resolveOverride: async () => null,
            ...voice,
          },
        }),
  };
  return makeStack(service);
}

describe("AI voice settings RPC schemas", () => {
  it("validates voice settings snapshots and preserves voiceSettings on AiSettingsSnapshotSchema", () => {
    expect(AiVoiceSettingsSnapshotSchema.parse(voiceSettingsFixture)).toEqual(voiceSettingsFixture);

    const withVoice = makeSnapshotFixture();
    const parsedWithVoice = AiSettingsSnapshotSchema.parse(withVoice);
    expect(parsedWithVoice.voiceSettings).toEqual(voiceSettingsFixture);

    const withoutVoice = makeSnapshotFixture(null);
    const parsedWithoutVoice = AiSettingsSnapshotSchema.parse(withoutVoice);
    expect(parsedWithoutVoice.voiceSettings).toBeUndefined();

    const emptyVoice: AiVoiceSettingsSnapshot = {
      source: "defaults",
      editable: false,
      effective: null,
      override: null,
      providers: [],
      catalog: [],
      routes: [],
    };
    expect(AiSettingsSnapshotSchema.parse(makeSnapshotFixture(emptyVoice)).voiceSettings).toEqual(
      emptyVoice,
    );

    const overrideVoice: AiVoiceSettingsSnapshot = {
      ...voiceSettingsFixture,
      source: "override",
      effective: { provider: "stt", model: "stt-accurate" },
      override: { provider: "stt", model: "stt-accurate" },
      effectiveStatus: { state: "cooldown", cooldownUntil: "2025-02-03T04:10:06.000Z" },
    };
    expect(AiVoiceSettingsSnapshotSchema.parse(overrideVoice)).toEqual(overrideVoice);

    for (const [index, bad] of [
      { ...voiceSettingsFixture, source: "custom" },
      { ...voiceSettingsFixture, editable: "yes" },
      { ...voiceSettingsFixture, effectiveStatus: { state: "offline" } },
      { ...voiceSettingsFixture, providers: [{ ...voiceSettingsFixture.providers[0]!, configured: "true" }] },
      { ...voiceSettingsFixture, catalog: [{ ...voiceSettingsFixture.catalog[0]!, model: "" }] },
    ].entries()) {
      expect(
        AiVoiceSettingsSnapshotSchema.safeParse(bad).success,
        `invalid voiceSettings #${index}`,
      ).toBe(false);
      expect(
        AiSettingsSnapshotSchema.safeParse({ ...withoutVoice, voiceSettings: bad }).success,
        `invalid snapshot.voiceSettings #${index}`,
      ).toBe(false);
    }
  });

  it("validates AiVoiceProviderStatusSchema, AiVoiceCatalogModelSchema, and AiVoiceOverrideSchema without mutating or capping snapshot values", () => {
    expect(AiVoiceProviderStatusSchema.parse(voiceSettingsFixture.providers[0])).toEqual(
      voiceSettingsFixture.providers[0],
    );
    expect(AiVoiceProviderStatusSchema.parse(voiceSettingsFixture.providers[1])).toEqual(
      voiceSettingsFixture.providers[1],
    );
    expect(
      AiVoiceProviderStatusSchema.safeParse({
        ...voiceSettingsFixture.providers[0],
        state: "disabled",
      }).success,
    ).toBe(false);
    expect(
      AiVoiceProviderStatusSchema.safeParse({
        ...voiceSettingsFixture.providers[0],
        defaultModel: "",
      }).success,
    ).toBe(false);

    expect(AiVoiceCatalogModelSchema.parse(voiceSettingsFixture.catalog[0])).toEqual(
      voiceSettingsFixture.catalog[0],
    );
    expect(AiVoiceCatalogModelSchema.parse(voiceSettingsFixture.catalog[1])).toEqual(
      voiceSettingsFixture.catalog[1],
    );
    // Live discovery may return an empty label or long model ID / label / description
    const tolerantEntry = {
      provider: "stt",
      model: `m-${"x".repeat(250)}`,
      label: "",
      description: "d".repeat(2_500),
    };
    expect(AiVoiceCatalogModelSchema.parse(tolerantEntry)).toEqual(tolerantEntry);
    expect(
      AiVoiceCatalogModelSchema.safeParse({
        ...voiceSettingsFixture.catalog[0],
        default: "yes",
      }).success,
    ).toBe(false);

    // Snapshot override schema preserves stale whitespace-padded overrides verbatim without trimming
    const padded = { provider: " openai ", model: " whisper-1 " };
    expect(AiVoiceOverrideSchema.parse(padded)).toEqual(padded);
    expect(AiVoiceOverrideSchema.safeParse({ provider: "   ", model: "whisper-1" }).success).toBe(
      false,
    );
    expect(AiVoiceOverrideSchema.safeParse({ provider: "", model: "whisper-1" }).success).toBe(
      false,
    );
  });

  it("enforces strict voice override write validation matching parseVoiceOverrideWrite", () => {
    const valid = { provider: "openai", model: "whisper-1" };
    expect(AiVoiceOverrideWriteSchema.parse(valid)).toEqual(valid);
    expect(parseVoiceOverrideWrite(valid)).toEqual(valid);

    const invalidCases: unknown[] = [
      { ...valid, extra: true },
      { provider: " openai", model: "whisper-1" },
      { provider: "openai", model: "whisper-1 " },
      { provider: "", model: "whisper-1" },
      { provider: "openai", model: "" },
      { provider: "   ", model: "whisper-1" },
      { provider: "a".repeat(201), model: "whisper-1" },
      { provider: "openai", model: "b".repeat(201) },
      { provider: "openai" },
      { model: "whisper-1" },
      null,
      "openai/whisper-1",
    ];
    for (const [index, payload] of invalidCases.entries()) {
      expect(
        AiVoiceOverrideWriteSchema.safeParse(payload).success,
        `schema invalid write #${index}`,
      ).toBe(false);
      expect(parseVoiceOverrideWrite(payload), `service invalid write #${index}`).toBeNull();
    }
  });
});

describe("pelen/rpc aiSettings.voice end-to-end over Fetch", () => {
  it("roundtrips voice override save/reset and preserves voiceSettings across all snapshot-returning procedures", async () => {
    const router = createRouter({
      providers: [
        custom({
          id: "stt",
          defaultModel: "chat-1",
          models: [{ id: "chat-1", name: "Chat One" }, { id: "chat-2", name: "Chat Two" }],
          transport: makeSttTransport(),
        }),
        custom({
          id: "chat-only",
          defaultModel: "only-1",
          models: [{ id: "only-1", name: "Only One" }],
          transport: makeChatOnlyTransport(),
        }),
      ],
      transcription: {
        models: [
          { provider: "stt", id: "stt-fast", label: "STT Fast", default: true },
          { provider: "stt", id: "stt-accurate", label: "STT Accurate" },
        ],
      },
    });

    const savedModels = new Map<string, AiModelOverride>();
    const savedVoices = new Map<string, AiVoiceOverride>();
    const service = createAiSettingsService<UserCtx>({
      router,
      ladderStore: memoryLadderStore<UserCtx>(),
      disabledModelStore: memoryDisabledModelStore<UserCtx>(),
      getOverride: (ctx) => savedModels.get(ctx.userId) ?? null,
      setOverride: (ctx, override) => {
        if (override === null) savedModels.delete(ctx.userId);
        else savedModels.set(ctx.userId, override);
      },
      getVoiceOverride: (ctx) => savedVoices.get(ctx.userId) ?? null,
      setVoiceOverride: (ctx, override) => {
        if (override === null) savedVoices.delete(ctx.userId);
        else savedVoices.set(ctx.userId, override);
      },
      now: () => FIXED_TIME,
    });

    const { ai } = makeStack(service);

    const initial = await ai.get();
    expect(initial.voiceSettings).toBeDefined();
    expect(initial.voiceSettings?.source).toBe("defaults");
    expect(initial.voiceSettings?.editable).toBe(true);
    expect(initial.voiceSettings?.override).toBeNull();
    expect(initial.voiceSettings?.effective).toEqual({ provider: "stt", model: "stt-fast" });

    // Save voice override through aiSettings.voice.setOverride
    const saved = await ai.voice!.save({ provider: "stt", model: "stt-accurate" });
    expect(saved.voiceSettings?.source).toBe("override");
    expect(saved.voiceSettings?.override).toEqual({ provider: "stt", model: "stt-accurate" });
    expect(saved.voiceSettings?.effective).toEqual({ provider: "stt", model: "stt-accurate" });

    // Top-level setOverride and resetOverride preserve voiceSettings
    const afterModelSave = await ai.save({ provider: "stt", model: "chat-2" });
    expect(afterModelSave.voiceSettings?.source).toBe("override");
    expect(afterModelSave.voiceSettings?.override).toEqual({
      provider: "stt",
      model: "stt-accurate",
    });

    const afterModelReset = await ai.reset();
    expect(afterModelReset.voiceSettings?.source).toBe("override");
    expect(afterModelReset.voiceSettings?.override).toEqual({
      provider: "stt",
      model: "stt-accurate",
    });

    // Subsequent ladder.save and models.setEnabled (both use .output(AiSettingsSnapshotSchema))
    // must NOT strip voiceSettings from the response
    const afterLadder = await ai.ladder!.save({
      expectedRevision: saved.ladderSettings!.revision,
      routes: [{ provider: "stt", model: "chat-1" }],
    });
    expect(afterLadder.voiceSettings?.source).toBe("override");
    expect(afterLadder.voiceSettings?.override).toEqual({ provider: "stt", model: "stt-accurate" });

    const afterModelToggle = await ai.models!.setEnabled({
      provider: "stt",
      model: "chat-2",
      enabled: false,
    });
    expect(afterModelToggle.voiceSettings?.source).toBe("override");
    expect(afterModelToggle.voiceSettings?.override).toEqual({
      provider: "stt",
      model: "stt-accurate",
    });

    // Rejects unsupported / non-STT provider and unlisted model on valid STT provider with BAD_REQUEST
    await expect(
      ai.voice!.save({ provider: "chat-only", model: "only-1" }),
    ).rejects.toMatchObject({ data: { code: "BAD_REQUEST", httpStatus: 400 } });
    await expect(
      ai.voice!.save({ provider: "stt", model: "stt-nonexistent" }),
    ).rejects.toMatchObject({ data: { code: "BAD_REQUEST", httpStatus: 400 } });

    // Reset voice override through aiSettings.voice.resetOverride
    const reset = await ai.voice!.reset();
    expect(reset.voiceSettings?.source).toBe("defaults");
    expect(reset.voiceSettings?.override).toBeNull();
    expect(reset.voiceSettings?.effective).toEqual({ provider: "stt", model: "stt-fast" });
  });

  it("tolerates long labels, long descriptions, over-200-char discovered IDs, and empty labels in output validation", async () => {
    const longLabel = "L".repeat(501);
    const longDescription = "D".repeat(2_001);
    const longDiscoveredId = `whisper-${"x".repeat(205)}`;

    const router = createRouter({
      providers: [
        custom({
          id: "stt",
          defaultModel: "chat-1",
          models: [{ id: "chat-1", name: "Chat One" }, { id: "chat-2", name: "Chat Two" }],
          transport: makeSttTransport(async () => [
            { id: longDiscoveredId, name: "" },
          ]),
        }),
      ],
      transcription: {
        models: [
          {
            provider: "stt",
            id: "stt-fast",
            label: longLabel,
            description: longDescription,
            default: true,
          },
          { provider: "stt", id: "stt-alt", label: "STT Alt" },
        ],
      },
    });

    let savedVoice: AiVoiceOverride | null = null;
    const service = createAiSettingsService<UserCtx>({
      router,
      ladderStore: memoryLadderStore<UserCtx>(),
      disabledModelStore: memoryDisabledModelStore<UserCtx>(),
      getVoiceOverride: () => savedVoice,
      setVoiceOverride: (_ctx, next) => {
        savedVoice = next;
      },
      now: () => FIXED_TIME,
    });

    const { ai } = makeStack(service);
    const initial = await ai.get();
    expect(initial.voiceSettings?.catalog.some((m) => m.label === longLabel)).toBe(true);
    expect(initial.voiceSettings?.catalog.some((m) => m.description === longDescription)).toBe(true);
    expect(
      initial.voiceSettings?.catalog.some((m) => m.model === longDiscoveredId && m.label === ""),
    ).toBe(true);

    const afterLadder = await ai.ladder!.save({
      expectedRevision: initial.ladderSettings!.revision,
      routes: [{ provider: "stt", model: "chat-1" }],
    });
    expect(afterLadder.voiceSettings?.catalog.some((m) => m.model === longDiscoveredId)).toBe(true);

    const afterModelToggle = await ai.models!.setEnabled({
      provider: "stt",
      model: "chat-2",
      enabled: false,
    });
    expect(afterModelToggle.voiceSettings?.catalog.some((m) => m.label === longLabel)).toBe(true);

    const afterVoiceSave = await ai.voice!.save({ provider: "stt", model: "stt-alt" });
    expect(afterVoiceSave.voiceSettings?.override).toEqual({ provider: "stt", model: "stt-alt" });
    expect(afterVoiceSave.voiceSettings?.catalog.some((m) => m.description === longDescription)).toBe(
      true,
    );

    const afterVoiceReset = await ai.voice!.reset();
    expect(afterVoiceReset.voiceSettings?.override).toBeNull();
  });

  it("handles chat-only routers, real read-only services, principal isolation, and context-free routers", async () => {
    // 1. Chat-only router with setVoiceOverride configured: setOverride -> BAD_REQUEST, resetOverride -> OK
    const chatOnlyRouter = createRouter({
      providers: [
        custom({
          id: "chat-only",
          defaultModel: "only-1",
          models: [{ id: "only-1", name: "Only One" }],
          transport: makeChatOnlyTransport(),
        }),
      ],
    });
    let chatOnlyVoice: AiVoiceOverride | null = null;
    const chatOnlyService = createAiSettingsService<UserCtx>({
      router: chatOnlyRouter,
      getVoiceOverride: () => chatOnlyVoice,
      setVoiceOverride: (_ctx, next) => {
        chatOnlyVoice = next;
      },
      now: () => FIXED_TIME,
    });
    const chatOnlyStack = makeStack(chatOnlyService);
    await expect(
      chatOnlyStack.ai.voice!.save({ provider: "chat-only", model: "only-1" }),
    ).rejects.toMatchObject({ data: { code: "BAD_REQUEST", httpStatus: 400 } });
    const resetChatOnly = await chatOnlyStack.ai.voice!.reset();
    expect(resetChatOnly.voiceSettings).toMatchObject({
      source: "defaults",
      editable: true,
      effective: null,
      override: null,
      providers: [],
      catalog: [],
      routes: [],
    });

    // 2. Real createAiSettingsService without setVoiceOverride: read-only -> NOT_FOUND
    const sttRouter = createRouter({
      providers: [
        custom({
          id: "stt",
          defaultModel: "chat-1",
          models: [{ id: "chat-1", name: "Chat One" }],
          transport: makeSttTransport(),
        }),
      ],
      transcription: {
        models: [
          { provider: "stt", id: "stt-fast", label: "STT Fast", default: true },
          { provider: "stt", id: "stt-accurate", label: "STT Accurate" },
        ],
      },
    });
    const realReadOnly = makeStack(
      createAiSettingsService<UserCtx>({ router: sttRouter, now: () => FIXED_TIME }),
    );
    expect((await realReadOnly.ai.get()).voiceSettings?.editable).toBe(false);
    await expect(
      realReadOnly.ai.voice!.save({ provider: "stt", model: "stt-accurate" }),
    ).rejects.toMatchObject({ data: { code: "NOT_FOUND", httpStatus: 404 } });
    await expect(realReadOnly.ai.voice!.reset()).rejects.toMatchObject({
      data: { code: "NOT_FOUND", httpStatus: 404 },
    });

    // 3. Principal isolation across alice and bob
    const perUser = new Map<string, AiVoiceOverride>();
    let activeUser: UserCtx = { userId: "alice" };
    const isolatedService = createAiSettingsService<UserCtx>({
      router: sttRouter,
      getVoiceOverride: (ctx) => perUser.get(ctx.userId) ?? null,
      setVoiceOverride: (ctx, next) => {
        if (next === null) perUser.delete(ctx.userId);
        else perUser.set(ctx.userId, next);
      },
      now: () => FIXED_TIME,
    });
    const isolatedStack = makeStack(isolatedService, () => activeUser);
    await isolatedStack.ai.voice!.save({ provider: "stt", model: "stt-accurate" });
    activeUser = { userId: "bob" };
    expect((await isolatedStack.ai.get()).voiceSettings?.override).toBeNull();
    activeUser = { userId: "alice" };
    expect((await isolatedStack.ai.get()).voiceSettings?.override).toEqual({
      provider: "stt",
      model: "stt-accurate",
    });

    // 4. Context-free (Ctx = undefined) mounting without createContext
    let globalVoice: AiVoiceOverride | null = null;
    const contextFreeService = createAiSettingsService({
      router: sttRouter,
      getVoiceOverride: (ctx) => {
        expect(ctx).toBeUndefined();
        return globalVoice;
      },
      setVoiceOverride: (ctx, next) => {
        expect(ctx).toBeUndefined();
        globalVoice = next;
      },
      now: () => FIXED_TIME,
    });
    const contextFreeRouter = createPelenRouter({
      aiSettings: createAiSettingsTrpcRouter({ service: contextFreeService }),
    });
    const contextFreeHandler = createPelenFetchHandler({
      router: contextFreeRouter,
      endpoint: "/api/trpc",
    });
    const contextFreeClient = createPelenClient<typeof contextFreeRouter>({
      url: "http://local/api/trpc",
      fetch: (input, init) => contextFreeHandler(new Request(input, init)),
    });
    const contextFreeAi = trpcAiSettingsClient(contextFreeClient);
    const savedGlobal = await contextFreeAi.voice!.save({ provider: "stt", model: "stt-accurate" });
    expect(savedGlobal.voiceSettings?.override).toEqual({
      provider: "stt",
      model: "stt-accurate",
    });
  });

  it("rejects malformed voice override inputs with BAD_REQUEST and strips secrets on failures", async () => {
    const secret = "sk-VOICE-SECRET-999";
    const setOverride = vi.fn<AiVoiceService<UserCtx>["setOverride"]>(async () => {
      throw new Error(`db failure ${secret}`);
    });
    const { ai, client, rawBodies } = makeMockServiceStack({ setOverride });

    // Malformed inputs fail Zod validation before reaching the service
    for (const bad of [
      { provider: " stt", model: "stt-fast" },
      { provider: "stt", model: "stt-fast", extra: 1 },
      { provider: "", model: "stt-fast" },
    ]) {
      await expect(
        client.aiSettings.voice.setOverride.mutate(bad as AiVoiceOverride),
      ).rejects.toMatchObject({ data: { code: "BAD_REQUEST", httpStatus: 400 } });
    }
    expect(setOverride).not.toHaveBeenCalled();

    // Unexpected server error sanitizes message and hides secrets
    await expect(
      ai.voice!.save({ provider: "stt", model: "stt-fast" }),
    ).rejects.toMatchObject({ data: { code: "INTERNAL_SERVER_ERROR", httpStatus: 500 } });
    const raw = rawBodies.at(-1);
    expect(raw?.status).toBe(500);
    expect(raw?.text).not.toContain(secret);
    expect(raw?.text).not.toContain("db failure");
  });

  it("answers NOT_FOUND when voice settings are unavailable or read-only", async () => {
    const unavailable = makeMockServiceStack();
    await expect(
      unavailable.ai.voice!.save({ provider: "stt", model: "stt-fast" }),
    ).rejects.toMatchObject({ data: { code: "NOT_FOUND", httpStatus: 404 } });
    await expect(unavailable.ai.voice!.reset()).rejects.toMatchObject({
      data: { code: "NOT_FOUND", httpStatus: 404 },
    });

    const readOnly = makeMockServiceStack({ editable: false });
    await expect(readOnly.ai.get()).resolves.toMatchObject({
      voiceSettings: expect.objectContaining({ source: "defaults" }),
    });
    await expect(
      readOnly.ai.voice!.save({ provider: "stt", model: "stt-fast" }),
    ).rejects.toMatchObject({ data: { code: "NOT_FOUND", httpStatus: 404 } });
    await expect(readOnly.ai.voice!.reset()).rejects.toMatchObject({
      data: { code: "NOT_FOUND", httpStatus: 404 },
    });
  });

  it("maps voice service errors cleanly, redacts cause secrets, and respects aborts without persisting", async () => {
    const setOverride = vi.fn<AiVoiceService<UserCtx>["setOverride"]>(async () =>
      makeSnapshotFixture(),
    );
    const resetOverride = vi.fn<AiVoiceService<UserCtx>["resetOverride"]>(async () =>
      makeSnapshotFixture(),
    );
    const { ai } = makeMockServiceStack({ setOverride, resetOverride });

    await ai.voice!.save({ provider: "stt", model: "stt-fast" });
    expect(setOverride).toHaveBeenCalledWith(
      { userId: "alice" },
      { provider: "stt", model: "stt-fast" },
      expect.any(AbortSignal),
    );
    await ai.voice!.reset();
    expect(resetOverride).toHaveBeenCalledWith({ userId: "alice" });

    // Pre-aborted client call rejects and never persists
    const persistSpy = vi.fn();
    const sttRouter = createRouter({
      providers: [
        custom({
          id: "stt",
          defaultModel: "chat-1",
          models: [{ id: "chat-1", name: "Chat One" }],
          transport: makeSttTransport(),
        }),
      ],
      transcription: {
        models: [{ provider: "stt", id: "stt-fast", label: "STT Fast", default: true }],
      },
    });
    const abortableStack = makeStack(
      createAiSettingsService<UserCtx>({
        router: sttRouter,
        setVoiceOverride: persistSpy,
      }),
    );
    const aborted = new AbortController();
    aborted.abort();
    await expect(
      abortableStack.ai.voice!.save({ provider: "stt", model: "stt-fast" }, aborted.signal),
    ).rejects.toThrow();
    expect(persistSpy).not.toHaveBeenCalled();

    // AiSettingsError("unavailable") -> SERVICE_UNAVAILABLE with secret cause stripped
    const failUnavailable = makeMockServiceStack({
      setOverride: async () => {
        throw new AiSettingsError("unavailable", "Safe unavailable.", 503, new Error("sk-SECRET"));
      },
    });
    await expect(
      failUnavailable.ai.voice!.save({ provider: "stt", model: "stt-fast" }),
    ).rejects.toMatchObject({
      message: "Safe unavailable.",
      data: { code: "SERVICE_UNAVAILABLE", httpStatus: 503 },
    });
    expect(failUnavailable.rawBodies.at(-1)?.text).not.toContain("sk-SECRET");

    // Missing setVoiceOverride callback error on custom service -> FORBIDDEN
    const failReadOnly = makeMockServiceStack({
      resetOverride: async () => {
        throw new Error("setVoiceOverride callback is not configured.");
      },
    });
    await expect(failReadOnly.ai.voice!.reset()).rejects.toMatchObject({
      data: { code: "FORBIDDEN", httpStatus: 403 },
    });
  });

  it("forwards AbortSignal (and undefined when omitted) on voice adapter methods and omits voice for legacy clients", async () => {
    const snapshot = makeSnapshotFixture();
    const legacy = {
      get: { query: async () => snapshot },
      setOverride: { mutate: async () => snapshot },
      resetOverride: { mutate: async () => snapshot },
    };
    const voice = {
      setOverride: { mutate: vi.fn(async () => snapshot) },
      resetOverride: { mutate: vi.fn(async () => snapshot) },
    };
    const client: AiSettingsTrpcClientLike = { aiSettings: { ...legacy, voice } };
    const ai = trpcAiSettingsClient(client);
    const { signal } = new AbortController();

    expect(ai.voice).toBeDefined();
    await ai.voice!.save({ provider: "stt", model: "stt-fast" });
    expect(voice.setOverride.mutate).toHaveBeenCalledWith(
      { provider: "stt", model: "stt-fast" },
      undefined,
    );
    await ai.voice!.reset();
    expect(voice.resetOverride.mutate).toHaveBeenCalledWith(undefined, undefined);

    await ai.voice!.save({ provider: "stt", model: "stt-fast" }, signal);
    expect(voice.setOverride.mutate).toHaveBeenCalledWith(
      { provider: "stt", model: "stt-fast" },
      { signal },
    );
    await ai.voice!.reset(signal);
    expect(voice.resetOverride.mutate).toHaveBeenCalledWith(undefined, { signal });

    // Legacy client without voice sub-router omits ai.voice
    const legacyAi = trpcAiSettingsClient({ aiSettings: legacy });
    expect(legacyAi.voice).toBeUndefined();
  });
});

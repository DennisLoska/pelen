import { describe, expect, it, vi } from "vitest";
import { PelenError } from "../../src/ai/errors.js";
import type {
  Router,
  RouterStatus,
  StatusOptions,
} from "../../src/ai/types.js";
import type {
  AiLadderState,
  AiLadderWrite,
  AiProviderModels,
  AiSettingsSnapshot,
} from "../../src/chat/protocol.js";
import {
  createAiSettingsService,
  type AiLadderStore,
  type AiSettingsService,
  type StoredAiLadder,
} from "../../src/chat/server/index.js";
import { parseLadderWrite } from "../../src/chat/server/ai-settings-service.js";
import {
  AiLadderRouteStatusSchema,
  AiLadderStateSchema,
  AiLadderWriteSchema,
  AiProviderModelDiscoveryIssueSchema,
  AiProviderModelOptionSchema,
  AiProviderModelsInputSchema,
  AiProviderModelsSchema,
  AiProviderModelSourceSchema,
  AiSettingsSnapshotSchema,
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

interface FakeRoute {
  provider: string;
  model: string;
}

interface FakeDiscoveryCall {
  provider: string;
  refresh: boolean;
}

interface FakeLadderState {
  deployment: FakeRoute[];
  discoveryCalls: FakeDiscoveryCall[];
}

const alice: UserCtx = { userId: "alice" };
const revisionZero = "0";
const fixedCheckedAt = "2025-02-03T04:05:06.000Z";
const fixedNow = () => new Date(fixedCheckedAt);

function makeState(): FakeLadderState {
  return {
    deployment: [
      { provider: "alpha", model: "alpha-default" },
      { provider: "beta", model: "beta-default" },
    ],
    discoveryCalls: [],
  };
}

/** Live discovery inventory: `alpha-fresh` only appears on an explicit refresh. */
function liveModels(provider: string, refresh: boolean): string[] {
  if (provider === "alpha") {
    return refresh
      ? ["alpha-default", "alpha-live", "alpha-fresh"]
      : ["alpha-default", "alpha-live"];
  }
  return ["beta-default"];
}

function makeLadderRouter(state: FakeLadderState): Router {
  const defaults = new Map(state.deployment.map((route) => [route.provider, route.model]));

  const status = async (options?: StatusOptions): Promise<RouterStatus> => ({
    providers: [...defaults.entries()].map(([provider, defaultModel]) => ({
      provider,
      configured: true,
      defaultModel,
      cooldowns: [],
      health: "ready" as const,
    })),
    ladder:
      options?.ladder !== undefined
        ? options.ladder.map((route) => route.provider)
        : state.deployment.map((route) => route.provider),
  });

  return {
    status,
    listModels: async () => ({
      models: [...defaults.entries()].map(([provider, model]) => ({
        provider,
        id: model,
        allowed: true,
      })),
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
    ladderSettings: {
      validateLadder(ladder: readonly FakeRoute[]): void {
        if (ladder.length === 0) {
          throw new PelenError("invalid_request");
        }
        const seen = new Set<string>();
        for (const route of ladder) {
          const key = `${route.provider}\0${route.model}`;
          if (seen.has(key) || !defaults.has(route.provider)) {
            throw new PelenError("invalid_request");
          }
          seen.add(key);
        }
      },
      async listProviderModels(
        provider: string,
        options?: { refresh?: boolean; signal?: AbortSignal },
      ) {
        state.discoveryCalls.push({ provider, refresh: options?.refresh === true });
        if (!defaults.has(provider)) {
          throw new PelenError("invalid_request");
        }
        return {
          provider,
          models: liveModels(provider, options?.refresh === true).map((id) => ({
            provider,
            id,
            allowed: true,
            source: "live" as const,
          })),
          issues: [],
          checkedAt: fixedCheckedAt,
        };
      },
    },
  } as unknown as Router;
}

function cloneRoutes(
  routes: readonly FakeRoute[] | null,
): FakeRoute[] | null {
  return routes === null ? null : routes.map((route) => ({ ...route }));
}

function createTestLadderStore(): AiLadderStore<UserCtx> {
  const states = new Map<string, StoredAiLadder>();
  const read = ({ userId }: UserCtx): StoredAiLadder => {
    const state = states.get(userId);
    return state === undefined
      ? { revision: revisionZero, routes: null }
      : { revision: state.revision, routes: cloneRoutes(state.routes) };
  };
  return {
    read: async (ctx) => read(ctx),
    compareAndSet: async (ctx, input) => {
      const { revision } = read(ctx);
      if (input.expectedRevision !== revision) {
        return { ok: false };
      }
      states.set(ctx.userId, {
        revision: String(Number(revision) + 1),
        routes: cloneRoutes(input.routes),
      });
      return { ok: true, value: read(ctx) };
    },
  };
}

function makeService(
  state: FakeLadderState,
  options: {
    store?: AiLadderStore<UserCtx>;
    ladder?: boolean;
  } = {},
): AiSettingsService<UserCtx> {
  const overrides = new Map<string, FakeRoute>();
  return createAiSettingsService<UserCtx>({
    router: makeLadderRouter(state),
    getOverride: (ctx) => overrides.get(ctx.userId) ?? null,
    setOverride: (ctx, override) => {
      if (override === null) {
        overrides.delete(ctx.userId);
      } else {
        overrides.set(ctx.userId, override);
      }
    },
    ...(options.ladder === false ? {} : { ladderStore: options.store ?? createTestLadderStore() }),
    now: fixedNow,
  });
}

function makeStack(service: AiSettingsService<UserCtx>) {
  const appRouter = createPelenRouter({
    aiSettings: createAiSettingsTrpcRouter({ service }),
  });
  const handler = createPelenFetchHandler({
    router: appRouter,
    endpoint: "/api/trpc",
    createContext: (): UserCtx => alice,
  });
  const rawBodies: { status: number; text: string }[] = [];
  const client = createPelenClient<typeof appRouter>({
    url: "http://local/api/trpc",
    fetch: async (input, init) => {
      const response = await handler(new Request(input, init));
      rawBodies.push({ status: response.status, text: await response.clone().text() });
      return response;
    },
  });
  return { appRouter, handler, client, rawBodies, ai: trpcAiSettingsClient(client) };
}

const providerModelsFixture: AiProviderModels = {
  provider: "alpha",
  models: [
    { provider: "alpha", model: "alpha-default", capabilities: [], source: "live" },
  ],
  issues: [],
  checkedAt: fixedCheckedAt,
};

const ladderStateFixture: AiLadderState = {
  revision: "1",
  deployment: [{ provider: "alpha", model: "alpha-default" }],
  saved: null,
  invalid: false,
};

function makeSnapshotFixture(): AiSettingsSnapshot {
  return {
    source: "defaults",
    effective: { provider: "alpha", model: "alpha-default" },
    override: null,
    ladder: ["alpha", "beta"],
    providers: [{ id: "alpha", state: "ready" }],
    catalog: [{ provider: "alpha", model: "alpha-default", capabilities: [] }],
    quickPicks: [],
    updatedAt: fixedCheckedAt,
  };
}

describe("AI ladder RPC schemas", () => {
  it("validates the provider model source and discovery issue enums", () => {
    for (const source of ["live", "stale", "catalog", "saved"]) {
      expect(AiProviderModelSourceSchema.safeParse(source).success, source).toBe(true);
    }
    expect(AiProviderModelSourceSchema.safeParse("cached").success).toBe(false);
    expect(AiProviderModelSourceSchema.safeParse("").success).toBe(false);

    for (const issue of [
      "unconfigured",
      "unsupported",
      "unauthorized",
      "rate_limited",
      "timeout",
      "unavailable",
    ]) {
      expect(AiProviderModelDiscoveryIssueSchema.safeParse(issue).success, issue).toBe(true);
    }
    expect(AiProviderModelDiscoveryIssueSchema.safeParse("internal").success).toBe(false);
    expect(AiProviderModelDiscoveryIssueSchema.safeParse(42).success).toBe(false);
  });

  it("accepts valid ladder writes and resets, rejecting malformed payloads", () => {
    expect(
      AiLadderWriteSchema.safeParse({
        expectedRevision: revisionZero,
        routes: [
          { provider: "alpha", model: "alpha-default" },
          { provider: "beta", model: "beta-default" },
        ],
      }).success,
    ).toBe(true);
    expect(
      AiLadderWriteSchema.safeParse({ expectedRevision: revisionZero, routes: null }).success,
    ).toBe(true);

    const invalidWrites: unknown[] = [
      // extra top-level key
      { expectedRevision: revisionZero, routes: null, source: "override" },
      // empty routes array
      { expectedRevision: revisionZero, routes: [] },
      // duplicate provider and model pair
      {
        expectedRevision: revisionZero,
        routes: [
          { provider: "alpha", model: "alpha-default" },
          { provider: "alpha", model: "alpha-default" },
        ],
      },
      // empty, whitespace-only and padded IDs
      { expectedRevision: "", routes: null },
      { expectedRevision: "   ", routes: null },
      { expectedRevision: " 0 ", routes: null },
      { expectedRevision: revisionZero, routes: [{ provider: "", model: "alpha-default" }] },
      { expectedRevision: revisionZero, routes: [{ provider: "   ", model: "alpha-default" }] },
      { expectedRevision: revisionZero, routes: [{ provider: " alpha ", model: "alpha-default" }] },
      { expectedRevision: revisionZero, routes: [{ provider: "alpha", model: " alpha-default " }] },
      // over-200-character IDs
      { expectedRevision: "a".repeat(201), routes: null },
      {
        expectedRevision: revisionZero,
        routes: [{ provider: "a".repeat(201), model: "alpha-default" }],
      },
      {
        expectedRevision: revisionZero,
        routes: [{ provider: "alpha", model: "a".repeat(201) }],
      },
      // strict route objects
      {
        expectedRevision: revisionZero,
        routes: [{ provider: "alpha", model: "alpha-default", weight: 1 }],
      },
      // malformed containers
      { expectedRevision: revisionZero, routes: "alpha" },
      { expectedRevision: revisionZero },
      { routes: null },
      null,
    ];
    for (const [index, value] of invalidWrites.entries()) {
      expect(AiLadderWriteSchema.safeParse(value).success, `invalid write #${index}`).toBe(false);
    }
  });

  it("validates provider model inputs, options and provider model lists", () => {
    expect(AiProviderModelsInputSchema.safeParse({ provider: "alpha" }).success).toBe(true);
    for (const [index, value] of [
      {},
      { provider: "" },
      { provider: "  " },
      { provider: " alpha " },
      { provider: "a".repeat(201) },
      { provider: "alpha", refresh: true },
      null,
    ].entries()) {
      expect(
        AiProviderModelsInputSchema.safeParse(value).success,
        `invalid input #${index}`,
      ).toBe(false);
    }

    expect(AiProviderModelOptionSchema.safeParse(providerModelsFixture.models[0]).success).toBe(
      true,
    );
    expect(
      AiProviderModelOptionSchema.safeParse({
        ...providerModelsFixture.models[0],
        source: "unknown",
      }).success,
    ).toBe(false);
    expect(
      AiProviderModelOptionSchema.safeParse({
        provider: "alpha",
        model: "alpha-default",
        capabilities: [],
      }).success,
    ).toBe(false);

    expect(AiProviderModelsSchema.safeParse(providerModelsFixture).success).toBe(true);
    expect(
      AiProviderModelsSchema.safeParse({
        ...providerModelsFixture,
        checkedAt: null,
        issues: ["timeout"],
      }).success,
    ).toBe(true);
    expect(
      AiProviderModelsSchema.safeParse({
        ...providerModelsFixture,
        issues: ["unknown_issue"],
      }).success,
    ).toBe(false);
    expect(
      AiProviderModelsSchema.safeParse({
        ...providerModelsFixture,
        models: [{ ...providerModelsFixture.models[0], source: "cache" }],
      }).success,
    ).toBe(false);
  });

  it("validates the ladder state and snapshots with and without ladderSettings", () => {
    expect(AiLadderStateSchema.safeParse(ladderStateFixture).success).toBe(true);
    expect(
      AiLadderStateSchema.safeParse({
        ...ladderStateFixture,
        saved: [{ provider: "alpha", model: "alpha-default" }],
        invalid: true,
      }).success,
    ).toBe(true);
    expect(
      AiLadderStateSchema.safeParse({ ...ladderStateFixture, invalid: "no" }).success,
    ).toBe(false);

    const snapshot = makeSnapshotFixture();
    expect(AiSettingsSnapshotSchema.safeParse(snapshot).success).toBe(true);
    expect(
      AiSettingsSnapshotSchema.safeParse({ ...snapshot, ladderSettings: ladderStateFixture })
        .success,
    ).toBe(true);
    expect(
      AiSettingsSnapshotSchema.safeParse({
        ...snapshot,
        ladderSettings: { ...ladderStateFixture, revision: 7 },
      }).success,
    ).toBe(false);
  });

  it("accepts the same ladder writes as the service", () => {
    const repeatedProvider = {
      expectedRevision: revisionZero,
      routes: [
        { provider: "alpha", model: "alpha-default" },
        { provider: "beta", model: "beta-default" },
        { provider: "alpha", model: "alpha-live" },
      ],
    };
    const repeatedPair = {
      expectedRevision: revisionZero,
      routes: [
        { provider: "alpha", model: "alpha-default" },
        { provider: "alpha", model: "alpha-default" },
      ],
    };
    const repeated64 = {
      expectedRevision: revisionZero,
      routes: Array.from({ length: 64 }, (_, i) => ({ provider: "alpha", model: `m-${i}` })),
    };
    const repeated65 = {
      expectedRevision: revisionZero,
      routes: Array.from({ length: 65 }, (_, i) => ({ provider: "alpha", model: `m-${i}` })),
    };
    const unique65 = {
      expectedRevision: revisionZero,
      routes: Array.from({ length: 65 }, (_, i) => ({ provider: `p-${i}`, model: "m" })),
    };

    for (const [label, payload, expected] of [
      ["repeated provider", repeatedProvider, true],
      ["repeated pair", repeatedPair, false],
      ["64 steps on one provider", repeated64, true],
      ["65 steps on one provider", repeated65, false],
      ["65 unique providers", unique65, true],
    ] as const) {
      expect(AiLadderWriteSchema.safeParse(payload).success, label).toBe(expected);
      expect(parseLadderWrite(payload) !== null, `${label} (service)`).toBe(expected);
    }

    const pairResult = AiLadderWriteSchema.safeParse(repeatedPair);
    expect(pairResult.success).toBe(false);
    if (!pairResult.success) {
      expect(pairResult.error.issues.map((issue) => issue.message)).toContain(
        "Ladder routes must not repeat a provider and model pair.",
      );
    }
  });

  it("keeps ladderRoutes in snapshots and rejects unknown states", () => {
    const ladderRoutes = [
      { provider: "alpha", model: "alpha-default", state: "ready" as const },
      {
        provider: "beta",
        model: "beta-default",
        state: "cooldown" as const,
        cooldownUntil: fixedCheckedAt,
      },
      { provider: "alpha", model: "alpha-live", state: "unconfigured" as const },
    ];
    expect(
      AiSettingsSnapshotSchema.parse({ ...makeSnapshotFixture(), ladderRoutes }).ladderRoutes,
    ).toEqual(ladderRoutes);
    expect(
      AiLadderRouteStatusSchema.safeParse({ ...ladderRoutes[0], state: "disabled" }).success,
    ).toBe(false);
  });
});

describe("pelen/rpc aiSettings.ladder end-to-end over Fetch", () => {
  it("roundtrips save, models, refreshModels and reset through the typed client", async () => {
    const state = makeState();
    const { ai, client } = makeStack(makeService(state));

    const initial = await ai.get();
    expect(initial.ladderSettings).toEqual({
      revision: revisionZero,
      deployment: [
        { provider: "alpha", model: "alpha-default" },
        { provider: "beta", model: "beta-default" },
      ],
      saved: null,
      invalid: false,
    });
    expect(ai.ladder).toBeDefined();

    // Mutation: aiSettings.ladder.save
    const saved = await ai.ladder!.save({
      expectedRevision: revisionZero,
      routes: [{ provider: "alpha", model: "alpha-live" }],
    });
    const savedRevision = saved.ladderSettings!.revision;
    expect(saved).toMatchObject({
      ladder: ["alpha"],
      source: "defaults",
      override: null,
      effective: { provider: "alpha", model: "alpha-live" },
      ladderSettings: {
        revision: savedRevision,
        saved: [{ provider: "alpha", model: "alpha-live" }],
        invalid: false,
      },
    });
    expect(savedRevision).not.toBe(revisionZero);

    const reloaded = await ai.get();
    expect(reloaded.ladderSettings?.revision).toBe(savedRevision);
    expect(reloaded.ladderSettings?.saved).toEqual([
      { provider: "alpha", model: "alpha-live" },
    ]);

    // Query: aiSettings.ladder.models (no refresh)
    const models = await ai.ladder!.models("alpha");
    expect(models.provider).toBe("alpha");
    expect(models.issues).toEqual([]);
    expect(models.checkedAt).toBe(fixedCheckedAt);
    expect(models.models.map((entry) => entry.model)).toEqual(["alpha-default", "alpha-live"]);
    expect(models.models.every((entry) => entry.source === "live")).toBe(true);
    expect(state.discoveryCalls.at(-1)).toEqual({ provider: "alpha", refresh: false });

    // Mutation: aiSettings.ladder.refreshModels passes refresh: true
    const refreshed = await ai.ladder!.refreshModels("alpha");
    expect(refreshed.models.map((entry) => entry.model)).toEqual([
      "alpha-default",
      "alpha-live",
      "alpha-fresh",
    ]);
    expect(state.discoveryCalls.at(-1)).toEqual({ provider: "alpha", refresh: true });

    // Reset advances the revision and restores the deployment Ladder
    const reset = await ai.ladder!.save({
      expectedRevision: savedRevision,
      routes: null,
    });
    const resetRevision = reset.ladderSettings!.revision;
    expect(resetRevision).not.toBe(savedRevision);
    expect(reset.ladderSettings).toMatchObject({ saved: null, invalid: false });
    expect(reset.ladder).toEqual(["alpha", "beta"]);
    expect(reset.effective).toEqual({ provider: "alpha", model: "alpha-default" });

    // Raw wire result satisfies the shared AiProviderModels shape
    const rawModels = await client.aiSettings.ladder.models.query({ provider: "beta" });
    expect(rawModels).toEqual({
      provider: "beta",
      models: [expect.objectContaining({ provider: "beta", model: "beta-default" })],
      issues: [],
      checkedAt: fixedCheckedAt,
    });
    expect(AiProviderModelsSchema.safeParse(rawModels).success).toBe(true);
  });

  it("rejects a stale revision with CONFLICT without mutating stored state", async () => {
    const { ai } = makeStack(makeService(makeState()));

    const first = await ai.ladder!.save({
      expectedRevision: revisionZero,
      routes: [{ provider: "alpha", model: "alpha-default" }],
    });
    const revision = first.ladderSettings!.revision;

    await expect(
      ai.ladder!.save({
        expectedRevision: revisionZero,
        routes: [{ provider: "alpha", model: "alpha-live" }],
      }),
    ).rejects.toMatchObject({ data: { code: "CONFLICT", httpStatus: 409 } });

    const after = await ai.get();
    expect(after.ladderSettings).toMatchObject({
      revision,
      saved: [{ provider: "alpha", model: "alpha-default" }],
    });
  });

  it("maps ladder store failures to a sanitized SERVICE_UNAVAILABLE", async () => {
    const secret = "sk-STORE-SECRET-123";
    const failingStore: AiLadderStore<UserCtx> = {
      read: async () => ({ revision: revisionZero, routes: null }),
      compareAndSet: async () => {
        throw new Error(`ladder database down ${secret}`);
      },
    };
    const { ai, rawBodies } = makeStack(makeService(makeState(), { store: failingStore }));

    await expect(
      ai.ladder!.save({
        expectedRevision: revisionZero,
        routes: [{ provider: "alpha", model: "alpha-default" }],
      }),
    ).rejects.toMatchObject({ data: { code: "SERVICE_UNAVAILABLE", httpStatus: 503 } });

    const body = rawBodies.at(-1);
    expect(body?.status).toBe(503);
    expect(body?.text).not.toContain(secret);
    expect(body?.text).not.toContain("ladder database down");
  });

  it("maps invalid models and malformed ladder input to BAD_REQUEST", async () => {
    const { ai, client } = makeStack(makeService(makeState()));

    // A model with no eligibility evidence
    await expect(
      ai.ladder!.save({
        expectedRevision: revisionZero,
        routes: [{ provider: "alpha", model: "alpha-unknown" }],
      }),
    ).rejects.toMatchObject({ data: { code: "BAD_REQUEST", httpStatus: 400 } });

    // Zod-level rejections on the mutation input
    const malformedWrites: unknown[] = [
      { expectedRevision: " ", routes: null },
      { expectedRevision: revisionZero, routes: [] },
      // duplicate provider and model pair
      {
        expectedRevision: revisionZero,
        routes: [
          { provider: "alpha", model: "alpha-default" },
          { provider: "alpha", model: "alpha-default" },
        ],
      },
      { expectedRevision: revisionZero, routes: null, extra: true },
      { expectedRevision: revisionZero, routes: [{ provider: " alpha ", model: "alpha-live" }] },
    ];
    for (const write of malformedWrites) {
      await expect(
        client.aiSettings.ladder.save.mutate(write as AiLadderWrite),
      ).rejects.toMatchObject({ data: { code: "BAD_REQUEST", httpStatus: 400 } });
    }

    // Invalid provider input on models/refreshModels
    await expect(
      ai.ladder!.models(" alpha "),
    ).rejects.toMatchObject({ data: { code: "BAD_REQUEST", httpStatus: 400 } });
    await expect(
      client.aiSettings.ladder.refreshModels.mutate({ provider: " alpha " }),
    ).rejects.toMatchObject({ data: { code: "BAD_REQUEST", httpStatus: 400 } });
  });

  it("returns NOT_FOUND for ladder procedures when editing is disabled while legacy procedures work", async () => {
    const state = makeState();
    const { ai, client } = makeStack(makeService(state, { ladder: false }));

    const ladderEntry = client.aiSettings.ladder;
    expect(ladderEntry).toBeDefined();

    await expect(
      ai.ladder!.save({
        expectedRevision: revisionZero,
        routes: [{ provider: "alpha", model: "alpha-default" }],
      }),
    ).rejects.toMatchObject({ data: { code: "NOT_FOUND", httpStatus: 404 } });
    await expect(ai.ladder!.models("alpha")).rejects.toMatchObject({
      data: { code: "NOT_FOUND", httpStatus: 404 },
    });
    await expect(ai.ladder!.refreshModels("alpha")).rejects.toMatchObject({
      data: { code: "NOT_FOUND", httpStatus: 404 },
    });
    await expect(ladderEntry.models.query({ provider: "alpha" })).rejects.toMatchObject({
      data: { code: "NOT_FOUND", httpStatus: 404 },
    });
    expect(state.discoveryCalls).toEqual([]);

    // Legacy get/setOverride/resetOverride keep working unchanged
    const initial = await ai.get();
    expect(initial.ladderSettings).toBeUndefined();
    expect(initial.source).toBe("defaults");

    const pinned = await ai.save({ provider: "alpha", model: "alpha-default" });
    expect(pinned.source).toBe("override");
    expect(pinned.override).toEqual({ provider: "alpha", model: "alpha-default" });

    const cleared = await ai.reset();
    expect(cleared.source).toBe("defaults");
    expect(cleared.override).toBeNull();
  });

  it("roundtrips a repeated provider with its step statuses", async () => {
    const { ai } = makeStack(makeService(makeState()));
    const routes = [
      { provider: "alpha", model: "alpha-live" },
      { provider: "beta", model: "beta-default" },
      { provider: "alpha", model: "alpha-default" },
    ];
    const saved = await ai.ladder!.save({ expectedRevision: revisionZero, routes });
    expect(saved.ladderSettings?.saved).toEqual(routes);
    expect(saved.ladder).toEqual(["alpha", "beta"]);
    expect(saved.ladderRoutes).toEqual(routes.map((route) => ({ ...route, state: "ready" })));
  });
});

describe("trpcAiSettingsClient ladder adapter", () => {
  it("forwards AbortSignal on save, models and refreshModels and omits ladder for legacy clients", async () => {
    const snapshot = makeSnapshotFixture();
    const legacy = {
      get: { query: vi.fn(async () => snapshot) },
      setOverride: { mutate: vi.fn(async () => snapshot) },
      resetOverride: { mutate: vi.fn(async () => snapshot) },
    };
    const ladder = {
      save: { mutate: vi.fn(async () => snapshot) },
      models: { query: vi.fn(async () => providerModelsFixture) },
      refreshModels: { mutate: vi.fn(async () => providerModelsFixture) },
    };
    const client: AiSettingsTrpcClientLike = {
      aiSettings: { ...legacy, ladder },
    };
    const ai = trpcAiSettingsClient(client);
    const controller = new AbortController();
    const write = {
      expectedRevision: revisionZero,
      routes: [{ provider: "alpha", model: "alpha-default" }],
    };

    expect(ai.ladder).toBeDefined();

    await ai.ladder!.save(write, controller.signal);
    expect(ladder.save.mutate).toHaveBeenCalledWith(write, { signal: controller.signal });

    await ai.ladder!.models("alpha", controller.signal);
    expect(ladder.models.query).toHaveBeenCalledWith(
      { provider: "alpha" },
      { signal: controller.signal },
    );

    await ai.ladder!.refreshModels("alpha", controller.signal);
    expect(ladder.refreshModels.mutate).toHaveBeenCalledWith(
      { provider: "alpha" },
      { signal: controller.signal },
    );

    // Structural legacy client: the adapter omits `ladder` entirely.
    const legacyClient: AiSettingsTrpcClientLike = {
      aiSettings: {
        get: { query: async () => snapshot },
        setOverride: { mutate: async () => snapshot },
        resetOverride: { mutate: async () => snapshot },
      },
    };

    const legacyAi = trpcAiSettingsClient(legacyClient);
    expect(legacyAi.ladder).toBeUndefined();
    await expect(legacyAi.get()).resolves.toBe(snapshot);
    await expect(legacyAi.save(null)).resolves.toBe(snapshot);
    await expect(legacyAi.reset()).resolves.toBe(snapshot);
  });
});

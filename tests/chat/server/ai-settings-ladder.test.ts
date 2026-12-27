import { describe, expect, it, vi } from "vitest";
import { PelenError } from "../../../src/ai/errors.js";
import { anthropic, custom, opencodeGo, pelen } from "../../../src/ai/index.js";
import type {
  ProviderModelDiscoveryIssue,
  Router,
  RouterStatus,
  StatusOptions,
  Transport,
} from "../../../src/ai/types.js";
import {
  hasUniqueRoutes,
  isWithinLadderLimit,
  MAX_LADDER_ROUTES,
  maxLadderRouteCount,
} from "../../../src/chat/ladder-routes.js";
import type { AiModelOverride } from "../../../src/chat/protocol.js";
import {
  AiSettingsError,
  createAiSettingsService,
  type AiDisabledModelStore,
  type AiLadderStore,
  type StoredAiLadder,
} from "../../../src/chat/server/index.js";
import { parseLadderWrite } from "../../../src/chat/server/ai-settings-service.js";
import { createAiSettingsLadderHandlers } from "../../../src/chat/server/ai-settings.js";
import { AiProviderModelsSchema } from "../../../src/rpc/index.js";
import { inspectableCooldownStore, TEST_EPOCH_MS, testClock } from "../../../src/testing/index.js";

interface UserCtx {
  userId: string;
}

interface FakeRoute {
  provider: string;
  model: string;
}

interface FakeCooldown {
  key: string;
  provider: string;
  model: string;
  until: number;
  reason: "rate_limited";
}

interface FakeLiveEntry {
  id: string;
  name?: string;
}

interface FakeLadderState {
  deployment: FakeRoute[];
  allow: Record<string, string[]>;
  catalog: Record<string, string[]>;
  live: Record<string, Array<string | FakeLiveEntry>>;
  discoveryDown: boolean;
  cooldowns: Record<string, FakeCooldown[]>;
  discoveryCalls: Array<{ provider: string; options?: { refresh?: boolean; signal?: AbortSignal } }>;
}

const fixedNow = () => new Date("2025-02-03T04:05:06.000Z");
const fixedCheckedAt = "2025-02-03T04:05:06.000Z";
const alice: UserCtx = { userId: "alice" };
const bob: UserCtx = { userId: "bob" };

function cloneRoutes(routes: readonly FakeRoute[] | null): FakeRoute[] | null {
  return routes === null ? null : routes.map((route) => ({ ...route }));
}

/**
 * Minimal revision-guarded store used by the service tests so their red failures point at the
 * missing `service.ladder` surface rather than at the also-missing `memoryLadderStore` export.
 */
function createTestLadderStore(): AiLadderStore<UserCtx> {
  const states = new Map<string, StoredAiLadder>();
  const read = ({ userId }: UserCtx): StoredAiLadder => {
    const state = states.get(userId);
    return state === undefined
      ? { revision: "0", routes: null }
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

function matchesPattern(pattern: string, model: string): boolean {
  if (pattern.endsWith("*")) {
    return model.startsWith(pattern.slice(0, -1));
  }
  return pattern === model;
}

function makeState(patch: Partial<FakeLadderState> = {}): FakeLadderState {
  return {
    deployment: [
      { provider: "alpha", model: "alpha-default" },
      { provider: "beta", model: "beta-default" },
    ],
    allow: { alpha: ["alpha-*"], beta: ["beta-*"] },
    catalog: { alpha: ["alpha-default"], beta: ["beta-default"] },
    live: { alpha: ["alpha-default", "alpha-live"], beta: ["beta-default"] },
    discoveryDown: false,
    cooldowns: {},
    discoveryCalls: [],
    ...patch,
  };
}

function makeLadderRouter(state: FakeLadderState): Router {
  const defaults = new Map<string, string>();
  for (const route of state.deployment) {
    if (!defaults.has(route.provider)) {
      defaults.set(route.provider, route.model);
    }
  }

  const status = async (options?: StatusOptions): Promise<RouterStatus> => {
    const requested = options?.ladder;
    const routeModel = new Map<string, string>();
    for (const route of requested ?? []) {
      routeModel.set(route.provider, route.model);
    }
    return {
      providers: [...defaults.entries()].map(([provider, defaultModel]) => ({
        provider,
        configured: true,
        defaultModel,
        cooldowns: (state.cooldowns[provider] ?? []).filter(
          (cooldown) => cooldown.model === (routeModel.get(provider) ?? defaultModel),
        ),
        health: "ready" as const,
      })),
      ladder:
        requested !== undefined
          ? requested.map((route) => route.provider)
          : state.deployment.map((route) => route.provider),
    };
  };

  const ladderSettings = {
    validateLadder(ladder: readonly FakeRoute[]): void {
      if (ladder.length === 0) {
        throw new PelenError("invalid_request");
      }
      const deploymentProviders = new Set(state.deployment.map((route) => route.provider));
      const seen = new Set<string>();
      for (const route of ladder) {
        if (seen.has(route.provider)) {
          throw new PelenError("invalid_request");
        }
        seen.add(route.provider);
        if (!deploymentProviders.has(route.provider)) {
          throw new PelenError("invalid_request");
        }
        const patterns = state.allow[route.provider] ?? [];
        if (!patterns.some((pattern) => matchesPattern(pattern, route.model))) {
          throw new PelenError("invalid_request");
        }
      }
    },

    async listProviderModels(
      provider: string,
      options?: { refresh?: boolean; signal?: AbortSignal },
    ) {
      state.discoveryCalls.push({ provider, ...(options !== undefined ? { options } : {}) });
      if (!state.deployment.some((route) => route.provider === provider)) {
        throw new PelenError("invalid_request");
      }
      if (state.discoveryDown) {
        throw new Error("Discovery is unavailable sk-DISCOVERY-SECRET");
      }
      return {
        provider,
        models: (state.live[provider] ?? []).map((item) => {
          const entry = typeof item === "string" ? { id: item } : item;
          return {
            provider,
            id: entry.id,
            ...(entry.name !== undefined ? { name: entry.name } : {}),
            allowed: true,
            source: "live" as const,
          };
        }),
        issues: [],
        checkedAt: fixedCheckedAt,
      };
    },
  };

  return {
    status,
    listModels: async () => ({
      models: Object.entries(state.catalog).flatMap(([provider, ids]) =>
        ids.map((id) => ({ provider, id, allowed: true })),
      ),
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
    ladderSettings,
  } as unknown as Router;
}

function makeService(
  state: FakeLadderState,
  ladderStore: AiLadderStore<UserCtx> = createTestLadderStore(),
) {
  const router = makeLadderRouter(state);
  const overrides = new Map<string, AiModelOverride>();
  const service = createAiSettingsService<UserCtx>({
    router,
    getOverride: (ctx) => overrides.get(ctx.userId) ?? null,
    setOverride: (ctx, override) => {
      if (override === null) {
        overrides.delete(ctx.userId);
      } else {
        overrides.set(ctx.userId, override);
      }
    },
    ladderStore,
    now: fixedNow,
  });
  return { service, router, overrides };
}

describe("createAiSettingsService ladder configuration", () => {
  it("throws TypeError when a ladderStore is given for a Router without ladder settings", () => {
    const bareRouter: Router = {
      status: async () => ({ providers: [] }),
      listModels: async () => ({ models: [] }),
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

    expect(() =>
      createAiSettingsService({
        router: bareRouter,
        ladderStore: createTestLadderStore(),
      }),
    ).toThrow(TypeError);
  });

  it("exposes the initial deployment Ladder in the snapshot", async () => {
    const { service } = makeService(makeState());

    expect(service.ladder).toBeDefined();
    const snapshot = await service.get(alice);

    expect(snapshot.ladderSettings).toEqual({
      revision: "0",
      deployment: [
        { provider: "alpha", model: "alpha-default" },
        { provider: "beta", model: "beta-default" },
      ],
      saved: null,
      invalid: false,
    });
    expect(snapshot.ladder).toEqual(["alpha", "beta"]);
    expect(snapshot.effective).toEqual({ provider: "alpha", model: "alpha-default" });
  });
});

describe("AiSettingsService.ladder.save", () => {
  it("saves a live-only discovered model and reports it as the effective route", async () => {
    const state = makeState();
    const { service } = makeService(state);

    const snapshot = await service.ladder!.save(alice, {
      expectedRevision: "0",
      routes: [{ provider: "alpha", model: "alpha-live" }],
    });

    // `router.listModels()` never listed alpha-live; discovery did.
    expect(state.catalog.alpha).not.toContain("alpha-live");
    expect(snapshot.ladderSettings).toMatchObject({
      saved: [{ provider: "alpha", model: "alpha-live" }],
      invalid: false,
    });
    expect(snapshot.ladderSettings?.revision).not.toBe("0");
    expect(snapshot.ladder).toEqual(["alpha"]);
    expect(snapshot.effective).toEqual({ provider: "alpha", model: "alpha-live" });
  });

  it("reorders unchanged saved pairs while provider discovery is unavailable", async () => {
    const state = makeState();
    const { service } = makeService(state);

    const first = await service.ladder!.save(alice, {
      expectedRevision: "0",
      routes: [
        { provider: "alpha", model: "alpha-live" },
        { provider: "beta", model: "beta-default" },
      ],
    });
    const revision = first.ladderSettings!.revision;
    state.discoveryDown = true;
    state.discoveryCalls.length = 0;

    const reordered = await service.ladder!.save(alice, {
      expectedRevision: revision,
      routes: [
        { provider: "beta", model: "beta-default" },
        { provider: "alpha", model: "alpha-live" },
      ],
    });

    expect(reordered.ladderSettings?.invalid).toBe(false);
    expect(reordered.ladderSettings?.saved).toEqual([
      { provider: "beta", model: "beta-default" },
      { provider: "alpha", model: "alpha-live" },
    ]);
    expect(reordered.effective).toEqual({ provider: "beta", model: "beta-default" });
    expect(state.discoveryCalls).toEqual([]);
  });

  it("rejects a newly selected model without eligibility evidence and leaves storage untouched", async () => {
    const state = makeState();
    const { service } = makeService(state);

    await expect(
      service.ladder!.save(alice, {
        expectedRevision: "0",
        routes: [{ provider: "alpha", model: "alpha-unknown" }],
      }),
    ).rejects.toMatchObject({
      name: "AiSettingsError",
      code: "invalid_request",
      status: 400,
    });

    const after = await service.get(alice);
    expect(after.ladderSettings).toMatchObject({ revision: "0", saved: null });
  });

  it("rejects a stale revision with a conflict and does not mutate storage", async () => {
    const state = makeState();
    const { service } = makeService(state);

    const first = await service.ladder!.save(alice, {
      expectedRevision: "0",
      routes: [{ provider: "alpha", model: "alpha-default" }],
    });
    const revision = first.ladderSettings!.revision;
    expect(revision).not.toBe("0");

    await expect(
      service.ladder!.save(alice, {
        expectedRevision: "0",
        routes: [{ provider: "alpha", model: "alpha-live" }],
      }),
    ).rejects.toMatchObject({
      name: "AiSettingsError",
      code: "conflict",
      status: 409,
    });
    expect(state.discoveryCalls).toEqual([]);

    const after = await service.get(alice);
    expect(after.ladderSettings).toMatchObject({
      revision,
      saved: [{ provider: "alpha", model: "alpha-default" }],
    });
  });

  it("maps store failures to a sanitized unavailable error", async () => {
    const raw = new Error("ladder database down sk-STORE-SECRET");
    const failingStore: AiLadderStore<UserCtx> = {
      read: async () => ({ revision: "0", routes: null }),
      compareAndSet: async () => {
        throw raw;
      },
    };
    const { service } = makeService(makeState(), failingStore);

    const error = await service
      .ladder!.save(alice, {
        expectedRevision: "0",
        routes: [{ provider: "alpha", model: "alpha-default" }],
      })
      .catch((err: unknown) => err);

    expect(error).toBeInstanceOf(AiSettingsError);
    expect(error).toMatchObject({ code: "unavailable", status: 503 });
    expect((error as Error).cause).toBe(raw);
    expect(String((error as Error).message)).not.toContain("sk-STORE-SECRET");
    expect(String((error as Error).message)).not.toContain("ladder database down");
  });
});

describe("AiSettingsService ladder policy drift", () => {
  it("keeps an invalid saved Ladder visible, routes on deployment defaults, and accepts repair or reset", async () => {
    const state = makeState();
    const { service } = makeService(state);

    const saved = await service.ladder!.save(alice, {
      expectedRevision: "0",
      routes: [
        { provider: "beta", model: "beta-default" },
        { provider: "alpha", model: "alpha-default" },
      ],
    });
    const savedRoutes = saved.ladderSettings!.saved;
    const revision = saved.ladderSettings!.revision;

    // Deployment policy changes: beta leaves the Ladder and alpha drives it.
    state.deployment = [{ provider: "alpha", model: "alpha-default" }];
    state.allow = { alpha: ["alpha-*"] };
    state.catalog = { alpha: ["alpha-default"] };

    const drifted = await service.get(alice);
    expect(drifted.ladderSettings).toMatchObject({
      revision,
      saved: savedRoutes,
      invalid: true,
    });
    expect(drifted.ladder).toEqual(["alpha"]);
    expect(drifted.effective).toEqual({ provider: "alpha", model: "alpha-default" });
    await expect(service.ladder!.resolveRouting(alice)).resolves.toEqual({});

    const repaired = await service.ladder!.save(alice, {
      expectedRevision: revision,
      routes: [{ provider: "alpha", model: "alpha-default" }],
    });
    expect(repaired.ladderSettings).toMatchObject({
      saved: [{ provider: "alpha", model: "alpha-default" }],
      invalid: false,
    });
    await expect(service.ladder!.resolveRouting(alice)).resolves.toEqual({
      ladder: [{ provider: "alpha", model: "alpha-default" }],
    });

    const reset = await service.ladder!.save(alice, {
      expectedRevision: repaired.ladderSettings!.revision,
      routes: null,
    });
    expect(reset.ladderSettings).toMatchObject({ saved: null, invalid: false });
    expect(reset.ladder).toEqual(["alpha"]);
    expect(reset.effective).toEqual({ provider: "alpha", model: "alpha-default" });
  });
});

describe("AiSettingsService ladder snapshot routing", () => {
  it("advances the effective route past a cooled-down saved live-only route", async () => {
    const state = makeState();
    const { service } = makeService(state);

    await service.ladder!.save(alice, {
      expectedRevision: "0",
      routes: [
        { provider: "alpha", model: "alpha-live" },
        { provider: "beta", model: "beta-default" },
      ],
    });
    state.cooldowns.alpha = [
      {
        key: "alpha/alpha-live",
        provider: "alpha",
        model: "alpha-live",
        until: Date.parse("2025-02-03T05:00:00.000Z"),
        reason: "rate_limited",
      },
    ];

    const snapshot = await service.get(alice);
    expect(snapshot.ladder).toEqual(["alpha", "beta"]);
    expect(snapshot.effective).toEqual({ provider: "beta", model: "beta-default" });
  });
});

describe("AiSettingsService.ladder.models", () => {
  it("returns sanitized Eligible Models for a deployment provider", async () => {
    const { service } = makeService(makeState());

    const models = await service.ladder!.models(alice, "alpha", {});
    expect(models.provider).toBe("alpha");
    expect(models.issues).toEqual([]);
    expect(models.checkedAt).toBe(fixedCheckedAt);
    expect(models.models.map((entry) => entry.model)).toEqual(["alpha-default", "alpha-live"]);
    expect(models.models.every((entry) => entry.source === "live")).toBe(true);
    expect(JSON.stringify(models)).not.toContain("sk-");
  });

  it("rejects providers outside the deployment Ladder", async () => {
    const { service } = makeService(makeState());

    for (const provider of ["zeta", "  "]) {
      await expect(service.ladder!.models(alice, provider, {})).rejects.toMatchObject({
        name: "AiSettingsError",
        code: "invalid_request",
        status: 400,
      });
    }
  });

  it("passes refresh through to provider discovery", async () => {
    const state = makeState();
    const { service } = makeService(state);

    await service.ladder!.models(alice, "alpha", { refresh: true });
    expect(state.discoveryCalls).toHaveLength(1);
    expect(state.discoveryCalls[0]?.options?.refresh).toBe(true);
  });

  it("appends the principal's saved model with source \"saved\" when discovery omits it", async () => {
    const state = makeState();
    const { service } = makeService(state);
    await service.ladder!.save(alice, {
      expectedRevision: "0",
      routes: [{ provider: "alpha", model: "alpha-live" }],
    });

    state.live.alpha = ["alpha-default"];

    const models = await service.ladder!.models(alice, "alpha", {});
    const liveOnly = models.models.filter((entry) => entry.model === "alpha-live");
    expect(liveOnly).toEqual([
      expect.objectContaining({ provider: "alpha", model: "alpha-live", source: "saved" }),
    ]);
    expect(models.models).toContainEqual(
      expect.objectContaining({ model: "alpha-default", source: "live" }),
    );
  });

  it("omits policy-drifted or invalid saved models from source \"saved\" while keeping valid ones", async () => {
    const state = makeState({
      live: {
        alpha: ["alpha-default", "alpha-live"],
        beta: ["beta-default", "beta-live"],
      },
    });
    const { service } = makeService(state);
    await service.ladder!.save(alice, {
      expectedRevision: "0",
      routes: [
        { provider: "alpha", model: "alpha-live" },
        { provider: "beta", model: "beta-live" },
      ],
    });

    // Allowlist drifts for alpha so alpha-live is no longer permitted, while beta-live remains valid.
    state.allow.alpha = ["alpha-default"];
    state.live.alpha = ["alpha-default"];
    state.live.beta = ["beta-default"];

    const alphaModels = await service.ladder!.models(alice, "alpha", {});
    expect(alphaModels.models.map((entry) => entry.model)).toEqual(["alpha-default"]);
    expect(alphaModels.models.some((entry) => entry.source === "saved")).toBe(false);

    const betaModels = await service.ladder!.models(alice, "beta", {});
    expect(betaModels.models).toContainEqual(
      expect.objectContaining({ provider: "beta", model: "beta-live", source: "saved" }),
    );
  });

  it("omits saved models that fail strictProtocols or Ladder ID length bounds", async () => {
    const strictRouter = pelen()
      .use(
        opencodeGo({
          apiKey: "test-key",
          defaultModel: "alpha-default",
          models: [{ id: "alpha-default", protocol: "openai-chat" }],
          allow: ["*"],
          strictProtocols: true,
          fetch: async () =>
            new Response(JSON.stringify({ data: [] }), {
              status: 200,
              headers: { "content-type": "application/json" },
            }),
        }),
      )
      .build();

    const driftedStore: AiLadderStore<UserCtx> = {
      read: async () => ({
        revision: "1",
        routes: [{ provider: "opencode-go", model: "unmapped-model" }],
      }),
      compareAndSet: async () => ({ ok: false }),
    };

    const strictService = createAiSettingsService<UserCtx>({
      router: strictRouter,
      ladderStore: driftedStore,
      now: fixedNow,
    });

    const strictModels = await strictService.ladder!.models(alice, "opencode-go", {});
    expect(strictModels.models.some((entry) => entry.model === "unmapped-model")).toBe(false);
    expect(AiProviderModelsSchema.safeParse(strictModels).success).toBe(true);

    const overlongId = `alpha-${"x".repeat(200)}`;
    const overlongStore: AiLadderStore<UserCtx> = {
      read: async () => ({
        revision: "1",
        routes: [{ provider: "alpha", model: overlongId }],
      }),
      compareAndSet: async () => ({ ok: false }),
    };
    const { service } = makeService(makeState({ allow: { alpha: ["*"] } }), overlongStore);

    const models = await service.ladder!.models(alice, "alpha", {});
    expect(models.models.some((entry) => entry.model === overlongId)).toBe(false);
    expect(AiProviderModelsSchema.safeParse(models).success).toBe(true);
  });

  it("filters overlong or untrimmed upstream model IDs and bounds labels for schema compliance", async () => {
    const overlongId = `alpha-${"x".repeat(200)}`;
    const longLabel = `  ${"L".repeat(600)}  `;
    const state = makeState({
      live: {
        alpha: [
          { id: overlongId, name: "Too Long ID" },
          { id: " alpha-untrimmed ", name: "Untrimmed ID" },
          { id: "alpha-long-label", name: longLabel },
          { id: "alpha-blank-label", name: "   " },
          { id: "alpha-ok", name: "  Alpha OK  " },
        ],
      },
    });
    const { service } = makeService(state);

    const models = await service.ladder!.models(alice, "alpha", {});
    expect(models.models.map((entry) => entry.model)).toEqual([
      "alpha-long-label",
      "alpha-blank-label",
      "alpha-ok",
    ]);

    const bounded = models.models.find((entry) => entry.model === "alpha-long-label");
    expect(bounded?.label).toBe("L".repeat(500));
    expect(bounded?.label?.length).toBeLessThanOrEqual(500);

    const blank = models.models.find((entry) => entry.model === "alpha-blank-label");
    expect(blank?.label).toBeUndefined();

    const ok = models.models.find((entry) => entry.model === "alpha-ok");
    expect(ok?.label).toBe("Alpha OK");

    expect(AiProviderModelsSchema.safeParse(models).success).toBe(true);
  });

  it("bounds discovery at the provider timeout without calling router.status() when a credential source stalls", async () => {
    vi.useFakeTimers();
    try {
      const fetchSpy = vi.fn(async () => {
        throw new Error("unexpected fetch");
      });
      const router = pelen()
        .use(
          anthropic({
            credentialSource: () => new Promise<string>(() => undefined),
            defaultModel: "claude-sonnet-5-5",
            timeoutMs: 200,
            fetch: fetchSpy,
          }),
        )
        .build();
      const statusSpy = vi.spyOn(router, "status");
      const service = createAiSettingsService<UserCtx>({
        router,
        ladderStore: createTestLadderStore(),
        now: fixedNow,
      });

      const controller = new AbortController();
      let settled = false;
      const pending = service
        .ladder!.models(alice, "anthropic", { signal: controller.signal })
        .finally(() => {
          settled = true;
        });

      await vi.advanceTimersByTimeAsync(200);
      expect(settled).toBe(true);
      expect(statusSpy).not.toHaveBeenCalled();

      const result = await pending;
      expect(result.provider).toBe("anthropic");
      expect(result.issues).toEqual(["timeout"]);
      expect(result.checkedAt).toBeNull();
      expect(result.models.length).toBeGreaterThan(0);
      expect(result.models.every((entry) => entry.source === "catalog")).toBe(true);
      expect(result.models.map((entry) => entry.model)).toContain("claude-sonnet-5-5");
      expect(fetchSpy).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it("rejects unknown and off-ladder providers without calling router.status() or ladderStore.read()", async () => {
    const router = pelen()
      .use(
        anthropic({
          apiKey: "test-key",
          defaultModel: "claude-sonnet-5-5",
        }),
      )
      .build();
    const statusSpy = vi.spyOn(router, "status");
    const store = createTestLadderStore();
    const readSpy = vi.spyOn(store, "read");
    const service = createAiSettingsService<UserCtx>({
      router,
      ladderStore: store,
      now: fixedNow,
    });

    for (const provider of ["zeta", "  "]) {
      await expect(service.ladder!.models(alice, provider, {})).rejects.toMatchObject({
        name: "AiSettingsError",
        code: "invalid_request",
        status: 400,
      });
    }

    expect(statusSpy).not.toHaveBeenCalled();
    expect(readSpy).not.toHaveBeenCalled();
  });
});

describe("AiSettingsService.ladder.resolveRouting", () => {
  it("returns no override for a principal without a saved Ladder", async () => {
    const { service } = makeService(makeState());
    await expect(service.ladder!.resolveRouting(alice)).resolves.toEqual({});
  });

  it("returns the saved Ladder when it is valid", async () => {
    const { service } = makeService(makeState());
    await service.ladder!.save(alice, {
      expectedRevision: "0",
      routes: [{ provider: "beta", model: "beta-default" }],
    });

    const routing = await service.ladder!.resolveRouting(alice);
    expect(routing).toEqual({ ladder: [{ provider: "beta", model: "beta-default" }] });
    expect(routing.override).toBeUndefined();
    await expect(service.ladder!.resolveRouting(bob)).resolves.toEqual({});
  });

  it("lets a Model Override win over a saved Ladder", async () => {
    const { service } = makeService(makeState());
    await service.ladder!.save(alice, {
      expectedRevision: "0",
      routes: [{ provider: "beta", model: "beta-default" }],
    });
    await service.setOverride(alice, { provider: "alpha", model: "alpha-default" });

    await expect(service.ladder!.resolveRouting(alice)).resolves.toEqual({
      override: { provider: "alpha", model: "alpha-default" },
    });
  });

  it("preserves a live-only Model Override absent from static listModels over a saved Ladder", async () => {
    const transport: Transport = {
      complete: async ({ route }) => ({
        text: `${route.provider}:${route.model}`,
        route,
        toolCalls: [],
        finishReason: "stop",
        usage: { inputTokens: 1, outputTokens: 1, totalTokens: 2 },
      }),
      stream: () => {
        throw new Error("unused");
      },
    };
    const router = pelen()
      .use(custom({
        id: "alpha",
        defaultModel: "alpha-default",
        models: [{ id: "alpha-default" }],
        allow: ["alpha-*"],
        transport,
      }))
      .use(custom({
        id: "beta",
        defaultModel: "beta-default",
        models: [{ id: "beta-default" }],
        allow: ["beta-*"],
        transport,
      }))
      .build();

    const liveOverride: AiModelOverride = { provider: "alpha", model: "alpha-live" };
    const service = createAiSettingsService<UserCtx>({
      router,
      getOverride: (ctx) => (ctx.userId === alice.userId ? liveOverride : null),
      ladderStore: createTestLadderStore(),
      now: fixedNow,
    });

    await service.ladder!.save(alice, {
      expectedRevision: "0",
      routes: [{ provider: "beta", model: "beta-default" }],
    });

    const catalog = await router.listModels();
    expect(catalog.models.some((entry) => entry.provider === "alpha" && entry.id === "alpha-live")).toBe(false);

    const routing = await service.ladder!.resolveRouting(alice);
    expect(routing).toEqual({ override: liveOverride });

    const result = await router.complete({
      messages: [{ role: "user", content: "ping" }],
      provider: routing.override!.provider,
      model: routing.override!.model,
    });
    expect(result.text).toBe("alpha:alpha-live");
  });

  it("propagates ladder store read failures", async () => {
    const failingStore: AiLadderStore<UserCtx> = {
      read: async () => {
        throw new Error("ladder store read down sk-READ-SECRET");
      },
      compareAndSet: async () => ({ ok: false }),
    };
    const { service } = makeService(makeState(), failingStore);

    await expect(service.ladder!.resolveRouting(alice)).rejects.toThrow("sk-READ-SECRET");
  });
});

describe("AI Settings request cancellation", () => {
  function ladderRequest(signal: AbortSignal): Request {
    return new Request("http://local/ai/settings/ladder", {
      method: "PUT",
      signal,
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ expectedRevision: "0", routes: null }),
    });
  }

  it("returns a sanitized 499 when the client disconnects during save", async () => {
    const { service } = makeService(makeState());
    const controller = new AbortController();
    const onError = vi.fn();

    vi.spyOn(service.ladder!, "save").mockImplementation(async () => {
      controller.abort();
      throw new DOMException("private disconnect details", "AbortError");
    });

    const { ladder } = createAiSettingsLadderHandlers({
      service,
      authorize: () => alice,
      onError,
    });

    const response = await ladder(ladderRequest(controller.signal));

    expect(response.status).toBe(499);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.text()).not.toContain("private disconnect details");
    expect(onError).not.toHaveBeenCalled();
  });

  it("does not start authorization or save for an already-aborted request", async () => {
    const { service } = makeService(makeState());
    const controller = new AbortController();
    controller.abort();

    const authorize = vi.fn(() => alice);
    const onError = vi.fn();
    const save = vi.spyOn(service.ladder!, "save");
    const { ladder } = createAiSettingsLadderHandlers({
      service,
      authorize,
      onError,
    });

    const response = await ladder(ladderRequest(controller.signal));

    expect(response.status).toBe(499);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(authorize).not.toHaveBeenCalled();
    expect(save).not.toHaveBeenCalled();
    expect(onError).not.toHaveBeenCalled();
  });

  it("reports an internal AbortError when the request is still active", async () => {
    const { service } = makeService(makeState());
    const controller = new AbortController();
    const onError = vi.fn();
    const failure = new DOMException("internal provider timeout", "AbortError");

    vi.spyOn(service.ladder!, "save").mockRejectedValue(failure);

    const { ladder } = createAiSettingsLadderHandlers({
      service,
      authorize: () => alice,
      onError,
    });

    const response = await ladder(ladderRequest(controller.signal));

    expect(response.status).toBe(500);
    expect(await response.text()).not.toContain("internal provider timeout");
    expect(onError).toHaveBeenCalledExactlyOnceWith(failure, alice);
  });

  it("recognizes the request's own non-DOM abort reason", async () => {
    const { service } = makeService(makeState());
    const controller = new AbortController();
    const reason = new Error("private cancellation reason");
    const onError = vi.fn();

    vi.spyOn(service.ladder!, "save").mockImplementation(async () => {
      controller.abort(reason);
      throw reason;
    });

    const { ladder } = createAiSettingsLadderHandlers({
      service,
      authorize: () => alice,
      onError,
    });

    const response = await ladder(ladderRequest(controller.signal));

    expect(response.status).toBe(499);
    expect(await response.text()).not.toContain(reason.message);
    expect(onError).not.toHaveBeenCalled();
  });

  it("returns 499 when a wrapped unavailable Ladder Store error is caused by client cancellation", async () => {
    const controller = new AbortController();
    const onError = vi.fn();
    const abortErr = new DOMException("store write aborted", "AbortError");
    const { service } = makeService(makeState(), {
      read: async () => ({ revision: "0", routes: null }),
      compareAndSet: async () => {
        controller.abort();
        throw abortErr;
      },
    });

    const { ladder } = createAiSettingsLadderHandlers({
      service,
      authorize: () => alice,
      onError,
    });

    const response = await ladder(ladderRequest(controller.signal));

    expect(response.status).toBe(499);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.text()).not.toContain("store write aborted");
    expect(onError).not.toHaveBeenCalled();
  });

  function realModelsHandlers(
    fetchImpl: typeof fetch,
    onError: (err: unknown, ctx: UserCtx) => void,
    ladderStore: AiLadderStore<UserCtx> = createTestLadderStore(),
  ) {
    const router = pelen()
      .use(
        anthropic({
          apiKey: "test-key",
          defaultModel: "claude-sonnet-5-5",
          timeoutMs: 200,
          fetch: fetchImpl,
        }),
      )
      .build();
    const service = createAiSettingsService<UserCtx>({
      router,
      ladderStore,
      now: fixedNow,
    });
    return createAiSettingsLadderHandlers({
      service,
      authorize: () => alice,
      onError,
    });
  }

  it("returns 499 without writing when the client disconnects during live model discovery on PUT save", async () => {
    const controller = new AbortController();
    const onError = vi.fn();
    const store = createTestLadderStore();
    const compareAndSetSpy = vi.spyOn(store, "compareAndSet");
    let releaseFetch!: () => void;
    const fetchGate = new Promise<void>((resolve) => {
      releaseFetch = resolve;
    });
    const fetchSpy = vi.fn(async () => {
      controller.abort();
      await fetchGate;
      return new Response(JSON.stringify({ data: [{ id: "claude-live-only" }] }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    });

    const { ladder } = realModelsHandlers(fetchSpy, onError, store);

    try {
      const response = await ladder(
        new Request("http://local/api/ai/settings/ladder", {
          method: "PUT",
          signal: controller.signal,
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            expectedRevision: "0",
            routes: [{ provider: "anthropic", model: "claude-live-only" }],
          }),
        }),
      );

      expect(fetchSpy).toHaveBeenCalledTimes(1);
      expect(response.status).toBe(499);
      expect(response.headers.get("cache-control")).toBe("no-store");
      expect(await response.json()).toEqual({
        error: { code: "bad_request", message: "Request cancelled.", retryable: false },
      });
      expect(compareAndSetSpy).not.toHaveBeenCalled();
      expect(onError).not.toHaveBeenCalled();
    } finally {
      releaseFetch();
    }
  });

  it("returns 499 without reading the ladder store when the client disconnects during real GET model discovery", async () => {
    const controller = new AbortController();
    const onError = vi.fn();
    const store = createTestLadderStore();
    const readSpy = vi.spyOn(store, "read");
    let releaseFetch!: () => void;
    const fetchGate = new Promise<void>((resolve) => {
      releaseFetch = resolve;
    });

    const { models } = realModelsHandlers(
      async () => {
        controller.abort();
        await fetchGate;
        return new Response(JSON.stringify({ data: [] }), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      },
      onError,
      store,
    );

    try {
      const response = await models(
        new Request("http://local/api/ai/settings/ladder/models?provider=anthropic", {
          method: "GET",
          signal: controller.signal,
        }),
      );

      expect(response.status).toBe(499);
      expect(response.headers.get("cache-control")).toBe("no-store");
      expect(await response.json()).toEqual({
        error: { code: "bad_request", message: "Request cancelled.", retryable: false },
      });
      expect(readSpy).not.toHaveBeenCalled();
      expect(onError).not.toHaveBeenCalled();
    } finally {
      releaseFetch();
    }
  });

  it("returns 499 when the client disconnects during real POST model discovery", async () => {
    const controller = new AbortController();
    const onError = vi.fn();
    let releaseFetch!: () => void;
    const fetchGate = new Promise<void>((resolve) => {
      releaseFetch = resolve;
    });

    const { models } = realModelsHandlers(async () => {
      controller.abort();
      await fetchGate;
      return new Response(JSON.stringify({ data: [] }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }, onError);

    try {
      const response = await models(
        new Request("http://local/api/ai/settings/ladder/models", {
          method: "POST",
          signal: controller.signal,
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ provider: "anthropic" }),
        }),
      );

      expect(response.status).toBe(499);
      expect(response.headers.get("cache-control")).toBe("no-store");
      expect(await response.json()).toEqual({
        error: { code: "bad_request", message: "Request cancelled.", retryable: false },
      });
      expect(onError).not.toHaveBeenCalled();
    } finally {
      releaseFetch();
    }
  });

  it("returns normal discovery fallback on 200 when an internal provider abort happens on an active request", async () => {
    const onError = vi.fn();
    const { models } = realModelsHandlers(async () => {
      throw new DOMException("upstream provider abort", "AbortError");
    }, onError);

    const getRes = await models(
      new Request("http://local/api/ai/settings/ladder/models?provider=anthropic", {
        method: "GET",
        signal: new AbortController().signal,
      }),
    );

    expect(getRes.status).toBe(200);
    expect(getRes.headers.get("cache-control")).toBe("no-store");
    const getBody = await getRes.json() as { provider: string; issues: string[]; checkedAt: string | null };
    expect(getBody.provider).toBe("anthropic");
    expect(getBody.issues).toEqual(["timeout"]);
    expect(getBody.checkedAt).toBeNull();

    const postRes = await models(
      new Request("http://local/api/ai/settings/ladder/models", {
        method: "POST",
        signal: new AbortController().signal,
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ provider: "anthropic" }),
      }),
    );

    expect(postRes.status).toBe(200);
    expect(postRes.headers.get("cache-control")).toBe("no-store");
    const postBody = await postRes.json() as { provider: string; issues: string[]; checkedAt: string | null };
    expect(postBody.provider).toBe("anthropic");
    expect(postBody.issues).toEqual(["timeout"]);
    expect(postBody.checkedAt).toBeNull();
    expect(onError).not.toHaveBeenCalled();
  });
});

function principalDisabledStore(): AiDisabledModelStore<UserCtx> {
  const rows = new Map<string, AiModelOverride[]>();
  return {
    list: ({ userId }) => rows.get(userId) ?? [],
    setDisabled({ userId }, route, disabled) {
      const others = (rows.get(userId) ?? []).filter(
        (row) => row.provider !== route.provider || row.model !== route.model,
      );
      rows.set(userId, disabled ? [...others, route] : others);
    },
  };
}

function makeModelsService(
  state: FakeLadderState,
  opts: {
    ladder?: boolean;
    store?: AiDisabledModelStore<UserCtx> | null;
    issues?: ProviderModelDiscoveryIssue[];
  } = {},
) {
  const base = makeLadderRouter(state);
  const router: Router = {
    ...base,
    modelSettings: {
      allows: ({ provider, model }) =>
        (state.allow[provider] ?? []).some((pattern) => matchesPattern(pattern, model)),
      async listProviderModels(provider, options) {
        const result = await base.ladderSettings!.listProviderModels(provider, options);
        return { ...result, issues: opts.issues ?? [] };
      },
    },
  };
  const overrides = new Map<string, AiModelOverride>();
  const store = opts.store === undefined ? principalDisabledStore() : opts.store;
  const service = createAiSettingsService<UserCtx>({
    router,
    getOverride: (ctx) => overrides.get(ctx.userId) ?? null,
    setOverride: (ctx, override) => {
      if (override === null) overrides.delete(ctx.userId);
      else overrides.set(ctx.userId, override);
    },
    ...(opts.ladder === false ? {} : { ladderStore: createTestLadderStore() }),
    ...(store === null ? {} : { disabledModelStore: store }),
    quickPicks: [{ id: "a", label: "A", provider: "alpha", model: "alpha-default" }],
    now: fixedNow,
  });
  return { service, overrides, router };
}

const live = { provider: "alpha", model: "alpha-live" };

describe("AI Settings model settings", () => {
  it("reports editable state and in-use Routes", async () => {
    const { service, overrides } = makeModelsService(makeState());
    overrides.set("alice", live);
    expect((await service.get(alice)).modelSettings).toEqual({
      editable: true,
      disabled: [],
      inUse: [
        { ...live, usedBy: "override" },
        { provider: "alpha", model: "alpha-default", usedBy: "ladder" },
        { provider: "beta", model: "beta-default", usedBy: "ladder" },
      ],
    });
  });

  it("saves a discovered override and reports it as ready, without a Ladder Store", async () => {
    const { service } = makeModelsService(makeState(), { ladder: false, store: null });
    const saved = await service.setOverride(alice, live);
    expect(saved.effective).toEqual(live);
    expect(saved.effectiveStatus).toEqual({ state: "ready" });
    expect(saved.modelSettings?.editable).toBe(false);
    expect(service.ladder).toBeUndefined();
  });

  it("rejects disabled, unknown, disallowed and unverified overrides", async () => {
    const { service } = makeModelsService(makeState());
    await service.models!.setEnabled(alice, { ...live, enabled: false });
    await expect(service.setOverride(alice, live)).rejects.toMatchObject({ code: "model_disabled", status: 400 });
    await expect(service.setOverride(bob, live)).resolves.toMatchObject({ override: live });
    for (const route of [
      { provider: "alpha", model: "alpha-missing" },
      { provider: "alpha", model: "other" },
      { provider: "ghost", model: "x" },
    ]) {
      await expect(service.setOverride(alice, route)).rejects.toMatchObject({ code: "unknown_model", status: 400 });
    }

    const flaky = makeModelsService(makeState(), { issues: ["timeout"] });
    await expect(
      flaky.service.setOverride(alice, { provider: "alpha", model: "alpha-missing" }),
    ).rejects.toMatchObject({ code: "unavailable", status: 503 });
  });

  it("filters Disabled Models from the catalog, Quick Picks and Ladder options", async () => {
    const { service } = makeModelsService(makeState());
    await service.ladder!.save(alice, {
      expectedRevision: "0",
      routes: [{ provider: "beta", model: "beta-default" }],
    });
    const snapshot = await service.models!.setEnabled(alice, {
      provider: "alpha", model: "alpha-default", enabled: false,
    });
    expect(snapshot.catalog.map((entry) => entry.model)).toEqual(["beta-default"]);
    expect(snapshot.quickPicks).toEqual([]);
    expect((await service.ladder!.models(alice, "alpha")).models.map((entry) => entry.model)).toEqual(["alpha-live"]);
    expect((await service.models!.list(alice, "alpha")).models.map((entry) => entry.model)).toEqual([
      "alpha-default", "alpha-live",
    ]);
    await expect(service.ladder!.save(alice, {
      expectedRevision: "1",
      routes: [{ provider: "alpha", model: "alpha-default" }],
    })).rejects.toMatchObject({ code: "model_disabled" });

    // Reset stays available as the recovery path.
    const reset = await service.ladder!.save(alice, { expectedRevision: "1", routes: null });
    expect(reset.modelSettings?.inUse).toContainEqual({
      provider: "alpha", model: "alpha-default", usedBy: "ladder",
    });
  });

  it("blocks disabling in-use and unknown models, and always allows re-enabling", async () => {
    const { service } = makeModelsService(makeState());
    await expect(
      service.models!.setEnabled(alice, { provider: "beta", model: "beta-default", enabled: false }),
    ).rejects.toMatchObject({ code: "model_in_use", status: 409 });
    await expect(
      service.models!.setEnabled(alice, { provider: "alpha", model: "alpha-missing", enabled: false }),
    ).rejects.toMatchObject({ code: "unknown_model", status: 400 });
    await expect(
      service.models!.setEnabled(alice, { provider: "alpha", model: "alpha-retired", enabled: true }),
    ).resolves.toMatchObject({ modelSettings: { disabled: [] } });
  });

  it.each([
    { provider: "alpha", model: "alpha-live" },
    { provider: "alpha", model: "alpha-live", enabled: "no" },
    { provider: " alpha", model: "alpha-live", enabled: true },
    { provider: "alpha", model: "alpha-live", enabled: true, extra: 1 },
  ])("rejects malformed writes %j", async (input) => {
    const { service } = makeModelsService(makeState());
    await expect(service.models!.setEnabled(alice, input as never)).rejects.toMatchObject({ code: "invalid_request" });
  });

  it("sanitizes store failures and never writes after cancellation", async () => {
    const setDisabled = vi.fn();
    const failing = makeModelsService(makeState(), {
      store: { list: () => { throw new Error("db sk-SECRET"); }, setDisabled },
    });
    await expect(failing.service.get(alice)).rejects.toMatchObject({
      code: "unavailable", status: 503, message: "Model settings are temporarily unavailable.",
    });

    const { service } = makeModelsService(makeState(), { store: { list: () => [], setDisabled } });
    const reason = new DOMException("cancelled", "AbortError");
    await expect(
      service.models!.setEnabled(alice, { ...live, enabled: false }, AbortSignal.abort(reason)),
    ).rejects.toBe(reason);
    expect(setDisabled).not.toHaveBeenCalled();
  });

  it("keeps an active override that is disabled, but not past a changed Allowlist", async () => {
    const state = makeState({ discoveryDown: true });
    const { service, overrides } = makeModelsService(state, {
      store: { list: () => [live], setDisabled: vi.fn() },
    });
    overrides.set("alice", live);
    await expect(service.setOverride(alice, live)).resolves.toMatchObject({ override: live, effective: live });
    await expect(service.setOverride(bob, live)).rejects.toMatchObject({ code: "model_disabled" });

    state.allow.alpha = ["alpha-default"];
    await expect(service.setOverride(alice, live)).rejects.toMatchObject({ code: "model_disabled" });
  });

  it("keeps a saved Ladder Route that is disabled", async () => {
    const disabled: AiModelOverride[] = [];
    const state = makeState();
    const { service } = makeModelsService(state, {
      store: { list: () => disabled, setDisabled: vi.fn() },
    });
    await service.ladder!.save(alice, { expectedRevision: "0", routes: [live] });
    disabled.push(live);

    const saved = await service.ladder!.save(alice, {
      expectedRevision: "1",
      routes: [{ provider: "beta", model: "beta-default" }, live],
    });
    expect(saved.ladderSettings?.saved).toEqual([{ provider: "beta", model: "beta-default" }, live]);
    expect((await service.ladder!.models(alice, "alpha")).models).toEqual([
      { provider: "alpha", model: "alpha-default", capabilities: [], source: "live" },
      { ...live, capabilities: [], source: "live" },
    ]);

    // Dropping the Route that made the saved Ladder invalid keeps the disabled one.
    state.allow.beta = [];
    expect((await service.get(alice)).ladderSettings?.invalid).toBe(true);
    const repaired = await service.ladder!.save(alice, { expectedRevision: "2", routes: [live] });
    expect(repaired.ladderSettings).toMatchObject({ saved: [live], invalid: false });
  });

  it("repeats a disable without contacting the provider", async () => {
    const state = makeState();
    const { service } = makeModelsService(state);
    await service.models!.setEnabled(alice, { ...live, enabled: false });
    state.discoveryDown = true;
    const repeated = await service.models!.setEnabled(alice, { ...live, enabled: false });
    expect(repeated.modelSettings?.disabled).toEqual([live]);
  });

  it("does not persist an override or a disable cancelled during discovery", async () => {
    const setDisabled = vi.fn();
    const { service, overrides, router } = makeModelsService(makeState(), {
      store: { list: () => [], setDisabled },
    });
    const reason = new DOMException("cancelled", "AbortError");
    const discover = router.modelSettings!.listProviderModels;
    let controller = new AbortController();
    router.modelSettings!.listProviderModels = async (provider, options) => {
      const result = await discover(provider, options);
      controller.abort(reason);
      return result;
    };

    await expect(service.setOverride(alice, live, controller.signal)).rejects.toBe(reason);
    controller = new AbortController();
    await expect(
      service.models!.setEnabled(alice, { ...live, enabled: false }, controller.signal),
    ).rejects.toBe(reason);
    expect(overrides.size).toBe(0);
    expect(setDisabled).not.toHaveBeenCalled();
  });
});

describe("AI Settings with repeated providers", () => {
  const goA = { provider: "go", model: "go-a" };
  const goB = { provider: "go", model: "go-b" };
  const beta = { provider: "beta", model: "beta-1" };
  const noopTransport: Transport = {
    complete: async () => {
      throw new Error("unused");
    },
    stream: () => {
      throw new Error("unused");
    },
  };

  function makeRepeatedService(options: {
    cooldowns?: ReturnType<typeof inspectableCooldownStore>;
    live?: string[];
    store?: AiLadderStore<UserCtx>;
  } = {}) {
    const clock = testClock({ start: TEST_EPOCH_MS });
    const router = pelen()
      .use(custom({
        id: "go",
        defaultModel: "go-a",
        models: [{ id: "go-a" }, { id: "go-b" }],
        allow: ["go-*"],
        quotaScope: ({ provider, model }) => `${provider}/${model}`,
        transport: {
          complete: async () => {
            throw new Error("unused");
          },
          stream: () => {
            throw new Error("unused");
          },
          listModels: async () => (options.live ?? ["go-a", "go-b"]).map((id) => ({ id })),
        },
      }))
      .use(custom({
        id: "beta",
        defaultModel: "beta-1",
        models: [{ id: "beta-1" }],
        allow: ["beta-*"],
        transport: noopTransport,
      }))
      .fallback("go", "beta", goB)
      .clock(clock)
      .cooldowns(options.cooldowns ?? inspectableCooldownStore({ now: clock.now }))
      .build();

    const service = createAiSettingsService<UserCtx>({
      router,
      ladderStore: options.store ?? createTestLadderStore(),
      now: () => new Date(clock.now()),
    });
    return { service, clock, router };
  }

  it("reports each step in ladderRoutes and keeps the provider ready while one step is ready", async () => {
    const clock = testClock({ start: TEST_EPOCH_MS });
    const until = TEST_EPOCH_MS + 60_000;
    const cooldowns = inspectableCooldownStore({
      now: clock.now,
      seed: [{ key: "go/go-a", provider: "go", until, reason: "rate_limited" }],
    });
    const { service } = makeRepeatedService({ cooldowns });

    const snapshot = await service.get(alice);
    expect(snapshot.ladder).toEqual(["go", "beta"]);
    expect(snapshot.ladderRoutes).toEqual([
      { provider: "go", model: "go-a", state: "cooldown", cooldownUntil: new Date(until).toISOString() },
      { provider: "beta", model: "beta-1", state: "ready" },
      { provider: "go", model: "go-b", state: "ready" },
    ]);
    expect(snapshot.providers).toContainEqual({ id: "go", state: "ready", ladderIndex: 0 });
    expect(snapshot.effective).toEqual(beta);
  });

  it("reports the soonest expiry when every step of a provider cools down", async () => {
    const clock = testClock({ start: TEST_EPOCH_MS });
    const later = TEST_EPOCH_MS + 120_000;
    const sooner = TEST_EPOCH_MS + 60_000;
    const cooldowns = inspectableCooldownStore({
      now: clock.now,
      seed: [
        { key: "go/go-a", provider: "go", until: later, reason: "rate_limited" },
        { key: "go/go-b", provider: "go", until: sooner, reason: "rate_limited" },
      ],
    });
    const { service } = makeRepeatedService({ cooldowns });

    const snapshot = await service.get(alice);
    expect(snapshot.providers).toContainEqual({
      id: "go",
      state: "cooldown",
      cooldownUntil: new Date(sooner).toISOString(),
      ladderIndex: 0,
    });
    expect(snapshot.ladderRoutes).toEqual([
      { provider: "go", model: "go-a", state: "cooldown", cooldownUntil: new Date(later).toISOString() },
      { provider: "beta", model: "beta-1", state: "ready" },
      { provider: "go", model: "go-b", state: "cooldown", cooldownUntil: new Date(sooner).toISOString() },
    ]);
  });

  it("saves and routes a repeated ladder, and rejects a repeated pair", async () => {
    const { service } = makeRepeatedService();

    const saved = await service.ladder!.save(alice, {
      expectedRevision: "0",
      routes: [goB, beta, goA],
    });
    expect(saved.ladder).toEqual(["go", "beta"]);
    expect(saved.ladderRoutes).toEqual([
      { provider: "go", model: "go-b", state: "ready" },
      { provider: "beta", model: "beta-1", state: "ready" },
      { provider: "go", model: "go-a", state: "ready" },
    ]);
    expect(saved.effective).toEqual(goB);
    await expect(service.ladder!.resolveRouting(alice)).resolves.toEqual({
      ladder: [goB, beta, goA],
    });

    await expect(
      service.ladder!.save(alice, {
        expectedRevision: saved.ladderSettings!.revision,
        routes: [goA, goA],
      }),
    ).rejects.toMatchObject({
      code: "invalid_request",
      status: 400,
    });
  });

  it("lists every saved model and missed deployment step", async () => {
    const store = createTestLadderStore();
    await store.compareAndSet(alice, {
      expectedRevision: "0",
      routes: [{ provider: "go", model: "go-live" }, goA],
    });
    const { service } = makeRepeatedService({ live: ["go-new"], store });

    const result = await service.ladder!.models(alice, "go");
    expect(result.models.map((entry) => [entry.model, entry.source])).toEqual([
      ["go-new", "live"],
      ["go-b", "catalog"],
      ["go-live", "saved"],
      ["go-a", "saved"],
    ]);
  });

  it("uses provider defaults for a custom Router without status.routes", async () => {
    const { service } = makeService(makeState());
    const snapshot = await service.get(alice);
    expect(snapshot.ladderRoutes).toEqual([
      { provider: "alpha", model: "alpha-default", state: "ready" },
      { provider: "beta", model: "beta-default", state: "ready" },
    ]);
  });
});

describe("ladder route rules", () => {
  const goA = { provider: "go", model: "go-a" };
  const goB = { provider: "go", model: "go-b" };
  const beta = { provider: "beta", model: "beta-1" };
  const sameProvider = (count: number) =>
    Array.from({ length: count }, (_, index) => ({ provider: "go", model: `go-${index}` }));
  const uniqueProviders = (count: number) =>
    Array.from({ length: count }, (_, index) => ({ provider: `p-${index}`, model: `m-${index}` }));

  it("checks pair uniqueness and step caps", () => {
    expect(hasUniqueRoutes([goA, beta, goB])).toBe(true);
    expect(hasUniqueRoutes([goA, goA])).toBe(false);
    expect(MAX_LADDER_ROUTES).toBe(64);
    expect(maxLadderRouteCount(2)).toBe(64);
    expect(maxLadderRouteCount(70)).toBe(70);
    expect(isWithinLadderLimit(sameProvider(64))).toBe(true);
    expect(isWithinLadderLimit(sameProvider(65))).toBe(false);
    expect(isWithinLadderLimit(uniqueProviders(65))).toBe(true);
  });

  it("validates repeated providers and step caps in parseLadderWrite", () => {
    expect(parseLadderWrite({ expectedRevision: "0", routes: [goA, beta, goB] })).toEqual({
      expectedRevision: "0",
      routes: [goA, beta, goB],
    });
    expect(parseLadderWrite({ expectedRevision: "0", routes: [goA, goA] })).toBeNull();
    expect(parseLadderWrite({ expectedRevision: "0", routes: sameProvider(65) })).toBeNull();
    expect(parseLadderWrite({ expectedRevision: "0", routes: uniqueProviders(65) })).toEqual({
      expectedRevision: "0",
      routes: uniqueProviders(65),
    });
  });
});

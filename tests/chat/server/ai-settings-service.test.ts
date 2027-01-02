import { describe, expect, it, vi } from "vitest";
import {
  anthropic,
  createRouter,
  custom,
  gemini,
  lmstudio,
  memoryCooldownStore,
  openai,
  opencodeGo,
  openaiCompatible,
  PelenError,
  type Catalog,
  type Router,
  type RouterStatus,
} from "../../../src/ai/index.js";
import { hasUniqueRoutes, isWithinLadderLimit, MAX_LADDER_ROUTES, maxLadderRouteCount } from "../../../src/chat/ladder-routes.js";
import type { AiCapability, AiCapabilityState, AiRoute } from "../../../src/chat/protocol.js";
import {
  AiSettingsError,
  createAiSettingsService,
  memoryAiSettingsStore,
  type AiSettingsStore,
  type CreateAiSettingsServiceOptions,
} from "../../../src/chat/server/index.js";
import { parseLadderWrite } from "../../../src/chat/server/ai-settings-shared.js";
import { AiProviderModelsSchema, AiSettingsSnapshotSchema } from "../../../src/rpc/index.js";
import {
  alice, ALL_CAPABILITIES, alphaDefault, bareRouter, betaDefault, bob, brokenStore, capabilityRouter,
  capabilityService, chatA, chatB, hear, LADDERS, large, listen, live, liveRouter, NOW, paint, principalStore,
  readOnlyStore, sketch, small, storeWith, transport, twin, type LiveState,
} from "./capability-fixtures.js";

const ctx = undefined;
const now = () => new Date(NOW);

/** Service over {@link liveRouter}. */
function liveService(patch: Partial<LiveState> = {}, options: Partial<CreateAiSettingsServiceOptions> = {}) {
  const { router, state } = liveRouter(patch);
  return { state, router, service: createAiSettingsService({ router, now, ...options }) };
}

const saveChat = (routes: readonly AiRoute[] | null, expectedRevision = "0") =>
  ({ capability: "chat", expectedRevision, routes }) as const;
const disabling = (route: AiRoute) => ({ ...route, enabled: false });

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}
const modelsFetch = (ids: readonly string[]): typeof fetch => async () =>
  jsonResponse({ object: "list", data: ids.map((id) => ({ id, object: "model", owned_by: "organization" })) });
const offlineFetch: typeof fetch = async () => jsonResponse({ error: { message: "offline" } }, 503);

describe("exposed capabilities", () => {
  it("defaults to chat and transcription", async () => {
    const service = createAiSettingsService({ router: capabilityRouter() });
    expect(Object.keys((await service.get(ctx)).capabilities)).toEqual(["chat", "transcription"]);
    for (const capability of ["embedding", "image"] as const) {
      const notExposed = { code: "invalid_request", status: 404, message: "AI Settings do not expose this capability." };
      await expect(service.saveLadder(ctx, { capability, expectedRevision: "0", routes: null })).rejects.toMatchObject(notExposed);
      await expect(service.models(ctx, { capability, provider: "alpha" })).rejects.toMatchObject(notExposed);
      expect(await service.routes(ctx, capability)).toBeUndefined();
    }
  });

  it("exposes exactly the requested capabilities, in a fixed order", async () => {
    const service = capabilityService({ capabilities: ["image", "embedding"] });
    const snapshot = await service.get(ctx);
    expect(Object.keys(snapshot.capabilities)).toEqual(["embedding", "image"]);
    expect(snapshot.models.inUse).toEqual([{ ...small, capability: "embedding" }, { ...paint, capability: "image" }]);
  });

  it("throws a TypeError for unknown and for explicit unsupported capabilities", () => {
    const router = capabilityRouter();
    for (const [patch, capabilities] of [
      [{}, ["chat", "video"]],
      [{}, ["toString"]],
      [{ ladderSettings: undefined }, ["chat"]],
      [{ capabilitySettings: undefined }, ["embedding"]],
      [{ capabilitySettings: undefined }, ["image"]],
      [{ transcriptionSettings: undefined }, ["transcription"]],
    ] as const) {
      expect(() => capabilityService({
        router: { ...router, ...patch } as Router,
        capabilities: capabilities as readonly AiCapability[],
      }), JSON.stringify(capabilities)).toThrow(TypeError);
    }
  });

  it("serves a read-only chat snapshot for a Router without any settings surface", async () => {
    const store = memoryAiSettingsStore();
    const readLadder = vi.spyOn(store, "readLadder");
    const listDisabledModels = vi.spyOn(store, "listDisabledModels");
    const router = bareRouter(async () => ({
      providers: [{ provider: "openai", configured: true, defaultModel: "gpt-x", cooldowns: [], health: "ready" }],
    }), async () => ({ models: [{ provider: "openai", id: "gpt-x", allowed: true }] }));
    const service = createAiSettingsService({ router, store, now });
    const route = { provider: "openai", model: "gpt-x" };

    const snapshot = await service.get(ctx);
    expect(Object.keys(snapshot.capabilities)).toEqual(["chat"]);
    expect(snapshot.capabilities.chat).toMatchObject({ editable: false, effective: route });
    expect(snapshot.capabilities.chat).not.toHaveProperty("ladder");
    expect(snapshot.models).toEqual({ editable: false, disabled: [], inUse: [{ ...route, capability: "chat" }] });

    await expect(service.saveLadder(ctx, saveChat([route]))).rejects.toMatchObject({ status: 404 });
    await expect(service.setModelEnabled(ctx, disabling(route))).rejects.toMatchObject({ code: "invalid_request", status: 404 });
    await expect(service.models(ctx, { capability: "chat", provider: "openai" })).rejects.toMatchObject({ code: "invalid_request" });
    expect(await service.routes(ctx, "chat")).toBeUndefined();
    expect(readLadder).not.toHaveBeenCalled();
    expect(listDisabledModels).not.toHaveBeenCalled();
  });
});

describe("the snapshot", () => {
  it.each(LADDERS)("describes the deployment ladder of $capability", async ({ capability, deployment }) => {
    const snapshot = await capabilityService().get(ctx);
    expect(AiSettingsSnapshotSchema.parse(snapshot)).toEqual(snapshot);
    expect(snapshot.updatedAt).toBe(NOW);
    expect(snapshot.capabilities[capability]).toMatchObject({
      capability,
      editable: true,
      effective: deployment[0],
      effectiveStatus: { state: "ready" },
      routes: deployment.map((route) => ({ ...route, state: "ready" })),
      ladder: { revision: "0", deployment, saved: null, invalid: false },
    });
  });

  it("describes capability models with their space and dimensions", async () => {
    const { capabilities } = await capabilityService().get(ctx);
    expect(capabilities.embedding!.catalog).toContainEqual({
      ...twin, label: "Small Q8", capabilities: [], default: true, source: "catalog", dimensions: 64, space: small.model,
    });
  });

  it("reports provider states, allowed models and capability tags without secrets", async () => {
    const until = "2027-01-02T03:04:05.000Z";
    const provider = Object.assign(
      { provider: "openai", configured: true, defaultModel: "gpt-x", cooldowns: [], health: "ready" as const },
      { apiKey: "sk-SECRET" },
    );
    const status: RouterStatus = {
      providers: [
        provider,
        {
          provider: "anthropic", configured: true, defaultModel: "claude-x", health: "unknown",
          cooldowns: [
            { key: "anthropic", provider: "anthropic", until: Date.parse(until) - 1, reason: "rate_limited" },
            { key: "anthropic", provider: "anthropic", until: Date.parse(until), reason: "timeout" },
          ],
        },
        { provider: "local", configured: false, defaultModel: "local-x", cooldowns: [], health: "unknown" },
      ],
    };
    const catalog: Catalog = {
      models: [
        { provider: "openai", id: "gpt-x", name: "GPT X", allowed: true, capabilities: { images: true, tools: true, jsonSchema: true } },
        { provider: "openai", id: "gpt-denied", allowed: false, capabilities: { tools: true } },
        { provider: "anthropic", id: "claude-x", allowed: true, capabilities: { images: true, tools: false, jsonObject: true } },
      ],
    };
    const snapshot = await createAiSettingsService({
      router: bareRouter(async () => status, async () => catalog), now,
    }).get(ctx);
    const states = [
      { id: "openai", state: "ready" },
      { id: "anthropic", state: "cooldown", cooldownUntil: until },
      { id: "local", state: "unconfigured" },
    ];
    expect(snapshot.providers).toEqual(states);
    expect(snapshot.capabilities.chat).toEqual({
      capability: "chat",
      editable: false,
      effective: { provider: "openai", model: "gpt-x" },
      effectiveStatus: { state: "ready" },
      providers: states.map((entry, index) => ({ ...entry, defaultModel: ["gpt-x", "claude-x", "local-x"][index] })),
      catalog: [
        { provider: "openai", model: "gpt-x", label: "GPT X", capabilities: ["vision", "tools", "json"] },
        { provider: "anthropic", model: "claude-x", capabilities: ["vision", "json"] },
      ],
      routes: [
        { provider: "openai", model: "gpt-x", state: "ready" },
        { provider: "anthropic", model: "claude-x", state: "cooldown", cooldownUntil: until },
        { provider: "local", model: "local-x", state: "unconfigured" },
      ],
    });
    expect(JSON.stringify(snapshot)).not.toMatch(/sk-SECRET|apiKey/);
  });

  it("offers only providers of the deployment ladder for chat, in ladder order", async () => {
    const provider = (id: string) => custom({ id, defaultModel: `${id}-1`, models: [{ id: `${id}-1` }], transport: transport() });
    const router = createRouter({ providers: [provider("alpha"), provider("beta"), provider("gamma")], fallback: ["gamma", "alpha"] });
    const snapshot = await createAiSettingsService({ router }).get(ctx);
    const chat = snapshot.capabilities.chat!;
    expect(chat.ladder!.deployment.map((route) => route.provider)).toEqual(["gamma", "alpha"]);
    expect(chat.effective).toEqual({ provider: "gamma", model: "gamma-1" });
    expect(chat.providers.map((entry) => entry.id)).toEqual(["alpha", "gamma"]);
    expect(chat.catalog.map((entry) => entry.provider)).toEqual(["alpha", "gamma"]);
    expect(snapshot.providers.map((entry) => entry.id)).toEqual(["alpha", "beta", "gamma"]);
  });

  it("lists speech-to-text providers only, and never an API key", async () => {
    const router = createRouter({
      providers: [
        anthropic({ defaultModel: "claude-sonnet-5-5", apiKey: "sk-ant-SECRET" }),
        openai({ defaultModel: "gpt-6-luna", apiKey: "sk-openai-SECRET", fetch: modelsFetch(["gpt-6-luna", "gpt-4o-mini-transcribe", "whisper-1"]) }),
        gemini({ defaultModel: "gemini-4-hydrogen", fetch: offlineFetch }),
        openaiCompatible({
          id: "groq", baseURL: "https://api.groq.com/openai/v1", defaultModel: "whisper-large-v3-turbo",
          apiKey: "gsk-SECRET", fetch: modelsFetch(["whisper-large-v3-turbo", "llama-3.3-70b-versatile"]),
        }),
        lmstudio({ defaultModel: "qwen4-35b-a3b", fetch: modelsFetch(["qwen4-35b-a3b"]) }),
      ],
      env: {},
    });
    const snapshot = await createAiSettingsService({ router }).get(ctx);
    expect(JSON.stringify(snapshot)).not.toContain("SECRET");
    const { providers, catalog, effective } = snapshot.capabilities.transcription!;
    expect(effective).toEqual({ provider: "openai", model: "gpt-4o-mini-transcribe" });
    expect(providers.map((entry) => [entry.id, entry.state])).toEqual([
      ["openai", "ready"], ["gemini", "unconfigured"], ["groq", "ready"],
    ]);
    const models = catalog.map((entry) => `${entry.provider}/${entry.model}`);
    expect(models).toEqual(expect.arrayContaining([
      "openai/gpt-4o-mini-transcribe", "groq/whisper-large-v3-turbo", "gemini/gemini-3.8-flash",
    ]));
    expect(models.filter((model) => /anthropic|lmstudio|llama/.test(model))).toEqual([]);
  });
});

describe("cooldowns", () => {
  const until = Date.now() + 600_000;
  const iso = (time: number) => new Date(time).toISOString();
  const cooling = (time = until) => ({ state: "cooldown", cooldownUntil: iso(time) });

  /** One provider whose models each have their own Quota Scope, except `go-a` with `providerScope`. */
  function scoped(providerScope = false) {
    const cooldowns = memoryCooldownStore();
    const router = createRouter({
      providers: [
        custom({
          id: "go", defaultModel: "go-a", models: [{ id: "go-a" }, { id: "go-b" }], transport: transport(),
          quotaScope: ({ provider, model }) => providerScope && model === "go-a" ? provider : `${provider}/${model}`,
        }),
        custom({ id: "beta", defaultModel: "beta-1", models: [{ id: "beta-1" }], transport: transport() }),
      ],
      fallback: ["go", "beta", { provider: "go", model: "go-b" }],
      cooldowns,
    });
    return {
      service: createAiSettingsService({ router }),
      cool: (key: string, time = until) => cooldowns.set({ key, provider: key.split("/")[0]!, until: time, reason: "rate_limited" }),
    };
  }
  const goA = { provider: "go", model: "go-a" };
  const goB = { provider: "go", model: "go-b" };
  const beta = { provider: "beta", model: "beta-1" };

  it("reports each step of a repeated provider, which stays ready while one step is", async () => {
    const { service, cool } = scoped();
    await cool("go/go-a");
    const snapshot = await service.get(ctx);
    expect(snapshot.capabilities.chat).toMatchObject({
      effective: beta,
      routes: [{ ...goA, ...cooling() }, { ...beta, state: "ready" }, { ...goB, state: "ready" }],
    });
    expect(snapshot.providers).toContainEqual({ id: "go", state: "ready" });
  });

  it("reports the soonest expiry when every step of a provider cools down", async () => {
    const { service, cool } = scoped();
    await cool("go/go-a", until + 60_000);
    await cool("go/go-b");
    expect((await service.get(ctx)).providers).toContainEqual({ id: "go", ...cooling() });
  });

  it("describes the first step when none is ready", async () => {
    const { service, cool } = scoped();
    await cool("go/go-a", until + 60_000);
    await service.saveLadder(ctx, saveChat([goA]));
    expect((await service.get(ctx)).capabilities.chat).toMatchObject({
      effective: null, effectiveStatus: cooling(until + 60_000),
    });
  });

  it("does not apply a provider-wide cooldown to a model in another Quota Scope", async () => {
    const { service, cool } = scoped(true);
    await cool("go");
    const { capabilities } = await service.saveLadder(ctx, saveChat([goB]));
    expect(capabilities.chat).toMatchObject({ effective: goB, effectiveStatus: { state: "ready" } });
  });

  it("moves past a saved step that cools down", async () => {
    const { service, cool } = scoped();
    await service.saveLadder(ctx, saveChat([goB, beta]));
    await cool("go/go-b");
    expect((await service.get(ctx)).capabilities.chat!.effective).toEqual(beta);
  });

  it("keeps a chat cooldown out of the embedding card and shows its own", async () => {
    const cooldowns = memoryCooldownStore();
    const service = capabilityService({ router: capabilityRouter({ cooldowns }) });
    await cooldowns.set({ key: "alpha", provider: "alpha", until, reason: "rate_limited" });
    expect((await service.get(ctx)).capabilities).toMatchObject({ chat: { effective: chatB }, embedding: { effective: small } });
    await cooldowns.set({ key: "alpha:embedding", provider: "alpha", until, reason: "rate_limited" });
    expect((await service.get(ctx)).capabilities.embedding).toMatchObject({
      effective: null, effectiveStatus: cooling(), routes: [{ ...small, ...cooling() }],
    });
  });

  it("uses the Quota Scope of each transcription model", async () => {
    const cooldowns = memoryCooldownStore();
    const mini = { provider: "openai", model: "gpt-4o-mini-transcribe" };
    const full = { provider: "openai", model: "gpt-4o-transcribe" };
    const router = createRouter({
      providers: [openai({
        defaultModel: "gpt-6-luna", apiKey: "sk-openai", fetch: offlineFetch,
        quotaScope: (route) => `${route.provider}/${route.model}`,
      })],
      transcription: { routes: [mini, full] },
      cooldowns,
      env: {},
    });
    const service = createAiSettingsService({ router });
    const cool = (model: string) => cooldowns.set({ key: `openai/${model}`, provider: "openai", until, reason: "rate_limited" });
    const transcription = async () => (await service.get(ctx)).capabilities.transcription!;

    await cool("gpt-6-luna");
    expect(await transcription()).toMatchObject({ effective: mini, providers: [{ id: "openai", state: "ready" }] });
    await cool(mini.model);
    expect(await transcription()).toMatchObject({ effective: full, effectiveStatus: { state: "ready" } });
    await service.saveLadder(ctx, { capability: "transcription", expectedRevision: "0", routes: [mini] });
    expect(await transcription()).toMatchObject({ effective: null, effectiveStatus: cooling() });
  });

  describe("transcription steps outside the deployment ladder", () => {
    function setup() {
      const cooldowns = memoryCooldownStore();
      const provider = ({ provider: id, model }: AiRoute) => custom({
        id, defaultModel: model,
        transport: transport({ transcribe: async ({ route }) => ({ route, text: "heard" }) }),
      });
      const router = createRouter({ providers: [provider(hear), provider(listen)], cooldowns, env: {}, transcription: { routes: [hear] } });
      const service = createAiSettingsService({ router });
      return {
        router, service,
        cool: (key: string) => cooldowns.set({ key, provider: key, until, reason: "rate_limited" }),
        save: async (routes: AiRoute[]) =>
          (await service.saveLadder(ctx, { capability: "transcription", expectedRevision: "0", routes })).capabilities.transcription!,
      };
    }

    it("reports the step that serves the request while an unlisted provider cools down", async () => {
      const { router, service, cool, save } = setup();
      expect((await save([listen, hear])).effective).toEqual(listen);
      await cool("beta");
      expect((await service.get(ctx)).capabilities.transcription).toMatchObject({
        effective: hear, routes: [{ ...listen, ...cooling() }, { ...hear, state: "ready" }],
      });
      const routes = await service.routes(ctx, "transcription");
      const audio = new TextEncoder().encode("RIFF____WAVE");
      expect((await router.transcribe({ audio, mimeType: "audio/wav", routes })).route).toEqual(hear);
      await cool("alpha");
      expect((await service.get(ctx)).capabilities.transcription!.effective).toBeNull();
    });

    it("reports a ready fallback of an unlisted provider as ready", async () => {
      expect((await setup().save([hear, listen])).routes).toEqual([{ ...hear, state: "ready" }, { ...listen, state: "ready" }]);
    });
  });
});

describe("saveLadder", () => {
  it.each(LADDERS)("saves, guards and resets the $capability ladder", async ({ capability, deployment, saved }) => {
    const service = capabilityService();
    const committed = await service.saveLadder(ctx, { capability, expectedRevision: "0", routes: saved });
    expect(committed).toEqual(await service.get(ctx));
    expect(committed.capabilities[capability]).toMatchObject({
      effective: saved[0],
      routes: saved.map((route) => ({ ...route, state: "ready" })),
      ladder: { revision: "1", deployment, saved, invalid: false },
    });
    for (const other of ALL_CAPABILITIES.filter((entry) => entry !== capability)) {
      expect(committed.capabilities[other]!.ladder).toMatchObject({ revision: "0", saved: null });
      expect(await service.routes(ctx, other)).toBeUndefined();
    }
    expect(await service.routes(ctx, capability)).toEqual(saved);

    await expect(service.saveLadder(ctx, { capability, expectedRevision: "0", routes: null })).rejects.toMatchObject({
      name: "AiSettingsError", code: "conflict", status: 409, message: "The ladder changed. Reload and try again.",
    });
    expect(await service.routes(ctx, capability)).toEqual(saved);

    const reset = await service.saveLadder(ctx, { capability, expectedRevision: "1", routes: null });
    expect(reset.capabilities[capability]).toMatchObject({
      effective: deployment[0], ladder: { revision: "2", saved: null, invalid: false },
    });
    expect(await service.routes(ctx, capability)).toBeUndefined();
  });

  it("lets one of two concurrent writes win", async () => {
    const service = capabilityService();
    const results = await Promise.allSettled([[chatA], [chatB]].map((routes) => service.saveLadder(ctx, saveChat(routes))));
    expect(results.map((result) => result.status).sort()).toEqual(["fulfilled", "rejected"]);
    expect(results.find((result) => result.status === "rejected")).toMatchObject({ reason: { code: "conflict" } });
  });

  it("accepts a discovered model that the Catalog does not list", async () => {
    const { service, router } = liveService();
    expect((await router.listModels()).models.map((entry) => entry.id)).not.toContain(live.model);
    const { capabilities } = await service.saveLadder(ctx, saveChat([live]));
    expect(capabilities.chat).toMatchObject({ effective: live, effectiveStatus: { state: "ready" }, ladder: { saved: [live] } });
  });

  it("saves a repeated provider with different models", async () => {
    const { service } = liveService();
    const routes = [live, betaDefault, alphaDefault];
    const { capabilities } = await service.saveLadder(ctx, saveChat(routes));
    expect(capabilities.chat!.routes).toEqual(routes.map((route) => ({ ...route, state: "ready" })));
  });

  it("keeps saved steps without asking the provider", async () => {
    const { service, state } = liveService();
    await service.saveLadder(ctx, saveChat([live, betaDefault]));
    state.alpha = new Error("down");
    state.calls = 0;
    await service.saveLadder(ctx, saveChat([betaDefault, live], "1"));
    expect(await service.routes(ctx, "chat")).toEqual([betaDefault, live]);
    expect(state.calls).toBe(0);
  });

  it("checks the revision before it contacts a provider", async () => {
    const { service, state } = liveService();
    await expect(service.saveLadder(ctx, saveChat([live], "9"))).rejects.toMatchObject({ code: "conflict" });
    expect(state.calls).toBe(0);
  });

  it.each([
    ["an unlisted model", "embedding", [{ provider: "alpha", model: "nope" }], "unknown_model"],
    ["an unlisted chat model", "chat", [{ provider: "alpha", model: "nope" }], "unknown_model"],
    ["a chat model for images", "image", [chatA], "unknown_model"],
    ["an unknown provider", "embedding", [{ provider: "gone", model: "x" }], "invalid_request"],
    ["an unknown chat provider", "chat", [{ provider: "gone", model: "x" }], "invalid_request"],
    ["an unsupported provider", "embedding", [{ provider: "anthropic", model: "x" }], "invalid_request"],
    ["an unsupported STT provider", "transcription", [{ provider: "anthropic", model: "x" }], "invalid_request"],
    ["a repeated step", "embedding", [small, small], "invalid_request"],
    ["an empty ladder", "chat", [], "invalid_request"],
    ["an unknown capability", "video", [small], "invalid_request"],
  ])("rejects %s and keeps the stored ladder", async (_name, capability, routes, code) => {
    const store = memoryAiSettingsStore();
    const write = vi.spyOn(store, "saveLadder");
    const router = capabilityRouter({ extra: [anthropic({ defaultModel: "claude-sonnet-5-5" })] });
    await expect(capabilityService({ router, store }).saveLadder(ctx, {
      capability: capability as AiCapability, expectedRevision: "0", routes,
    })).rejects.toMatchObject({ name: "AiSettingsError", code, status: 400 });
    expect(write).not.toHaveBeenCalled();
  });

  it("rejects a model outside the Allowlist", async () => {
    const { service } = liveService({ allow: ["alpha-default"] });
    await expect(service.saveLadder(ctx, saveChat([live]))).rejects.toMatchObject({ code: "invalid_request" });
  });

  it("rejects mixed Embedding Spaces with a message that says so", async () => {
    const service = capabilityService();
    await expect(service.saveLadder(ctx, { capability: "embedding", expectedRevision: "0", routes: [small, large] }))
      .rejects.toMatchObject({ code: "invalid_request", message: "All embedding steps must share one Embedding Space." });
  });

  it.each([
    ["a failed request", new Error("down")],
    ["a rate limit", new PelenError("rate_limited")],
  ])("asks to retry when %s leaves a new model unconfirmed", async (_name, alpha) => {
    const { service } = liveService({ alpha });
    await expect(service.saveLadder(ctx, saveChat([live]))).rejects.toMatchObject({
      code: "unavailable", status: 503, message: "Could not verify this model with its provider. Try again.",
    });
    // A deployment step needs no lookup.
    await expect(service.saveLadder(ctx, saveChat([alphaDefault]))).resolves.toBeDefined();
  });

  it("rejects a model as unknown when its provider refuses the lookup for good", async () => {
    const { service } = liveService({ alpha: new PelenError("auth") });
    await expect(service.saveLadder(ctx, saveChat([live]))).rejects.toMatchObject({ code: "unknown_model", status: 400 });
  });

  it("reports store failures as unavailable without their details", async () => {
    const { store, error } = readOnlyStore();
    const failure: unknown = await capabilityService({ store }).saveLadder(ctx, saveChat([chatA])).catch((caught: unknown) => caught);
    expect(failure).toBeInstanceOf(AiSettingsError);
    expect(failure).toMatchObject({ code: "unavailable", status: 503, cause: error, message: "Ladder storage is temporarily unavailable." });
  });

  it("reads the saved ladder once per save", async () => {
    const store = memoryAiSettingsStore();
    const readLadder = vi.spyOn(store, "readLadder");
    await capabilityService({ store }).saveLadder(ctx, { capability: "embedding", expectedRevision: "0", routes: [twin] });
    expect(readLadder.mock.calls.filter(([, capability]) => capability === "embedding")).toHaveLength(1);
  });

  it("does not write after an abort", async () => {
    const controller = new AbortController();
    const store = memoryAiSettingsStore();
    const write = vi.spyOn(store, "saveLadder");
    const { router } = liveRouter();
    const service = createAiSettingsService({
      router: { ...router, listModels: () => { controller.abort(); return router.listModels(); } }, store,
    });
    await expect(service.saveLadder(ctx, saveChat([alphaDefault]), controller.signal)).rejects.toMatchObject({ name: "AbortError" });
    expect(write).not.toHaveBeenCalled();
  });
});

describe("a saved ladder that deployment policy no longer accepts", () => {
  it("skips the rejected step, and can be repaired or reset", async () => {
    const store = memoryAiSettingsStore();
    await createAiSettingsService({ router: liveRouter().router, store }).saveLadder(ctx, saveChat([betaDefault, alphaDefault]));

    // The next deployment removes beta from the ladder.
    const service = createAiSettingsService({ router: liveRouter({}, { fallback: ["alpha"] }).router, store });
    expect((await service.get(ctx)).capabilities.chat).toMatchObject({
      editable: true,
      effective: alphaDefault,
      routes: [{ ...betaDefault, state: "unconfigured" }, { ...alphaDefault, state: "ready" }],
      ladder: { revision: "1", saved: [betaDefault, alphaDefault], invalid: false },
    });
    expect(await service.routes(ctx, "chat")).toEqual([alphaDefault]);

    const repaired = await service.saveLadder(ctx, saveChat([alphaDefault], "1"));
    expect(repaired.capabilities.chat!.ladder).toMatchObject({ saved: [alphaDefault], invalid: false });
    expect(await service.routes(ctx, "chat")).toEqual([alphaDefault]);
    const reset = await service.saveLadder(ctx, saveChat(null, "2"));
    expect(reset.capabilities.chat!.ladder).toMatchObject({ saved: null, invalid: false });
  });

  it.each([
    ...LADDERS.map(({ capability, deployment }) => ({ capability, deployment, routes: [{ provider: "gone", model: "x" }] })),
    { capability: "embedding" as const, deployment: [small], routes: [small, large] },
  ])("serves the deployment ladder for $capability with $routes", async ({ capability, deployment, routes }) => {
    const service = capabilityService({ store: storeWith(capability, { revision: "3", routes }) });
    expect((await service.get(ctx)).capabilities[capability]).toMatchObject({
      effective: deployment[0], ladder: { revision: "3", saved: routes, invalid: true },
    });
    expect(await service.routes(ctx, capability)).toBeUndefined();
  });

  it.each([[[{}]], [[{ provider: "", model: "x" }]], [[null]], ["text"], [[]]])(
    "reports the malformed row %j as an invalid ladder that a client can replace",
    async (routes) => {
      let row: unknown = { revision: "7f3c", routes };
      const store: AiSettingsStore = {
        ...memoryAiSettingsStore(),
        readLadder: (_ctx, capability) =>
          (capability === "embedding" ? row : { revision: "0", routes: null }) as { revision: string; routes: null },
        saveLadder: (_ctx, write) => {
          const value = { revision: "next", routes: write.routes };
          row = value;
          return { ok: true, value };
        },
      };
      const service = capabilityService({ store });
      const snapshot = await service.get(ctx);
      expect(AiSettingsSnapshotSchema.safeParse(snapshot).success).toBe(true);
      expect(snapshot.capabilities.embedding).toMatchObject({
        editable: true, effective: small, ladder: { revision: "7f3c", saved: [], invalid: true },
      });
      expect(await service.routes(ctx, "embedding")).toBeUndefined();
      expect((await service.models(ctx, { capability: "embedding", provider: "alpha" })).models).toHaveLength(2);
      const saved = await service.saveLadder(ctx, { capability: "embedding", expectedRevision: "7f3c", routes: [small] });
      expect(saved.capabilities.embedding!.ladder).toMatchObject({ revision: "next", saved: [small], invalid: false });
    },
  );
});

describe("a failing capability", () => {
  it.each(ALL_CAPABILITIES)("degrades only %s when its ladder cannot be read", async (capability) => {
    const broken = brokenStore(capability);
    const onCapabilityError = vi.fn();
    const service = capabilityService({ store: broken.store, onCapabilityError });
    const snapshot = await service.get(ctx);
    const { [capability]: failed, ...others } = snapshot.capabilities;
    expect(failed).toMatchObject({ editable: false, effective: null, routes: [] });
    expect(failed).not.toHaveProperty("ladder");
    expect(failed!.catalog.length).toBeGreaterThan(0);
    expect(Object.values(others as Record<string, AiCapabilityState>).map((state) => state.editable)).toEqual([true, true, true]);
    expect(JSON.stringify(snapshot)).not.toContain("SECRET");
    expect(onCapabilityError).toHaveBeenCalledExactlyOnceWith(broken.error, ctx, capability);

    // The other ladders can still be saved, and reads of the broken one fail closed.
    const other = LADDERS.find((entry) => entry.capability !== capability)!;
    await expect(service.saveLadder(ctx, { capability: other.capability, expectedRevision: "0", routes: other.saved })).resolves.toBeDefined();
    const unavailable = { name: "AiSettingsError", code: "unavailable", status: 503, cause: broken.error };
    await expect(service.routes(ctx, capability)).rejects.toMatchObject(unavailable);
    await expect(service.models(ctx, { capability, provider: "alpha" })).rejects.toMatchObject(unavailable);
    await expect(service.saveLadder(ctx, { capability, expectedRevision: "0", routes: null })).rejects.toMatchObject(unavailable);

    broken.heal();
    expect((await service.get(ctx)).capabilities[capability]).toMatchObject({ editable: true });
  });

  it("degrades a capability with a failing status, even when the error callback throws", async () => {
    const router = capabilityRouter();
    const settings = router.capabilitySettings!;
    const service = capabilityService({
      router: {
        ...router,
        capabilitySettings: { ...settings, image: { ...settings.image, status: async () => { throw new Error("status down"); } } },
      },
      // A saved step is not known to be ready without a status.
      store: storeWith("image", { revision: "1", routes: [sketch] }),
      onCapabilityError: () => { throw new Error("logger down"); },
    });
    const { capabilities } = await service.get(ctx);
    expect(capabilities.embedding).toMatchObject({ editable: true, effective: small });
    expect(capabilities.image).toEqual({
      capability: "image", editable: false, effective: null, providers: [], catalog: [], routes: [],
    });
  });

  it("degrades a capability whose store returns no usable revision", async () => {
    const snapshot = await capabilityService({ store: storeWith("embedding", { routes: null }) }).get(ctx);
    expect(AiSettingsSnapshotSchema.safeParse(snapshot).success).toBe(true);
    expect(snapshot.capabilities.embedding).toMatchObject({ editable: false, effective: null });
  });

  it("fails the whole snapshot when the Router itself fails", async () => {
    const failure = new Error("router down");
    const router = { ...capabilityRouter(), status: async () => { throw failure; } };
    await expect(capabilityService({ router }).get(ctx)).rejects.toBe(failure);
  });

  it("rejects with the client's abort reason instead of degrading", async () => {
    const reason = new DOMException("cancelled", "AbortError");
    const onCapabilityError = vi.fn();
    const service = capabilityService({ store: brokenStore("image").store, onCapabilityError });
    await expect(service.get(ctx, AbortSignal.abort(reason))).rejects.toBe(reason);
    expect(onCapabilityError).not.toHaveBeenCalled();
  });
});

describe("models", () => {
  it("lists live chat models and refreshes them on request", async () => {
    const { service, router } = liveService();
    const discover = vi.spyOn(router.ladderSettings!, "listProviderModels");
    const query = { capability: "chat", provider: "alpha" } as const;
    const listed = await service.models(ctx, query);
    expect(listed).toMatchObject({ capability: "chat", provider: "alpha", issues: [], checkedAt: expect.any(String) });
    expect(listed.models.map((entry) => [entry.model, entry.source])).toEqual([["alpha-default", "live"], ["alpha-live", "live"]]);
    const { signal } = new AbortController();
    await service.models(ctx, { ...query, refresh: true }, signal);
    expect(discover.mock.calls.map(([provider, options]) => [provider, options?.refresh === true, options?.signal]))
      .toEqual([["alpha", false, undefined], ["alpha", true, signal]]);
  });

  it("lists capability models with their space", async () => {
    const { models } = await capabilityService().models(ctx, { capability: "embedding", provider: "alpha", refresh: true });
    expect(models.map(({ model, space, source }) => ({ model, space, source }))).toEqual([
      { model: "embed-small", space: "embed-small", source: "catalog" },
      { model: "embed-large", space: "embed-large", source: "catalog" },
    ]);
  });

  it.each(ALL_CAPABILITIES)("adds a valid saved %s step that the provider does not list", async (capability) => {
    const saved = { provider: "alpha", model: "my-model" };
    const service = capabilityService({ store: storeWith(capability, { revision: "1", routes: [saved] }) });
    const listing = await service.models(ctx, { capability, provider: "alpha" });
    expect(listing.models.at(-1)).toEqual({ ...saved, capabilities: [], source: "saved" });
    expect(AiProviderModelsSchema.safeParse(listing).success).toBe(true);
    expect((await service.models(ctx, { capability, provider: "beta" })).models.map((entry) => entry.source)).not.toContain("saved");
  });

  it("omits saved steps that policy rejects or that are malformed", async () => {
    const strict = createRouter({
      providers: [opencodeGo({
        apiKey: "test-key", defaultModel: "go-default", models: [{ id: "go-default", protocol: "openai-chat" }],
        allow: ["*"], strictProtocols: true, fetch: modelsFetch([]),
      })],
    });
    for (const [router, route] of [
      [strict, { provider: "opencode-go", model: "unmapped-model" }],
      [liveRouter({ allow: ["alpha-default"] }).router, live],
      [liveRouter().router, { provider: "alpha", model: `alpha-${"x".repeat(200)}` }],
    ] as const) {
      const service = createAiSettingsService({ router, store: storeWith("chat", { revision: "1", routes: [route] }) });
      const listing = await service.models(ctx, { capability: "chat", provider: route.provider });
      expect(listing.models.map((entry) => entry.model)).not.toContain(route.model);
      expect(AiProviderModelsSchema.safeParse(listing).success).toBe(true);
    }
  });

  it("drops unusable model IDs and bounds labels", async () => {
    const { service } = liveService({
      alpha: [
        { id: `alpha-${"x".repeat(200)}`, name: "Too long" },
        { id: " alpha-untrimmed ", name: "Untrimmed" },
        { id: "alpha-long-label", name: `  ${"L".repeat(600)}  ` },
        { id: "alpha-blank-label", name: "   " },
        { id: "alpha-ok", name: "  Alpha OK  " },
      ],
    });
    const { models } = await service.models(ctx, { capability: "chat", provider: "alpha" });
    const labels = Object.fromEntries(models.filter((entry) => entry.source === "live").map((entry) => [entry.model, entry.label]));
    expect(labels).toEqual({ "alpha-long-label": "L".repeat(500), "alpha-blank-label": undefined, "alpha-ok": "Alpha OK" });
  });

  it.each(ALL_CAPABILITIES)("rejects unusable %s queries before it reads the store", async (capability) => {
    const store = memoryAiSettingsStore();
    const readLadder = vi.spyOn(store, "readLadder");
    const service = capabilityService({ store });
    for (const provider of ["gone", "  ", " alpha", ""]) {
      await expect(service.models(ctx, { capability, provider })).rejects.toMatchObject({
        name: "AiSettingsError", code: "invalid_request", status: 400,
      });
    }
    expect(readLadder).not.toHaveBeenCalled();
  });

  it("lists chat models of a provider outside the deployment ladder, so they can be disabled", async () => {
    const { router } = liveRouter({}, { fallback: ["beta"] });
    const service = createAiSettingsService({ router });
    const { models } = await service.models(ctx, { capability: "chat", provider: "alpha" });
    expect(models.map((entry) => entry.model)).toEqual(["alpha-default", "alpha-live"]);
    const { models: settings } = await service.setModelEnabled(ctx, disabling(live));
    expect(settings.disabled).toEqual([live]);
  });

  it("falls back to the Catalog at the provider timeout when a credential source stalls", async () => {
    vi.useFakeTimers();
    try {
      const fetchSpy = vi.fn(async () => { throw new Error("unexpected fetch"); });
      const router = createRouter({
        providers: [anthropic({
          credentialSource: () => new Promise<string>(() => undefined), defaultModel: "claude-sonnet-5-5", timeoutMs: 200, fetch: fetchSpy,
        })],
      });
      const status = vi.spyOn(router, "status");
      const pending = createAiSettingsService({ router }).models(ctx, { capability: "chat", provider: "anthropic" });
      await vi.advanceTimersByTimeAsync(200);
      const listing = await pending;
      expect(listing).toMatchObject({ provider: "anthropic", issues: ["timeout"], checkedAt: null });
      expect(listing.models.map((entry) => entry.model)).toContain("claude-sonnet-5-5");
      expect(new Set(listing.models.map((entry) => entry.source))).toEqual(new Set(["catalog"]));
      expect(status).not.toHaveBeenCalled();
      expect(fetchSpy).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("Disabled Models", () => {
  it("disables a discovered model, repeats the write offline, and enables it again", async () => {
    const { service, state } = liveService();
    const disabled = await service.setModelEnabled(ctx, disabling(live));
    expect(disabled.models).toMatchObject({ editable: true, disabled: [live] });
    state.alpha = new Error("down");
    expect((await service.setModelEnabled(ctx, disabling(live))).models.disabled).toEqual([live]);
    expect((await service.setModelEnabled(ctx, { ...live, enabled: true })).models.disabled).toEqual([]);
    // Enabling never needs evidence, so a retired model can always be cleaned up.
    await expect(service.setModelEnabled(ctx, { provider: "alpha", model: "alpha-retired", enabled: true })).resolves.toBeDefined();
  });

  it.each(LADDERS)("keeps a model of the active $capability ladder enabled", async ({ capability, deployment, saved }) => {
    const service = capabilityService();
    const inUse = { code: "model_in_use", status: 409, message: "This model is in use. Remove it from the ladder first." };
    await expect(service.setModelEnabled(ctx, disabling(deployment[0]!))).rejects.toMatchObject(inUse);
    const snapshot = await service.saveLadder(ctx, { capability, expectedRevision: "0", routes: [saved[0]!] });
    expect(snapshot.models.inUse.filter((entry) => entry.capability === capability)).toEqual([{ ...saved[0], capability }]);
    await expect(service.setModelEnabled(ctx, disabling(saved[0]!))).rejects.toMatchObject(inUse);
    await expect(service.setModelEnabled(ctx, disabling(deployment[0]!))).resolves.toBeDefined();
  });

  it.each([true, false])("recognizes both spellings of an active Gemini model (status readable: %s)", async (readable) => {
    const route = { provider: "gemini", model: "models/gemini-nano-banana-3" };
    const router = createRouter({ providers: [gemini({ defaultModel: "gemini-4-hydrogen" })], env: {} });
    const settings = router.capabilitySettings!;
    const status = readable ? settings.image.status : async () => { throw new Error("status down"); };
    const service = createAiSettingsService({
      router: { ...router, capabilitySettings: { ...settings, image: { ...settings.image, status } } },
      capabilities: ["image"],
      store: storeWith("image", { revision: "1", routes: [route] }),
    });
    await expect(service.setModelEnabled(ctx, disabling({ provider: "gemini", model: "gemini-nano-banana-3" })))
      .rejects.toMatchObject({ code: "model_in_use" });
  });

  it.each([
    ["an unlisted model", {}, { provider: "alpha", model: "alpha-missing" }, "unknown_model", 400],
    ["a model outside the Allowlist", {}, { provider: "alpha", model: "other" }, "unknown_model", 400],
    ["an unknown provider", {}, { provider: "ghost", model: "x" }, "unknown_model", 400],
    ["an unverified model", { alpha: new Error("down") }, live, "unavailable", 503],
  ] as const)("rejects %s", async (_name, patch, route, code, status) => {
    const { service } = liveService(patch);
    await expect(service.setModelEnabled(ctx, disabling(route))).rejects.toMatchObject({ code, status });
  });

  it.each([
    live,
    { ...live, enabled: "no" },
    { ...live, provider: " alpha", enabled: true },
    { ...live, enabled: true, extra: 1 },
  ])("rejects the malformed write %j", async (input) => {
    await expect(liveService().service.setModelEnabled(ctx, input as never)).rejects.toMatchObject({ code: "invalid_request", status: 400 });
  });

  it("refuses to disable a model while a ladder cannot be read", async () => {
    const service = capabilityService({ store: brokenStore("embedding").store });
    await expect(service.setModelEnabled(ctx, disabling(sketch))).rejects.toMatchObject({ code: "unavailable", status: 503 });
  });

  it.each([
    { capability: "chat" as const, route: chatB, rest: chatA },
    { capability: "embedding" as const, route: twin, rest: small },
    { capability: "image" as const, route: sketch, rest: paint },
    { capability: "transcription" as const, route: listen, rest: hear },
  ])("hides a disabled $capability model and rejects it as a new step, but keeps a saved step", async ({ capability, route, rest }) => {
    const store = memoryAiSettingsStore();
    const service = capabilityService({ store });
    const catalog = async () => (await service.get(ctx)).capabilities[capability]!.catalog.map((entry) => entry.model);
    const save = (routes: AiRoute[], expectedRevision: string) => service.saveLadder(ctx, { capability, expectedRevision, routes });
    await save([rest], "0");
    await service.setModelEnabled(ctx, disabling(route));
    expect(await catalog()).not.toContain(route.model);
    await expect(save([rest, route], "1")).rejects.toMatchObject({ code: "model_disabled", status: 400 });
    // The model list still contains it, so that it can be enabled again.
    expect((await service.models(ctx, { capability, provider: route.provider })).models.map((entry) => entry.model)).toContain(route.model);

    await store.setModelDisabled(ctx, route, false);
    await save([rest, route], "1");
    await store.setModelDisabled(ctx, route, true);
    await expect(save([route, rest], "2")).resolves.toBeDefined();
    expect(await catalog()).toContain(route.model);
  });

  it("can reset to a deployment ladder with a disabled step, which stays usable", async () => {
    const service = capabilityService();
    await service.saveLadder(ctx, saveChat([chatB]));
    await service.setModelEnabled(ctx, disabling(chatA));
    await service.saveLadder(ctx, saveChat(null, "1"));
    const { capabilities } = await service.saveLadder(ctx, saveChat([chatB, chatA], "2"));
    expect(capabilities.chat!.ladder!.saved).toEqual([chatB, chatA]);
  });

  it("repairs an invalid ladder without losing its disabled step", async () => {
    const gone = { provider: "gone", model: "x" };
    const store = storeWith("chat", { revision: "0", routes: [gone, chatB] });
    await store.setModelDisabled(ctx, chatB, true);
    const { capabilities } = await capabilityService({ store }).saveLadder(ctx, saveChat([chatB]));
    expect(capabilities.chat!.ladder).toMatchObject({ saved: [chatB], invalid: false });
  });

  it("reports store failures without their details", async () => {
    const message = "Model settings are temporarily unavailable.";
    const error = new Error("db sk-SECRET");
    const unreadable = { ...memoryAiSettingsStore(), listDisabledModels: () => { throw error; } };
    await expect(capabilityService({ store: unreadable }).get(ctx)).rejects.toMatchObject({ code: "unavailable", status: 503, message, cause: error });
    const readOnly = readOnlyStore();
    await expect(capabilityService({ store: readOnly.store }).setModelEnabled(ctx, disabling(sketch)))
      .rejects.toMatchObject({ code: "unavailable", status: 503, message, cause: readOnly.error });
  });

  it("never writes after a cancellation", async () => {
    const store = memoryAiSettingsStore();
    const setModelDisabled = vi.spyOn(store, "setModelDisabled");
    const reason = new DOMException("cancelled", "AbortError");
    const { router, state } = liveRouter();
    const service = createAiSettingsService({ router, store });
    await expect(service.setModelEnabled(ctx, disabling(live), AbortSignal.abort(reason))).rejects.toBe(reason);

    const controller = new AbortController();
    const modelSettings = router.modelSettings!;
    const cancelling = createAiSettingsService({
      router: {
        ...router,
        modelSettings: {
          ...modelSettings,
          async listProviderModels(provider, options) {
            const listing = await modelSettings.listProviderModels(provider, options);
            controller.abort(reason);
            return listing;
          },
        },
      },
      store,
    });
    await expect(cancelling.setModelEnabled(ctx, disabling(live), controller.signal)).rejects.toBe(reason);
    expect(state.calls).toBe(1);
    expect(setModelDisabled).not.toHaveBeenCalled();
  });
});

describe("routes", () => {
  it("feeds router.embed() with the saved ladder", async () => {
    const router = capabilityRouter();
    const service = capabilityService({ router });
    await service.saveLadder(ctx, { capability: "embedding", expectedRevision: "0", routes: [large] });
    expect(await router.embed({ input: "hi", routes: await service.routes(ctx, "embedding") }))
      .toMatchObject({ route: large, space: large.model });
  });

  it("isolates two principals of a keyed store", async () => {
    const { store, seen } = principalStore();
    const service = capabilityService({ store });
    await service.saveLadder(alice, saveChat([chatB]));
    await service.setModelEnabled(alice, disabling(sketch));
    expect(await service.routes({ ...alice }, "chat")).toEqual([chatB]);
    expect(seen.every((entry) => entry.userId === "alice")).toBe(true);

    expect(await service.routes(bob, "chat")).toBeUndefined();
    const snapshot = await service.get(bob);
    expect(snapshot.capabilities.chat!.ladder).toMatchObject({ revision: "0", saved: null });
    expect(snapshot.models.disabled).toEqual([]);
  });
});

describe("unloaded local embedding models", () => {
  const local = { provider: "lmstudio", model: "text-embedding-qwen3-embedding-8b" };
  const cloud = { provider: "opencode-go", model: "qwen3-embedding-8b" };
  const lmStudio = (loaded: boolean) => lmstudio({
    defaultModel: "qwen4-35b-a3b",
    fetch: async (input) => String(input).endsWith("/api/v1/models")
      ? jsonResponse({ models: [{
          type: "embedding", key: local.model, display_name: "Qwen3 Embedding 8B",
          loaded_instances: loaded ? [{ id: local.model, config: {} }] : [],
        }] })
      : jsonResponse({ object: "list", data: [{ id: "qwen4-35b-a3b", object: "model" }] }),
  });
  async function embedding(router: Router): Promise<AiCapabilityState> {
    const snapshot = await createAiSettingsService({ router, capabilities: ["embedding"] }).get(ctx);
    expect(AiSettingsSnapshotSchema.safeParse(snapshot).success).toBe(true);
    return snapshot.capabilities.embedding!;
  }

  it.each([true, false])("is effective only when it is loaded (loaded: %s)", async (loaded) => {
    const state = await embedding(createRouter({ providers: [lmStudio(loaded)], embedding: { routes: [local] } }));
    expect(state.effective).toEqual(loaded ? local : null);
    expect(state.providers).toContainEqual(expect.objectContaining({ id: "lmstudio", state: "ready", loaded }));
    expect(state.routes).toEqual([{ ...local, state: "ready", loaded }]);
  });

  it("falls through to a ready cloud step", async () => {
    const space = { label: "Qwen3 Embedding 8B", space: cloud.model, dimensions: 4096 };
    const state = await embedding(createRouter({
      providers: [lmStudio(false), opencodeGo({ defaultModel: "glm-5.4", apiKey: "oc-key", fetch: modelsFetch([cloud.model]) })],
      embedding: {
        models: [{ provider: local.provider, id: local.model, ...space }, { provider: cloud.provider, id: cloud.model, ...space }],
        routes: [local, cloud],
      },
    }));
    expect(state).toMatchObject({ effective: cloud, effectiveStatus: { state: "ready" } });
    expect(state.routes).toEqual([{ ...local, state: "ready", loaded: false }, { ...cloud, state: "ready" }]);
  });
});

describe("ladder rules", () => {
  const sameProvider = (count: number) => Array.from({ length: count }, (_, index) => ({ provider: "go", model: `go-${index}` }));
  const uniqueProviders = (count: number) => Array.from({ length: count }, (_, index) => ({ provider: `p-${index}`, model: "m" }));

  it("checks pair uniqueness and step caps", () => {
    expect(hasUniqueRoutes([small, twin, large])).toBe(true);
    expect(hasUniqueRoutes([small, small])).toBe(false);
    expect(MAX_LADDER_ROUTES).toBe(64);
    expect(maxLadderRouteCount(2)).toBe(64);
    expect(maxLadderRouteCount(70)).toBe(70);
    expect(isWithinLadderLimit(sameProvider(64))).toBe(true);
    expect(isWithinLadderLimit(sameProvider(65))).toBe(false);
    expect(isWithinLadderLimit(uniqueProviders(65))).toBe(true);
  });

  it("applies them to ladder writes", () => {
    for (const routes of [[small, twin, large], uniqueProviders(65), null]) {
      expect(parseLadderWrite(saveChat(routes))).toEqual(saveChat(routes));
    }
    for (const routes of [[small, small], sameProvider(65), []]) expect(parseLadderWrite(saveChat(routes))).toBeNull();
  });
});

describe("a saved ladder with a step whose provider left the deployment", () => {
  const gone = { provider: "gone", model: "x" };

  it.each(LADDERS)("skips only that step of the $capability ladder, and keeps it saved", async ({ capability, deployment, saved }) => {
    const stored = [gone, ...saved];
    const service = capabilityService({ store: storeWith(capability, { revision: "0", routes: stored }) });
    expect(await service.routes(ctx, capability)).toEqual(saved);
    expect((await service.get(ctx)).capabilities[capability]).toMatchObject({
      effective: saved[0],
      routes: [{ ...gone, state: "unconfigured" }, ...saved.map((route) => ({ ...route, state: "ready" }))],
      ladder: { deployment, saved: stored, invalid: false },
    });
  });

  it("can be saved again with the unavailable step, but not with a new one", async () => {
    const store = memoryAiSettingsStore();
    await store.saveLadder(ctx, { capability: "chat", expectedRevision: "0", routes: [gone, chatA] });
    const service = capabilityService({ store });
    await service.saveLadder(ctx, saveChat([chatB, gone, chatA], "1"));
    expect(await service.routes(ctx, "chat")).toEqual([chatB, chatA]);
    await expect(service.saveLadder(ctx, saveChat([{ provider: "gone", model: "new" }, chatA], "2")))
      .rejects.toMatchObject({ code: "invalid_request" });
  });

  // The skipped step returns with its provider, so it must still share the index's Embedding Space.
  it("keeps a skipped embedding step only while a saved step proves its space", async () => {
    const store = memoryAiSettingsStore();
    await store.saveLadder(ctx, { capability: "embedding", expectedRevision: "0", routes: [gone, small] });
    const service = capabilityService({ store });
    const save = (routes: AiRoute[], expectedRevision: string) =>
      service.saveLadder(ctx, { capability: "embedding", expectedRevision, routes });
    await expect(save([gone, large], "1")).rejects.toMatchObject({ code: "invalid_request" });
    await save([gone, twin], "1");
    expect(await service.routes(ctx, "embedding")).toEqual([twin]);
    await save([large], "2");
    expect(await service.routes(ctx, "embedding")).toEqual([large]);
  });

  it("rejects a skipped embedding step whose space no usable saved step proves", async () => {
    const service = capabilityService({ store: storeWith("embedding", { revision: "0", routes: [gone] }) });
    await expect(service.saveLadder(ctx, { capability: "embedding", expectedRevision: "0", routes: [gone, small] }))
      .rejects.toMatchObject({ code: "invalid_request" });
  });

  it("uses the deployment ladder when no saved step is usable", async () => {
    const service = capabilityService({ store: storeWith("chat", { revision: "0", routes: [gone] }) });
    expect(await service.routes(ctx, "chat")).toBeUndefined();
    expect((await service.get(ctx)).capabilities.chat).toMatchObject({
      effective: chatA, ladder: { saved: [gone], invalid: true },
    });
  });
});

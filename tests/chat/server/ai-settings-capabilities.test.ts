import { describe, expect, it, vi } from "vitest";
import { anthropic, createRouter, custom, gemini, lmstudio, memoryCooldownStore, opencodeGo } from "../../../src/ai/index.js";
import { capabilityState, type AiLadderCapability, type AiVoiceOverride } from "../../../src/chat/index.js";
import {
  createAiSettingsCapabilitiesHandler,
  createAiSettingsService,
  memoryDisabledModelStore,
  memoryLadderStore,
  type AiLadderStore,
} from "../../../src/chat/server/index.js";
import { AiSettingsSnapshotSchema } from "../../../src/rpc/index.js";
import {
  brokenStore, capabilityRouter, capabilityService, hear, large, listen, paint, sketch, small, twin,
} from "./capability-fixtures.js";

const ctx = undefined;

describe("capability snapshots", () => {
  it("leaves the snapshot unchanged without a capability store", async () => {
    const router = capabilityRouter();
    const now = () => new Date(0);
    const legacy = await createAiSettingsService({ router, now }).get(ctx);
    expect(legacy).not.toHaveProperty("capabilities");
    expect(legacy.voiceSettings).not.toHaveProperty("ladderSettings");
    const service = createAiSettingsService({ router, now, capabilityLadders: { embedding: undefined } });
    expect(await service.get(ctx)).toEqual(legacy);
    expect(service.capabilities).toBeUndefined();
  });

  it("adds only the capabilities that have a store, next to unchanged legacy fields", async () => {
    const router = capabilityRouter();
    const now = () => new Date(0);
    const legacy = await createAiSettingsService({ router, now }).get(ctx);
    const { capabilities, ...rest } = await createAiSettingsService({
      router, now, capabilityLadders: { embedding: memoryLadderStore() },
    }).get(ctx);

    expect(rest).toEqual(legacy);
    expect(Object.keys(capabilities!)).toEqual(["embedding"]);
    expect(capabilities!.embedding).toMatchObject({
      editable: true,
      effective: small,
      effectiveStatus: { state: "ready" },
      override: null,
      routes: [{ ...small, state: "ready" }],
      ladder: { revision: "0", deployment: [small], saved: null, invalid: false },
    });
    expect(capabilities!.embedding!.catalog).toContainEqual({
      ...twin, label: "Small Q8", capabilities: [], default: true, source: "catalog", dimensions: 64, space: small.model,
    });
  });

  it("uses the saved transcription ladder unless a voice override is set", async () => {
    let override: AiVoiceOverride | null = null;
    const service = capabilityService({
      getVoiceOverride: () => override,
      setVoiceOverride: (_ctx, next) => { override = next; },
    });
    const saved = await service.capabilities!.save(ctx, {
      capability: "transcription", expectedRevision: "0", routes: [listen, hear],
    });
    expect(saved.voiceSettings).toMatchObject({
      source: "defaults",
      effective: listen,
      routes: [listen, hear],
      ladderSettings: { deployment: [hear, listen], saved: [listen, hear], invalid: false },
    });
    const pinned = await service.voice!.setOverride(ctx, hear);
    expect(pinned.voiceSettings).toMatchObject({ source: "override", effective: hear, routes: [listen, hear] });
  });

  it.each([
    ["embedding", "routes", { revision: "3", routes: [{ provider: "gone", model: "x" }] }],
    ["embedding", "mixed spaces", { revision: "3", routes: [small, large] }],
    ["transcription", "routes", { revision: "3", routes: [{ provider: "gone", model: "x" }] }],
  ] as const)("reports a saved %s ladder with invalid %s and serves the deployment ladder", async (capability, _name, value) => {
    const store: AiLadderStore = { read: () => value, compareAndSet: () => ({ ok: false }) };
    const service = capabilityService({ capabilityLadders: { [capability]: store } });
    const state = capabilityState(await service.get(ctx), capability)!;
    expect(state.ladder).toMatchObject({ revision: "3", saved: value.routes, invalid: true });
    expect(state.effective).toEqual(capability === "embedding" ? small : hear);
    expect(await service.capabilities!.resolveRoutes(ctx, capability)).toBeUndefined();
  });

  it("keeps a chat cooldown out of the embedding card and shows its own", async () => {
    const cooldowns = memoryCooldownStore();
    const transport = {
      complete: async () => { throw new Error("unused"); },
      stream: () => { throw new Error("unused"); },
      embed: async () => ({ embeddings: [] }),
    };
    const router = createRouter({
      providers: [custom({ id: "alpha", defaultModel: "chat-a", transport })],
      cooldowns,
      embedding: { models: [{ provider: "alpha", id: small.model, label: "Small" }] },
    });
    const service = createAiSettingsService({ router, capabilityLadders: { embedding: memoryLadderStore() } });
    const until = Date.now() + 60_000;
    await cooldowns.set({ key: "alpha", provider: "alpha", until, reason: "rate_limited" });
    expect((await service.get(ctx)).capabilities!.embedding!.effective).toEqual(small);
    await cooldowns.set({ key: "alpha:embedding", provider: "alpha", until, reason: "rate_limited" });
    expect((await service.get(ctx)).capabilities!.embedding).toMatchObject({
      effective: null,
      routes: [{ ...small, state: "cooldown", cooldownUntil: new Date(until).toISOString() }],
    });
  });
});

describe("transcription steps outside the deployment ladder", () => {
  function setup() {
    const cooldowns = memoryCooldownStore();
    const provider = ({ provider: id, model }: typeof hear) => custom({
      id,
      defaultModel: model,
      transport: {
        complete: async () => { throw new Error("unused"); },
        stream: () => { throw new Error("unused"); },
        transcribe: async ({ route }) => ({ route, text: "heard" }),
      },
    });
    const router = createRouter({
      providers: [provider(hear), provider(listen)],
      cooldowns,
      env: {},
      transcription: { routes: [hear] },
    });
    const service = createAiSettingsService({ router, capabilityLadders: { transcription: memoryLadderStore() } });
    const until = Date.now() + 60_000;
    return {
      router,
      service,
      cooldown: { state: "cooldown", cooldownUntil: new Date(until).toISOString() },
      cool: (key: string) => cooldowns.set({ key, provider: key, until, reason: "rate_limited" }),
      save: (routes: (typeof hear)[]) =>
        service.capabilities!.save(ctx, { capability: "transcription", expectedRevision: "0", routes }),
    };
  }

  it("reports the step that serves the request while an unlisted provider cools down", async () => {
    const { router, service, cooldown, cool, save } = setup();
    expect((await save([listen, hear])).voiceSettings).toMatchObject({ effective: listen });
    await cool("beta");
    const snapshot = await service.get(ctx);
    expect(snapshot.voiceSettings).toMatchObject({ effective: hear, effectiveStatus: { state: "ready" } });
    expect(capabilityState(snapshot, "transcription")!.routes).toEqual([
      { ...listen, ...cooldown }, { ...hear, state: "ready" },
    ]);
    const routes = await service.capabilities!.resolveRoutes(ctx, "transcription");
    const audio = new TextEncoder().encode("RIFF____WAVE");
    expect((await router.transcribe!({ audio, mimeType: "audio/wav", routes })).route).toEqual(hear);

    await cool("alpha");
    expect((await service.get(ctx)).voiceSettings!.effective).toBeNull();
  });

  it("reports a ready fallback of an unlisted provider as ready", async () => {
    const snapshot = await setup().save([hear, listen]);
    expect(capabilityState(snapshot, "transcription")!.routes).toEqual([
      { ...hear, state: "ready" }, { ...listen, state: "ready" },
    ]);
  });
});

describe("a failing capability", () => {
  it.each(["embedding", "image"] as const)("degrades only the %s card", async (capability) => {
    const broken = brokenStore();
    const onCapabilityError = vi.fn();
    const other = capability === "embedding" ? "image" : "embedding";
    const service = capabilityService({
      capabilityLadders: { [capability]: broken.store, [other]: memoryLadderStore() },
      ladderStore: memoryLadderStore(),
      setOverride: () => {},
      onCapabilityError,
    });
    const snapshot = await service.get(ctx);
    expect(snapshot.effective).not.toBeNull();
    expect(snapshot.ladderSettings).toBeDefined();
    expect(snapshot.capabilities![other]).toMatchObject({ editable: true });
    expect(snapshot.capabilities![capability]).toMatchObject({ editable: false, effective: null, routes: [] });
    expect(snapshot.capabilities![capability]).not.toHaveProperty("ladder");
    expect(snapshot.capabilities![capability]!.catalog.length).toBeGreaterThan(0);
    expect(JSON.stringify(snapshot)).not.toContain("SECRET");
    expect(onCapabilityError).toHaveBeenCalledExactlyOnceWith(broken.error, ctx, capability);

    // Other writes still work, and reads of the broken ladder fail closed.
    await expect(service.setOverride(ctx, { provider: "beta", model: "chat-b" })).resolves.toBeDefined();
    await expect(service.capabilities!.resolveRoutes(ctx, capability)).rejects.toMatchObject({ code: "unavailable" });
    broken.heal();
    expect((await service.get(ctx)).capabilities![capability]).toMatchObject({ editable: true });
  });

  it("degrades a capability with a failing status, even when the error callback throws", async () => {
    const router = capabilityRouter();
    const settings = router.capabilitySettings!;
    const service = capabilityService({
      router: {
        ...router,
        capabilitySettings: {
          ...settings,
          image: { ...settings.image, status: async () => { throw new Error("status down"); } },
        },
      },
      onCapabilityError: () => { throw new Error("logger down"); },
    });
    const { capabilities } = await service.get(ctx);
    expect(capabilities!.embedding).toMatchObject({ editable: true, effective: small });
    expect(capabilities!.image).toMatchObject({ editable: false, routes: [], catalog: [], providers: [] });
  });

  it.each([[[{}]], [[{ provider: "", model: "x" }]], [[null]]])(
    "reports the malformed row %j as an invalid ladder that a client can reset",
    async (routes) => {
      const revision = "7f3c";
      let row: unknown = { revision, routes };
      const store = {
        read: () => row,
        compareAndSet: (_ctx: undefined, input: Parameters<AiLadderStore["compareAndSet"]>[1]) => {
          if (input.expectedRevision !== revision) return { ok: false };
          row = { revision: "next", routes: input.routes };
          return { ok: true, value: row };
        },
      } as unknown as AiLadderStore;
      const onCapabilityError = vi.fn();
      const service = capabilityService({
        capabilityLadders: { embedding: store, image: memoryLadderStore() },
        onCapabilityError,
      });
      const { save, models, resolveRoutes } = service.capabilities!;
      const saved = await save(ctx, { capability: "image", expectedRevision: "0", routes: [sketch] });
      expect(AiSettingsSnapshotSchema.safeParse(saved).success).toBe(true);
      expect(onCapabilityError).toHaveBeenCalledWith(expect.any(TypeError), ctx, "embedding");
      const { ladder, effective } = saved.capabilities!.embedding!;
      expect(ladder).toMatchObject({ revision, saved: [], invalid: true });
      expect(effective).toEqual(small);
      expect(await resolveRoutes(ctx, "embedding")).toBeUndefined();
      expect((await models(ctx, "embedding", "alpha")).models).toHaveLength(2);

      const reset = await save(ctx, { capability: "embedding", expectedRevision: ladder!.revision, routes: [small] });
      expect(reset.capabilities!.embedding!.ladder).toMatchObject({ revision: "next", saved: [small], invalid: false });
    },
  );

  it("degrades a capability whose store returns no usable revision", async () => {
    const store = { read: () => ({ routes: null }), compareAndSet: () => ({ ok: false }) } as unknown as AiLadderStore;
    const snapshot = await capabilityService({ capabilityLadders: { embedding: store } }).get(ctx);
    expect(AiSettingsSnapshotSchema.safeParse(snapshot).success).toBe(true);
    expect(snapshot.capabilities!.embedding).toMatchObject({ editable: false, effective: null });
  });

  it("does not claim that a saved step is ready when the capability status fails", async () => {
    const router = capabilityRouter();
    const settings = router.capabilitySettings!;
    let down = false;
    const embedding = {
      ...settings.embedding,
      status: async () => {
        if (down) throw new Error("status down");
        return settings.embedding.status();
      },
    };
    const service = capabilityService({ router: { ...router, capabilitySettings: { ...settings, embedding } } });
    await service.capabilities!.save(ctx, { capability: "embedding", expectedRevision: "0", routes: [twin] });
    down = true;
    const state = (await service.get(ctx)).capabilities!.embedding!;
    expect(state).toMatchObject({ editable: false, effective: null, routes: [] });
    expect(state).not.toHaveProperty("effectiveStatus");
  });

  it("reads the saved ladder once per save", async () => {
    const store = memoryLadderStore();
    const read = vi.spyOn(store, "read");
    const service = capabilityService({ capabilityLadders: { embedding: store } });
    await service.capabilities!.save(ctx, { capability: "embedding", expectedRevision: "0", routes: [twin] });
    expect(read).toHaveBeenCalledOnce();
  });

  it("does not claim the deployment ladder when the transcription ladder is unreadable", async () => {
    const service = capabilityService({ capabilityLadders: { transcription: brokenStore().store } });
    const { voiceSettings } = await service.get(ctx);
    expect(voiceSettings).toMatchObject({ effective: null, routes: [] });
    expect(voiceSettings).not.toHaveProperty("ladderSettings");
    expect(voiceSettings!.catalog.length).toBeGreaterThan(0);
  });
});

describe("saving a capability ladder", () => {
  it("round-trips, detects stale revisions and resets", async () => {
    const service = capabilityService();
    const save = service.capabilities!.save;
    const saved = await save(ctx, { capability: "embedding", expectedRevision: "0", routes: [twin, small] });
    expect(saved.capabilities!.embedding).toMatchObject({
      effective: twin,
      routes: [{ ...twin, state: "ready" }, { ...small, state: "ready" }],
      ladder: { revision: "1", deployment: [small], saved: [twin, small], invalid: false },
    });
    // The other ladders are untouched.
    expect(saved.capabilities!.image!.ladder).toMatchObject({ revision: "0", saved: null });
    expect(await service.capabilities!.resolveRoutes(ctx, "embedding")).toEqual([twin, small]);
    expect(await service.capabilities!.resolveRoutes(ctx, "image")).toBeUndefined();

    await expect(save(ctx, { capability: "embedding", expectedRevision: "0", routes: null }))
      .rejects.toMatchObject({ code: "conflict", status: 409 });
    const reset = await save(ctx, { capability: "embedding", expectedRevision: "1", routes: null });
    expect(reset.capabilities!.embedding).toMatchObject({ effective: small, ladder: { revision: "2", saved: null } });
  });

  it("feeds router.embed() with the resolved ladder", async () => {
    const router = capabilityRouter();
    const service = capabilityService({ router });
    await service.capabilities!.save(ctx, { capability: "embedding", expectedRevision: "0", routes: [large] });
    const routes = await service.capabilities!.resolveRoutes(ctx, "embedding");
    expect(await router.embed({ input: "hi", routes })).toMatchObject({ route: large, space: large.model });
  });

  it("rejects mixed Embedding Spaces with a message that says so", async () => {
    const store = memoryLadderStore();
    const service = capabilityService({ capabilityLadders: { embedding: store } });
    await expect(service.capabilities!.save(ctx, {
      capability: "embedding", expectedRevision: "0", routes: [small, large],
    })).rejects.toMatchObject({ code: "invalid_request", message: "All embedding steps must share one Embedding Space." });
    expect(await store.read(ctx)).toEqual({ revision: "0", routes: null });
    // Image steps have no such rule.
    await expect(capabilityService().capabilities!.save(ctx, {
      capability: "image", expectedRevision: "0", routes: [sketch, paint],
    })).resolves.toBeDefined();
  });

  it.each([
    ["an unlisted model", "embedding", [{ provider: "alpha", model: "nope" }], "unknown_model"],
    ["a chat model", "image", [{ provider: "alpha", model: "chat-a" }], "unknown_model"],
    ["an unknown provider", "embedding", [{ provider: "gone", model: "x" }], "invalid_request"],
    ["an unsupported provider", "embedding", [{ provider: "anthropic", model: "x" }], "invalid_request"],
    ["an unsupported STT provider", "transcription", [{ provider: "anthropic", model: "x" }], "invalid_request"],
    ["a repeated step", "embedding", [small, small], "invalid_request"],
    ["an empty ladder", "embedding", [], "invalid_request"],
    ["the chat capability", "chat", [small], "invalid_request"],
  ])("rejects %s", async (_name, capability, routes, code) => {
    const router = capabilityRouter({ extra: [anthropic({ defaultModel: "claude-sonnet-5-5" })] });
    await expect(capabilityService({ router }).capabilities!.save(ctx, {
      capability: capability as AiLadderCapability, expectedRevision: "0", routes,
    })).rejects.toMatchObject({ name: "AiSettingsError", code });
  });

  it("asks to retry when the provider cannot confirm a new model", async () => {
    const router = capabilityRouter();
    const settings = router.capabilitySettings!;
    const service = capabilityService({
      router: {
        ...router,
        capabilitySettings: {
          ...settings,
          embedding: {
            ...settings.embedding,
            listProviderModels: async (provider) => ({ provider, models: [], issues: ["timeout"], checkedAt: null }),
          },
        },
      },
    });
    await expect(service.capabilities!.save(ctx, {
      capability: "embedding", expectedRevision: "0", routes: [large],
    })).rejects.toMatchObject({ code: "unavailable", status: 503 });
    // A deployment step needs no lookup.
    await expect(service.capabilities!.save(ctx, {
      capability: "embedding", expectedRevision: "0", routes: [small],
    })).resolves.toBeDefined();
  });

  it("reports a capability without a store as not found and store failures as unavailable", async () => {
    const service = capabilityService({ capabilityLadders: { embedding: brokenStore().store } });
    await expect(service.capabilities!.save(ctx, { capability: "image", expectedRevision: "0", routes: null }))
      .rejects.toMatchObject({ status: 404 });
    await expect(service.capabilities!.models(ctx, "image", "alpha")).rejects.toMatchObject({ status: 404 });
    await expect(service.capabilities!.save(ctx, { capability: "embedding", expectedRevision: "0", routes: null }))
      .rejects.toMatchObject({ code: "unavailable", status: 503 });
  });

  it("does not write after an abort", async () => {
    const store = memoryLadderStore();
    const controller = new AbortController();
    const service = capabilityService({
      capabilityLadders: { embedding: store },
      getOverride: () => { controller.abort(); return null; },
    });
    await expect(service.capabilities!.save(
      ctx, { capability: "embedding", expectedRevision: "0", routes: [twin] }, controller.signal,
    )).rejects.toMatchObject({ name: "AbortError" });
    expect(await store.read(ctx)).toEqual({ revision: "0", routes: null });
  });
});

describe("Disabled Models across capabilities", () => {
  const disabling = (route: { provider: string; model: string }) => ({ ...route, enabled: false });

  it.each([
    ["embedding", small], ["image", paint], ["transcription", hear],
  ] as const)("keeps a model of the active %s ladder enabled", async (_capability, route) => {
    const service = capabilityService({ disabledModelStore: memoryDisabledModelStore() });
    await expect(service.models!.setEnabled(ctx, disabling(route)))
      .rejects.toMatchObject({ code: "model_in_use", status: 409 });
    // The legacy list still describes chat only.
    expect((await service.get(ctx)).modelSettings!.inUse).not.toContainEqual(expect.objectContaining(route));
  });

  it("recognizes both spellings of an active Gemini model", async () => {
    const image = "gemini-nano-banana-3";
    const router = createRouter({
      providers: [gemini({ defaultModel: "gemini-4-hydrogen" })],
      env: {},
      image: { routes: [{ provider: "gemini", model: `models/${image}` }] },
    });
    const service = createAiSettingsService({
      router,
      disabledModelStore: memoryDisabledModelStore(),
      capabilityLadders: { image: memoryLadderStore() },
    });
    await expect(service.models!.setEnabled(ctx, disabling({ provider: "gemini", model: image })))
      .rejects.toMatchObject({ code: "model_in_use" });
  });

  it("recognizes both spellings of a saved Gemini model without a capability status", async () => {
    const image = "gemini-nano-banana-3";
    const router = createRouter({ providers: [gemini({ defaultModel: "gemini-4-hydrogen" })], env: {} });
    const settings = router.capabilitySettings!;
    const service = createAiSettingsService({
      router: {
        ...router,
        capabilitySettings: {
          ...settings,
          image: { ...settings.image, status: async () => { throw new Error("status down"); } },
        },
      },
      disabledModelStore: memoryDisabledModelStore(),
      capabilityLadders: {
        image: {
          read: () => ({ revision: "1", routes: [{ provider: "gemini", model: `models/${image}` }] }),
          compareAndSet: () => ({ ok: false }),
        },
      },
    });
    await expect(service.models!.setEnabled(ctx, disabling({ provider: "gemini", model: image })))
      .rejects.toMatchObject({ code: "model_in_use" });
  });

  it("refuses to disable a model while a ladder cannot be read", async () => {
    const service = capabilityService({
      disabledModelStore: memoryDisabledModelStore(),
      capabilityLadders: { embedding: brokenStore().store },
    });
    await expect(service.models!.setEnabled(ctx, disabling({ provider: "alpha", model: "chat-x" })))
      .rejects.toMatchObject({ code: "unavailable" });
  });

  it("hides disabled models and rejects them as new steps, but keeps a saved step", async () => {
    const disabledModelStore = memoryDisabledModelStore();
    await disabledModelStore.setDisabled(ctx, twin, true);
    const service = capabilityService({ disabledModelStore });
    const { save, models } = service.capabilities!;
    expect((await models(ctx, "embedding", "beta")).models).toEqual([]);
    expect((await service.get(ctx)).capabilities!.embedding!.catalog.map((entry) => entry.model))
      .toEqual([small.model, large.model]);
    await expect(save(ctx, { capability: "embedding", expectedRevision: "0", routes: [twin] }))
      .rejects.toMatchObject({ code: "model_disabled" });

    await disabledModelStore.setDisabled(ctx, twin, false);
    await save(ctx, { capability: "embedding", expectedRevision: "0", routes: [twin] });
    await disabledModelStore.setDisabled(ctx, twin, true);
    await expect(save(ctx, { capability: "embedding", expectedRevision: "1", routes: [twin, small] }))
      .resolves.toBeDefined();
    expect((await models(ctx, "embedding", "beta")).models.map((entry) => entry.model)).toEqual([twin.model]);
  });
});

describe("capability models", () => {
  it("lists models with their space and adds a valid saved step", async () => {
    const saved = { provider: "alpha", model: "custom-embedder" };
    const store: AiLadderStore = { read: () => ({ revision: "1", routes: [saved] }), compareAndSet: () => ({ ok: false }) };
    const service = capabilityService({ capabilityLadders: { embedding: store } });
    const result = await service.capabilities!.models(ctx, "embedding", "alpha", { refresh: true });
    expect(result).toMatchObject({ capability: "embedding", provider: "alpha" });
    expect(result.models.map(({ model, space, source }) => ({ model, space, source }))).toEqual([
      { model: "embed-small", space: "embed-small", source: "catalog" },
      { model: "embed-large", space: "embed-large", source: "catalog" },
      { model: "custom-embedder", space: undefined, source: "saved" },
    ]);
    await expect(service.capabilities!.models(ctx, "embedding", "gone")).rejects.toMatchObject({ code: "invalid_request" });
  });
});

describe("store checks", () => {
  it("throws when one store would hold two ladders or the Router lacks capability settings", () => {
    const shared = memoryLadderStore();
    const router = capabilityRouter();
    expect(() => capabilityService({ capabilityLadders: { embedding: shared, image: shared } })).toThrow(TypeError);
    expect(() => capabilityService({ ladderStore: shared, capabilityLadders: { embedding: shared } })).toThrow(TypeError);
    expect(() => capabilityService({ router: { ...router, capabilitySettings: undefined } })).toThrow(TypeError);
    expect(() => capabilityService({ router: { ...router, transcriptionSettings: undefined } })).toThrow(TypeError);
  });
});

describe("createAiSettingsCapabilitiesHandler", () => {
  const url = "https://app.example/api/ai/settings/capabilities";
  const send = (method: string, body?: unknown, headers: Record<string, string> = {}) =>
    new Request(url, {
      method,
      headers: { "content-type": "application/json", ...headers },
      ...(body !== undefined ? { body: typeof body === "string" ? body : JSON.stringify(body) } : {}),
    });

  it("lists, refreshes, saves and resets", async () => {
    const handler = createAiSettingsCapabilitiesHandler({ service: capabilityService() });
    const listed = await handler(new Request(`${url}?capability=image&provider=beta`));
    expect(listed.status).toBe(200);
    expect(listed.headers.get("cache-control")).toBe("no-store");
    expect(await listed.json()).toMatchObject({ capability: "image", provider: "beta", models: [{ model: sketch.model }] });
    expect((await handler(send("POST", { capability: "image", provider: "beta" }))).status).toBe(200);

    const saved = await handler(send("PUT", { capability: "image", expectedRevision: "0", routes: [sketch] }));
    expect(saved.status).toBe(200);
    expect(await saved.json()).toMatchObject({ capabilities: { image: { effective: sketch } } });
    const stale = await handler(send("PUT", { capability: "image", expectedRevision: "0", routes: null }));
    expect(stale.status).toBe(409);
    expect((await handler(send("PUT", { capability: "image", expectedRevision: "1", routes: null }))).status).toBe(200);
  });

  it.each([
    ["a missing provider", new Request(`${url}?capability=image`)],
    ["a repeated parameter", new Request(`${url}?capability=image&capability=image&provider=beta`)],
    ["an extra parameter", new Request(`${url}?capability=image&provider=beta&x=1`)],
    ["the chat capability", new Request(`${url}?capability=chat&provider=beta`)],
    ["an extra POST field", send("POST", { capability: "image", provider: "beta", refresh: true })],
    ["an extra PUT field", send("PUT", { capability: "image", expectedRevision: "0", routes: null, extra: 1 })],
    ["an extra step field", send("PUT", { capability: "image", expectedRevision: "0", routes: [{ ...paint, apiKey: "x" }] })],
    ["an untrimmed ID", send("POST", { capability: "image", provider: " beta" })],
    ["a prototype name", send("POST", { capability: "toString", provider: "beta" })],
    ["malformed JSON", send("PUT", "{")],
    ["a non-object", send("PUT", "null")],
  ])("answers 400 for %s", async (_name, request) => {
    const handler = createAiSettingsCapabilitiesHandler({ service: capabilityService() });
    const response = await handler(request);
    expect(response.status).toBe(400);
    expect(response.headers.get("cache-control")).toBe("no-store");
  });

  it("enforces methods, the Origin Guard, authorization and the 16 KB limit", async () => {
    const authorize = vi.fn((req: Request) => (req.headers.get("x-user") === null ? null : { userId: "alice" }));
    const service = capabilityService() as unknown as ReturnType<typeof createAiSettingsService<{ userId: string }>>;
    const handler = createAiSettingsCapabilitiesHandler({ service, authorize, csrf: {} });
    const write = { capability: "image", expectedRevision: "0", routes: null };

    const method = await handler(new Request(url, { method: "DELETE" }));
    expect([method.status, method.headers.get("allow")]).toEqual([405, "GET, PUT, POST"]);
    expect((await handler(send("PUT", write, { origin: "https://evil.example", "x-user": "a" }))).status).toBe(403);
    expect(authorize).not.toHaveBeenCalled();
    const origin = "https://app.example";
    expect((await handler(send("PUT", write, { origin }))).status).toBe(401);
    const oversized = JSON.stringify({ ...write, pad: "x".repeat(16_384) });
    expect((await handler(send("PUT", oversized, { origin, "x-user": "a" }))).status).toBe(413);
    expect((await handler(send("PUT", write, { origin, "x-user": "a" }))).status).toBe(200);
  });

  it("returns 404 without a store and hides the cause of a store failure", async () => {
    const request = () => send("PUT", { capability: "embedding", expectedRevision: "0", routes: null });
    const none = createAiSettingsCapabilitiesHandler({ service: createAiSettingsService({ router: capabilityRouter() }) });
    expect((await none(request())).status).toBe(404);
    const imageOnly = capabilityService({ capabilityLadders: { image: memoryLadderStore() } });
    expect((await createAiSettingsCapabilitiesHandler({ service: imageOnly })(request())).status).toBe(404);

    const broken = brokenStore();
    const onError = vi.fn();
    const failing = createAiSettingsCapabilitiesHandler({
      service: capabilityService({ capabilityLadders: { embedding: broken.store } }), onError,
    });
    const response = await failing(request());
    expect(response.status).toBe(503);
    expect(await response.text()).not.toContain("SECRET");
    expect(onError).toHaveBeenCalledExactlyOnceWith(broken.error, undefined);
  });
});

describe("unloaded local embedding models", () => {
  const QWEN = "text-embedding-qwen3-embedding-8b";
  const lmStudioFetch = (loaded: boolean): typeof fetch => (input) => {
    if (String(input).endsWith("/api/v1/models")) {
      return Promise.resolve(new Response(JSON.stringify({
        models: [
          {
            type: "embedding",
            key: QWEN,
            display_name: "Qwen3 Embedding 8B",
            loaded_instances: loaded ? [{ id: QWEN, config: {} }] : [],
          },
        ],
      }), { status: 200, headers: { "content-type": "application/json" } }));
    }
    return Promise.resolve(new Response(JSON.stringify({
      object: "list",
      data: [{ id: "qwen4-35b-a3b", object: "model" }],
    }), { status: 200, headers: { "content-type": "application/json" } }));
  };

  it("does not report an unloaded local embedding route as effective ready", async () => {
    const router = createRouter({
      providers: [lmstudio({ defaultModel: "qwen4-35b-a3b", fetch: lmStudioFetch(false) })],
      embedding: { routes: [{ provider: "lmstudio", model: QWEN }] },
    });
    const service = createAiSettingsService({ router, capabilityLadders: { embedding: memoryLadderStore() } });
    const snapshot = await service.get(ctx);
    expect(AiSettingsSnapshotSchema.safeParse(snapshot).success).toBe(true);
    const embedding = snapshot.capabilities!.embedding!;
    expect(embedding.effective).toBeNull();
    expect(embedding).not.toHaveProperty("effectiveStatus");
    expect(embedding.providers).toContainEqual(expect.objectContaining({ id: "lmstudio", state: "ready", loaded: false }));
    expect(embedding.routes).toEqual([{ provider: "lmstudio", model: QWEN, state: "ready", loaded: false }]);
  });

  it("falls through to a ready cloud embedding step when the local step is not loaded", async () => {
    const ocFetch: typeof fetch = () => Promise.resolve(new Response(JSON.stringify({
      object: "list",
      data: [{ id: "qwen3-embedding-8b", object: "model" }],
    }), { status: 200, headers: { "content-type": "application/json" } }));
    const router = createRouter({
      providers: [
        lmstudio({ defaultModel: "qwen4-35b-a3b", fetch: lmStudioFetch(false) }),
        opencodeGo({ defaultModel: "glm-5.4", apiKey: "oc-key", fetch: ocFetch }),
      ],
      embedding: {
        models: [
          { provider: "lmstudio", id: QWEN, label: "Qwen3 Embedding 8B", space: "qwen3-embedding-8b", dimensions: 4096 },
          { provider: "opencode-go", id: "qwen3-embedding-8b", label: "Qwen3 Embedding 8B", space: "qwen3-embedding-8b", dimensions: 4096 },
        ],
        routes: [
          { provider: "lmstudio", model: QWEN },
          { provider: "opencode-go", model: "qwen3-embedding-8b" },
        ],
      },
    });
    const service = createAiSettingsService({ router, capabilityLadders: { embedding: memoryLadderStore() } });
    const snapshot = await service.get(ctx);
    expect(AiSettingsSnapshotSchema.safeParse(snapshot).success).toBe(true);
    const embedding = snapshot.capabilities!.embedding!;
    expect(embedding.effective).toEqual({ provider: "opencode-go", model: "qwen3-embedding-8b" });
    expect(embedding.effectiveStatus).toEqual({ state: "ready" });
    expect(embedding.providers).toContainEqual(expect.objectContaining({ id: "lmstudio", loaded: false }));
    expect(embedding.routes).toEqual([
      { provider: "lmstudio", model: QWEN, state: "ready", loaded: false },
      { provider: "opencode-go", model: "qwen3-embedding-8b", state: "ready" },
    ]);
  });

  it("reports loaded: true once the local embedding model is loaded", async () => {
    const router = createRouter({
      providers: [lmstudio({ defaultModel: "qwen4-35b-a3b", fetch: lmStudioFetch(true) })],
      embedding: { routes: [{ provider: "lmstudio", model: QWEN }] },
    });
    const service = createAiSettingsService({ router, capabilityLadders: { embedding: memoryLadderStore() } });
    const snapshot = await service.get(ctx);
    const embedding = snapshot.capabilities!.embedding!;
    expect(embedding.effective).toEqual({ provider: "lmstudio", model: QWEN });
    expect(embedding.effectiveStatus).toEqual({ state: "ready" });
    expect(embedding.providers).toContainEqual(expect.objectContaining({ id: "lmstudio", state: "ready", loaded: true }));
    expect(embedding.routes).toEqual([{ provider: "lmstudio", model: QWEN, state: "ready", loaded: true }]);
  });
});

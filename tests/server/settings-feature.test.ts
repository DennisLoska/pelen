import { describe, expect, it, vi } from "vitest";
import { createRouter, custom, defineAgent, PelenError, type Router, type StreamEvent } from "../../src/ai/index.js";
import { transcribeChatAudio } from "../../src/chat/index.js";
import { aiSettingsEndpoints, chatEndpoints } from "../../src/chat/endpoints.js";
import type { AiCapability, AiRoute, AiSettingsSnapshot } from "../../src/chat/protocol.js";
import { createAiSettingsService, createChatEngine, memoryAiSettingsStore, memorySessionStore } from "../../src/chat/server/index.js";
import {
  aiSettingsFeature,
  chatFeature,
  createPelenServer,
  type AiSettingsFeatureOptions,
  type ChatFeatureOptions,
  type PelenServerOptions,
} from "../../src/server/index.js";
import { createTestRouter, fail, reply, scriptedProvider } from "../../src/testing/index.js";
import { readChatEvents } from "../../src/testing/chat.js";
import {
  alice, ALL_CAPABILITIES, bareRouter, bob, brokenStore, capabilityRouter, hear, LADDERS, listen, principalStore,
  readOnlyStore, sketch, small, transport, type UserCtx,
} from "../chat/server/capability-fixtures.js";
import { chatHeaders, chatPost, offlineRouter, url } from "./helpers.js";

const SETTINGS = "/api/ai/settings";
const LADDERS_PATH = `${SETTINGS}/ladders`;
const MODELS_PATH = `${SETTINGS}/models`;
const AUDIO = new Uint8Array([0x52, 0x49, 0x46, 0x46, 0x24, 0, 0, 0, 0x57, 0x41, 0x56, 0x45]);

const authorize = (req: Request): UserCtx | null => {
  const userId = req.headers.get("x-user");
  return userId === null ? null : { userId };
};
const asUser = ({ userId }: UserCtx) => ({ "x-user": userId });
const sessions = () => memorySessionStore<UserCtx>({ principal: (ctx) => ctx.userId });

/** Chat Router: `alpha` fails before output, `beta` answers. Only a saved ladder selects `beta-2`. */
function twoProviderRouter(): { router: Router; streams: Record<string, number> } {
  const streams: Record<string, number> = { alpha: 0, beta: 0 };
  const provider = (id: "alpha" | "beta", models: string[]) => custom({
    id,
    defaultModel: models[0]!,
    models: models.map((model) => ({ id: model })),
    transport: transport({
      async *stream({ route }): AsyncIterable<StreamEvent> {
        streams[id]! += 1;
        if (id === "alpha") throw new PelenError("provider_unavailable");
        yield { type: "start", route };
        yield { type: "text-delta", text: `${id}:${route.model}` };
        yield { type: "finish", route, reason: "stop" };
      },
    }),
  });
  return { router: createRouter({ providers: [provider("alpha", ["alpha-1"]), provider("beta", ["beta-1", "beta-2"])] }), streams };
}
const alpha1 = { provider: "alpha", model: "alpha-1" };
const beta1 = { provider: "beta", model: "beta-1" };
const beta2 = { provider: "beta", model: "beta-2" };

/** Pelen Server with authorized users, chat with voice, and settings. */
function setup(
  router: Router,
  settings: AiSettingsFeatureOptions<UserCtx> = {},
  chat: ChatFeatureOptions<UserCtx> = { store: sessions(), voice: true },
  options: Partial<PelenServerOptions<UserCtx>> = {},
) {
  const onError = vi.fn();
  const server = createPelenServer<UserCtx>({
    authorize, router, onError, chat: chatFeature<UserCtx>(chat), settings: aiSettingsFeature<UserCtx>(settings), ...options,
  });
  const request = (method: string, path: string, body?: unknown, headers: Record<string, string> = asUser(alice)) =>
    server(new Request(url(path), {
      method,
      headers: { ...(body === undefined ? {} : { "content-type": "application/json" }), ...headers },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    }));
  return {
    server,
    onError,
    request,
    async snapshot(user = alice): Promise<AiSettingsSnapshot> {
      const response = await request("GET", SETTINGS, undefined, asUser(user));
      expect(response.status).toBe(200);
      return response.json() as Promise<AiSettingsSnapshot>;
    },
    async save(capability: AiCapability, routes: readonly AiRoute[] | null, expectedRevision = "0", user = alice) {
      const response = await request("PUT", LADDERS_PATH, { capability, expectedRevision, routes }, asUser(user));
      expect(response.status).toBe(200);
      return response.json() as Promise<AiSettingsSnapshot>;
    },
    /** Sends a chat turn and returns the Route that answered it. */
    async chat(user = alice) {
      const response = await server(chatPost("/api/chat", { headers: { ...chatHeaders, ...asUser(user) } }));
      expect(response.status).toBe(200);
      const done = (await readChatEvents(response)).find((event) => event.type === "done");
      return done?.type === "done" ? done.route : undefined;
    },
    transcribe: (user = alice) => transcribeChatAudio(AUDIO, {
      mimeType: "audio/wav",
      fetch: (input, init) => {
        const headers = new Headers(init?.headers);
        headers.set("x-user", user.userId);
        return server(new Request(url(String(input)), { ...init, headers }));
      },
    }),
  };
}

describe("aiSettingsFeature mounting", () => {
  it.each(["/api", "/", "/v1/pelen"])("mounts the paths of aiSettingsEndpoints below %j", (basePath) => {
    const { server } = setup(capabilityRouter(), {}, undefined, { basePath });
    const { aiSettings } = chatEndpoints(basePath);
    const { ladders, models } = aiSettingsEndpoints(aiSettings);
    const routes = server.routes.filter((route) => route.feature === "settings");
    expect(routes.map((route) => [route.path, [...route.methods]])).toEqual([
      [aiSettings, ["GET"]], [ladders, ["PUT"]], [models, ["GET", "POST", "PUT"]],
    ]);
    expect(routes.filter((route) => route.public)).toEqual([]);
  });

  it.each([
    ["PUT", SETTINGS, 405],
    ["DELETE", SETTINGS, 405],
    ["GET", LADDERS_PATH, 405],
    ["PUT", `${SETTINGS}/ladder`, 404],
    ["GET", `${SETTINGS}/ladder/models?provider=alpha`, 404],
    ["PUT", `${SETTINGS}/voice`, 404],
    ["DELETE", `${SETTINGS}/voice`, 404],
    ["PUT", `${SETTINGS}/capabilities`, 404],
  ])("no longer serves %s %s", async (method, path, status) => {
    const { request } = setup(capabilityRouter(), { capabilities: ALL_CAPABILITIES });
    expect((await request(method, path, method === "PUT" ? { ...hear } : undefined)).status).toBe(status);
  });

  it("exposes chat and transcription by default", async () => {
    const { snapshot, request } = setup(capabilityRouter());
    expect(Object.keys((await snapshot()).capabilities)).toEqual(["chat", "transcription"]);
    expect((await request("PUT", LADDERS_PATH, { capability: "embedding", expectedRevision: "0", routes: null })).status).toBe(404);
  });

  it("works with a Router that has no settings surface", async () => {
    const { snapshot, request } = setup(bareRouter());
    expect(Object.keys((await snapshot()).capabilities)).toEqual(["chat"]);
    expect((await request("PUT", MODELS_PATH, { ...alpha1, enabled: false })).status).toBe(404);
  });

  it.each<[string, unknown]>([
    ["an unknown capability", { capabilities: ["video"] }],
    ["capabilities as an object", { capabilities: { image: true } }],
    ["null capabilities", { capabilities: null }],
    ["a null store", { store: null }],
    ["an empty store", { store: {} }],
    ...(["readLadder", "saveLadder", "listDisabledModels", "setModelDisabled"] as const)
      .map((method): [string, unknown] => [`a store without ${method}`, { store: { ...memoryAiSettingsStore(), [method]: undefined } }]),
  ])("throws a TypeError for %s", (_name, options) => {
    expect(() => aiSettingsFeature(options as AiSettingsFeatureOptions)).toThrow(TypeError);
  });

  it("throws a TypeError at mount time without a Router or for an unsupported capability", () => {
    expect(() => createPelenServer({ settings: aiSettingsFeature() })).toThrow(TypeError);
    for (const capability of ALL_CAPABILITIES) {
      expect(() => setup(bareRouter(), { capabilities: [capability] }), capability).toThrow(TypeError);
    }
  });
});

describe("aiSettingsFeature requests", () => {
  it.each(LADDERS)("saves and resets the $capability ladder", async ({ capability, deployment, saved }) => {
    const { save, snapshot, request } = setup(capabilityRouter(), { capabilities: ALL_CAPABILITIES });
    expect((await save(capability, saved)).capabilities[capability]).toMatchObject({ effective: saved[0] });
    expect((await snapshot()).capabilities[capability]!.ladder).toMatchObject({ revision: "1", saved });
    const listed = await request("GET", `${MODELS_PATH}?capability=${capability}&provider=beta`);
    expect(await listed.json()).toMatchObject({ capability, provider: "beta" });
    expect((await save(capability, null, "1")).capabilities[capability]).toMatchObject({ effective: deployment[0] });
  });

  it("enables and disables models", async () => {
    const { request, snapshot } = setup(twoProviderRouter().router);
    expect((await request("PUT", MODELS_PATH, { ...beta2, enabled: false })).status).toBe(200);
    expect((await snapshot()).models).toMatchObject({ editable: true, disabled: [beta2] });
    expect((await request("PUT", MODELS_PATH, { ...beta1, enabled: false })).status).toBe(409);
    expect((await request("PUT", MODELS_PATH, { ...beta2, enabled: true })).status).toBe(200);
    expect((await snapshot()).models.disabled).toEqual([]);
  });

  it("answers 401 before the store is used", async () => {
    const { store, seen } = principalStore();
    const { request } = setup(capabilityRouter(), { store });
    const write = { capability: "chat", expectedRevision: "0", routes: null };
    expect((await request("GET", SETTINGS, undefined, {})).status).toBe(401);
    expect((await request("PUT", LADDERS_PATH, write, {})).status).toBe(401);
    expect((await request("GET", `${MODELS_PATH}?capability=chat&provider=alpha`, undefined, {})).status).toBe(401);
    expect((await request("POST", MODELS_PATH, { capability: "chat", provider: "alpha" }, {})).status).toBe(401);
    expect((await request("PUT", MODELS_PATH, { ...sketch, enabled: false }, {})).status).toBe(401);
    expect(seen).toEqual([]);
  });

  it.each([
    ["PUT", LADDERS_PATH, { capability: "chat", expectedRevision: "0", routes: null }],
    ["POST", MODELS_PATH, { capability: "chat", provider: "alpha" }],
    ["PUT", MODELS_PATH, { ...sketch, enabled: false }],
  ])("guards %s %s by origin, content type and size", async (method, path, body) => {
    const spy = vi.fn(authorize);
    const { server, request } = setup(capabilityRouter(), { capabilities: ALL_CAPABILITIES }, undefined, { authorize: spy });
    const evil = { ...asUser(alice), origin: "https://evil.example" };
    expect((await request(method, path, body, evil)).status).toBe(403);
    const text = await request(method, path, body, { ...asUser(alice), "content-type": "text/plain" });
    expect(text.status).toBe(415);
    expect(await text.json()).toEqual({
      error: { code: "bad_request", message: "Content-Type must be application/json.", retryable: false },
    });
    expect(spy).not.toHaveBeenCalled();

    const tooLarge = { error: { code: "bad_request", message: "Request body is too large.", retryable: false } };
    const declared = await request(method, path, body, { ...asUser(alice), "content-length": "16385" });
    expect(declared.status).toBe(413);
    expect(await declared.json()).toEqual(tooLarge);
    const streamed = await server(new Request(url(path), {
      method,
      headers: { "content-type": "application/json", ...asUser(alice) },
      body: new Blob(["x".repeat(20_000)]).stream(),
      duplex: "half",
    } as RequestInit));
    expect(streamed.status).toBe(413);
    expect(await streamed.json()).toEqual(tooLarge);
    expect((await request(method, path, body)).status).toBe(200);
  });

  it("allows cross-origin reads", async () => {
    const { request } = setup(capabilityRouter());
    const headers = { ...asUser(alice), origin: "https://evil.example" };
    expect((await request("GET", `${MODELS_PATH}?capability=chat&provider=beta`, undefined, headers)).status).toBe(200);
  });

  it("reports store failures with the settings feature and the principal", async () => {
    const { store, error } = readOnlyStore<UserCtx>();
    const { request, onError } = setup(capabilityRouter(), { store });
    const response = await request("PUT", LADDERS_PATH, { capability: "chat", expectedRevision: "0", routes: null });
    expect(response.status).toBe(503);
    expect(await response.text()).not.toContain("SECRET");
    expect(onError).toHaveBeenCalledExactlyOnceWith(error, expect.objectContaining({ feature: "settings", ctx: alice }));
  });

  it("serves the other capabilities and reports the error when one ladder cannot be read", async () => {
    const { store, error } = brokenStore<UserCtx>("embedding");
    const { snapshot, onError } = setup(capabilityRouter(), { store, capabilities: ["embedding", "image"] });
    expect(await snapshot()).toMatchObject({
      capabilities: { embedding: { editable: false, routes: [] }, image: { editable: true } },
    });
    expect(onError).toHaveBeenCalledExactlyOnceWith(error, expect.objectContaining({ feature: "settings", ctx: alice }));
  });
});

describe("chat follows the saved ladder", () => {
  it("falls back to its second step and returns to the deployment ladder after a reset", async () => {
    const { router, streams } = twoProviderRouter();
    const { save, chat } = setup(router, {}, { store: sessions() });
    expect(await chat()).toEqual(beta1);
    await save("chat", [beta2]);
    streams.alpha = 0;
    expect(await chat()).toEqual(beta2);
    expect(streams.alpha).toBe(0);
    await save("chat", null, "1");
    expect(await chat()).toEqual(beta1);

    const fresh = twoProviderRouter();
    const fallback = setup(fresh.router, {}, { store: sessions() });
    await fallback.save("chat", [alpha1, beta2]);
    expect(await fallback.chat()).toEqual(beta2);
    expect(fresh.streams).toEqual({ alpha: 1, beta: 1 });
  });

  it("follows settings that name the same Router themselves", async () => {
    const { router } = twoProviderRouter();
    const { save, chat } = setup(router, { router }, { router, store: sessions() }, { router: undefined });
    await save("chat", [beta2]);
    expect(await chat()).toEqual(beta2);
  });

  it("does not inherit the ladder of another Router", async () => {
    const { save, chat } = setup(offlineRouter(), { router: twoProviderRouter().router }, { store: sessions() });
    await save("chat", [beta2]);
    expect(await chat()).toEqual({ provider: "offline", model: "offline-1" });
  });

  it.each<[string, (router: Router) => ChatFeatureOptions<UserCtx>]>([
    ["a pinned route", () => ({ route: () => beta1, store: sessions() })],
    ["its own resolveLadder", () => ({ resolveLadder: () => [beta1], store: sessions() })],
    ["an agent route", () => ({
      agent: defineAgent<UserCtx>({ name: "pinned", systemPrompt: "Be brief.", route: beta1 }), store: sessions(),
    })],
    ["a prebuilt engine", (router) => ({ engine: createChatEngine<UserCtx>({ router, store: sessions() }) })],
  ])("yields to %s", async (_name, chatOptions) => {
    const { router } = twoProviderRouter();
    const { save, chat } = setup(router, {}, chatOptions(router));
    await save("chat", [beta2]);
    expect(await chat()).toEqual(beta1);
  });

  it("isolates two principals of a keyed store", async () => {
    const { store, seen } = principalStore();
    const { save, chat, transcribe, snapshot } = setup(capabilityRouter(), { store });
    await save("chat", LADDERS[0]!.saved);
    await save("transcription", [listen], "0", bob);
    expect([(await chat())!.model, (await chat(bob))!.model]).toEqual(["chat-b", "chat-a"]);
    expect([(await transcribe()).route, (await transcribe(bob)).route]).toEqual([hear, listen]);
    expect((await snapshot(bob)).capabilities.chat!.ladder).toMatchObject({ revision: "0", saved: null });
    expect(new Set(seen.map((ctx) => ctx.userId))).toEqual(new Set(["alice", "bob"]));
  });

  it("fails the turn instead of using another ladder when the store cannot be read", async () => {
    const { server, onError } = setup(capabilityRouter(), { store: brokenStore<UserCtx>("chat").store });
    const response = await server(chatPost("/api/chat", { headers: { ...chatHeaders, ...asUser(alice) } }));
    expect(response.status).toBe(500);
    expect(await response.text()).not.toContain("SECRET");
    expect(onError).toHaveBeenCalledOnce();
  });

  it("leaves embedding and image routes to the application, on the same store", async () => {
    const router = capabilityRouter();
    const { store } = principalStore();
    const capabilities = ALL_CAPABILITIES;
    const { save } = setup(router, { store, capabilities });
    await save("image", [sketch]);
    const service = createAiSettingsService({ router, store, capabilities });
    expect(await service.routes(alice, "image")).toEqual([sketch]);
    expect(await service.routes(alice, "embedding")).toBeUndefined();
    expect((await router.embed({ input: "hi", routes: await service.routes(alice, "embedding") })).route).toEqual(small);
  });
});

describe("POST /chat/transcribe follows the saved ladder", () => {
  it("and returns to the deployment ladder after a reset", async () => {
    const { save, transcribe } = setup(capabilityRouter());
    expect((await transcribe()).route).toEqual(hear);
    await save("transcription", [listen, hear]);
    expect((await transcribe()).route).toEqual(listen);
    await save("transcription", null, "1");
    expect((await transcribe()).route).toEqual(hear);
  });

  it("including its second step", async () => {
    const t = createTestRouter({
      providers: [
        scriptedProvider("openai", [reply.transcript("from openai")], { defaultModel: "gpt-4o-mini-transcribe" }),
        scriptedProvider("gemini", [fail.unavailable()], { defaultModel: "gemini-2.5-flash" }),
      ],
    });
    const { save, transcribe } = setup(t.router);
    await save("transcription", [
      { provider: "gemini", model: "gemini-2.5-flash" }, { provider: "openai", model: "gpt-4o-mini-transcribe" },
    ]);
    expect(await transcribe()).toMatchObject({ text: "from openai", route: { provider: "openai" } });
    t.verify();
  });

  it.each<[string, (ctx: UserCtx) => AiRoute | null, AiRoute]>([
    ["a route", () => hear, hear],
    ["null, which means the deployment ladder", () => null, hear],
  ])("unless voice.route returns %s", async (_name, route, expected) => {
    const { save, transcribe } = setup(capabilityRouter(), {}, { store: sessions(), voice: { route } });
    await save("transcription", [listen]);
    expect((await transcribe()).route).toEqual(expected);
  });

  it("unless another Router transcribes", async () => {
    const { save, transcribe } = setup(capabilityRouter(), {}, { store: sessions(), voice: { transcriber: capabilityRouter() } });
    await save("transcription", [listen]);
    expect((await transcribe()).route).toEqual(hear);
  });

  it("and fails instead of using another ladder when the store cannot be read", async () => {
    const { transcribe, onError } = setup(capabilityRouter(), { store: brokenStore<UserCtx>("transcription").store });
    await expect(transcribe()).rejects.toMatchObject({ status: 500 });
    expect(onError).toHaveBeenCalledOnce();
  });

  it("behind one Origin Guard, content type check and authorization", async () => {
    const spy = vi.fn(authorize);
    const { server } = setup(capabilityRouter(), {}, { store: sessions(), voice: { maxBytes: 16 } }, { authorize: spy });
    const post = (headers: Record<string, string>, body: BodyInit = AUDIO) =>
      server(new Request(url("/api/chat/transcribe"), { method: "POST", headers: { "content-type": "audio/wav", ...headers }, body }));
    expect((await post({ ...asUser(alice), origin: "https://evil.example" })).status).toBe(403);
    expect((await post({ ...asUser(alice), "content-type": "application/json" }, "{}")).status).toBe(415);
    expect(spy).not.toHaveBeenCalled();
    expect((await post({})).status).toBe(401);
    expect((await post(asUser(alice))).status).toBe(200);
    expect(spy).toHaveBeenCalledTimes(2);
    expect((await post(asUser(alice), new Uint8Array(64))).status).toBe(413);
  });

  it("validates voice options when the feature is created", () => {
    expect(() => chatFeature({ voice: { maxBytes: -1 } })).toThrow(TypeError);
  });
});

import { describe, expect, it, vi } from "vitest";
import { createRouter, custom } from "../../src/ai/index.js";
import type { AiLadderWrite, AiModelsQuery, AiProviderModels, AiSettingsSnapshot } from "../../src/chat/protocol.js";
import { AiSettingsError, createAiSettingsService, memoryAiSettingsStore, type AiSettingsService } from "../../src/chat/server/index.js";
import { parseLadderWrite, parseModelEnabledWrite } from "../../src/chat/server/ai-settings-shared.js";
import {
  AiLadderWriteSchema,
  AiModelEnabledWriteSchema,
  AiModelsQuerySchema,
  AiProviderModelsSchema,
  AiSettingsSnapshotSchema,
  trpcAiSettingsClient,
  type AiSettingsTrpcClientLike,
} from "../../src/rpc/index.js";
import { createAiSettingsTrpcRouter, createPelenFetchHandler, createPelenRouter } from "../../src/rpc/server/index.js";
import {
  alice, ALL_CAPABILITIES, bob, brokenStore, capabilityService, chatB, LADDERS, large, listen, live, liveRouter,
  principalStore, readOnlyStore, sketch, small, transport, type UserCtx,
} from "../chat/server/capability-fixtures.js";
import { makeTrpcPair } from "./trpc-fixtures.js";

/** Typed client over a real Fetch handler, with every raw response body. */
function stack(service: AiSettingsService<UserCtx>, user: () => UserCtx = () => alice) {
  const router = createPelenRouter({ aiSettings: createAiSettingsTrpcRouter({ service }) });
  const bodies: string[] = [];
  const { client } = makeTrpcPair<typeof router>({
    router,
    createContext: user,
    onResponse: async (response) => { bodies.push(await response.clone().text()); },
  });
  return { client, bodies, ai: trpcAiSettingsClient(client) };
}

const SNAPSHOT: AiSettingsSnapshot = {
  capabilities: {}, providers: [], models: { editable: true, disabled: [], inUse: [] }, updatedAt: "2025-02-03T04:05:06.000Z",
};
const INVENTORY: AiProviderModels = { capability: "chat", provider: "alpha", models: [], issues: [], checkedAt: null };
const write: AiLadderWrite = { capability: "chat", expectedRevision: "0", routes: null };
const query: AiModelsQuery = { capability: "chat", provider: "alpha" };
const toggle = { provider: "alpha", model: "alpha-1", enabled: false };

function spyService() {
  return {
    get: vi.fn(async () => SNAPSHOT),
    saveLadder: vi.fn(async () => SNAPSHOT),
    models: vi.fn(async () => INVENTORY),
    setModelEnabled: vi.fn(async () => SNAPSHOT),
    routes: vi.fn(async () => undefined),
  } satisfies AiSettingsService<UserCtx>;
}

const steps = (count: number, provider: (index: number) => string) =>
  Array.from({ length: count }, (_, index) => ({ provider: provider(index), model: `m-${index}` }));

describe("AI settings schemas", () => {
  it.each<[string, unknown, boolean]>([
    ["a reset", write, true],
    ["a repeated provider", { ...write, routes: [small, listen, large] }, true],
    ["64 steps on one provider", { ...write, routes: steps(64, () => "alpha") }, true],
    ["65 steps on one provider", { ...write, routes: steps(65, () => "alpha") }, false],
    ["65 providers", { ...write, routes: steps(65, (index) => `p-${index}`) }, true],
    ["no capability", { expectedRevision: "0", routes: null }, false],
    ["an unknown capability", { ...write, capability: "video" }, false],
    ["an extra field", { ...write, source: "saved" }, false],
    ["no steps", { ...write, routes: [] }, false],
    ["a repeated step", { ...write, routes: [small, small] }, false],
    ["a blank revision", { ...write, expectedRevision: "   " }, false],
    ["a padded revision", { ...write, expectedRevision: " 0 " }, false],
    ["a long revision", { ...write, expectedRevision: "a".repeat(201) }, false],
    ["a padded provider", { ...write, routes: [{ provider: " alpha ", model: "m" }] }, false],
    ["a long model", { ...write, routes: [{ provider: "alpha", model: "a".repeat(201) }] }, false],
    ["an extra step field", { ...write, routes: [{ ...small, weight: 1 }] }, false],
    ["routes as text", { ...write, routes: "alpha" }, false],
    ["missing routes", { capability: "chat", expectedRevision: "0" }, false],
    ["null", null, false],
  ])("treat a ladder write with %s like the service", (_name, value, valid) => {
    expect(AiLadderWriteSchema.safeParse(value).success).toBe(valid);
    expect(parseLadderWrite(value) !== null).toBe(valid);
  });

  it.each<[unknown, boolean]>([
    [toggle, true],
    [{ ...toggle, extra: 1 }, false],
    [{ ...toggle, provider: " alpha" }, false],
    [{ ...toggle, enabled: "no" }, false],
    [{ provider: "alpha" }, false],
  ])("treat the model write %j like the service", (value, valid) => {
    expect(AiModelEnabledWriteSchema.safeParse(value).success).toBe(valid);
    expect(parseModelEnabledWrite(value) !== null).toBe(valid);
  });

  it("check model queries strictly", () => {
    for (const valid of [query, { ...query, refresh: true }]) expect(AiModelsQuerySchema.safeParse(valid).success).toBe(true);
    for (const invalid of [
      {}, { provider: "alpha" }, { ...query, provider: " alpha " }, { ...query, provider: "" },
      { ...query, capability: "video" }, { ...query, refresh: "yes" }, { ...query, extra: 1 }, null,
    ]) expect(AiModelsQuerySchema.safeParse(invalid).success).toBe(false);
  });

  it("name the rule that a repeated step breaks", () => {
    const { error } = AiLadderWriteSchema.safeParse({ ...write, routes: [small, small] });
    expect(error?.issues.map((issue) => issue.message)).toEqual(["Ladder routes must not repeat a provider and model pair."]);
  });

  it("parse real snapshots and listings losslessly", async () => {
    for (const service of [
      capabilityService(),
      capabilityService({ capabilities: ["chat"] }),
      capabilityService({ store: brokenStore("embedding", "chat").store }),
    ]) {
      const snapshot = await service.get(undefined);
      expect(AiSettingsSnapshotSchema.parse(snapshot)).toEqual(snapshot);
    }
    const listing = await capabilityService().models(undefined, { capability: "embedding", provider: "alpha" });
    expect(AiProviderModelsSchema.parse(listing)).toEqual(listing);
  });

  it("reject unknown states, sources, issues and capabilities", () => {
    const state = { capability: "chat", editable: true, effective: null, providers: [], catalog: [], routes: [] };
    const snapshot = (chat: object, key = "chat") => ({ ...SNAPSHOT, capabilities: { [key]: { ...state, ...chat } } });
    expect(AiSettingsSnapshotSchema.safeParse(snapshot({})).success).toBe(true);
    for (const invalid of [
      snapshot({}, "video"),
      snapshot({ routes: [{ ...small, state: "disabled" }] }),
      snapshot({ ladder: { revision: 7, deployment: [], saved: null, invalid: false } }),
      snapshot({ ladder: { revision: "7", deployment: [], saved: null, invalid: "no" } }),
    ]) expect(AiSettingsSnapshotSchema.safeParse(invalid).success).toBe(false);
    const model = { ...small, capabilities: [], source: "live" };
    expect(AiProviderModelsSchema.safeParse({ ...INVENTORY, models: [model] }).success).toBe(true);
    for (const invalid of [
      { ...INVENTORY, issues: ["internal"] },
      { ...INVENTORY, models: [{ ...model, source: "cache" }] },
      { ...INVENTORY, models: [{ ...small, capabilities: [] }] },
    ]) expect(AiProviderModelsSchema.safeParse(invalid).success).toBe(false);
  });
});

describe("aiSettings over Fetch", () => {
  it.each(LADDERS)("saves, guards, lists and resets $capability", async ({ capability, deployment, saved }) => {
    const service = capabilityService<UserCtx>();
    const { ai } = stack(service);
    const initial = await ai.get();
    expect(initial.capabilities[capability]!.ladder).toEqual({ revision: "0", deployment, saved: null, invalid: false });

    const committed = await ai.saveLadder({ capability, expectedRevision: "0", routes: saved });
    expect(committed).toEqual(await service.get(alice));
    expect(committed.capabilities[capability]).toMatchObject({ effective: saved[0], ladder: { revision: "1", saved } });
    await expect(ai.saveLadder({ capability, expectedRevision: "0", routes: null }))
      .rejects.toMatchObject({ data: { code: "CONFLICT", httpStatus: 409 } });

    const target = { capability, provider: "beta" };
    expect(await ai.models(target)).toEqual(await service.models(alice, target));
    const reset = await ai.saveLadder({ capability, expectedRevision: "1", routes: null });
    expect(reset.capabilities[capability]).toMatchObject({ effective: deployment[0], ladder: { revision: "2", saved: null } });
  });

  it("disables and enables a discovered model", async () => {
    const { ai } = stack(createAiSettingsService<UserCtx>({ router: liveRouter().router }));
    expect((await ai.setModelEnabled({ ...live, enabled: false })).models.disabled).toEqual([live]);
    expect((await ai.get()).models.disabled).toEqual([live]);
    expect((await ai.setModelEnabled({ ...live, enabled: true })).models.disabled).toEqual([]);
  });

  it("isolates two principals of a keyed store", async () => {
    const service = capabilityService({ store: principalStore().store });
    await stack(service).ai.saveLadder({ ...write, routes: [chatB] });
    expect((await stack(service, () => bob).ai.get()).capabilities.chat!.ladder).toMatchObject({ revision: "0", saved: null });
  });

  it("passes the context, input and an abort signal to the service", async () => {
    const service = spyService();
    const { ai } = stack(service);
    await ai.get();
    await ai.saveLadder(write);
    await ai.models(query);
    await ai.models({ ...query, refresh: true });
    await ai.setModelEnabled(toggle);
    const signal = expect.any(AbortSignal);
    expect(service.get.mock.calls).toEqual([[alice, signal]]);
    expect(service.saveLadder.mock.calls).toEqual([[alice, write, signal]]);
    expect(service.models.mock.calls).toEqual([[alice, query, signal], [alice, { ...query, refresh: true }, signal]]);
    expect(service.setModelEnabled.mock.calls).toEqual([[alice, toggle, signal]]);
  });

  it("works without a context", async () => {
    const router = createPelenRouter({ aiSettings: createAiSettingsTrpcRouter({ service: capabilityService() }) });
    const { client } = makeTrpcPair<typeof router>({ router });
    expect(Object.keys((await client.aiSettings.get.query()).capabilities)).toEqual(ALL_CAPABILITIES);
  });

  it("returns snapshots whose discovered models have unusual names", async () => {
    const tooLong = `whisper-${"x".repeat(205)}`;
    const router = createRouter({
      providers: [custom({
        id: "stt",
        defaultModel: "chat-1",
        models: [{ id: "chat-1", name: "N".repeat(501) }, { id: "c".repeat(201) }],
        transport: transport({
          transcribe: async ({ route }) => ({ route, text: "" }),
          listModels: async () => [{ id: tooLong, name: "" }, { id: "whisper-blank", name: " " }],
        }),
      })],
      transcription: { models: [{ provider: "stt", id: "stt-fast", label: "L".repeat(501), description: "D".repeat(2_001), default: true }] },
    });
    const { capabilities } = await stack(createAiSettingsService<UserCtx>({ router })).ai.get();
    expect(capabilities.chat!.catalog.map((entry) => [entry.model, entry.label?.length])).toEqual([["chat-1", 500]]);
    const models = capabilities.transcription!.catalog;
    expect(models.find((entry) => entry.model === "stt-fast")).toMatchObject({ label: "L".repeat(500), description: "D".repeat(2_001) });
    expect(models.map((entry) => entry.model)).not.toContain(tooLong);
  });
});

describe("aiSettings errors", () => {
  const CALLS = [
    ["get", (ai: ReturnType<typeof stack>["ai"]) => ai.get()],
    ["saveLadder", (ai: ReturnType<typeof stack>["ai"]) => ai.saveLadder(write)],
    ["models", (ai: ReturnType<typeof stack>["ai"]) => ai.models(query)],
    ["setModelEnabled", (ai: ReturnType<typeof stack>["ai"]) => ai.setModelEnabled(toggle)],
  ] as const;

  it.each(CALLS)("maps service errors of %s to safe codes", async (method, call) => {
    const secret = new Error("database down sk-STORE-SECRET");
    for (const [error, code, httpStatus, message] of [
      [new AiSettingsError("conflict", "Safe.", 409), "CONFLICT", 409, "Safe."],
      [new AiSettingsError("model_in_use", "Safe.", 409), "CONFLICT", 409, "Safe."],
      [new AiSettingsError("unavailable", "Safe.", 503, secret), "SERVICE_UNAVAILABLE", 503, "Safe."],
      [new AiSettingsError("invalid_request", "Safe.", 404), "NOT_FOUND", 404, "Safe."],
      [new AiSettingsError("invalid_request", "Safe."), "BAD_REQUEST", 400, "Safe."],
      [new AiSettingsError("unknown_model", "Safe."), "BAD_REQUEST", 400, "Safe."],
      [new AiSettingsError("model_disabled", "Safe."), "BAD_REQUEST", 400, "Safe."],
      [secret, "INTERNAL_SERVER_ERROR", 500, "Internal server error."],
    ] as const) {
      const { ai, bodies } = stack({ ...spyService(), [method]: async () => { throw error; } });
      await expect(call(ai)).rejects.toMatchObject({ message, data: { code, httpStatus } });
      expect(bodies.at(-1)).not.toMatch(/SECRET|database down/);
    }
  });

  it("come from the real service with the same codes", async () => {
    const fail = (service: AiSettingsService<UserCtx>, input: AiLadderWrite) => stack(service).ai.saveLadder(input);
    await expect(fail(capabilityService({ capabilities: ["image"] }), write)).rejects.toMatchObject({ data: { code: "NOT_FOUND" } });
    await expect(fail(capabilityService(), { capability: "embedding", expectedRevision: "0", routes: [small, large] }))
      .rejects.toMatchObject({ message: "All embedding steps must share one Embedding Space.", data: { code: "BAD_REQUEST" } });
    await expect(fail(capabilityService({ store: readOnlyStore<UserCtx>().store }), write))
      .rejects.toMatchObject({ data: { code: "SERVICE_UNAVAILABLE" } });
  });

  it("reject invalid input before the service runs", async () => {
    const service = spyService();
    const { client } = stack(service);
    const badRequest = { data: { code: "BAD_REQUEST", httpStatus: 400 } };
    for (const input of [{ ...write, capability: "video" }, { ...write, routes: [] }, { ...write, routes: [sketch, sketch] }, { ...write, extra: 1 }]) {
      await expect(client.aiSettings.saveLadder.mutate(input as AiLadderWrite)).rejects.toMatchObject(badRequest);
    }
    await expect(client.aiSettings.models.mutate({ ...query, provider: " alpha" })).rejects.toMatchObject(badRequest);
    await expect(client.aiSettings.setModelEnabled.mutate({ ...toggle, enabled: "no" } as never)).rejects.toMatchObject(badRequest);
    for (const method of [service.saveLadder, service.models, service.setModelEnabled]) expect(method).not.toHaveBeenCalled();
  });

  it("never discover models for another site", async () => {
    const service = spyService();
    const router = createPelenRouter({ aiSettings: createAiSettingsTrpcRouter({ service }) });
    const handler = createPelenFetchHandler({ router, createContext: () => ({ ...alice }), csrf: {} });
    const headers = { origin: "https://evil.example", "sec-fetch-site": "cross-site", "content-type": "application/json" };
    const input = JSON.stringify({ ...query, refresh: true });
    const url = "http://app.local/api/trpc/aiSettings.models";
    const get = await handler(new Request(`${url}?input=${encodeURIComponent(input)}`, { headers }));
    const post = await handler(new Request(url, { method: "POST", headers, body: input }));
    expect([get.status, post.status]).toEqual([405, 403]);
    expect(service.models).not.toHaveBeenCalled();
  });

  it("do not write for a client that has already left", async () => {
    const store = memoryAiSettingsStore<UserCtx>();
    const saveLadder = vi.spyOn(store, "saveLadder");
    await expect(stack(capabilityService({ store })).ai.saveLadder({ ...write, routes: [chatB] }, AbortSignal.abort())).rejects.toThrow();
    expect(saveLadder).not.toHaveBeenCalled();
  });
});

it("trpcAiSettingsClient forwards inputs and signals", async () => {
  const procedures = {
    get: { query: vi.fn(async () => SNAPSHOT) },
    saveLadder: { mutate: vi.fn(async () => SNAPSHOT) },
    models: { mutate: vi.fn(async () => INVENTORY) },
    setModelEnabled: { mutate: vi.fn(async () => SNAPSHOT) },
  };
  const ai = trpcAiSettingsClient({ aiSettings: procedures } satisfies AiSettingsTrpcClientLike);
  const { signal } = new AbortController();
  for (const options of [undefined, { signal }]) {
    await ai.get(options?.signal);
    expect(procedures.get.query).toHaveBeenLastCalledWith(undefined, options);
    await ai.saveLadder(write, options?.signal);
    expect(procedures.saveLadder.mutate).toHaveBeenLastCalledWith(write, options);
    await ai.models(query, options?.signal);
    expect(procedures.models.mutate).toHaveBeenLastCalledWith(query, options);
    await ai.setModelEnabled(toggle, options?.signal);
    expect(procedures.setModelEnabled.mutate).toHaveBeenLastCalledWith(toggle, options);
  }
});

import { describe, expect, it, vi } from "vitest";
import { custom, pelen, type Transport } from "../../../src/ai/index.js";
import type { AiModelOverride, AiSettingsSnapshot } from "../../../src/chat/protocol.js";
import {
  AiSettingsError,
  createAiSettingsHandler,
  createAiSettingsModelsHandler,
  createAiSettingsService,
  type AiModelsService,
  type AiSettingsService,
} from "../../../src/chat/server/index.js";

const ENDPOINT = "http://local/ai/settings/models";
const snapshot: AiSettingsSnapshot = {
  source: "defaults", effective: null, override: null, ladder: [], providers: [], catalog: [], quickPicks: [],
  modelSettings: { editable: true, disabled: [], inUse: [] },
  updatedAt: "2025-02-03T04:05:06.000Z",
};
const inventory = { provider: "alpha", models: [], issues: [], checkedAt: null };
const write = { provider: "alpha", model: "alpha-live", enabled: false };

function serviceWith(models?: Partial<AiModelsService>): AiSettingsService {
  return {
    get: async () => snapshot,
    setOverride: async () => snapshot,
    resetOverride: async () => snapshot,
    ...(models === undefined ? {} : {
      models: { editable: true, list: async () => inventory, setEnabled: async () => snapshot, ...models },
    }),
  };
}

const send = (method: string, body?: unknown, query = "") =>
  new Request(`${ENDPOINT}${query}`, {
    method,
    ...(body === undefined
      ? {}
      : { headers: { "content-type": "application/json" }, body: JSON.stringify(body) }),
  });

describe("createAiSettingsModelsHandler", () => {
  it("lists, refreshes and updates models with the request signal", async () => {
    const list = vi.fn<AiModelsService["list"]>(async () => inventory);
    const setEnabled = vi.fn<AiModelsService["setEnabled"]>(async () => snapshot);
    const handler = createAiSettingsModelsHandler({ service: serviceWith({ list, setEnabled }) });

    const get = send("GET", undefined, "?provider=alpha");
    const listed = await handler(get);
    expect(listed.status).toBe(200);
    expect(listed.headers.get("cache-control")).toBe("no-store");
    expect(list).toHaveBeenLastCalledWith(undefined, "alpha", { signal: get.signal });

    const post = send("POST", { provider: "alpha" });
    expect((await handler(post)).status).toBe(200);
    expect(list).toHaveBeenLastCalledWith(undefined, "alpha", { refresh: true, signal: post.signal });

    const put = send("PUT", write);
    expect(await (await handler(put)).json()).toEqual(snapshot);
    expect(setEnabled).toHaveBeenCalledWith(undefined, write, put.signal);
  });

  it("rejects malformed requests before calling the service", async () => {
    const list = vi.fn<AiModelsService["list"]>(async () => inventory);
    const setEnabled = vi.fn<AiModelsService["setEnabled"]>(async () => snapshot);
    const handler = createAiSettingsModelsHandler({ service: serviceWith({ list, setEnabled }) });
    for (const req of [
      send("GET"),
      send("GET", undefined, "?provider=a&provider=b"),
      send("POST", { provider: "alpha", extra: true }),
      send("PUT", { provider: "alpha", model: "alpha-live" }),
      send("PUT", { ...write, extra: true }),
    ]) {
      expect((await handler(req)).status).toBe(400);
    }
    expect((await handler(send("PUT", { ...write, pad: "x".repeat(16_500) }))).status).toBe(413);
    const wrongMethod = await handler(send("DELETE"));
    expect(wrongMethod.status).toBe(405);
    expect(wrongMethod.headers.get("allow")).toBe("GET, POST, PUT");
    expect(list).not.toHaveBeenCalled();
    expect(setEnabled).not.toHaveBeenCalled();
  });

  it("answers 404 after authorization when the surface is unavailable or read-only", async () => {
    const missing = createAiSettingsModelsHandler({ service: serviceWith() });
    const response = await missing(send("GET", undefined, "?provider=alpha"));
    expect(response.status).toBe(404);
    expect(await response.json()).toMatchObject({
      error: { message: "AI Settings model management is unavailable." },
    });

    const readOnly = createAiSettingsModelsHandler({ service: serviceWith({ editable: false }) });
    expect((await readOnly(send("GET", undefined, "?provider=alpha"))).status).toBe(200);
    expect((await readOnly(send("PUT", write))).status).toBe(404);

    const denied = createAiSettingsModelsHandler({ service: serviceWith(), authorize: () => null });
    expect((await denied(send("GET", undefined, "?provider=alpha"))).status).toBe(401);
  });

  it.each([
    ["model_in_use", "This model is in use. Change the active route first.", 409, false],
    ["unknown_model", "Unknown or disallowed model.", 400, false],
    ["unavailable", "Model settings are temporarily unavailable.", 503, true],
  ] as const)("answers %s with its own message", async (code, message, status, retryable) => {
    const cause = new Error("db sk-STORE-SECRET");
    const onError = vi.fn();
    const handler = createAiSettingsModelsHandler({
      onError,
      service: serviceWith({
        setEnabled: async () => { throw new AiSettingsError(code, message, status, cause); },
      }),
    });
    const response = await handler(send("PUT", write));
    const text = await response.text();
    expect(response.status).toBe(status);
    expect(JSON.parse(text)).toMatchObject({ error: { message, retryable } });
    expect(text).not.toContain("sk-STORE-SECRET");
    expect(onError).toHaveBeenCalledTimes(status === 503 ? 1 : 0);
  });

  it("answers 499 for a cancelled write without reporting it", async () => {
    const controller = new AbortController();
    const onError = vi.fn();
    const handler = createAiSettingsModelsHandler({
      onError,
      service: serviceWith({
        setEnabled: async (_ctx, _input, signal) => {
          controller.abort();
          signal!.throwIfAborted();
          return snapshot;
        },
      }),
    });
    const response = await handler(new Request(send("PUT", write), { signal: controller.signal }));
    expect(response.status).toBe(499);
    expect(onError).not.toHaveBeenCalled();
  });

  it("forwards the request signal to setOverride", async () => {
    const setOverride = vi.fn<AiSettingsService["setOverride"]>(async () => snapshot);
    const handler = createAiSettingsHandler({ service: { ...serviceWith(), setOverride } });
    const req = send("PUT", { provider: "alpha", model: "alpha-live" });
    await handler(req);
    expect(setOverride).toHaveBeenCalledWith(undefined, { provider: "alpha", model: "alpha-live" }, req.signal);
  });

  it("omits modelSettings on GET, PUT, and DELETE for the legacy callback overload while preserving it for service-backed handlers", async () => {
    const transport: Transport = {
      complete: async () => { throw new Error("unused"); },
      stream: () => { throw new Error("unused"); },
    };
    const router = pelen()
      .use(custom({ id: "alpha", defaultModel: "alpha-1", transport }))
      .build();

    let saved: AiModelOverride | null = null;
    const legacy = createAiSettingsHandler({
      router,
      getOverride: () => saved,
      setOverride: (_ctx, override) => { saved = override; },
    });

    const settingsRequest = (method: string, body?: unknown) =>
      new Request("http://local/api/ai/settings", {
        method,
        ...(body === undefined
          ? {}
          : { headers: { "content-type": "application/json" }, body: JSON.stringify(body) }),
      });

    const legacyGet = await legacy(settingsRequest("GET"));
    expect(legacyGet.status).toBe(200);
    const legacyGetBody = (await legacyGet.json()) as AiSettingsSnapshot;
    expect(legacyGetBody).not.toHaveProperty("modelSettings");

    const legacyPut = await legacy(settingsRequest("PUT", { provider: "alpha", model: "alpha-1" }));
    expect(legacyPut.status).toBe(200);
    const legacyPutBody = (await legacyPut.json()) as AiSettingsSnapshot;
    expect(legacyPutBody.override).toEqual({ provider: "alpha", model: "alpha-1" });
    expect(legacyPutBody).not.toHaveProperty("modelSettings");

    const legacyDelete = await legacy(settingsRequest("DELETE"));
    expect(legacyDelete.status).toBe(200);
    const legacyDeleteBody = (await legacyDelete.json()) as AiSettingsSnapshot;
    expect(legacyDeleteBody.override).toBeNull();
    expect(legacyDeleteBody).not.toHaveProperty("modelSettings");

    let serviceSaved: AiModelOverride | null = null;
    const service = createAiSettingsService({
      router,
      getOverride: () => serviceSaved,
      setOverride: (_ctx, override) => { serviceSaved = override; },
    });
    const serviceBacked = createAiSettingsHandler({ service });

    const serviceGet = await serviceBacked(settingsRequest("GET"));
    expect(serviceGet.status).toBe(200);
    expect(await serviceGet.json()).toMatchObject({
      modelSettings: { editable: false, disabled: [], inUse: expect.any(Array) },
    });

    const servicePut = await serviceBacked(settingsRequest("PUT", { provider: "alpha", model: "alpha-1" }));
    expect(servicePut.status).toBe(200);
    expect(await servicePut.json()).toMatchObject({
      override: { provider: "alpha", model: "alpha-1" },
      modelSettings: { editable: false, disabled: [], inUse: expect.any(Array) },
    });

    const serviceDelete = await serviceBacked(settingsRequest("DELETE"));
    expect(serviceDelete.status).toBe(200);
    expect(await serviceDelete.json()).toMatchObject({
      override: null,
      modelSettings: { editable: false, disabled: [], inUse: expect.any(Array) },
    });
  });
});

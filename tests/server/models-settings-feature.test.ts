import { describe, expect, it } from "vitest";
import { custom, pelen as createRouter, type Transport } from "../../src/ai/index.js";
import { memoryDisabledModelStore } from "../../src/chat/server/disabled-model-store.js";
import { aiSettingsFeature, createPelenServer } from "../../src/server/index.js";
import { url } from "./helpers.js";

const transport: Transport = {
  complete: async (req) => ({ route: req.route, text: "ok", toolCalls: [], finishReason: "stop" }),
  async *stream(req) {
    yield { type: "finish", route: req.route, reason: "stop" };
  },
  listModels: async () => [{ id: "alpha-1" }, { id: "alpha-live" }],
};
const router = createRouter({
  providers: [custom({ id: "alpha", defaultModel: "alpha-1", transport })],
});
const MODELS = "/api/ai/settings/models";
const put = (body: unknown, contentType = "application/json") =>
  new Request(url(MODELS), { method: "PUT", headers: { "content-type": contentType }, body: JSON.stringify(body) });
const off = { provider: "alpha", model: "alpha-live", enabled: false };
const custom_ = { getOverride: () => null, setOverride: () => {} };

describe("aiSettingsFeature models", () => {
  it("persists changes by default with in-memory overrides", async () => {
    const server = createPelenServer({ router, settings: aiSettingsFeature() });
    expect(server.routes.find((route) => route.path === MODELS)?.methods).toEqual(["GET", "POST", "PUT"]);

    const listed = await server(new Request(url(`${MODELS}?provider=alpha`)));
    expect(await listed.json()).toMatchObject({ models: [{ model: "alpha-1" }, { model: "alpha-live" }] });

    expect((await server(put(off))).status).toBe(200);
    const settings = await server(new Request(url("/api/ai/settings")));
    expect(await settings.json()).toMatchObject({
      modelSettings: { editable: true, disabled: [{ provider: "alpha", model: "alpha-live" }] },
    });
    expect((await server(put({ ...off, model: "alpha-1" }))).status).toBe(409);
    expect((await server(put(off, "text/plain"))).status).toBe(415);
  });

  it("stays read-only for custom overrides until a store is supplied", async () => {
    const readOnly = createPelenServer({ router, settings: aiSettingsFeature(custom_) });
    expect((await readOnly(new Request(url(`${MODELS}?provider=alpha`)))).status).toBe(200);
    expect((await readOnly(put(off))).status).toBe(404);

    const store = memoryDisabledModelStore();
    const editable = createPelenServer({ router, settings: aiSettingsFeature({ ...custom_, models: { store } }) });
    expect((await editable(put(off))).status).toBe(200);
    expect(await store.list(undefined)).toEqual([{ provider: "alpha", model: "alpha-live" }]);
  });

  it("supports Routers without model settings unless models is requested", () => {
    const legacy = { ...router, modelSettings: undefined };
    const server = createPelenServer({ router: legacy, settings: aiSettingsFeature() });
    expect(server.routes.some((route) => route.path === MODELS)).toBe(false);
    expect(() => createPelenServer({ router: legacy, settings: aiSettingsFeature({ models: true }) })).toThrow(TypeError);
  });

  it.each([false, null, {}, { store: {} }])("rejects models: %j", (models) => {
    expect(() => aiSettingsFeature({ models: models as never })).toThrow(TypeError);
  });
});

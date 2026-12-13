import { describe, expect, it } from "vitest";
import type { ChatEngine } from "../../src/chat/server/chat-engine.js";
import {
  aiSettingsFeature,
  chatFeature,
  createPelenServer,
  evalFeature,
  systemFeature,
} from "../../src/server/index.js";
import { fakeAdapter } from "../chat/server/fakes.js";
import { fakeEvalEngine } from "./feature-helpers.js";
import { chatPost, fakeSampler, offlineRouter, url } from "./helpers.js";

describe("feature factory validation", () => {
  it("rejects a chat engine not built by createChatEngine", () => {
    expect(() => chatFeature({ engine: { listSessions: async () => [] } as unknown as ChatEngine })).toThrow(
      "chatFeature({ engine }) requires an engine created by createChatEngine().",
    );
  });

  it.each([0, -1, 1.5, Number.NaN, "10"])("rejects chat maxBodyBytes %s", (value) => {
    expect(() => chatFeature({ maxBodyBytes: value as number })).toThrow(TypeError);
  });

  it("rejects a settings feature with only one override callback", () => {
    expect(() => aiSettingsFeature({ getOverride: () => null } as never)).toThrow(TypeError);
    expect(() => aiSettingsFeature({ setOverride: () => undefined } as never)).toThrow(TypeError);
    expect(() => aiSettingsFeature({ getOverride: "x", setOverride: "y" } as never)).toThrow(TypeError);
  });

  it("rejects a system feature without a sampler", () => {
    expect(() => systemFeature(undefined as never)).toThrow(TypeError);
    expect(() => systemFeature({ sampler: {} } as never)).toThrow(TypeError);
    expect(() => systemFeature({ sampler: fakeSampler() })).not.toThrow();
  });

  it("rejects an eval feature without an engine or with an invalid maxBodyBytes", () => {
    expect(() => evalFeature(undefined as never)).toThrow(TypeError);
    expect(() => evalFeature({ engine: null } as never)).toThrow(TypeError);
    expect(() => evalFeature({ engine: fakeEvalEngine().engine, maxBodyBytes: 0 })).toThrow(TypeError);
  });

  it("treats a null options object like no options", async () => {
    const pelen = createPelenServer({
      router: offlineRouter(),
      chat: chatFeature(null as never),
      settings: aiSettingsFeature(null as never),
    });
    expect((await pelen(new Request(url("/api/ai/settings")))).status).toBe(200);
  });

  // Pinning `defaults` would disable the Router's fallback ladder for every principal that never
  // picked a model, so chat pins only an explicit Model Override.
  it("never pins the settings defaults on router-mode chat when no override is set", async () => {
    const { adapter, calls } = fakeAdapter([{ text: "ok", reasoning: "", toolCalls: [], finish: "stop" }]);
    const defaults = { provider: "offline", model: "offline-1" };
    const pelen = createPelenServer({
      router: offlineRouter(),
      settings: aiSettingsFeature({ defaults }),
      chat: chatFeature({ streamAdapter: adapter }),
    });
    await (await pelen(chatPost())).text();
    expect(calls[0]!.route).toBeUndefined();
  });

  it("mounts under a root Base Path", async () => {
    const pelen = createPelenServer({
      basePath: "/",
      system: systemFeature({ sampler: fakeSampler() }),
      eval: evalFeature({ engine: fakeEvalEngine().engine }),
    });
    expect((await pelen(new Request(url("/system")))).status).toBe(200);
    expect((await pelen(new Request(url("/eval/datasets")))).status).toBe(200);
  });
});

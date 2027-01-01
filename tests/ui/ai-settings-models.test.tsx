import { createRoot } from "solid-js";
import { describe, expect, it, vi } from "vitest";
import type { AiProviderModels, AiSettingsClient, AiSettingsSnapshot } from "../../src/chat/index.js";
import { createAiSettings, type CreateAiSettingsOptions } from "../../src/ui/ai/create-ai-settings.js";
import { capabilityCatalog, keepOrder, managedModels, routeKey } from "../../src/ui/ai/merge-models.js";
import { chatState, defaultsSnapshot as managed, fakeSettingsClient, withCapability, withSavedLadder } from "./fixtures/ai-settings.js";
import { deferred } from "../helpers/async.js";

const mini = { provider: "openai", model: "gpt-mini" };
const withDisabled = (disabled: { provider: string; model: string }[]): AiSettingsSnapshot => ({
  ...withCapability(managed, "chat", {
    catalog: chatState.catalog.filter((row) => !disabled.some((item) => routeKey(item) === routeKey(row))),
  }),
  models: { ...managed.models, disabled },
});
const inventory = (provider: string, ...ids: string[]): AiProviderModels => ({
  capability: "chat", provider, issues: [], checkedAt: "2026-12-23T10:00:00.000Z",
  models: ids.map((model) => ({ provider, model, capabilities: [], source: "live" })),
});
function setup(overrides: Partial<AiSettingsClient> = {}) {
  const client = fakeSettingsClient(managed, overrides);
  return { client, settings: createRoot(() => createAiSettings({ client })) };
}
const chat = (settings: { snapshot(): AiSettingsSnapshot | undefined }) => settings.snapshot()!.capabilities.chat!;

describe("model helpers", () => {
  it("adds discovered models after the catalog and hides Disabled Models", () => {
    const rows = capabilityCatalog(chatState, managed.updatedAt, (provider) => (
      provider === "openai" ? { result: inventory("openai", "gpt-x", "gpt-off", "gpt-new") } : {}
    ), [{ provider: "openai", model: "gpt-off" }]);
    expect(rows.map((row) => [row.model, row.source])).toEqual([
      ["claude-x", undefined], ["claude-sonnet", undefined], ["gpt-x", "live"],
      ["gpt-mini", undefined], ["deepseek-v4", undefined], ["gpt-new", "live"],
    ]);
  });

  it("manages discovered, listed, disabled and used chat models of one provider", () => {
    const rows = managedModels("openai", chatState.catalog, {
      editable: true,
      disabled: [{ provider: "openai", model: "gpt-off" }],
      inUse: [
        { provider: "openai", model: "gpt-old", capability: "chat" },
        { provider: "openai", model: "embed", capability: "embedding" },
      ],
    }, inventory("openai", "gpt-new"));
    expect(rows.map((row) => [row.model, row.source])).toEqual([
      ["gpt-new", "live"], ["gpt-x", "catalog"], ["gpt-mini", "catalog"], ["gpt-off", "saved"], ["gpt-old", "saved"],
    ]);
  });

  it("keeps known rows in place when a provider answers late", () => {
    const [a, b, c] = ["a", "b", "c"].map((model) => ({ provider: "p", model }));
    expect(keepOrder([routeKey(a!), routeKey(c!)], [a!, b!, c!])).toEqual([a, c, b]);
  });
});

describe("controller.models", () => {
  it("loads each provider once and keeps results when a refresh fails", async () => {
    const { settings, client } = setup({
      models: async ({ provider, refresh }) => {
        if (refresh) throw new Error("down");
        return inventory(provider, "one");
      },
    });
    settings.models.ensure(["openai", "anthropic"]);
    settings.models.ensure(["openai"]);
    expect(settings.models.entry("openai").loading).toBe(true);
    await vi.waitFor(() => expect(settings.models.entry("openai").result?.models).toHaveLength(1));
    expect(client.models.mock.calls.map(([query]) => query)).toEqual([
      { capability: "chat", provider: "openai" }, { capability: "chat", provider: "anthropic" },
    ]);
    await settings.models.refresh("openai");
    expect(settings.models.entry("openai")).toMatchObject({ failed: true, refreshing: false });
    expect(settings.models.entry("openai").result?.models).toHaveLength(1);
  });

  it("applies a change optimistically and commits the server snapshot", async () => {
    const response = deferred<AiSettingsSnapshot>();
    const { settings } = setup({ setModelEnabled: () => response.promise });
    await settings.refresh();
    const done = settings.models.setEnabled({ ...mini, enabled: false });
    expect(settings.models.pending(mini)).toBe(true);
    expect(settings.snapshot()?.models.disabled).toEqual([mini]);
    expect(chat(settings).catalog.some((row) => row.model === "gpt-mini")).toBe(false);
    response.resolve(withDisabled([mini]));
    expect(await done).toBe(true);
    expect(settings.models.pending(mini)).toBe(false);
    expect(settings.snapshot()).toEqual(withDisabled([mini]));
  });

  it("sends model changes and ladder saves one at a time in call order", async () => {
    const first = deferred<AiSettingsSnapshot>();
    const order: string[] = [];
    const routes = [{ provider: "openai", model: "gpt-x" }];
    const { settings } = setup({
      setModelEnabled: async ({ enabled }) => {
        order.push(enabled ? "enable" : "disable");
        return enabled ? managed : first.promise;
      },
      saveLadder: async () => {
        order.push("ladder");
        return withSavedLadder(withDisabled([mini]), "chat", routes);
      },
    });
    await settings.refresh();
    const writes = [
      settings.models.setEnabled({ ...mini, enabled: false }),
      settings.client.saveLadder({ capability: "chat", expectedRevision: "r1", routes }),
      settings.models.setEnabled({ ...mini, enabled: true }),
    ];
    await vi.waitFor(() => expect(order).toEqual(["disable"]));
    // The latest click decides what the user sees.
    expect(settings.snapshot()?.models.disabled).toEqual([]);
    first.resolve(withDisabled([mini]));
    await writes[1];
    expect(chat(settings).ladder?.saved).toEqual(routes);
    expect(settings.snapshot()?.models.disabled).toEqual([]);
    await Promise.all(writes);
    expect(order).toEqual(["disable", "ladder", "enable"]);
    expect(settings.snapshot()).toEqual(managed);
  });

  it("keeps sending after a failed write", async () => {
    const { settings } = setup({ saveLadder: () => Promise.reject(Object.assign(new Error("x"), { status: 409 })) });
    await settings.refresh();
    const failed = expect(settings.client.saveLadder({ capability: "chat", expectedRevision: "old", routes: null }))
      .rejects.toMatchObject({ status: 409 });
    expect(await settings.models.setEnabled({ ...mini, enabled: false })).toBe(true);
    await failed;
    expect(settings.error()).toBe(false);
  });

  it.each([
    [Object.assign(new Error("x"), { status: 409 }), "This model is in use. Change the active route first."],
    [Object.assign(new Error("x"), { data: { code: "CONFLICT" } }), "This model is in use. Change the active route first."],
    [new Error("raw sk-SECRET"), "Could not update this model. Try again."],
  ])("reverts a failed change, explains it and reloads once", async (error, message) => {
    const { settings, client } = setup({ setModelEnabled: async () => { throw error; } });
    await settings.refresh();
    expect(await settings.models.setEnabled({ ...mini, enabled: false })).toBe(false);
    expect(settings.snapshot()?.models.disabled).toEqual([]);
    expect(settings.models.error("openai")).toBe(message);
    await vi.waitFor(() => expect(client.get).toHaveBeenCalledTimes(2));
    expect(settings.error()).toBe(false);
  });

  it("uses the derived HTTP endpoint and clears the cache when the endpoint changes", async () => {
    const calls: string[] = [];
    const options = {
      endpoint: "/one/ai/settings",
      fetch: (async (input: RequestInfo | URL, init?: RequestInit) => {
        calls.push(`${init?.method} ${String(input)}`);
        return Response.json(String(input).includes("/models") ? inventory("openai", "gpt-new") : managed);
      }) as typeof fetch,
    };
    const settings = createRoot(() => createAiSettings(options as CreateAiSettingsOptions));
    settings.models.ensure(["openai"]);
    await vi.waitFor(() => expect(settings.models.entry("openai").result).toBeDefined());
    options.endpoint = "/two/ai/settings";
    await settings.refresh();
    expect(settings.models.entry("openai").result).toBeUndefined();
    expect(calls).toEqual(["GET /one/ai/settings/models?capability=chat&provider=openai", "GET /two/ai/settings"]);
  });
});

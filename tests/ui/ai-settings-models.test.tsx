import { createRoot } from "solid-js";
import { describe, expect, it, vi } from "vitest";
import type {
  AiModelsClient, AiProviderModels, AiSettingsClient, AiSettingsSnapshot,
} from "../../src/chat/index.js";
import { createAiSettings, type CreateAiSettingsOptions } from "../../src/ui/ai/create-ai-settings.js";
import { keepOrder, routeKey, selectableModels } from "../../src/ui/ai/merge-models.js";
import { isAiSettingsSnapshot } from "../../src/ui/ai/validate-snapshot.js";
import { defaultsSnapshot } from "./fixtures/ai-settings.js";

const mini = { provider: "openai", model: "gpt-mini" };
const managed: AiSettingsSnapshot = {
  ...defaultsSnapshot,
  modelSettings: {
    editable: true, disabled: [], inUse: [{ provider: "anthropic", model: "claude-x", usedBy: "ladder" }],
  },
};
const withDisabled = (disabled: { provider: string; model: string }[]): AiSettingsSnapshot => ({
  ...managed,
  catalog: managed.catalog.filter((row) => !disabled.some((item) => routeKey(item) === routeKey(row))),
  modelSettings: { ...managed.modelSettings!, disabled },
});
const inventory = (provider: string, ...ids: string[]): AiProviderModels => ({
  provider, issues: [], checkedAt: "2026-12-23T10:00:00.000Z",
  models: ids.map((model) => ({ provider, model, capabilities: [], source: "live" })),
});
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}
function setup(models: Partial<AiModelsClient> = {}, client: Partial<AiSettingsClient> = {}) {
  const get = vi.fn(async () => managed);
  const settings = createRoot(() => createAiSettings({
    client: {
      get, save: async () => managed, reset: async () => managed,
      models: {
        list: async (provider) => inventory(provider),
        refresh: async (provider) => inventory(provider),
        setEnabled: async () => managed,
        ...models,
      },
      ...client,
    },
  }));
  return { settings, get };
}

describe("model helpers", () => {
  it("merges discovery after the catalog, annotates sources and hides Disabled Models", () => {
    const rows = selectableModels(withDisabled([mini]), (provider) => ({
      loading: false, refreshing: false, failed: false,
      ...(provider === "openai" ? { result: inventory("openai", "gpt-x", "gpt-mini", "gpt-new") } : {}),
    }));
    expect(rows.map((row) => [row.model, row.source])).toEqual([
      ["claude-x", undefined], ["claude-sonnet", undefined], ["gpt-x", "live"],
      ["deepseek-v4", undefined], ["gpt-new", "live"],
    ]);
  });

  it("keeps known rows in place when a provider answers late", () => {
    const [a, b, c] = ["a", "b", "c"].map((model) => ({ provider: "p", model }));
    expect(keepOrder([routeKey(a!), routeKey(c!)], [a!, b!, c!])).toEqual([a, c, b]);
  });

  it.each([
    { editable: "yes", disabled: [], inUse: [] },
    { editable: true, disabled: [{ provider: "openai" }], inUse: [] },
    { editable: true, disabled: [], inUse: [{ ...mini, usedBy: "chat" }] },
  ])("rejects malformed modelSettings %j", (modelSettings) => {
    expect(isAiSettingsSnapshot({ ...managed, modelSettings })).toBe(false);
    expect(isAiSettingsSnapshot(managed)).toBe(true);
  });
});

describe("controller.models", () => {
  it("is absent when the client has no models transport", () => {
    expect(setup({}, { models: undefined }).settings.models).toBeUndefined();
  });

  it("loads each provider once and keeps results when a refresh fails", async () => {
    const list = vi.fn(async (provider: string) => inventory(provider, "one"));
    const refresh = vi.fn(async (): Promise<AiProviderModels> => { throw new Error("down"); });
    const { settings } = setup({ list, refresh });
    settings.models!.ensure(["openai", "anthropic"]);
    settings.models!.ensure(["openai"]);
    expect(settings.models!.entry("openai").loading).toBe(true);
    await vi.waitFor(() => expect(settings.models!.entry("openai").result?.models).toHaveLength(1));
    expect(list).toHaveBeenCalledTimes(2);
    await settings.models!.refresh("openai");
    expect(settings.models!.entry("openai")).toMatchObject({ failed: true, refreshing: false });
    expect(settings.models!.entry("openai").result?.models).toHaveLength(1);
  });

  it("applies a change optimistically and commits the server snapshot", async () => {
    const response = deferred<AiSettingsSnapshot>();
    const { settings } = setup({ setEnabled: () => response.promise });
    await settings.refresh();
    const done = settings.models!.setEnabled({ ...mini, enabled: false });
    expect(settings.models!.pending(mini)).toBe(true);
    expect(settings.snapshot()?.modelSettings?.disabled).toEqual([mini]);
    expect(settings.snapshot()?.catalog.some((row) => row.model === "gpt-mini")).toBe(false);
    expect(settings.snapshot()?.quickPicks.some((row) => row.model === "gpt-mini")).toBe(false);
    response.resolve(withDisabled([mini]));
    expect(await done).toBe(true);
    expect(settings.models!.pending(mini)).toBe(false);
    expect(settings.snapshot()).toEqual(withDisabled([mini]));
  });

  it("sends changes one at a time in click order", async () => {
    const first = deferred<AiSettingsSnapshot>();
    const setEnabled = vi.fn<AiModelsClient["setEnabled"]>()
      .mockReturnValueOnce(first.promise).mockResolvedValueOnce(managed);
    const { settings } = setup({ setEnabled });
    await settings.refresh();
    const a = settings.models!.setEnabled({ ...mini, enabled: false });
    const b = settings.models!.setEnabled({ ...mini, enabled: true });
    await vi.waitFor(() => expect(setEnabled).toHaveBeenCalledTimes(1));
    expect(settings.snapshot()?.modelSettings?.disabled).toEqual([]);
    first.resolve(withDisabled([mini]));
    await Promise.all([a, b]);
    expect(setEnabled.mock.calls.map(([input]) => input.enabled)).toEqual([false, true]);
  });

  it.each([
    [Object.assign(new Error("x"), { status: 409 }), "This model is in use. Change the active route first."],
    [Object.assign(new Error("x"), { data: { code: "CONFLICT" } }), "This model is in use. Change the active route first."],
    [new Error("raw sk-SECRET"), "Could not update this model. Try again."],
  ])("reverts a failed change, explains it and reloads once", async (error, message) => {
    const { settings, get } = setup({ setEnabled: async () => { throw error; } });
    await settings.refresh();
    expect(await settings.models!.setEnabled({ ...mini, enabled: false })).toBe(false);
    expect(settings.snapshot()?.modelSettings?.disabled).toEqual([]);
    expect(settings.models!.error("openai")).toBe(message);
    await vi.waitFor(() => expect(get).toHaveBeenCalledTimes(2));
    expect(settings.error()).toBe(false);
  });

  it("keeps an overlapping override save and reconciles once", async () => {
    const response = deferred<AiSettingsSnapshot>();
    const pinned: AiSettingsSnapshot = {
      ...managed, source: "override",
      override: { provider: "openai", model: "gpt-x" }, effective: { provider: "openai", model: "gpt-x" },
    };
    const { settings, get } = setup({ setEnabled: () => response.promise }, { save: async () => pinned });
    await settings.refresh();
    const done = settings.models!.setEnabled({ ...mini, enabled: false });
    await settings.save({ provider: "openai", model: "gpt-x" });
    response.resolve(withDisabled([mini])); // Built before the override was saved.
    await done;
    expect(settings.snapshot()?.override).toEqual(pinned.override);
    expect(settings.snapshot()?.modelSettings?.disabled).toEqual([mini]);
    await vi.waitFor(() => expect(get).toHaveBeenCalledTimes(2));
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
    settings.models!.ensure(["openai"]);
    await vi.waitFor(() => expect(settings.models!.entry("openai").result).toBeDefined());
    options.endpoint = "/two/ai/settings";
    await settings.refresh();
    expect(settings.models!.entry("openai").result).toBeUndefined();
    expect(calls).toEqual(["GET /one/ai/settings/models?provider=openai", "GET /two/ai/settings"]);
  });
});

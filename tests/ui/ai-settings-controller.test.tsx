import { createRoot, createSignal } from "solid-js";
import { describe, expect, it, vi } from "vitest";
import type { AiProviderModels, AiRoute, AiSettingsClient, AiSettingsSnapshot } from "../../src/chat/index.js";
import { createAiSettings, type CreateAiSettingsOptions } from "../../src/ui/ai/create-ai-settings.js";
import { capabilityCatalog, keepOrder, managedModels, routeKey } from "../../src/ui/ai/merge-models.js";
import { deferred } from "../helpers/async.js";
import {
  chatState,
  defaultsSnapshot,
  fakeSettingsClient,
  savedSnapshot,
  withCapability,
  withSavedLadder,
} from "./fixtures/ai-settings.js";

const ENDPOINT = "/api/ai/settings";
const claude: AiRoute = { provider: "anthropic", model: "claude-x" };
const gpt: AiRoute = { provider: "openai", model: "gpt-x" };
const mini: AiRoute = { provider: "openai", model: "gpt-mini" };
const deepseek: AiRoute = { provider: "opencode-go", model: "deepseek-v4" };
const inventory = (provider: string, ...models: string[]): AiProviderModels => ({
  capability: "chat",
  provider,
  models: models.map((model) => ({ provider, model, capabilities: [], source: "live" })),
  issues: [],
  checkedAt: "2026-12-13T10:00:00.000Z",
});
const httpError = (status: number) => Object.assign(new Error("request failed"), { status });
const disable = (...disabled: AiRoute[]): AiSettingsSnapshot =>
  ({ ...defaultsSnapshot, models: { ...defaultsSnapshot.models, disabled } });
const plain = (steps: readonly AiRoute[]) => steps.map(({ provider, model }) => ({ provider, model }));

/** Loaded settings over a fake client, and their text capability. */
async function setup(snapshot = defaultsSnapshot, overrides: Partial<AiSettingsClient> = {}) {
  const client = fakeSettingsClient(snapshot, overrides);
  const settings = createRoot(() => createAiSettings({ client }));
  await settings.refresh();
  return { client, settings, text: settings.capability("chat") };
}

/** `fetch` whose answers the test gives one by one. */
function manualFetch() {
  const requests: { url: string; method: string; signal?: AbortSignal; answer: (value: unknown) => void }[] = [];
  const fetchImpl: typeof fetch = (input, init) => {
    const response = deferred<Response>();
    requests.push({
      url: String(input),
      method: init?.method ?? "GET",
      signal: init?.signal ?? undefined,
      answer: (value) => response.resolve(Response.json(value)),
    });
    return response.promise;
  };
  return { requests, fetch: fetchImpl };
}

describe("createAiSettings", () => {
  it("sends every operation to its endpoint", async () => {
    const calls: string[] = [];
    const settings = createAiSettings({
      apiBase: "/api",
      fetch: async (input, init) => {
        const body = typeof init?.body === "string" ? ` ${init.body}` : "";
        calls.push(`${init?.method} ${String(input)}${body}`);
        return Response.json(String(input).includes("/models") && init?.method !== "PUT"
          ? inventory("open ai", "gpt-new")
          : savedSnapshot);
      },
    });
    await settings.refresh();
    const text = settings.capability("chat");
    await expect(text.reset()).resolves.toBe("saved");
    text.loadModels("open ai");
    await vi.waitFor(() => expect(text.models("open ai").result?.models).toHaveLength(1));
    await text.refreshModels("open ai");
    await expect(settings.setModelEnabled({ ...mini, enabled: false })).resolves.toBe("saved");
    expect(calls).toEqual([
      `GET ${ENDPOINT}`,
      `PUT ${ENDPOINT}/ladders {"capability":"chat","expectedRevision":"r1+","routes":null}`,
      `GET ${ENDPOINT}/models?capability=chat&provider=open%20ai`,
      `POST ${ENDPOINT}/models {"capability":"chat","provider":"open ai"}`,
      `PUT ${ENDPOINT}/models {"provider":"openai","model":"gpt-mini","enabled":false}`,
    ]);
    expect(settings.snapshot()).toEqual(savedSnapshot);
  });

  it("calls globalThis.fetch with its receiver when no fetch is given", async () => {
    vi.stubGlobal("fetch", function (this: unknown) {
      return this === globalThis
        ? Promise.resolve(Response.json(defaultsSnapshot))
        : Promise.reject(new TypeError("Illegal invocation"));
    });
    try {
      const settings = createAiSettings({ endpoint: ENDPOINT });
      await settings.refresh();
      expect(settings.snapshot()).toEqual(defaultsSnapshot);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it.each([
    ["an HTTP error", async () => new Response("SECRET", { status: 502 })],
    ["invalid JSON", async () => new Response("SECRET")],
    ["a malformed payload", async () => Response.json({ secret: "SECRET" })],
    ["null", async () => Response.json(null)],
  ])("keeps the snapshot after %s", async (_name, answer) => {
    const fetchImpl = vi.fn<typeof fetch>(answer).mockResolvedValueOnce(Response.json(defaultsSnapshot));
    const settings = createAiSettings({ endpoint: ENDPOINT, fetch: fetchImpl });
    await settings.refresh();
    const text = settings.capability("chat");
    await expect(text.reset()).resolves.toBe("unavailable");
    await text.refreshModels("openai");
    expect(text.models("openai")).toEqual({ result: undefined, loading: false, refreshing: false, failed: true });
    expect(settings.error()).toBe(false);
    await settings.refresh();
    expect(settings.error()).toBe(true);
    expect(settings.loading()).toBe(false);
    expect(settings.snapshot()).toEqual(defaultsSnapshot);
  });

  it("keeps the newest of two refreshes and drops one that began before a save", async () => {
    const server = manualFetch();
    const settings = createAiSettings({ endpoint: ENDPOINT, fetch: server.fetch });
    const first = settings.refresh();
    const second = settings.refresh();
    expect(server.requests.map(({ signal }) => signal?.aborted)).toEqual([true, false]);
    server.requests[1]!.answer(defaultsSnapshot);
    await second;
    server.requests[0]!.answer(savedSnapshot);
    await first;
    expect(settings.snapshot()).toEqual(defaultsSnapshot);

    const late = settings.refresh();
    const saving = settings.capability("chat").use(mini);
    await vi.waitFor(() => expect(server.requests).toHaveLength(4));
    server.requests[3]!.answer(savedSnapshot);
    await saving;
    expect(settings.loading()).toBe(false);
    server.requests[2]!.answer(defaultsSnapshot);
    await late;
    expect(settings.snapshot()).toEqual(savedSnapshot);
  });

  it("aborts everything and drops snapshot, drafts and models when its target changes", async () => {
    const old = fakeSettingsClient(defaultsSnapshot);
    const next = fakeSettingsClient(savedSnapshot);
    const [client, setClient] = createSignal<AiSettingsClient>(old);
    await createRoot(async (dispose) => {
      const settings = createAiSettings({ get client() { return client(); } } as { client: AiSettingsClient });
      await settings.refresh();
      const text = settings.capability("chat");
      await text.refreshModels("anthropic");
      const answer = deferred<AiSettingsSnapshot>();
      old.saveLadder.mockReturnValueOnce(answer.promise);
      const sent = text.use(mini);
      const queued = text.reset();
      text.add(mini);
      const list = deferred<AiProviderModels>();
      old.models.mockReturnValueOnce(list.promise);
      const discovery = text.refreshModels("openai");
      await vi.waitFor(() => expect(old.saveLadder).toHaveBeenCalledOnce());

      setClient(next);
      expect(settings.snapshot()).toBeUndefined();
      expect(text.available()).toBe(false);
      expect(text.dirty()).toBe(false);
      expect(text.saving()).toBe(false);
      expect(text.models("anthropic").result).toBeUndefined();
      expect(old.saveLadder.mock.calls[0]![1]?.aborted).toBe(true);
      expect(old.models.mock.calls[1]![1]?.aborted).toBe(true);
      await settings.refresh();
      answer.resolve(defaultsSnapshot);
      list.resolve(inventory("openai", "late"));
      await discovery;
      expect(text.models("openai").result).toBeUndefined();
      expect(await sent).toBe("aborted");
      expect(await queued).toBe("aborted");
      expect(old.saveLadder).toHaveBeenCalledOnce();
      expect(text.failure()).toBeUndefined();
      expect(settings.snapshot()).toEqual(savedSnapshot);
      dispose();
    });
  });

  it("aborts on disposal and requests nothing afterwards", async () => {
    const server = manualFetch();
    const { settings, dispose } = createRoot((disposeRoot) => ({
      settings: createAiSettings({ endpoint: ENDPOINT, fetch: server.fetch }),
      dispose: disposeRoot,
    }));
    const text = settings.capability("chat");
    const refreshing = settings.refresh();
    dispose();
    expect(server.requests[0]!.signal?.aborted).toBe(true);
    server.requests[0]!.answer(defaultsSnapshot);
    await refreshing;
    await settings.refresh();
    await expect(text.use(mini)).resolves.toBe("unavailable");
    await text.refreshModels("openai");
    await expect(settings.setModelEnabled({ ...mini, enabled: false })).resolves.toBe("unavailable");
    expect(server.requests).toHaveLength(1);
    expect(settings.snapshot()).toBeUndefined();
    expect(settings.error()).toBe(false);
  });
});

describe("capability models", () => {
  it("loads each provider once, keeps results when a refresh fails and separates capabilities", async () => {
    const { client, settings, text } = await setup(withCapability(defaultsSnapshot, "embedding", {}), {
      models: async ({ capability, provider, refresh }) => {
        if (refresh) throw new Error("down");
        return { ...inventory(provider, "one"), capability };
      },
    });
    text.loadModels("openai");
    text.loadModels("openai");
    settings.capability("embedding").loadModels("openai");
    expect(text.models("openai").loading).toBe(true);
    await vi.waitFor(() => expect(text.models("openai").result?.models).toHaveLength(1));
    expect(client.models.mock.calls.map(([query]) => query)).toEqual([
      { capability: "chat", provider: "openai" }, { capability: "embedding", provider: "openai" },
    ]);
    await text.refreshModels("openai");
    expect(text.models("openai")).toMatchObject({ failed: true, refreshing: false });
    expect(text.models("openai").result?.models).toHaveLength(1);
  });

  it("lets a refresh replace a running first lookup", async () => {
    const slow = deferred<AiProviderModels>();
    const { client, text } = await setup(defaultsSnapshot, {
      models: async ({ refresh }) => (refresh ? inventory("openai", "fresh") : slow.promise),
    });
    text.loadModels("openai");
    await text.refreshModels("openai");
    expect(client.models.mock.calls[0]![1]?.aborted).toBe(true);
    slow.resolve(inventory("openai", "old"));
    await slow.promise;
    expect(text.models("openai").result?.models.map(({ model }) => model)).toEqual(["fresh"]);
  });

  it("adds discovered models to the catalog, except Disabled Models", async () => {
    const { text } = await setup(disable({ provider: "openai", model: "gpt-hidden" }), {
      models: async ({ provider }) => inventory(provider, "gpt-new", "gpt-hidden"),
    });
    await text.refreshModels("openai");
    expect(text.catalog().map(({ model }) => model)).toEqual([...chatState.catalog.map(({ model }) => model), "gpt-new"]);
  });

  it("manages discovered, listed, disabled and used text models of one provider", () => {
    const settings = {
      editable: true,
      disabled: [{ provider: "openai", model: "gone" }, { provider: "anthropic", model: "elsewhere" }],
      inUse: [{ ...gpt, capability: "chat" as const }, { provider: "openai", model: "whisper", capability: "transcription" as const }],
    };
    expect(managedModels("openai", [{ ...mini, capabilities: [] }], settings, inventory("openai", "gpt-new"))
      .map(({ model, source }) => [model, source])).toEqual([
      ["gpt-new", "live"], ["gpt-mini", "catalog"], ["gone", "saved"], ["gpt-x", "saved"],
    ]);
  });

  it("keeps known rows in place when a provider answers late", () => {
    expect(keepOrder([routeKey(gpt), routeKey(claude)], [mini, claude, gpt])).toEqual([gpt, claude, mini]);
  });

  it("prefers the newer description of a model", () => {
    const state = { ...chatState, catalog: [{ ...gpt, capabilities: [], loaded: false }] };
    const result = (checkedAt: string) => ({
      result: { ...inventory("openai"), checkedAt, models: [{ ...gpt, capabilities: [], loaded: true, source: "live" as const }] },
    });
    const loaded = (checkedAt: string) =>
      capabilityCatalog(state, "2026-12-06T20:00:00.000Z", (id) => (id === "openai" ? result(checkedAt) : {}), [])[0]?.loaded;
    expect(loaded("2026-12-06T21:00:00.000Z")).toBe(true);
    expect(loaded("2026-12-06T19:00:00.000Z")).toBe(false);
  });
});

describe("setModelEnabled", () => {
  it("shows a change before the server confirms it", async () => {
    const response = deferred<AiSettingsSnapshot>();
    const { settings, text } = await setup(defaultsSnapshot, { setModelEnabled: () => response.promise });
    const done = settings.setModelEnabled({ ...mini, enabled: false });
    expect(settings.snapshot()?.models.disabled).toEqual([mini]);
    expect(text.catalog().some(({ model }) => model === "gpt-mini")).toBe(false);
    response.resolve(disable(mini));
    expect(await done).toBe("saved");
    expect(settings.snapshot()).toEqual(disable(mini));
  });

  it("sends model changes and ladder saves one at a time in call order", async () => {
    const first = deferred<AiSettingsSnapshot>();
    const last = deferred<AiSettingsSnapshot>();
    const order: string[] = [];
    const { settings, text } = await setup(defaultsSnapshot, {
      setModelEnabled: async ({ enabled }) => {
        order.push(enabled ? "enable" : "disable");
        return enabled ? last.promise : first.promise;
      },
      saveLadder: async () => {
        order.push("ladder");
        return withSavedLadder(disable(mini), "chat", [gpt]);
      },
    });
    const writes = [
      settings.setModelEnabled({ ...mini, enabled: false }),
      text.use(gpt),
      settings.setModelEnabled({ ...mini, enabled: true }),
    ];
    await vi.waitFor(() => expect(order).toEqual(["disable"]));
    // The latest click decides what the user sees.
    expect(settings.snapshot()?.models.disabled).toEqual([]);
    first.resolve(disable(mini));
    await writes[1];
    expect(text.state()?.ladder?.saved).toEqual([gpt]);
    expect(settings.snapshot()?.models.disabled).toEqual([]);
    last.resolve(defaultsSnapshot);
    await Promise.all(writes);
    expect(order).toEqual(["disable", "ladder", "enable"]);
    expect(settings.snapshot()).toEqual(defaultsSnapshot);
  });

  it.each([
    [httpError(409), "in_use"],
    [Object.assign(new Error("x"), { data: { code: "CONFLICT" } }), "in_use"],
    [new Error("raw sk-SECRET"), "unavailable"],
  ])("reverts a failed change and reloads once", async (error, result) => {
    const { client, settings } = await setup(defaultsSnapshot, { setModelEnabled: async () => { throw error; } });
    expect(await settings.setModelEnabled({ ...mini, enabled: false })).toBe(result);
    expect(settings.snapshot()?.models.disabled).toEqual([]);
    await vi.waitFor(() => expect(client.get).toHaveBeenCalledTimes(2));
    expect(settings.error()).toBe(false);
  });

  it("is aborted when the target changes", async () => {
    const answer = deferred<AiSettingsSnapshot>();
    const old = fakeSettingsClient(defaultsSnapshot, { setModelEnabled: () => answer.promise });
    const [client, setClient] = createSignal<AiSettingsClient>(old);
    await createRoot(async (dispose) => {
      const settings = createAiSettings({ get client() { return client(); } } as { client: AiSettingsClient });
      await settings.refresh();
      const toggling = settings.setModelEnabled({ ...mini, enabled: false });
      await vi.waitFor(() => expect(old.setModelEnabled).toHaveBeenCalledOnce());
      setClient(fakeSettingsClient(savedSnapshot));
      answer.resolve(disable(mini));
      expect(await toggling).toBe("aborted");
      dispose();
    });
  });

  it("changes nothing when the server does not let users change models", async () => {
    const { client, settings } = await setup({ ...defaultsSnapshot, models: { editable: false, disabled: [], inUse: [] } });
    expect(await settings.setModelEnabled({ ...mini, enabled: false })).toBe("unavailable");
    expect(client.setModelEnabled).not.toHaveBeenCalled();
  });
});

describe("capability ladder", () => {
  it("returns the same controller for a capability, which outlives the scope that asked first", async () => {
    const { settings } = await setup();
    const inner = createRoot((dispose) => {
      const controller = settings.capability("chat");
      dispose();
      return controller;
    });
    inner.add(mini);
    expect(settings.capability("chat")).toBe(inner);
    expect(plain(settings.capability("chat").steps())).toEqual([claude, gpt, deepseek, mini]);
    await settings.refresh();
    expect(inner.dirty()).toBe(true);
  });

  it("edits the draft and is clean again when nothing differs", async () => {
    const { client, text } = await setup();
    const [first, second, third] = text.steps().map(({ id }) => id) as [string, string, string];
    text.move(first, 2);
    expect(plain(text.steps())).toEqual([gpt, deepseek, claude]);
    text.replace(second, mini);
    text.remove(third);
    expect(text.steps().map(({ id, model }) => [id, model])).toEqual([[second, "gpt-mini"], [first, "claude-x"]]);
    expect(text.dirty()).toBe(true);

    // A model is a step only once, positions are clamped and the last step stays.
    text.add(claude);
    text.replace(second, claude);
    expect(text.steps()).toHaveLength(2);
    text.move(second, 99);
    expect(plain(text.steps())).toEqual([claude, mini]);
    text.remove(first);
    text.remove(second);
    expect(plain(text.steps())).toEqual([mini]);

    text.discard();
    expect(text.dirty()).toBe(false);
    text.move(text.steps()[0]!.id, 1);
    text.move(text.steps()[1]!.id, 0);
    expect(text.dirty()).toBe(false);
    expect(client.saveLadder).not.toHaveBeenCalled();
  });

  it("saves and resets the draft", async () => {
    const { client, text } = await setup();
    expect(await text.save()).toBe("saved");
    expect(client.saveLadder).not.toHaveBeenCalled();

    text.remove(text.steps()[0]!.id);
    const saving = text.save();
    await vi.waitFor(() => expect(text.saving()).toBe(true));
    expect(await saving).toBe("saved");
    expect(client.saveLadder.mock.calls[0]![0]).toEqual({ capability: "chat", expectedRevision: "r1", routes: [gpt, deepseek] });
    expect([text.dirty(), text.saving(), text.stale()]).toEqual([false, false, false]);

    text.add(mini);
    expect(await text.reset()).toBe("saved");
    expect(client.saveLadder.mock.calls[1]![0]).toEqual({ capability: "chat", expectedRevision: "r1+", routes: null });
    expect(text.dirty()).toBe(false);
    expect(plain(text.steps())).toEqual([claude, gpt, deepseek]);
  });

  it("uses a model at once, or changes the draft while there is one", async () => {
    const { client, text } = await setup();
    // Not a step yet: it replaces the first one, so that trying models does not grow the ladder.
    expect(await text.use(mini)).toBe("saved");
    expect(plain(text.steps())).toEqual([mini, gpt, deepseek]);
    // A known step moves, so none is lost.
    expect(await text.use(deepseek)).toBe("saved");
    expect(plain(text.steps())).toEqual([deepseek, mini, gpt]);
    expect(await text.use(deepseek)).toBe("saved");
    expect(client.saveLadder).toHaveBeenCalledTimes(2);

    text.remove(text.steps()[2]!.id);
    expect(await text.use(claude)).toBe("drafted");
    expect(plain(text.steps())).toEqual([claude, mini]);
    expect(client.saveLadder).toHaveBeenCalledTimes(2);
    expect(await text.save()).toBe("saved");
    expect(text.state()?.ladder?.saved).toEqual([claude, mini]);
  });

  it("applies quick choices one after the other", async () => {
    const { client, text } = await setup();
    expect(await Promise.all([text.use(mini), text.use(deepseek)])).toEqual(["saved", "saved"]);
    expect(client.saveLadder.mock.calls.map(([input]) => [input.expectedRevision, input.routes])).toEqual([
      ["r1", [mini, gpt, deepseek]],
      ["r1+", [deepseek, mini, gpt]],
    ]);
  });

  it("keeps edits that were made while a save was running", async () => {
    const answer = deferred<AiSettingsSnapshot>();
    const { client, text } = await setup(defaultsSnapshot, { saveLadder: () => answer.promise });
    text.remove(text.steps()[2]!.id);
    const saving = text.save();
    await vi.waitFor(() => expect(client.saveLadder).toHaveBeenCalledOnce());
    text.add(mini);
    answer.resolve(withSavedLadder(defaultsSnapshot, "chat", [claude, gpt]));
    expect(await saving).toBe("saved");
    expect(plain(text.steps())).toEqual([claude, gpt, mini]);
    expect(text.dirty()).toBe(true);
    expect(text.stale()).toBe(false);
  });

  it("keeps an edit that undoes a change while its save is running", async () => {
    const answer = deferred<AiSettingsSnapshot>();
    const get = vi.fn(async () => defaultsSnapshot);
    const { client, settings, text } = await setup(defaultsSnapshot, { get, saveLadder: () => answer.promise });
    text.move(text.steps()[1]!.id, 0);
    const saving = text.save();
    await vi.waitFor(() => expect(client.saveLadder).toHaveBeenCalledOnce());
    text.move(text.steps()[1]!.id, 0);
    // A refresh that still shows the old ladder does not drop the edit either.
    await settings.refresh();
    answer.resolve(withSavedLadder(defaultsSnapshot, "chat", [gpt, claude, deepseek]));
    expect(await saving).toBe("saved");
    expect(plain(text.steps())).toEqual([claude, gpt, deepseek]);
    expect([text.dirty(), text.stale()]).toEqual([true, false]);
  });

  it("does not take its own write for a change by somebody else", async () => {
    const saved = deferred<AiSettingsSnapshot>();
    const wasReset = deferred<AiSettingsSnapshot>();
    const saveLadder = vi.fn<AiSettingsClient["saveLadder"]>(() => wasReset.promise)
      .mockImplementationOnce(() => saved.promise);
    let server = defaultsSnapshot;
    const { settings, text } = await setup(defaultsSnapshot, { get: async () => server, saveLadder });

    text.move(text.steps()[1]!.id, 0);
    const saving = text.save();
    await vi.waitFor(() => expect(saveLadder).toHaveBeenCalledOnce());
    // The server saved the ladder, and a refresh shows that before the save is answered.
    server = withSavedLadder(server, "chat", [gpt, claude, deepseek]);
    await settings.refresh();
    expect(text.stale()).toBe(false);
    text.add(mini);
    expect(text.stale()).toBe(false);
    saved.resolve(server);
    expect(await saving).toBe("saved");
    expect([text.dirty(), text.stale()]).toEqual([true, false]);

    const resetting = text.reset();
    await vi.waitFor(() => expect(saveLadder).toHaveBeenCalledTimes(2));
    server = withSavedLadder(server, "chat", null);
    await settings.refresh();
    expect(text.stale()).toBe(false);
    wasReset.resolve(server);
    expect(await resetting).toBe("saved");
    expect([text.dirty(), text.stale()]).toEqual([false, false]);
  });

  it("is clean when the save of a change that was undone fails", async () => {
    const answer = deferred<AiSettingsSnapshot>();
    const { client, text } = await setup(defaultsSnapshot, { saveLadder: () => answer.promise });
    text.move(text.steps()[1]!.id, 0);
    const saving = text.save();
    await vi.waitFor(() => expect(client.saveLadder).toHaveBeenCalledOnce());
    text.move(text.steps()[1]!.id, 0);
    answer.reject(httpError(503));
    expect(await saving).toBe("unavailable");
    expect([text.dirty(), text.failure()]).toEqual([false, undefined]);
  });

  it("asks about edits that were made while a reset was running", async () => {
    const answer = deferred<AiSettingsSnapshot>();
    const { client, text } = await setup(savedSnapshot, { saveLadder: () => answer.promise });
    const resetting = text.reset();
    await vi.waitFor(() => expect(client.saveLadder).toHaveBeenCalledOnce());
    text.add(mini);
    answer.resolve(withSavedLadder(savedSnapshot, "chat", null));
    expect(await resetting).toBe("saved");
    expect(plain(text.steps())).toEqual([gpt, claude, mini]);
    expect([text.dirty(), text.stale()]).toEqual([true, true]);
  });

  it("asks about edits that were made while a choice was being saved", async () => {
    const answer = deferred<AiSettingsSnapshot>();
    const { client, text } = await setup(defaultsSnapshot, { saveLadder: () => answer.promise });
    const choosing = text.use(mini);
    await vi.waitFor(() => expect(client.saveLadder).toHaveBeenCalledOnce());
    text.remove(text.steps()[2]!.id);
    answer.resolve(withSavedLadder(defaultsSnapshot, "chat", [mini, gpt, deepseek]));
    expect(await choosing).toBe("saved");
    expect(plain(text.steps())).toEqual([claude, gpt]);
    expect([text.dirty(), text.stale()]).toEqual([true, true]);
    expect(text.state()?.ladder?.saved).toEqual([mini, gpt, deepseek]);
  });

  it("does not report a draft when a choice leads back to the saved ladder", async () => {
    const { client, text } = await setup();
    text.move(text.steps()[1]!.id, 0);
    expect(await text.use(claude)).toBe("saved");
    expect(text.dirty()).toBe(false);
    expect(client.saveLadder).not.toHaveBeenCalled();
  });

  it("shows no conflict when somebody else saved the same ladder", async () => {
    let server = defaultsSnapshot;
    const { text } = await setup(defaultsSnapshot, {
      get: async () => server,
      saveLadder: async () => { throw httpError(409); },
    });
    text.add(mini);
    server = withSavedLadder(server, "chat", [claude, gpt, deepseek, mini]);
    await text.save();
    expect([text.dirty(), text.stale(), text.failure()]).toEqual([false, false, undefined]);
  });

  it("keeps the draft after a conflict until the user overwrites or drops it", async () => {
    let server = defaultsSnapshot;
    const { client, text } = await setup(defaultsSnapshot, {
      get: async () => server,
      saveLadder: async ({ expectedRevision, routes }) => {
        if (expectedRevision !== server.capabilities.chat!.ladder!.revision) throw httpError(409);
        return (server = withSavedLadder(server, "chat", routes));
      },
    });
    text.add(mini);
    server = withSavedLadder(server, "chat", [deepseek]);
    expect(await text.save()).toBe("conflict");
    expect(text.failure()).toBe("conflict");
    expect(text.stale()).toBe(true);
    expect(text.state()?.ladder?.saved).toEqual([deepseek]);
    expect(plain(text.steps())).toEqual([claude, gpt, deepseek, mini]);

    expect(await text.save({ overwrite: true })).toBe("saved");
    expect(text.state()?.ladder?.saved).toEqual([claude, gpt, deepseek, mini]);
    expect([text.dirty(), text.stale(), text.failure()]).toEqual([false, false, undefined]);

    text.remove(text.steps()[0]!.id);
    server = withSavedLadder(server, "chat", [gpt]);
    expect(await text.save()).toBe("conflict");
    text.discard();
    expect(plain(text.steps())).toEqual([gpt]);
    expect(text.failure()).toBeUndefined();
    expect(client.saveLadder).toHaveBeenCalledTimes(3);
  });

  it("notices a newer ladder before the user saves", async () => {
    let server = defaultsSnapshot;
    const { settings, text } = await setup(defaultsSnapshot, { get: async () => server });
    text.remove(text.steps()[2]!.id);
    server = withSavedLadder(server, "chat", [deepseek]);
    await settings.refresh();
    expect(text.stale()).toBe(true);
    // Somebody saved exactly what the draft holds.
    server = withSavedLadder(server, "chat", [claude, gpt]);
    await settings.refresh();
    expect([text.dirty(), text.stale()]).toEqual([false, false]);
  });

  it("does not turn a failed choice into a draft", async () => {
    let server = defaultsSnapshot;
    const { text } = await setup(defaultsSnapshot, { get: async () => server, saveLadder: async () => { throw httpError(409); } });
    server = withSavedLadder(server, "chat", [deepseek]);
    expect(await text.use(mini)).toBe("conflict");
    expect([text.dirty(), text.failure()]).toEqual([false, undefined]);
    expect(plain(text.steps())).toEqual([deepseek]);
  });

  it.each([
    [httpError(400), "invalid"],
    [Object.assign(new Error("x"), { data: { code: "BAD_REQUEST" } }), "invalid"],
    [httpError(503), "unavailable"],
    [new TypeError("network"), "unavailable"],
  ])("keeps the draft after a failed save and clears the reason with the next edit", async (error, result) => {
    const { text } = await setup(defaultsSnapshot, { saveLadder: async () => { throw error; } });
    text.add(mini);
    expect(await text.save()).toBe(result);
    expect(text.failure()).toBe(result);
    expect(text.steps()).toHaveLength(4);
    text.remove(text.steps()[0]!.id);
    expect(text.failure()).toBeUndefined();
  });

  it("starts from an invalid saved ladder but picks on top of the one in use", async () => {
    const legacy = { provider: "legacy", model: "old" };
    const invalid = withCapability(defaultsSnapshot, "chat", {
      ladder: { ...chatState.ladder!, saved: [legacy, gpt], invalid: true },
    });
    const { client, text } = await setup(invalid);
    expect(plain(text.steps())).toEqual([legacy, gpt]);
    // The model already answers, but only a save replaces the invalid ladder.
    expect(await text.use(claude)).toBe("saved");
    expect(client.saveLadder.mock.calls[0]![0].routes).toEqual([claude, gpt, deepseek]);
  });

  it("cannot be edited without a readable ladder", async () => {
    const { client, text } = await setup(withCapability(defaultsSnapshot, "chat", { editable: false, ladder: undefined }));
    expect([text.available(), text.editable()]).toEqual([true, false]);
    expect(plain(text.steps())).toEqual([claude, gpt, deepseek]);
    text.add(mini);
    expect(text.dirty()).toBe(false);
    expect(await Promise.all([text.use(mini), text.save(), text.reset()])).toEqual(["unavailable", "unavailable", "unavailable"]);
    expect(client.saveLadder).not.toHaveBeenCalled();
  });
});

describe("embedding ladder", () => {
  const qwen = { provider: "lmstudio", model: "qwen-embed" };
  const nomic = { provider: "lmstudio", model: "nomic-embed" };

  it("sends nothing until a new Embedding Space is confirmed", async () => {
    const { client, settings } = await setup(withCapability(defaultsSnapshot, "embedding", {}));
    const embedding = settings.capability("embedding");
    expect(await embedding.use(nomic)).toBe("reindex_required");
    expect(client.saveLadder).not.toHaveBeenCalled();
    expect(await embedding.use(nomic, { confirmReindex: true })).toBe("saved");
    expect(client.saveLadder.mock.calls[0]![0].routes).toEqual([nomic]);

    expect(await embedding.reset()).toBe("reindex_required");
    expect(await embedding.reset({ confirmReindex: true })).toBe("saved");

    embedding.replace(embedding.steps()[0]!.id, nomic);
    expect(await embedding.save()).toBe("reindex_required");
    expect(embedding.dirty()).toBe(true);
    expect(await embedding.save({ confirmReindex: true })).toBe("saved");
    expect(plain(embedding.steps())).toEqual([nomic]);
    expect(await embedding.use(qwen)).toBe("reindex_required");
  });
});

describe("target", () => {
  it("reads a changed endpoint with the next request and drops discovered models", async () => {
    const calls: string[] = [];
    const options = {
      endpoint: "/one/ai/settings",
      fetch: (async (input: RequestInfo | URL, init?: RequestInit) => {
        calls.push(`${init?.method} ${String(input)}`);
        return Response.json(String(input).includes("/models") ? inventory("openai", "gpt-new") : defaultsSnapshot);
      }) as typeof fetch,
    };
    const settings = createRoot(() => createAiSettings(options as CreateAiSettingsOptions));
    const text = settings.capability("chat");
    await text.refreshModels("openai");
    options.endpoint = "/two/ai/settings";
    await settings.refresh();
    expect(text.models("openai").result).toBeUndefined();
    expect(calls).toEqual(["POST /one/ai/settings/models", "GET /two/ai/settings"]);
  });
});

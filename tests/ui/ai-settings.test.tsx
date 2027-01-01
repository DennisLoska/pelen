import { render, screen, waitFor, within } from "@solidjs/testing-library";
import { userEvent } from "@testing-library/user-event";
import { createRoot, createSignal } from "solid-js";
import { axe } from "vitest-axe";
import { describe, expect, it, vi } from "vitest";
import type { AiProviderModels, AiSettingsClient, AiSettingsSnapshot } from "../../src/chat/index.js";
import { AiSettingsPanel } from "../../src/ui/ai/ai-settings-panel.js";
import { createAiSettings } from "../../src/ui/ai/create-ai-settings.js";
import { ModelPicker } from "../../src/ui/ai/model-picker.js";
import { formatCooldownTime, ProviderStatusList } from "../../src/ui/ai/provider-status-list.js";
import { isAiProviderModels, isAiSettingsSnapshot } from "../../src/ui/ai/validate-snapshot.js";
import { deferred } from "../helpers/async.js";
import {
  chatState,
  defaultsSnapshot,
  fakeSettingsClient,
  savedSnapshot,
  withCapability,
} from "./fixtures/ai-settings.js";

const ENDPOINT = "/api/ai/settings";
const reset = { capability: "chat", expectedRevision: "r1", routes: null } as const;
const discovered: AiProviderModels = {
  capability: "chat",
  provider: "openai",
  models: [{ provider: "openai", model: "gpt-new", label: "GPT New", capabilities: ["tools"], source: "live" }],
  issues: [],
  checkedAt: "2026-12-13T10:00:00.000Z",
};

/** `fetch` whose answers the test gives one by one. */
function manualFetch() {
  const requests: { url: string; method: string; body: unknown; signal?: AbortSignal; answer: (value: unknown) => void }[] = [];
  const fetchImpl: typeof fetch = (input, init) => {
    const response = deferred<Response>();
    requests.push({
      url: String(input),
      method: init?.method ?? "GET",
      body: typeof init?.body === "string" ? JSON.parse(init.body) : undefined,
      signal: init?.signal ?? undefined,
      answer: (value) => response.resolve(value instanceof Response ? value : Response.json(value)),
    });
    return response.promise;
  };
  return { requests, fetch: fetchImpl };
}

describe("ModelPicker", () => {
  const picker = { catalog: chatState.catalog, current: null, onSave: vi.fn(), onReset: vi.fn() };
  const save = () => screen.getByRole("button", { name: "Save model" });
  const resetButton = () => screen.getByRole("button", { name: "Reset to Defaults" });

  it("filters by provider, model, or label and reports no matches", async () => {
    const user = userEvent.setup();
    render(() => <ModelPicker {...picker} />);
    const search = screen.getByRole("textbox", { name: "Search models" });
    for (const [query, shown, hidden] of [
      ["gpt", "gpt-mini", "claude-x"],
      ["OPENCODE", "deepseek-v4", "gpt-x"],
      ["Claude Sonnet", "claude-sonnet", "claude-x"],
    ] as const) {
      await user.clear(search);
      await user.type(search, query);
      expect(screen.getByText(shown)).toBeInTheDocument();
      expect(screen.queryByText(hidden)).not.toBeInTheDocument();
    }
    await user.clear(search);
    await user.type(search, "no-such-model");
    expect(screen.getByText("No models match")).toBeInTheDocument();
  });

  it("saves only a changed choice and resets only a saved one", async () => {
    const user = userEvent.setup();
    const onSave = vi.fn();
    const onReset = vi.fn();
    const [current, setCurrent] = createSignal<{ provider: string; model: string } | null>(null);
    const [saving, setSaving] = createSignal(false);
    render(() => <ModelPicker {...picker} current={current()} saving={saving()} onSave={onSave} onReset={onReset} />);
    expect(save()).toBeDisabled();
    expect(resetButton()).toBeDisabled();

    setCurrent({ provider: "openai", model: "gpt-x" });
    expect(screen.getByRole("button", { name: /gpt-x/, pressed: true })).toBeInTheDocument();
    expect(save()).toBeDisabled();
    await user.click(screen.getByText("gpt-mini"));
    await user.click(save());
    expect(onSave).toHaveBeenCalledWith({ provider: "openai", model: "gpt-mini" });
    await user.click(resetButton());
    expect(onReset).toHaveBeenCalledOnce();

    // An equal value is no new choice, so the draft stays.
    setCurrent({ provider: "openai", model: "gpt-x" });
    expect(screen.getByRole("button", { name: /gpt-mini/, pressed: true })).toBeInTheDocument();
    setSaving(true);
    expect(save()).toBeDisabled();
    expect(resetButton()).toBeDisabled();
  });

  it("drops a choice whose model disappears and shows that discovery is running", async () => {
    const user = userEvent.setup();
    const [catalog, setCatalog] = createSignal(chatState.catalog);
    render(() => <ModelPicker {...picker} catalog={catalog()} discovering />);
    expect(screen.getByText("Checking providers for new models…")).toBeInTheDocument();
    await user.click(screen.getByText("gpt-mini"));
    setCatalog(chatState.catalog.filter((row) => row.model !== "gpt-mini"));
    expect(save()).toBeDisabled();
  });
});

describe("ProviderStatusList", () => {
  const names = () => screen.getAllByRole("listitem").map((row) => row.textContent?.trim().split(/\s+/)[0]);

  it("orders providers by ladder and marks readiness states", () => {
    render(() => (
      <ProviderStatusList
        providers={[...defaultsSnapshot.providers].reverse()}
        ladder={["anthropic", "openai", "opencode-go"]}
      />
    ));
    expect(names()).toEqual(["Anthropic", "OpenAI", "OpenCode"]);
    expect(screen.getByText("ready")).toHaveClass("bg-success");
    expect(screen.getByText("cooldown")).toHaveClass("bg-warning");
    expect(screen.getByText("cooldown").parentElement).toHaveTextContent("until");
    expect(screen.getByRole("time")).toHaveAttribute("datetime", "2026-12-06T21:00:00.000Z");
    expect(screen.getByText("unconfigured")).toHaveClass("border-border");
  });

  it("handles unlisted providers, missing labels, and cooldowns without a timestamp", () => {
    expect(formatCooldownTime("not-a-date")).toBe("not-a-date");
    expect(formatCooldownTime("2026-12-06T21:00:00.000Z")).toMatch(/\d{2}:\d{2}/);
    const providers = [
      { id: "custom-a", state: "cooldown" as const },
      { id: "custom-b", label: "Custom B", state: "unconfigured" as const },
      { id: "openai", state: "ready" as const },
    ];
    const { unmount } = render(() => <ProviderStatusList ladder={["openai", "openai"]} providers={providers} />);
    expect(names()).toEqual(["openai", "custom-a", "Custom"]);
    expect(screen.queryByRole("button", { name: "Refresh" })).not.toBeInTheDocument();
    expect(screen.queryByRole("time")).not.toBeInTheDocument();
    unmount();
    render(() => <ProviderStatusList providers={providers} />);
    expect(names()).toEqual(["custom-a", "Custom", "openai"]);
  });

  it("refreshes and shows a disabled spinner while refreshing", async () => {
    const user = userEvent.setup();
    const onRefresh = vi.fn();
    const [refreshing, setRefreshing] = createSignal(false);
    render(() => (
      <ProviderStatusList providers={defaultsSnapshot.providers} onRefresh={onRefresh} refreshing={refreshing()} />
    ));
    const button = screen.getByRole("button", { name: "Refresh" });
    await user.click(button);
    expect(onRefresh).toHaveBeenCalledOnce();
    setRefreshing(true);
    expect(button).toBeDisabled();
    expect(screen.getByRole("status")).toHaveTextContent("Refreshing");
  });
});

describe("AiSettingsPanel", () => {
  it("loads over the endpoint, saves, resets and refreshes", async () => {
    const user = userEvent.setup();
    const server = manualFetch();
    const onRefresh = vi.fn();
    const { container } = render(() => (
      <AiSettingsPanel endpoint={ENDPOINT} fetch={server.fetch} onRefresh={onRefresh} sections={{ modelManager: false }} />
    ));
    expect(container.querySelectorAll('[data-slot="skeleton"]').length).toBeGreaterThan(0);
    await waitFor(() => expect(server.requests).toHaveLength(1));
    server.requests[0]!.answer(defaultsSnapshot);
    expect(await screen.findByText("Deployment Defaults")).toBeInTheDocument();
    expect(onRefresh).not.toHaveBeenCalled();
    const last = (call: string) => server.requests.filter((entry) => `${entry.method} ${entry.url}` === call).at(-1)!;

    await user.click(screen.getByRole("tab", { name: "OpenAI" }));
    await user.click(screen.getByRole("radio", { name: /GPT X/ }));
    await user.click(screen.getByRole("button", { name: "Save chat model" }));
    const put = `PUT ${ENDPOINT}/ladders`;
    await waitFor(() => expect(last(put)).toBeDefined());
    expect(last(put).body).toEqual({
      capability: "chat",
      expectedRevision: "r1",
      routes: ["openai/gpt-x", "anthropic/claude-x", "opencode-go/deepseek-v4"].map((step) => {
        const [provider, model] = step.split("/");
        return { provider, model };
      }),
    });
    last(put).answer(savedSnapshot);
    expect(await screen.findByText("Saved ladder")).toBeInTheDocument();

    const refreshButton = screen.getByRole("button", { name: "Refresh" });
    await user.click(refreshButton);
    expect(refreshButton).toBeDisabled();
    expect(within(refreshButton).getByRole("status")).toHaveTextContent("Refreshing");
    last(`GET ${ENDPOINT}`).answer(defaultsSnapshot);
    expect(await screen.findByText("Deployment Defaults")).toBeInTheDocument();
    expect(onRefresh).toHaveBeenCalledOnce();
    expect(refreshButton).toBeEnabled();
  });

  it("has no accessibility violations, also with an open ladder and after a failed load", async () => {
    const view = render(() => (
      <AiSettingsPanel client={fakeSettingsClient()} capabilityCards={{ chat: { ladderDefaultOpen: true } }} />
    ));
    const list = await screen.findByRole("list", { name: "Fallback routes" });
    expect(within(list).getAllByRole("listitem")[1]).toHaveTextContent("cooldown");
    expect(await axe(view.container)).toHaveNoViolations();
    view.unmount();
    const failed = render(() => <AiSettingsPanel endpoint={ENDPOINT} fetch={async () => new Response("", { status: 500 })} />);
    await screen.findByRole("alert");
    expect(await axe(failed.container)).toHaveNoViolations();
  });

  it("hides raw load errors, retries, and keeps the settings when a later refresh fails", async () => {
    const user = userEvent.setup();
    const fetchImpl = vi.fn<typeof fetch>(async () => Response.json(defaultsSnapshot));
    const fail = () => fetchImpl.mockResolvedValueOnce(new Response("SECRET_DB_STACK", { status: 500 }));
    fail();
    render(() => <AiSettingsPanel endpoint={ENDPOINT} fetch={fetchImpl} sections={{ modelManager: false }} />);
    expect(await screen.findByRole("alert")).toHaveTextContent("Could not load AI settings.");
    expect(document.body).not.toHaveTextContent("SECRET_DB_STACK");
    await user.click(screen.getByRole("button", { name: "Try again" }));
    await screen.findByText("Deployment Defaults");

    fail();
    await user.click(screen.getByRole("button", { name: "Refresh" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Could not load AI settings.");
    expect(screen.getByText("Deployment Defaults")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(screen.queryByRole("alert")).not.toBeInTheDocument());
  });

  it("stays empty without a target and hides sections", async () => {
    const { container, unmount } = render(() => <AiSettingsPanel />);
    expect(container.firstElementChild).toHaveClass("grid", "gap-6");
    expect(container.firstElementChild).toBeEmptyDOMElement();
    unmount();
    const client = fakeSettingsClient();
    render(() => <AiSettingsPanel client={client} sections={{ providers: false, modelManager: false }} />);
    expect(await screen.findByRole("heading", { name: "Chat model" })).toBeInTheDocument();
    for (const name of ["Providers", "Models"]) {
      expect(screen.queryByRole("heading", { name })).not.toBeInTheDocument();
    }
    // The chat card lists the providers instead.
    expect(screen.getByRole("list", { name: "Chat provider status" })).toBeInTheDocument();
  });

  it("offers the Model Manager only for providers with chat models and only when models can change", async () => {
    const extra = { ...defaultsSnapshot, providers: [...defaultsSnapshot.providers, { id: "voyage", state: "ready" as const }] };
    const client = fakeSettingsClient(extra);
    const { unmount } = render(() => <AiSettingsPanel client={client} />);
    const tabs = within(await screen.findByRole("tablist", { name: "Provider" }));
    expect(tabs.getAllByRole("tab").map((tab) => tab.textContent?.replace(/\d.*/, "").trim()))
      .toEqual(["Anthropic", "OpenAI", "OpenCode Go"]);
    await waitFor(() => expect(client.models).toHaveBeenCalledTimes(3));
    unmount();

    render(() => <AiSettingsPanel client={fakeSettingsClient({ ...extra, models: { ...extra.models, editable: false } })} />);
    await screen.findByRole("heading", { name: "Providers" });
    expect(screen.queryByRole("heading", { name: "Models" })).not.toBeInTheDocument();
  });

  it("lets users enable a model again after its provider left the chat ladder", async () => {
    const off = { provider: "gemini", model: "gemini-stt" };
    const client = fakeSettingsClient({
      ...defaultsSnapshot,
      providers: [...defaultsSnapshot.providers, { id: "gemini", label: "Gemini", state: "ready" }],
      models: { ...defaultsSnapshot.models, disabled: [off] },
    });
    render(() => <AiSettingsPanel client={client} />);
    const tabs = within(await screen.findByRole("tablist", { name: "Provider" }));
    await userEvent.click(tabs.getByRole("tab", { name: /Gemini/ }));
    await userEvent.click(await screen.findByRole("switch", { name: /gemini-stt/ }));
    await waitFor(() => expect(client.setModelEnabled.mock.calls[0]?.[0]).toEqual({ ...off, enabled: true }));
  });

  it("loads again when the endpoint changes and ignores the old answer", async () => {
    const server = manualFetch();
    const [endpoint, setEndpoint] = createSignal("/one");
    render(() => <AiSettingsPanel endpoint={endpoint()} fetch={server.fetch} sections={{ modelManager: false }} />);
    await waitFor(() => expect(server.requests).toHaveLength(1));
    setEndpoint("/two");
    await waitFor(() => expect(server.requests).toHaveLength(2));
    expect(server.requests[0]!.signal?.aborted).toBe(true);
    server.requests[0]!.answer(savedSnapshot);
    server.requests[1]!.answer(defaultsSnapshot);
    expect(await screen.findByText("Deployment Defaults")).toBeInTheDocument();
    expect(server.requests.filter(({ url }) => !url.includes("/models")).map(({ url }) => url)).toEqual(["/one", "/two"]);
  });
});

describe("createAiSettings", () => {
  it("sends every operation to its endpoint", async () => {
    const calls: string[] = [];
    const settings = createAiSettings({
      apiBase: "/api",
      fetch: async (input, init) => {
        const body = typeof init?.body === "string" ? ` ${init.body}` : "";
        calls.push(`${init?.method} ${String(input)}${body}`);
        return Response.json(String(input).includes("/models") && init?.method !== "PUT"
          ? { ...discovered, provider: "open ai" }
          : savedSnapshot);
      },
    });
    await settings.refresh();
    await expect(settings.client.saveLadder(reset)).resolves.toEqual(savedSnapshot);
    await settings.client.models({ capability: "chat", provider: "open ai" });
    await settings.client.models({ capability: "chat", provider: "open ai", refresh: true });
    await settings.models.setEnabled({ provider: "openai", model: "gpt-mini", enabled: false });
    expect(calls).toEqual([
      `GET ${ENDPOINT}`,
      `PUT ${ENDPOINT}/ladders {"capability":"chat","expectedRevision":"r1","routes":null}`,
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
    ["an HTTP error", async () => new Response("SECRET", { status: 502 }), 502],
    ["invalid JSON", async () => new Response("SECRET"), undefined],
    ["a malformed payload", async () => Response.json({ secret: "SECRET" }), undefined],
    ["null", async () => Response.json(null), undefined],
  ])("keeps the snapshot and hides the response text after %s", async (_name, answer, status) => {
    const fetchImpl = vi.fn<typeof fetch>(answer).mockResolvedValueOnce(Response.json(defaultsSnapshot));
    const settings = createAiSettings({ endpoint: ENDPOINT, fetch: fetchImpl });
    await settings.refresh();
    for (const request of [
      () => settings.client.saveLadder(reset),
      () => settings.client.models({ capability: "chat", provider: "openai" }),
    ]) {
      const error = await request().then(() => undefined, (cause: unknown) => cause as Error & { status?: number });
      expect(error).toBeInstanceOf(Error);
      expect(error?.message).not.toContain("SECRET");
      expect(error?.status).toBe(status);
    }
    expect(settings.error()).toBe(false);
    await settings.refresh();
    expect(settings.error()).toBe(true);
    expect(settings.loading()).toBe(false);
    expect(settings.snapshot()).toEqual(defaultsSnapshot);
  });

  it("keeps the newest of two refreshes", async () => {
    const server = manualFetch();
    const settings = createAiSettings({ endpoint: ENDPOINT, fetch: server.fetch });
    const first = settings.refresh();
    const second = settings.refresh();
    expect(server.requests.map(({ signal }) => signal?.aborted)).toEqual([true, false]);
    server.requests[1]!.answer(savedSnapshot);
    await second;
    server.requests[0]!.answer(defaultsSnapshot);
    await first;
    expect(settings.snapshot()).toEqual(savedSnapshot);
    expect(settings.loading()).toBe(false);
    expect(settings.error()).toBe(false);
  });

  it.each(["save", "applySnapshot"] as const)("drops a refresh that began before %s", async (kind) => {
    const server = manualFetch();
    const settings = createAiSettings({ endpoint: ENDPOINT, fetch: server.fetch });
    const refreshing = settings.refresh();
    if (kind === "save") {
      const saving = settings.client.saveLadder(reset);
      await vi.waitFor(() => expect(server.requests).toHaveLength(2));
      server.requests[1]!.answer(savedSnapshot);
      await saving;
    } else {
      settings.applySnapshot(savedSnapshot);
    }
    expect(settings.loading()).toBe(false);
    server.requests[0]!.answer(defaultsSnapshot);
    await refreshing;
    expect(settings.snapshot()).toEqual(savedSnapshot);
  });

  it("does not abort a save when its editor goes away", async () => {
    const answer = deferred<AiSettingsSnapshot>();
    const client = fakeSettingsClient(defaultsSnapshot, { saveLadder: () => answer.promise });
    const settings = createAiSettings({ client });
    const editor = new AbortController();
    const saving = settings.client.saveLadder(reset, editor.signal);
    await vi.waitFor(() => expect(client.saveLadder).toHaveBeenCalledOnce());
    editor.abort();
    expect(client.saveLadder.mock.calls[0]![1]?.aborted).toBe(false);
    answer.resolve(savedSnapshot);
    await saving;
    expect(settings.snapshot()).toEqual(savedSnapshot);
  });

  it("aborts everything and drops the snapshot when a getter target changes", async () => {
    const pending = () => new Promise<never>(() => {});
    const old = fakeSettingsClient(defaultsSnapshot, { models: pending });
    const next = fakeSettingsClient(savedSnapshot);
    const [client, setClient] = createSignal<AiSettingsClient>(old);
    await createRoot(async (dispose) => {
      const settings = createAiSettings({ get client() { return client(); } } as { client: AiSettingsClient });
      await settings.refresh();
      const answer = deferred<AiSettingsSnapshot>();
      old.saveLadder.mockReturnValueOnce(answer.promise);
      const sent = expect(settings.client.saveLadder(reset)).rejects.toMatchObject({ name: "AbortError" });
      const queued = expect(settings.client.saveLadder(reset)).rejects.toMatchObject({ name: "AbortError" });
      void settings.client.models({ capability: "chat", provider: "openai" });
      await vi.waitFor(() => expect(old.saveLadder).toHaveBeenCalledOnce());

      setClient(next);
      expect(settings.snapshot()).toBeUndefined();
      expect(old.saveLadder.mock.calls[0]![1]?.aborted).toBe(true);
      expect(old.models.mock.calls[0]![1]?.aborted).toBe(true);
      await settings.refresh();
      answer.resolve(defaultsSnapshot);
      await Promise.all([sent, queued]);
      expect(old.saveLadder).toHaveBeenCalledOnce();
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
    const refreshing = settings.refresh();
    dispose();
    expect(server.requests[0]!.signal?.aborted).toBe(true);
    server.requests[0]!.answer(defaultsSnapshot);
    await refreshing;
    await settings.refresh();
    await expect(settings.client.saveLadder(reset)).rejects.toMatchObject({ name: "AbortError" });
    settings.models.ensure(["openai"]);
    expect(server.requests).toHaveLength(1);
    expect(settings.snapshot()).toBeUndefined();
    expect(settings.error()).toBe(false);
  });
});

describe("isAiSettingsSnapshot", () => {
  const chat = (patch: object) => withCapability(defaultsSnapshot, "chat", patch);
  const provider = (patch: object) => ({ ...defaultsSnapshot, providers: [{ id: "openai", state: "cooldown", ...patch }] });
  const model = (patch: object) => chat({ catalog: [{ provider: "openai", model: "gpt-x", capabilities: [], ...patch }] });
  const ladder = (patch: object) => chat({ ladder: { ...chatState.ladder, ...patch } });
  const route = { provider: "openai", model: "gpt-x" };

  it.each([
    ["defaults", defaultsSnapshot],
    ["a saved ladder", savedSnapshot],
    ["no capability", { ...defaultsSnapshot, capabilities: {} }],
    ["a repeated provider", ladder({ saved: [route, { provider: "openai", model: "gpt-mini" }] })],
    ["an unusable saved ladder", ladder({ saved: [{ provider: "legacy", model: "old" }], invalid: true })],
    ["a leap day with an offset", { ...provider({ cooldownUntil: "2026-12-06T21:00:00-05:00" }), updatedAt: "2024-02-29T23:59:59.123456+02:30" }],
    ["a year below 100", { ...provider({ cooldownUntil: "0000-02-29T00:00:00.000Z" }), updatedAt: "0099-01-01T00:00:00.000Z" }],
  ])("accepts %s", (_name, value) => {
    expect(isAiSettingsSnapshot(value)).toBe(true);
  });

  it.each<[string, unknown]>([
    ["no capabilities", { ...defaultsSnapshot, capabilities: undefined }],
    ["a state of another capability", chat({ capability: "image" })],
    ...[null, [], { state: "unknown" }, { state: "cooldown", cooldownUntil: "2026-02-30T00:00:00Z" }, Object.assign(new Date(), { state: "ready" })]
      .map((status, index): [string, unknown] => [`effective status ${index}`, chat({ effectiveStatus: status })]),
    ["an empty effective provider", chat({ effective: { provider: "", model: "claude-x" } })],
    ...[null, { ...route, state: "disabled" }, { ...route, state: "cooldown", cooldownUntil: "soon" }, route]
      .map((step, index): [string, unknown] => [`step ${index}`, chat({ routes: [step] })]),
    ["a null provider", { ...defaultsSnapshot, providers: [null] }],
    ...[{ state: "broken" }, { label: 123 }, { cooldownUntil: "not-a-date" }, { cooldownUntil: "2026-02-31T00:00:00.000Z" }]
      .map((patch): [string, unknown] => [`provider ${JSON.stringify(patch)}`, provider(patch)]),
    ["a null model", chat({ catalog: [null] })],
    ...[{ model: 123 }, { model: " " }, { label: 99 }, { capabilities: "vision" }, { capabilities: ["vision", "audio"] }]
      .map((patch): [string, unknown] => [`model ${JSON.stringify(patch)}`, model(patch)]),
    ...[
      { revision: undefined }, { revision: "" }, { revision: 42 }, { invalid: "no" },
      { deployment: null }, { deployment: [null] }, { deployment: [{ provider: "openai" }] }, { deployment: [route, route] },
      { saved: {} }, { saved: [] }, { saved: [route, route] },
    ].map((patch): [string, unknown] => [`ladder ${JSON.stringify(patch)}`, ladder(patch)]),
    ...[
      undefined, { editable: "yes", disabled: [], inUse: [] },
      { editable: true, disabled: [{ provider: "openai" }], inUse: [] }, { editable: true, disabled: [], inUse: [route] },
    ].map((models, index): [string, unknown] => [`model settings ${index}`, { ...defaultsSnapshot, models }]),
    ...["1", "not-a-date", "2026-02-29T00:00:00.000Z", "0099-02-29T00:00:00.000Z", "2026-12-06T25:00:00.000Z", "2026-12-06T21:00:00+25:00"]
      .map((updatedAt): [string, unknown] => [`timestamp ${updatedAt}`, { ...defaultsSnapshot, updatedAt }]),
  ])("rejects %s", (_name, value) => {
    expect(isAiSettingsSnapshot(value)).toBe(false);
  });
});

describe("isAiProviderModels", () => {
  it("checks capability, provider, models, issues and timestamp", () => {
    expect(isAiProviderModels(discovered, "chat", "openai")).toBe(true);
    expect(isAiProviderModels({ ...discovered, checkedAt: null, issues: ["timeout"] }, "chat", "openai")).toBe(true);
    expect(isAiProviderModels(discovered, "chat", "anthropic")).toBe(false);
    expect(isAiProviderModels(discovered, "image", "openai")).toBe(false);
    for (const patch of [
      { checkedAt: "not-a-date" }, { checkedAt: undefined }, { models: [null] }, { issues: ["invalid"] }, { issues: "timeout" },
      { models: [{ ...discovered.models[0], source: "cache" }] }, { models: [{ ...discovered.models[0], source: undefined }] },
    ]) {
      expect(isAiProviderModels({ ...discovered, ...patch }, "chat", "openai")).toBe(false);
    }
  });
});

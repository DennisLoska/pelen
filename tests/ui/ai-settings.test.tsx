import { render, screen, waitFor, within } from "@solidjs/testing-library";
import { userEvent } from "@testing-library/user-event";
import { createRoot, createSignal } from "solid-js";
import { axe } from "vitest-axe";
import { describe, expect, it, vi } from "vitest";
import type { AiSettingsSnapshot } from "../../src/chat/index.js";
import { AiSettingsPanel } from "../../src/ui/ai/ai-settings-panel.js";
import { createAiSettings } from "../../src/ui/ai/create-ai-settings.js";
import { ModelPicker } from "../../src/ui/ai/model-picker.js";
import { formatCooldownTime, ProviderStatusList } from "../../src/ui/ai/provider-status-list.js";
import { defaultsSnapshot, overrideSnapshot } from "./fixtures/ai-settings.js";

describe("AiSettingsPanel active model", () => {
  it.each([[defaultsSnapshot, "Deployment Defaults"], [overrideSnapshot, "Model Override"]] as const)("shows source, effective model, and ladder", (snapshot, badge) => {
    const { container } = render(() => <AiSettingsPanel snapshot={snapshot} />);
    expect(screen.getByText(badge)).toBeInTheDocument();
    expect(container.querySelector(".font-mono")?.textContent).toContain(`${snapshot.effective?.provider} / ${snapshot.effective?.model}`);
    expect(screen.getByText("anthropic → openai → opencode-go")).toBeInTheDocument();
  });

  it("warns when the effective provider is cooling down, including its timestamp", () => {
    render(() => <AiSettingsPanel snapshot={overrideSnapshot} />);
    const alert = screen.getByRole("alert");
    expect(alert).toHaveTextContent("currently unavailable");
    expect(within(alert).getByRole("time")).toHaveAttribute("datetime", "2026-12-06T21:00:00.000Z");
  });

  it.each(["ready", "cooldown"] as const)("uses the pinned route's %s status instead of its provider default", (state) => {
    const cooldownUntil = "2026-12-06T21:00:00.000Z";
    const effective = { provider: "openai", model: "gpt-healthy" };
    const snapshot: AiSettingsSnapshot = {
      ...overrideSnapshot, effective, override: effective,
      providers: [{ id: "openai", state: state === "ready" ? "cooldown" : "ready" }],
      effectiveStatus: state === "ready" ? { state } : { state, cooldownUntil },
    };
    render(() => <AiSettingsPanel snapshot={snapshot} />);
    if (state === "ready") expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    else {
      const alert = screen.getByRole("alert");
      expect(alert).toHaveTextContent("currently unavailable");
      expect(within(alert).getByRole("time")).toHaveAttribute("datetime", cooldownUntil);
    }
  });

  it("shows the cooldown timestamp for an unavailable pinned route with no effective model", () => {
    const cooldownUntil = "2026-12-06T21:00:00.000Z";
    const snapshot: AiSettingsSnapshot = {
      ...overrideSnapshot, effective: null, effectiveStatus: { state: "cooldown", cooldownUntil },
    };
    render(() => <AiSettingsPanel snapshot={snapshot} />);
    const alert = screen.getByRole("alert");
    expect(alert).toHaveTextContent("currently unavailable");
    expect(within(alert).getByRole("time")).toHaveAttribute("datetime", cooldownUntil);
  });

  it("accepts the route-specific status in an endpoint JSON response", async () => {
    const snapshot: AiSettingsSnapshot = { ...overrideSnapshot, effectiveStatus: { state: "ready" } };
    render(() => <AiSettingsPanel endpoint="/api/ai/settings" fetch={async () => Response.json(snapshot)} />);
    expect(await screen.findByText("Model Override")).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("warns when there is no effective model", () => {
    const snapshot = { ...defaultsSnapshot, effective: null };
    render(() => <AiSettingsPanel snapshot={snapshot} />);
    expect(screen.getByRole("alert")).toHaveTextContent("currently unavailable");
  });
});

describe("ModelPicker", () => {
  it("renders accessible quick picks, capabilities, and selection state", async () => {
    const user = userEvent.setup();
    render(() => <ModelPicker catalog={defaultsSnapshot.catalog} quickPicks={defaultsSnapshot.quickPicks} current={null} source="defaults" onSave={vi.fn()} onReset={vi.fn()} />);
    const group = screen.getByRole("radiogroup", { name: "Quick picks" });
    expect(group.querySelector(".grid")).toHaveClass("grid", "sm:grid-cols-2", "lg:grid-cols-3");
    expect(within(group).getByText("Balanced").closest('[role="radio"]')).toHaveTextContent("Vision");
    expect(within(group).getByText("Balanced").closest('[role="radio"]')).toHaveTextContent("Tools");
    expect(within(group).getByText("Balanced").closest('[role="radio"]')).toHaveTextContent("JSON");
    expect(within(group).getByText("Coding").closest('[role="radio"]')).not.toHaveTextContent("Vision");
    const cards = within(group).getAllByRole("radio");
    await user.click(cards[1]!);
    expect(cards[1]).toHaveAttribute("aria-checked", "true");
    expect(cards[0]).toHaveAttribute("aria-checked", "false");
  });

  it("filters catalog rows by provider, model, or label and reports no matches", async () => {
    const user = userEvent.setup();
    render(() => <ModelPicker catalog={defaultsSnapshot.catalog} quickPicks={[]} current={null} source="defaults" onSave={vi.fn()} onReset={vi.fn()} />);
    const search = screen.getByRole("textbox", { name: "Search models" });
    await user.type(search, "gpt");
    expect(screen.getByText("gpt-x")).toBeInTheDocument();
    expect(screen.getByText("gpt-mini")).toBeInTheDocument();
    expect(screen.queryByText("claude-x")).not.toBeInTheDocument();
    await user.clear(search); await user.type(search, "no-such-model");
    expect(screen.getByText("No models match")).toBeInTheDocument();
  });

  it("enables save only for a changed selection and saves its provider/model", async () => {
    const user = userEvent.setup(); const onSave = vi.fn();
    render(() => <ModelPicker catalog={defaultsSnapshot.catalog} quickPicks={[]} current={overrideSnapshot.override} source="override" onSave={onSave} onReset={vi.fn()} />);
    const save = screen.getByRole("button", { name: "Save Override" });
    expect(save).toBeDisabled();
    await user.click(screen.getByText("gpt-mini"));
    expect(save).toBeEnabled(); await user.click(save);
    expect(onSave).toHaveBeenCalledWith({ provider: "openai", model: "gpt-mini" });
  });

  it("disables reset for defaults and invokes reset for an override", async () => {
    const user = userEvent.setup(); const onReset = vi.fn();
    const props = { catalog: defaultsSnapshot.catalog, quickPicks: [], current: null, onSave: vi.fn(), onReset };
    const { unmount } = render(() => <ModelPicker {...props} source="defaults" />);
    expect(screen.getByRole("button", { name: "Reset to Defaults" })).toBeDisabled(); unmount();
    render(() => <ModelPicker {...props} current={overrideSnapshot.override} source="override" />);
    await user.click(screen.getByRole("button", { name: "Reset to Defaults" }));
    expect(onReset).toHaveBeenCalledOnce();
  });
});

describe("ProviderStatusList", () => {
  it("orders providers by ladder and marks readiness states", () => {
    const providers = [...defaultsSnapshot.providers].reverse();
    render(() => <ProviderStatusList providers={providers} ladder={defaultsSnapshot.ladder} />);
    const rows = screen.getAllByRole("listitem");
    expect(rows.map((row) => row.textContent?.trim().split(/\s+/)[0])).toEqual(["Anthropic", "OpenAI", "OpenCode"]);
    expect(screen.getByText("ready")).toHaveClass("bg-success");
    expect(screen.getByText("cooldown")).toHaveClass("bg-warning");
    expect(screen.getByText("cooldown").parentElement).toHaveTextContent("until");
    expect(screen.getByRole("time")).toHaveAttribute("datetime", "2026-12-06T21:00:00.000Z");
    expect(screen.getByText("unconfigured")).toHaveClass("border-border");
  });

  it("refreshes and shows a disabled spinner while refreshing", async () => {
    const user = userEvent.setup(); const onRefresh = vi.fn();
    const [refreshing, setRefreshing] = createSignal(false);
    render(() => <ProviderStatusList providers={defaultsSnapshot.providers} ladder={defaultsSnapshot.ladder} onRefresh={onRefresh} refreshing={refreshing()} />);
    await user.click(screen.getByRole("button", { name: "Refresh" })); expect(onRefresh).toHaveBeenCalledOnce();
    setRefreshing(true);
    expect(screen.getByRole("button", { name: "Refresh" })).toBeDisabled();
    expect(screen.getByRole("status")).toBeInTheDocument();
  });
});

describe("AiSettingsPanel endpoint mode", () => {
  it("loads, saves, resets, and refreshes settings over the endpoint", async () => {
    const user = userEvent.setup();
    let current: AiSettingsSnapshot = defaultsSnapshot;
    const f = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      const method = init?.method ?? "GET";
      if (method === "PUT") current = { ...overrideSnapshot, override: JSON.parse(String(init?.body)), effective: JSON.parse(String(init?.body)) };
      if (method === "DELETE") current = defaultsSnapshot;
      return new Response(JSON.stringify(current), { status: 200, headers: { "content-type": "application/json" } });
    });
    render(() => <AiSettingsPanel endpoint="/api/ai/settings" fetch={f} />);
    expect(document.querySelectorAll('[data-slot="skeleton"]').length).toBeGreaterThan(0);
    await screen.findByText("Deployment Defaults");
    expect(f).toHaveBeenCalledWith("/api/ai/settings", expect.objectContaining({ headers: expect.objectContaining({ accept: "application/json" }) }));
    const picker = screen.getByRole("button", { name: "Save Override" });
    await user.click(screen.getByText("gpt-x")); await user.click(picker);
    await waitFor(() => expect(f).toHaveBeenCalledWith("/api/ai/settings", expect.objectContaining({ method: "PUT", headers: expect.objectContaining({ "content-type": "application/json" }), body: JSON.stringify({ provider: "openai", model: "gpt-x" }) })));
    await screen.findByText("Model Override");
    await user.click(screen.getByRole("button", { name: "Reset to Defaults" }));
    await waitFor(() => expect(f).toHaveBeenCalledWith("/api/ai/settings", expect.objectContaining({ method: "DELETE" })));
    await screen.findByText("Deployment Defaults");
    await user.click(screen.getByRole("button", { name: "Refresh" }));
    await waitFor(() => expect(f.mock.calls.filter((call) => !call[1]?.method || call[1]?.method === "GET").length).toBe(2));
  });

  it("hides raw GET errors and retries after a failed load", async () => {
    const user = userEvent.setup(); const f = vi.fn()
      .mockResolvedValueOnce(new Response("SECRET_DB_STACK", { status: 500 }))
      .mockResolvedValueOnce(new Response(JSON.stringify(defaultsSnapshot), { status: 200 }));
    render(() => <AiSettingsPanel endpoint="/api/ai/settings" fetch={f} />);
    expect(await screen.findByRole("alert")).toHaveTextContent("Could not load AI settings.");
    expect(screen.getByRole("button", { name: "Try again" })).toBeInTheDocument();
    expect(screen.queryByText("SECRET_DB_STACK")).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Try again" }));
    await screen.findByText("Deployment Defaults"); expect(f).toHaveBeenCalledTimes(2);
  });

  it("creates a controller that exposes snapshot and request state", async () => {
    const f = vi.fn().mockResolvedValue(new Response(JSON.stringify(defaultsSnapshot), { status: 200 }));
    const controller = createAiSettings({ endpoint: "/api/ai/settings", fetch: f });
    expect(controller.snapshot()).toBeUndefined();
    await controller.refresh();
    expect(controller.snapshot()).toEqual(defaultsSnapshot);
    expect(controller.loading()).toBe(false); expect(controller.error()).toBe(false); expect(controller.saving()).toBe(false);
  });
});

describe("AiSettingsPanel accessibility", () => {
  it("passes axe with an override snapshot", async () => {
    const { container } = render(() => <AiSettingsPanel snapshot={overrideSnapshot} onSaveOverride={vi.fn()} onResetOverride={vi.fn()} />);
    expect(await axe(container)).toHaveNoViolations();
  });

  it("passes axe with defaults snapshot and in error state", async () => {
    const { container, unmount } = render(() => (
      <AiSettingsPanel snapshot={defaultsSnapshot} onRefresh={vi.fn()} />
    ));
    expect(await axe(container)).toHaveNoViolations();
    unmount();

    const failingFetch = vi.fn().mockResolvedValue(new Response("boom", { status: 500 }));
    const errRender = render(() => <AiSettingsPanel endpoint="/api/ai/settings" fetch={failingFetch} />);
    await screen.findByRole("alert");
    expect(await axe(errRender.container)).toHaveNoViolations();
  });
});

describe("createAiSettings edge cases", () => {
  it("aborts in-flight requests and ignores late responses after disposal", async () => {
    let capturedSignal: AbortSignal | undefined;
    let resolveFetch!: (res: Response) => void;
    const f = vi.fn((_input: RequestInfo | URL, init?: RequestInit) => {
      capturedSignal = init?.signal ?? undefined;
      return new Promise<Response>((resolve) => {
        resolveFetch = resolve;
      });
    });

    let controller!: ReturnType<typeof createAiSettings>;
    let dispose!: () => void;
    createRoot((d) => {
      dispose = d;
      controller = createAiSettings({ endpoint: "/api/ai/settings", fetch: f });
    });

    const pending = controller.refresh();
    expect(controller.loading()).toBe(true);
    expect(capturedSignal?.aborted).toBe(false);

    dispose();
    expect(capturedSignal?.aborted).toBe(true);

    resolveFetch(new Response(JSON.stringify(defaultsSnapshot), { status: 200 }));
    await pending;
    expect(controller.snapshot()).toBeUndefined();
    expect(controller.error()).toBe(false);

    // Calling refresh/save/reset after disposal is a no-op
    await controller.refresh();
    await controller.save({ provider: "openai", model: "gpt-x" });
    await controller.reset();
    expect(f).toHaveBeenCalledTimes(1);
  });

  it("aborts superseded GET requests and keeps the newest snapshot", async () => {
    const signals: Array<AbortSignal | undefined> = [];
    const resolvers: Array<(res: Response) => void> = [];
    const f = vi.fn((_input: RequestInfo | URL, init?: RequestInit) => {
      signals.push(init?.signal ?? undefined);
      return new Promise<Response>((resolve) => {
        resolvers.push(resolve);
      });
    });

    const controller = createAiSettings({ endpoint: "/api/ai/settings", fetch: f });
    const first = controller.refresh();
    const second = controller.refresh();

    expect(signals[0]?.aborted).toBe(true);
    expect(signals[1]?.aborted).toBe(false);

    resolvers[1]!(new Response(JSON.stringify(overrideSnapshot), { status: 200 }));
    await second;
    resolvers[0]!(new Response(JSON.stringify(defaultsSnapshot), { status: 200 }));
    await first;

    expect(controller.snapshot()).toEqual(overrideSnapshot);
    expect(controller.loading()).toBe(false);
    expect(controller.error()).toBe(false);
  });

  it("guards concurrent mutations and aborts an in-flight GET when saving", async () => {
    const signals: Array<AbortSignal | undefined> = [];
    const resolvers: Array<(res: Response) => void> = [];
    const f = vi.fn((_input: RequestInfo | URL, init?: RequestInit) => {
      signals.push(init?.signal ?? undefined);
      return new Promise<Response>((resolve) => {
        resolvers.push(resolve);
      });
    });

    const controller = createAiSettings({ endpoint: "/api/ai/settings", fetch: f });
    const getPromise = controller.refresh();
    const savePromise = controller.save({ provider: "openai", model: "gpt-x" });
    const ignoredReset = controller.reset();

    expect(signals[0]?.aborted).toBe(true);
    expect(f).toHaveBeenCalledTimes(2);
    expect(controller.saving()).toBe(true);

    resolvers[1]!(new Response(JSON.stringify(overrideSnapshot), { status: 200 }));
    await Promise.all([savePromise, ignoredReset]);
    resolvers[0]!(new Response(JSON.stringify(defaultsSnapshot), { status: 200 }));
    await getPromise;

    expect(controller.snapshot()).toEqual(overrideSnapshot);
    expect(controller.saving()).toBe(false);
  });

  it("sets error on non-2xx, invalid JSON, malformed snapshot, and network failures without corrupting snapshot", async () => {
    const f = vi
      .fn()
      .mockResolvedValueOnce(new Response(JSON.stringify(defaultsSnapshot), { status: 200 }))
      .mockResolvedValueOnce(new Response("RAW_INTERNAL_TRACE", { status: 502 }))
      .mockResolvedValueOnce(new Response("not-json", { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ invalid: true }), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify(null), { status: 200 }))
      .mockRejectedValueOnce(new Error("network down"))
      .mockResolvedValueOnce(new Response("PUT_ERR_SECRET", { status: 400 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ nope: 1 }), { status: 200 }))
      .mockRejectedValueOnce(new Error("delete down"));

    const controller = createAiSettings({ endpoint: "/api/ai/settings", fetch: f });
    await controller.refresh();
    expect(controller.snapshot()).toEqual(defaultsSnapshot);

    // Non-2xx GET
    await controller.refresh();
    expect(controller.error()).toBe(true);
    expect(controller.snapshot()).toEqual(defaultsSnapshot);

    // Invalid JSON GET
    await controller.refresh();
    expect(controller.error()).toBe(true);

    // Malformed object GET
    await controller.refresh();
    expect(controller.error()).toBe(true);

    // Null JSON GET
    await controller.refresh();
    expect(controller.error()).toBe(true);

    // Network failure GET
    await controller.refresh();
    expect(controller.error()).toBe(true);
    expect(controller.loading()).toBe(false);

    // Non-2xx PUT
    await controller.save({ provider: "openai", model: "gpt-x" });
    expect(controller.error()).toBe(true);
    expect(controller.saving()).toBe(false);

    // Malformed JSON PUT
    await controller.save({ provider: "openai", model: "gpt-x" });
    expect(controller.error()).toBe(true);

    // Network failure DELETE
    await controller.reset();
    expect(controller.error()).toBe(true);
    expect(controller.saving()).toBe(false);
    expect(controller.snapshot()).toEqual(defaultsSnapshot);
  });

  it("ignores late rejection when a GET is superseded", async () => {
    let rejectFirst!: (err: Error) => void;
    const f = vi
      .fn()
      .mockImplementationOnce(
        () =>
          new Promise<Response>((_resolve, reject) => {
            rejectFirst = reject;
          }),
      )
      .mockResolvedValueOnce(new Response(JSON.stringify(defaultsSnapshot), { status: 200 }));

    const controller = createAiSettings({ endpoint: "/api/ai/settings", fetch: f });
    const first = controller.refresh();
    const second = controller.refresh();
    await second;
    rejectFirst(new Error("aborted"));
    await first;

    expect(controller.error()).toBe(false);
    expect(controller.snapshot()).toEqual(defaultsSnapshot);
  });

  it("clears saving and loading cleanly when refresh runs during a pending save", async () => {
    const signals: Array<AbortSignal | undefined> = [];
    const resolvers: Array<(res: Response) => void> = [];
    const f = vi.fn((_input: RequestInfo | URL, init?: RequestInit) => {
      signals.push(init?.signal ?? undefined);
      return new Promise<Response>((resolve) => {
        resolvers.push(resolve);
      });
    });

    const controller = createAiSettings({ endpoint: "/api/ai/settings", fetch: f });

    // Order 1: save resolves first, in-flight refresh resolves second with stale snapshot
    const savePromise = controller.save({ provider: "openai", model: "gpt-x" });
    expect(controller.saving()).toBe(true);

    const refreshPromise = controller.refresh();
    expect(controller.saving()).toBe(true);
    expect(controller.loading()).toBe(true);
    expect(signals[0]?.aborted).toBe(false);
    expect(signals[1]?.aborted).toBe(false);

    resolvers[0]!(new Response(JSON.stringify(overrideSnapshot), { status: 200 }));
    await savePromise;
    expect(controller.saving()).toBe(false);
    expect(controller.loading()).toBe(true);
    expect(controller.snapshot()).toEqual(overrideSnapshot);

    resolvers[1]!(new Response(JSON.stringify(defaultsSnapshot), { status: 200 }));
    await refreshPromise;
    expect(controller.saving()).toBe(false);
    expect(controller.loading()).toBe(false);
    expect(controller.error()).toBe(false);
    expect(controller.snapshot()).toEqual(overrideSnapshot);

    // Order 2: refresh resolves first, pending reset resolves second
    const resetPromise = controller.reset();
    const secondRefresh = controller.refresh();
    expect(controller.saving()).toBe(true);
    expect(controller.loading()).toBe(true);

    resolvers[3]!(new Response(JSON.stringify(overrideSnapshot), { status: 200 }));
    await secondRefresh;
    expect(controller.loading()).toBe(false);
    expect(controller.saving()).toBe(true);

    resolvers[2]!(new Response(JSON.stringify(defaultsSnapshot), { status: 200 }));
    await resetPromise;
    expect(controller.saving()).toBe(false);
    expect(controller.loading()).toBe(false);
    expect(controller.error()).toBe(false);
    expect(controller.snapshot()).toEqual(defaultsSnapshot);
  });

  it("rejects malformed nested provider, catalog, quickPick, override, ladder, and timestamp payloads without corrupting snapshot", async () => {
    const invalidPayloads: unknown[] = [
      { ...defaultsSnapshot, updatedAt: "not-a-date" },
      { ...defaultsSnapshot, effectiveStatus: null },
      { ...defaultsSnapshot, effectiveStatus: [] },
      { ...defaultsSnapshot, effectiveStatus: { state: "unknown" } },
      { ...defaultsSnapshot, effectiveStatus: { state: "cooldown", cooldownUntil: "2026-02-30T00:00:00Z" } },
      { ...defaultsSnapshot, effectiveStatus: Object.assign(new Date(), { state: "ready" }) },
      { ...defaultsSnapshot, effective: { provider: "", model: "claude-x" } },
      { ...defaultsSnapshot, override: { provider: "openai", model: "   " } },
      { ...defaultsSnapshot, ladder: ["anthropic", 42] },
      { ...defaultsSnapshot, providers: [null] },
      { ...defaultsSnapshot, providers: [{ id: "anthropic", state: "broken" }] },
      { ...defaultsSnapshot, providers: [{ id: "anthropic", label: 123, state: "ready" }] },
      { ...defaultsSnapshot, providers: [{ id: "openai", state: "cooldown", cooldownUntil: "not-a-date" }] },
      { ...defaultsSnapshot, providers: [{ id: "anthropic", state: "ready", ladderIndex: Number.NaN }] },
      { ...defaultsSnapshot, providers: [{ id: "anthropic", state: "ready", ladderIndex: Number.POSITIVE_INFINITY }] },
      { ...defaultsSnapshot, catalog: [null] },
      { ...defaultsSnapshot, catalog: [{ provider: "openai", model: 123, capabilities: [] }] },
      { ...defaultsSnapshot, catalog: [{ provider: "openai", model: "gpt-x", label: 99, capabilities: [] }] },
      { ...defaultsSnapshot, catalog: [{ provider: "openai", model: "gpt-x", capabilities: "vision" }] },
      { ...defaultsSnapshot, catalog: [{ provider: "openai", model: "gpt-x", capabilities: ["vision", "audio"] }] },
      { ...defaultsSnapshot, quickPicks: [null] },
      { ...defaultsSnapshot, quickPicks: [{ id: 1, label: "A", provider: "openai", model: "gpt-x" }] },
      { ...defaultsSnapshot, quickPicks: [{ id: "a", label: "A", description: 42, provider: "openai", model: "gpt-x" }] },
      { ...defaultsSnapshot, quickPicks: [{ id: "a", label: "A", provider: "openai", model: "gpt-x", capabilities: ["invalid"] }] },
    ];

    let index = -1;
    const f = vi.fn(async () => {
      if (index === -1) {
        index = 0;
        return new Response(JSON.stringify(defaultsSnapshot), { status: 200 });
      }
      const payload = invalidPayloads[index++];
      return {
        ok: true,
        json: async () => payload,
      } as Response;
    });

    const controller = createAiSettings({ endpoint: "/api/ai/settings", fetch: f });
    await controller.refresh();
    expect(controller.snapshot()).toEqual(defaultsSnapshot);
    expect(controller.error()).toBe(false);

    for (let i = 0; i < invalidPayloads.length; i += 1) {
      await controller.refresh();
      expect(controller.error(), `payload index ${i} should set error`).toBe(true);
      expect(controller.snapshot(), `payload index ${i} must not corrupt snapshot`).toEqual(defaultsSnapshot);
    }
  });

  it("strictly validates ISO timestamps and rejects non-ISO or rolled-over calendar dates in updatedAt and cooldownUntil", async () => {
    const invalidTimestampPayloads: unknown[] = [
      { ...defaultsSnapshot, updatedAt: "1" },
      { ...defaultsSnapshot, updatedAt: "2026-02-31T00:00:00.000Z" },
      { ...defaultsSnapshot, updatedAt: "2026-02-29T00:00:00.000Z" },
      { ...defaultsSnapshot, updatedAt: "2026-12-06T25:00:00.000Z" },
      { ...defaultsSnapshot, updatedAt: "2026-12-06T21:00:00+25:00" },
      {
        ...defaultsSnapshot,
        providers: [{ id: "openai", state: "cooldown", cooldownUntil: "1" }],
      },
      {
        ...defaultsSnapshot,
        providers: [{ id: "openai", state: "cooldown", cooldownUntil: "2026-02-31T00:00:00.000Z" }],
      },
    ];
    const validOffsetSnapshot: AiSettingsSnapshot = {
      ...defaultsSnapshot,
      updatedAt: "2024-02-29T23:59:59.123456+02:30",
      providers: [
        { id: "openai", state: "cooldown", cooldownUntil: "2026-12-06T21:00:00-05:00" },
      ],
    };

    const responses: unknown[] = [defaultsSnapshot, ...invalidTimestampPayloads, validOffsetSnapshot];
    let index = 0;
    const f = vi.fn(async () => {
      const payload = responses[index++];
      return {
        ok: true,
        json: async () => payload,
      } as Response;
    });

    const controller = createAiSettings({ endpoint: "/api/ai/settings", fetch: f });
    await controller.refresh();
    expect(controller.snapshot()).toEqual(defaultsSnapshot);
    expect(controller.error()).toBe(false);

    for (let i = 0; i < invalidTimestampPayloads.length; i += 1) {
      await controller.refresh();
      expect(controller.error(), `invalid timestamp payload ${i} should set error`).toBe(true);
      expect(controller.snapshot()).toEqual(defaultsSnapshot);
    }

    await controller.refresh();
    expect(controller.error()).toBe(false);
    expect(controller.snapshot()).toEqual(validOffsetSnapshot);
  });

  it("accepts valid ISO timestamps in years 0000-0099 without shifting them to 1900-1999", async () => {
    const earlyYearSnapshot: AiSettingsSnapshot = {
      ...defaultsSnapshot,
      updatedAt: "0099-01-01T00:00:00.000Z",
      providers: [
        { id: "openai", state: "cooldown", cooldownUntil: "0000-02-29T00:00:00.000Z" },
      ],
    };
    const invalidEarlyLeapSnapshot: AiSettingsSnapshot = {
      ...defaultsSnapshot,
      updatedAt: "0099-02-29T00:00:00.000Z",
    };
    const f = vi
      .fn()
      .mockResolvedValueOnce(new Response(JSON.stringify(earlyYearSnapshot), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify(invalidEarlyLeapSnapshot), { status: 200 }));

    const controller = createAiSettings({ endpoint: "/api/ai/settings", fetch: f });
    await controller.refresh();
    expect(controller.error()).toBe(false);
    expect(controller.snapshot()).toEqual(earlyYearSnapshot);

    await controller.refresh();
    expect(controller.error()).toBe(true);
    expect(controller.snapshot()).toEqual(earlyYearSnapshot);
  });
});

describe("ModelPicker & ProviderStatusList edge cases", () => {
  it("syncs selection when current prop updates and respects saving state", async () => {
    const user = userEvent.setup();
    const onSave = vi.fn();
    const onReset = vi.fn();
    const [current, setCurrent] = createSignal(defaultsSnapshot.override);
    const [saving, setSaving] = createSignal(false);

    render(() => (
      <ModelPicker
        catalog={defaultsSnapshot.catalog}
        quickPicks={[
          { id: "bare", label: "Bare", provider: "opencode-go", model: "deepseek-v4" },
          ...defaultsSnapshot.quickPicks,
        ]}
        current={current()}
        source="override"
        saving={saving()}
        onSave={onSave}
        onReset={onReset}
      />
    ));

    // Quick pick without description or capabilities renders cleanly
    const bareCard = screen.getByText("Bare").closest('[role="radio"]');
    expect(bareCard).toBeInTheDocument();
    expect(bareCard).not.toHaveTextContent("Vision");

    // Reactive prop change updates checked state
    setCurrent({ provider: "openai", model: "gpt-x" });
    expect(screen.getByText("Coding").closest('[role="radio"]')).toHaveAttribute("aria-checked", "true");

    // Filter by provider and by label
    const search = screen.getByRole("textbox", { name: "Search models" });
    await user.type(search, "OPENCODE");
    expect(screen.getByText("deepseek-v4")).toBeInTheDocument();
    expect(screen.queryByText("gpt-x")).not.toBeInTheDocument();

    await user.clear(search);
    await user.type(search, "Claude Sonnet");
    expect(screen.getByText("claude-sonnet")).toBeInTheDocument();

    await user.click(screen.getByText("claude-sonnet"));
    expect(screen.getByRole("button", { name: "Save Override" })).toBeEnabled();

    setSaving(true);
    expect(screen.getByRole("button", { name: "Save Override" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Reset to Defaults" })).toBeDisabled();
  });

  it("handles unlisted providers, missing labels, cooldown without timestamp, and invalid time strings", () => {
    expect(formatCooldownTime("not-a-date")).toBe("not-a-date");
    expect(formatCooldownTime("2026-12-06T21:00:00.000Z")).toMatch(/\d{2}:\d{2}/);

    render(() => (
      <ProviderStatusList
        ladder={["openai", "openai"]}
        providers={[
          { id: "custom-a", state: "cooldown" },
          { id: "custom-c", state: "unconfigured" },
          { id: "custom-b", label: "Custom B", state: "ready", ladderIndex: 5 },
          { id: "openai", state: "ready" },
        ]}
      />
    ));

    const rows = screen.getAllByRole("listitem");
    expect(rows.map((row) => row.textContent?.trim().split(/\s+/)[0])).toEqual([
      "openai",
      "Custom",
      "custom-a",
      "custom-c",
    ]);
    expect(screen.queryByRole("button", { name: "Refresh" })).not.toBeInTheDocument();
    expect(screen.queryByRole("time")).not.toBeInTheDocument();
  });
});

describe("AiSettingsPanel edge cases", () => {
  it("shows unconfigured effective provider warning without a timestamp and handles empty props", () => {
    const unconfiguredSnapshot: AiSettingsSnapshot = {
      ...defaultsSnapshot,
      source: "override",
      effective: { provider: "opencode-go", model: "deepseek-v4" },
      override: { provider: "opencode-go", model: "deepseek-v4" },
    };
    const { unmount } = render(() => <AiSettingsPanel snapshot={unconfiguredSnapshot} />);
    const alert = screen.getByRole("alert");
    expect(alert).toHaveTextContent("currently unavailable");
    expect(within(alert).queryByRole("time")).not.toBeInTheDocument();
    unmount();

    const empty = render(() => <AiSettingsPanel />);
    expect(empty.container.firstElementChild).toHaveClass("grid", "gap-6");
  });

  it("shows inline error on failed mutation without hiding the loaded snapshot or leaking raw body", async () => {
    const user = userEvent.setup();
    const f = vi
      .fn()
      .mockResolvedValueOnce(new Response(JSON.stringify(defaultsSnapshot), { status: 200 }))
      .mockResolvedValueOnce(new Response("SENSITIVE_PUT_BODY", { status: 500 }));

    render(() => <AiSettingsPanel endpoint="/api/ai/settings" fetch={f} />);
    await screen.findByText("Deployment Defaults");

    await user.click(screen.getByText("gpt-x"));
    await user.click(screen.getByRole("button", { name: "Save Override" }));

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Could not update AI settings.");
    expect(within(alert).queryByRole("button", { name: "Try again" })).not.toBeInTheDocument();
    expect(screen.queryByText("SENSITIVE_PUT_BODY")).not.toBeInTheDocument();
    expect(screen.getByText("Deployment Defaults")).toBeInTheDocument();
  });

  it("shows load error with Try again on a failed subsequent refresh and recovers on retry", async () => {
    const user = userEvent.setup();
    const f = vi
      .fn()
      .mockResolvedValueOnce(new Response(JSON.stringify(defaultsSnapshot), { status: 200 }))
      .mockResolvedValueOnce(new Response("SECRET_REFRESH_BODY", { status: 500 }))
      .mockResolvedValueOnce(new Response(JSON.stringify(overrideSnapshot), { status: 200 }));

    render(() => <AiSettingsPanel endpoint="/api/ai/settings" fetch={f} />);
    await screen.findByText("Deployment Defaults");

    await user.click(screen.getByRole("button", { name: "Refresh" }));

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Could not load AI settings.");
    expect(alert).not.toHaveTextContent("Could not update AI settings.");
    expect(screen.queryByText("SECRET_REFRESH_BODY")).not.toBeInTheDocument();
    const retryButton = within(alert).getByRole("button", { name: "Try again" });
    expect(retryButton).toBeInTheDocument();

    await user.click(retryButton);
    await screen.findByText("Model Override");
    expect(screen.queryByText("Could not load AI settings.")).not.toBeInTheDocument();
    expect(f).toHaveBeenCalledTimes(3);
  });

  it("re-enables Save and Reset buttons when Refresh runs during a pending Save", async () => {
    const user = userEvent.setup();
    const resolvers: Array<(res: Response) => void> = [];
    let callIndex = 0;
    const f = vi.fn(() => {
      callIndex += 1;
      if (callIndex === 1) {
        return Promise.resolve(new Response(JSON.stringify(defaultsSnapshot), { status: 200 }));
      }
      return new Promise<Response>((resolve) => {
        resolvers.push(resolve);
      });
    });

    render(() => <AiSettingsPanel endpoint="/api/ai/settings" fetch={f} />);
    await screen.findByText("Deployment Defaults");

    await user.click(screen.getByText("gpt-x"));
    const saveButton = screen.getByRole("button", { name: "Save Override" });
    const resetButton = screen.getByRole("button", { name: "Reset to Defaults" });
    await user.click(saveButton);

    await waitFor(() => expect(saveButton).toBeDisabled());
    expect(resetButton).toBeDisabled();

    await user.click(screen.getByRole("button", { name: "Refresh" }));
    await waitFor(() => expect(resolvers.length).toBe(2));

    resolvers[0]!(new Response(JSON.stringify(overrideSnapshot), { status: 200 }));
    resolvers[1]!(new Response(JSON.stringify(defaultsSnapshot), { status: 200 }));

    await screen.findByText("Model Override");
    await waitFor(() => expect(resetButton).toBeEnabled());
    await user.click(screen.getByText("gpt-mini"));
    expect(saveButton).toBeEnabled();
  });

  it("re-fetches cleanly when endpoint changes and invokes external callbacks in controlled mode", async () => {
    const user = userEvent.setup();
    const [endpoint, setEndpoint] = createSignal("/api/ai/v1");
    const f = vi.fn(async (input: RequestInfo | URL) => {
      const snap = input === "/api/ai/v2" ? overrideSnapshot : defaultsSnapshot;
      return new Response(JSON.stringify(snap), { status: 200 });
    });

    const { unmount } = render(() => <AiSettingsPanel endpoint={endpoint()} fetch={f} />);
    await screen.findByText("Deployment Defaults");
    setEndpoint("/api/ai/v2");
    await screen.findByText("Model Override");
    expect(f).toHaveBeenCalledWith("/api/ai/v2", expect.anything());
    unmount();

    const onSave = vi.fn();
    const onReset = vi.fn();
    const onRefresh = vi.fn();
    render(() => (
      <AiSettingsPanel
        snapshot={overrideSnapshot}
        onSaveOverride={onSave}
        onResetOverride={onReset}
        onRefresh={onRefresh}
      />
    ));
    await user.click(screen.getByText("gpt-mini"));
    await user.click(screen.getByRole("button", { name: "Save Override" }));
    expect(onSave).toHaveBeenCalledWith({ provider: "openai", model: "gpt-mini" });
    await user.click(screen.getByRole("button", { name: "Reset to Defaults" }));
    expect(onReset).toHaveBeenCalledOnce();
    await user.click(screen.getByRole("button", { name: "Refresh" }));
    expect(onRefresh).toHaveBeenCalledOnce();
  });

  it("does not invoke external callbacks when endpoint save, reset, or refresh fails", async () => {
    const user = userEvent.setup();
    const onSave = vi.fn();
    const onReset = vi.fn();
    const onRefresh = vi.fn();
    const f = vi
      .fn()
      .mockResolvedValueOnce(new Response(JSON.stringify(overrideSnapshot), { status: 200 }))
      .mockResolvedValueOnce(new Response("PUT_FAIL", { status: 500 }))
      .mockResolvedValueOnce(new Response("DELETE_FAIL", { status: 500 }))
      .mockResolvedValueOnce(new Response("GET_FAIL", { status: 500 }));

    render(() => (
      <AiSettingsPanel
        endpoint="/api/ai/settings"
        fetch={f}
        onSaveOverride={onSave}
        onResetOverride={onReset}
        onRefresh={onRefresh}
      />
    ));
    await screen.findByText("Model Override");

    await user.click(screen.getByText("gpt-mini"));
    await user.click(screen.getByRole("button", { name: "Save Override" }));
    await screen.findByText("Could not update AI settings.");
    expect(onSave).not.toHaveBeenCalled();

    await user.click(screen.getByRole("button", { name: "Reset to Defaults" }));
    await waitFor(() => expect(f).toHaveBeenCalledTimes(3));
    expect(onReset).not.toHaveBeenCalled();

    await user.click(screen.getByRole("button", { name: "Refresh" }));
    await screen.findByText("Could not load AI settings.");
    expect(onRefresh).not.toHaveBeenCalled();
  });

  it("does not invoke external callbacks when endpoint changes mid-flight or panel unmounts", async () => {
    const user = userEvent.setup();
    const [endpoint, setEndpoint] = createSignal("/api/ai/v1");
    const cb1 = vi.fn();
    const cb2 = vi.fn();
    const [onSaveOverride, setOnSaveOverride] = createSignal<(o: { provider: string; model: string }) => void>(cb1);
    const onRefresh = vi.fn();

    let resolvePendingPut!: (res: Response) => void;
    let resolvePendingRefresh!: (res: Response) => void;
    const f = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const method = init?.method ?? "GET";
      if (input === "/api/ai/v1" && method === "GET") {
        return Promise.resolve(new Response(JSON.stringify(defaultsSnapshot), { status: 200 }));
      }
      if (input === "/api/ai/v1" && method === "PUT") {
        return new Promise<Response>((resolve) => {
          resolvePendingPut = resolve;
        });
      }
      if (input === "/api/ai/v2" && method === "GET") {
        if (f.mock.calls.filter((c) => c[0] === "/api/ai/v2").length === 1) {
          return Promise.resolve(new Response(JSON.stringify(overrideSnapshot), { status: 200 }));
        }
        return new Promise<Response>((resolve) => {
          resolvePendingRefresh = resolve;
        });
      }
      return Promise.resolve(new Response(JSON.stringify(defaultsSnapshot), { status: 200 }));
    });

    const { unmount } = render(() => (
      <AiSettingsPanel
        endpoint={endpoint()}
        fetch={f}
        onSaveOverride={(o) => onSaveOverride()(o)}
        onRefresh={onRefresh}
      />
    ));
    await screen.findByText("Deployment Defaults");

    await user.click(screen.getByText("gpt-x"));
    await user.click(screen.getByRole("button", { name: "Save Override" }));
    await waitFor(() => expect(resolvePendingPut).toBeDefined());

    // Switch endpoint and callback while PUT is still pending
    setOnSaveOverride(() => cb2);
    setEndpoint("/api/ai/v2");
    await screen.findByText("Model Override");

    // Stale PUT resolves with 200 OK after endpoint changed
    resolvePendingPut(new Response(JSON.stringify(overrideSnapshot), { status: 200 }));
    await Promise.resolve();
    await Promise.resolve();
    expect(cb1).not.toHaveBeenCalled();
    expect(cb2).not.toHaveBeenCalled();

    // Trigger refresh on v2, unmount mid-flight, then resolve
    await user.click(screen.getByRole("button", { name: "Refresh" }));
    await waitFor(() => expect(resolvePendingRefresh).toBeDefined());
    unmount();
    resolvePendingRefresh(new Response(JSON.stringify(overrideSnapshot), { status: 200 }));
    await Promise.resolve();
    await Promise.resolve();
    expect(onRefresh).not.toHaveBeenCalled();
  });

  it("disables actions while controlled async callbacks are pending and ignores overlapping calls", async () => {
    const user = userEvent.setup();
    let resolveSave!: () => void;
    let resolveReset!: () => void;
    let resolveRefresh!: () => void;

    const onSave = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          resolveSave = resolve;
        }),
    );
    const onReset = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          resolveReset = resolve;
        }),
    );
    const onRefresh = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          resolveRefresh = resolve;
        }),
    );

    render(() => (
      <AiSettingsPanel
        snapshot={overrideSnapshot}
        onSaveOverride={onSave}
        onResetOverride={onReset}
        onRefresh={onRefresh}
      />
    ));

    await user.click(screen.getByText("gpt-mini"));
    const saveBtn = screen.getByRole("button", { name: "Save Override" });
    const resetBtn = screen.getByRole("button", { name: "Reset to Defaults" });
    const refreshBtn = screen.getByRole("button", { name: "Refresh" });

    await user.click(saveBtn);
    expect(onSave).toHaveBeenCalledTimes(1);
    expect(saveBtn).toBeDisabled();
    expect(resetBtn).toBeDisabled();

    resolveSave();
    await waitFor(() => expect(saveBtn).toBeEnabled());
    expect(resetBtn).toBeEnabled();

    await user.click(resetBtn);
    expect(onReset).toHaveBeenCalledTimes(1);
    expect(saveBtn).toBeDisabled();
    expect(resetBtn).toBeDisabled();

    resolveReset();
    await waitFor(() => expect(resetBtn).toBeEnabled());

    await user.click(refreshBtn);
    expect(onRefresh).toHaveBeenCalledTimes(1);
    expect(refreshBtn).toBeDisabled();
    expect(screen.getByRole("status")).toBeInTheDocument();

    resolveRefresh();
    await waitFor(() => expect(refreshBtn).toBeEnabled());
  });

  it("catches rejected controlled callbacks and renders sanitized alerts without leaking error text", async () => {
    const user = userEvent.setup();
    const onSave = vi.fn().mockRejectedValue(new Error("SECRET_CONTROLLED_SAVE"));
    const onReset = vi.fn().mockRejectedValue(new Error("SECRET_CONTROLLED_RESET"));
    const onRefresh = vi
      .fn()
      .mockRejectedValueOnce(new Error("SECRET_CONTROLLED_REFRESH"))
      .mockResolvedValueOnce(undefined);

    render(() => (
      <AiSettingsPanel
        snapshot={overrideSnapshot}
        onSaveOverride={onSave}
        onResetOverride={onReset}
        onRefresh={onRefresh}
      />
    ));

    await user.click(screen.getByText("gpt-mini"));
    await user.click(screen.getByRole("button", { name: "Save Override" }));
    expect(await screen.findByText("Could not update AI settings.")).toBeInTheDocument();
    expect(screen.queryByText("SECRET_CONTROLLED_SAVE")).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Reset to Defaults" }));
    await waitFor(() => expect(onReset).toHaveBeenCalledTimes(1));
    expect(screen.getByText("Could not update AI settings.")).toBeInTheDocument();
    expect(screen.queryByText("SECRET_CONTROLLED_RESET")).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Refresh" }));
    expect(await screen.findByText("Could not load AI settings.")).toBeInTheDocument();
    expect(screen.queryByText("SECRET_CONTROLLED_REFRESH")).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(onRefresh).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(screen.queryByText("Could not load AI settings.")).not.toBeInTheDocument());
  });

  it("invokes external callbacks on successful endpoint save, reset, and refresh", async () => {
    const user = userEvent.setup();
    const onSave = vi.fn();
    const onReset = vi.fn();
    const onRefresh = vi.fn();
    let current: AiSettingsSnapshot = defaultsSnapshot;
    const f = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      const method = init?.method ?? "GET";
      if (method === "PUT") {
        const parsed = JSON.parse(String(init?.body)) as { provider: string; model: string };
        current = { ...overrideSnapshot, override: parsed, effective: parsed };
      }
      if (method === "DELETE") {
        current = defaultsSnapshot;
      }
      return new Response(JSON.stringify(current), { status: 200 });
    });

    render(() => (
      <AiSettingsPanel
        endpoint="/api/ai/settings"
        fetch={f}
        onSaveOverride={onSave}
        onResetOverride={onReset}
        onRefresh={onRefresh}
      />
    ));
    await screen.findByText("Deployment Defaults");

    await user.click(screen.getByText("gpt-x"));
    await user.click(screen.getByRole("button", { name: "Save Override" }));
    await waitFor(() => expect(onSave).toHaveBeenCalledWith({ provider: "openai", model: "gpt-x" }));

    await user.click(screen.getByRole("button", { name: "Reset to Defaults" }));
    await waitFor(() => expect(onReset).toHaveBeenCalledOnce());

    await user.click(screen.getByRole("button", { name: "Refresh" }));
    await waitFor(() => expect(onRefresh).toHaveBeenCalledOnce());
  });

  it("catches rejected endpoint callbacks without unhandled rejections and displays sanitized error alerts", async () => {
    const user = userEvent.setup();
    const unhandled: unknown[] = [];
    const onUnhandled = (reason: unknown) => {
      unhandled.push(reason);
    };
    process.on("unhandledRejection", onUnhandled);

    try {
      const onSave = vi.fn().mockRejectedValue(new Error("SECRET_ENDPOINT_SAVE"));
      const onReset = vi.fn(() => {
        throw new Error("SECRET_ENDPOINT_RESET");
      });
      const onRefresh = vi
        .fn()
        .mockRejectedValueOnce(new Error("SECRET_ENDPOINT_REFRESH"))
        .mockResolvedValueOnce(undefined);

      let current: AiSettingsSnapshot = defaultsSnapshot;
      const f = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
        const method = init?.method ?? "GET";
        if (method === "PUT") {
          const parsed = JSON.parse(String(init?.body)) as { provider: string; model: string };
          current = { ...overrideSnapshot, override: parsed, effective: parsed };
        }
        if (method === "DELETE") {
          current = defaultsSnapshot;
        }
        return new Response(JSON.stringify(current), { status: 200 });
      });

      render(() => (
        <AiSettingsPanel
          endpoint="/api/ai/settings"
          fetch={f}
          onSaveOverride={onSave}
          onResetOverride={onReset}
          onRefresh={onRefresh}
        />
      ));
      await screen.findByText("Deployment Defaults");

      // Save callback rejects asynchronously
      await user.click(screen.getByText("gpt-x"));
      await user.click(screen.getByRole("button", { name: "Save Override" }));
      expect(await screen.findByText("Could not update AI settings.")).toBeInTheDocument();
      expect(screen.queryByText("SECRET_ENDPOINT_SAVE")).not.toBeInTheDocument();
      expect(onSave).toHaveBeenCalledTimes(1);

      // Reset callback throws synchronously
      await user.click(screen.getByRole("button", { name: "Reset to Defaults" }));
      await waitFor(() => expect(onReset).toHaveBeenCalledTimes(1));
      expect(screen.getByText("Could not update AI settings.")).toBeInTheDocument();
      expect(screen.queryByText("SECRET_ENDPOINT_RESET")).not.toBeInTheDocument();

      // Refresh callback rejects asynchronously -> shows load alert with Try again
      await user.click(screen.getByRole("button", { name: "Refresh" }));
      expect(await screen.findByText("Could not load AI settings.")).toBeInTheDocument();
      expect(screen.queryByText("SECRET_ENDPOINT_REFRESH")).not.toBeInTheDocument();
      expect(onRefresh).toHaveBeenCalledTimes(1);

      // Retrying clears the error once callback resolves
      await user.click(screen.getByRole("button", { name: "Try again" }));
      await waitFor(() => expect(onRefresh).toHaveBeenCalledTimes(2));
      await waitFor(() => expect(screen.queryByText("Could not load AI settings.")).not.toBeInTheDocument());

      // Flush macrotask queue so any unhandledRejection would fire before assertion
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(unhandled).toEqual([]);
    } finally {
      process.off("unhandledRejection", onUnhandled);
    }
  });
});

describe("ModelPicker draft preservation and keyboard navigation", () => {
  it("preserves unsaved draft selection when refreshed with an equivalent override reference", async () => {
    const user = userEvent.setup();
    const [snap, setSnap] = createSignal<AiSettingsSnapshot>(overrideSnapshot);

    render(() => (
      <AiSettingsPanel snapshot={snap()} onSaveOverride={vi.fn()} onResetOverride={vi.fn()} />
    ));

    const group = screen.getByRole("radiogroup", { name: "Quick picks" });
    const [balancedCard, codingCard, visionCard] = within(group).getAllByRole("radio") as [
      HTMLElement,
      HTMLElement,
      HTMLElement,
    ];

    expect(codingCard).toHaveAttribute("aria-checked", "true");
    await user.click(visionCard);
    expect(visionCard).toHaveAttribute("aria-checked", "true");
    expect(screen.getByRole("button", { name: "Save Override" })).toBeEnabled();

    // Refresh with a cloned snapshot having the exact same override values
    setSnap({
      ...overrideSnapshot,
      override: { provider: "openai", model: "gpt-x" },
      updatedAt: "2026-12-06T20:05:00.000Z",
    });

    expect(visionCard).toHaveAttribute("aria-checked", "true");
    expect(screen.getByRole("button", { name: "Save Override" })).toBeEnabled();

    // Real persisted override change updates the draft
    setSnap({
      ...overrideSnapshot,
      override: { provider: "anthropic", model: "claude-x" },
      effective: { provider: "anthropic", model: "claude-x" },
    });
    expect(balancedCard).toHaveAttribute("aria-checked", "true");
  });

  it("supports WAI-ARIA roving tabindex and Arrow/Home/End keyboard navigation across quick picks", async () => {
    const user = userEvent.setup();
    render(() => (
      <ModelPicker
        catalog={defaultsSnapshot.catalog}
        quickPicks={defaultsSnapshot.quickPicks}
        current={null}
        source="defaults"
        onSave={vi.fn()}
        onReset={vi.fn()}
      />
    ));

    const group = screen.getByRole("radiogroup", { name: "Quick picks" });
    const radios = within(group).getAllByRole("radio");
    expect(radios).toHaveLength(3);

    // None checked -> index 0 gets tabIndex 0, others -1
    expect(radios[0]).toHaveAttribute("tabindex", "0");
    expect(radios[1]).toHaveAttribute("tabindex", "-1");
    expect(radios[2]).toHaveAttribute("tabindex", "-1");

    radios[0]!.focus();
    expect(radios[0]).toHaveFocus();

    await user.keyboard("{ArrowRight}");
    expect(radios[1]).toHaveAttribute("aria-checked", "true");
    expect(radios[1]).toHaveAttribute("tabindex", "0");
    expect(radios[0]).toHaveAttribute("tabindex", "-1");
    expect(radios[1]).toHaveFocus();

    await user.keyboard("{ArrowDown}");
    expect(radios[2]).toHaveAttribute("aria-checked", "true");
    expect(radios[2]).toHaveAttribute("tabindex", "0");
    expect(radios[2]).toHaveFocus();

    // Wrap forward
    await user.keyboard("{ArrowRight}");
    expect(radios[0]).toHaveAttribute("aria-checked", "true");
    expect(radios[0]).toHaveAttribute("tabindex", "0");
    expect(radios[0]).toHaveFocus();

    // Wrap backward
    await user.keyboard("{ArrowLeft}");
    expect(radios[2]).toHaveAttribute("aria-checked", "true");
    expect(radios[2]).toHaveAttribute("tabindex", "0");
    expect(radios[2]).toHaveFocus();

    await user.keyboard("{ArrowUp}");
    expect(radios[1]).toHaveAttribute("aria-checked", "true");
    expect(radios[1]).toHaveAttribute("tabindex", "0");
    expect(radios[1]).toHaveFocus();

    await user.keyboard("{Home}");
    expect(radios[0]).toHaveAttribute("aria-checked", "true");
    expect(radios[0]).toHaveAttribute("tabindex", "0");
    expect(radios[0]).toHaveFocus();

    await user.keyboard("{End}");
    expect(radios[2]).toHaveAttribute("aria-checked", "true");
    expect(radios[2]).toHaveAttribute("tabindex", "0");
    expect(radios[2]).toHaveFocus();
  });

  it("keeps a single checked radio and aligned roving tabindex when quick picks share a provider/model", async () => {
    const user = userEvent.setup();
    const sharedQuickPicks = [
      { id: "fast-default", label: "Fast Default", provider: "openai", model: "gpt-x" },
      { id: "coding-alias", label: "Coding Alias", provider: "openai", model: "gpt-x" },
      { id: "vision", label: "Vision", provider: "anthropic", model: "claude-x" },
    ];

    render(() => (
      <ModelPicker
        catalog={defaultsSnapshot.catalog}
        quickPicks={sharedQuickPicks}
        current={{ provider: "openai", model: "gpt-x" }}
        source="override"
        onSave={vi.fn()}
        onReset={vi.fn()}
      />
    ));

    const group = screen.getByRole("radiogroup", { name: "Quick picks" });
    const radios = within(group).getAllByRole("radio");
    expect(radios).toHaveLength(3);

    // Initially only the first matching quick pick is checked and focusable
    expect(radios.filter((r) => r.getAttribute("aria-checked") === "true")).toHaveLength(1);
    expect(radios[0]).toHaveAttribute("aria-checked", "true");
    expect(radios[0]).toHaveAttribute("tabindex", "0");
    expect(radios[1]).toHaveAttribute("aria-checked", "false");
    expect(radios[1]).toHaveAttribute("tabindex", "-1");
    expect(radios[2]).toHaveAttribute("aria-checked", "false");
    expect(radios[2]).toHaveAttribute("tabindex", "-1");

    // ArrowRight from radio 0 moves checked, tabIndex=0, and focus to radio 1 (same provider/model)
    radios[0]!.focus();
    await user.keyboard("{ArrowRight}");
    expect(radios.filter((r) => r.getAttribute("aria-checked") === "true")).toHaveLength(1);
    expect(radios[0]).toHaveAttribute("aria-checked", "false");
    expect(radios[0]).toHaveAttribute("tabindex", "-1");
    expect(radios[1]).toHaveAttribute("aria-checked", "true");
    expect(radios[1]).toHaveAttribute("tabindex", "0");
    expect(document.activeElement).toBe(radios[1]);

    // ArrowLeft moves cleanly back to radio 0
    await user.keyboard("{ArrowLeft}");
    expect(radios.filter((r) => r.getAttribute("aria-checked") === "true")).toHaveLength(1);
    expect(radios[0]).toHaveAttribute("aria-checked", "true");
    expect(radios[0]).toHaveAttribute("tabindex", "0");
    expect(radios[1]).toHaveAttribute("aria-checked", "false");
    expect(radios[1]).toHaveAttribute("tabindex", "-1");
    expect(document.activeElement).toBe(radios[0]);

    // Clicking the second shared quick pick selects only that radio
    await user.click(radios[1]!);
    expect(radios.filter((r) => r.getAttribute("aria-checked") === "true")).toHaveLength(1);
    expect(radios[1]).toHaveAttribute("aria-checked", "true");
    expect(radios[1]).toHaveAttribute("tabindex", "0");
    expect(radios[0]).toHaveAttribute("aria-checked", "false");
    expect(radios[0]).toHaveAttribute("tabindex", "-1");

    // Selecting the same model from the catalog clears activePickIndex and falls back to the first matching pick
    await user.click(screen.getByText("gpt-x"));
    expect(radios.filter((r) => r.getAttribute("aria-checked") === "true")).toHaveLength(1);
    expect(radios[0]).toHaveAttribute("aria-checked", "true");
    expect(radios[0]).toHaveAttribute("tabindex", "0");
    expect(radios[1]).toHaveAttribute("aria-checked", "false");
    expect(radios[1]).toHaveAttribute("tabindex", "-1");
  });

  it("keeps aria-checked, roving tabindex, and keyboard focus aligned when quick picks share both id and provider/model", async () => {
    const user = userEvent.setup();
    const duplicateQuickPicks = [
      { id: "dup", label: "Primary Duplicate", provider: "openai", model: "gpt-x" },
      { id: "dup", label: "Secondary Duplicate", provider: "openai", model: "gpt-x" },
      { id: "vision", label: "Vision", provider: "anthropic", model: "claude-x" },
    ];

    render(() => (
      <ModelPicker
        catalog={defaultsSnapshot.catalog}
        quickPicks={duplicateQuickPicks}
        current={{ provider: "openai", model: "gpt-x" }}
        source="override"
        onSave={vi.fn()}
        onReset={vi.fn()}
      />
    ));

    const group = screen.getByRole("radiogroup", { name: "Quick picks" });
    const radios = within(group).getAllByRole("radio");
    expect(radios).toHaveLength(3);

    // Initially radio 0 is checked and focusable
    expect(radios[0]).toHaveAttribute("aria-checked", "true");
    expect(radios[0]).toHaveAttribute("tabindex", "0");
    expect(radios[1]).toHaveAttribute("aria-checked", "false");
    expect(radios[1]).toHaveAttribute("tabindex", "-1");

    // ArrowRight from radio 0 moves checked, tabIndex=0, and focus to radio 1 (same id AND provider/model)
    radios[0]!.focus();
    await user.keyboard("{ArrowRight}");
    expect(radios.filter((r) => r.getAttribute("aria-checked") === "true")).toHaveLength(1);
    expect(radios[0]).toHaveAttribute("aria-checked", "false");
    expect(radios[0]).toHaveAttribute("tabindex", "-1");
    expect(radios[1]).toHaveAttribute("aria-checked", "true");
    expect(radios[1]).toHaveAttribute("tabindex", "0");
    expect(document.activeElement).toBe(radios[1]);

    // Clicking radio 0 then clicking radio 1 selects the exact clicked radio
    await user.click(radios[0]!);
    expect(radios[0]).toHaveAttribute("aria-checked", "true");
    expect(radios[0]).toHaveAttribute("tabindex", "0");
    expect(radios[1]).toHaveAttribute("aria-checked", "false");
    expect(radios[1]).toHaveAttribute("tabindex", "-1");

    await user.click(radios[1]!);
    expect(radios.filter((r) => r.getAttribute("aria-checked") === "true")).toHaveLength(1);
    expect(radios[1]).toHaveAttribute("aria-checked", "true");
    expect(radios[1]).toHaveAttribute("tabindex", "0");
    expect(radios[0]).toHaveAttribute("aria-checked", "false");
    expect(radios[0]).toHaveAttribute("tabindex", "-1");
  });

  it("keeps the selected quick pick checked and focusable when shared-model quick picks are reordered", async () => {
    const user = userEvent.setup();
    const pickA = { id: "fast-default", label: "Fast Default", provider: "openai", model: "gpt-x" };
    const pickB = { id: "coding-alias", label: "Coding Alias", provider: "openai", model: "gpt-x" };
    const [quickPicks, setQuickPicks] = createSignal([pickA, pickB]);

    render(() => (
      <ModelPicker
        catalog={defaultsSnapshot.catalog}
        quickPicks={quickPicks()}
        current={{ provider: "openai", model: "gpt-x" }}
        source="override"
        onSave={vi.fn()}
        onReset={vi.fn()}
      />
    ));

    const group = screen.getByRole("radiogroup", { name: "Quick picks" });
    const cardA = within(group).getByText("Fast Default").closest('[role="radio"]') as HTMLElement;
    const cardB = within(group).getByText("Coding Alias").closest('[role="radio"]') as HTMLElement;

    await user.click(cardB);
    expect(cardB).toHaveAttribute("aria-checked", "true");
    expect(cardB).toHaveAttribute("tabindex", "0");
    expect(cardA).toHaveAttribute("aria-checked", "false");
    expect(cardA).toHaveAttribute("tabindex", "-1");

    // Reorder [A, B] -> [B, A]
    setQuickPicks([pickB, pickA]);

    const reorderedB = within(group).getByText("Coding Alias").closest('[role="radio"]') as HTMLElement;
    const reorderedA = within(group).getByText("Fast Default").closest('[role="radio"]') as HTMLElement;
    expect(reorderedB).toHaveAttribute("aria-checked", "true");
    expect(reorderedB).toHaveAttribute("tabindex", "0");
    expect(reorderedA).toHaveAttribute("aria-checked", "false");
    expect(reorderedA).toHaveAttribute("tabindex", "-1");

    // Removing the active pick id falls back to the first pick matching the selected model
    setQuickPicks([pickA]);
    const remainingA = within(group).getByText("Fast Default").closest('[role="radio"]') as HTMLElement;
    expect(remainingA).toHaveAttribute("aria-checked", "true");
    expect(remainingA).toHaveAttribute("tabindex", "0");

    // Duplicate IDs stay disambiguated by occurrence and fall back to the first matching ID if count shrinks
    const dup0 = { id: "dup", label: "Dup First", provider: "openai", model: "gpt-x" };
    const dup1 = { id: "dup", label: "Dup Second", provider: "openai", model: "gpt-x" };
    setQuickPicks([pickA, dup0, dup1]);
    await user.click(within(group).getByText("Dup Second").closest('[role="radio"]') as HTMLElement);
    expect(within(group).getByText("Dup Second").closest('[role="radio"]')).toHaveAttribute("aria-checked", "true");

    setQuickPicks([pickA, dup0]);
    expect(within(group).getByText("Dup First").closest('[role="radio"]')).toHaveAttribute("aria-checked", "true");
    expect(within(group).getByText("Dup First").closest('[role="radio"]')).toHaveAttribute("tabindex", "0");
    expect(within(group).getByText("Fast Default").closest('[role="radio"]')).toHaveAttribute("aria-checked", "false");
  });

  it("calls globalThis.fetch with globalThis as its receiver when opts.fetch is omitted", async () => {
    let boundToGlobalThis = false;
    const strictFetch = function (this: unknown): Promise<Response> {
      boundToGlobalThis = this === globalThis;
      if (!boundToGlobalThis) {
        return Promise.reject(new TypeError("Illegal invocation"));
      }
      return Promise.resolve(Response.json(defaultsSnapshot));
    };
    vi.stubGlobal("fetch", strictFetch);
    try {
      let dispose!: () => void;
      const ctrl = createRoot((d) => {
        dispose = d;
        return createAiSettings({ endpoint: "/api/ai/settings" });
      });
      await ctrl.refresh();
      expect(ctrl.snapshot()).toEqual(defaultsSnapshot);
      expect(boundToGlobalThis).toBe(true);
      expect(ctrl.error()).toBe(false);
      dispose();
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

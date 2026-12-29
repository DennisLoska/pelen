import { render, screen, waitFor, within } from "@solidjs/testing-library";
import { userEvent } from "@testing-library/user-event";
import { createEffect, createRoot, createSignal } from "solid-js";
import { axe } from "vitest-axe";
import { describe, expect, it, vi } from "vitest";
import type {
  AiLadderClient,
  AiLadderState,
  AiLadderWrite,
  AiModelsClient,
  AiProviderModels,
  AiSettingsClient,
  AiSettingsSnapshot,
} from "../../src/chat/index.js";
import { AiSettingsPanel, type AiSettingsPanelProps } from "../../src/ui/ai/ai-settings-panel.js";
import {
  createAiSettings,
  type AiSettingsController,
} from "../../src/ui/ai/create-ai-settings.js";
import { ModelPicker } from "../../src/ui/ai/model-picker.js";
import { formatCooldownTime, ProviderStatusList } from "../../src/ui/ai/provider-status-list.js";
import { isAiSettingsSnapshot } from "../../src/ui/ai/validate-snapshot.js";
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
    expect(group.querySelector(".grid")).toHaveClass(
      "grid",
      "grid-cols-[repeat(auto-fit,minmax(min(100%,13rem),1fr))]",
    );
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
    const user = userEvent.setup();
    const firstRefresh = vi.fn();
    const secondRefresh = vi.fn();
    const [onRefresh, setOnRefresh] = createSignal<() => void>(firstRefresh);
    const [refreshing, setRefreshing] = createSignal(false);
    render(() => (
      <ProviderStatusList
        providers={defaultsSnapshot.providers}
        ladder={defaultsSnapshot.ladder}
        onRefresh={onRefresh()}
        refreshing={refreshing()}
      />
    ));
    const refreshButton = screen.getByRole("button", { name: "Refresh" });
    const list = screen.getByRole("list");
    expect(refreshButton.parentElement).toHaveClass("flex", "justify-end");
    expect(list.parentElement).toContainElement(refreshButton);
    await user.click(refreshButton);
    expect(firstRefresh).toHaveBeenCalledOnce();

    setOnRefresh(() => secondRefresh);
    await user.click(refreshButton);
    expect(secondRefresh).toHaveBeenCalledOnce();

    setRefreshing(true);
    expect(refreshButton).toBeDisabled();
    expect(screen.getByRole("status")).toHaveTextContent("Refreshing");
  });
});

describe("AiSettingsPanel Providers header refresh", () => {
  it("aligns the Refresh button on the same row as the Providers heading instead of inside ProviderStatusList", async () => {
    const user = userEvent.setup();
    let resolveRefresh!: () => void;
    const onRefresh = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          resolveRefresh = resolve;
        }),
    );

    const { container } = render(() => (
      <AiSettingsPanel snapshot={defaultsSnapshot} onRefresh={onRefresh} />
    ));

    const heading = screen.getByRole("heading", { name: "Providers" });
    const refreshButtons = screen.getAllByRole("button", { name: "Refresh" });
    expect(refreshButtons).toHaveLength(1);
    const refreshButton = refreshButtons[0]!;

    const headerRow = heading.parentElement;
    expect(headerRow).not.toBeNull();
    expect(headerRow).toContainElement(refreshButton);
    expect(headerRow).toHaveClass("flex", "flex-wrap", "items-center", "justify-between");

    const cardHeader = headerRow!.parentElement!;
    const providersCard = cardHeader.parentElement!;
    expect(
      within(cardHeader).getByText("Provider availability in fallback ladder order."),
    ).toBeInTheDocument();
    const providersList = within(providersCard).getByRole("list");
    expect(providersList.parentElement).not.toContainElement(refreshButton);

    await user.click(refreshButton);
    expect(onRefresh).toHaveBeenCalledOnce();
    expect(refreshButton).toBeDisabled();
    expect(within(refreshButton).getByRole("status")).toHaveTextContent("Refreshing");
    expect(await axe(container)).toHaveNoViolations();

    resolveRefresh();
    await waitFor(() => expect(refreshButton).toBeEnabled());
    expect(within(refreshButton).queryByRole("status")).not.toBeInTheDocument();
  });

  it("omits the Refresh button from the Providers header in controlled mode without onRefresh", () => {
    render(() => <AiSettingsPanel snapshot={defaultsSnapshot} />);
    expect(screen.getByRole("heading", { name: "Providers" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Refresh" })).not.toBeInTheDocument();
  });

  it("hides the Providers header and Refresh button when sections.providers is false", () => {
    render(() => (
      <AiSettingsPanel
        snapshot={defaultsSnapshot}
        onRefresh={vi.fn()}
        sections={{ providers: false }}
      />
    ));
    expect(screen.queryByRole("heading", { name: "Providers" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Refresh" })).not.toBeInTheDocument();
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

const ladderProviders = defaultsSnapshot.providers;

const ladderSettings: AiLadderState = {
  revision: "rev-1",
  deployment: [
    { provider: "anthropic", model: "claude-sonnet-5-5" },
    { provider: "openai", model: "gpt-6.2-sol" },
  ],
  saved: [
    { provider: "openai", model: "gpt-6.2-sol" },
    { provider: "anthropic", model: "claude-sonnet-5-5" },
  ],
  invalid: false,
};

const ladderSnapshot: AiSettingsSnapshot = {
  ...defaultsSnapshot,
  providers: ladderProviders,
  ladderSettings,
};

const ladderResetSnapshot: AiSettingsSnapshot = {
  ...ladderSnapshot,
  effective: { provider: "anthropic", model: "claude-haiku-5-5" },
  updatedAt: "2026-12-13T10:05:00.000Z",
  ladderSettings: { ...ladderSettings, revision: "rev-2", saved: null },
};

const providerModelsPayload: AiProviderModels = {
  provider: "openai",
  models: [
    {
      provider: "openai",
      model: "gpt-6.2-sol",
      label: "GPT-6.2 Sol",
      capabilities: ["tools"],
      source: "live",
    },
  ],
  issues: [],
  checkedAt: "2026-12-13T10:00:00.000Z",
};

type LadderController = AiSettingsController & {
  ladder?: AiLadderClient;
  applySnapshot?: (snapshot: AiSettingsSnapshot) => void;
};

type LadderEndpoints = { ladder: string; models: string };

function ladderOptions(
  endpoint: string,
  fetchImpl: typeof fetch,
  ladderEndpoints?: LadderEndpoints,
): Parameters<typeof createAiSettings>[0] {
  return {
    endpoint,
    fetch: fetchImpl,
    ...(ladderEndpoints !== undefined ? { ladderEndpoints } : {}),
  } as unknown as Parameters<typeof createAiSettings>[0];
}

function ladderClientStub(overrides: Partial<AiLadderClient> = {}) {
  const save = vi.fn(async (input: AiLadderWrite) => {
    void input;
    return ladderResetSnapshot;
  });
  const models = vi.fn(async (provider: string) => {
    void provider;
    return providerModelsPayload;
  });
  const refreshModels = vi.fn(async (provider: string) => {
    void provider;
    return providerModelsPayload;
  });
  const client: AiLadderClient = { save, models, refreshModels, ...overrides };
  return { client, save, models, refreshModels };
}

describe("isAiSettingsSnapshot ladderSettings validation", () => {
  it("validates optional ladderSettings, unique provider and model pairs, route shapes, and policy-drift routes", () => {
    expect(isAiSettingsSnapshot(ladderSnapshot)).toBe(true);

    const driftSnapshot: AiSettingsSnapshot = {
      ...ladderSnapshot,
      ladderSettings: {
        revision: "rev-9",
        deployment: [{ provider: "openai", model: "gpt-6.2-sol" }],
        saved: [{ provider: "legacy-vendor", model: "gpt-6-luna" }],
        invalid: true,
      },
    };
    expect(isAiSettingsSnapshot(driftSnapshot)).toBe(true);

    const invalidLadderSettings: unknown[] = [
      { deployment: ladderSettings.deployment, saved: null, invalid: false },
      { revision: "", deployment: ladderSettings.deployment, saved: null, invalid: false },
      { revision: 42, deployment: ladderSettings.deployment, saved: null, invalid: false },
      { revision: "rev-1", deployment: null, saved: null, invalid: false },
      { revision: "rev-1", deployment: "anthropic", saved: null, invalid: false },
      { revision: "rev-1", deployment: [null], saved: null, invalid: false },
      { revision: "rev-1", deployment: [{ provider: "anthropic" }], saved: null, invalid: false },
      {
        revision: "rev-1",
        deployment: [{ provider: "anthropic", model: "   " }],
        saved: null,
        invalid: false,
      },
      {
        revision: "rev-1",
        deployment: [{ provider: "anthropic", model: 7 }],
        saved: null,
        invalid: false,
      },
      {
        revision: "rev-1",
        deployment: [
          { provider: "anthropic", model: "claude-sonnet-5-5" },
          { provider: "anthropic", model: "claude-sonnet-5-5" },
        ],
        saved: null,
        invalid: false,
      },
      { revision: "rev-1", deployment: ladderSettings.deployment, saved: {}, invalid: false },
      {
        revision: "rev-1",
        deployment: ladderSettings.deployment,
        saved: [
          { provider: "openai", model: "gpt-6.2-sol" },
          { provider: "openai", model: "gpt-6.2-sol" },
        ],
        invalid: false,
      },
      { revision: "rev-1", deployment: ladderSettings.deployment, saved: null, invalid: "no" },
    ];

    for (const [index, value] of invalidLadderSettings.entries()) {
      expect(
        isAiSettingsSnapshot({ ...ladderSnapshot, ladderSettings: value }),
        `ladderSettings index ${index} should be rejected`,
      ).toBe(false);
    }
  });
});

describe("isAiProviderModels guard", () => {
  it("validates provider model payloads, source and issue enums, timestamps, and the expected provider", async () => {
    const mod = (await import("../../src/ui/ai/validate-snapshot.js")) as unknown as {
      isAiProviderModels?: (value: unknown, expectedProvider?: string) => boolean;
    };
    expect(typeof mod.isAiProviderModels).toBe("function");
    const guard = mod.isAiProviderModels as (value: unknown, expectedProvider?: string) => boolean;

    expect(guard(providerModelsPayload)).toBe(true);
    expect(guard(providerModelsPayload, "openai")).toBe(true);
    expect(guard(providerModelsPayload, "anthropic")).toBe(false);
    expect(guard({ ...providerModelsPayload, checkedAt: null })).toBe(true);
    expect(guard({ ...providerModelsPayload, provider: "" })).toBe(false);
    expect(guard({ ...providerModelsPayload, checkedAt: "not-a-date" })).toBe(false);
    expect(guard({ ...providerModelsPayload, checkedAt: undefined })).toBe(false);
    expect(guard({ ...providerModelsPayload, models: [null] })).toBe(false);
    expect(
      guard({
        ...providerModelsPayload,
        models: [{ ...providerModelsPayload.models[0], source: "cache" }],
      }),
    ).toBe(false);
    expect(guard({ ...providerModelsPayload, issues: ["invalid"] })).toBe(false);
    expect(guard({ ...providerModelsPayload, issues: "timeout" })).toBe(false);
  });
});

describe("createAiSettings ladder client (HTTP mode)", () => {
  it("saves, loads, and refreshes provider models over the derived ladder endpoints", async () => {
    const calls: Array<{ url: string; method: string; body?: string }> = [];
    const f = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? "GET";
      calls.push({
        url,
        method,
        body: typeof init?.body === "string" ? init.body : undefined,
      });
      if (url.endsWith("/ladder")) {
        return Response.json(ladderResetSnapshot);
      }
      return Response.json(providerModelsPayload);
    });

    const controller = createAiSettings(
      ladderOptions("/api/ai/settings", f),
    ) as LadderController;
    expect(controller.ladder).toBeDefined();

    const saved = await controller.ladder!.save({ expectedRevision: "rev-1", routes: null });
    expect(saved).toEqual(ladderResetSnapshot);
    await controller.ladder!.models("openai");
    await controller.ladder!.refreshModels("openai");

    expect(calls[0]).toMatchObject({
      url: "/api/ai/settings/ladder",
      method: "PUT",
      body: JSON.stringify({ expectedRevision: "rev-1", routes: null }),
    });
    expect(calls[1]).toMatchObject({
      url: "/api/ai/settings/ladder/models?provider=openai",
      method: "GET",
    });
    expect(calls[2]).toMatchObject({
      url: "/api/ai/settings/ladder/models",
      method: "POST",
      body: JSON.stringify({ provider: "openai" }),
    });
    expect(controller.snapshot()).toEqual(ladderResetSnapshot);
  });

  it("derives ladder endpoints from the API base and honors explicit ladderEndpoints", async () => {
    const f = vi.fn(async (input: RequestInfo | URL) => {
      if (String(input).includes("/ladder/models")) {
        return Response.json(providerModelsPayload);
      }
      return Response.json(ladderResetSnapshot);
    });
    const derived = createAiSettings({
      apiBase: "/api",
      fetch: f,
    } as unknown as Parameters<typeof createAiSettings>[0]) as LadderController;
    await derived.ladder!.models("openai");
    expect(f).toHaveBeenLastCalledWith(
      "/api/ai/settings/ladder/models?provider=openai",
      expect.anything(),
    );

    const explicit = vi.fn(async (input: RequestInfo | URL) => {
      if (String(input).includes("/models")) {
        return Response.json(providerModelsPayload);
      }
      return Response.json(ladderResetSnapshot);
    });
    const custom = createAiSettings(
      ladderOptions("/api/ai/settings", explicit, {
        ladder: "/custom/ladder",
        models: "/custom/models",
      }),
    ) as LadderController;
    await custom.ladder!.models("openai");
    await custom.ladder!.save({ expectedRevision: "rev-1", routes: null });
    expect(explicit.mock.calls.map((call) => String(call[0]))).toEqual([
      "/custom/models?provider=openai",
      "/custom/ladder",
    ]);
  });

  it("query-encodes the provider id when loading models", async () => {
    const f = vi.fn(async (input: RequestInfo | URL) => {
      void input;
      return Response.json({ ...providerModelsPayload, provider: "open ai" });
    });
    const controller = createAiSettings(
      ladderOptions("/api/ai/settings", f),
    ) as LadderController;

    await controller.ladder!.models("open ai");

    expect(String(f.mock.calls[0]![0])).toMatch(/\/ladder\/models\?provider=open(%20|\+)ai$/);
  });

  it("rejects with fixed client-safe errors that expose the HTTP status", async () => {
    const f = vi
      .fn()
      .mockResolvedValueOnce(new Response("SECRET_MODELS_BODY", { status: 500 }))
      .mockResolvedValueOnce(new Response("SECRET_LADDER_CONFLICT", { status: 409 }))
      .mockResolvedValueOnce(new Response("SECRET_REFRESH_BODY", { status: 400 }));
    const controller = createAiSettings(
      ladderOptions("/api/ai/settings", f),
    ) as LadderController;

    const modelsError = await controller.ladder!.models("openai").catch((error: unknown) => error);
    expect(modelsError).toBeInstanceOf(Error);
    expect((modelsError as { status?: number }).status).toBe(500);
    expect(String((modelsError as Error).message)).not.toContain("SECRET_MODELS_BODY");
    expect(String((modelsError as Error).message).length).toBeGreaterThan(0);

    const saveError = await controller
      .ladder!.save({ expectedRevision: "rev-1", routes: null })
      .catch((error: unknown) => error);
    expect((saveError as { status?: number }).status).toBe(409);
    expect(String((saveError as Error).message)).not.toContain("SECRET_LADDER_CONFLICT");

    const refreshError = await controller.ladder!.refreshModels("openai").catch(
      (error: unknown) => error,
    );
    expect((refreshError as { status?: number }).status).toBe(400);
    expect(String((refreshError as Error).message)).not.toContain("SECRET_REFRESH_BODY");
  });

  it("keeps a newer Ladder save and applySnapshot over an older in-flight GET", async () => {
    const getResolvers: Array<(response: Response) => void> = [];
    const f = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? "GET";
      if (url === "/api/ai/settings" && method === "GET") {
        return new Promise<Response>((resolve) => {
          getResolvers.push(resolve);
        });
      }
      return Promise.resolve(Response.json(ladderResetSnapshot));
    });

    const controller = createAiSettings(
      ladderOptions("/api/ai/settings", f),
    ) as LadderController;

    const pendingGet = controller.refresh();
    const saved = await controller.ladder!.save({
      expectedRevision: "rev-1",
      routes: [{ provider: "openai", model: "gpt-6-luna" }],
    });
    getResolvers[0]!(Response.json(defaultsSnapshot));
    await pendingGet;
    expect(controller.snapshot()).toEqual(saved);
    expect(saved).toEqual(ladderResetSnapshot);

    const secondGet = controller.refresh();
    controller.applySnapshot!(ladderSnapshot);
    getResolvers[1]!(Response.json(defaultsSnapshot));
    await secondGet;
    expect(controller.snapshot()).toEqual(ladderSnapshot);
  });

  it("prevents a delayed Model Override or Ladder write from overwriting a newer committed snapshot", async () => {
    const rev0OverrideSnapshot: AiSettingsSnapshot = {
      ...overrideSnapshot,
      ladderSettings: { ...ladderSettings, revision: "rev-0", saved: null },
    };
    const rev1LadderSnapshot: AiSettingsSnapshot = {
      ...ladderSnapshot,
      ladderSettings: { ...ladderSettings, revision: "rev-1" },
    };
    const rev2OverrideSnapshot: AiSettingsSnapshot = {
      ...overrideSnapshot,
      ladderSettings: { ...ladderSettings, revision: "rev-2" },
    };

    const overrideResolvers: Array<(response: Response) => void> = [];
    const ladderResolvers: Array<(response: Response) => void> = [];
    const f = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? "GET";
      if (url === "/api/ai/settings" && (method === "PUT" || method === "DELETE")) {
        return new Promise<Response>((resolve) => {
          overrideResolvers.push(resolve);
        });
      }
      if (url === "/api/ai/settings/ladder" && method === "PUT") {
        return new Promise<Response>((resolve) => {
          ladderResolvers.push(resolve);
        });
      }
      return Promise.resolve(Response.json(defaultsSnapshot));
    });

    const controller = createAiSettings(
      ladderOptions("/api/ai/settings", f),
    ) as LadderController;

    // 1. Model Override save starts first, newer Ladder save completes first, delayed override resolves late
    const delayedOverride = controller.save({ provider: "openai", model: "gpt-x" });
    expect(controller.saving()).toBe(true);

    const newerLadder = controller.ladder!.save({
      expectedRevision: "rev-0",
      routes: ladderSettings.saved,
    });
    ladderResolvers[0]!(Response.json(rev1LadderSnapshot));
    await newerLadder;
    expect(controller.snapshot()).toEqual(rev1LadderSnapshot);

    overrideResolvers[0]!(Response.json(rev0OverrideSnapshot));
    await delayedOverride;
    expect(controller.snapshot()).toEqual(rev1LadderSnapshot);
    expect(controller.saving()).toBe(false);
    expect(controller.error()).toBe(false);

    // 2. Vice versa: Ladder save starts first, newer Model Override save completes first, delayed ladder resolves late
    const delayedLadder = controller.ladder!.save({
      expectedRevision: "rev-1",
      routes: ladderSettings.saved,
    });
    const newerOverride = controller.save({ provider: "openai", model: "gpt-x" });
    overrideResolvers[1]!(Response.json(rev2OverrideSnapshot));
    await newerOverride;
    expect(controller.snapshot()).toEqual(rev2OverrideSnapshot);

    ladderResolvers[1]!(Response.json(rev1LadderSnapshot));
    const staleLadderResult = await delayedLadder;
    expect(staleLadderResult.ladderSettings?.revision).toBe("rev-2");
    expect(staleLadderResult.ladderSettings).toEqual(controller.snapshot()?.ladderSettings);
    expect(staleLadderResult.override).toEqual(rev2OverrideSnapshot.override);
    expect(controller.snapshot()).toEqual(rev2OverrideSnapshot);
    expect(controller.saving()).toBe(false);
    expect(controller.error()).toBe(false);

    // Forwarding the superseded ladder result to applySnapshot (as AiSettingsPanel onSaved does) must not revert either
    controller.applySnapshot!(staleLadderResult);
    expect(controller.snapshot()).toEqual(rev2OverrideSnapshot);

    // 3. Delayed Model Override reset failing after a newer applySnapshot must not overwrite snapshot or set error
    const delayedReset = controller.reset();
    expect(controller.saving()).toBe(true);
    controller.applySnapshot!(rev1LadderSnapshot);
    expect(controller.snapshot()).toEqual(rev1LadderSnapshot);

    overrideResolvers[2]!(new Response("boom", { status: 500 }));
    await delayedReset;
    expect(controller.snapshot()).toEqual(rev1LadderSnapshot);
    expect(controller.saving()).toBe(false);
    expect(controller.error()).toBe(false);
  });

  it("returns the accepted revision for the editor's next ladder save", async () => {
    const revBaseOverrideSnapshot: AiSettingsSnapshot = {
      ...overrideSnapshot,
      ladderSettings: { ...ladderSettings, revision: "base" },
    };
    const revOlderLadderSnapshot: AiSettingsSnapshot = {
      ...overrideSnapshot,
      ladderSettings: { ...ladderSettings, revision: "older" },
    };
    const revAuthoritativeOverrideSnapshot: AiSettingsSnapshot = {
      ...overrideSnapshot,
      ladderSettings: { ...ladderSettings, revision: "authoritative" },
    };

    let getCount = 0;
    const ladderResolvers: Array<(response: Response) => void> = [];
    const overrideResolvers: Array<(response: Response) => void> = [];
    const ladderBodies: string[] = [];
    const f = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? "GET";
      if (url === "/api/ai/settings/ladder" && method === "PUT") {
        ladderBodies.push(String(init?.body));
        if (ladderBodies.length === 1) {
          return new Promise<Response>((resolve) => {
            ladderResolvers.push(resolve);
          });
        }
        return Promise.resolve(Response.json(revAuthoritativeOverrideSnapshot));
      }
      if (url === "/api/ai/settings" && method === "PUT") {
        return new Promise<Response>((resolve) => {
          overrideResolvers.push(resolve);
        });
      }
      return Promise.resolve(
        Response.json(
          getCount++ === 0 ? revBaseOverrideSnapshot : revAuthoritativeOverrideSnapshot,
        ),
      );
    });

    const controller = createAiSettings(
      ladderOptions("/api/ai/settings", f),
    ) as LadderController;
    await controller.refresh();
    expect(controller.snapshot()).toEqual(revBaseOverrideSnapshot);

    const delayedLadder = controller.ladder!.save({
      expectedRevision: "base",
      routes: ladderSettings.saved,
    });
    const fasterOverride = controller.save({ provider: "openai", model: "gpt-x" });
    overrideResolvers[0]!(Response.json(revAuthoritativeOverrideSnapshot));
    await fasterOverride;
    expect(controller.snapshot()).toEqual(revAuthoritativeOverrideSnapshot);

    ladderResolvers[0]!(Response.json(revOlderLadderSnapshot));
    const result = await delayedLadder;
    expect(result.ladderSettings?.revision).toBe("authoritative");
    expect(result).toEqual(revAuthoritativeOverrideSnapshot);
    expect(controller.snapshot()).toEqual(revAuthoritativeOverrideSnapshot);

    const nextResult = await controller.ladder!.save({
      expectedRevision: result.ladderSettings!.revision,
      routes: null,
    });
    expect(JSON.parse(ladderBodies[1]!)).toEqual({
      expectedRevision: "authoritative",
      routes: null,
    });
    expect(nextResult).toEqual(revAuthoritativeOverrideSnapshot);
  });

  it("reconciles an accepted override that predates the ladder commit", async () => {
    const initialOverrideSnapshot: AiSettingsSnapshot = {
      ...overrideSnapshot,
      ladderSettings: { ...ladderSettings, revision: "base" },
    };
    const committedOverrideSnapshot: AiSettingsSnapshot = {
      ...overrideSnapshot,
      ladderSettings: { ...ladderSettings, revision: "base" },
      updatedAt: "2026-12-13T10:01:00.000Z",
    };
    const committedLadderSnapshot: AiSettingsSnapshot = {
      ...ladderSnapshot,
      ladderSettings: { ...ladderSettings, revision: "committed" },
    };
    const authoritativeSnapshot: AiSettingsSnapshot = {
      ...overrideSnapshot,
      ladderSettings: { ...ladderSettings, revision: "committed" },
      updatedAt: "2026-12-13T10:02:00.000Z",
    };

    let getCount = 0;
    const ladderResolvers: Array<(response: Response) => void> = [];
    const overrideResolvers: Array<(response: Response) => void> = [];
    const f = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? "GET";
      if (url === "/api/ai/settings/ladder" && method === "PUT") {
        return new Promise<Response>((resolve) => {
          ladderResolvers.push(resolve);
        });
      }
      if (url === "/api/ai/settings" && method === "PUT") {
        return new Promise<Response>((resolve) => {
          overrideResolvers.push(resolve);
        });
      }
      // The first GET loads the initial snapshot, later GETs are the reconciliation read.
      return Promise.resolve(
        Response.json(getCount++ === 0 ? initialOverrideSnapshot : authoritativeSnapshot),
      );
    });

    const controller = createAiSettings(
      ladderOptions("/api/ai/settings", f),
    ) as LadderController;
    await controller.refresh();
    expect(controller.snapshot()).toEqual(initialOverrideSnapshot);

    const pendingLadder = controller.ladder!.save({
      expectedRevision: "base",
      routes: ladderSettings.saved,
    });
    const fasterOverride = controller.save({ provider: "openai", model: "gpt-x" });
    overrideResolvers[0]!(Response.json(committedOverrideSnapshot));
    await fasterOverride;
    expect(controller.snapshot()).toEqual(committedOverrideSnapshot);

    ladderResolvers[0]!(Response.json(committedLadderSnapshot));
    const result = await pendingLadder;

    expect(result).toEqual(authoritativeSnapshot);
    expect(controller.snapshot()).toEqual(authoritativeSnapshot);
    expect(f).toHaveBeenCalledTimes(4);
  });

  it("rejects when reconciling an accepted override that predates the ladder commit fails", async () => {
    const initialOverrideSnapshot: AiSettingsSnapshot = {
      ...overrideSnapshot,
      ladderSettings: { ...ladderSettings, revision: "base" },
    };
    const committedOverrideSnapshot: AiSettingsSnapshot = {
      ...overrideSnapshot,
      ladderSettings: { ...ladderSettings, revision: "base" },
      updatedAt: "2026-12-13T10:01:00.000Z",
    };
    const committedLadderSnapshot: AiSettingsSnapshot = {
      ...ladderSnapshot,
      ladderSettings: { ...ladderSettings, revision: "committed" },
    };

    let getCount = 0;
    const ladderResolvers: Array<(response: Response) => void> = [];
    const overrideResolvers: Array<(response: Response) => void> = [];
    const f = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? "GET";
      if (url === "/api/ai/settings/ladder" && method === "PUT") {
        return new Promise<Response>((resolve) => {
          ladderResolvers.push(resolve);
        });
      }
      if (url === "/api/ai/settings" && method === "PUT") {
        return new Promise<Response>((resolve) => {
          overrideResolvers.push(resolve);
        });
      }
      if (getCount++ === 0) {
        return Promise.resolve(Response.json(initialOverrideSnapshot));
      }
      return Promise.resolve(new Response(null, { status: 500 }));
    });

    const controller = createAiSettings(
      ladderOptions("/api/ai/settings", f),
    ) as LadderController;
    await controller.refresh();

    const pendingLadder = controller.ladder!.save({
      expectedRevision: "base",
      routes: ladderSettings.saved,
    });
    const fasterOverride = controller.save({ provider: "openai", model: "gpt-x" });
    overrideResolvers[0]!(Response.json(committedOverrideSnapshot));
    await fasterOverride;

    ladderResolvers[0]!(Response.json(committedLadderSnapshot));
    await expect(pendingLadder).rejects.toThrow("Could not reconcile the saved fallback ladder.");
    expect(controller.snapshot()).toEqual(committedOverrideSnapshot);
    expect(f).toHaveBeenCalledTimes(4);
  });

  it("does not abort ladder reconciliation when a concurrent refresh starts and keeps the reconciled snapshot", async () => {
    const initialOverrideSnapshot: AiSettingsSnapshot = {
      ...overrideSnapshot,
      ladderSettings: { ...ladderSettings, revision: "base" },
    };
    const committedOverrideSnapshot: AiSettingsSnapshot = {
      ...overrideSnapshot,
      ladderSettings: { ...ladderSettings, revision: "base" },
      updatedAt: "2026-12-13T10:01:00.000Z",
    };
    const committedLadderSnapshot: AiSettingsSnapshot = {
      ...ladderSnapshot,
      ladderSettings: { ...ladderSettings, revision: "committed" },
    };
    const authoritativeSnapshot: AiSettingsSnapshot = {
      ...overrideSnapshot,
      ladderSettings: { ...ladderSettings, revision: "committed" },
      updatedAt: "2026-12-13T10:02:00.000Z",
    };

    let getCount = 0;
    const ladderResolvers: Array<(response: Response) => void> = [];
    const overrideResolvers: Array<(response: Response) => void> = [];
    const getSignals: Array<AbortSignal | undefined> = [];
    const getResolvers: Array<(response: Response) => void> = [];
    const f = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? "GET";
      if (url === "/api/ai/settings/ladder" && method === "PUT") {
        return new Promise<Response>((resolve) => {
          ladderResolvers.push(resolve);
        });
      }
      if (url === "/api/ai/settings" && method === "PUT") {
        return new Promise<Response>((resolve) => {
          overrideResolvers.push(resolve);
        });
      }
      if (getCount++ === 0) {
        return Promise.resolve(Response.json(initialOverrideSnapshot));
      }
      getSignals.push(init?.signal ?? undefined);
      return new Promise<Response>((resolve) => {
        getResolvers.push(resolve);
      });
    });

    const controller = createAiSettings(
      ladderOptions("/api/ai/settings", f),
    ) as LadderController;
    await controller.refresh();

    const pendingLadder = controller.ladder!.save({
      expectedRevision: "base",
      routes: ladderSettings.saved,
    });
    const fasterOverride = controller.save({ provider: "openai", model: "gpt-x" });
    overrideResolvers[0]!(Response.json(committedOverrideSnapshot));
    await fasterOverride;

    ladderResolvers[0]!(Response.json(committedLadderSnapshot));
    await waitFor(() => expect(getResolvers.length).toBe(1));
    expect(getSignals[0]?.aborted).toBe(false);

    // Concurrent controller.refresh() must not abort the reconciliation GET
    const concurrentRefresh = controller.refresh();
    await waitFor(() => expect(getResolvers.length).toBe(2));
    expect(getSignals[0]?.aborted).toBe(false);
    expect(getSignals[1]?.aborted).toBe(false);

    // Reconciliation GET resolves with authoritative snapshot
    getResolvers[0]!(Response.json(authoritativeSnapshot));
    const result = await pendingLadder;
    expect(result).toEqual(authoritativeSnapshot);
    expect(controller.snapshot()).toEqual(authoritativeSnapshot);

    // Older concurrent refresh resolving late with stale snapshot must not overwrite
    getResolvers[1]!(Response.json(initialOverrideSnapshot));
    await concurrentRefresh;
    expect(controller.snapshot()).toEqual(authoritativeSnapshot);
    expect(controller.loading()).toBe(false);
    expect(controller.error()).toBe(false);
  });

  it("aborts the in-flight reconciliation GET when ladder.save callerSignal aborts without setting controller error", async () => {
    const initialOverrideSnapshot: AiSettingsSnapshot = {
      ...overrideSnapshot,
      ladderSettings: { ...ladderSettings, revision: "base" },
    };
    const committedOverrideSnapshot: AiSettingsSnapshot = {
      ...overrideSnapshot,
      ladderSettings: { ...ladderSettings, revision: "base" },
      updatedAt: "2026-12-13T10:01:00.000Z",
    };
    const committedLadderSnapshot: AiSettingsSnapshot = {
      ...ladderSnapshot,
      ladderSettings: { ...ladderSettings, revision: "committed" },
    };

    let getCount = 0;
    const ladderResolvers: Array<(response: Response) => void> = [];
    const overrideResolvers: Array<(response: Response) => void> = [];
    let reconcileSignal: AbortSignal | undefined;
    const f = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? "GET";
      if (url === "/api/ai/settings/ladder" && method === "PUT") {
        return new Promise<Response>((resolve) => {
          ladderResolvers.push(resolve);
        });
      }
      if (url === "/api/ai/settings" && method === "PUT") {
        return new Promise<Response>((resolve) => {
          overrideResolvers.push(resolve);
        });
      }
      if (getCount++ === 0) {
        return Promise.resolve(Response.json(initialOverrideSnapshot));
      }
      reconcileSignal = init?.signal ?? undefined;
      return new Promise<Response>(() => {});
    });

    const controller = createAiSettings(
      ladderOptions("/api/ai/settings", f),
    ) as LadderController;
    await controller.refresh();

    const callerAbort = new AbortController();
    const pendingLadder = controller.ladder!.save(
      { expectedRevision: "base", routes: ladderSettings.saved },
      callerAbort.signal,
    );
    const fasterOverride = controller.save({ provider: "openai", model: "gpt-x" });
    overrideResolvers[0]!(Response.json(committedOverrideSnapshot));
    await fasterOverride;

    ladderResolvers[0]!(Response.json(committedLadderSnapshot));
    await waitFor(() => expect(reconcileSignal).toBeDefined());
    expect(reconcileSignal?.aborted).toBe(false);

    const rejection = expect(pendingLadder).rejects.toMatchObject({ name: "AbortError" });
    callerAbort.abort();
    expect(reconcileSignal?.aborted).toBe(true);
    await rejection;
    expect(controller.error()).toBe(false);
    expect(controller.loading()).toBe(false);
    expect(controller.snapshot()).toEqual(committedOverrideSnapshot);
  });

  it("leaves controller error false when a ladder reconciliation GET fails", async () => {
    const initialOverrideSnapshot: AiSettingsSnapshot = {
      ...overrideSnapshot,
      ladderSettings: { ...ladderSettings, revision: "base" },
    };
    const committedOverrideSnapshot: AiSettingsSnapshot = {
      ...overrideSnapshot,
      ladderSettings: { ...ladderSettings, revision: "base" },
      updatedAt: "2026-12-13T10:01:00.000Z",
    };
    const committedLadderSnapshot: AiSettingsSnapshot = {
      ...ladderSnapshot,
      ladderSettings: { ...ladderSettings, revision: "committed" },
    };

    let getCount = 0;
    const ladderResolvers: Array<(response: Response) => void> = [];
    const overrideResolvers: Array<(response: Response) => void> = [];
    const f = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? "GET";
      if (url === "/api/ai/settings/ladder" && method === "PUT") {
        return new Promise<Response>((resolve) => {
          ladderResolvers.push(resolve);
        });
      }
      if (url === "/api/ai/settings" && method === "PUT") {
        return new Promise<Response>((resolve) => {
          overrideResolvers.push(resolve);
        });
      }
      if (getCount++ === 0) {
        return Promise.resolve(Response.json(initialOverrideSnapshot));
      }
      return Promise.resolve(new Response("RECONCILE_SECRET_ERR", { status: 500 }));
    });

    const controller = createAiSettings(
      ladderOptions("/api/ai/settings", f),
    ) as LadderController;
    await controller.refresh();

    const pendingLadder = controller.ladder!.save({
      expectedRevision: "base",
      routes: ladderSettings.saved,
    });
    const fasterOverride = controller.save({ provider: "openai", model: "gpt-x" });
    overrideResolvers[0]!(Response.json(committedOverrideSnapshot));
    await fasterOverride;

    ladderResolvers[0]!(Response.json(committedLadderSnapshot));
    await expect(pendingLadder).rejects.toThrow("Could not reconcile the saved fallback ladder.");
    expect(controller.error()).toBe(false);
    expect(controller.loading()).toBe(false);
    expect(controller.snapshot()).toEqual(committedOverrideSnapshot);
  });

  it("avoids returning stale expectedRevision when an override commits in the same microtask turn as ladder.save", async () => {
    const initialOverrideSnapshot: AiSettingsSnapshot = {
      ...overrideSnapshot,
      ladderSettings: { ...ladderSettings, revision: "base" },
    };
    const committedOverrideSnapshot: AiSettingsSnapshot = {
      ...overrideSnapshot,
      ladderSettings: { ...ladderSettings, revision: "base" },
      updatedAt: "2026-12-13T10:01:00.000Z",
    };
    const committedLadderSnapshot: AiSettingsSnapshot = {
      ...ladderSnapshot,
      ladderSettings: { ...ladderSettings, revision: "committed" },
    };
    const authoritativeSnapshot: AiSettingsSnapshot = {
      ...overrideSnapshot,
      ladderSettings: { ...ladderSettings, revision: "committed" },
      updatedAt: "2026-12-13T10:02:00.000Z",
    };

    let getCount = 0;
    let resolveLadder!: (snapshot: AiSettingsSnapshot) => void;
    let resolveOverride!: (snapshot: AiSettingsSnapshot) => void;
    const client: AiSettingsClient = {
      get: vi.fn(async () => (getCount++ === 0 ? initialOverrideSnapshot : authoritativeSnapshot)),
      save: vi.fn(
        () =>
          new Promise<AiSettingsSnapshot>((resolve) => {
            resolveOverride = resolve;
          }),
      ),
      reset: vi.fn(async () => initialOverrideSnapshot),
      ladder: {
        save: vi.fn(
          () =>
            new Promise<AiSettingsSnapshot>((resolve) => {
              resolveLadder = resolve;
            }),
        ),
        models: vi.fn(async () => providerModelsPayload),
        refreshModels: vi.fn(async () => providerModelsPayload),
      },
    };

    const controller = createAiSettings({ client }) as LadderController;
    await controller.refresh();

    const pendingLadder = controller.ladder!.save({
      expectedRevision: "base",
      routes: ladderSettings.saved,
    });
    const pendingOverride = controller.save({ provider: "openai", model: "gpt-x" });

    // Resolve both in the same turn: ladder resolves first, override commits in the following microtask
    resolveLadder(committedLadderSnapshot);
    resolveOverride(committedOverrideSnapshot);

    const [ladderResult] = await Promise.all([pendingLadder, pendingOverride]);
    expect(ladderResult.ladderSettings?.revision).toBe("committed");
    expect(controller.snapshot()?.ladderSettings?.revision).toBe("committed");
    expect(controller.snapshot()).toEqual(authoritativeSnapshot);
    expect(controller.error()).toBe(false);
    expect(controller.saving()).toBe(false);
  });

  it("reconciles a concurrent override reset that settles with a stale pre-commit ladder revision after ladder.save commits", async () => {
    const initialSnapshot: AiSettingsSnapshot = {
      ...overrideSnapshot,
      ladderSettings: { ...ladderSettings, revision: "base" },
    };
    const committedLadderSnapshot: AiSettingsSnapshot = {
      ...overrideSnapshot,
      ladderSettings: { ...ladderSettings, revision: "committed" },
      updatedAt: "2026-12-13T10:01:00.000Z",
    };
    const staleResetSnapshot: AiSettingsSnapshot = {
      ...defaultsSnapshot,
      ladderSettings: { ...ladderSettings, revision: "base" },
      updatedAt: "2026-12-13T10:01:30.000Z",
    };
    const authoritativeResetSnapshot: AiSettingsSnapshot = {
      ...defaultsSnapshot,
      ladderSettings: { ...ladderSettings, revision: "committed" },
      updatedAt: "2026-12-13T10:02:00.000Z",
    };

    let getCount = 0;
    const ladderResolvers: Array<(response: Response) => void> = [];
    const resetResolvers: Array<(response: Response) => void> = [];
    const f = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? "GET";
      if (url === "/api/ai/settings/ladder" && method === "PUT") {
        return new Promise<Response>((resolve) => {
          ladderResolvers.push(resolve);
        });
      }
      if (url === "/api/ai/settings" && method === "DELETE") {
        return new Promise<Response>((resolve) => {
          resetResolvers.push(resolve);
        });
      }
      return Promise.resolve(
        Response.json(getCount++ === 0 ? initialSnapshot : authoritativeResetSnapshot),
      );
    });

    const controller = createAiSettings(
      ladderOptions("/api/ai/settings", f),
    ) as LadderController;
    await controller.refresh();

    const pendingLadder = controller.ladder!.save({
      expectedRevision: "base",
      routes: ladderSettings.saved,
    });
    const pendingReset = controller.reset();

    ladderResolvers[0]!(Response.json(committedLadderSnapshot));
    const ladderResult = await pendingLadder;
    expect(ladderResult.ladderSettings?.revision).toBe("committed");
    expect(controller.snapshot()?.ladderSettings?.revision).toBe("committed");

    resetResolvers[0]!(Response.json(staleResetSnapshot));
    await pendingReset;

    expect(ladderResult.ladderSettings?.revision).toBe("committed");
    expect(controller.snapshot()?.ladderSettings?.revision).toBe("committed");
    expect(controller.snapshot()).toEqual(authoritativeResetSnapshot);
    expect(controller.error()).toBe(false);
    expect(controller.saving()).toBe(false);
  });

  it("preserves the committed ladder revision and reports mutate failure if override reconciliation fails or remains stale", async () => {
    const initialSnapshot: AiSettingsSnapshot = {
      ...overrideSnapshot,
      ladderSettings: { ...ladderSettings, revision: "base" },
    };
    const committedLadderSnapshot: AiSettingsSnapshot = {
      ...ladderSnapshot,
      ladderSettings: { ...ladderSettings, revision: "committed" },
    };
    const staleOverrideSnapshot: AiSettingsSnapshot = {
      ...overrideSnapshot,
      ladderSettings: { ...ladderSettings, revision: "base" },
      updatedAt: "2026-12-13T10:01:00.000Z",
    };

    for (const reconcileResponse of [
      () => new Response(null, { status: 500 }),
      () => Response.json(staleOverrideSnapshot),
    ]) {
      let getCount = 0;
      const ladderResolvers: Array<(response: Response) => void> = [];
      const overrideResolvers: Array<(response: Response) => void> = [];
      const f = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const method = init?.method ?? "GET";
        if (url === "/api/ai/settings/ladder" && method === "PUT") {
          return new Promise<Response>((resolve) => {
            ladderResolvers.push(resolve);
          });
        }
        if (url === "/api/ai/settings" && method === "PUT") {
          return new Promise<Response>((resolve) => {
            overrideResolvers.push(resolve);
          });
        }
        return Promise.resolve(
          getCount++ === 0 ? Response.json(initialSnapshot) : reconcileResponse(),
        );
      });

      const controller = createAiSettings(
        ladderOptions("/api/ai/settings", f),
      ) as LadderController;
      await controller.refresh();

      const pendingLadder = controller.ladder!.save({
        expectedRevision: "base",
        routes: ladderSettings.saved,
      });
      const pendingOverride = controller.save({ provider: "openai", model: "gpt-x" });

      ladderResolvers[0]!(Response.json(committedLadderSnapshot));
      const ladderResult = await pendingLadder;

      overrideResolvers[0]!(Response.json(staleOverrideSnapshot));
      await pendingOverride;

      expect(ladderResult.ladderSettings?.revision).toBe("committed");
      expect(controller.snapshot()?.ladderSettings?.revision).toBe("committed");
      expect(controller.snapshot()).toEqual(committedLadderSnapshot);
      expect(controller.error()).toBe(true);
      expect(controller.saving()).toBe(false);
    }
  });

  it("resolves ladder.save when a synchronous createEffect watching snapshot disposes the root on commit", async () => {
    const committedLadderSnapshot: AiSettingsSnapshot = {
      ...ladderResetSnapshot,
      ladderSettings: { ...ladderSettings, revision: "rev-2" },
    };
    const f = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? "GET";
      if (url === "/api/ai/settings/ladder" && method === "PUT") {
        return Response.json(committedLadderSnapshot);
      }
      return Response.json(ladderSnapshot);
    });

    let disposedByEffect = false;
    let controller!: LadderController;
    const disposeRoot = createRoot((dispose) => {
      controller = createAiSettings(
        ladderOptions("/api/ai/settings", f),
      ) as LadderController;
      createEffect(() => {
        if (controller.snapshot()?.ladderSettings?.revision === "rev-2") {
          disposedByEffect = true;
          dispose();
        }
      });
      return dispose;
    });

    try {
      await controller.refresh();
      const saved = await controller.ladder!.save({ expectedRevision: "rev-1", routes: null });
      expect(disposedByEffect).toBe(true);
      expect(saved).toEqual(committedLadderSnapshot);
      expect(controller.snapshot()).toEqual(committedLadderSnapshot);
    } finally {
      disposeRoot();
    }
  });

  it("resolves ladder.save when a synchronous createEffect watching snapshot switches target on reconciled commit", async () => {
    const initialOverrideSnapshot: AiSettingsSnapshot = {
      ...overrideSnapshot,
      ladderSettings: { ...ladderSettings, revision: "base" },
    };
    const committedOverrideSnapshot: AiSettingsSnapshot = {
      ...overrideSnapshot,
      ladderSettings: { ...ladderSettings, revision: "base" },
      updatedAt: "2026-12-13T10:01:00.000Z",
    };
    const committedLadderSnapshot: AiSettingsSnapshot = {
      ...ladderSnapshot,
      ladderSettings: { ...ladderSettings, revision: "committed" },
    };
    const authoritativeSnapshot: AiSettingsSnapshot = {
      ...overrideSnapshot,
      ladderSettings: { ...ladderSettings, revision: "committed" },
      updatedAt: "2026-12-13T10:02:00.000Z",
    };

    let getCount = 0;
    const ladderResolvers: Array<(response: Response) => void> = [];
    const overrideResolvers: Array<(response: Response) => void> = [];
    const f = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? "GET";
      if (url === "/api/ai/v1/ladder" && method === "PUT") {
        return new Promise<Response>((resolve) => {
          ladderResolvers.push(resolve);
        });
      }
      if (url === "/api/ai/v1" && method === "PUT") {
        return new Promise<Response>((resolve) => {
          overrideResolvers.push(resolve);
        });
      }
      if (getCount++ === 0) {
        return Promise.resolve(Response.json(initialOverrideSnapshot));
      }
      return Promise.resolve(Response.json(authoritativeSnapshot));
    });

    const [endpoint, setEndpoint] = createSignal("/api/ai/v1");
    let switchedByEffect = false;
    let controller!: LadderController;
    const disposeRoot = createRoot((dispose) => {
      controller = createAiSettings({
        get endpoint() {
          return endpoint();
        },
        fetch: f,
      }) as LadderController;
      createEffect(() => {
        if (controller.snapshot()?.ladderSettings?.revision === "committed") {
          switchedByEffect = true;
          setEndpoint("/api/ai/v2");
        }
      });
      return dispose;
    });

    try {
      await controller.refresh();
      const pendingLadder = controller.ladder!.save({
        expectedRevision: "base",
        routes: ladderSettings.saved,
      });
      const fasterOverride = controller.save({ provider: "openai", model: "gpt-x" });
      overrideResolvers[0]!(Response.json(committedOverrideSnapshot));
      await fasterOverride;

      ladderResolvers[0]!(Response.json(committedLadderSnapshot));
      const saved = await pendingLadder;
      expect(switchedByEffect).toBe(true);
      expect(saved).toEqual(authoritativeSnapshot);
      expect(controller.snapshot()).toEqual(authoritativeSnapshot);
    } finally {
      disposeRoot();
    }
  });

  it("commits a pending Model Override after a newer Ladder save fails", async () => {
    let resolveOverride!: (response: Response) => void;
    const pendingResponse = new Promise<Response>((resolve) => {
      resolveOverride = resolve;
    });
    const f = vi.fn()
      .mockResolvedValueOnce(Response.json(defaultsSnapshot))
      .mockReturnValueOnce(pendingResponse)
      .mockResolvedValueOnce(new Response(null, { status: 400 }));
    const controller = createAiSettings({ endpoint: "/api/ai/settings", fetch: f });
    await controller.refresh();

    const pendingOverride = controller.save({ provider: "openai", model: "gpt-x" });
    await expect(controller.ladder!.save({ expectedRevision: "rev-1", routes: null }))
      .rejects.toMatchObject({ status: 400 });
    resolveOverride(Response.json(overrideSnapshot));
    await pendingOverride;

    expect(controller.snapshot()).toEqual(overrideSnapshot);
    expect(controller.error()).toBe(false);
    expect(controller.saving()).toBe(false);
  });

  it("commits a pending Ladder save after a newer Model Override fails", async () => {
    let resolveLadder!: (response: Response) => void;
    const pendingResponse = new Promise<Response>((resolve) => {
      resolveLadder = resolve;
    });
    const f = vi.fn()
      .mockResolvedValueOnce(Response.json(ladderSnapshot))
      .mockReturnValueOnce(pendingResponse)
      .mockResolvedValueOnce(new Response(null, { status: 400 }));
    const controller = createAiSettings({ endpoint: "/api/ai/settings", fetch: f });
    await controller.refresh();

    const pendingLadder = controller.ladder!.save({ expectedRevision: "rev-1", routes: null });
    await controller.save({ provider: "openai", model: "gpt-x" });
    expect(controller.error()).toBe(true);
    resolveLadder(Response.json(ladderResetSnapshot));
    await pendingLadder;

    expect(controller.snapshot()).toEqual(ladderResetSnapshot);
    expect(controller.error()).toBe(false);
  });

  it("keeps a pending Model Override current when the panel forwards an earlier Ladder result", async () => {
    let resolveLadder!: (response: Response) => void;
    let resolveOverride!: (response: Response) => void;
    const ladderResponse = new Promise<Response>((resolve) => {
      resolveLadder = resolve;
    });
    const overrideResponse = new Promise<Response>((resolve) => {
      resolveOverride = resolve;
    });
    const f = vi.fn().mockReturnValueOnce(ladderResponse).mockReturnValueOnce(overrideResponse);
    const controller = createAiSettings({ endpoint: "/api/ai/settings", fetch: f });

    const pendingLadder = controller.ladder!.save({ expectedRevision: "rev-1", routes: null });
    const pendingOverride = controller.save({ provider: "openai", model: "gpt-x" });
    resolveLadder(Response.json(ladderResetSnapshot));
    const savedLadder = await pendingLadder;
    expect(controller.snapshot()).toEqual(ladderResetSnapshot);

    controller.applySnapshot(savedLadder);
    resolveOverride(Response.json(overrideSnapshot));
    await pendingOverride;
    expect(controller.snapshot()).toEqual(overrideSnapshot);

    controller.applySnapshot(savedLadder);
    expect(controller.snapshot()).toEqual(overrideSnapshot);
  });

  it("aborts pending settings reads and writes when switching targets", async () => {
    let endpoint = "/api/ai/v1";
    const signals: Array<AbortSignal | undefined> = [];
    const resolvers: Array<(response: Response) => void> = [];
    const f = vi.fn((_input: RequestInfo | URL, init?: RequestInit) => {
      signals.push(init?.signal ?? undefined);
      return new Promise<Response>((resolve) => {
        resolvers.push(resolve);
      });
    });
    const controller = createAiSettings({
      get endpoint() {
        return endpoint;
      },
      fetch: f,
    });
    const pendingOverride = controller.save({ provider: "openai", model: "gpt-x" });
    const pendingGet = controller.refresh();
    const pendingLadder = controller.ladder!.save({ expectedRevision: "rev-1", routes: null })
      .catch((error: unknown) => error);

    endpoint = "/api/ai/v2";
    const currentOverride = controller.reset();

    resolvers[0]!(Response.json(overrideSnapshot));
    resolvers[1]!(Response.json(overrideSnapshot));
    resolvers[2]!(Response.json(ladderResetSnapshot));
    await Promise.all([pendingOverride, pendingGet]);
    expect(signals.slice(0, 3).map((signal) => signal?.aborted)).toEqual([true, true, true]);
    expect(await pendingLadder).toMatchObject({ name: "AbortError" });
    expect(f.mock.calls[3]?.[0]).toBe("/api/ai/v2");
    expect(controller.snapshot()).toBeUndefined();
    expect(controller.loading()).toBe(false);
    expect(controller.saving()).toBe(true);

    resolvers[3]!(Response.json(defaultsSnapshot));
    await currentOverride;
    expect(controller.snapshot()).toEqual(defaultsSnapshot);
    expect(controller.error()).toBe(false);
    expect(controller.saving()).toBe(false);
  });

  it("aborts stale discovery calls on target change and on Solid disposal", async () => {
    const signals: Array<AbortSignal | undefined> = [];
    let endpoint = "/api/ai/v1";
    const f = vi.fn((_input: RequestInfo | URL, init?: RequestInit) => {
      signals.push(init?.signal ?? undefined);
      return new Promise<Response>(() => {});
    });
    const options = {
      get endpoint() {
        return endpoint;
      },
      fetch: f,
    } as unknown as Parameters<typeof createAiSettings>[0];

    const controller = createAiSettings(options) as LadderController;
    void controller.ladder!.models("anthropic").catch(() => undefined);
    expect(signals[0]?.aborted).toBe(false);

    endpoint = "/api/ai/v2";
    void controller.ladder!.models("anthropic").catch(() => undefined);
    await waitFor(() => expect(signals[0]?.aborted).toBe(true));
    expect(String(f.mock.calls[1]![0])).toBe("/api/ai/v2/ladder/models?provider=anthropic");

    let dispose!: () => void;
    let rootController!: LadderController;
    const rootSignals: Array<AbortSignal | undefined> = [];
    const g = vi.fn((_input: RequestInfo | URL, init?: RequestInit) => {
      rootSignals.push(init?.signal ?? undefined);
      return new Promise<Response>(() => {});
    });
    createRoot((registrar) => {
      dispose = registrar;
      rootController = createAiSettings(
        ladderOptions("/api/ai/settings", g),
      ) as LadderController;
    });
    const pending = rootController.ladder!.models("anthropic").catch(() => undefined);
    await waitFor(() => expect(rootSignals.length).toBe(1));
    dispose();
    await waitFor(() => expect(rootSignals[0]?.aborted).toBe(true));
    await pending;
  });

  it("discards a stale-target Ladder write response after the target changes", async () => {
    let endpoint = "/api/ai/v1";
    let resolvePut!: (response: Response) => void;
    const putPromise = new Promise<Response>((resolve) => {
      resolvePut = resolve;
    });
    const f = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? "GET";
      if (url === "/api/ai/v1/ladder" && method === "PUT") {
        return putPromise;
      }
      if (url.includes("/ladder/models")) {
        return Promise.resolve(Response.json(providerModelsPayload));
      }
      return Promise.resolve(Response.json(defaultsSnapshot));
    });
    const options = {
      get endpoint() {
        return endpoint;
      },
      fetch: f,
    } as unknown as Parameters<typeof createAiSettings>[0];

    const controller = createAiSettings(options) as LadderController;
    const pendingSave = controller
      .ladder!.save({ expectedRevision: "rev-1", routes: null })
      .catch(() => undefined);

    endpoint = "/api/ai/v2";
    void controller.ladder!.models("openai").catch(() => undefined);
    resolvePut(Response.json(ladderResetSnapshot));
    await pendingSave;

    expect(controller.snapshot()).toBeUndefined();
  });

  it("cleanly rejects and detaches without unhandled rejections when apiBase becomes invalid while a ladder request is in flight", async () => {
    const unhandled: unknown[] = [];
    const onUnhandled = (reason: unknown) => {
      unhandled.push(reason);
    };
    process.on("unhandledRejection", onUnhandled);

    try {
      let apiBase = "/api";
      let resolveSave!: (response: Response) => void;
      const savePromise = new Promise<Response>((resolve) => {
        resolveSave = resolve;
      });
      const f = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const method = init?.method ?? "GET";
        if (url === "/api/ai/settings/ladder" && method === "PUT" && f.mock.calls.length === 1) {
          return savePromise;
        }
        if (url.includes("/ladder/models")) {
          return Promise.resolve(Response.json(providerModelsPayload));
        }
        return Promise.resolve(Response.json(ladderResetSnapshot));
      });

      const controller = createAiSettings({
        get apiBase() {
          return apiBase;
        },
        fetch: f,
      });

      const callerController = new AbortController();
      const removeListenerSpy = vi.spyOn(callerController.signal, "removeEventListener");

      const pendingSave = controller.ladder!.save(
        { expectedRevision: "rev-1", routes: null },
        callerController.signal,
      );

      apiBase = "/api?bad";
      resolveSave(Response.json(ladderResetSnapshot));

      await expect(pendingSave).rejects.toThrow(TypeError);
      expect(removeListenerSpy).toHaveBeenCalledWith("abort", expect.any(Function));

      // Also cover syncTarget() throwing inside withLadderAbort's fulfillment handler
      apiBase = "/api";
      let resolveModels!: (response: Response) => void;
      const modelsPromise = new Promise<Response>((resolve) => {
        resolveModels = resolve;
      });
      let modelsReadsAfterStart = 0;
      let flipOnFulfillmentSync = false;
      const fulfillmentFetch = vi.fn((input: RequestInfo | URL) => {
        if (String(input).includes("/ladder/models") && fulfillmentFetch.mock.calls.length === 1) {
          return modelsPromise;
        }
        return Promise.resolve(Response.json(providerModelsPayload));
      });
      const fulfillmentController = createAiSettings({
        get apiBase() {
          if (flipOnFulfillmentSync) {
            modelsReadsAfterStart += 1;
            // Read 1 is syncTarget() inside providerModels; read 2 is syncTarget() inside withLadderAbort's fulfillment callback.
            if (modelsReadsAfterStart >= 2) return "/api?bad";
          }
          return apiBase;
        },
        fetch: fulfillmentFetch,
      });
      const fulfillmentCaller = new AbortController();
      const fulfillmentRemoveSpy = vi.spyOn(fulfillmentCaller.signal, "removeEventListener");
      const pendingModels = fulfillmentController.ladder!.models("openai", fulfillmentCaller.signal);
      flipOnFulfillmentSync = true;
      resolveModels(Response.json(providerModelsPayload));

      await expect(pendingModels).rejects.toThrow(TypeError);
      expect(fulfillmentRemoveSpy).toHaveBeenCalledWith("abort", expect.any(Function));

      // Subsequent valid requests on both controllers still succeed
      flipOnFulfillmentSync = false;
      apiBase = "/api";
      await expect(controller.ladder!.models("openai")).resolves.toEqual(providerModelsPayload);
      await expect(
        controller.ladder!.save({ expectedRevision: "rev-1", routes: null }),
      ).resolves.toEqual(ladderResetSnapshot);
      await expect(fulfillmentController.ladder!.models("openai")).resolves.toEqual(
        providerModelsPayload,
      );

      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(unhandled).toEqual([]);
    } finally {
      process.off("unhandledRejection", onUnhandled);
    }
  });
});

describe("createAiSettings ladder client (client mode)", () => {
  it("forwards ladder operations to client.ladder", async () => {
    const { client: ladder, save, models, refreshModels } = ladderClientStub();
    const client: AiSettingsClient = {
      get: vi.fn(async () => ladderSnapshot),
      save: vi.fn(async () => ladderSnapshot),
      reset: vi.fn(async () => ladderSnapshot),
      ladder,
    };

    const controller = createAiSettings({ client }) as LadderController;
    expect(controller.ladder).toBeDefined();

    await controller.ladder!.models("openai");
    await controller.ladder!.refreshModels("openai");
    await controller.ladder!.save({ expectedRevision: "rev-1", routes: null });

    expect(models.mock.calls[0]![0]).toBe("openai");
    expect(refreshModels.mock.calls[0]![0]).toBe("openai");
    expect(save.mock.calls[0]![0]).toEqual({ expectedRevision: "rev-1", routes: null });
    expect(controller.snapshot()).toEqual(ladderResetSnapshot);
  });

  it("cancels custom model discovery when a reactive client changes", async () => {
    let finish!: (models: AiProviderModels) => void;
    const models = vi.fn<AiLadderClient["models"]>(() =>
      new Promise<AiProviderModels>((resolve) => { finish = resolve; }),
    );
    const [client, setClient] = createSignal<AiSettingsClient>({
      get: async () => ladderSnapshot,
      save: async () => ladderSnapshot,
      reset: async () => ladderSnapshot,
      ladder: ladderClientStub({ models }).client,
    });
    const { controller, dispose } = createRoot((dispose) => ({
      controller: createAiSettings({ get client() { return client(); } }),
      dispose,
    }));

    try {
      const request = controller.ladder!.models("openai");
      const rejection = expect(request).rejects.toMatchObject({ name: "AbortError" });
      setClient({ ...client(), ladder: ladderClientStub().client });
      expect(models.mock.calls[0]?.[1]?.aborted).toBe(true);
      finish(providerModelsPayload);
      await rejection;
      await expect(controller.ladder!.models("openai")).resolves.toEqual(providerModelsPayload);
    } finally {
      dispose();
    }
  });
});

describe("AiSettingsPanel ladder integration", () => {
  it("renders the editor in managed mode and applies the saved snapshot", async () => {
    const user = userEvent.setup();
    const f = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? "GET";
      if (url === "/api/ai/settings/ladder" && method === "PUT") {
        expect(JSON.parse(String(init?.body))).toEqual({
          expectedRevision: "rev-1",
          routes: null,
        });
        return Response.json(ladderResetSnapshot);
      }
      if (url.includes("/ladder/models")) {
        return Response.json(providerModelsPayload);
      }
      return Response.json(ladderSnapshot);
    });

    render(() => <AiSettingsPanel endpoint="/api/ai/settings" fetch={f} />);
    await screen.findByRole("button", { name: "Save ladder" });
    const list = screen.getByRole("list", { name: "Fallback routes" });
    expect(within(list).getByRole("combobox", { name: /Model for Anthropic/i })).toHaveTextContent("claude-sonnet-5-5");

    await user.click(screen.getByRole("button", { name: "Reset to defaults" }));

    await waitFor(() =>
      expect(f).toHaveBeenCalledWith(
        "/api/ai/settings/ladder",
        expect.objectContaining({ method: "PUT" }),
      ),
    );
    await waitFor(() =>
      expect(screen.getByText("anthropic / claude-haiku-5-5")).toBeInTheDocument(),
    );
  });

  it("uses the controlled ladderClient and onLadderSaved props", async () => {
    const user = userEvent.setup();
    const { client: ladder, save } = ladderClientStub();
    const onLadderSaved = vi.fn();
    const props = {
      snapshot: ladderSnapshot,
      ladderClient: ladder,
      onLadderSaved,
    } as unknown as AiSettingsPanelProps;

    render(() => <AiSettingsPanel {...props} />);

    await user.click(screen.getByRole("button", { name: "Reset to defaults" }));
    await waitFor(() => expect(save).toHaveBeenCalledTimes(1));
    expect(save.mock.calls[0]![0]).toEqual({
      expectedRevision: "rev-1",
      routes: null,
    });
    await waitFor(() => expect(onLadderSaved).toHaveBeenCalledWith(ladderResetSnapshot));
  });

  it("renders the ladder read-only when controlled without a ladderClient and omits it without ladderSettings", () => {
    const { unmount } = render(() => <AiSettingsPanel snapshot={ladderSnapshot} />);
    expect(screen.getByText(/claude-sonnet-5-5/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Save ladder" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Reset to defaults" })).not.toBeInTheDocument();
    unmount();

    render(() => <AiSettingsPanel snapshot={defaultsSnapshot} />);
    expect(screen.queryByRole("button", { name: "Save ladder" })).not.toBeInTheDocument();
    expect(screen.queryByText(/claude-sonnet-5-5/)).not.toBeInTheDocument();
  });

  it("passes axe with the ladder editor rendered", async () => {
    const { container } = render(() => <AiSettingsPanel snapshot={ladderSnapshot} />);
    expect(screen.getByText(/claude-sonnet-5-5/)).toBeInTheDocument();
    expect(await axe(container)).toHaveNoViolations();
  });
});

describe("AI Settings live models", () => {
  const live = { provider: "openai", model: "gpt-new" };
  const managed: AiSettingsSnapshot = {
    ...defaultsSnapshot, modelSettings: { editable: true, disabled: [], inUse: [] },
  };
  const discovered = (provider: string): AiProviderModels => ({
    provider, issues: [], checkedAt: null,
    models: provider === "openai" ? [{ ...live, capabilities: [], source: "live" }] : [],
  });
  const clientFor = (snapshot: AiSettingsSnapshot) => ({
    get: vi.fn(async () => snapshot),
    save: vi.fn(async () => snapshot),
    reset: vi.fn(async () => snapshot),
    models: {
      list: vi.fn(async (provider: string) => discovered(provider)),
      refresh: vi.fn(async (provider: string) => discovered(provider)),
      setEnabled: vi.fn(async (): Promise<AiSettingsSnapshot> => ({
        ...managed, modelSettings: { editable: true, disabled: [live], inUse: [] },
      })),
    },
  });

  it("offers discovered models in the picker and hides them once disabled", async () => {
    const user = userEvent.setup();
    const client = clientFor(managed);
    render(() => <AiSettingsPanel client={client} />);
    const row = await screen.findByRole("button", { name: /gpt-new/ });
    expect(row).toHaveTextContent("Live");
    expect(client.models.list).toHaveBeenCalledTimes(managed.providers.length);
    await user.click(row);
    expect(screen.getByRole("button", { name: "Save Override" })).toBeEnabled();

    await user.click(screen.getByRole("tab", { name: "OpenAI" }));
    await user.click(screen.getByRole("switch", { name: "Enable gpt-new from OpenAI" }));
    await waitFor(() => expect(screen.queryByRole("button", { name: /gpt-new/ })).not.toBeInTheDocument());
    expect(screen.getByRole("button", { name: "Save Override" })).toBeDisabled();
  });

  it("does not probe models when the server omits modelSettings", async () => {
    const client = clientFor(defaultsSnapshot);
    render(() => <AiSettingsPanel client={client} />);
    await screen.findByText("Active AI Model");
    expect(client.models.list).not.toHaveBeenCalled();
    expect(screen.queryByRole("heading", { name: "Models" })).not.toBeInTheDocument();
  });

  it("supports controlled snapshots through modelsClient and onModelsSaved", async () => {
    const user = userEvent.setup();
    const { models } = clientFor(managed);
    const [snapshot, setSnapshot] = createSignal(managed);
    render(() => <AiSettingsPanel snapshot={snapshot()} modelsClient={models} onModelsSaved={setSnapshot} />);
    await user.click(await screen.findByRole("tab", { name: "OpenAI" }));
    const control = await screen.findByRole("switch", { name: "Enable gpt-new from OpenAI" });
    await user.click(control);
    await waitFor(() => expect(snapshot().modelSettings?.disabled).toEqual([live]));
    expect(control).toHaveAttribute("aria-checked", "false");
  });

  it("shows a quiet status while discovery is running", () => {
    render(() => (
      <ModelPicker catalog={[]} quickPicks={[]} current={null} source="defaults" discovering onSave={vi.fn()} onReset={vi.fn()} />
    ));
    expect(screen.getByText("Checking providers for new models…")).toBeInTheDocument();
  });
});

describe("AI Settings without a models endpoint", () => {
  const unavailable = "Model discovery is temporarily unavailable.";
  const managed: AiSettingsSnapshot = {
    ...ladderSnapshot, modelSettings: { editable: true, disabled: [], inUse: [] },
  };
  const inventory = (provider: string, model: string): AiProviderModels => ({
    provider, issues: [], checkedAt: null,
    models: [{ provider, model, capabilities: [], source: "live" }],
  });
  const providerOf = (url: string) => new URL(url, "http://localhost").searchParams.get("provider")!;
  const modelsClient = (list: AiModelsClient["list"]) => ({
    list: vi.fn(list),
    refresh: vi.fn(list),
    setEnabled: vi.fn(async () => managed),
  });
  const notFound = () => Promise.reject(Object.assign(new Error("No procedure"), { data: { code: "NOT_FOUND" } }));
  const modelsHeading = () => screen.queryByRole("heading", { name: "Models" });

  it("hides the model manager on HTTP 404 and discovers ladder models over the mounted ladder endpoint", async () => {
    const user = userEvent.setup();
    const f = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.startsWith("/api/ai/settings/ladder/models")) {
        return Response.json(init?.method === "POST"
          ? inventory((JSON.parse(String(init.body)) as { provider: string }).provider, "gpt-refreshed")
          : inventory(providerOf(url), "gpt-discovered"));
      }
      if (url.startsWith("/api/ai/settings/models")) return new Response("Not found", { status: 404 });
      return Response.json(managed);
    });
    render(() => <AiSettingsPanel endpoint="/api/ai/settings" fetch={f} />);

    const select = await screen.findByRole("combobox", { name: "Model for OpenAI" });
    await waitFor(() => expect(modelsHeading()).not.toBeInTheDocument());
    expect(f.mock.calls.some(([url]) => String(url).startsWith("/api/ai/settings/models?"))).toBe(true);
    expect(screen.queryByText(unavailable)).not.toBeInTheDocument();
    expect(screen.queryByText("Checking providers for new models…")).not.toBeInTheDocument();
    expect(screen.getByText("claude-x")).toBeInTheDocument();

    await user.click(select);
    expect(await screen.findByRole("option", { name: /gpt-discovered/ })).toBeInTheDocument();
    expect(f).toHaveBeenCalledWith(
      "/api/ai/settings/ladder/models?provider=openai", expect.objectContaining({ method: "GET" }),
    );
    await user.keyboard("{Escape}");

    await user.click(screen.getByRole("button", { name: "Refresh models for OpenAI" }));
    await waitFor(() => expect(f).toHaveBeenCalledWith(
      "/api/ai/settings/ladder/models",
      expect.objectContaining({ method: "POST", body: JSON.stringify({ provider: "openai" }) }),
    ));
    await user.click(screen.getByRole("combobox", { name: "Model for OpenAI" }));
    expect(await screen.findByRole("option", { name: /gpt-refreshed/ })).toBeInTheDocument();
    expect(screen.queryByText(unavailable)).not.toBeInTheDocument();
  });

  it("hides the model manager on tRPC NOT_FOUND, aborts other probes and stops probing", async () => {
    const user = userEvent.setup();
    const signals: AbortSignal[] = [];
    const models = modelsClient((provider, signal) => {
      if (provider === managed.providers[0]!.id) return notFound();
      signals.push(signal!);
      return new Promise(() => {});
    });
    const more = { ...managed, providers: [...managed.providers, { id: "gemini", state: "ready" as const }] };
    const get = vi.fn(async () => more).mockResolvedValueOnce(managed);
    render(() => <AiSettingsPanel client={{ get, save: async () => managed, reset: async () => managed, models }} />);

    await screen.findByText("Active AI Model");
    await waitFor(() => expect(modelsHeading()).not.toBeInTheDocument());
    expect(screen.queryByText(unavailable)).not.toBeInTheDocument();
    expect(signals).toHaveLength(managed.providers.length - 1);
    expect(signals.every((signal) => signal.aborted)).toBe(true);

    await user.click(screen.getByRole("button", { name: "Refresh" }));
    await waitFor(() => expect(get).toHaveBeenCalledTimes(2));
    expect(await screen.findByText("gemini")).toBeInTheDocument();
    expect(models.list).toHaveBeenCalledTimes(managed.providers.length);
    expect(modelsHeading()).not.toBeInTheDocument();
  });

  it("keeps the model manager when discovery fails for another reason", async () => {
    const models = modelsClient(() => Promise.reject(Object.assign(new Error("Down"), { status: 503 })));
    render(() => <AiSettingsPanel snapshot={managed} modelsClient={models} />);
    expect((await screen.findAllByText(unavailable)).length).toBeGreaterThan(0);
    expect(modelsHeading()).toBeInTheDocument();
  });

  it("probes again after switching to an endpoint that serves models", async () => {
    const f = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.startsWith("/old/models")) return new Response(null, { status: 404 });
      if (url.startsWith("/new/models")) return Response.json(inventory(providerOf(url), "gpt-new"));
      return Response.json(managed);
    });
    const [endpoint, setEndpoint] = createSignal("/old");
    render(() => <AiSettingsPanel endpoint={endpoint()} fetch={f} />);
    await screen.findByText("Active AI Model");
    await waitFor(() => expect(modelsHeading()).not.toBeInTheDocument());

    setEndpoint("/new");
    const user = userEvent.setup();
    await user.click(await screen.findByRole("tab", { name: "OpenAI" }));
    expect(await screen.findByRole("switch", { name: "Enable gpt-new from OpenAI" })).toBeInTheDocument();
    expect(modelsHeading()).toBeInTheDocument();
  });

  it("resets the unsupported state when one controller switches its models client", async () => {
    const user = userEvent.setup();
    const [client, setClient] = createSignal<AiModelsClient>(modelsClient(notFound));
    render(() => <AiSettingsPanel snapshot={managed} modelsClient={client()} />);
    await waitFor(() => expect(modelsHeading()).not.toBeInTheDocument());

    setClient(modelsClient(async (provider) => inventory(provider, "gpt-new")));
    await user.click(await screen.findByRole("tab", { name: "OpenAI" }));
    expect(await screen.findByRole("switch", { name: "Enable gpt-new from OpenAI" })).toBeInTheDocument();
  });
});

describe("repeated providers in AI settings", () => {
  const repeatedRoutes = [
    { provider: "openai", model: "gpt-x" },
    { provider: "anthropic", model: "claude-x" },
    { provider: "openai", model: "gpt-mini" },
  ];

  const repeatedSnapshot: AiSettingsSnapshot = {
    ...ladderSnapshot,
    effective: { provider: "openai", model: "gpt-x" },
    ladder: ["openai", "anthropic"],
    ladderRoutes: [
      { provider: "openai", model: "gpt-x", state: "cooldown", cooldownUntil: "2026-12-13T12:00:00.000Z" },
      { provider: "anthropic", model: "claude-x", state: "ready" },
      { provider: "openai", model: "gpt-mini", state: "ready" },
    ],
    ladderSettings: {
      revision: "rev-1",
      deployment: repeatedRoutes,
      saved: repeatedRoutes,
      invalid: false,
    },
  };

  it("validates repeated providers and optional ladderRoutes", () => {
    expect(isAiSettingsSnapshot(repeatedSnapshot)).toBe(true);

    const invalidLadderRoutes: unknown[] = [
      "not-an-array",
      [null],
      [{ provider: "openai", model: "gpt-x" }],
      [{ provider: "openai", model: "gpt-x", state: "disabled" }],
      [{ provider: "openai", model: "gpt-x", state: "cooldown", cooldownUntil: "soon" }],
    ];

    for (const [index, value] of invalidLadderRoutes.entries()) {
      expect(
        isAiSettingsSnapshot({ ...repeatedSnapshot, ladderRoutes: value }),
        `ladderRoutes index ${index} should be rejected`,
      ).toBe(false);
    }
  });

  it("names models in the summary only when a provider repeats", () => {
    const { unmount } = render(() => <AiSettingsPanel snapshot={repeatedSnapshot} />);
    expect(screen.getByText("openai/gpt-x → anthropic/claude-x → openai/gpt-mini")).toBeInTheDocument();
    unmount();

    render(() => <AiSettingsPanel snapshot={defaultsSnapshot} />);
    expect(screen.getByText("anthropic → openai → opencode-go")).toBeInTheDocument();
  });

  it("passes step statuses to FallbackLadderEditor", () => {
    render(() => <AiSettingsPanel snapshot={repeatedSnapshot} />);
    const list = screen.getByRole("list", { name: "Fallback routes" });
    const items = within(list).getAllByRole("listitem");
    expect(items).toHaveLength(3);
    expect(items[0]).toHaveTextContent(/cooldown/i);
    expect(items[2]).toHaveTextContent(/ready/i);
  });
});

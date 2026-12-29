import { render, screen, within } from "@solidjs/testing-library";
import { userEvent } from "@testing-library/user-event";
import { createSignal } from "solid-js";
import { axe } from "vitest-axe";
import { describe, expect, it, vi } from "vitest";
import type { AiModelSettings, AiProviderModels } from "../../src/chat/index.js";
import type { AiModelsController, AiProviderDiscoveryState } from "../../src/ui/ai/create-models-controller.js";
import { ModelManager } from "../../src/ui/ai/model-manager.js";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "../../src/ui/primitives/tabs.js";

const CHECKED_AT = "2026-12-23T10:00:00.000Z";
const providers = [
  { id: "openai", label: "OpenAI", state: "ready" as const },
  { id: "anthropic", label: "Anthropic", state: "ready" as const },
];
const inventory = (provider: string, models: string[]): AiProviderModels => ({
  provider, issues: [], checkedAt: CHECKED_AT,
  models: models.map((model) => ({ provider, model, capabilities: [], source: "live" })),
});
const settings: AiModelSettings = {
  editable: true,
  disabled: [{ provider: "openai", model: "gpt-retired" }],
  inUse: [
    { provider: "openai", model: "gpt-6-luna", usedBy: "override" },
    { provider: "openai", model: "gpt-6-luna", usedBy: "ladder" },
  ],
};

function setup(modelSettings = settings, patch: Partial<AiModelsController> = {}) {
  const [entries, setEntries] = createSignal<Record<string, Partial<AiProviderDiscoveryState>>>({
    openai: { result: inventory("openai", ["gpt-6-luna", "gpt-6.2-sol"]) },
    anthropic: { result: inventory("anthropic", ["claude-sonnet-5-5"]) },
  });
  const models: AiModelsController = {
    entry: (id) => ({ loading: false, refreshing: false, failed: false, ...entries()[id] }),
    ensure: vi.fn(),
    refresh: vi.fn(async () => {}),
    setEnabled: vi.fn(async () => true),
    pending: () => false,
    error: () => undefined,
    ...patch,
  };
  const view = render(() => (
    <ModelManager providers={providers} catalog={[]} modelSettings={modelSettings} models={models} />
  ));
  return { ...view, models, setEntries, user: userEvent.setup() };
}

describe("ModelManager", () => {
  it("renders providers as a single tab row and shows only the active provider's scrollable list", async () => {
    const { container, user } = setup();
    const tablist = screen.getByRole("tablist", { name: "Provider" });
    const tabs = within(tablist).getAllByRole("tab");
    expect(tabs.map((tab) => tab.getAttribute("aria-selected"))).toEqual(["true", "false"]);
    expect(tabs[0]).toHaveAccessibleName("OpenAI");
    expect(tabs[1]).toHaveAccessibleName("Anthropic");
    expect(tabs[0]).toHaveTextContent("2/3");
    expect(tabs[1]).toHaveTextContent("1/1");

    // Only the selected provider's list is visible at a time
    const openai = screen.getByRole("region", { name: "OpenAI models" });
    expect(openai).toHaveTextContent("2 of 3 enabled");
    expect(within(openai).getByText("gpt-retired").closest("li")).toHaveTextContent("Saved");
    expect(within(openai).getByRole("time")).toHaveAttribute("datetime", CHECKED_AT);
    const list = within(openai).getByRole("list", { name: "OpenAI model list" });
    expect(list).toHaveClass("max-h-80", "overflow-y-auto");
    expect(screen.queryByRole("region", { name: "Anthropic models" })).not.toBeInTheDocument();
    expect(screen.queryByText("claude-sonnet-5-5")).not.toBeInTheDocument();
    expect(await axe(container)).toHaveNoViolations();

    // Switching tabs swaps the visible provider list
    await user.click(tabs[1]!);
    expect(tabs[1]).toHaveAttribute("aria-selected", "true");
    expect(screen.queryByRole("region", { name: "OpenAI models" })).not.toBeInTheDocument();
    const anthropic = screen.getByRole("region", { name: "Anthropic models" });
    expect(anthropic).toHaveTextContent("1 of 1 enabled");
    expect(within(anthropic).getByText("claude-sonnet-5-5")).toBeInTheDocument();
    expect(await axe(container)).toHaveNoViolations();
  });

  it("changes a model and announces the result", async () => {
    const { models, user } = setup();
    await user.click(screen.getByRole("switch", { name: "Enable gpt-6.2-sol from OpenAI" }));
    expect(models.setEnabled).toHaveBeenCalledWith({ provider: "openai", model: "gpt-6.2-sol", enabled: false });
    expect(await screen.findByText("gpt-6.2-sol disabled.")).toBeInTheDocument();
  });

  it("keeps an in-use switch focusable, explained and inert", async () => {
    const { models, user } = setup();
    const locked = screen.getByRole("switch", { name: "Enable gpt-6-luna from OpenAI" });
    expect(locked).toHaveAttribute("aria-disabled", "true");
    expect(locked).toHaveAccessibleDescription(
      "Used by the active model override. Used by the fallback ladder. Change the ladder first.",
    );
    locked.focus();
    expect(locked).toHaveFocus();
    await user.click(locked);
    await user.keyboard("{Enter}");
    expect(models.setEnabled).not.toHaveBeenCalled();
  });

  it("lets a disabled model that is in use be enabled again", async () => {
    const route = { provider: "openai", model: "gpt-6-luna" };
    const { models, user } = setup({ editable: true, disabled: [route], inUse: [{ ...route, usedBy: "ladder" }] });
    const control = screen.getByRole("switch", { name: "Enable gpt-6-luna from OpenAI" });
    expect(control).toHaveAttribute("aria-checked", "false");
    expect(control.closest("li")).toHaveTextContent("Disabled");
    await user.click(control);
    expect(models.setEnabled).toHaveBeenCalledWith({ ...route, enabled: true });
  });

  it("searches across tabs, switches to a matching provider tab, and preserves manual tab selection", async () => {
    const { user } = setup(settings, { error: (id) => (id === "openai" ? "Could not update this model. Try again." : undefined) });
    expect(within(screen.getByRole("region", { name: "OpenAI models" })).getByRole("alert"))
      .toHaveTextContent("Could not update this model. Try again.");

    // Typing a query with 0 matches in OpenAI switches to Anthropic where it matches
    await user.type(screen.getByLabelText("Search models"), "sonnet");
    expect(screen.getByRole("tab", { name: "Anthropic" })).toHaveAttribute("aria-selected", "true");
    expect(screen.getByRole("tab", { name: "Anthropic" })).toHaveTextContent("1");
    expect(screen.getByRole("tab", { name: "OpenAI" })).toHaveTextContent("0");
    expect(screen.getByText("claude-sonnet-5-5")).toBeInTheDocument();
    expect(screen.queryByText("gpt-6.2-sol")).not.toBeInTheDocument();

    // Manually clicking back to OpenAI stays there and shows the empty match state
    await user.click(screen.getByRole("tab", { name: "OpenAI" }));
    expect(screen.getByRole("tab", { name: "OpenAI" })).toHaveAttribute("aria-selected", "true");
    expect(screen.getByText("No models match")).toBeInTheDocument();
  });

  it("falls back to the first available provider tab when the selected provider is removed", async () => {
    const user = userEvent.setup();
    const [list, setList] = createSignal(providers);
    const models: AiModelsController = {
      entry: (id) => ({
        loading: false,
        refreshing: false,
        failed: false,
        result: inventory(id, id === "openai" ? ["gpt-6-luna"] : ["claude-sonnet-5-5"]),
      }),
      ensure: vi.fn(),
      refresh: vi.fn(async () => {}),
      setEnabled: vi.fn(async () => true),
      pending: () => false,
      error: () => undefined,
    };
    render(() => (
      <ModelManager providers={list()} catalog={[]} modelSettings={settings} models={models} />
    ));

    await user.click(screen.getByRole("tab", { name: "Anthropic" }));
    expect(screen.getByRole("region", { name: "Anthropic models" })).toBeInTheDocument();

    setList([providers[0]!]);
    expect(screen.getByRole("tab", { name: "OpenAI" })).toHaveAttribute("aria-selected", "true");
    expect(screen.getByRole("region", { name: "OpenAI models" })).toBeInTheDocument();
  });

  it("handles an empty provider list without crashing", () => {
    const models: AiModelsController = {
      entry: () => ({ loading: false, refreshing: false, failed: false }),
      ensure: vi.fn(),
      refresh: vi.fn(async () => {}),
      setEnabled: vi.fn(async () => true),
      pending: () => false,
      error: () => undefined,
    };
    render(() => (
      <ModelManager providers={[]} catalog={[]} modelSettings={settings} models={models} />
    ));
    expect(screen.queryByRole("tablist")).not.toBeInTheDocument();
  });

  it("refreshes every provider and announces completion once", async () => {
    const { models, user } = setup();
    await user.click(screen.getByRole("button", { name: "Refresh models" }));
    expect(models.refresh).toHaveBeenCalledTimes(2);
    expect(await screen.findByText("Models refreshed.")).toBeInTheDocument();
  });

  it("hides switches but keeps the list focusable when read-only", async () => {
    const { container } = setup({ ...settings, editable: false });
    expect(screen.queryByRole("switch")).not.toBeInTheDocument();
    expect(screen.getByRole("list", { name: "OpenAI model list" })).toHaveAttribute("tabindex", "0");
    expect(await axe(container)).toHaveNoViolations();
  });

  it("keeps unselected tab count pill styling distinct when nested inside an outer selected TabsContent", async () => {
    const user = userEvent.setup();
    const models: AiModelsController = {
      entry: (id) => ({
        loading: false,
        refreshing: false,
        failed: false,
        result: inventory(id, id === "openai" ? ["gpt-6-luna", "gpt-6.2-sol"] : ["claude-sonnet-5-5"]),
      }),
      ensure: vi.fn(),
      refresh: vi.fn(async () => {}),
      setEnabled: vi.fn(async () => true),
      pending: () => false,
      error: () => undefined,
    };
    render(() => (
      <Tabs defaultValue="providers">
        <TabsList>
          <TabsTrigger value="providers">Providers</TabsTrigger>
        </TabsList>
        <TabsContent value="providers">
          <ModelManager providers={providers} catalog={[]} modelSettings={settings} models={models} />
        </TabsContent>
      </Tabs>
    ));

    const openAiCount = screen.getByRole("tab", { name: "OpenAI" }).querySelector("[data-tab-count]")!;
    const anthropicCount = screen.getByRole("tab", { name: "Anthropic" }).querySelector("[data-tab-count]")!;
    expect(openAiCount).toHaveClass("bg-muted", "text-foreground");
    expect(openAiCount).not.toHaveClass("bg-background/70");
    expect(anthropicCount).toHaveClass("bg-background/70", "text-muted-foreground");
    expect(anthropicCount).not.toHaveClass("bg-muted");

    await user.click(screen.getByRole("tab", { name: "Anthropic" }));
    expect(anthropicCount).toHaveClass("bg-muted", "text-foreground");
    expect(openAiCount).toHaveClass("bg-background/70", "text-muted-foreground");
  });

  it("keeps focus and row order when discovery finishes", () => {
    const { setEntries } = setup();
    const control = screen.getByRole("switch", { name: "Enable gpt-6.2-sol from OpenAI" });
    control.focus();
    setEntries({ openai: { result: inventory("openai", ["gpt-new", "gpt-6-luna", "gpt-6.2-sol"]) } });
    expect(control).toHaveFocus();
    const names = within(screen.getByRole("list", { name: "OpenAI model list" }))
      .getAllByRole("switch").map((item) => item.getAttribute("aria-label"));
    expect(names.at(-1)).toBe("Enable gpt-new from OpenAI");
  });

  it("supports searchable=false, showRefreshButton=false, custom header props, and collapsible disclosure", async () => {
    const user = userEvent.setup();
    const onCustomAction = vi.fn();
    const models: AiModelsController = {
      entry: (id) => ({
        loading: false,
        refreshing: false,
        failed: false,
        result: inventory(id, id === "openai" ? ["gpt-6-luna"] : ["claude-sonnet-5-5"]),
      }),
      ensure: vi.fn(),
      refresh: vi.fn(async () => {}),
      setEnabled: vi.fn(async () => true),
      pending: () => false,
      error: () => undefined,
    };

    const { container } = render(() => (
      <main>
        <ModelManager
          providers={providers}
          catalog={[]}
          modelSettings={settings}
          models={models}
          searchable={false}
          showRefreshButton={false}
          collapsible
          defaultOpen
          title="Eligible catalog"
          description={null}
          headerActions={<button type="button" onClick={onCustomAction}>Export list</button>}
        />
      </main>
    ));

    expect(screen.queryByLabelText("Search models")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Refresh models" })).not.toBeInTheDocument();
    expect(screen.queryByText(/New models are enabled automatically/)).not.toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Eligible catalog" })).toBeInTheDocument();

    const trigger = screen.getByRole("button", { name: "Eligible catalog" });
    expect(trigger).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByRole("list", { name: "OpenAI model list" })).toBeVisible();

    // Header action button must not toggle collapse
    await user.click(screen.getByRole("button", { name: "Export list" }));
    expect(onCustomAction).toHaveBeenCalledOnce();
    expect(trigger).toHaveAttribute("aria-expanded", "true");

    // Collapsing hides the body cleanly
    await user.click(trigger);
    expect(trigger).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByRole("list", { name: "OpenAI model list" })).toBeNull();
    expect(await axe(container)).toHaveNoViolations();
  });

  it("preserves search query and auto-switched provider tab across collapse and expand", async () => {
    const user = userEvent.setup();
    const models: AiModelsController = {
      entry: (id) => ({
        loading: false,
        refreshing: false,
        failed: false,
        result: inventory(id, id === "openai" ? ["gpt-6-luna"] : ["claude-sonnet-5-5"]),
      }),
      ensure: vi.fn(),
      refresh: vi.fn(async () => {}),
      setEnabled: vi.fn(async () => true),
      pending: () => false,
      error: () => undefined,
    };

    render(() => (
      <ModelManager
        providers={providers}
        catalog={[]}
        modelSettings={settings}
        models={models}
        collapsible
      />
    ));

    const search = screen.getByLabelText("Search models");
    await user.type(search, "sonnet");
    expect(screen.getByRole("tab", { name: "Anthropic" })).toHaveAttribute("aria-selected", "true");
    expect(screen.getByText("claude-sonnet-5-5")).toBeVisible();

    const trigger = screen.getByRole("button", { name: "Models" });
    await user.click(trigger);
    expect(trigger).toHaveAttribute("aria-expanded", "false");
    expect(screen.getByText("claude-sonnet-5-5")).not.toBeVisible();

    await user.click(trigger);
    expect(trigger).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByLabelText("Search models")).toHaveValue("sonnet");
    expect(screen.getByRole("tab", { name: "Anthropic" })).toHaveAttribute("aria-selected", "true");
    expect(screen.getByText("claude-sonnet-5-5")).toBeVisible();
    expect(screen.queryByText("No models match")).toBeNull();
  });

  it("announces Refresh models into a non-hidden live region even while collapsed", async () => {
    const user = userEvent.setup();
    const refresh = vi.fn(async () => {});
    const models: AiModelsController = {
      entry: (id) => ({
        loading: false,
        refreshing: false,
        failed: false,
        result: inventory(id, id === "openai" ? ["gpt-6-luna"] : ["claude-sonnet-5-5"]),
      }),
      ensure: vi.fn(),
      refresh,
      setEnabled: vi.fn(async () => true),
      pending: () => false,
      error: () => undefined,
    };

    render(() => (
      <ModelManager
        providers={providers}
        catalog={[]}
        modelSettings={settings}
        models={models}
        collapsible
        defaultOpen={false}
      />
    ));

    const trigger = screen.getByRole("button", { name: "Models" });
    expect(trigger).toHaveAttribute("aria-expanded", "false");

    await user.click(screen.getByRole("button", { name: "Refresh models" }));
    expect(refresh).toHaveBeenCalledTimes(2);
    expect(trigger).toHaveAttribute("aria-expanded", "false");

    const liveStatus = await screen.findByText("Models refreshed.");
    expect(liveStatus).toHaveAttribute("aria-live", "polite");
    expect(liveStatus.closest("[hidden]")).toBeNull();
  });
});

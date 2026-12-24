import { render, screen, within } from "@solidjs/testing-library";
import { userEvent } from "@testing-library/user-event";
import { createSignal } from "solid-js";
import { axe } from "vitest-axe";
import { describe, expect, it, vi } from "vitest";
import type { AiModelSettings, AiProviderModels } from "../../src/chat/index.js";
import type { AiModelsController, AiProviderDiscoveryState } from "../../src/ui/ai/create-models-controller.js";
import { ModelManager } from "../../src/ui/ai/model-manager.js";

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
  it("lists discovered and saved models with enabled counts", async () => {
    const { container } = setup();
    const openai = screen.getByRole("region", { name: "OpenAI models" });
    expect(openai).toHaveTextContent("2 of 3 enabled");
    expect(within(openai).getByText("gpt-retired").closest("li")).toHaveTextContent("Saved");
    expect(within(openai).getByRole("time")).toHaveAttribute("datetime", CHECKED_AT);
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

  it("searches, and reports a failed change inside its provider", async () => {
    const { user } = setup(settings, { error: (id) => (id === "openai" ? "Could not update this model. Try again." : undefined) });
    expect(within(screen.getByRole("region", { name: "OpenAI models" })).getByRole("alert"))
      .toHaveTextContent("Could not update this model. Try again.");
    await user.type(screen.getByLabelText("Search models"), "sonnet");
    expect(screen.getByText("claude-sonnet-5-5")).toBeInTheDocument();
    expect(screen.queryByText("gpt-6.2-sol")).not.toBeInTheDocument();
  });

  it("refreshes every shown provider and announces completion once", async () => {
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
});

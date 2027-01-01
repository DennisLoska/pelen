import { render, screen, waitFor, within } from "@solidjs/testing-library";
import { userEvent } from "@testing-library/user-event";
import { axe } from "vitest-axe";
import { describe, expect, it, vi } from "vitest";
import type { AiModelSettings, AiProviderModels, AiSettingsSnapshot } from "../../src/chat/index.js";
import { createAiSettings, ModelManager } from "../../src/ui/index.js";
import { deferred } from "../helpers/async.js";
import { defaultsSnapshot, fakeSettingsClient, withCapability } from "./fixtures/ai-settings.js";

const CHECKED_AT = "2026-12-23T10:00:00.000Z";
const inventory = (provider: string, models: string[], patch: Partial<AiProviderModels> = {}): AiProviderModels => ({
  capability: "chat", provider, issues: [], checkedAt: CHECKED_AT,
  models: models.map((model) => ({ provider, model, capabilities: [], source: "live" })),
  ...patch,
});
const LIVE: Record<string, string[]> = { openai: ["gpt-x", "gpt-mini"], anthropic: ["claude-x", "claude-sonnet"] };

function snapshotWith(models: Partial<AiModelSettings> = {}): AiSettingsSnapshot {
  return {
    ...defaultsSnapshot,
    providers: [
      { id: "openai", label: "OpenAI", state: "ready" },
      { id: "anthropic", label: "Anthropic", state: "ready" },
    ],
    models: {
      editable: true,
      disabled: [{ provider: "openai", model: "gpt-retired" }],
      inUse: [{ provider: "openai", model: "gpt-x", capability: "chat" }],
      ...models,
    },
  };
}

const httpError = (status: number) => Object.assign(new Error("request failed"), { status });

async function setup(
  snapshot = snapshotWith(),
  overrides: Parameters<typeof fakeSettingsClient>[1] = {},
  searchable?: boolean,
) {
  const client = fakeSettingsClient(snapshot, {
    models: async ({ provider }) => inventory(provider, LIVE[provider] ?? []),
    ...overrides,
  });
  const settings = createAiSettings({ client });
  const view = render(() => <ModelManager settings={settings} searchable={searchable} />);
  await waitFor(() => expect(settings.snapshot()).toBeDefined());
  return { ...view, client, settings, user: userEvent.setup() };
}
const control = (model: string, provider = "OpenAI"): HTMLElement =>
  screen.getByRole("switch", { name: `Enable ${model} from ${provider}` });

describe("ModelManager", () => {
  it("shows one tab per provider and discovers models when a tab is shown", async () => {
    const { container, client, user } = await setup();
    const tabs = within(screen.getByRole("tablist", { name: "Provider" })).getAllByRole("tab");
    expect(tabs.map((tab) => tab.getAttribute("aria-selected"))).toEqual(["true", "false"]);
    expect(tabs[0]).toHaveAccessibleName("OpenAI");
    expect(client.models.mock.calls.map(([query]) => query.provider)).toEqual(["openai"]);
    expect(await screen.findByRole("time")).toHaveAttribute("datetime", CHECKED_AT);
    expect(tabs[0]).toHaveTextContent("2/3");
    expect(screen.getByText("2 of 3 enabled")).toBeInTheDocument();
    expect(screen.getByRole("list", { name: "OpenAI model list" })).toBeInTheDocument();
    expect(await axe(container)).toHaveNoViolations();

    await user.click(tabs[1]!);
    expect(screen.queryByRole("list", { name: "OpenAI model list" })).not.toBeInTheDocument();
    expect(await screen.findByRole("list", { name: "Anthropic model list" })).toBeInTheDocument();
    expect(client.models.mock.calls.map(([query]) => query.provider)).toEqual(["openai", "anthropic"]);
  });

  it("disables and enables a model and announces it", async () => {
    const { client, user } = await setup();
    await user.click(control("gpt-mini"));
    expect(client.setModelEnabled).toHaveBeenCalledWith(
      { provider: "openai", model: "gpt-mini", enabled: false }, expect.any(AbortSignal));
    expect(await screen.findByText("gpt-mini disabled.")).toBeInTheDocument();
    expect(control("gpt-mini")).toHaveAttribute("aria-checked", "false");
    await user.click(control("gpt-mini"));
    expect(await screen.findByText("gpt-mini enabled.")).toBeInTheDocument();
  });

  it("flips a switch at once and turns it back when the server refuses", async () => {
    const answer = deferred<AiSettingsSnapshot>();
    const { user } = await setup(snapshotWith(), { setModelEnabled: () => answer.promise });
    await user.click(control("gpt-mini"));
    expect(control("gpt-mini")).toHaveAttribute("aria-checked", "false");
    expect(control("gpt-mini")).toHaveAttribute("aria-busy", "true");
    answer.reject(httpError(500));
    expect(await screen.findByRole("alert")).toHaveTextContent("Could not update this model. Try again.");
    expect(control("gpt-mini")).toHaveAttribute("aria-checked", "true");
    expect(control("gpt-mini")).not.toHaveAttribute("aria-busy");
  });

  it("explains a model that a ladder uses since", async () => {
    const { user } = await setup(snapshotWith(), { setModelEnabled: async () => { throw httpError(409); } });
    await user.click(control("gpt-mini"));
    expect(await screen.findByRole("alert")).toHaveTextContent("A fallback ladder uses this model.");
  });

  it("keeps the switch of a model in use focusable, explained and inert", async () => {
    const { client, user } = await setup();
    const locked = control("gpt-x");
    expect(locked).toHaveAttribute("aria-disabled", "true");
    expect(locked).toHaveAccessibleDescription("Used by a fallback ladder. Change the ladder first.");
    locked.focus();
    await user.click(locked);
    await user.keyboard("{Enter}");
    expect(locked).toHaveFocus();
    expect(client.setModelEnabled).not.toHaveBeenCalled();
  });

  it("lets a disabled model that is in use be enabled again", async () => {
    const route = { provider: "openai", model: "gpt-x" };
    const { client, user } = await setup(snapshotWith({ disabled: [route] }));
    await user.click(control("gpt-x"));
    expect(client.setModelEnabled).toHaveBeenCalledWith({ ...route, enabled: true }, expect.any(AbortSignal));
  });

  it("keeps the tab of a provider whose last model is enabled again", async () => {
    const snapshot = withCapability(
      snapshotWith({ disabled: [{ provider: "extra", model: "only" }], inUse: [] }), "chat", {});
    const { user } = await setup(
      { ...snapshot, providers: [...snapshot.providers, { id: "extra", label: "Extra", state: "ready" }] },
      { models: async ({ provider }) => inventory(provider, LIVE[provider] ?? [], { issues: ["unsupported"] }) },
    );
    await user.click(screen.getByRole("tab", { name: "Extra" }));
    await user.click(control("only", "Extra"));
    expect(await screen.findByText("only enabled.")).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "Extra" })).toHaveAttribute("aria-selected", "true");
  });

  it("opens the first tab with a match and stays on a tab that the user opens", async () => {
    const { user } = await setup();
    await user.type(screen.getByRole("textbox", { name: "Search models" }), "sonnet");
    expect(screen.getByRole("tab", { name: "Anthropic" })).toHaveAttribute("aria-selected", "true");
    expect(screen.getByRole("tab", { name: "OpenAI" })).toHaveTextContent("0");
    expect(await screen.findByText("claude-sonnet")).toBeInTheDocument();
    await user.click(screen.getByRole("tab", { name: "OpenAI" }));
    expect(screen.getByText("No models match")).toBeInTheDocument();
  });

  it("can leave out the search field", async () => {
    await setup(snapshotWith(), {}, false);
    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
    expect(screen.getByRole("tablist")).toBeInTheDocument();
  });

  it("refreshes every provider and announces the result once", async () => {
    const models = vi.fn(async ({ provider }: { provider: string }) => inventory(provider, LIVE[provider] ?? []));
    const { user, client } = await setup(snapshotWith(), { models });
    await screen.findByRole("time");
    client.models.mockClear();
    await user.click(screen.getByRole("button", { name: "Refresh models" }));
    expect(await screen.findByText("Models refreshed.")).toBeInTheDocument();
    expect(client.models.mock.calls.map(([query]) => [query.provider, query.refresh]))
      .toEqual([["openai", true], ["anthropic", true]]);
    models.mockRejectedValueOnce(new Error("offline"));
    await user.click(screen.getByRole("button", { name: "Refresh models" }));
    expect(await screen.findByText("Some providers could not be refreshed.")).toBeInTheDocument();
    expect(screen.getByText("Model discovery is temporarily unavailable.")).toBeInTheDocument();
  });

  it("keeps the focus and the row order when discovery finishes", async () => {
    const answer = deferred<AiProviderModels>();
    await setup(snapshotWith(), { models: () => answer.promise });
    const item = control("gpt-mini");
    item.focus();
    answer.resolve(inventory("openai", ["gpt-new", "gpt-x", "gpt-mini"]));
    await waitFor(() => expect(control("gpt-new")).toBeInTheDocument());
    expect(item).toHaveFocus();
    expect(screen.getAllByRole("switch").at(-1)).toBe(control("gpt-new"));
  });

  it("has no switches but a focusable list when the server does not allow changes", async () => {
    const { container } = await setup(snapshotWith({ editable: false }));
    expect(screen.queryByRole("switch")).not.toBeInTheDocument();
    expect(screen.getByRole("list", { name: "OpenAI model list" })).toHaveAttribute("tabindex", "0");
    expect(await axe(container)).toHaveNoViolations();
  });

  it("renders without providers", async () => {
    await setup({ ...snapshotWith(), providers: [] });
    expect(screen.queryByRole("tablist")).not.toBeInTheDocument();
  });
});

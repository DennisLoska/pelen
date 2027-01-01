import { render, screen, waitFor, within } from "@solidjs/testing-library";
import { userEvent } from "@testing-library/user-event";
import { createSignal } from "solid-js";
import { axe } from "vitest-axe";
import { describe, expect, it, vi } from "vitest";
import type { AiProviderModels, AiRoute, AiSettingsClient, AiSettingsSnapshot } from "../../src/chat/index.js";
import { createAiSettings, ModelPicker, type ModelPickerProps } from "../../src/ui/index.js";
import { deferred } from "../helpers/async.js";
import {
  defaultsSnapshot,
  embeddingState,
  fakeSettingsClient,
  voiceSnapshot,
  withCapability,
} from "./fixtures/ai-settings.js";

const httpError = (status: number) => Object.assign(new Error("request failed"), { status });

async function setup(
  snapshot: AiSettingsSnapshot = defaultsSnapshot,
  props: Partial<ModelPickerProps> = {},
  overrides: Parameters<typeof fakeSettingsClient>[1] = {},
) {
  const client = fakeSettingsClient(snapshot, overrides);
  const settings = createAiSettings({ client });
  const view = render(() => <ModelPicker capability="chat" settings={settings} {...props} />);
  await waitFor(() => expect(settings.snapshot()).toBeDefined());
  return { ...view, client, settings, user: userEvent.setup() };
}
const trigger = (): HTMLElement => screen.getByRole("button", { name: /model/i });
const options = (): (string | undefined)[] => screen.getAllByRole("option").map((option) => option.dataset["model"]);
const highlighted = (input: HTMLElement): string | undefined =>
  document.getElementById(input.getAttribute("aria-activedescendant") ?? "")?.dataset["model"];

describe("ModelPicker", () => {
  it("opens a list that is grouped by provider and asks the providers only then", async () => {
    const { client, user, baseElement } = await setup();
    expect(trigger()).toHaveAccessibleName("Text model Claude X Anthropic");
    expect(client.models).not.toHaveBeenCalled();
    await user.click(trigger());
    const list = await screen.findByRole("listbox", { name: "Text model" });
    expect(client.models.mock.calls.map(([query]) => query.provider)).toEqual(["anthropic", "openai", "opencode-go"]);
    expect(within(list).getAllByRole("group")).toHaveLength(3);
    expect(within(list).getByRole("group", { name: /OpenCode Go unconfigured/ })).toBeInTheDocument();
    expect(within(list).getByRole("option", { name: /Claude X/ })).toHaveAttribute("aria-selected", "true");
    expect(within(list).getByRole("option", { name: /Claude X/ })).toHaveTextContent("Vision · Tools · JSON");
    await waitFor(() => expect(screen.getByRole("combobox", { name: "Search text models" })).toHaveFocus());
    expect(await axe(baseElement, { rules: { region: { enabled: false } } })).toHaveNoViolations();
  });

  it("searches, moves and chooses with the keyboard, then saves the first step at once", async () => {
    const { client, user } = await setup();
    trigger().focus();
    await user.keyboard("{Enter}");
    const input = await screen.findByRole("combobox");
    await waitFor(() => expect(input).toHaveFocus());
    expect(highlighted(input)).toBe("claude-x");
    await user.keyboard("{ArrowDown}");
    expect(highlighted(input)).toBe("claude-sonnet");
    await user.keyboard("{ArrowUp}{ArrowUp}");
    expect(highlighted(input)).toBe("deepseek-v4");
    await user.type(input, "openai");
    expect(options()).toEqual(["gpt-x", "gpt-mini"]);
    expect(highlighted(input)).toBe("gpt-x");
    await user.type(input, " mini");
    expect(options()).toEqual(["gpt-mini"]);
    await user.keyboard("{Enter}");
    await waitFor(() => expect(trigger()).toHaveTextContent("GPT Mini"));
    expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
    expect(client.saveLadder).toHaveBeenCalledWith({
      capability: "chat",
      expectedRevision: "r1",
      routes: [
        { provider: "openai", model: "gpt-mini" },
        { provider: "openai", model: "gpt-x" },
        { provider: "opencode-go", model: "deepseek-v4" },
      ],
    }, expect.any(AbortSignal));
    await waitFor(() => expect(trigger()).toHaveFocus());
  });

  it("scrolls the list to the highlighted model and never the page", async () => {
    // Rows of 40 px in a list that shows two of them. jsdom has no layout.
    const row = (element: HTMLElement) => screen.queryAllByRole("option").indexOf(element);
    vi.spyOn(HTMLElement.prototype, "offsetTop", "get").mockImplementation(function (this: HTMLElement) { return row(this) * 40; });
    vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(40);
    vi.spyOn(Element.prototype, "clientHeight", "get").mockReturnValue(80);
    const scrollIntoView = vi.fn();
    Element.prototype.scrollIntoView = scrollIntoView;
    try {
      const { user } = await setup();
      await user.click(trigger());
      const list = await screen.findByRole("listbox");
      await waitFor(() => expect(screen.getByRole("combobox")).toHaveFocus());
      await user.keyboard("{End}");
      expect(list.scrollTop).toBe((options().length - 2) * 40);
      await user.keyboard("{Home}");
      expect(list.scrollTop).toBe(0);
      expect(scrollIntoView).not.toHaveBeenCalled();
    } finally {
      vi.restoreAllMocks();
      Reflect.deleteProperty(Element.prototype, "scrollIntoView");
    }
  });

  it("says when nothing matches", async () => {
    const { user } = await setup();
    await user.click(trigger());
    await user.type(await screen.findByRole("combobox"), "zzz");
    expect(screen.getByText("No text models match")).toBeInTheDocument();
    expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
  });

  it("can leave out the search field and the visible label", async () => {
    const { user } = await setup(voiceSnapshot, { capability: "transcription", searchable: false, showLabel: false });
    expect(screen.queryByText("Speech-to-text model")).not.toBeInTheDocument();
    const button = screen.getByRole("button", { name: "Speech-to-text model: GPT-4o mini Transcribe, OpenAI" });
    await user.click(button);
    const list = await screen.findByRole("listbox");
    expect(screen.queryByRole("combobox")).not.toBeInTheDocument();
    await waitFor(() => expect(list).toHaveFocus());
    await user.keyboard("{ArrowDown} ");
    await waitFor(() => expect(button).toHaveTextContent("GPT-4o Transcribe"));
  });

  it("leaves the choice to onSelect and shows the given value", async () => {
    const [value, setValue] = createSignal<AiRoute | null>(null);
    const client = fakeSettingsClient(withCapability(defaultsSnapshot, "chat", { editable: false, ladder: undefined }));
    const settings = createAiSettings({ client });
    render(() => <ModelPicker capability="chat" settings={settings} value={value()} onSelect={setValue} />);
    const user = userEvent.setup();
    const button = await screen.findByRole("button", { name: "Text model Choose a text model" });
    expect(screen.queryByText("The text model cannot be changed here.")).not.toBeInTheDocument();
    await user.click(button);
    await user.click(await screen.findByRole("option", { name: /GPT Mini/ }));
    expect(value()).toEqual({ provider: "openai", model: "gpt-mini" });
    expect(button).toHaveTextContent("GPT Mini");
    expect(client.saveLadder).not.toHaveBeenCalled();
  });

  it("changes only the draft while the ladder has unsaved changes", async () => {
    const { client, settings, user } = await setup();
    const text = settings.capability("chat");
    text.remove(text.steps()[2]!.id);
    await user.click(trigger());
    await user.click(await screen.findByRole("option", { name: /GPT Mini/ }));
    expect(await screen.findByText(/Save the ladder to use this model/)).toBeInTheDocument();
    expect(client.saveLadder).not.toHaveBeenCalled();
    expect(trigger()).toHaveTextContent("GPT Mini");
    text.discard();
    expect(screen.queryByText(/Save the ladder/)).not.toBeInTheDocument();
    expect(trigger()).toHaveTextContent("Claude X");
  });

  it("keeps its messages when the settings are loaded again", async () => {
    const { settings, user } = await setup(defaultsSnapshot, {}, {
      get: async () => structuredClone(defaultsSnapshot),
      saveLadder: async () => { throw httpError(500); },
    });
    await user.click(trigger());
    await user.click(await screen.findByRole("option", { name: /GPT Mini/ }));
    await screen.findByRole("alert");
    await settings.refresh();
    expect(screen.getByRole("alert")).toHaveTextContent("Could not update the fallback ladder.");

    const text = settings.capability("chat");
    text.remove(text.steps()[2]!.id);
    await user.click(trigger());
    await user.click(await screen.findByRole("option", { name: /GPT Mini/ }));
    await screen.findByText(/Save the ladder to use this model/);
    await settings.refresh();
    expect(screen.getByText(/Save the ladder to use this model/)).toBeInTheDocument();
  });

  it("keeps its messages when the settings are loaded again", async () => {
    const { settings, user } = await setup(defaultsSnapshot, {}, {
      get: async () => structuredClone(defaultsSnapshot),
      saveLadder: async () => { throw httpError(500); },
    });
    await user.click(trigger());
    await user.click(await screen.findByRole("option", { name: /GPT Mini/ }));
    await screen.findByRole("alert");
    await settings.refresh();
    expect(screen.getByRole("alert")).toHaveTextContent("Could not update the fallback ladder.");

    const text = settings.capability("chat");
    text.remove(text.steps()[2]!.id);
    await user.click(trigger());
    await user.click(await screen.findByRole("option", { name: /GPT Mini/ }));
    await screen.findByText(/Save the ladder to use this model/);
    await settings.refresh();
    expect(screen.getByText(/Save the ladder to use this model/)).toBeInTheDocument();
  });

  it("says nothing about a draft when the choice leads back to the saved ladder", async () => {
    const { settings, user } = await setup();
    const text = settings.capability("chat");
    text.move(text.steps()[1]!.id, 0);
    await user.click(trigger());
    await user.click(await screen.findByRole("option", { name: /Claude X/ }));
    await waitFor(() => expect(text.dirty()).toBe(false));
    await new Promise((resolve) => setTimeout(resolve, 5));
    expect(screen.queryByText(/Save the ladder/)).not.toBeInTheDocument();
  });

  it.each([
    [409, "The ladder changed in the meantime, so nothing was saved. Choose the model again."],
    [400, "Check that each provider and model is eligible."],
    [500, "Could not update the fallback ladder. Try again."],
  ])("explains a %i and keeps the previous model", async (status, message) => {
    const { user } = await setup(defaultsSnapshot, {}, {
      saveLadder: async () => { throw httpError(status); },
    });
    await user.click(trigger());
    await user.click(await screen.findByRole("option", { name: /GPT Mini/ }));
    expect(await screen.findByRole("alert")).toHaveTextContent(message);
    expect(trigger()).toHaveTextContent("Claude X");
  });

  it("confirms an embedding model of another Embedding Space and returns the focus", async () => {
    const { client, user } = await setup(
      withCapability(defaultsSnapshot, "embedding", embeddingState), { capability: "embedding" });
    await user.click(trigger());
    expect(await screen.findByRole("option", { name: /Nomic Embed/ })).toHaveTextContent("768 dimensions Not loaded");
    await user.click(screen.getByRole("option", { name: /Nomic Embed/ }));
    const dialog = await screen.findByRole("dialog", { name: "Re-index required" });
    await user.click(within(dialog).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    await waitFor(() => expect(trigger()).toHaveFocus());
    expect(client.saveLadder).not.toHaveBeenCalled();

    await user.click(trigger());
    await user.click(await screen.findByRole("option", { name: /Nomic Embed/ }));
    await user.click(await screen.findByRole("button", { name: "Replace ladder" }));
    await waitFor(() => expect(trigger()).toHaveTextContent("Nomic Embed"));
    expect(client.saveLadder.mock.calls[0]![0].routes).toEqual([{ provider: "lmstudio", model: "nomic-embed" }]);
  });

  it("keeps an open confirmation when another capability is saved", async () => {
    const { client, settings, user } = await setup(
      withCapability(defaultsSnapshot, "embedding", embeddingState), { capability: "embedding" });
    await user.click(trigger());
    await user.click(await screen.findByRole("option", { name: /Nomic Embed/ }));
    await screen.findByRole("dialog", { name: "Re-index required" });
    await settings.capability("chat").use({ provider: "openai", model: "gpt-x" });
    await user.click(screen.getByRole("button", { name: "Replace ladder" }));
    await waitFor(() => expect(trigger()).toHaveTextContent("Nomic Embed"));
    expect(client.saveLadder).toHaveBeenCalledTimes(2);
  });

  it("keeps an open confirmation when another capability is saved", async () => {
    const { client, settings, user } = await setup(
      withCapability(defaultsSnapshot, "embedding", embeddingState), { capability: "embedding" });
    await user.click(trigger());
    await user.click(await screen.findByRole("option", { name: /Nomic Embed/ }));
    await screen.findByRole("dialog", { name: "Re-index required" });
    await settings.capability("chat").use({ provider: "openai", model: "gpt-x" });
    await user.click(screen.getByRole("button", { name: "Replace ladder" }));
    await waitFor(() => expect(trigger()).toHaveTextContent("Nomic Embed"));
    expect(client.saveLadder).toHaveBeenCalledTimes(2);
  });

  it("forgets a confirmation that belongs to another capability", async () => {
    const [capability, setCapability] = createSignal<"embedding" | "chat">("embedding");
    const client = fakeSettingsClient(withCapability(defaultsSnapshot, "embedding", embeddingState));
    const settings = createAiSettings({ client });
    render(() => <ModelPicker capability={capability()} settings={settings} />);
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: /^Embedding model/ }));
    const option = await screen.findByRole("option", { name: /Nomic Embed/ });
    option.click();
    setCapability("chat");
    await new Promise((resolve) => setTimeout(resolve, 5));
    expect(screen.queryByRole("dialog", { name: "Re-index required" })).not.toBeInTheDocument();
    expect(client.saveLadder).not.toHaveBeenCalled();
  });

  it("forgets a confirmation and a failure that belong to another server", async () => {
    const snapshot = withCapability(defaultsSnapshot, "embedding", embeddingState);
    const first = fakeSettingsClient(snapshot, { saveLadder: async () => { throw httpError(500); } });
    const second = fakeSettingsClient(snapshot);
    const [client, setClient] = createSignal<AiSettingsClient>(first);
    render(() => {
      const settings = createAiSettings({ get client() { return client(); } } as { client: AiSettingsClient });
      return <><ModelPicker capability="embedding" settings={settings} /><ModelPicker capability="chat" settings={settings} /></>;
    });
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: /^Text model/ }));
    await user.click(await screen.findByRole("option", { name: /GPT Mini/ }));
    await screen.findByRole("alert");
    await user.click(screen.getByRole("button", { name: /^Embedding model/ }));
    await user.click(await screen.findByRole("option", { name: /Nomic Embed/ }));
    await screen.findByRole("dialog", { name: "Re-index required" });
    setClient(second);
    expect(await screen.findByText("Qwen Embed")).toBeInTheDocument();
    expect(second.get).toHaveBeenCalled();
    expect(screen.queryByRole("dialog", { name: "Re-index required" })).not.toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("is disabled and says so when the server does not allow changes", async () => {
    await setup(withCapability(defaultsSnapshot, "chat", { editable: false, ladder: undefined }));
    expect(trigger()).toBeDisabled();
    expect(screen.getByText("The text model cannot be changed here.")).toBeInTheDocument();
  });

  it("adds discovered models without moving the highlight, and reports issues per provider", async () => {
    const answers = new Map(["anthropic", "openai", "opencode-go"].map((id) => [id, deferred<AiProviderModels>()]));
    const { user, client } = await setup(defaultsSnapshot, {}, { models: ({ provider }) => answers.get(provider)!.promise });
    await user.click(trigger());
    const input = await screen.findByRole("combobox");
    await user.keyboard("{ArrowDown}");
    expect(screen.getByText("Loading models…")).toBeInTheDocument();
    const answer = (provider: string, models: string[], issues: AiProviderModels["issues"] = []) =>
      answers.get(provider)!.resolve({
        capability: "chat", provider, issues, checkedAt: null,
        models: models.map((model) => ({ provider, model, capabilities: [], source: "live" })),
      });
    answer("anthropic", ["claude-a-new", "claude-x", "claude-sonnet"]);
    answer("openai", [], ["rate_limited"]);
    answer("opencode-go", [], ["unconfigured"]);
    await waitFor(() => expect(options()).toContain("claude-a-new"));
    expect(highlighted(input)).toBe("claude-sonnet");
    expect(screen.getByText("OpenAI: The provider rate limit prevented model discovery.")).toBeInTheDocument();
    // The group heading already says that a provider is not configured.
    expect(screen.queryByText(/not configured for model discovery/)).not.toBeInTheDocument();
    await waitFor(() => expect(screen.queryByText("Loading models…")).not.toBeInTheDocument());

    const before = client.models.mock.calls.length;
    await user.click(screen.getByRole("button", { name: "Refresh text models" }));
    expect(client.models.mock.calls.slice(before).every(([query]) => query.refresh === true)).toBe(true);
    expect(client.models.mock.calls.length - before).toBe(3);
  });
});

import { render, screen, waitFor, within } from "@solidjs/testing-library";
import { userEvent } from "@testing-library/user-event";
import { createSignal, For, Show, type JSX } from "solid-js";
import { axe } from "vitest-axe";
import { describe, expect, it, vi } from "vitest";
import type { AiCapability } from "../../src/chat/index.js";
import {
  ActiveRoute,
  AiSettingsAlert,
  AiSettingsProvider,
  CapabilityLabel,
  ChatSettingsPanel,
  createAiSettings,
  FallbackLadderEditor,
  getPelenUiMessages,
  ModelManager,
  ModelPicker,
  PelenApiProvider,
  PelenUiProvider,
  ProviderStatusList,
  useAiSettings,
  VoiceSettingsCard,
  type AiSettingsController,
} from "../../src/ui/index.js";
import { ALL_CAPABILITIES } from "../chat/server/capability-fixtures.js";
import { defaultsSnapshot, fakeSettingsClient, withCapability } from "./fixtures/ai-settings.js";
import { capabilityServer, LADDERS, SETTINGS, type CapabilityServer } from "./helpers/capability-server.js";

/** Renders blocks below one provider that talks to a real Pelen Server. */
function renderBlocks(blocks: () => JSX.Element, server = capabilityServer()) {
  let settings!: AiSettingsController;
  const view = render(() => {
    settings = createAiSettings({ endpoint: SETTINGS, fetch: server.fetch });
    return <AiSettingsProvider settings={settings}>{blocks()}</AiSettingsProvider>;
  });
  return { ...view, server, settings, user: userEvent.setup() };
}
const group = (name: string) => screen.findByRole("group", { name });
const steps = (name = "Text fallback steps") =>
  within(screen.getByRole("list", { name })).getAllByRole("listitem");
const saveElsewhere = (server: CapabilityServer, capability: AiCapability, expectedRevision: string, routes: object[]) =>
  server.fetch(LADDERS, {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ capability, expectedRevision, routes }),
  });

const everyBlock = (capability: AiCapability) => (
  <section>
    <CapabilityLabel capability={capability} as="h3" description />
    <FallbackLadderEditor capability={capability} />
    <ModelPicker capability={capability} />
    <ActiveRoute capability={capability} />
    <ProviderStatusList capability={capability} />
  </section>
);

describe("AI settings blocks", () => {
  it("work in any order and number with one initial request", async () => {
    const { server } = renderBlocks(() => (
      <>
        <ModelPicker capability="image" />
        <For each={[...ALL_CAPABILITIES].reverse()}>{everyBlock}</For>
        <FallbackLadderEditor capability="chat" />
        <ActiveRoute capability="chat" />
      </>
    ));
    expect(await screen.findAllByText("alpha / chat-a")).toHaveLength(2);
    expect(screen.getAllByRole("list", { name: "Text fallback steps" })).toHaveLength(2);
    expect(screen.getByText("alpha / embed-small")).toBeInTheDocument();
    await new Promise((resolve) => setTimeout(resolve, 5));
    expect(server.calls).toEqual([`GET ${SETTINGS}`]);
  });

  it("need a provider or a settings prop, which wins over the provider", async () => {
    expect(() => render(() => <ActiveRoute capability="chat" />)).toThrow("AiSettingsProvider");
    expect(() => render(() => { useAiSettings(); return <p />; })).toThrow("AiSettingsProvider");
    const own = fakeSettingsClient();
    const { server } = renderBlocks(() => <ActiveRoute capability="chat" settings={createAiSettings({ client: own })} />);
    expect(await screen.findByText("anthropic / claude-x")).toBeInTheDocument();
    expect(own.get).toHaveBeenCalledOnce();
    await waitFor(() => expect(server.calls).toEqual([`GET ${SETTINGS}`]));
  });

  it("load from the API Base of the provider or of the Pelen API Context", async () => {
    const server = capabilityServer();
    vi.stubGlobal("fetch", server.fetch);
    try {
      const first = render(() => <AiSettingsProvider apiBase="/api"><ActiveRoute capability="chat" /></AiSettingsProvider>);
      expect(await screen.findByText("alpha / chat-a")).toBeInTheDocument();
      first.unmount();
      render(() => (
        <PelenApiProvider apiBase="/api">
          <AiSettingsProvider><ActiveRoute capability="chat" /></AiSettingsProvider>
        </PelenApiProvider>
      ));
      expect(await screen.findByText("alpha / chat-a")).toBeInTheDocument();
      expect(server.calls).toEqual([`GET ${SETTINGS}`, `GET ${SETTINGS}`]);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("keep a draft while no block shows it", async () => {
    const [shown, setShown] = createSignal(true);
    const { user, server } = renderBlocks(() => <Show when={shown()}><FallbackLadderEditor capability="chat" /></Show>);
    await user.click(await screen.findByRole("button", { name: "Remove chat-a" }));
    setShown(false);
    expect(screen.queryByRole("list")).not.toBeInTheDocument();
    setShown(true);
    expect(steps()).toHaveLength(1);
    await user.click(screen.getByRole("button", { name: "Save text ladder" }));
    await waitFor(() => expect(screen.getByText("Saved ladder")).toBeInTheDocument());
    expect(server.count(`GET ${SETTINGS}`)).toBe(1);
  });

  it("for one capability stay in sync", async () => {
    const { user } = renderBlocks(() => (
      <>
        <ActiveRoute capability="chat" />
        <ModelPicker capability="chat" />
        <div data-testid="left"><FallbackLadderEditor capability="chat" /></div>
        <div data-testid="right"><FallbackLadderEditor capability="chat" /></div>
        <FallbackLadderEditor capability="image" />
      </>
    ));
    const left = within(await screen.findByTestId("left"));
    const right = within(screen.getByTestId("right"));
    await user.click(await left.findByRole("button", { name: "Move chat-b up" }));
    expect(right.getAllByRole("listitem")[0]).toHaveTextContent("chat-b");
    expect(right.getByText("Unsaved")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^Text model (?!for)/ })).toHaveTextContent("chat-b");
    // The server still follows the saved ladder, and other capabilities are not affected.
    expect(screen.getByText("alpha / chat-a")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Save image ladder" })).toBeDisabled();

    await user.click(right.getByRole("button", { name: "Save text ladder" }));
    expect(await screen.findByText("beta / chat-b")).toBeInTheDocument();
    expect(left.getByText("Saved ladder")).toBeInTheDocument();
  });

  it.each(["en", "de"] as const)("name their capability in every block (%s)", async (locale) => {
    const t = getPelenUiMessages(locale).aiCapabilities;
    const { container } = renderBlocks(() => (
      <PelenUiProvider locale={locale}><For each={ALL_CAPABILITIES}>{everyBlock}</For><ModelManager /></PelenUiProvider>
    ));
    await screen.findByText("alpha / chat-a");
    expect(screen.getByRole("group", { name: getPelenUiMessages(locale).aiSettings.modelsTitle })).toHaveAccessibleName(
      expect.stringContaining(t.name("chat")),
    );
    for (const capability of ALL_CAPABILITIES) {
      const blocks = container.querySelectorAll(`[data-capability="${capability}"]`);
      expect(blocks).toHaveLength(5);
      expect(screen.getByRole("heading", { name: t.name(capability) })).toBeInTheDocument();
      for (const label of [t.ladder, t.model, t.activeModel, t.providers]) {
        expect(screen.getByRole("group", { name: label(capability) })).toHaveAttribute("data-capability", capability);
      }
    }
    const names = screen.getAllByRole("group").map((element) => element.getAttribute("aria-label"));
    expect(new Set(names).size).toBe(names.length);
    const buttons = screen.getAllByRole("button").map((button) => button.getAttribute("aria-label")).filter(Boolean);
    expect(new Set(buttons).size).toBe(buttons.length);
    expect(await axe(container)).toHaveNoViolations();
  });

  it("switch the language live", async () => {
    const [locale, setLocale] = createSignal<"en" | "de">("en");
    renderBlocks(() => (
      <PelenUiProvider locale={locale()}><FallbackLadderEditor capability="transcription" /></PelenUiProvider>
    ));
    expect(await screen.findByRole("button", { name: "Save speech-to-text ladder" })).toHaveTextContent("Save");
    setLocale("de");
    expect(screen.getByRole("button", { name: "Sprache-zu-Text-Kette speichern" })).toHaveTextContent("Speichern");
  });

  it("follow a changed capability and forget what belonged to the previous one", async () => {
    const [capability, setCapability] = createSignal<AiCapability>("chat");
    const server = capabilityServer();
    const { user } = renderBlocks(() => (
      <><ModelPicker capability={capability()} /><FallbackLadderEditor capability={capability()} /></>
    ), server);
    server.intercept((call) => (call === `PUT ${LADDERS}` ? new Response(null, { status: 503 }) : undefined));
    await user.click(await screen.findByRole("button", { name: /^Text model alpha|^Text model chat-a/ }));
    await user.click(await screen.findByRole("option", { name: /chat-b/ }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Could not update the fallback ladder");
    setCapability("image");
    await group("Image fallback ladder");
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^Image model Paint/ })).toBeInTheDocument();
  });

  it("show one alert after a failed load, recover, and keep the settings when a later load fails", async () => {
    const server = capabilityServer();
    server.intercept(() => new Response("sk-SECRET", { status: 500 }));
    const { user, settings, container } = renderBlocks(() => (
      <><AiSettingsAlert /><For each={ALL_CAPABILITIES}>{everyBlock}</For><ModelManager /></>
    ), server);
    expect(await screen.findAllByRole("alert")).toHaveLength(1);
    expect(screen.getAllByText("The text settings could not be loaded.")).toHaveLength(4);
    expect(document.body).not.toHaveTextContent("SECRET");
    expect(await axe(container)).toHaveNoViolations();
    server.intercept(undefined);
    await user.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText("alpha / chat-a")).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();

    server.intercept(() => new Response(null, { status: 500 }));
    await settings.refresh();
    expect(screen.getByRole("alert")).toBeInTheDocument();
    expect(screen.getByText("alpha / chat-a")).toBeInTheDocument();
  });

  it("explain a capability that the server does not expose", async () => {
    renderBlocks(() => <ModelPicker capability="image" />, capabilityServer({ capabilities: ["chat"] }));
    expect(await screen.findByText("Image is not available.")).toBeInTheDocument();
    expect(screen.getByText(/aiSettingsFeature\(\{ capabilities/)).toBeInTheDocument();
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });
});

describe("CapabilityLabel", () => {
  it("renders a badge or a heading of the wanted level", () => {
    render(() => (
      <>
        <CapabilityLabel capability="chat" />
        <CapabilityLabel capability="transcription" as="h2" description />
      </>
    ));
    expect(screen.getByText("Text")).toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 2, name: "Speech to text" })).toBeInTheDocument();
    expect(screen.getByText("Turns recorded speech into text on your server.")).toBeInTheDocument();
  });
});

describe("ActiveRoute", () => {
  const show = (snapshot = defaultsSnapshot) => {
    const settings = createAiSettings({ client: fakeSettingsClient(snapshot) });
    render(() => <ActiveRoute capability="chat" settings={settings} />);
  };

  it("names model, provider and source", async () => {
    show();
    expect(await screen.findByText("Claude X")).toBeInTheDocument();
    expect(screen.getByText("Anthropic")).toBeInTheDocument();
    expect(screen.getByText("anthropic / claude-x")).toBeInTheDocument();
    expect(screen.getByText("Deployment Defaults")).toBeInTheDocument();
    expect(screen.queryByText(/First choice/)).not.toBeInTheDocument();
  });

  it("says why the first choice does not answer", async () => {
    const until = "2026-12-06T21:00:00.000Z";
    show(withCapability(defaultsSnapshot, "chat", {
      effective: { provider: "openai", model: "gpt-x" },
      routes: [
        { provider: "anthropic", model: "claude-x", state: "cooldown", cooldownUntil: until },
        { provider: "openai", model: "gpt-x", state: "ready" },
      ],
    }));
    expect(await screen.findByText("openai / gpt-x")).toBeInTheDocument();
    const note = screen.getByText("First choice: Claude X").parentElement!;
    expect(note).toHaveTextContent(/cooldown until/);
    expect(note.querySelector("time")).toHaveAttribute("datetime", until);
  });

  it("says that no model is ready", async () => {
    show(withCapability(defaultsSnapshot, "chat", {
      effective: null,
      effectiveStatus: { state: "unconfigured" },
      routes: [{ provider: "anthropic", model: "claude-x", state: "unconfigured" }],
    }));
    expect(await screen.findByText("No text model is ready.")).toBeInTheDocument();
    expect(screen.getByText("First choice: Claude X").parentElement).toHaveTextContent("unconfigured");
  });
});

describe("speech-to-text blocks in the voice card", () => {
  it("edit the ladder inside ChatSettingsPanel", async () => {
    const user = userEvent.setup();
    const server = capabilityServer();
    const [language, setLanguage] = createSignal("en-US");
    render(() => (
      <ChatSettingsPanel
        endpoint={SETTINGS} fetch={server.fetch} persist={false}
        voiceCardProps={{ defaultMode: "provider", persistMode: false, class: language() }}
      />
    ));
    await user.click(await screen.findByRole("button", { name: "Move Listen up" }));
    // An unrelated prop keeps the draft.
    setLanguage("de-DE");
    await user.click(screen.getByRole("button", { name: "Save speech-to-text ladder" }));
    expect(await screen.findByText("beta / listen-1")).toBeInTheDocument();
    expect(server.count(`GET ${SETTINGS}`)).toBe(1);
  });

  it("load only once Option 2 is shown, from an API Base, shared settings or the provider", async () => {
    const user = userEvent.setup();
    const server = capabilityServer();
    const create = () => createAiSettings({ endpoint: SETTINGS, fetch: server.fetch });
    const card = { defaultMode: "browser", persistMode: false } as const;
    for (const view of [
      () => <VoiceSettingsCard {...card} apiBase="/api" fetch={server.fetch} />,
      () => <VoiceSettingsCard {...card} settings={create()} />,
    ]) {
      server.calls.length = 0;
      const { unmount } = render(view);
      await new Promise((resolve) => setTimeout(resolve, 5));
      expect(server.calls).toEqual([]);
      await user.click(screen.getByRole("tab", { name: "Provider API (Server)" }));
      expect(await screen.findByText("alpha / hear-1")).toBeInTheDocument();
      expect(server.calls).toEqual([`GET ${SETTINGS}`]);
      unmount();
    }
    server.calls.length = 0;
    render(() => <AiSettingsProvider settings={create()}><VoiceSettingsCard {...card} defaultMode="provider" /></AiSettingsProvider>);
    expect(await screen.findByText("alpha / hear-1")).toBeInTheDocument();
    expect(server.calls).toEqual([`GET ${SETTINGS}`]);
  });
});

describe("conflicts over HTTP", () => {
  it("shows the newer ladder and lets the user replace it or drop the draft", async () => {
    const { user, server } = renderBlocks(() => <FallbackLadderEditor capability="chat" />);
    await user.click(await screen.findByRole("button", { name: "Move chat-b up" }));
    const { capabilities } = await (await server.fetch(SETTINGS)).json() as typeof defaultsSnapshot;
    await saveElsewhere(server, "chat", capabilities.chat!.ladder!.revision, [{ provider: "beta", model: "chat-b" }]);

    await user.click(screen.getByRole("button", { name: "Save text ladder" }));
    const notice = await screen.findByRole("alert");
    expect(notice).toHaveTextContent("1. chat-b (beta)");
    expect(steps()).toHaveLength(2);
    await user.click(within(notice).getByRole("button", { name: "Replace with my changes" }));
    await waitFor(() => expect(screen.queryByRole("alert")).not.toBeInTheDocument());
    expect(screen.getByText("Saved ladder")).toBeInTheDocument();
    expect(steps().map((step) => step.textContent)).toEqual([
      expect.stringContaining("chat-b"), expect.stringContaining("chat-a"),
    ]);
  });
});

import { render, screen, waitFor } from "@solidjs/testing-library";
import { userEvent } from "@testing-library/user-event";
import { createSignal } from "solid-js";
import { axe } from "vitest-axe";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AiSettingsPanel } from "../../src/ui/ai/ai-settings-panel.js";
import { createAiSettings } from "../../src/ui/ai/create-ai-settings.js";
import type { AiModelsController } from "../../src/ui/ai/create-models-controller.js";
import { FallbackLadderEditor } from "../../src/ui/ai/fallback-ladder-editor.js";
import { ModelManager } from "../../src/ui/ai/model-manager.js";
import { ProviderModelTabs } from "../../src/ui/ai/provider-model-tabs.js";
import { ChatSettingsPanel } from "../../src/ui/chat/chat-settings-panel.js";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "../../src/ui/primitives/collapsible.js";
import { createMemoryModelStore } from "../../src/ui/voice/local-models.js";
import { VoiceSettingsCard } from "../../src/ui/voice/voice-settings-card.js";
import { chatState, defaultsSnapshot, fakeSettingsClient, voiceSnapshot } from "./fixtures/ai-settings.js";

const ladderState = chatState.ladder!;
const modelSettings = defaultsSnapshot.models;

/** Settings that are already loaded, so every card renders at once. */
function loaded(snapshot = defaultsSnapshot) {
  const client = fakeSettingsClient(snapshot);
  const settings = createAiSettings({ client });
  settings.applySnapshot(snapshot);
  return { client, settings };
}

function makeModelsController(): AiModelsController {
  return {
    entry: (id) => ({
      loading: false,
      refreshing: false,
      failed: false,
      result: {
        capability: "chat",
        provider: id,
        issues: [],
        checkedAt: "2026-12-23T10:00:00.000Z",
        models: [{ provider: id, model: `${id}-m1`, capabilities: [], source: "live" }],
      },
    }),
    ensure: vi.fn(),
    refresh: vi.fn(async () => {}),
    setEnabled: vi.fn(async () => true),
    pending: () => false,
    error: () => undefined,
  };
}

afterEach(() => {
  localStorage.clear();
  vi.restoreAllMocks();
});

describe("Collapsible settings cards", () => {
  it("keeps the AiSettingsPanel cards non-collapsible by default", () => {
    const { container } = render(() => <AiSettingsPanel controller={loaded().settings} />);

    expect(container.querySelectorAll('[data-slot="settings-card-trigger"]')).toHaveLength(0);
    for (const heading of ["Chat model", "Models", "Providers"]) {
      expect(screen.getByRole("heading", { name: heading })).toBeInTheDocument();
      expect(screen.queryByRole("button", { name: heading })).toBeNull();
    }
  });

  it("collapses and expands every AiSettingsPanel card without header actions toggling it", async () => {
    const user = userEvent.setup();
    const onRefresh = vi.fn();
    const { client, settings } = loaded();

    const { container } = render(() => (
      <main>
        <AiSettingsPanel controller={settings} onRefresh={onRefresh} collapsible />
      </main>
    ));

    const triggers = [...container.querySelectorAll<HTMLElement>('[data-slot="settings-card-trigger"]')];
    expect(triggers.map((trigger) => trigger.textContent)).toEqual(["Chat model", "Models", "Providers"]);
    for (const trigger of triggers) {
      expect(trigger.querySelector("button")).toBeNull();
      expect(trigger).toHaveAttribute("aria-expanded", "true");
      expect(trigger.getAttribute("aria-controls")).toBeTruthy();
    }
    expect(await axe(container)).toHaveNoViolations();

    await user.click(screen.getByRole("button", { name: /^Refresh$/ }));
    await waitFor(() => expect(onRefresh).toHaveBeenCalledOnce());
    await user.click(screen.getByRole("button", { name: /^Refresh models$/ }));
    expect(client.models).toHaveBeenCalledWith(expect.objectContaining({ refresh: true }), expect.any(AbortSignal));
    for (const trigger of triggers) expect(trigger).toHaveAttribute("aria-expanded", "true");

    // By pointer and by keyboard
    for (const [index, press] of ["click", "{Enter}", " "].entries()) {
      const trigger = triggers[index]!;
      const content = document.getElementById(trigger.getAttribute("aria-controls")!)!;
      if (press === "click") await user.click(trigger);
      else {
        trigger.focus();
        await user.keyboard(press);
      }
      expect(trigger).toHaveAttribute("aria-expanded", "false");
      expect(content).toHaveAttribute("hidden");
      expect(content).not.toBeVisible();
    }
    expect(await axe(container)).toHaveNoViolations();

    await user.click(triggers[0]!);
    expect(screen.getByText("anthropic / claude-x")).toBeVisible();
  });

  it("supports per-card open state, title, description, header actions and classes on AiSettingsPanel", async () => {
    const user = userEvent.setup();
    const [providersOpen, setProvidersOpen] = createSignal(false);
    const onProvidersToggle = vi.fn((next: boolean) => setProvidersOpen(next));
    const onExtraClick = vi.fn();

    render(() => (
      <AiSettingsPanel
        controller={loaded().settings}
        collapsible
        defaultOpen={{ modelManager: false }}
        capabilityCards={{
          chat: {
            collapsible: false,
            title: "Current Model",
            description: null,
            headerActions: <button type="button" onClick={onExtraClick}>Inspect</button>,
            class: "custom-chat-card",
            contentClass: "custom-chat-content",
          },
        }}
        cards={{
          modelManager: { description: "Models people may pick." },
          providers: { open: providersOpen(), onOpenChange: onProvidersToggle },
        }}
      />
    ));

    expect(screen.getByRole("heading", { name: "Current Model" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Current Model" })).toBeNull();
    await user.click(screen.getByRole("button", { name: "Inspect" }));
    expect(onExtraClick).toHaveBeenCalledOnce();
    expect(document.querySelector(".custom-chat-card .custom-chat-content")).not.toBeNull();

    expect(screen.getByRole("button", { name: "Models" })).toHaveAttribute("aria-expanded", "false");
    expect(screen.getByText("Models people may pick.")).toBeInTheDocument();

    const providersTrigger = screen.getByRole("button", { name: "Providers" });
    expect(providersTrigger).toHaveAttribute("aria-expanded", "false");
    await user.click(providersTrigger);
    expect(onProvidersToggle).toHaveBeenCalledWith(true);
    expect(providersTrigger).toHaveAttribute("aria-expanded", "true");
  });

  it("supports collapsible behavior and per-card overrides on both ChatSettingsPanel cards (Chat + Voice)", async () => {
    const user = userEvent.setup();
    const [voiceOpen, setVoiceOpen] = createSignal(false);
    const onVoiceToggle = vi.fn((next: boolean) => setVoiceOpen(next));
    const onChatAction = vi.fn();

    // Default non-collapsible
    const { container: defaultContainer, unmount } = render(() => (
      <ChatSettingsPanel
        persist={false}
        voiceCardProps={{
          settings: loaded(voiceSnapshot).settings,
          defaultMode: "provider", persistMode: false, modelStore: createMemoryModelStore(),
        }}
      />
    ));
    expect(defaultContainer.querySelectorAll('[data-slot="settings-card-trigger"]')).toHaveLength(0);
    unmount();

    // Collapsible with defaultOpen map, controlled voice open, and custom chat headerActions
    const { container } = render(() => (
      <main>
        <ChatSettingsPanel
          persist={false}
          collapsible
          defaultOpen={{ chat: true, voice: true }}
          voiceCardProps={{
            settings: loaded(voiceSnapshot).settings,
            defaultMode: "provider",
            persistMode: false,
            showModeBadge: true,
            modelStore: createMemoryModelStore(),
          }}
          cards={{
            chat: {
              title: "Chat Preferences",
              headerActions: <button type="button" onClick={onChatAction}>Reset defaults</button>,
            },
            voice: {
              open: voiceOpen(),
              onOpenChange: onVoiceToggle,
            },
          }}
        />
      </main>
    ));

    const chatTrigger = screen.getByRole("button", { name: "Chat Preferences" });
    const voiceTrigger = screen.getByRole("button", { name: "Voice & Speech-to-Text" });
    expect(chatTrigger).toHaveAttribute("aria-expanded", "true");
    expect(voiceTrigger).toHaveAttribute("aria-expanded", "false");
    expect(screen.getByRole("switch", { name: "Floating chat button" })).toBeVisible();
    expect(screen.queryByRole("tab", { name: /Provider API \(Server\)/i })).toBeNull();
    expect(await axe(container)).toHaveNoViolations();

    // Header action button does not collapse Chat card
    await user.click(screen.getByRole("button", { name: "Reset defaults" }));
    expect(onChatAction).toHaveBeenCalledOnce();
    expect(chatTrigger).toHaveAttribute("aria-expanded", "true");

    // Collapse Chat card and expand controlled Voice card
    await user.click(chatTrigger);
    expect(chatTrigger).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByRole("switch", { name: "Floating chat button" })).toBeNull();

    await user.click(voiceTrigger);
    expect(onVoiceToggle).toHaveBeenCalledWith(true);
    expect(voiceTrigger).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByRole("tab", { name: /Provider API \(Server\)/i })).toBeVisible();
    expect(await axe(container)).toHaveNoViolations();
  });

  it("supports standalone collapsible FallbackLadderEditor, ModelManager, and VoiceSettingsCard", async () => {
    const user = userEvent.setup();
    const [ladderOpen, setLadderOpen] = createSignal(false);

    const { container } = render(() => (
      <main>
        <FallbackLadderEditor
          capability="chat"
          state={ladderState}
          providers={defaultsSnapshot.providers}
          collapsible
          open={ladderOpen()}
          onOpenChange={setLadderOpen}
          title="Custom Ladder"
        />
        <ModelManager
          providers={defaultsSnapshot.providers}
          catalog={chatState.catalog}
          modelSettings={modelSettings}
          models={makeModelsController()}
          collapsible
          defaultOpen={false}
        />
        <VoiceSettingsCard
          defaultMode="provider"
          persistMode={false}
          settings={loaded(voiceSnapshot).settings}
          collapsible
          defaultOpen={false}
          title="Dictation"
        />
      </main>
    ));

    const ladderTrigger = screen.getByRole("button", { name: "Custom Ladder" });
    const modelsTrigger = screen.getByRole("button", { name: "Models" });
    const voiceTrigger = screen.getByRole("button", { name: "Dictation" });

    expect(ladderTrigger).toHaveAttribute("aria-expanded", "false");
    expect(modelsTrigger).toHaveAttribute("aria-expanded", "false");
    expect(voiceTrigger).toHaveAttribute("aria-expanded", "false");
    expect(await axe(container)).toHaveNoViolations();

    await user.click(ladderTrigger);
    expect(ladderTrigger).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByRole("list", { name: "Fallback routes" })).toBeVisible();

    await user.click(modelsTrigger);
    expect(modelsTrigger).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByLabelText("Search models")).toBeVisible();

    await user.click(voiceTrigger);
    expect(voiceTrigger).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByRole("radiogroup", { name: "Transcription models" })).toBeVisible();
    expect(await axe(container)).toHaveNoViolations();
  });

  it("keeps an unsaved pick, the search and the add-step form across collapse and re-expand", async () => {
    const user = userEvent.setup();
    const { client, settings } = loaded();
    render(() => (
      <AiSettingsPanel
        controller={settings} collapsible sections={{ modelManager: false }}
        capabilityCards={{ chat: { ladderDefaultOpen: true } }}
      />
    ));

    await user.type(screen.getByRole("textbox", { name: "Search chat models" }), "gpt-mini");
    await user.click(screen.getByRole("radio", { name: /GPT Mini/ }));
    await user.click(screen.getByRole("button", { name: "Add fallback step" }));
    const addGroup = screen.getByRole("group", { name: "Add fallback step" });
    expect(addGroup).toBeVisible();

    const trigger = screen.getByRole("button", { name: "Chat model" });
    await user.click(trigger);
    expect(trigger).toHaveAttribute("aria-expanded", "false");
    expect(addGroup).not.toBeVisible();

    await user.click(trigger);
    expect(screen.getByRole("group", { name: "Add fallback step" })).toBeVisible();
    expect(screen.getByRole("textbox", { name: "Search chat models" })).toHaveValue("gpt-mini");
    await user.click(screen.getByRole("button", { name: "Save chat model" }));
    await waitFor(() => expect(client.saveLadder.mock.calls[0]?.[0].routes?.[0]).toEqual({ provider: "openai", model: "gpt-mini" }));
  });

  it("mounts JSX title, description, and headerActions slots exactly once and omits empty action wrappers for falsy values", async () => {
    const user = userEvent.setup();
    const counts = {
      aiTitle: 0,
      aiDesc: 0,
      aiAction: 0,
      chatTitle: 0,
      voiceDesc: 0,
      voiceAction: 0,
    };

    const AiTitle = () => { counts.aiTitle += 1; return <span>Counted AI Title</span>; };
    const AiDesc = () => { counts.aiDesc += 1; return <span>Counted AI Desc</span>; };
    const AiAction = () => { counts.aiAction += 1; return <button type="button">Counted AI Action</button>; };
    const ChatTitle = () => { counts.chatTitle += 1; return <span>Counted Chat Title</span>; };
    const VoiceDesc = () => { counts.voiceDesc += 1; return <span>Counted Voice Desc</span>; };
    const VoiceAction = () => { counts.voiceAction += 1; return <button type="button">Counted Voice Action</button>; };

    const chatCardConfig = {
      title: <AiTitle />,
      description: <AiDesc />,
      headerActions: <AiAction />,
    };
    const [providersOpen, setProvidersOpen] = createSignal(true);

    const { container: aiContainer, unmount } = render(() => (
      <AiSettingsPanel
        controller={loaded().settings}
        collapsible
        sections={{ modelManager: false }}
        capabilityCards={{ chat: chatCardConfig }}
        cards={{ providers: { open: providersOpen(), onOpenChange: setProvidersOpen } }}
      />
    ));

    expect(counts.aiTitle).toBe(1);
    expect(counts.aiDesc).toBe(1);
    expect(counts.aiAction).toBe(1);

    // Toggling sibling providers card must not remount the JSX slots of the chat card
    await user.click(screen.getByRole("button", { name: "Providers" }));
    expect(counts.aiTitle).toBe(1);
    expect(counts.aiDesc).toBe(1);
    expect(counts.aiAction).toBe(1);

    // Chat card action and the refresh button of the Providers card
    expect(aiContainer.querySelectorAll('[data-slot="settings-card-actions"]')).toHaveLength(2);
    unmount();

    // ChatSettingsPanel + voiceCardProps single-mount check and falsy headerActions omission
    const { container: chatContainer } = render(() => (
      <ChatSettingsPanel
        persist={false}
        collapsible
        voiceCardProps={{
          settings: loaded(voiceSnapshot).settings,
          defaultMode: "provider",
          persistMode: false,
          description: <VoiceDesc />,
          headerActions: <VoiceAction />,
          modelStore: createMemoryModelStore(),
        }}
        cards={{
          chat: {
            title: <ChatTitle />,
            headerActions: false,
          },
        }}
      />
    ));

    expect(counts.chatTitle).toBe(1);
    expect(counts.voiceDesc).toBe(1);
    expect(counts.voiceAction).toBe(1);

    // Chat card has headerActions={false} and no built-in actions -> no actions wrapper
    const chatHeader = screen.getByRole("button", { name: "Counted Chat Title" }).closest("div")!.parentElement!;
    expect(chatHeader.querySelector('[data-slot="settings-card-actions"]')).toBeNull();
    // Voice card still renders its actions wrapper (mode badge + VoiceAction)
    expect(chatContainer.querySelectorAll('[data-slot="settings-card-actions"]').length).toBe(1);
  });

  it("defers mounting initially closed collapsible content and avoids stale tabindex='0' on nested TabsContent after expanding", async () => {
    const user = userEvent.setup();
    const [voiceOpen, setVoiceOpen] = createSignal(false);
    const onIgnoredOpenChange = vi.fn();

    const { container } = render(() => (
      <main>
        <ModelManager
          providers={defaultsSnapshot.providers}
          catalog={chatState.catalog}
          modelSettings={modelSettings}
          models={makeModelsController()}
          collapsible
          defaultOpen={false}
        />
        <VoiceSettingsCard
          defaultMode="provider"
          persistMode={false}
          settings={loaded(voiceSnapshot).settings}
          collapsible
          open={voiceOpen()}
          onOpenChange={onIgnoredOpenChange}
          title="Dictation"
        />
      </main>
    ));

    // Before first open, collapsible content is not mounted into the DOM
    expect(container.querySelectorAll('[role="tabpanel"]')).toHaveLength(0);

    // Clicking a controlled closed trigger whose parent does not open it keeps content unmounted
    await user.click(screen.getByRole("button", { name: "Dictation" }));
    expect(onIgnoredOpenChange).toHaveBeenCalledWith(true);
    expect(container.querySelectorAll('[role="tabpanel"]')).toHaveLength(0);

    // Expanding uncontrolled ModelManager mounts ProviderModelTabs visible -> no stale tabindex="0"
    await user.click(screen.getByRole("button", { name: "Models" }));
    const modelTabPanels = screen.getAllByRole("tabpanel");
    expect(modelTabPanels).toHaveLength(1);
    expect(modelTabPanels[0]).not.toHaveAttribute("tabindex");

    // Expanding controlled VoiceSettingsCard mounts outer mode Tabs and inner STT ProviderModelTabs cleanly
    setVoiceOpen(true);
    await waitFor(() => expect(screen.getAllByRole("tabpanel").length).toBeGreaterThanOrEqual(3));
    for (const panel of screen.getAllByRole("tabpanel")) {
      expect(panel).not.toHaveAttribute("tabindex");
    }

    // Collapsing after first open still preserves mounted state (forceMount stays active once opened)
    const searchInput = screen.getByRole("textbox", { name: "Search models" });
    await user.type(searchInput, "claude");
    await user.click(screen.getByRole("button", { name: "Models" }));
    await user.click(screen.getByRole("button", { name: "Models" }));
    expect(screen.getByRole("textbox", { name: "Search models" })).toHaveValue("claude");
  });

  it("clears stale tabindex='0' on nested tabpanels mutated while collapsed, and preserves tabindex='0' on non-focusable panels", async () => {
    const user = userEvent.setup();
    const [extraItems, setExtraItems] = createSignal(false);

    render(() => (
      <main>
        <Collapsible forceMount defaultOpen={false}>
          <CollapsibleTrigger>Toggle provider tabs</CollapsibleTrigger>
          <CollapsibleContent>
            <ProviderModelTabs
              tabs={[
                { id: "openai", label: "OpenAI", countText: "1/1", matchedCount: 1 },
                { id: "empty", label: "Empty", countText: "0/0", matchedCount: 0 },
              ]}
              searchLabel="Search providers"
              searchPlaceholder="Filter"
              tabsLabel="Capability providers"
              renderPanel={(providerId) =>
                providerId === "openai" ? (
                  <div>
                    <button type="button">Select gpt-6.2-sol</button>
                    {extraItems() ? <button type="button">Select gpt-6-luna</button> : null}
                  </div>
                ) : (
                  <p>No interactive controls here</p>
                )
              }
            />
          </CollapsibleContent>
        </Collapsible>
      </main>
    ));

    // Expanding a forceMount collapsible with nested ProviderModelTabs must clear stale tabindex="0"
    const toggle = screen.getByRole("button", { name: "Toggle provider tabs" });
    await user.click(toggle);
    await waitFor(() => {
      const panel = screen.getByRole("tabpanel");
      expect(panel).not.toHaveAttribute("tabindex");
    });

    // Collapse, mutate panel DOM while hidden (triggers Kobalte MutationObserver to set tabindex="0"), then re-expand
    await user.click(toggle);
    setExtraItems(true);
    await waitFor(() => {
      const hiddenPanel = document.querySelector('[role="tabpanel"]');
      expect(hiddenPanel).toHaveAttribute("tabindex", "0");
    });

    await user.click(toggle);
    await waitFor(() => {
      const panel = screen.getByRole("tabpanel");
      expect(panel).not.toHaveAttribute("tabindex");
    });

    // Switching to a tabpanel with zero tabbable descendants keeps tabindex="0" for keyboard accessibility
    await user.click(screen.getByRole("tab", { name: /Empty/ }));
    await waitFor(() => {
      const emptyPanel = screen.getByRole("tabpanel");
      expect(emptyPanel).toHaveAttribute("tabindex", "0");
    });
  });

  it("preserves unsaved card state after a controlled open prop transitions from false to undefined", async () => {
    const user = userEvent.setup();
    const [lockedClosed, setLockedClosed] = createSignal(true);
    const { client, settings } = loaded();

    render(() => (
      <AiSettingsPanel
        controller={settings}
        sections={{ modelManager: false }}
        capabilityCards={{ chat: { collapsible: true, open: lockedClosed() ? false : undefined } }}
      />
    ));

    const trigger = screen.getByRole("button", { name: "Chat model" });
    expect(trigger).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByRole("textbox", { name: "Search chat models" })).toBeNull();

    // Release controlled open (false -> undefined): card opens via defaultOpen=true
    setLockedClosed(false);
    await waitFor(() => expect(trigger).toHaveAttribute("aria-expanded", "true"));

    const pickerSearch = screen.getByRole("textbox", { name: "Search chat models" });
    await user.type(pickerSearch, "gpt-mini");
    await user.click(screen.getByRole("radio", { name: /GPT Mini/ }));
    expect(screen.getByRole("button", { name: "Save chat model" })).toBeEnabled();

    // Collapse and re-expand: hasOpened must have latched so unsaved state survives
    await user.click(trigger);
    expect(trigger).toHaveAttribute("aria-expanded", "false");
    await user.click(trigger);
    expect(trigger).toHaveAttribute("aria-expanded", "true");

    expect(screen.getByRole("textbox", { name: "Search chat models" })).toHaveValue("gpt-mini");
    const saveBtn = screen.getByRole("button", { name: "Save chat model" });
    expect(saveBtn).toBeEnabled();
    await user.click(saveBtn);
    await waitFor(() => expect(client.saveLadder.mock.calls[0]?.[0].routes?.[0]).toEqual({ provider: "openai", model: "gpt-mini" }));
  });
});

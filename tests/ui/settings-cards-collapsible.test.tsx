import { render, screen, waitFor } from "@solidjs/testing-library";
import { userEvent } from "@testing-library/user-event";
import { createSignal } from "solid-js";
import { axe } from "vitest-axe";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createAiSettings } from "../../src/ui/ai/create-ai-settings.js";
import { ProviderModelTabs } from "../../src/ui/ai/provider-model-tabs.js";
import { ChatSettingsPanel } from "../../src/ui/chat/chat-settings-panel.js";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "../../src/ui/primitives/collapsible.js";
import { createMemoryModelStore } from "../../src/ui/voice/local-models.js";
import { VoiceSettingsCard } from "../../src/ui/voice/voice-settings-card.js";
import { fakeSettingsClient, voiceSnapshot } from "./fixtures/ai-settings.js";

/** Speech-to-text settings for the voice card, which loads them. */
const voiceSettings = () => createAiSettings({ client: fakeSettingsClient(voiceSnapshot) });

afterEach(() => {
  localStorage.clear();
  vi.restoreAllMocks();
});

describe("Collapsible settings cards", () => {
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
          settings: voiceSettings(),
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
            settings: voiceSettings(),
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

  it("mounts JSX title, description, and headerActions slots exactly once and omits empty action wrappers for falsy values", () => {
    const counts = {
      chatTitle: 0,
      voiceDesc: 0,
      voiceAction: 0,
    };

    const ChatTitle = () => { counts.chatTitle += 1; return <span>Counted Chat Title</span>; };
    const VoiceDesc = () => { counts.voiceDesc += 1; return <span>Counted Voice Desc</span>; };
    const VoiceAction = () => { counts.voiceAction += 1; return <button type="button">Counted Voice Action</button>; };

    // ChatSettingsPanel + voiceCardProps single-mount check and falsy headerActions omission
    const { container: chatContainer } = render(() => (
      <ChatSettingsPanel
        persist={false}
        collapsible
        voiceCardProps={{
          settings: voiceSettings(),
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

  it("mounts the content of a controlled card once it opens, and keeps it mounted", async () => {
    const user = userEvent.setup();
    const [open, setOpen] = createSignal(false);
    const onOpenChange = vi.fn();
    const { container } = render(() => (
      <VoiceSettingsCard
        defaultMode="provider"
        persistMode={false}
        settings={voiceSettings()}
        collapsible
        open={open()}
        onOpenChange={onOpenChange}
        title="Dictation"
      />
    ));
    await user.click(screen.getByRole("button", { name: "Dictation" }));
    expect(onOpenChange).toHaveBeenCalledWith(true);
    expect(container.querySelectorAll('[role="tabpanel"]')).toHaveLength(0);

    setOpen(true);
    const list = await screen.findByRole("list", { name: "Speech-to-text fallback steps" });
    for (const panel of screen.getAllByRole("tabpanel")) expect(panel).not.toHaveAttribute("tabindex");
    setOpen(false);
    await waitFor(() => expect(list).not.toBeVisible());
    setOpen(true);
    await waitFor(() => expect(list).toBeVisible());
  });

  it("clears stale tabindex='0' on nested tabpanels mutated while collapsed, and preserves tabindex='0' on non-focusable panels", async () => {
    const user = userEvent.setup();
    const [extraItems, setExtraItems] = createSignal(false);
    const [provider, setProvider] = createSignal("openai");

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
              query=""
              onQueryChange={() => {}}
              activeProvider={provider()}
              onActiveProviderChange={setProvider}
              searchable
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
});

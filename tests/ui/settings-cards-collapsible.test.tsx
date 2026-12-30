import { render, screen, waitFor } from "@solidjs/testing-library";
import { userEvent } from "@testing-library/user-event";
import { createSignal } from "solid-js";
import { axe } from "vitest-axe";
import { afterEach, describe, expect, it, vi } from "vitest";
import type {
  AiLadderClient,
  AiLadderState,
  AiModelSettings,
  AiModelsClient,
  AiProviderModels,
  AiSettingsSnapshot,
  AiVoiceSettingsSnapshot,
} from "../../src/chat/index.js";
import { AiSettingsPanel } from "../../src/ui/ai/ai-settings-panel.js";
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
import { defaultsSnapshot } from "./fixtures/ai-settings.js";

const ladderState: AiLadderState = {
  revision: "rev-1",
  deployment: [
    { provider: "anthropic", model: "claude-x" },
    { provider: "openai", model: "gpt-x" },
  ],
  saved: null,
  invalid: false,
};

const modelSettings: AiModelSettings = {
  editable: true,
  disabled: [],
  inUse: [{ provider: "anthropic", model: "claude-x", usedBy: "ladder" }],
};

const voiceSettings: AiVoiceSettingsSnapshot = {
  source: "defaults",
  editable: true,
  effective: { provider: "openai", model: "gpt-4o-mini-transcribe" },
  effectiveStatus: { state: "ready" },
  override: null,
  providers: [
    {
      id: "openai",
      kind: "openai",
      configured: true,
      state: "ready",
      defaultModel: "gpt-4o-mini-transcribe",
    },
  ],
  catalog: [
    {
      provider: "openai",
      model: "gpt-4o-mini-transcribe",
      label: "GPT-4o mini Transcribe",
      default: true,
    },
    {
      provider: "openai",
      model: "gpt-4o-transcribe",
      label: "GPT-4o Transcribe",
    },
  ],
  routes: [{ provider: "openai", model: "gpt-4o-mini-transcribe" }],
};

const fullSnapshot: AiSettingsSnapshot = {
  ...defaultsSnapshot,
  ladderSettings: ladderState,
  modelSettings,
};

function makeModelsClient(): AiModelsClient {
  return {
    list: vi.fn(async (provider): Promise<AiProviderModels> => ({
      provider,
      issues: [],
      checkedAt: "2026-12-23T10:00:00.000Z",
      models: [{ provider, model: `${provider}-live-1`, capabilities: [], source: "live" }],
    })),
    refresh: vi.fn(async (provider): Promise<AiProviderModels> => ({
      provider,
      issues: [],
      checkedAt: "2026-12-23T10:00:00.000Z",
      models: [{ provider, model: `${provider}-live-1`, capabilities: [], source: "live" }],
    })),
    setEnabled: vi.fn(async () => fullSnapshot),
  };
}

function makeModelsController(): AiModelsController {
  return {
    entry: (id) => ({
      loading: false,
      refreshing: false,
      failed: false,
      result: {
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

describe("Collapsible settings cards across all 7 cards", () => {
  it("keeps all 5 AiSettingsPanel cards non-collapsible by default", () => {
    const { container } = render(() => (
      <AiSettingsPanel
        snapshot={fullSnapshot}
        modelsClient={makeModelsClient()}
        onRefresh={vi.fn()}
      />
    ));

    expect(container.querySelectorAll('[data-slot="settings-card-trigger"]')).toHaveLength(0);
    for (const heading of [
      "Active AI Model",
      "Model override",
      "Fallback ladder",
      "Models",
      "Providers",
    ]) {
      expect(screen.getByRole("heading", { name: heading })).toBeInTheDocument();
      expect(screen.queryByRole("button", { name: heading })).toBeNull();
    }
  });

  it("enables accessible collapse/expand on all 5 AiSettingsPanel cards without header actions toggling collapse", async () => {
    const user = userEvent.setup();
    const onRefresh = vi.fn();
    const modelsClient = makeModelsClient();

    const { container } = render(() => (
      <main>
        <AiSettingsPanel
          snapshot={fullSnapshot}
          modelsClient={modelsClient}
          onRefresh={onRefresh}
          collapsible
        />
      </main>
    ));

    const triggers = container.querySelectorAll('[data-slot="settings-card-trigger"]');
    expect(triggers).toHaveLength(5);

    // Verify no nested buttons exist anywhere
    for (const trigger of triggers) {
      expect(trigger.querySelector("button")).toBeNull();
      expect(trigger).toHaveAttribute("aria-expanded", "true");
      expect(trigger.getAttribute("aria-controls")).toBeTruthy();
    }

    expect(await axe(container)).toHaveNoViolations();

    // Clicking Refresh on Providers card triggers refresh and does NOT collapse Providers
    const providersTrigger = screen.getByRole("button", { name: "Providers" });
    await user.click(screen.getByRole("button", { name: /^Refresh$/ }));
    expect(onRefresh).toHaveBeenCalledOnce();
    expect(providersTrigger).toHaveAttribute("aria-expanded", "true");

    // Clicking Refresh models on Models card refreshes models and does NOT collapse Models
    const modelsTrigger = screen.getByRole("button", { name: "Models" });
    await user.click(screen.getByRole("button", { name: /^Refresh models$/ }));
    expect(modelsClient.refresh).toHaveBeenCalled();
    expect(modelsTrigger).toHaveAttribute("aria-expanded", "true");

    // Collapse every single card via click and keyboard (Enter / Space)
    const activeTrigger = screen.getByRole("button", { name: "Active AI Model" });
    await user.click(activeTrigger);
    expect(activeTrigger).toHaveAttribute("aria-expanded", "false");
    expect(screen.getByText(/Fallback ladder:/)).not.toBeVisible();

    const overrideTrigger = screen.getByRole("button", { name: "Model override" });
    overrideTrigger.focus();
    await user.keyboard("{Enter}");
    expect(overrideTrigger).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByRole("button", { name: "Save Override" })).toBeNull();

    const ladderTrigger = screen.getByRole("button", { name: "Fallback ladder" });
    ladderTrigger.focus();
    await user.keyboard(" ");
    expect(ladderTrigger).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByRole("list", { name: "Fallback routes" })).toBeNull();

    const modelsContent = document.getElementById(modelsTrigger.getAttribute("aria-controls")!)!;
    await user.click(modelsTrigger);
    expect(modelsTrigger).toHaveAttribute("aria-expanded", "false");
    expect(modelsContent).toHaveAttribute("hidden");
    expect(modelsContent).not.toBeVisible();
    expect(screen.queryByRole("tablist", { name: "Provider" })).toBeNull();

    const providersContent = document.getElementById(providersTrigger.getAttribute("aria-controls")!)!;
    await user.click(providersTrigger);
    expect(providersTrigger).toHaveAttribute("aria-expanded", "false");
    expect(providersContent).toHaveAttribute("hidden");
    expect(providersContent).not.toBeVisible();

    expect(await axe(container)).toHaveNoViolations();

    // Expand Active AI Model again
    await user.click(activeTrigger);
    expect(activeTrigger).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByText(/Fallback ladder:/)).toBeVisible();
  });

  it("supports per-section defaultOpen, controlled open/onOpenChange, custom title/description/headerActions, and modelManagerProps/fallbackLadderProps on AiSettingsPanel", async () => {
    const user = userEvent.setup();
    const [providersOpen, setProvidersOpen] = createSignal(false);
    const onProvidersToggle = vi.fn((next: boolean) => setProvidersOpen(next));
    const onExtraClick = vi.fn();

    render(() => (
      <AiSettingsPanel
        snapshot={fullSnapshot}
        modelsClient={makeModelsClient()}
        collapsible
        defaultOpen={{ activeModel: true, modelOverride: false, fallbackLadder: false }}
        modelManagerProps={{ searchable: false, showRefreshButton: false }}
        fallbackLadderProps={{ description: "Ordered failover routes." }}
        cards={{
          activeModel: {
            collapsible: false,
            title: "Current Model",
            description: null,
            headerActions: <button type="button" onClick={onExtraClick}>Inspect</button>,
            class: "custom-active-card",
            contentClass: "custom-active-content",
          },
          providers: {
            open: providersOpen(),
            onOpenChange: onProvidersToggle,
          },
        }}
      />
    ));

    // activeModel overrode collapsible: false, title, description=null, headerActions, classes
    expect(screen.getByRole("heading", { name: "Current Model" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Current Model" })).toBeNull();
    expect(screen.queryByText(/Effective provider and model/)).toBeNull();
    await user.click(screen.getByRole("button", { name: "Inspect" }));
    expect(onExtraClick).toHaveBeenCalledOnce();
    expect(document.querySelector(".custom-active-card")).not.toBeNull();
    expect(document.querySelector(".custom-active-content")).not.toBeNull();

    // modelOverride and fallbackLadder start closed via defaultOpen map
    expect(screen.getByRole("button", { name: "Model override" })).toHaveAttribute("aria-expanded", "false");
    expect(screen.getByRole("button", { name: "Fallback ladder" })).toHaveAttribute("aria-expanded", "false");
    expect(screen.getByText("Ordered failover routes.")).toBeInTheDocument();

    // modelManagerProps forwarded searchable=false and showRefreshButton=false
    expect(screen.getByRole("button", { name: "Models" })).toHaveAttribute("aria-expanded", "true");
    const modelsContentId = screen.getByRole("button", { name: "Models" }).getAttribute("aria-controls")!;
    expect(document.getElementById(modelsContentId)!.querySelector("input")).toBeNull();
    expect(screen.queryByRole("button", { name: "Refresh models" })).toBeNull();

    // providers is controlled via cards.providers.open + onOpenChange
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
        voiceSettings={voiceSettings}
        voiceCardProps={{ defaultMode: "provider", persistMode: false, modelStore: createMemoryModelStore() }}
      />
    ));
    expect(defaultContainer.querySelectorAll('[data-slot="settings-card-trigger"]')).toHaveLength(0);
    unmount();

    // Collapsible with defaultOpen map, controlled voice open, and custom chat headerActions
    const { container } = render(() => (
      <main>
        <ChatSettingsPanel
          persist={false}
          voiceSettings={voiceSettings}
          collapsible
          defaultOpen={{ chat: true, voice: true }}
          voiceCardProps={{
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
          state={ladderState}
          providers={defaultsSnapshot.providers}
          activeOverride={null}
          collapsible
          open={ladderOpen()}
          onOpenChange={setLadderOpen}
          title="Custom Ladder"
        />
        <ModelManager
          providers={defaultsSnapshot.providers}
          catalog={defaultsSnapshot.catalog}
          modelSettings={modelSettings}
          models={makeModelsController()}
          collapsible
          defaultOpen={false}
        />
        <VoiceSettingsCard
          defaultMode="provider"
          persistMode={false}
          voiceSettings={voiceSettings}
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
    expect(screen.getByRole("radiogroup", { name: "Transcription model" })).toBeVisible();
    expect(await axe(container)).toHaveNoViolations();
  });

  it("preserves unsaved ModelPicker draft/search and AddLadderStep form across collapse and re-expand", async () => {
    const user = userEvent.setup();
    const onSaveOverride = vi.fn();
    const ladderClient: AiLadderClient = {
      save: vi.fn(async () => fullSnapshot),
      models: vi.fn(async (provider): Promise<AiProviderModels> => ({
        provider,
        issues: [],
        checkedAt: "2026-12-23T10:00:00.000Z",
        models: [
          { provider, model: `${provider}-alt`, label: `${provider} Alt`, capabilities: [], source: "live" },
        ],
      })),
      refreshModels: vi.fn(async (provider): Promise<AiProviderModels> => ({
        provider,
        issues: [],
        checkedAt: "2026-12-23T10:00:00.000Z",
        models: [
          { provider, model: `${provider}-alt`, label: `${provider} Alt`, capabilities: [], source: "live" },
        ],
      })),
    };

    render(() => (
      <AiSettingsPanel
        snapshot={fullSnapshot}
        ladderClient={ladderClient}
        onSaveOverride={onSaveOverride}
        collapsible
      />
    ));

    // Type a search filter and pick an unsaved model override in ModelPicker
    const pickerSearch = screen.getByRole("textbox", { name: "Search models" });
    await user.type(pickerSearch, "gpt-mini");
    await user.click(screen.getByText("gpt-mini"));
    expect(screen.getByRole("button", { name: "Save Override" })).toBeEnabled();

    // Collapse and re-expand Model Override card
    const overrideTrigger = screen.getByRole("button", { name: "Model override" });
    await user.click(overrideTrigger);
    expect(overrideTrigger).toHaveAttribute("aria-expanded", "false");
    expect(pickerSearch).not.toBeVisible();

    await user.click(overrideTrigger);
    expect(overrideTrigger).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByRole("textbox", { name: "Search models" })).toHaveValue("gpt-mini");
    const saveBtn = screen.getByRole("button", { name: "Save Override" });
    expect(saveBtn).toBeEnabled();
    await user.click(saveBtn);
    expect(onSaveOverride).toHaveBeenCalledWith({ provider: "openai", model: "gpt-mini" });

    // Open AddLadderStep form inside FallbackLadderEditor, then collapse and re-expand
    await user.click(screen.getByRole("button", { name: "Add fallback step" }));
    const addGroup = screen.getByRole("group", { name: "Add fallback step" });
    expect(addGroup).toBeVisible();

    const ladderTrigger = screen.getByRole("button", { name: "Fallback ladder" });
    await user.click(ladderTrigger);
    expect(ladderTrigger).toHaveAttribute("aria-expanded", "false");
    expect(addGroup).not.toBeVisible();

    await user.click(ladderTrigger);
    expect(ladderTrigger).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByRole("group", { name: "Add fallback step" })).toBeVisible();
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

    const activeCardConfig = {
      title: <AiTitle />,
      description: <AiDesc />,
      headerActions: <AiAction />,
    };
    const [providersOpen, setProvidersOpen] = createSignal(true);
    const aiCards = () => ({
      activeModel: activeCardConfig,
      modelOverride: { headerActions: false as const },
      providers: { open: providersOpen(), onOpenChange: setProvidersOpen },
    });

    const { container: aiContainer, unmount } = render(() => (
      <AiSettingsPanel
        snapshot={fullSnapshot}
        collapsible
        cards={aiCards()}
      />
    ));

    expect(counts.aiTitle).toBe(1);
    expect(counts.aiDesc).toBe(1);
    expect(counts.aiAction).toBe(1);

    // Toggling sibling providers card must not remount activeModel's JSX slots
    await user.click(screen.getByRole("button", { name: "Providers" }));
    expect(counts.aiTitle).toBe(1);
    expect(counts.aiDesc).toBe(1);
    expect(counts.aiAction).toBe(1);

    // Model Override card with headerActions={false} and no built-in actions must not render an empty actions wrapper
    const overrideHeader = screen.getByRole("button", { name: "Model override" }).closest("div")!.parentElement!;
    expect(overrideHeader.querySelector('[data-slot="settings-card-actions"]')).toBeNull();
    expect(aiContainer.querySelectorAll('[data-slot="settings-card-actions"]').length).toBe(1);
    unmount();

    // ChatSettingsPanel + voiceCardProps single-mount check and falsy headerActions omission
    const { container: chatContainer } = render(() => (
      <ChatSettingsPanel
        persist={false}
        voiceSettings={voiceSettings}
        collapsible
        voiceCardProps={{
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
          catalog={defaultsSnapshot.catalog}
          modelSettings={modelSettings}
          models={makeModelsController()}
          collapsible
          defaultOpen={false}
        />
        <VoiceSettingsCard
          defaultMode="provider"
          persistMode={false}
          voiceSettings={voiceSettings}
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
    const onSaveOverride = vi.fn();

    render(() => (
      <AiSettingsPanel
        snapshot={fullSnapshot}
        onSaveOverride={onSaveOverride}
        cards={{
          modelOverride: {
            collapsible: true,
            open: lockedClosed() ? false : undefined,
          },
        }}
      />
    ));

    const overrideTrigger = screen.getByRole("button", { name: "Model override" });
    expect(overrideTrigger).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByRole("textbox", { name: "Search models" })).toBeNull();

    // Release controlled open (false -> undefined): card opens via defaultOpen=true
    setLockedClosed(false);
    await waitFor(() => expect(overrideTrigger).toHaveAttribute("aria-expanded", "true"));

    const pickerSearch = screen.getByRole("textbox", { name: "Search models" });
    await user.type(pickerSearch, "gpt-mini");
    await user.click(screen.getByText("gpt-mini"));
    expect(screen.getByRole("button", { name: "Save Override" })).toBeEnabled();

    // Collapse and re-expand: hasOpened must have latched so unsaved state survives
    await user.click(overrideTrigger);
    expect(overrideTrigger).toHaveAttribute("aria-expanded", "false");
    await user.click(overrideTrigger);
    expect(overrideTrigger).toHaveAttribute("aria-expanded", "true");

    expect(screen.getByRole("textbox", { name: "Search models" })).toHaveValue("gpt-mini");
    const saveBtn = screen.getByRole("button", { name: "Save Override" });
    expect(saveBtn).toBeEnabled();
    await user.click(saveBtn);
    expect(onSaveOverride).toHaveBeenCalledWith({ provider: "openai", model: "gpt-mini" });
  });
});

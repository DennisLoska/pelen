import { render, screen } from "@solidjs/testing-library";
import { userEvent } from "@testing-library/user-event";
import { createSignal } from "solid-js";
import { axe } from "vitest-axe";
import { afterEach, describe, expect, it, vi } from "vitest";
import type {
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
import { ChatSettingsPanel } from "../../src/ui/chat/chat-settings-panel.js";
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
    expect(screen.queryByText(/Fallback ladder:/)).toBeNull();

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

    await user.click(modelsTrigger);
    expect(modelsTrigger).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByLabelText("Search models")).toBeNull();

    await user.click(providersTrigger);
    expect(providersTrigger).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByText("Anthropic")).toBeNull();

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
    expect(screen.queryByLabelText("Search models")).toBeNull();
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
});

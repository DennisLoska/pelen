import { render, screen, waitFor } from "@solidjs/testing-library";
import { userEvent } from "@testing-library/user-event";
import { createRoot } from "solid-js";
import { axe } from "vitest-axe";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { scriptedReply, scriptedTransport, type AiSettingsSnapshot } from "../../src/chat/index.js";
import { PelenApiProvider } from "../../src/ui/api/pelen-api.js";
import { ChatPanel } from "../../src/ui/chat/chat-panel.js";
import { ChatLauncher } from "../../src/ui/chat/chat-launcher.js";
import { createPelenChat } from "../../src/ui/chat/create-pelen-chat.js";
import {
  ChatSettingsProvider,
  DEFAULT_CHAT_SETTINGS_STORAGE_KEY,
  createChatSettings,
  useChatSettings,
} from "../../src/ui/chat/chat-settings.js";
import { ChatSettingsPanel } from "../../src/ui/chat/chat-settings-panel.js";
import type { VoiceController } from "../../src/ui/voice/create-voice-controller.js";
import { defaultsSnapshot } from "./fixtures/ai-settings.js";

const makeChat = (uploads?: true) => createPelenChat({
  transport: scriptedTransport({ speed: 0, script: (req) => scriptedReply(`Reply: ${req.message.content}`, { sessionId: "s1", messageId: "m1" }) }),
  ...(uploads ? { uploads: true } : {}),
});

function SettingsCapture(props: { onRead: (value: ReturnType<typeof useChatSettings>) => void }) {
  props.onRead(useChatSettings());
  return <span>inside</span>;
}

beforeEach(() => localStorage.clear());
afterEach(() => {
  localStorage.clear();
  vi.restoreAllMocks();
});

describe("createChatSettings", () => {
  it("starts with all chat settings enabled", () => {
    const settings = createChatSettings({ persist: false });
    expect(settings.settings).toEqual({ showFloatingButton: true, allowAttachments: true, sttEnabled: true });
    expect(settings.showFloatingButton()).toBe(true);
    expect(settings.allowAttachments()).toBe(true);
    expect(settings.sttEnabled()).toBe(true);
  });

  it("merges custom defaults and uses a custom storage key", () => {
    localStorage.setItem("custom-chat-settings", JSON.stringify({ sttEnabled: true }));
    const settings = createChatSettings({
      defaults: { showFloatingButton: false, allowAttachments: false },
      storageKey: "custom-chat-settings",
    });
    expect(settings.settings).toEqual({ showFloatingButton: false, allowAttachments: false, sttEnabled: true });
    settings.setAllowAttachments(true);
    expect(localStorage.getItem("custom-chat-settings")).toContain('"allowAttachments":true');
    expect(localStorage.getItem(DEFAULT_CHAT_SETTINGS_STORAGE_KEY)).toBeNull();
  });

  it("persists updates under the default key and restores them in a new controller", () => {
    const settings = createChatSettings();
    settings.update({ showFloatingButton: false, sttEnabled: false });
    expect(localStorage.getItem(DEFAULT_CHAT_SETTINGS_STORAGE_KEY)).toBe(
      JSON.stringify({ showFloatingButton: false, allowAttachments: true, sttEnabled: false }),
    );
    expect(createChatSettings().settings).toEqual(settings.settings);
  });

  it("recovers from corrupt JSON and ignores fields that are not booleans", () => {
    localStorage.setItem(DEFAULT_CHAT_SETTINGS_STORAGE_KEY, "{broken");
    expect(createChatSettings().settings).toEqual({ showFloatingButton: true, allowAttachments: true, sttEnabled: true });
    localStorage.setItem(DEFAULT_CHAT_SETTINGS_STORAGE_KEY, JSON.stringify({
      showFloatingButton: false,
      allowAttachments: "no",
      sttEnabled: null,
      extra: false,
    }));
    expect(createChatSettings().settings).toEqual({ showFloatingButton: false, allowAttachments: true, sttEnabled: true });
  });

  it("does not read or write localStorage when persistence is disabled", () => {
    const getItem = vi.spyOn(Storage.prototype, "getItem");
    const setItem = vi.spyOn(Storage.prototype, "setItem");
    const settings = createChatSettings({ persist: false });
    settings.setSttEnabled(false);
    expect(getItem).not.toHaveBeenCalled();
    expect(setItem).not.toHaveBeenCalled();
  });

  it("applies partial updates and reset restores configured defaults", () => {
    const settings = createChatSettings({ defaults: { allowAttachments: false } });
    settings.update({ showFloatingButton: false, sttEnabled: false });
    settings.update({ sttEnabled: true });
    expect(settings.settings).toEqual({ showFloatingButton: false, allowAttachments: false, sttEnabled: true });
    settings.reset();
    expect(settings.settings).toEqual({ showFloatingButton: true, allowAttachments: false, sttEnabled: true });
  });
});

describe("ChatSettingsProvider and useChatSettings", () => {
  it("returns undefined outside a provider", () => {
    let value: ReturnType<typeof useChatSettings> = undefined;
    createRoot((dispose) => {
      value = useChatSettings();
      dispose();
    });
    expect(value).toBeUndefined();
  });

  it("propagates the supplied shared controller", () => {
    const settings = createChatSettings({ persist: false });
    let observed: ReturnType<typeof useChatSettings>;
    render(() => <ChatSettingsProvider settings={settings}>
      <SettingsCapture onRead={(value) => { observed = value; }} />
    </ChatSettingsProvider>);
    expect(observed!).toBe(settings);
  });

  it("creates its controller from defaults, storageKey, and persist options", () => {
    localStorage.setItem("provider-settings", JSON.stringify({ allowAttachments: false }));
    let observed: ReturnType<typeof useChatSettings>;
    render(() => <ChatSettingsProvider storageKey="provider-settings" defaults={{ sttEnabled: false }}>
      <SettingsCapture onRead={(value) => { observed = value; }} />
    </ChatSettingsProvider>);
    expect(observed!.settings).toEqual({ showFloatingButton: true, allowAttachments: false, sttEnabled: false });
    const setItem = vi.spyOn(Storage.prototype, "setItem");
    render(() => <ChatSettingsProvider persist={false}>
      <SettingsCapture onRead={(value) => value!.setSttEnabled(false)} />
    </ChatSettingsProvider>);
    expect(setItem).not.toHaveBeenCalled();
  });
});

describe("ChatSettingsProvider integrations", () => {
  it("reactively hides and shows ChatLauncher from the shared floating button setting", async () => {
    const user = userEvent.setup();
    const settings = createChatSettings({ persist: false });
    settings.setShowFloatingButton(false);
    render(() => <ChatSettingsProvider settings={settings}>
      <ChatLauncher open={false} onOpen={vi.fn()} />
      <button onClick={() => settings.setShowFloatingButton(true)}>Enable launcher</button>
    </ChatSettingsProvider>);
    expect(screen.queryByRole("button", { name: "Open assistant" })).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Enable launcher" }));
    expect(screen.getByRole("button", { name: "Open assistant" })).toBeVisible();
  });

  it("keeps explicit hidden=true authoritative when the setting is enabled", () => {
    render(() => <ChatSettingsProvider defaults={{ showFloatingButton: true }} persist={false}>
      <ChatLauncher open={false} hidden onOpen={vi.fn()} />
    </ChatSettingsProvider>);
    expect(screen.queryByRole("button", { name: "Open assistant" })).not.toBeInTheDocument();
  });

  it("hides managed and explicit attach controls when uploads are disabled", () => {
    render(() => <ChatSettingsProvider defaults={{ allowAttachments: false }} persist={false}>
      <ChatPanel chat={makeChat(true)} />
      <ChatPanel chat={makeChat()} composer={{ onAttach: vi.fn() }} />
    </ChatSettingsProvider>);
    expect(screen.queryByRole("button", { name: /attach files/i })).not.toBeInTheDocument();
    expect(document.querySelectorAll('input[type="file"]')).toHaveLength(0);
  });

  it.each(["recording", "transcribing"] as const)(
    "hides voice controls and cancels an active %s voice session when STT is disabled",
    (state) => {
      const onCancel = vi.fn();
      const voice = { state, onToggle: vi.fn(), onCancel };
      render(() => <ChatSettingsProvider defaults={{ sttEnabled: false }} persist={false}>
        <ChatPanel chat={makeChat()} composer={{ voice }} />
      </ChatSettingsProvider>);
      expect(screen.queryByRole("button", { name: /voice input|stop recording|transcribing/i })).not.toBeInTheDocument();
      expect(onCancel).toHaveBeenCalled();
    },
  );
});

describe("ChatSettingsPanel", () => {
  it("renders the three accessible switches checked by default", () => {
    render(() => <ChatSettingsPanel persist={false} />);
    for (const name of ["Floating chat button", "File uploads", "Speech-to-text"]) {
      expect(screen.getByRole("switch", { name })).toHaveAttribute("aria-checked", "true");
    }
  });

  it("updates the shared controller when each switch is toggled", async () => {
    const user = userEvent.setup();
    const settings = createChatSettings({ persist: false });
    render(() => <ChatSettingsProvider settings={settings}>
      <ChatSettingsPanel />
    </ChatSettingsProvider>);
    await user.click(screen.getByRole("switch", { name: "Floating chat button" }));
    await user.click(screen.getByRole("switch", { name: "File uploads" }));
    await user.click(screen.getByRole("switch", { name: "Speech-to-text" }));
    expect(settings.settings).toEqual({ showFloatingButton: false, allowAttachments: false, sttEnabled: false });
  });

  it("renders VoiceSettingsCard while STT is enabled and removes it when disabled", async () => {
    const user = userEvent.setup();
    render(() => <ChatSettingsPanel persist={false} />);
    expect(screen.getByRole("tab", { name: /Browser \(Web Speech API\)/i })).toBeInTheDocument();
    await user.click(screen.getByRole("switch", { name: "Speech-to-text" }));
    expect(screen.queryByRole("tab", { name: /Browser \(Web Speech API\)/i })).not.toBeInTheDocument();
  });

  it("cancels the voice controller when STT is toggled off", async () => {
    const user = userEvent.setup();
    const cancel = vi.fn();
    const controller = { cancel } as unknown as VoiceController;
    render(() => <ChatSettingsPanel voiceController={controller} persist={false} />);
    await user.click(screen.getByRole("switch", { name: "Speech-to-text" }));
    await waitFor(() => expect(cancel).toHaveBeenCalled());
  });

  it("honors hidden sections", () => {
    render(() => <ChatSettingsPanel sections={{ floatingButton: false }} persist={false} />);
    expect(screen.queryByRole("switch", { name: "Floating chat button" })).not.toBeInTheDocument();
    expect(screen.getByRole("switch", { name: "File uploads" })).toBeInTheDocument();
    expect(screen.getByRole("switch", { name: "Speech-to-text" })).toBeInTheDocument();
  });

  it("works standalone without a provider", async () => {
    const user = userEvent.setup();
    render(() => <ChatSettingsPanel persist={false} defaults={{ allowAttachments: false }} />);
    expect(screen.getByRole("switch", { name: "File uploads" })).toHaveAttribute("aria-checked", "false");
    await user.click(screen.getByRole("switch", { name: "Floating chat button" }));
    expect(screen.getByRole("switch", { name: "Floating chat button" })).toHaveAttribute("aria-checked", "false");
  });

  it("clears --pelen-launcher-inset when ChatLauncher is hidden via ChatSettingsProvider", () => {
    const settings = createChatSettings({ persist: false });
    render(() => (
      <ChatSettingsProvider settings={settings}>
        <ChatLauncher open={false} onOpen={vi.fn()} />
      </ChatSettingsProvider>
    ));
    expect(document.documentElement.style.getPropertyValue("--pelen-launcher-inset")).toBe("4rem");
    settings.setShowFloatingButton(false);
    expect(document.documentElement.style.getPropertyValue("--pelen-launcher-inset")).toBe("");
    settings.setShowFloatingButton(true);
    expect(document.documentElement.style.getPropertyValue("--pelen-launcher-inset")).toBe("4rem");
  });

  it("omits custom micSlot in ChatPanel when STT is disabled", () => {
    render(() => (
      <ChatSettingsProvider defaults={{ sttEnabled: false }} persist={false}>
        <ChatPanel
          chat={makeChat()}
          composer={{ micSlot: <button type="button">Custom mic</button> }}
        />
      </ChatSettingsProvider>
    ));
    expect(screen.queryByRole("button", { name: "Custom mic" })).not.toBeInTheDocument();
  });

  it("auto-loads server voice settings via PelenApiProvider and passes axe accessibility", async () => {
    const snapshot: AiSettingsSnapshot = {
      ...defaultsSnapshot,
      voiceSettings: {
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
            label: "GPT-4o Mini Transcribe",
            default: true,
          },
        ],
        routes: [{ provider: "openai", model: "gpt-4o-mini-transcribe" }],
      },
    };
    const fetchMock = vi.fn(async () => Response.json(snapshot));
    const { container } = render(() => (
      <PelenApiProvider apiBase="/api">
        <ChatSettingsPanel
          persist={false}
          fetch={fetchMock}
          voiceCardProps={{ defaultMode: "provider", persistMode: false }}
        />
      </PelenApiProvider>
    ));

    expect(await screen.findByText(/GPT-4o Mini Transcribe/i)).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/ai/settings",
      expect.objectContaining({ headers: expect.objectContaining({ accept: "application/json" }) }),
    );
    expect(await axe(container)).toHaveNoViolations();
  });
});

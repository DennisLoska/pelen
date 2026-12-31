import { render, screen, waitFor, within } from "@solidjs/testing-library";
import { userEvent } from "@testing-library/user-event";
import { createEffect, createRoot, createSignal } from "solid-js";
import { axe } from "vitest-axe";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  scriptedReply,
  scriptedTransport,
  type AiSettingsSnapshot,
  type AiVoiceSettingsSnapshot,
} from "../../src/chat/index.js";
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
import { LOCAL_VOICE_MODELS, createMemoryModelStore } from "../../src/ui/voice/local-models.js";
import type { LocalVoiceModel } from "../../src/ui/voice/types.js";
import { defaultsSnapshot } from "./fixtures/ai-settings.js";

const makeChat = (uploads?: true) => createPelenChat({
  transport: scriptedTransport({ speed: 0, script: (req) => scriptedReply(`Reply: ${req.message.content}`, { sessionId: "s1", messageId: "m1" }) }),
  ...(uploads ? { uploads: true } : {}),
});

const sampleVoiceSettings: AiVoiceSettingsSnapshot = {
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
    {
      provider: "openai",
      model: "gpt-4o-transcribe",
      label: "GPT-4o Transcribe",
    },
  ],
  routes: [{ provider: "openai", model: "gpt-4o-mini-transcribe" }],
};

const sampleSnapshot: AiSettingsSnapshot = {
  ...defaultsSnapshot,
  voiceSettings: sampleVoiceSettings,
};

function SettingsCapture(props: { onRead: (value: ReturnType<typeof useChatSettings>) => void }) {
  props.onRead(useChatSettings());
  return <span>inside</span>;
}

beforeEach(() => localStorage.clear());
afterEach(() => {
  localStorage.clear();
  vi.restoreAllMocks();
});

const DEFAULT_SETTINGS_SNAPSHOT = {
  showFloatingButton: true,
  allowAttachments: true,
  sttEnabled: true,
  vadEnabled: false,
  showFloatingVadButton: true,
  floatingVadPosition: "bottom-left" as const,
  vadShortcut: "Alt+V",
};

describe("createChatSettings", () => {
  it("starts with expected defaults and exposes settings() as a reactive accessor", () => {
    const snapshots: Array<ReturnType<ReturnType<typeof createChatSettings>["settings"]>> = [];
    let dispose!: () => void;
    let settings!: ReturnType<typeof createChatSettings>;
    createRoot((d) => {
      dispose = d;
      settings = createChatSettings({ persist: false });
      expect(typeof settings.settings).toBe("function");
      expect(settings.settings()).toEqual(DEFAULT_SETTINGS_SNAPSHOT);
      expect(settings.showFloatingButton()).toBe(true);
      expect(settings.allowAttachments()).toBe(true);
      expect(settings.sttEnabled()).toBe(true);
      expect(settings.vadEnabled()).toBe(false);
      expect(settings.showFloatingVadButton()).toBe(true);
      expect(settings.floatingVadPosition()).toBe("bottom-left");
      expect(settings.vadShortcut()).toBe("Alt+V");
      createEffect(() => {
        snapshots.push(settings.settings());
      });
    });
    settings.setSttEnabled(false);
    dispose();
    expect(snapshots).toEqual([
      DEFAULT_SETTINGS_SNAPSHOT,
      { ...DEFAULT_SETTINGS_SNAPSHOT, sttEnabled: false },
    ]);
  });

  it("merges custom defaults and uses a custom storage key", () => {
    localStorage.setItem("custom-chat-settings", JSON.stringify({ sttEnabled: true }));
    const settings = createChatSettings({
      defaults: { showFloatingButton: false, allowAttachments: false },
      storageKey: "custom-chat-settings",
    });
    expect(settings.settings()).toEqual({
      ...DEFAULT_SETTINGS_SNAPSHOT,
      showFloatingButton: false,
      allowAttachments: false,
      sttEnabled: true,
    });
    settings.setAllowAttachments(true);
    expect(localStorage.getItem("custom-chat-settings")).toContain('"allowAttachments":true');
    expect(localStorage.getItem(DEFAULT_CHAT_SETTINGS_STORAGE_KEY)).toBeNull();
  });

  it("persists updates under the default key and restores them in a new controller", () => {
    const settings = createChatSettings();
    settings.update({ showFloatingButton: false, sttEnabled: false });
    expect(localStorage.getItem(DEFAULT_CHAT_SETTINGS_STORAGE_KEY)).toBe(
      JSON.stringify({
        ...DEFAULT_SETTINGS_SNAPSHOT,
        showFloatingButton: false,
        sttEnabled: false,
      }),
    );
    expect(createChatSettings().settings()).toEqual(settings.settings());
  });

  it("recovers from corrupt JSON and ignores fields that are not valid types", () => {
    localStorage.setItem(DEFAULT_CHAT_SETTINGS_STORAGE_KEY, "{broken");
    expect(createChatSettings().settings()).toEqual(DEFAULT_SETTINGS_SNAPSHOT);
    localStorage.setItem(DEFAULT_CHAT_SETTINGS_STORAGE_KEY, JSON.stringify({
      showFloatingButton: false,
      allowAttachments: "no",
      sttEnabled: null,
      vadEnabled: "yes",
      floatingVadPosition: "top-right",
      vadShortcut: 42,
      extra: false,
    }));
    expect(createChatSettings().settings()).toEqual({
      ...DEFAULT_SETTINGS_SNAPSHOT,
      showFloatingButton: false,
    });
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
    settings.update({ showFloatingButton: false, sttEnabled: false, vadEnabled: true, vadShortcut: "Ctrl+Shift+V" });
    settings.update({ sttEnabled: true });
    expect(settings.settings()).toEqual({
      ...DEFAULT_SETTINGS_SNAPSHOT,
      showFloatingButton: false,
      allowAttachments: false,
      sttEnabled: true,
      vadEnabled: true,
      vadShortcut: "Ctrl+Shift+V",
    });
    settings.reset();
    expect(settings.settings()).toEqual({
      ...DEFAULT_SETTINGS_SNAPSHOT,
      allowAttachments: false,
    });
  });

  it("untracks sibling signal reads in mutators and persists before nested effects flush", () => {
    let effectRuns = 0;
    let dispose!: () => void;
    let settings!: ReturnType<typeof createChatSettings>;
    let setTrigger!: (v: boolean) => void;
    createRoot((d) => {
      dispose = d;
      settings = createChatSettings({ storageKey: "ordering-test-settings" });
      const [trigger, updateTrigger] = createSignal(false);
      setTrigger = updateTrigger;

      createEffect(() => {
        if (trigger()) {
          effectRuns += 1;
          settings.setShowFloatingButton(false);
        }
      });

      // Nested effect: turning off floating button also turns off STT.
      createEffect(() => {
        if (!settings.showFloatingButton()) {
          settings.setSttEnabled(false);
        }
      });
    });

    setTrigger(true);
    expect(effectRuns).toBe(1);

    // Mutating an unrelated flag must not re-trigger the effect that called setShowFloatingButton.
    settings.setAllowAttachments(false);
    expect(effectRuns).toBe(1);

    // localStorage must preserve the nested effect's sttEnabled=false update rather than overwriting it.
    expect(JSON.parse(localStorage.getItem("ordering-test-settings") ?? "{}")).toEqual({
      ...DEFAULT_SETTINGS_SNAPSHOT,
      showFloatingButton: false,
      allowAttachments: false,
      sttEnabled: false,
    });

    // Verify nested persistence directly on a single outer mutation without subsequent writes.
    settings.reset();
    settings.setShowFloatingButton(false);
    expect(JSON.parse(localStorage.getItem("ordering-test-settings") ?? "{}")).toEqual({
      ...DEFAULT_SETTINGS_SNAPSHOT,
      showFloatingButton: false,
      allowAttachments: true,
      sttEnabled: false,
    });

    dispose();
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
    expect(observed).toBeDefined();
    expect(observed!.settings()).toEqual(settings.settings());
    settings.setShowFloatingButton(false);
    expect(observed!.showFloatingButton()).toBe(false);
    observed!.setSttEnabled(false);
    expect(settings.sttEnabled()).toBe(false);
  });

  it("reactively propagates dynamic props.settings swaps to descendants", () => {
    const first = createChatSettings({
      persist: false,
      defaults: { showFloatingButton: true, allowAttachments: true, sttEnabled: true },
    });
    const second = createChatSettings({
      persist: false,
      defaults: { showFloatingButton: false, allowAttachments: false, sttEnabled: false },
    });
    const [active, setActive] = createSignal<ReturnType<typeof createChatSettings> | undefined>(
      first,
    );

    const observedFloating: boolean[] = [];
    const observedAttachments: boolean[] = [];
    const observedStt: boolean[] = [];
    const observedSnapshots: Array<{
      showFloatingButton: boolean;
      allowAttachments: boolean;
      sttEnabled: boolean;
    }> = [];
    let ctx!: ReturnType<typeof useChatSettings>;

    function ReactiveConsumer() {
      ctx = useChatSettings();
      createEffect(() => {
        observedFloating.push(ctx!.showFloatingButton());
      });
      createEffect(() => {
        observedAttachments.push(ctx!.allowAttachments());
      });
      createEffect(() => {
        observedStt.push(ctx!.sttEnabled());
      });
      createEffect(() => {
        observedSnapshots.push(ctx!.settings());
      });
      return <span>{String(ctx!.showFloatingButton())}</span>;
    }

    render(() => (
      <ChatSettingsProvider settings={active()} persist={false} defaults={{ sttEnabled: false }}>
        <ReactiveConsumer />
      </ChatSettingsProvider>
    ));

    expect(ctx!.settings()).toEqual(DEFAULT_SETTINGS_SNAPSHOT);

    // Swap to second explicit controller.
    setActive(second);
    expect(ctx!.showFloatingButton()).toBe(false);
    expect(ctx!.allowAttachments()).toBe(false);
    expect(ctx!.sttEnabled()).toBe(false);
    expect(ctx!.settings()).toEqual({
      ...DEFAULT_SETTINGS_SNAPSHOT,
      showFloatingButton: false,
      allowAttachments: false,
      sttEnabled: false,
    });

    // Mutating through context delegates to the newly active controller, not the old one.
    ctx!.setAllowAttachments(true);
    expect(second.allowAttachments()).toBe(true);
    expect(first.allowAttachments()).toBe(true);
    ctx!.setShowFloatingButton(true);
    expect(second.showFloatingButton()).toBe(true);
    expect(first.showFloatingButton()).toBe(true);
    ctx!.update({ sttEnabled: true });
    expect(second.sttEnabled()).toBe(true);
    ctx!.reset();
    expect(second.settings()).toEqual({
      ...DEFAULT_SETTINGS_SNAPSHOT,
      showFloatingButton: false,
      allowAttachments: false,
      sttEnabled: false,
    });

    // Swapping to undefined lazily creates and delegates to the internal fallback controller.
    setActive(undefined);
    expect(ctx!.settings()).toEqual({
      ...DEFAULT_SETTINGS_SNAPSHOT,
      showFloatingButton: true,
      allowAttachments: true,
      sttEnabled: false,
    });
    ctx!.setSttEnabled(true);
    expect(ctx!.sttEnabled()).toBe(true);
    expect(second.sttEnabled()).toBe(false);

    // Every accessor tracked the swaps reactively.
    expect(observedFloating).toEqual([true, false, true, false, true]);
    expect(observedAttachments).toEqual([true, false, true, false, true]);
    expect(observedStt).toEqual([true, false, true, false, false, true]);
    expect(observedSnapshots[0]).toEqual(DEFAULT_SETTINGS_SNAPSHOT);
    expect(observedSnapshots[1]).toEqual({
      ...DEFAULT_SETTINGS_SNAPSHOT,
      showFloatingButton: false,
      allowAttachments: false,
      sttEnabled: false,
    });
    expect(observedSnapshots.at(-1)).toEqual(DEFAULT_SETTINGS_SNAPSHOT);
  });

  it("creates its controller from defaults, storageKey, and persist options", () => {
    localStorage.setItem("provider-settings", JSON.stringify({ allowAttachments: false }));
    let observed: ReturnType<typeof useChatSettings>;
    render(() => <ChatSettingsProvider storageKey="provider-settings" defaults={{ sttEnabled: false }}>
      <SettingsCapture onRead={(value) => { observed = value; }} />
    </ChatSettingsProvider>);
    expect(observed!.settings()).toEqual({
      ...DEFAULT_SETTINGS_SNAPSHOT,
      showFloatingButton: true,
      allowAttachments: false,
      sttEnabled: false,
    });
    const setItem = vi.spyOn(Storage.prototype, "setItem");
    render(() => <ChatSettingsProvider persist={false}>
      <SettingsCapture onRead={(value) => value!.setSttEnabled(false)} />
    </ChatSettingsProvider>);
    expect(setItem).not.toHaveBeenCalled();
  });

  it("memoizes an inline settings={createChatSettings(...)} prop", async () => {
    const user = userEvent.setup();
    render(() => (
      <ChatSettingsProvider settings={createChatSettings({ persist: false })}>
        <ChatSettingsPanel />
      </ChatSettingsProvider>
    ));
    const floatingSwitch = screen.getByRole("switch", { name: "Floating chat button" });
    expect(floatingSwitch).toHaveAttribute("aria-checked", "true");
    await user.click(floatingSwitch);
    expect(floatingSwitch).toHaveAttribute("aria-checked", "false");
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

  it("strips onRetryAttachment while preserving onRemoveAttachment when uploads are disabled", async () => {
    const user = userEvent.setup();
    const settings = createChatSettings({ persist: false });
    const onRemoveAttachment = vi.fn();
    const onRetryAttachment = vi.fn();

    render(() => (
      <ChatSettingsProvider settings={settings}>
        <ChatPanel
          chat={makeChat()}
          composer={{
            attachments: [
              {
                id: "e1",
                name: "broken.png",
                mimeType: "image/png",
                size: 512,
                status: "error",
                error: "Upload failed",
              },
            ],
            onAttach: vi.fn(),
            onRemoveAttachment,
            onRetryAttachment,
          }}
        />
      </ChatSettingsProvider>
    ));

    // When uploads are enabled, both retry and remove are available.
    expect(screen.getByRole("button", { name: /retry broken\.png/i })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /remove broken\.png/i })).toBeInTheDocument();

    // Disabling uploads strips retry so failed attachments cannot trigger new uploads,
    // while keeping remove so existing attachments can still be cleared.
    settings.setAllowAttachments(false);
    expect(screen.queryByRole("button", { name: /retry broken\.png/i })).not.toBeInTheDocument();
    const removeBtn = screen.getByRole("button", { name: /remove broken\.png/i });
    await user.click(removeBtn);
    expect(onRemoveAttachment).toHaveBeenCalledWith("e1");
    expect(onRetryAttachment).not.toHaveBeenCalled();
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
    expect(settings.settings()).toEqual({
      ...DEFAULT_SETTINGS_SNAPSHOT,
      showFloatingButton: false,
      allowAttachments: false,
      sttEnabled: false,
    });
  });

  it("works when settings={createChatSettings(...)} is passed inline", async () => {
    const user = userEvent.setup();
    render(() => <ChatSettingsPanel settings={createChatSettings({ persist: false })} />);
    const floatingSwitch = screen.getByRole("switch", { name: "Floating chat button" });
    const sttSwitch = screen.getByRole("switch", { name: "Speech-to-text" });

    expect(floatingSwitch).toHaveAttribute("aria-checked", "true");
    await user.click(floatingSwitch);
    expect(floatingSwitch).toHaveAttribute("aria-checked", "false");

    expect(screen.getByRole("tab", { name: /Browser \(Web Speech API\)/i })).toBeInTheDocument();
    await user.click(sttSwitch);
    expect(sttSwitch).toHaveAttribute("aria-checked", "false");
    expect(screen.queryByRole("tab", { name: /Browser \(Web Speech API\)/i })).not.toBeInTheDocument();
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

  it("does not forward props.fetch to VoiceSettingsCard local model downloads", async () => {
    const user = userEvent.setup();
    const panelFetch = vi.fn(async () => Response.json(sampleSnapshot));
    const globalFetch = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(
        new Response(new Uint8Array([1, 2, 3, 4]), {
          status: 200,
          headers: { "content-type": "application/octet-stream", "content-length": "4" },
        }),
      );
    const baseModel = LOCAL_VOICE_MODELS[0]!;
    const tinyModel: LocalVoiceModel = {
      ...baseModel,
      id: "tiny-test-model",
      label: "Tiny Test Model",
      totalBytes: 4,
      description: "Test model for fetch isolation.",
      files: [
        {
          ...baseModel.files[0]!,
          role: "encoder",
          filename: "tiny.onnx",
          url: "https://models.example.test/tiny.onnx",
          sizeBytes: 4,
          contentType: "application/octet-stream",
        },
      ],
    };

    render(() => (
      <ChatSettingsPanel
        persist={false}
        endpoint="/api/ai/settings"
        fetch={panelFetch}
        voiceCardProps={{
          defaultMode: "local",
          persistMode: false,
          localModels: [tinyModel],
          modelStore: createMemoryModelStore(),
          detectLocalRuntime: async () => ({
            webgpuSupported: true,
            webgpuAdapterAvailable: true,
            wasmSupported: true,
            executionProvider: "webgpu",
            statusMessage: "WebGPU ready.",
          }),
        }}
      />
    ));

    const card = (await screen.findByText("Tiny Test Model")).closest("[data-local-model-id]") as HTMLElement;
    await user.click(within(card).getByRole("button", { name: /^Download$/i }));
    await waitFor(() =>
      expect(globalFetch).toHaveBeenCalledWith(
        "https://models.example.test/tiny.onnx",
        expect.anything(),
      ),
    );
    // panelFetch must only have been called for AI settings, never for the external model URL.
    expect(panelFetch).toHaveBeenCalledTimes(1);
    expect(panelFetch).toHaveBeenCalledWith("/api/ai/settings", expect.anything());
  });

  it("allows voiceCardProps.voiceEndpoint without shadowing by voiceClient=null", async () => {
    const user = userEvent.setup();
    const updatedSnapshot: AiSettingsSnapshot = {
      ...sampleSnapshot,
      voiceSettings: {
        ...sampleVoiceSettings,
        source: "override",
        effective: { provider: "openai", model: "gpt-4o-transcribe" },
        override: { provider: "openai", model: "gpt-4o-transcribe" },
      },
    };
    const voiceFetch = vi.fn(async () => Response.json(updatedSnapshot));
    const onVoiceSettingsSaved = vi.fn();

    render(() => (
      <PelenApiProvider apiBase="/api">
        <ChatSettingsPanel
          persist={false}
          voiceSettings={sampleVoiceSettings}
          onVoiceSettingsSaved={onVoiceSettingsSaved}
          voiceCardProps={{
            defaultMode: "provider",
            persistMode: false,
            voiceEndpoint: "/custom/voice",
            fetch: voiceFetch,
          }}
        />
      </PelenApiProvider>
    ));

    const radio = screen.getByRole("radio", { name: /GPT-4o Transcribe/i });
    await user.click(radio);
    const saveBtn = screen.getByRole("button", { name: /save voice override/i });
    await user.click(saveBtn);

    await waitFor(() => {
      expect(voiceFetch).toHaveBeenCalledWith(
        "/custom/voice",
        expect.objectContaining({ method: "PUT" }),
      );
      expect(onVoiceSettingsSaved).toHaveBeenCalledWith(updatedSnapshot);
    });
  });

  it("keeps PelenApiProvider voice fallback suppressed in controlled voiceSettings mode when no voiceEndpoint/apiBase is given", () => {
    render(() => (
      <PelenApiProvider apiBase="/api">
        <ChatSettingsPanel
          persist={false}
          voiceSettings={sampleVoiceSettings}
          voiceCardProps={{ defaultMode: "provider", persistMode: false }}
        />
      </PelenApiProvider>
    ));

    expect(screen.queryByRole("button", { name: /save voice override/i })).not.toBeInTheDocument();
  });

  it("renders the loading skeleton immediately without mounting VoiceSettingsCard before fetch starts", () => {
    const getItem = vi.spyOn(Storage.prototype, "getItem");
    const fetchMock = vi.fn(() => new Promise<Response>(() => {}));

    const { container } = render(() => (
      <ChatSettingsPanel
        persist={false}
        endpoint="/api/ai/settings"
        fetch={fetchMock}
        voiceCardProps={{ storageKey: "voice-mode-probe", persistMode: true }}
      />
    ));

    expect(container.querySelectorAll('[data-slot="skeleton"]').length).toBeGreaterThan(0);
    expect(getItem).not.toHaveBeenCalledWith("voice-mode-probe");
  });

  it("shows loading skeletons and retryable error alert when auto-fetching server voice settings", async () => {
    const user = userEvent.setup();
    let resolveFirst!: (res: Response) => void;
    let attempt = 0;
    const fetchMock = vi.fn(() => {
      attempt += 1;
      if (attempt === 1) {
        return new Promise<Response>((resolve) => {
          resolveFirst = resolve;
        });
      }
      return Promise.resolve(Response.json(sampleSnapshot));
    });

    const { container } = render(() => (
      <ChatSettingsPanel
        persist={false}
        endpoint="/api/ai/settings"
        fetch={fetchMock}
        voiceCardProps={{ defaultMode: "provider", persistMode: false }}
      />
    ));

    // Loading state renders skeletons instead of VoiceSettingsCard's "not configured" placeholder.
    expect(container.querySelectorAll('[data-slot="skeleton"]').length).toBeGreaterThan(0);
    expect(screen.queryByText(/server transcription unavailable/i)).not.toBeInTheDocument();

    // Failing the initial fetch shows the destructive error alert above VoiceSettingsCard
    // so Browser and Local voice settings remain configurable while the server is offline.
    resolveFirst(new Response("error", { status: 500 }));
    const alertTitle = await screen.findByText("Could not load AI settings.");
    expect(alertTitle).toBeInTheDocument();
    expect(screen.getByText("Check your connection and try again.")).toBeInTheDocument();
    const browserTab = screen.getByRole("tab", { name: /Browser \(Web Speech API\)/i });
    const localTab = screen.getByRole("tab", { name: /Local in Browser/i });
    expect(browserTab).toBeInTheDocument();
    expect(localTab).toBeInTheDocument();
    expect(
      alertTitle.compareDocumentPosition(browserTab) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();

    // Clicking Try again retries the fetch and loads server voice settings once resolved.
    await user.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText(/GPT-4o Mini Transcribe/i)).toBeInTheDocument();
    expect(screen.queryByText("Could not load AI settings.")).not.toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("preserves the loaded voice snapshot across STT off/on toggles without refetching", async () => {
    const user = userEvent.setup();
    const fetchMock = vi.fn(async () => Response.json(sampleSnapshot));

    render(() => (
      <ChatSettingsPanel
        persist={false}
        endpoint="/api/ai/settings"
        fetch={fetchMock}
        voiceCardProps={{ defaultMode: "provider", persistMode: false }}
      />
    ));

    expect(await screen.findByText(/GPT-4o Mini Transcribe/i)).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledTimes(1);

    const sttSwitch = screen.getByRole("switch", { name: "Speech-to-text" });
    await user.click(sttSwitch);
    expect(screen.queryByText(/GPT-4o Mini Transcribe/i)).not.toBeInTheDocument();

    await user.click(sttSwitch);
    expect(screen.getByText(/GPT-4o Mini Transcribe/i)).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("ignores stale voice saves after switching endpoints", async () => {
    const user = userEvent.setup();
    const snapshotA: AiSettingsSnapshot = {
      ...sampleSnapshot,
      voiceSettings: {
        ...sampleVoiceSettings,
        catalog: [
          {
            provider: "openai",
            model: "gpt-4o-mini-transcribe",
            label: "Endpoint A Default",
            default: true,
          },
          {
            provider: "openai",
            model: "gpt-4o-transcribe",
            label: "Endpoint A Alt",
          },
        ],
      },
    };
    const snapshotB: AiSettingsSnapshot = {
      ...sampleSnapshot,
      voiceSettings: {
        ...sampleVoiceSettings,
        effective: { provider: "openai", model: "gpt-4o-mini-transcribe" },
        catalog: [
          {
            provider: "openai",
            model: "gpt-4o-mini-transcribe",
            label: "Endpoint B Default",
            default: true,
          },
        ],
      },
    };
    const staleSavedFromA: AiSettingsSnapshot = {
      ...snapshotA,
      voiceSettings: {
        ...snapshotA.voiceSettings!,
        source: "override",
        effective: { provider: "openai", model: "gpt-4o-transcribe" },
        override: { provider: "openai", model: "gpt-4o-transcribe" },
      },
    };

    let resolveSave!: (snapshot: AiSettingsSnapshot) => void;
    const customVoiceClient = {
      save: vi.fn(
        () =>
          new Promise<AiSettingsSnapshot>((resolve) => {
            resolveSave = resolve;
          }),
      ),
      reset: vi.fn(async () => snapshotA),
    };

    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      return Response.json(url === "/api/b" ? snapshotB : snapshotA);
    });

    const onVoiceSettingsSaved = vi.fn();
    const [endpoint, setEndpoint] = createSignal("/api/a");
    render(() => (
      <ChatSettingsPanel
        persist={false}
        endpoint={endpoint()}
        fetch={fetchMock}
        voiceClient={customVoiceClient}
        onVoiceSettingsSaved={onVoiceSettingsSaved}
        voiceCardProps={{ defaultMode: "provider", persistMode: false }}
      />
    ));

    expect(await screen.findByText(/Endpoint A Default/i)).toBeInTheDocument();
    await user.click(screen.getByRole("radio", { name: /Endpoint A Alt/i }));
    await user.click(screen.getByRole("button", { name: /save voice override/i }));
    expect(customVoiceClient.save).toHaveBeenCalledTimes(1);

    // Switch endpoint before save settles.
    setEndpoint("/api/b");
    expect(await screen.findByText(/Endpoint B Default/i)).toBeInTheDocument();

    // Now resolve the stale save from endpoint A.
    resolveSave(staleSavedFromA);
    await Promise.resolve();
    await Promise.resolve();

    // Endpoint B's snapshot must remain intact and parent callback must not receive stale data.
    expect(screen.getByText(/Endpoint B Default/i)).toBeInTheDocument();
    expect(screen.queryByText(/Endpoint A Alt/i)).not.toBeInTheDocument();
    expect(onVoiceSettingsSaved).not.toHaveBeenCalled();
  });

  it("auto-loads server voice settings via PelenApiProvider and passes axe accessibility", async () => {
    const fetchMock = vi.fn(async () => Response.json(sampleSnapshot));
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

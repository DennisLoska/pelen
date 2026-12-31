import { render, screen, waitFor, within } from "@solidjs/testing-library";
import { userEvent } from "@testing-library/user-event";
import { createSignal } from "solid-js";
import { axe } from "vitest-axe";
import { afterEach, describe, expect, it, vi } from "vitest";
import type {
  AiProviderStatus,
  AiSettingsSnapshot,
  AiVoiceSettingsClient,
  AiVoiceSettingsSnapshot,
} from "../../../src/chat/index.js";
import { AiSettingsPanel } from "../../../src/ui/ai/ai-settings-panel.js";
import { createAiSettings } from "../../../src/ui/ai/create-ai-settings.js";
import { PelenApiProvider } from "../../../src/ui/api/pelen-api.js";
import { ChatSettingsPanel } from "../../../src/ui/chat/chat-settings-panel.js";
import { PelenUiProvider } from "../../../src/ui/i18n/index.js";
import type { BrowserSpeechEnv } from "../../../src/ui/voice/browser-speech.js";
import {
  DEFAULT_VOICE_MODE_STORAGE_KEY,
  createVoiceController,
} from "../../../src/ui/voice/create-voice-controller.js";
import {
  LOCAL_VOICE_MODELS,
  createMemoryModelStore,
} from "../../../src/ui/voice/local-models.js";
import type { LocalModelStore, LocalVoiceModel } from "../../../src/ui/voice/types.js";
import { VoiceSettingsCard } from "../../../src/ui/voice/voice-settings-card.js";
import { defaultsSnapshot } from "../fixtures/ai-settings.js";
import { runInRoot } from "../helpers/voice-fakes.js";

function webGpuRuntime(statusMessage = "WebGPU ready.", adapterDescription?: string) {
  return async () => ({
    webgpuSupported: true,
    webgpuAdapterAvailable: true,
    wasmSupported: true,
    executionProvider: "webgpu" as const,
    statusMessage,
    ...(adapterDescription !== undefined ? { adapterDescription } : {}),
  });
}

function wasmRuntime(statusMessage = "WASM fallback.") {
  return async () => ({
    webgpuSupported: false,
    webgpuAdapterAvailable: false,
    wasmSupported: true,
    executionProvider: "wasm" as const,
    statusMessage,
  });
}

async function seedModelFiles(store: LocalModelStore, model: LocalVoiceModel, bytes = [1, 2]) {
  for (const file of model.files) {
    await store.put(file.url, new Uint8Array(bytes), file.contentType);
  }
}

function modelCard(label: string): HTMLElement {
  return screen.getByText(label).closest("[data-local-model-id]") as HTMLElement;
}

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
    {
      id: "gemini",
      kind: "gemini",
      configured: false,
      state: "unconfigured",
      defaultModel: "gemini-2.5-flash",
    },
  ],
  catalog: [
    {
      provider: "openai",
      model: "gpt-4o-mini-transcribe",
      label: "GPT-4o mini Transcribe",
      description: "Fast, low-cost speech-to-text.",
      default: true,
    },
    {
      provider: "openai",
      model: "gpt-4o-transcribe",
      label: "GPT-4o Transcribe",
      description: "High-accuracy speech-to-text.",
    },
    {
      provider: "gemini",
      model: "gemini-2.5-flash",
      label: "Gemini 2.5 Flash",
      description: "Fast multimodal audio transcription.",
      default: true,
    },
  ],
  routes: [
    { provider: "openai", model: "gpt-4o-mini-transcribe" },
    { provider: "gemini", model: "gemini-2.5-flash" },
  ],
};

const allProvidersWithAnthropic: AiProviderStatus[] = [
  { id: "anthropic", label: "Anthropic", state: "ready", ladderIndex: 0 },
  { id: "openai", label: "OpenAI", state: "ready", ladderIndex: 1 },
  { id: "gemini", label: "Google Gemini", state: "unconfigured", ladderIndex: 2 },
];

function makeChromeSodaEnv(): BrowserSpeechEnv {
  class FakeSpeechRecognition {
    lang = "en-US";
    continuous = true;
    interimResults = true;
    processLocally = false;
    onresult = null;
    onerror = null;
    onend = null;
    start() {}
    stop() {}
    abort() {}
    static available = vi.fn().mockResolvedValue("downloadable");
    static install = vi.fn().mockResolvedValue(true);
  }
  return {
    globalScope: {
      SpeechRecognition: FakeSpeechRecognition as unknown as NonNullable<
        BrowserSpeechEnv["globalScope"]
      >["SpeechRecognition"],
      isSecureContext: true,
    },
    navigator: {
      userAgent: "Mozilla/5.0 Chrome/139.0.0.0 Safari/537.36",
      language: "en-US",
      permissions: {
        query: vi.fn().mockResolvedValue({ state: "prompt" }),
      },
      mediaDevices: {
        getUserMedia: vi.fn().mockResolvedValue({
          getTracks: () => [{ stop: vi.fn() }],
        } as unknown as MediaStream),
      },
    },
  };
}

function makeFirefoxEnv(): BrowserSpeechEnv {
  return {
    globalScope: { isSecureContext: true },
    navigator: {
      userAgent: "Mozilla/5.0 (X11; Linux x86_64; rv:136.0) Gecko/20100101 Firefox/136.0",
      language: "de-DE",
      permissions: {
        query: vi.fn().mockResolvedValue({ state: "denied" }),
      },
    },
  };
}

afterEach(() => {
  localStorage.clear();
  vi.restoreAllMocks();
});

describe("VoiceSettingsCard", () => {
  it("renders Option 1 (Browser) with compatibility badge, language selector, mic permission, and Chrome SODA controls", async () => {
    const user = userEvent.setup();
    const env = makeChromeSodaEnv();
    const onProcessLocallyChange = vi.fn();
    const onLanguageChange = vi.fn();

    const { container } = render(() => (
      <main>
        <VoiceSettingsCard
          defaultMode="browser"
          persistMode={false}
          browserEnv={env}
          onLanguageChange={onLanguageChange}
          onProcessLocallyChange={onProcessLocallyChange}
          detectLocalRuntime={webGpuRuntime("WebGPU acceleration available.")}
          modelStore={createMemoryModelStore()}
        />
      </main>
    ));

    expect(screen.getByRole("tab", { name: /Browser \(Web Speech API\)/i })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    expect(screen.getByText("Supported")).toBeInTheDocument();
    expect(await screen.findByText("Prompt")).toBeInTheDocument();
    expect(await screen.findByText("Language pack downloadable")).toBeInTheDocument();

    // Request microphone permission
    await user.click(screen.getByRole("button", { name: /Allow microphone/i }));
    expect(await screen.findByText("Granted")).toBeInTheDocument();

    // Toggle Chrome on-device only SODA switch
    const sodaSwitch = screen.getByRole("switch", { name: /On-device only/i });
    await user.click(sodaSwitch);
    expect(onProcessLocallyChange).toHaveBeenCalledWith(true);

    // Install SODA language pack
    await user.click(screen.getByRole("button", { name: /Install language pack/i }));
    expect(await screen.findByText("Language pack installed")).toBeInTheDocument();

    expect(await axe(container)).toHaveNoViolations();
  });

  it("shows Firefox-safe unsupported messaging in Option 1 without throwing", async () => {
    const env = makeFirefoxEnv();
    render(() => (
      <VoiceSettingsCard
        defaultMode="browser"
        persistMode={false}
        browserEnv={env}
        modelStore={createMemoryModelStore()}
        detectLocalRuntime={wasmRuntime("Using WASM CPU fallback.")}
      />
    ));

    expect(screen.getByText("Unsupported")).toBeInTheDocument();
    expect(screen.getByText(/Firefox does not enable the Web Speech recognition API/i)).toBeInTheDocument();
    expect(await screen.findByText("Denied")).toBeInTheDocument();
  });

  it("renders Option 2 (Provider API) with configured badges, Anthropic unsupported badge, and save/reset override", async () => {
    const user = userEvent.setup();
    const [voiceSettings, setVoiceSettings] = createSignal(sampleVoiceSettings);
    const voiceClient: AiVoiceSettingsClient = {
      save: vi.fn(async (override) => {
        const next: AiVoiceSettingsSnapshot = {
          ...voiceSettings(),
          source: "override",
          override,
          effective: override,
        };
        setVoiceSettings(next);
        return { ...defaultsSnapshot, voiceSettings: next };
      }),
      reset: vi.fn(async () => {
        setVoiceSettings(sampleVoiceSettings);
        return { ...defaultsSnapshot, voiceSettings: sampleVoiceSettings };
      }),
    };

    const { container } = render(() => (
      <main>
        <VoiceSettingsCard
          defaultMode="provider"
          persistMode={false}
          voiceSettings={voiceSettings()}
          allProviders={allProvidersWithAnthropic}
          voiceClient={voiceClient}
          modelStore={createMemoryModelStore()}
          detectLocalRuntime={wasmRuntime()}
        />
      </main>
    ));

    expect(screen.getByRole("tab", { name: /Provider API \(Server\)/i })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    expect(screen.getByText("Deployment Defaults")).toBeInTheDocument();
    expect(screen.getByText("Configured")).toBeInTheDocument();
    expect(screen.getAllByText("Not configured").length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText("No STT API")).toBeInTheDocument();
    expect(screen.getByText("Anthropic")).toBeInTheDocument();

    // Select a different STT model and save override
    const radio = screen.getByRole("radio", { name: /GPT-4o Transcribe/i });
    await user.click(radio);
    const saveBtn = screen.getByRole("button", { name: /Save Voice Override/i });
    expect(saveBtn).toBeEnabled();
    await user.click(saveBtn);

    expect(voiceClient.save).toHaveBeenCalledWith(
      { provider: "openai", model: "gpt-4o-transcribe" },
      expect.any(AbortSignal),
    );
    expect(await screen.findByText("Voice Override")).toBeInTheDocument();

    // Reset override back to defaults
    const resetBtn = screen.getByRole("button", { name: /Reset Voice Override/i });
    expect(resetBtn).toBeEnabled();
    await user.click(resetBtn);
    expect(voiceClient.reset).toHaveBeenCalledTimes(1);
    expect(await screen.findByText("Deployment Defaults")).toBeInTheDocument();

    expect(await axe(container)).toHaveNoViolations();
  });

  it("renders Option 3 (Local WebGPU) with Recommended Parakeet, license/size badges, download progress/cancel, use, and delete cache", async () => {
    const user = userEvent.setup();
    const store = createMemoryModelStore();
    const onLocalModelChange = vi.fn();

    let resolveDownload!: (value: Record<string, Uint8Array>) => void;
    let triggerProgress!: (percent: number) => void;
    const downloadModel = vi.fn((model, opts) => {
      triggerProgress = (percent: number) => {
        opts?.onProgress?.({
          modelId: model.id,
          fileRole: "encoder",
          fileUrl: model.files[0]!.url,
          fileIndex: 0,
          fileCount: model.files.length,
          fileLoadedBytes: Math.round((model.totalBytes * percent) / 100),
          fileTotalBytes: model.totalBytes,
          loadedBytes: Math.round((model.totalBytes * percent) / 100),
          totalBytes: model.totalBytes,
          percent,
          fromCache: false,
        });
      };
      return new Promise<Record<string, Uint8Array>>((resolve, reject) => {
        opts?.signal?.addEventListener("abort", () => {
          const err = new Error("Aborted");
          err.name = "AbortError";
          reject(err);
        });
        resolveDownload = async (res) => {
          await seedModelFiles(store, model, [1, 2, 3]);
          resolve(res);
        };
      });
    });

    const { container } = render(() => (
      <main>
        <VoiceSettingsCard
          defaultMode="local"
          persistMode={false}
          modelStore={store}
          downloadModel={downloadModel}
          onLocalModelChange={onLocalModelChange}
          detectLocalRuntime={webGpuRuntime("WebGPU acceleration available (Mock GPU).", "Mock GPU")}
        />
      </main>
    ));

    expect(await screen.findByText("WebGPU ready")).toBeInTheDocument();
    expect(screen.getByText("NVIDIA Parakeet TDT 0.6B v2 (INT8)")).toBeInTheDocument();
    expect(screen.getByText("NVIDIA Parakeet TDT 0.6B v2 (FP16)")).toBeInTheDocument();
    expect(screen.getByText("Recommended")).toBeInTheDocument();
    expect(screen.getAllByText("CC-BY-4.0").length).toBeGreaterThanOrEqual(2);
    expect(screen.getAllByText("MIT").length).toBeGreaterThanOrEqual(4);
    expect(screen.getAllByText("WebGPU").length).toBeGreaterThanOrEqual(3);
    expect(screen.getAllByText("WASM").length).toBeGreaterThanOrEqual(3);

    // Start download on Parakeet, emit progress, then cancel
    const parakeetCard = modelCard("NVIDIA Parakeet TDT 0.6B v2 (INT8)");
    expect(parakeetCard).not.toBeNull();
    await user.click(within(parakeetCard).getByRole("button", { name: /^Download$/i }));
    triggerProgress(42);
    expect(await within(parakeetCard).findByText(/42%/)).toBeInTheDocument();
    await user.click(within(parakeetCard).getByRole("button", { name: /^Cancel$/i }));
    await waitFor(() => {
      expect(within(parakeetCard).getByRole("button", { name: /^Download$/i })).toBeInTheDocument();
    });

    // Download Whisper Base to completion, then Use, then Delete cache
    const whisperCard = modelCard("Whisper Base (INT8)");
    await user.click(within(whisperCard).getByRole("button", { name: /^Download$/i }));
    triggerProgress(80);
    resolveDownload({});

    expect(await within(whisperCard).findByText("Installed")).toBeInTheDocument();
    await user.click(within(whisperCard).getByRole("button", { name: /^Use$/i }));
    expect(onLocalModelChange).toHaveBeenCalledWith("whisper-base-int8");
    expect(within(whisperCard).getByText("Active")).toBeInTheDocument();

    await user.click(within(whisperCard).getByRole("button", { name: /Delete cache/i }));
    await waitFor(() => {
      expect(within(whisperCard).queryByText("Installed")).toBeNull();
    });

    expect(await axe(container)).toHaveNoViolations();
  });

  it("integrates into ChatSettingsPanel with PelenApiProvider auto-fetch and is no longer embedded in AiSettingsPanel", async () => {
    const user = userEvent.setup();
    let currentSnapshot: AiSettingsSnapshot = {
      ...defaultsSnapshot,
      voiceSettings: sampleVoiceSettings,
    };

    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? "GET";
      if (url === "/api/ai/settings/voice" && method === "PUT") {
        const body = JSON.parse(String(init?.body)) as { provider: string; model: string };
        currentSnapshot = {
          ...currentSnapshot,
          voiceSettings: {
            ...sampleVoiceSettings,
            source: "override",
            override: body,
            effective: body,
          },
        };
      } else if (url === "/api/ai/settings/voice" && method === "DELETE") {
        currentSnapshot = {
          ...currentSnapshot,
          voiceSettings: sampleVoiceSettings,
        };
      }
      return Response.json(currentSnapshot);
    });

    const { unmount } = render(() => (
      <PelenApiProvider apiBase="/api">
        <ChatSettingsPanel
          persist={false}
          fetch={fetchMock}
          voiceCardProps={{
            defaultMode: "provider",
            persistMode: false,
            modelStore: createMemoryModelStore(),
            detectLocalRuntime: wasmRuntime(),
          }}
        />
      </PelenApiProvider>
    ));

    expect(await screen.findByText("Voice & Speech-to-Text")).toBeInTheDocument();
    await user.click(await screen.findByRole("radio", { name: /GPT-4o Transcribe/i }));
    await user.click(screen.getByRole("button", { name: /Save Voice Override/i }));

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        "/api/ai/settings/voice",
        expect.objectContaining({ method: "PUT" }),
      );
    });
    expect(await screen.findByText("Voice Override")).toBeInTheDocument();
    unmount();

    // sections.stt = false hides the STT toggle and embedded VoiceSettingsCard
    const { unmount: unmountHidden } = render(() => (
      <ChatSettingsPanel
        persist={false}
        voiceSettings={sampleVoiceSettings}
        sections={{ stt: false }}
      />
    ));
    expect(screen.queryByText("Voice & Speech-to-Text")).toBeNull();
    unmountHidden();

    // AiSettingsPanel no longer embeds VoiceSettingsCard even when voiceSettings is on the snapshot
    render(() => <AiSettingsPanel snapshot={currentSnapshot} />);
    expect(screen.queryByText("Voice & Speech-to-Text")).toBeNull();
  });

  it("localizes cleanly in German via PelenUiProvider and syncs with a shared VoiceController", async () => {
    const user = userEvent.setup();
    const fetchMock = vi.fn().mockResolvedValue(
      Response.json({
        text: "Hallo Welt",
        route: { provider: "openai", model: "gpt-4o-mini-transcribe" },
      }),
    );

    render(() => (
      <PelenApiProvider apiBase="/api">
        <PelenUiProvider locale="de">
          {(() => {
            const voice = createVoiceController({
              defaultMode: "browser",
              persistMode: true,
              fetch: fetchMock,
              browserEnv: makeChromeSodaEnv(),
            });
            return (
              <VoiceSettingsCard
                controller={voice}
                browserEnv={makeChromeSodaEnv()}
                modelStore={createMemoryModelStore()}
                detectLocalRuntime={wasmRuntime()}
              />
            );
          })()}
        </PelenUiProvider>
      </PelenApiProvider>
    ));

    expect(screen.getByText("Sprache & Spracherkennung")).toBeInTheDocument();
    await user.click(screen.getByRole("tab", { name: /Anbieter-API \(Server\)/i }));
    expect(localStorage.getItem(DEFAULT_VOICE_MODE_STORAGE_KEY)).toBe("provider");
    expect(LOCAL_VOICE_MODELS[0]?.recommended).toBe(true);
  });

  it("handles read-only server voice settings, sanitized save errors, and WASM fallback runtime", async () => {
    const user = userEvent.setup();
    const failingClient: AiVoiceSettingsClient = {
      save: vi.fn().mockRejectedValue(new Error("SECRET_INTERNAL_STACK")),
      reset: vi.fn().mockRejectedValue(new Error("SECRET_INTERNAL_STACK")),
    };

    const { unmount } = render(() => (
      <VoiceSettingsCard
        defaultMode="provider"
        persistMode={false}
        voiceSettings={sampleVoiceSettings}
        voiceClient={failingClient}
        modelStore={createMemoryModelStore()}
        detectLocalRuntime={wasmRuntime("WebGPU is not supported in this browser; using WASM CPU fallback (slower).")}
      />
    ));

    await user.click(screen.getByRole("radio", { name: /GPT-4o Transcribe/i }));
    await user.click(screen.getByRole("button", { name: /Save Voice Override/i }));
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Could not update voice settings.");
    expect(alert).not.toHaveTextContent("SECRET_INTERNAL_STACK");

    // Switch to Local tab and verify WASM fallback badge
    await user.click(screen.getByRole("tab", { name: /Local in Browser \(WebGPU\)/i }));
    expect(await screen.findByText("WASM CPU fallback")).toBeInTheDocument();
    unmount();

    // Read-only server voice settings hide save/reset buttons
    render(() => (
      <VoiceSettingsCard
        defaultMode="provider"
        persistMode={false}
        voiceSettings={{ ...sampleVoiceSettings, editable: false }}
        modelStore={createMemoryModelStore()}
        detectLocalRuntime={async () => ({
          webgpuSupported: false,
          webgpuAdapterAvailable: false,
          wasmSupported: false,
          executionProvider: "none",
          statusMessage: "No local runtime.",
        })}
      />
    ));
    expect(screen.getByText("Voice overrides are read-only on this server.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Save Voice Override/i })).toBeNull();
  });

  it("does not revert newer model overrides when an overlapping voice mutation finishes later (F1)", async () => {
    let resolveVoiceSave!: (res: Response) => void;
    let getCount = 0;
    const modelOverrideSnap: AiSettingsSnapshot = {
      ...defaultsSnapshot,
      source: "override",
      override: { provider: "openai", model: "gpt-5.4-mini" },
      effective: { provider: "openai", model: "gpt-5.4-mini" },
      voiceSettings: sampleVoiceSettings,
    };
    const staleVoiceSnap: AiSettingsSnapshot = {
      ...defaultsSnapshot,
      voiceSettings: {
        ...sampleVoiceSettings,
        source: "override",
        override: { provider: "openai", model: "gpt-4o-transcribe" },
        effective: { provider: "openai", model: "gpt-4o-transcribe" },
      },
    };
    const mergedSnap: AiSettingsSnapshot = {
      ...modelOverrideSnap,
      voiceSettings: staleVoiceSnap.voiceSettings,
    };

    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? "GET";
      if (url === "/api/ai/settings/voice" && method === "PUT") {
        return await new Promise<Response>((resolve) => {
          resolveVoiceSave = resolve;
        });
      }
      if (url === "/api/ai/settings" && method === "PUT") {
        return Response.json(modelOverrideSnap);
      }
      getCount += 1;
      return Response.json(getCount === 1 ? { ...defaultsSnapshot, voiceSettings: sampleVoiceSettings } : mergedSnap);
    });

    await runInRoot(async () => {
      const ctrl = createAiSettings({ apiBase: "/api", fetch: fetchMock });
      await ctrl.refresh();

      const voicePromise = ctrl.voice!.save({
        provider: "openai",
        model: "gpt-4o-transcribe",
      });
      await ctrl.save({ provider: "openai", model: "gpt-5.4-mini" });
      expect(ctrl.snapshot()?.override?.model).toBe("gpt-5.4-mini");

      resolveVoiceSave(Response.json(staleVoiceSnap));
      const returned = await voicePromise;
      // Panel forwards returned snapshot to applySnapshot; must NOT revert newer model override.
      ctrl.applySnapshot(returned);
      expect(ctrl.snapshot()?.override?.model).toBe("gpt-5.4-mini");

      await waitFor(() => {
        expect(ctrl.snapshot()?.override?.model).toBe("gpt-5.4-mini");
        expect(ctrl.snapshot()?.voiceSettings?.override?.model).toBe("gpt-4o-transcribe");
      });
    });
  });

  it("suppresses PelenApiProvider fallback in ChatSettingsPanel controlled voiceSettings mode (F2)", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");

    render(() => (
      <PelenApiProvider apiBase="/api">
        <ChatSettingsPanel
          persist={false}
          voiceSettings={sampleVoiceSettings}
          voiceCardProps={{ defaultMode: "provider", persistMode: false }}
        />
      </PelenApiProvider>
    ));

    expect(screen.getByText("Voice overrides are read-only on this server.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Save Voice Override/i })).toBeNull();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("preserves restarted download progress when a canceled download rejects later and surfaces partial cache delete (F3, F4)", async () => {
    const user = userEvent.setup();
    const store = createMemoryModelStore();
    let callCount = 0;
    let rejectFirst!: (err: Error) => void;
    let resolveSecond!: (res: Record<string, Uint8Array>) => void;

    const downloadModel = vi.fn((model: LocalVoiceModel) => {
      callCount += 1;
      if (callCount === 1) {
        return new Promise<Record<string, Uint8Array>>((_, reject) => {
          rejectFirst = async (err) => {
            // Simulate partial file cached before abort/error.
            await store.put(model.files[0]!.url, new Uint8Array([1, 2, 3, 4]), model.files[0]!.contentType);
            reject(err);
          };
        });
      }
      return new Promise<Record<string, Uint8Array>>((resolve) => {
        resolveSecond = resolve;
      });
    });

    render(() => (
      <VoiceSettingsCard
        defaultMode="local"
        persistMode={false}
        modelStore={store}
        downloadModel={downloadModel}
        detectLocalRuntime={webGpuRuntime()}
      />
    ));

    const parakeetCard = modelCard("NVIDIA Parakeet TDT 0.6B v2 (INT8)");

    // Start #1, cancel, immediately start #2 before #1 rejects (F3)
    await user.click(within(parakeetCard).getByRole("button", { name: /^Download$/i }));
    await user.click(within(parakeetCard).getByRole("button", { name: /^Cancel$/i }));
    await user.click(within(parakeetCard).getByRole("button", { name: /^Download$/i }));
    expect(within(parakeetCard).getByRole("button", { name: /^Cancel$/i })).toBeInTheDocument();

    const abortErr = new Error("Aborted");
    abortErr.name = "AbortError";
    rejectFirst(abortErr);
    await new Promise((r) => setTimeout(r, 20));

    // Download #2 must still show Cancel and progress bar!
    expect(within(parakeetCard).getByRole("button", { name: /^Cancel$/i })).toBeInTheDocument();

    // Finish #2 without storing remaining files -> partial cache Delete cache must appear (F4)
    resolveSecond({});
    expect(
      await within(parakeetCard).findByRole("button", { name: /Delete cache/i }),
    ).toBeInTheDocument();
  });

  it("handles rejecting modelStore checks safely without unhandled rejections (F6) and gates save/reset individually (F7)", async () => {
    const brokenStore: LocalModelStore = {
      kind: "memory",
      async get() {
        throw new Error("IndexedDB blocked");
      },
      async has() {
        throw new Error("IndexedDB blocked");
      },
      async size() {
        throw new Error("IndexedDB blocked");
      },
      async put() {},
      async delete() {},
      async list() {
        throw new Error("IndexedDB blocked");
      },
      async clear() {},
    };

    const { unmount } = render(() => (
      <VoiceSettingsCard
        defaultMode="local"
        persistMode={false}
        modelStore={brokenStore}
        detectLocalRuntime={wasmRuntime()}
      />
    ));

    expect(await screen.findByRole("alert")).toHaveTextContent("IndexedDB blocked");
    unmount();

    // F7: editable: true with only onSaveVoiceOverride -> Reset stays disabled even when source === "override"
    const overrideVoice: AiVoiceSettingsSnapshot = {
      ...sampleVoiceSettings,
      source: "override",
      override: { provider: "openai", model: "gpt-4o-transcribe" },
      effective: { provider: "openai", model: "gpt-4o-transcribe" },
    };
    const { unmount: unmount2 } = render(() => (
      <VoiceSettingsCard
        defaultMode="provider"
        persistMode={false}
        voiceSettings={overrideVoice}
        onSaveVoiceOverride={vi.fn()}
      />
    ));
    expect(screen.getByRole("button", { name: /Reset Voice Override/i })).toBeDisabled();
    unmount2();

    // F7: editable: true with no transport at all -> read-only notice & disabled radios
    render(() => (
      <VoiceSettingsCard
        defaultMode="provider"
        persistMode={false}
        voiceSettings={sampleVoiceSettings}
      />
    ));
    expect(screen.getByText("Voice overrides are read-only on this server.")).toBeInTheDocument();
    expect(screen.getByRole("radio", { name: /GPT-4o Transcribe/i })).toBeDisabled();
  });

  it("supports custom localModels with a shared VoiceController when clicking Use (F8)", async () => {
    const user = userEvent.setup();
    const store = createMemoryModelStore();
    const customModel: LocalVoiceModel = {
      ...LOCAL_VOICE_MODELS[1]!,
      id: "custom-whisper-org",
      label: "Custom Whisper Org",
      recommended: false,
    };
    await seedModelFiles(store, customModel);

    let ctrl!: ReturnType<typeof createVoiceController>;
    render(() => {
      ctrl = createVoiceController({ defaultMode: "local", persistMode: false });
      return (
        <VoiceSettingsCard
          controller={ctrl}
          localModels={[LOCAL_VOICE_MODELS[0]!, customModel]}
          modelStore={store}
          detectLocalRuntime={webGpuRuntime()}
        />
      );
    });

    const customCard = modelCard("Custom Whisper Org");
    const useBtn = await within(customCard).findByRole("button", { name: /^Use$/i });
    await user.click(useBtn);
    expect(ctrl.localModelId()).toBe("custom-whisper-org");
    expect(ctrl.localEngine.getModel().id).toBe("custom-whisper-org");
  });

  it("does not show Active badge or active card highlight on undownloaded default model until downloaded", async () => {
    const user = userEvent.setup();
    const store = createMemoryModelStore();
    const downloadModel = vi.fn(async (model: LocalVoiceModel) => {
      await seedModelFiles(store, model, [1, 2, 3]);
      return {};
    });

    render(() => (
      <VoiceSettingsCard
        defaultMode="local"
        persistMode={false}
        modelStore={store}
        downloadModel={downloadModel}
        detectLocalRuntime={webGpuRuntime("WebGPU acceleration available.")}
      />
    ));

    expect(await screen.findByText("WebGPU ready")).toBeInTheDocument();

    const parakeetCard = modelCard("NVIDIA Parakeet TDT 0.6B v2 (INT8)");
    expect(parakeetCard).not.toBeNull();

    // Undownloaded default model must NOT display Active badge or active card border highlight.
    expect(within(parakeetCard).getByText("Recommended")).toBeInTheDocument();
    expect(within(parakeetCard).getByRole("button", { name: /^Download$/i })).toBeInTheDocument();
    expect(within(parakeetCard).queryByText("Active")).toBeNull();
    expect(within(parakeetCard).queryByText("Installed")).toBeNull();
    expect(parakeetCard.className).not.toContain("border-primary");
    expect(parakeetCard.className).toContain("border-border");

    // Once downloaded, the already-selected default model immediately becomes Active.
    await user.click(within(parakeetCard).getByRole("button", { name: /^Download$/i }));
    expect(await within(parakeetCard).findByText("Installed")).toBeInTheDocument();
    expect(within(parakeetCard).getByText("Active")).toBeInTheDocument();
    expect(parakeetCard.className).toContain("border-primary/60");
    expect(within(parakeetCard).getByRole("button", { name: /Delete cache/i })).toBeInTheDocument();
    expect(within(parakeetCard).queryByRole("button", { name: /^Use$/i })).toBeNull();

    // Deleting cache removes Active badge and active border highlight again.
    await user.click(within(parakeetCard).getByRole("button", { name: /Delete cache/i }));
    await waitFor(() => {
      expect(within(parakeetCard).getByRole("button", { name: /^Download$/i })).toBeInTheDocument();
    });
    expect(within(parakeetCard).queryByText("Active")).toBeNull();
    expect(within(parakeetCard).queryByText("Installed")).toBeNull();
    expect(parakeetCard.className).not.toContain("border-primary");
    expect(parakeetCard.className).toContain("border-border");
  });

  it("only marks a controlled localModelId as Active when its cache is installed", async () => {
    const store = createMemoryModelStore();
    const { unmount } = render(() => (
      <VoiceSettingsCard
        defaultMode="local"
        persistMode={false}
        localModelId="whisper-base-int8"
        modelStore={store}
        detectLocalRuntime={webGpuRuntime()}
      />
    ));

    expect(await screen.findByText("WebGPU ready")).toBeInTheDocument();
    const whisperCard = modelCard("Whisper Base (INT8)");
    expect(within(whisperCard).queryByText("Active")).toBeNull();
    expect(whisperCard.className).not.toContain("border-primary");
    unmount();

    // Pre-install whisper-base-int8 and remount -> now Active badge & highlight render.
    const whisper = LOCAL_VOICE_MODELS.find((m) => m.id === "whisper-base-int8")!;
    await seedModelFiles(store, whisper);

    render(() => (
      <VoiceSettingsCard
        defaultMode="local"
        persistMode={false}
        localModelId="whisper-base-int8"
        modelStore={store}
        detectLocalRuntime={webGpuRuntime()}
      />
    ));

    const installedCard = modelCard("Whisper Base (INT8)");
    expect(await within(installedCard).findByText("Active")).toBeInTheDocument();
    expect(installedCard.className).toContain("border-primary/60");
  });

  it("groups 30+ Option 2 STT models under provider tabs with search, auto-switch, scrollable radiogroup, keyboard nav, and cross-tab save/reset", async () => {
    const user = userEvent.setup();
    const largeCatalog = [
      ...Array.from({ length: 12 }, (_, idx) => ({
        provider: "openai",
        model: `openai-stt-${idx + 1}`,
        label: `OpenAI Transcribe ${idx + 1}`,
        description: idx === 0 ? "Fast default OpenAI STT." : `OpenAI variant ${idx + 1}.`,
        ...(idx === 0 ? { default: true } : {}),
      })),
      ...Array.from({ length: 12 }, (_, idx) => ({
        provider: "gemini",
        model: `gemini-audio-${idx + 1}`,
        label: `Gemini Audio ${idx + 1}`,
        description: idx === 2 ? "Ultra-accurate multilingual speech." : `Gemini variant ${idx + 1}.`,
        ...(idx === 0 ? { default: true } : {}),
      })),
      ...Array.from({ length: 10 }, (_, idx) => ({
        provider: "groq",
        model: `groq-whisper-${idx + 1}`,
        label: `Groq Whisper ${idx + 1}`,
        description: `Low-latency Groq model ${idx + 1}.`,
        ...(idx === 0 ? { default: true } : {}),
      })),
    ];

    const initialLargeVoice: AiVoiceSettingsSnapshot = {
      source: "defaults",
      editable: true,
      effective: { provider: "gemini", model: "gemini-audio-1" },
      effectiveStatus: { state: "ready" },
      override: null,
      providers: [
        { id: "openai", kind: "openai", configured: true, state: "ready", defaultModel: "openai-stt-1" },
        { id: "gemini", kind: "gemini", configured: true, state: "ready", defaultModel: "gemini-audio-1" },
        { id: "groq", kind: "openai-compatible", configured: false, state: "unconfigured", defaultModel: "groq-whisper-1" },
      ],
      catalog: largeCatalog,
      routes: [
        { provider: "gemini", model: "gemini-audio-1" },
        { provider: "openai", model: "openai-stt-1" },
      ],
    };

    const providersMeta: AiProviderStatus[] = [
      { id: "openai", label: "OpenAI", state: "ready", ladderIndex: 0 },
      { id: "gemini", label: "Google Gemini", state: "ready", ladderIndex: 1 },
      { id: "groq", label: "Groq Cloud", state: "unconfigured", ladderIndex: 2 },
    ];

    const [voiceSettings, setVoiceSettings] = createSignal(initialLargeVoice);
    const voiceClient: AiVoiceSettingsClient = {
      save: vi.fn(async (override) => {
        const next: AiVoiceSettingsSnapshot = {
          ...voiceSettings(),
          source: "override",
          override,
          effective: override,
        };
        setVoiceSettings(next);
        return { ...defaultsSnapshot, voiceSettings: next };
      }),
      reset: vi.fn(async () => {
        setVoiceSettings(initialLargeVoice);
        return { ...defaultsSnapshot, voiceSettings: initialLargeVoice };
      }),
    };

    const { container } = render(() => (
      <main>
        <VoiceSettingsCard
          defaultMode="provider"
          persistMode={false}
          voiceSettings={voiceSettings()}
          allProviders={providersMeta}
          voiceClient={voiceClient}
          modelStore={createMemoryModelStore()}
          detectLocalRuntime={wasmRuntime()}
        />
      </main>
    ));

    // Defaults to the effective route's provider tab (Google Gemini), showing only its 12 models in a scrollable radiogroup.
    const providerTabs = screen.getByRole("tablist", { name: "Transcription providers" });
    const tabs = within(providerTabs).getAllByRole("tab");
    expect(tabs.map((tab) => tab.getAttribute("aria-selected"))).toEqual(["false", "true", "false"]);
    expect(tabs[0]).toHaveAccessibleName("OpenAI");
    expect(tabs[0]!.querySelector("[data-tab-count]")).toHaveTextContent("12");
    expect(tabs[1]).toHaveAccessibleName("Google Gemini");
    expect(tabs[1]!.querySelector("[data-tab-count]")).toHaveTextContent("12");
    expect(tabs[2]).toHaveAccessibleName("Groq Cloud");
    expect(tabs[2]!.querySelector("[data-tab-count]")).toHaveTextContent("10");

    const radiogroup = screen.getByRole("radiogroup", { name: "Transcription model" });
    expect(radiogroup).toHaveClass("max-h-80", "overflow-y-auto");
    expect(within(radiogroup).getAllByRole("radio")).toHaveLength(12);
    expect(within(radiogroup).getByRole("radio", { name: /gemini-audio-1\b/ })).toHaveAttribute("aria-checked", "true");
    expect(screen.queryByRole("radio", { name: /openai-stt-1\b/ })).toBeNull();
    expect(await axe(container)).toHaveNoViolations();

    // Keyboard navigation within the visible list (ArrowDown, ArrowUp, End, Home)
    const firstRadio = within(radiogroup).getByRole("radio", { name: /gemini-audio-1\b/ });
    firstRadio.focus();
    await user.keyboard("{ArrowDown}");
    const secondRadio = within(radiogroup).getByRole("radio", { name: /gemini-audio-2\b/ });
    expect(secondRadio).toHaveAttribute("aria-checked", "true");
    expect(secondRadio).toHaveFocus();
    await user.keyboard("{End}");
    const lastRadio = within(radiogroup).getByRole("radio", { name: /gemini-audio-12\b/ });
    expect(lastRadio).toHaveAttribute("aria-checked", "true");
    expect(lastRadio).toHaveFocus();
    await user.keyboard("{Home}");
    expect(firstRadio).toHaveAttribute("aria-checked", "true");

    // Search matching a Groq model auto-switches to Groq Cloud tab and updates count pills.
    const searchInput = screen.getByLabelText("Search transcription models");
    await user.type(searchInput, "groq-whisper-7");
    expect(tabs[2]).toHaveAttribute("aria-selected", "true");
    expect(tabs[2]!.querySelector("[data-tab-count]")).toHaveTextContent("1");
    expect(tabs[0]!.querySelector("[data-tab-count]")).toHaveTextContent("0");
    expect(tabs[0]!.querySelector("[data-tab-count]")).toHaveClass("opacity-50");
    const groqRadio = screen.getByRole("radio", { name: /Groq Whisper 7/ });
    expect(groqRadio).toHaveAttribute("data-voice-model", "groq\0groq-whisper-7");

    // Manual tab click back to a 0-match tab stays there and shows the empty match message.
    await user.click(tabs[0]!);
    expect(tabs[0]).toHaveAttribute("aria-selected", "true");
    expect(screen.getByText("No transcription models match")).toBeInTheDocument();

    // Clear search, select a Groq model, switch back to OpenAI tab, and verify Save still persists the Groq route.
    await user.clear(searchInput);
    await user.click(tabs[2]!);
    await user.click(screen.getByRole("radio", { name: /Groq Whisper 5/ }));
    await user.click(tabs[0]!);
    expect(tabs[0]).toHaveAttribute("aria-selected", "true");
    const saveBtn = screen.getByRole("button", { name: /Save Voice Override/i });
    expect(saveBtn).toBeEnabled();
    await user.click(saveBtn);
    expect(voiceClient.save).toHaveBeenCalledWith(
      { provider: "groq", model: "groq-whisper-5" },
      expect.any(AbortSignal),
    );
    expect(await screen.findByText("Voice Override")).toBeInTheDocument();

    // Reset works even while viewing a different provider tab.
    await user.click(screen.getByRole("button", { name: /Reset Voice Override/i }));
    expect(voiceClient.reset).toHaveBeenCalledTimes(1);
    expect(await screen.findByText("Deployment Defaults")).toBeInTheDocument();
  });

  it("supports searchable=false, showModeBadge=false, and German Option 2 search labels", () => {
    const { unmount } = render(() => (
      <VoiceSettingsCard
        defaultMode="provider"
        persistMode={false}
        voiceSettings={sampleVoiceSettings}
        searchable={false}
        showModeBadge={false}
      />
    ));

    expect(screen.queryByLabelText("Search transcription models")).toBeNull();
    expect(screen.queryByText("Provider", { exact: true })).toBeNull();
    expect(screen.getByRole("radiogroup", { name: "Transcription model" })).toBeInTheDocument();
    unmount();

    render(() => (
      <PelenUiProvider locale="de">
        <VoiceSettingsCard
          defaultMode="provider"
          persistMode={false}
          voiceSettings={sampleVoiceSettings}
        />
      </PelenUiProvider>
    ));

    expect(screen.getByLabelText("Transkriptionsmodelle suchen")).toBeInTheDocument();
    expect(screen.getByRole("tablist", { name: "Transkriptionsanbieter" })).toBeInTheDocument();
  });

  it("preserves both search query and auto-switched provider tab across Voice mode switches", async () => {
    const user = userEvent.setup();
    render(() => (
      <VoiceSettingsCard
        defaultMode="provider"
        persistMode={false}
        voiceSettings={sampleVoiceSettings}
        allProviders={allProvidersWithAnthropic}
        browserEnv={makeChromeSodaEnv()}
        modelStore={createMemoryModelStore()}
        detectLocalRuntime={wasmRuntime()}
      />
    ));

    // Search a term matching only the second provider (Google Gemini)
    const searchInput = screen.getByLabelText("Search transcription models");
    await user.type(searchInput, "gemini-2.5");
    expect(screen.getByRole("tab", { name: "Google Gemini" })).toHaveAttribute("aria-selected", "true");
    expect(screen.getByRole("radio", { name: /gemini-2\.5-flash/i })).toBeVisible();
    expect(screen.queryByText("No transcription models match")).toBeNull();

    // Switch Voice mode Browser -> Provider -> Browser -> Provider
    await user.click(screen.getByRole("tab", { name: /Browser \(Web Speech API\)/i }));
    await user.click(screen.getByRole("tab", { name: /Provider API \(Server\)/i }));
    await user.click(screen.getByRole("tab", { name: /Browser \(Web Speech API\)/i }));
    await user.click(screen.getByRole("tab", { name: /Provider API \(Server\)/i }));

    // Both the query and Google Gemini tab stay active with the matching radio visible
    expect(screen.getByLabelText("Search transcription models")).toHaveValue("gemini-2.5");
    expect(screen.getByRole("tab", { name: "Google Gemini" })).toHaveAttribute("aria-selected", "true");
    expect(screen.getByRole("radio", { name: /gemini-2\.5-flash/i })).toBeVisible();
    expect(screen.queryByText("No transcription models match")).toBeNull();
  });
});

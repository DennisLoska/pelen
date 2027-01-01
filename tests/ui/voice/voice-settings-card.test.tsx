import { render, screen, waitFor, within } from "@solidjs/testing-library";
import { userEvent } from "@testing-library/user-event";
import { axe } from "vitest-axe";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { AiCapabilityModel, AiSettingsClient, AiSettingsSnapshot } from "../../../src/chat/index.js";
import { AiSettingsPanel } from "../../../src/ui/ai/ai-settings-panel.js";
import { createAiSettings, type AiSettingsController } from "../../../src/ui/ai/create-ai-settings.js";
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
import { fakeSettingsClient, voiceSnapshot, withCapability } from "../fixtures/ai-settings.js";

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

/** Loaded settings of a server that answers with `snapshot`. */
function loaded(
  snapshot: AiSettingsSnapshot = voiceSnapshot,
  overrides: Partial<AiSettingsClient> = {},
): AiSettingsController & { spies: ReturnType<typeof fakeSettingsClient> } {
  const spies = fakeSettingsClient(snapshot, overrides);
  const settings = createAiSettings({ client: spies });
  settings.applySnapshot(snapshot);
  return Object.assign(settings, { spies });
}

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

  it("renders Option 2 (Provider API) with availability badges, unsupported providers, and save/reset", async () => {
    const user = userEvent.setup();
    const settings = loaded();
    const { container } = render(() => (
      <main>
        <VoiceSettingsCard
          defaultMode="provider"
          persistMode={false}
          settings={settings}
          ladderDefaultOpen
          modelStore={createMemoryModelStore()}
          detectLocalRuntime={wasmRuntime()}
        />
      </main>
    ));

    expect(screen.getByRole("tab", { name: /Provider API \(Server\)/i })).toHaveAttribute("aria-selected", "true");
    expect(screen.getByText("Deployment Defaults")).toBeInTheDocument();
    const providers = within(screen.getByRole("list", { name: "Transcription provider status" }));
    expect(providers.getAllByRole("listitem").map((row) => row.textContent)).toEqual([
      expect.stringMatching(/OpenAI.*Configured/),
      expect.stringMatching(/Google Gemini.*Not configured/),
      expect.stringMatching(/Anthropic.*No STT API/),
      expect.stringMatching(/OpenCode Go.*No STT API/),
    ]);

    await user.click(screen.getByRole("radio", { name: /GPT-4o Transcribe/i }));
    await user.click(screen.getByRole("button", { name: "Save transcription model" }));
    expect(settings.spies.saveLadder).toHaveBeenCalledWith(
      {
        capability: "transcription",
        expectedRevision: "t1",
        routes: [
          { provider: "openai", model: "gpt-4o-transcribe" },
          { provider: "gemini", model: "gemini-2.5-flash" },
        ],
      },
      expect.any(AbortSignal),
    );
    expect(await screen.findByText("Saved ladder")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Reset transcription ladder to defaults" }));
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

  it("loads its settings through PelenApiProvider inside ChatSettingsPanel and is not part of AiSettingsPanel", async () => {
    const fetchMock = vi.fn(async () => Response.json(voiceSnapshot));
    const { unmount } = render(() => (
      <PelenApiProvider apiBase="/api">
        <ChatSettingsPanel
          persist={false}
          fetch={fetchMock}
          voiceCardProps={{ defaultMode: "provider", persistMode: false, modelStore: createMemoryModelStore() }}
        />
      </PelenApiProvider>
    ));
    expect(screen.getByText("Voice & Speech-to-Text")).toBeInTheDocument();
    expect(await screen.findByRole("radio", { name: /GPT-4o Transcribe/i })).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledWith("/api/ai/settings", expect.objectContaining({ method: "GET" }));
    unmount();

    // sections.stt = false hides the STT toggle and the embedded card.
    const hidden = render(() => <ChatSettingsPanel persist={false} sections={{ stt: false }} />);
    expect(screen.queryByText("Voice & Speech-to-Text")).toBeNull();
    hidden.unmount();

    render(() => <AiSettingsPanel controller={loaded()} />);
    expect(screen.getByRole("heading", { name: "Transcription model" })).toBeInTheDocument();
    expect(screen.queryByText("Voice & Speech-to-Text")).toBeNull();
  });

  it("says that server transcription is unavailable without a target", () => {
    render(() => <VoiceSettingsCard defaultMode="provider" persistMode={false} />);
    expect(screen.getByText("Server transcription unavailable")).toBeInTheDocument();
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

  it("hides raw save errors, shows the WASM fallback runtime, and is read-only without a ladder", async () => {
    const user = userEvent.setup();
    const { unmount } = render(() => (
      <VoiceSettingsCard
        defaultMode="provider"
        persistMode={false}
        settings={loaded(voiceSnapshot, { saveLadder: async () => { throw new Error("SECRET_INTERNAL_STACK"); } })}
        modelStore={createMemoryModelStore()}
        detectLocalRuntime={wasmRuntime("WebGPU is not supported in this browser; using WASM CPU fallback (slower).")}
      />
    ));

    await user.click(screen.getByRole("radio", { name: /GPT-4o Transcribe/i }));
    await user.click(screen.getByRole("button", { name: "Save transcription model" }));
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Could not update AI settings.");
    expect(alert).not.toHaveTextContent("SECRET_INTERNAL_STACK");

    await user.click(screen.getByRole("tab", { name: /Local in Browser \(WebGPU\)/i }));
    expect(await screen.findByText("WASM CPU fallback")).toBeInTheDocument();
    unmount();

    const readOnly = withCapability(voiceSnapshot, "transcription", { editable: false, ladder: undefined });
    render(() => <VoiceSettingsCard defaultMode="provider" persistMode={false} settings={loaded(readOnly)} />);
    expect(screen.getByText("The transcription model is read-only here.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Save transcription model" })).toBeNull();
    expect(screen.getByRole("radio", { name: /GPT-4o Transcribe/i })).toBeDisabled();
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

  it("handles rejecting modelStore checks safely without unhandled rejections (F6)", async () => {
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

    render(() => (
      <VoiceSettingsCard
        defaultMode="local"
        persistMode={false}
        modelStore={brokenStore}
        detectLocalRuntime={wasmRuntime()}
      />
    ));

    expect(await screen.findByRole("alert")).toHaveTextContent("IndexedDB blocked");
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

  it("groups 30+ Option 2 STT models under provider tabs with search, auto-switch, scrollable radiogroup, keyboard nav, and cross-tab save", async () => {
    const user = userEvent.setup();
    const largeCatalog: AiCapabilityModel[] = [
      ...Array.from({ length: 12 }, (_, idx) => ({
        provider: "openai",
        model: `openai-stt-${idx + 1}`,
        label: `OpenAI Transcribe ${idx + 1}`,
        description: idx === 0 ? "Fast default OpenAI STT." : `OpenAI variant ${idx + 1}.`,
        capabilities: [],
        ...(idx === 0 ? { default: true } : {}),
      })),
      ...Array.from({ length: 12 }, (_, idx) => ({
        provider: "gemini",
        model: `gemini-audio-${idx + 1}`,
        label: `Gemini Audio ${idx + 1}`,
        description: idx === 2 ? "Ultra-accurate multilingual speech." : `Gemini variant ${idx + 1}.`,
        capabilities: [],
        ...(idx === 0 ? { default: true } : {}),
      })),
      ...Array.from({ length: 10 }, (_, idx) => ({
        provider: "groq",
        model: `groq-whisper-${idx + 1}`,
        label: `Groq Whisper ${idx + 1}`,
        description: `Low-latency Groq model ${idx + 1}.`,
        capabilities: [],
        ...(idx === 0 ? { default: true } : {}),
      })),
    ];

    const large: AiSettingsSnapshot = {
      ...withCapability(voiceSnapshot, "transcription", {
        effective: { provider: "gemini", model: "gemini-audio-1" },
        providers: [
          { id: "openai", kind: "openai", state: "ready", defaultModel: "openai-stt-1" },
          { id: "gemini", kind: "gemini", state: "ready", defaultModel: "gemini-audio-1" },
          { id: "groq", kind: "openai-compatible", state: "unconfigured", defaultModel: "groq-whisper-1" },
        ],
        catalog: largeCatalog,
        routes: [{ provider: "gemini", model: "gemini-audio-1", state: "ready" }],
        ladder: {
          revision: "t1",
          deployment: [{ provider: "gemini", model: "gemini-audio-1" }],
          saved: null,
          invalid: false,
        },
      }),
      providers: [
        { id: "openai", label: "OpenAI", state: "ready" },
        { id: "gemini", label: "Google Gemini", state: "ready" },
        { id: "groq", label: "Groq Cloud", state: "unconfigured" },
      ],
    };
    const settings = loaded(large);

    const { container } = render(() => (
      <main>
        <VoiceSettingsCard
          defaultMode="provider"
          persistMode={false}
          settings={settings}
          modelStore={createMemoryModelStore()}
          detectLocalRuntime={wasmRuntime()}
        />
      </main>
    ));

    // Defaults to the effective route's provider tab (Google Gemini), showing only its 12 models in a scrollable radiogroup.
    const providerTabs = screen.getByRole("tablist", { name: "Transcription model sources" });
    const tabs = within(providerTabs).getAllByRole("tab");
    expect(tabs.map((tab) => tab.getAttribute("aria-selected"))).toEqual(["false", "true", "false"]);
    expect(tabs[0]).toHaveAccessibleName("OpenAI");
    expect(tabs[0]!.querySelector("[data-tab-count]")).toHaveTextContent("12");
    expect(tabs[1]).toHaveAccessibleName("Google Gemini");
    expect(tabs[1]!.querySelector("[data-tab-count]")).toHaveTextContent("12");
    expect(tabs[2]).toHaveAccessibleName("Groq Cloud");
    expect(tabs[2]!.querySelector("[data-tab-count]")).toHaveTextContent("10");

    const radiogroup = screen.getByRole("radiogroup", { name: "Transcription models" });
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
    expect(groqRadio).toHaveAttribute("data-capability-model", "groq\0groq-whisper-7");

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
    const saveBtn = screen.getByRole("button", { name: "Save transcription model" });
    expect(saveBtn).toBeEnabled();
    await user.click(saveBtn);
    await waitFor(() => expect(settings.spies.saveLadder.mock.calls[0]?.[0].routes).toEqual([
      { provider: "groq", model: "groq-whisper-5" },
    ]));
    expect(await screen.findByText("Saved ladder")).toBeInTheDocument();
  });

  it("supports searchable=false, showModeBadge=false, and German Option 2 search labels", () => {
    const { unmount } = render(() => (
      <VoiceSettingsCard
        defaultMode="provider"
        persistMode={false}
        settings={loaded()}
        searchable={false}
        showModeBadge={false}
      />
    ));

    expect(screen.queryByLabelText("Search transcription models")).toBeNull();
    expect(screen.queryByText("Provider", { exact: true })).toBeNull();
    expect(screen.getByRole("radiogroup", { name: "Transcription models" })).toBeInTheDocument();
    unmount();

    render(() => (
      <PelenUiProvider locale="de">
        <VoiceSettingsCard
          defaultMode="provider"
          persistMode={false}
          settings={loaded()}
        />
      </PelenUiProvider>
    ));

    expect(screen.getByLabelText("Transkriptions-Modelle suchen")).toBeInTheDocument();
    expect(screen.getByRole("tablist", { name: "Transkriptions-Modellquellen" })).toBeInTheDocument();
  });

  it("preserves both search query and auto-switched provider tab across Voice mode switches", async () => {
    const user = userEvent.setup();
    render(() => (
      <VoiceSettingsCard
        defaultMode="provider"
        persistMode={false}
        settings={loaded()}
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

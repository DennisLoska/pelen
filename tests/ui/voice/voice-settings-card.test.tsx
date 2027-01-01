import { render, screen, waitFor, within } from "@solidjs/testing-library";
import { userEvent } from "@testing-library/user-event";
import { axe } from "vitest-axe";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { AiSettingsClient, AiSettingsSnapshot } from "../../../src/chat/index.js";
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

/** Settings of a server that answers with `snapshot`. */
function loaded(
  snapshot: AiSettingsSnapshot = voiceSnapshot,
  overrides: Partial<AiSettingsClient> = {},
): AiSettingsController & { spies: ReturnType<typeof fakeSettingsClient> } {
  const spies = fakeSettingsClient(snapshot, overrides);
  const settings = createAiSettings({ client: spies });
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

  it("composes the speech-to-text blocks in Option 2 (Provider API)", async () => {
    const user = userEvent.setup();
    const settings = loaded();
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

    expect(screen.getByRole("tab", { name: /Provider API \(Server\)/i })).toHaveAttribute("aria-selected", "true");
    const providers = within(await screen.findByRole("list", { name: "Speech-to-text providers" }));
    // Providers without speech-to-text are not listed.
    expect(providers.getAllByRole("listitem").map((row) => row.textContent)).toEqual([
      expect.stringMatching(/OpenAI.*ready/),
      expect.stringMatching(/Google Gemini.*unconfigured/),
    ]);
    expect(screen.getByText("openai / gpt-4o-mini-transcribe")).toBeInTheDocument();
    expect(await axe(container)).toHaveNoViolations();

    await user.click(screen.getByRole("button", { name: /^Speech-to-text model GPT-4o mini/ }));
    await user.click(await screen.findByRole("option", { name: /GPT-4o Transcribe/ }));
    expect(await screen.findByText("openai / gpt-4o-transcribe")).toBeInTheDocument();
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
    await user.click(screen.getByRole("button", { name: "Reset speech-to-text ladder to defaults" }));
    expect(await screen.findByText("openai / gpt-4o-mini-transcribe")).toBeInTheDocument();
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

  it("loads its settings through PelenApiProvider inside ChatSettingsPanel", async () => {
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
    expect(await screen.findByText("openai / gpt-4o-mini-transcribe")).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledWith("/api/ai/settings", expect.objectContaining({ method: "GET" }));
    unmount();

    // sections.stt = false hides the STT toggle and the embedded card.
    render(() => <ChatSettingsPanel persist={false} sections={{ stt: false }} />);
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

    await user.click(await screen.findByRole("button", { name: /^Speech-to-text model GPT-4o mini/ }));
    await user.click(await screen.findByRole("option", { name: /GPT-4o Transcribe/ }));
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Could not update the fallback ladder. Try again.");
    expect(alert).not.toHaveTextContent("SECRET_INTERNAL_STACK");

    await user.click(screen.getByRole("tab", { name: /Local in Browser \(WebGPU\)/i }));
    expect(await screen.findByText("WASM CPU fallback")).toBeInTheDocument();
    unmount();

    const readOnly = withCapability(voiceSnapshot, "transcription", { editable: false, ladder: undefined });
    render(() => <VoiceSettingsCard defaultMode="provider" persistMode={false} settings={loaded(readOnly)} />);
    expect(await screen.findByText("The speech-to-text model cannot be changed here.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Save speech-to-text ladder" })).toBeNull();
    expect(screen.getByRole("button", { name: /^Speech-to-text model GPT-4o mini/ })).toBeDisabled();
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

  it("supports searchable=false, showModeBadge=false, and German Option 2 labels", async () => {
    const user = userEvent.setup();
    const { unmount } = render(() => (
      <VoiceSettingsCard
        defaultMode="provider"
        persistMode={false}
        settings={loaded()}
        searchable={false}
        showModeBadge={false}
      />
    ));

    expect(screen.queryByText("Provider", { exact: true })).toBeNull();
    await user.click(await screen.findByRole("button", { name: /^Speech-to-text model GPT-4o mini/ }));
    expect(await screen.findByRole("listbox", { name: "Speech-to-text model" })).toBeInTheDocument();
    expect(screen.queryByRole("combobox", { name: "Search speech-to-text models" })).toBeNull();
    unmount();

    render(() => (
      <PelenUiProvider locale="de">
        <VoiceSettingsCard defaultMode="provider" persistMode={false} settings={loaded()} />
      </PelenUiProvider>
    ));
    await user.click(await screen.findByRole("button", { name: /^Sprache-zu-Text-Modell GPT/ }));
    expect(await screen.findByRole("combobox", { name: "Sprache-zu-Text-Modelle suchen" })).toBeInTheDocument();
  });

  it("keeps a ladder draft across voice mode switches", async () => {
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
    await user.click(await screen.findByRole("button", { name: "Move Gemini 2.5 Flash up" }));
    await user.click(screen.getByRole("tab", { name: /Browser \(Web Speech API\)/i }));
    expect(screen.queryByText("Unsaved")).toBeNull();
    await user.click(screen.getByRole("tab", { name: /Provider API \(Server\)/i }));
    expect(screen.getByText("Unsaved")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Move Gemini 2.5 Flash up" })).toBeDisabled();
  });
});

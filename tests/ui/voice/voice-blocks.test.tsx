import { render, screen, waitFor, within } from "@solidjs/testing-library";
import { userEvent } from "@testing-library/user-event";
import { createRoot, Match, Show, Switch } from "solid-js";
import { axe } from "vitest-axe";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createAiSettings } from "../../../src/ui/ai/create-ai-settings.js";
import { PelenUiProvider } from "../../../src/ui/i18n/index.js";
import {
  BrowserSpeechSettings,
  ChatPreferences,
  ChatSettingsProvider,
  FallbackLadderEditor,
  LOCAL_VOICE_MODELS,
  LocalVoiceModels,
  VadSettings,
  VoiceModeSelect,
  createLocalWebGpuEngine,
  createMemoryModelStore,
  createVoiceController,
  type BrowserSpeechEnv,
  type LocalModelStore,
  type LocalVoiceModel,
  type LocalVoiceModelsOptions,
  type VoiceController,
  type VoiceControllerOptions,
} from "../../../src/ui/index.js";
import { DEFAULT_VOICE_MODE_STORAGE_KEY } from "../../../src/ui/voice/create-voice-controller.js";
import { fakeSettingsClient, voiceSnapshot } from "../fixtures/ai-settings.js";
import { installMediaGlobals } from "../helpers/voice-fakes.js";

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

async function seedModelFiles(store: LocalModelStore, model: LocalVoiceModel, bytes = [1, 2]) {
  for (const file of model.files) {
    await store.put(file.url, new Uint8Array(bytes), file.contentType);
  }
}

function modelCard(label: string): HTMLElement {
  return screen.getByText(label).closest("[data-local-model-id]") as HTMLElement;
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

const disposers: Array<() => void> = [];
afterEach(() => {
  for (const dispose of disposers.splice(0)) dispose();
  localStorage.clear();
  vi.restoreAllMocks();
});

function createVoice(options: VoiceControllerOptions = {}): VoiceController {
  return createRoot((dispose) => {
    disposers.push(dispose);
    return createVoiceController({ persistMode: false, ...options });
  });
}

const localVoice = (localModels: LocalVoiceModelsOptions): VoiceController =>
  createVoice({ defaultMode: "local", localModels, localEngine: createLocalWebGpuEngine({ detectRuntime: webGpuRuntime() }) });

describe("VoiceModeSelect", () => {
  it("chooses and stores the mode", async () => {
    const user = userEvent.setup();
    const voice = createVoice({ persistMode: true, browserEnv: makeChromeSodaEnv() });
    const { container } = render(() => <VoiceModeSelect controller={voice} />);
    expect(screen.getByRole("radiogroup", { name: "Voice transcription mode" })).toBeInTheDocument();
    expect(screen.getByRole("radio", { name: "Browser (Web Speech API)" })).toBeChecked();
    expect(screen.queryByText("Automatic fallback active")).toBeNull();

    await user.click(screen.getByRole("radio", { name: "Local in Browser (WebGPU)" }));
    expect(voice.requestedMode()).toBe("local");
    expect(localStorage.getItem(DEFAULT_VOICE_MODE_STORAGE_KEY)).toBe("local");
    expect(await axe(container)).toHaveNoViolations();
  });

  it("tells which mode is used when the chosen one does not work", () => {
    const voice = createVoice({ browserEnv: makeFirefoxEnv(), transcribeAudio: async () => ({ text: "" }) });
    render(() => <VoiceModeSelect controller={voice} />);
    expect(screen.getByText("Automatic fallback active")).toBeInTheDocument();
    expect(screen.getByText(/Falling back to Provider API/)).toBeInTheDocument();
  });
});

describe("BrowserSpeechSettings", () => {
  it("shows support, language, microphone permission and recognition on the device", async () => {
    const user = userEvent.setup();
    const env = makeChromeSodaEnv();
    const voice = createVoice({ browserEnv: env });
    const { container } = render(() => <BrowserSpeechSettings controller={voice} />);
    expect(screen.getByText("Supported")).toBeInTheDocument();
    expect(await screen.findByText("Prompt")).toBeInTheDocument();
    expect(await screen.findByText("Language pack downloadable")).toBeInTheDocument();
    expect(env.navigator!.mediaDevices!.getUserMedia).not.toHaveBeenCalled();

    await user.click(screen.getByRole("button", { name: "Allow microphone" }));
    expect(await screen.findByText("Granted")).toBeInTheDocument();
    await user.click(screen.getByRole("switch", { name: "On-device only" }));
    expect(voice.processLocally()).toBe(true);
    await user.click(screen.getByRole("button", { name: "Install language pack" }));
    expect(await screen.findByText("Language pack installed")).toBeInTheDocument();

    await user.click(screen.getByRole("combobox", { name: "Recognition language" }));
    await user.click(await screen.findByRole("option", { name: "Deutsch (Deutschland)" }));
    expect(voice.language()).toBe("de-DE");
    expect(await axe(container)).toHaveNoViolations();
  });

  it("explains a browser without speech recognition", async () => {
    const voice = createVoice({ browserEnv: makeFirefoxEnv() });
    render(() => <BrowserSpeechSettings controller={voice} languages={[{ value: "en-US", label: "English" }]} />);
    expect(screen.getByText("Unsupported")).toBeInTheDocument();
    expect(screen.getByText(/Firefox does not enable the Web Speech recognition API/)).toBeInTheDocument();
    expect(await screen.findByText("Denied")).toBeInTheDocument();
    // The language of the browser is offered although the app did not list it.
    expect(screen.getByRole("combobox", { name: "Recognition language" })).toHaveTextContent("de-DE");
  });

  it("says why the microphone is not available", async () => {
    const user = userEvent.setup();
    const env = makeChromeSodaEnv();
    env.navigator!.mediaDevices!.getUserMedia = async () => { throw new DOMException("no", "NotAllowedError"); };
    render(() => <BrowserSpeechSettings controller={createVoice({ browserEnv: env })} />);
    await user.click(screen.getByRole("button", { name: "Allow microphone" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Microphone permission was denied.");
  });
});

describe("LocalVoiceModels", () => {
  it("names the models, their license and size, and the runtime", async () => {
    const { container } = render(() => <LocalVoiceModels controller={localVoice({ store: createMemoryModelStore() })} />);
    expect(await screen.findByText("WebGPU ready")).toBeInTheDocument();
    expect(screen.getByRole("list", { name: "Downloadable speech models" })).toBeInTheDocument();
    const parakeet = modelCard("NVIDIA Parakeet TDT 0.6B v2 (INT8)");
    expect(within(parakeet).getByText("Recommended")).toBeInTheDocument();
    expect(within(parakeet).getByText("CC-BY-4.0")).toBeInTheDocument();
    expect(screen.getAllByRole("listitem")).toHaveLength(LOCAL_VOICE_MODELS.length);
    expect(await axe(container)).toHaveNoViolations();
  });

  it("chooses an installed model of a custom catalog", async () => {
    const user = userEvent.setup();
    const store = createMemoryModelStore();
    const custom: LocalVoiceModel = { ...LOCAL_VOICE_MODELS[1]!, id: "custom-whisper-org", label: "Custom Whisper Org", recommended: false };
    await seedModelFiles(store, custom);
    const voice = localVoice({ store, models: [LOCAL_VOICE_MODELS[0]!, custom] });
    render(() => <LocalVoiceModels controller={voice} />);
    await user.click(await within(modelCard("Custom Whisper Org")).findByRole("button", { name: "Use" }));
    expect(voice.localModelId()).toBe("custom-whisper-org");
    expect(voice.localEngine.getModel().id).toBe("custom-whisper-org");
    expect(within(modelCard("Custom Whisper Org")).getByText("Active")).toBeInTheDocument();
  });

  it("preserves restarted download progress when a canceled download rejects later and surfaces partial cache delete", async () => {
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

    const voice = localVoice({ store, download: downloadModel });
    render(() => <LocalVoiceModels controller={voice} />);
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

  it("handles rejecting modelStore checks safely without unhandled rejections", async () => {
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

    const voice = localVoice({ store: brokenStore });
    render(() => <LocalVoiceModels controller={voice} />);
    expect(await screen.findByRole("alert")).toHaveTextContent("IndexedDB blocked");
  });

  it("does not show Active badge or active card highlight on undownloaded default model until downloaded", async () => {
    const user = userEvent.setup();
    const store = createMemoryModelStore();
    const downloadModel = vi.fn(async (model: LocalVoiceModel) => {
      await seedModelFiles(store, model, [1, 2, 3]);
      return {};
    });

    const voice = localVoice({ store, download: downloadModel });
    render(() => <LocalVoiceModels controller={voice} />);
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
});

describe("VadSettings shortcut reset", () => {
  it("returns to the shortcut of the app, not the built-in one", async () => {
    const user = userEvent.setup();
    render(() => (
      <ChatSettingsProvider persist={false} defaults={{ vadEnabled: true, vadShortcut: "Alt+Space" }}>
        <VadSettings fields={["shortcut"]} />
      </ChatSettingsProvider>
    ));
    // Untouched, there is nothing to reset.
    expect(screen.getByText("Alt+Space")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^reset$/i })).toBeNull();

    await user.click(screen.getByRole("button", { name: /deactivate|turn off|clear|disable/i }));
    await user.click(screen.getByRole("button", { name: /^reset$/i }));
    expect(screen.getByText("Alt+Space")).toBeInTheDocument();
  });
});

describe("a voice page", () => {
  const openVoicePage = () => {
    const store = createMemoryModelStore();
    let report!: (percent: number) => void;
    const voice = createVoice({
      defaultMode: "local",
      browserEnv: makeChromeSodaEnv(),
      localEngine: createLocalWebGpuEngine({ detectRuntime: webGpuRuntime() }),
      localModels: {
        store,
        download: (model, options) => new Promise(() => {
          report = (percent) => options?.onProgress?.({ ...voice.localModels.progress(model.id)!, percent });
        }),
      },
    });
    const settings = createAiSettings({ client: fakeSettingsClient(voiceSnapshot) });
    const view = render(() => (
      <ChatSettingsProvider persist={false} defaults={{ vadEnabled: true }}>
        <ChatPreferences />
        <VoiceModeSelect controller={voice} />
        <Switch>
          <Match when={voice.requestedMode() === "browser"}><BrowserSpeechSettings controller={voice} /></Match>
          <Match when={voice.requestedMode() === "provider"}><FallbackLadderEditor capability="transcription" settings={settings} /></Match>
          <Match when={voice.requestedMode() === "local"}><LocalVoiceModels controller={voice} /></Match>
        </Switch>
        <VadSettings />
      </ChatSettingsProvider>
    ));
    return { ...view, voice, report: (percent: number) => report(percent) };
  };
  const choose = (name: string) => userEvent.click(screen.getByRole("radio", { name }));

  it("keeps downloads and ladder drafts when the mode changes", async () => {
    const user = userEvent.setup();
    const { report } = openVoicePage();
    await user.click(within(modelCard("Whisper Base (INT8)")).getByRole("button", { name: "Download" }));
    report(10);

    await choose("Provider API (Server)");
    await user.click(await screen.findByRole("button", { name: "Move Gemini 2.5 Flash up" }));
    expect(screen.getByText("Unsaved")).toBeInTheDocument();
    // Goes on while nobody shows it.
    report(42);

    await choose("Local in Browser (WebGPU)");
    expect(within(modelCard("Whisper Base (INT8)")).getByText(/42%/)).toBeInTheDocument();
    await choose("Provider API (Server)");
    expect(screen.getByText("Unsaved")).toBeInTheDocument();
  });

  it("never opens the microphone by itself", async () => {
    const media = installMediaGlobals();
    disposers.push(media.restore);
    const { voice } = openVoicePage();
    for (const mode of ["Browser (Web Speech API)", "Provider API (Server)", "Local in Browser (WebGPU)"]) await choose(mode);
    await waitFor(() => expect(screen.getByText("WebGPU ready")).toBeInTheDocument());
    expect(media.getUserMedia).not.toHaveBeenCalled();
    expect(voice.state()).toBe("idle");
    expect(voice.vadActive()).toBe(false);
  });

  it("is translated", () => {
    const voice = createVoice({ browserEnv: makeChromeSodaEnv() });
    render(() => (
      <PelenUiProvider locale="de">
        <VoiceModeSelect controller={voice} />
        <Show when={voice.requestedMode() === "browser"}><BrowserSpeechSettings controller={voice} /></Show>
      </PelenUiProvider>
    ));
    expect(screen.getByRole("radiogroup", { name: "Spracherkennungsmodus" })).toBeInTheDocument();
    expect(screen.getByRole("radio", { name: "Anbieter-API (Server)" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Mikrofon erlauben" })).toBeInTheDocument();
  });
});

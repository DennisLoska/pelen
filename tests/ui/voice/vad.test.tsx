import { fireEvent, render, screen, waitFor } from "@solidjs/testing-library";
import { userEvent } from "@testing-library/user-event";
import { createRoot } from "solid-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { axe } from "vitest-axe";
import { scriptedReply, scriptedTransport } from "../../../src/chat/index.js";
import { ChatComposer } from "../../../src/ui/chat/chat-composer.js";
import { ChatPanel } from "../../../src/ui/chat/chat-panel.js";
import {
  ChatSettingsProvider,
  createChatSettings,
} from "../../../src/ui/chat/chat-settings.js";
import { createPelenChat } from "../../../src/ui/chat/create-pelen-chat.js";
import {
  createVoiceController,
  type VadMicrophoneEvents,
} from "../../../src/ui/voice/create-voice-controller.js";
import { FloatingVadButton } from "../../../src/ui/voice/floating-vad-button.js";
import type { LocalWebGpuEngine } from "../../../src/ui/voice/local-webgpu-engine.js";
import {
  VAD_FRAME_MS,
  computePcmRms,
  createVoiceActivityDetector,
  encodePcmToWavBlob,
  pcmLevelToLoudness,
} from "../../../src/ui/voice/vad.js";
import {
  DEFAULT_VAD_SHORTCUT,
  formatVadShortcut,
  matchesVadShortcut,
  parseVadShortcut,
  vadShortcutFromEvent,
} from "../../../src/ui/voice/vad-shortcut.js";
import { VadSettings } from "../../../src/ui/voice/vad-settings.js";

function makeTone(sampleRate: number, ms: number, amplitude: number): Float32Array {
  const length = Math.round((sampleRate * ms) / 1000);
  const out = new Float32Array(length);
  for (let i = 0; i < length; i += 1) {
    out[i] = amplitude * Math.sin((2 * Math.PI * 440 * i) / sampleRate);
  }
  return out;
}

function makeSilence(sampleRate: number, ms: number): Float32Array {
  return new Float32Array(Math.round((sampleRate * ms) / 1000));
}

function makeMockLocalEngine(text = "hello from local"): LocalWebGpuEngine {
  return {
    getModel: () => ({ id: "parakeet-tdt-0.6b-v2-fp16" } as ReturnType<LocalWebGpuEngine["getModel"]>),
    getLoadedModelId: () => "parakeet-tdt-0.6b-v2-fp16",
    getActiveExecutionProvider: () => "webgpu",
    setModel: vi.fn(),
    detectRuntime: vi.fn(async () => ({
      webgpuSupported: true,
      webgpuAdapterAvailable: true,
      wasmSupported: true,
      executionProvider: "webgpu" as const,
      statusMessage: "WebGPU ready",
    })),
    downloadModel: vi.fn(async () => undefined),
    transcribe: vi.fn(async () => ({ text })),
    unload: vi.fn(async () => undefined),
    dispose: vi.fn(async () => undefined),
  };
}

beforeEach(() => {
  localStorage.clear();
});

afterEach(() => {
  localStorage.clear();
  vi.restoreAllMocks();
});

describe("createVoiceActivityDetector & PCM helpers", () => {
  it("detects speech-start and emits an utterance after hangover silence", () => {
    const sampleRate = 16_000;
    const vad = createVoiceActivityDetector({ sampleRate, sensitivity: 0.5 });

    expect(vad.phase).toBe("silence");
    expect(vad.push(makeSilence(sampleRate, 400))).toEqual([]);

    const startEvents = vad.push(makeTone(sampleRate, 300, 0.25));
    expect(startEvents.some((event) => event.type === "speech-start")).toBe(true);
    expect(vad.phase).toBe("speech");

    const endEvents = vad.push(makeSilence(sampleRate, 900));
    const utterance = endEvents.find((event) => event.type === "utterance");
    expect(utterance).toBeDefined();
    if (utterance?.type === "utterance") {
      expect(utterance.reason).toBe("silence");
      expect(utterance.samples.length).toBeGreaterThan((sampleRate * 300) / 1000);
    }
    expect(vad.phase).toBe("silence");
  });

  it("splits long continuous speech at VAD_MAX_UTTERANCE_MS", () => {
    const sampleRate = 16_000;
    const vad = createVoiceActivityDetector({ sampleRate, sensitivity: 0.5 });

    vad.push(makeSilence(sampleRate, 200));
    const events: ReturnType<typeof vad.push> = [];
    // Simulate continuous speech with brief natural pauses (shorter than hangover) for ~9.6s.
    for (let i = 0; i < 20; i += 1) {
      events.push(...vad.push(makeTone(sampleRate, 400, 0.2)));
      events.push(...vad.push(makeSilence(sampleRate, 80)));
    }
    const utterance = events.find((event) => event.type === "utterance");
    expect(utterance).toBeDefined();
    if (utterance?.type === "utterance") {
      expect(utterance.reason).toBe("max-length");
    }
  });

  it("validates sampleRate and supports reset() and setSensitivity()", () => {
    expect(() => createVoiceActivityDetector({ sampleRate: 0 })).toThrow(RangeError);
    const vad = createVoiceActivityDetector({ sampleRate: 16_000, sensitivity: 0.2 });
    const lowThresh = vad.threshold;
    vad.setSensitivity(0.9);
    expect(vad.threshold).toBeLessThan(lowThresh);
    vad.push(makeTone(16_000, VAD_FRAME_MS * 10, 0.2));
    vad.reset();
    expect(vad.phase).toBe("silence");
    expect(vad.level).toBe(0);
  });

  it("computes RMS, loudness, and valid RIFF/WAVE header in encodePcmToWavBlob", async () => {
    expect(computePcmRms(new Float32Array(0))).toBe(0);
    expect(computePcmRms(new Float32Array([0.5, -0.5]))).toBeCloseTo(0.5, 5);
    expect(pcmLevelToLoudness(0)).toBe(0);
    expect(pcmLevelToLoudness(0.1)).toBeGreaterThan(0.5);

    const wav = encodePcmToWavBlob(new Float32Array([0, 0.5, -0.5, 1.5, -1.5]), 16_000);
    expect(wav.type).toBe("audio/wav");
    expect(wav.size).toBe(44 + 10);
    const bytes = new Uint8Array(await wav.arrayBuffer());
    const riff = String.fromCharCode(bytes[0]!, bytes[1]!, bytes[2]!, bytes[3]!);
    const wave = String.fromCharCode(bytes[8]!, bytes[9]!, bytes[10]!, bytes[11]!);
    expect(riff).toBe("RIFF");
    expect(wave).toBe("WAVE");
  });
});

describe("VAD keyboard shortcut helpers", () => {
  it("parses, formats, and captures shortcuts cleanly", () => {
    expect(parseVadShortcut("")).toBeNull();
    expect(parseVadShortcut("Alt")).toBeNull();
    const parsed = parseVadShortcut("ctrl+shift+v");
    expect(parsed).toEqual({ ctrl: true, alt: false, shift: true, meta: false, key: "v" });
    expect(formatVadShortcut(parsed!)).toBe("Ctrl+Shift+V");

    expect(
      vadShortcutFromEvent({
        key: "√",
        code: "KeyV",
        ctrlKey: false,
        altKey: true,
        shiftKey: false,
        metaKey: false,
      }),
    ).toBe("Alt+V");
    expect(
      vadShortcutFromEvent({
        key: "Alt",
        code: "AltLeft",
        ctrlKey: false,
        altKey: true,
        shiftKey: false,
        metaKey: false,
      }),
    ).toBeNull();
  });

  it("matches modifier shortcuts everywhere and ignores unmodified shortcuts in inputs", () => {
    const input = document.createElement("input");
    expect(
      matchesVadShortcut(
        {
          key: "v",
          code: "KeyV",
          ctrlKey: false,
          altKey: true,
          shiftKey: false,
          metaKey: false,
          repeat: false,
          isComposing: false,
          target: input,
        },
        DEFAULT_VAD_SHORTCUT,
      ),
    ).toBe(true);

    expect(
      matchesVadShortcut(
        {
          key: "v",
          code: "KeyV",
          ctrlKey: false,
          altKey: false,
          shiftKey: false,
          metaKey: false,
          repeat: false,
          isComposing: false,
          target: input,
        },
        "V",
      ),
    ).toBe(false);

    expect(
      matchesVadShortcut(
        {
          key: "v",
          code: "KeyV",
          ctrlKey: false,
          altKey: false,
          shiftKey: false,
          metaKey: false,
          repeat: false,
          isComposing: false,
          target: document.body,
        },
        "V",
      ),
    ).toBe(true);
  });
});

describe("createVoiceController continuous VAD", () => {
  it("transcribes utterances in local mode using Float32Array PCM", async () => {
    const localEngine = makeMockLocalEngine("turn on the lights");
    const transcripts: Array<{ text: string; mode: string }> = [];
    let micEvents: VadMicrophoneEvents | undefined;
    const closeMic = vi.fn();

    let dispose!: () => void;
    let controller!: ReturnType<typeof createVoiceController>;
    createRoot((d) => {
      dispose = d;
      controller = createVoiceController({
        defaultMode: "local",
        persistMode: false,
        localEngine,
        openVadMicrophone: async (events) => {
          micEvents = events;
          return { sampleRate: 16_000, close: closeMic };
        },
        onTranscript: (text, mode) => transcripts.push({ text, mode }),
      });
    });

    await controller.startVad();
    expect(controller.vadActive()).toBe(true);
    expect(controller.vadState()).toBe("listening");

    micEvents!.onSamples(makeSilence(16_000, 300));
    micEvents!.onSamples(makeTone(16_000, 300, 0.25));
    expect(controller.vadState()).toBe("speech");

    micEvents!.onSamples(makeSilence(16_000, 900));
    await waitFor(() => {
      expect(transcripts).toEqual([{ text: "turn on the lights", mode: "local" }]);
    });
    expect(localEngine.transcribe).toHaveBeenCalledTimes(1);
    expect(controller.vadState()).toBe("listening");

    controller.stopVad();
    expect(closeMic).toHaveBeenCalledTimes(1);
    expect(controller.vadActive()).toBe(false);
    expect(controller.vadState()).toBe("off");
    dispose();
  });

  it("transcribes utterances in provider mode by encoding WAV blobs", async () => {
    const transcribeAudio = vi.fn(async (blob: Blob) => {
      expect(blob.type).toBe("audio/wav");
      expect(blob.size).toBeGreaterThan(44);
      return { text: "server transcript" };
    });
    const transcripts: string[] = [];
    let micEvents: VadMicrophoneEvents | undefined;

    let dispose!: () => void;
    let controller!: ReturnType<typeof createVoiceController>;
    createRoot((d) => {
      dispose = d;
      controller = createVoiceController({
        defaultMode: "provider",
        persistMode: false,
        transcribeAudio,
        openVadMicrophone: async (events) => {
          micEvents = events;
          return { sampleRate: 16_000, close: vi.fn() };
        },
        onVadTranscript: (text) => transcripts.push(text),
      });
    });

    await controller.toggleVad();
    expect(controller.vadState()).toBe("listening");
    micEvents!.onSamples(makeSilence(16_000, 300));
    micEvents!.onSamples(makeTone(16_000, 300, 0.25));
    micEvents!.onSamples(makeSilence(16_000, 900));

    await waitFor(() => {
      expect(transcripts).toEqual(["server transcript"]);
    });
    expect(transcribeAudio).toHaveBeenCalledTimes(1);

    await controller.toggleVad();
    expect(controller.vadState()).toBe("off");
    dispose();
  });
});

describe("FloatingVadButton, ChatComposer, ChatPanel, and VadSettings", () => {
  it("hides FloatingVadButton when VAD is disabled, shows at bottom-left or above-chat when enabled, and keeps keyboard shortcut active when visually hidden", async () => {
    const onToggle = vi.fn();
    const settings = createChatSettings({
      persist: false,
      defaults: { sttEnabled: true, vadEnabled: false, showFloatingVadButton: true },
    });

    const { container } = render(() => (
      <ChatSettingsProvider settings={settings}>
        <FloatingVadButton state="off" onToggle={onToggle} />
      </ChatSettingsProvider>
    ));

    expect(screen.queryByRole("button", { name: /voice activity detection/i })).toBeNull();

    // Shortcut does nothing while VAD feature is disabled.
    fireEvent.keyDown(window, { key: "v", code: "KeyV", altKey: true });
    expect(onToggle).not.toHaveBeenCalled();

    // Enable VAD -> floating button appears in bottom-left by default.
    settings.setVadEnabled(true);
    const button = await screen.findByRole("button", { name: /start voice activity detection/i });
    expect(button.getAttribute("data-vad-position")).toBe("bottom-left");
    expect(button.className).toContain("left-4");
    expect(button.className).toContain("md:left-[calc(1rem+var(--pelen-sidebar-inset,0px))]");
    expect(await axe(container)).toHaveNoViolations();

    // Switch placement to above-chat.
    settings.setFloatingVadPosition("above-chat");
    expect(button.getAttribute("data-vad-position")).toBe("above-chat");
    expect(button.className).toContain("right-4");
    expect(button.className).toContain("md:right-[calc(1rem+var(--pelen-chat-inset,0px))]");

    // Hide the floating button visually -> button disappears, but Alt+V still triggers onToggle!
    settings.setShowFloatingVadButton(false);
    expect(screen.queryByRole("button", { name: /voice activity detection/i })).toBeNull();
    fireEvent.keyDown(window, { key: "v", code: "KeyV", altKey: true });
    expect(onToggle).toHaveBeenCalledTimes(1);

    // Disable STT -> shortcut no longer triggers.
    settings.setSttEnabled(false);
    fireEvent.keyDown(window, { key: "v", code: "KeyV", altKey: true });
    expect(onToggle).toHaveBeenCalledTimes(1);
  });

  it("renders VAD button next to mic button in ChatComposer and gates it by ChatSettings in ChatPanel", () => {
    const onVadToggle = vi.fn();
    const settings = createChatSettings({
      persist: false,
      defaults: { sttEnabled: true, vadEnabled: false },
    });
    const chat = createPelenChat({
      transport: scriptedTransport({
        speed: 0,
        script: (req) => scriptedReply(`Echo: ${req.message.content}`),
      }),
    });

    render(() => (
      <ChatSettingsProvider settings={settings}>
        <ChatPanel
          chat={chat}
          composer={{
            voice: {
              state: "idle",
              onToggle: vi.fn(),
              vad: { state: "off", onToggle: onVadToggle },
            },
          }}
        />
      </ChatSettingsProvider>
    ));

    expect(screen.getByRole("button", { name: /start voice input/i })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /voice activity detection/i })).toBeNull();

    settings.setVadEnabled(true);
    const vadBtn = screen.getByRole("button", { name: /start voice activity detection/i });
    fireEvent.click(vadBtn);
    expect(onVadToggle).toHaveBeenCalledTimes(1);
  });

  it("renders standalone ChatComposer VAD states cleanly", () => {
    render(() => (
      <ChatComposer
        onSend={vi.fn()}
        voice={{
          state: "idle",
          onToggle: vi.fn(),
          vad: { state: "speech", onToggle: vi.fn() },
        }}
      />
    ));
    const btn = screen.getByRole("button", { name: /speech detected/i });
    expect(btn.getAttribute("data-vad-state")).toBe("speech");
    expect(btn.getAttribute("aria-pressed")).toBe("true");
  });

  it("shows VAD toggles, placement selector, and keyboard shortcut capture in VadSettings", async () => {
    const user = userEvent.setup();
    const settings = createChatSettings({
      persist: false,
      defaults: { sttEnabled: true, vadEnabled: false, showFloatingVadButton: true },
    });

    render(() => (
      <ChatSettingsProvider settings={settings}>
        <VadSettings />
      </ChatSettingsProvider>
    ));

    const vadSwitch = screen.getByRole("switch", { name: /voice activity detection/i });
    expect(vadSwitch).not.toBeChecked();
    expect(screen.queryByRole("switch", { name: /floating vad button/i })).toBeNull();

    await user.click(vadSwitch);
    expect(settings.vadEnabled()).toBe(true);

    const floatingSwitch = await screen.findByRole("switch", { name: /floating vad button/i });
    expect(floatingSwitch).toBeChecked();
    expect(screen.getByText("Alt+V")).toBeInTheDocument();

    // Capture a custom shortcut.
    await user.click(screen.getByRole("button", { name: /^change$/i }));
    expect(screen.getByText(/press keys/i)).toBeInTheDocument();
    fireEvent.keyDown(window, { key: "k", code: "KeyK", ctrlKey: true, shiftKey: true });
    expect(settings.vadShortcut()).toBe("Ctrl+Shift+K");
    expect(screen.getByText("Ctrl+Shift+K")).toBeInTheDocument();

    // Hide floating button via toggle.
    await user.click(floatingSwitch);
    expect(settings.showFloatingVadButton()).toBe(false);
  });

  it("shows the chosen VAD fields in order, and the details only while they matter", async () => {
    const user = userEvent.setup();
    const settings = createChatSettings({ persist: false });
    const { container } = render(() => <VadSettings settings={settings} fields={["shortcut", "position", "enabled"]} />);
    expect(screen.getByRole("group", { name: "Voice Activity Detection (VAD)" })).toBeInTheDocument();
    expect(screen.queryByText("Keyboard shortcut")).toBeNull();

    await user.click(screen.getByRole("switch", { name: "Voice activity detection" }));
    const text = container.textContent ?? "";
    expect(text.indexOf("Keyboard shortcut")).toBeLessThan(text.indexOf("Floating button placement"));
    expect(text.indexOf("Floating button placement")).toBeLessThan(text.indexOf("Voice activity detection"));
    expect(screen.queryByRole("switch", { name: /floating vad button/i })).toBeNull();
    expect(await axe(container)).toHaveNoViolations();

    await user.click(screen.getByRole("combobox", { name: "Floating button placement" }));
    await user.click(await screen.findByRole("option", { name: "Above chat button" }));
    expect(settings.floatingVadPosition()).toBe("above-chat");
    settings.setShowFloatingVadButton(false);
    expect(screen.queryByText("Floating button placement")).toBeNull();
  });

  it("disables and resets the shortcut, and leaves the recording with Escape", async () => {
    const user = userEvent.setup();
    const settings = createChatSettings({ persist: false, defaults: { vadEnabled: true } });
    render(() => <VadSettings settings={settings} fields={["shortcut"]} />);
    await user.click(screen.getByRole("button", { name: "Change" }));
    fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.getByText("Alt+V")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Disable" }));
    expect(settings.vadShortcut()).toBe("");
    expect(screen.getByText("Disabled")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Reset" }));
    expect(settings.vadShortcut()).toBe(DEFAULT_VAD_SHORTCUT);
  });
});

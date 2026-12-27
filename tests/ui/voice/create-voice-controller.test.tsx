import { createRoot, createSignal } from "solid-js";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { BrowserSpeechRecognizer } from "../../../src/ui/voice/browser-speech.js";
import {
  DEFAULT_VOICE_MODE_STORAGE_KEY,
  createVoiceController,
} from "../../../src/ui/voice/create-voice-controller.js";
import type { LocalWebGpuEngine } from "../../../src/ui/voice/local-webgpu-engine.js";

function installFakeMediaRecorder() {
  const originalMediaDevices = Object.getOwnPropertyDescriptor(navigator, "mediaDevices");
  const originalMediaRecorder = globalThis.MediaRecorder;
  const originalAudioContext = globalThis.AudioContext;

  const trackStop = vi.fn();
  class FakeMediaRecorder {
    state: RecordingState = "inactive";
    ondataavailable: ((ev: { data: Blob }) => void) | null = null;
    onstop: (() => void) | null = null;
    onerror: ((ev: Event) => void) | null = null;
    start(): void {
      this.state = "recording";
    }
    stop(): void {
      this.state = "inactive";
      this.ondataavailable?.({ data: new Blob(["audio-bytes"], { type: "audio/webm" }) });
      this.onstop?.();
    }
  }

  Object.defineProperty(navigator, "mediaDevices", {
    configurable: true,
    value: {
      getUserMedia: vi.fn().mockResolvedValue({ getTracks: () => [{ stop: trackStop }] }),
    },
  });
  (globalThis as unknown as { MediaRecorder: unknown }).MediaRecorder = FakeMediaRecorder;
  (globalThis as unknown as { AudioContext: unknown }).AudioContext = undefined;

  return () => {
    if (originalMediaDevices) {
      Object.defineProperty(navigator, "mediaDevices", originalMediaDevices);
    } else {
      delete (navigator as { mediaDevices?: unknown }).mediaDevices;
    }
    (globalThis as unknown as { MediaRecorder: unknown }).MediaRecorder = originalMediaRecorder;
    (globalThis as unknown as { AudioContext: unknown }).AudioContext = originalAudioContext;
  };
}

function makeFakeBrowserSpeech(supported: boolean): BrowserSpeechRecognizer {
  const [state, setState] = createSignal<"idle" | "recording" | "transcribing">("idle");
  const [elapsedMs, setElapsedMs] = createSignal(0);
  const [levels, setLevels] = createSignal<readonly number[]>([]);
  const [transcript, setTranscript] = createSignal("");
  const [interimTranscript] = createSignal("");
  const [error] = createSignal<string | null>(null);
  const [language, setLanguage] = createSignal("en-US");
  const [processLocally, setProcessLocally] = createSignal(false);

  const start = async () => {
    setState("recording");
    setElapsedMs(100);
    setLevels([0.5, 0.8]);
  };
  const stop = async () => {
    setState("idle");
    setElapsedMs(0);
    setLevels([]);
    setTranscript("browser transcript");
    return "browser transcript";
  };
  const cancel = () => {
    setState("idle");
    setElapsedMs(0);
    setLevels([]);
  };
  const toggle = async () => {
    if (state() === "recording") await stop();
    else await start();
  };

  return {
    support: {
      supported,
      engine: supported ? "standard" : "none",
      browser: supported ? "chrome" : "firefox",
      ...(supported ? {} : { reason: "unsupported_browser" as const }),
      message: supported ? "Available." : "Firefox does not enable Web Speech.",
      onDevice: { supported: false, canInstall: false, processLocallySupported: false },
    },
    state,
    elapsedMs,
    levels,
    transcript,
    interimTranscript,
    error,
    language,
    setLanguage,
    processLocally,
    setProcessLocally,
    start,
    stop,
    cancel,
    toggle,
    composerVoice: () => ({
      state: state(),
      elapsedMs: elapsedMs(),
      levels: levels(),
      onToggle: () => void toggle(),
      onCancel: () => cancel(),
    }),
  };
}

function makeFakeLocalEngine(): LocalWebGpuEngine {
  return {
    detectRuntime: vi.fn().mockResolvedValue({
      webgpuSupported: true,
      webgpuAdapterAvailable: true,
      wasmSupported: true,
      executionProvider: "webgpu",
      statusMessage: "WebGPU ready",
    }),
    getModel: vi.fn(),
    setModel: vi.fn(),
    getLoadedModelId: () => null,
    getActiveExecutionProvider: () => null,
    downloadModel: vi.fn().mockResolvedValue(undefined),
    transcribe: vi.fn().mockResolvedValue({ text: "local webgpu text", language: "en" }),
    unload: vi.fn().mockResolvedValue(undefined),
    dispose: vi.fn().mockResolvedValue(undefined),
  } as unknown as LocalWebGpuEngine;
}

afterEach(() => {
  localStorage.clear();
  vi.restoreAllMocks();
});

describe("createVoiceController", () => {
  it("persists preferred mode in localStorage and falls back with a clear notice when browser mode is unsupported", () => {
    localStorage.setItem(DEFAULT_VOICE_MODE_STORAGE_KEY, "browser");

    createRoot((dispose) => {
      const controller = createVoiceController({
        createBrowserSpeech: () => makeFakeBrowserSpeech(false),
        transcribeAudio: async () => ({ text: "provider text" }),
        localEngine: makeFakeLocalEngine(),
      });

      expect(controller.requestedMode()).toBe("browser");
      expect(controller.mode()).toBe("provider");
      expect(controller.fallbackReason()).toContain("Firefox");
      expect(controller.fallbackReason()).toContain("Provider API");
      expect(controller.modeSupport().browser.supported).toBe(false);
      expect(controller.modeSupport().provider.supported).toBe(true);
      expect(controller.modeSupport().local.supported).toBe(true);

      controller.setMode("local");
      expect(localStorage.getItem(DEFAULT_VOICE_MODE_STORAGE_KEY)).toBe("local");
      expect(controller.mode()).toBe("local");
      expect(controller.fallbackReason()).toBeNull();
      dispose();
    });
  });

  it("handles blocked localStorage gracefully without throwing", () => {
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new DOMException("Blocked", "SecurityError");
    });
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("Blocked", "SecurityError");
    });

    createRoot((dispose) => {
      const controller = createVoiceController({
        defaultMode: "provider",
        createBrowserSpeech: () => makeFakeBrowserSpeech(true),
        transcribeAudio: async () => ({ text: "ok" }),
      });
      expect(controller.mode()).toBe("provider");
      expect(() => controller.setMode("browser")).not.toThrow();
      expect(controller.mode()).toBe("browser");
      dispose();
    });
  });

  it("drives browser, provider, and local modes through the unified composerVoice() contract", async () => {
    const restoreMedia = installFakeMediaRecorder();
    try {
      await new Promise<void>((resolve, reject) => {
        createRoot((dispose) => {
          void (async () => {
            try {
              const onTranscript = vi.fn();
              const transcribeAudio = vi.fn(async (blob: Blob) => {
                expect(blob.size).toBeGreaterThan(0);
                return { text: "from provider" };
              });
              const localEngine = makeFakeLocalEngine();

              const controller = createVoiceController({
                defaultMode: "browser",
                createBrowserSpeech: () => makeFakeBrowserSpeech(true),
                transcribeAudio,
                localEngine,
                onTranscript,
              });

              // Option 1: Browser Web Speech
              await controller.start();
              expect(controller.state()).toBe("recording");
              expect(controller.composerVoice().state).toBe("recording");
              expect(controller.levels().length).toBeGreaterThan(0);
              expect(await controller.stop()).toBe("browser transcript");
              expect(controller.transcript()).toBe("browser transcript");

              // Option 2: Provider API
              controller.setMode("provider");
              await controller.toggle();
              expect(controller.state()).toBe("recording");
              expect(await controller.stop()).toBe("from provider");
              expect(transcribeAudio).toHaveBeenCalledTimes(1);
              expect(controller.transcript()).toBe("from provider");
              expect(onTranscript).toHaveBeenCalledWith("from provider", "provider");

              // Option 3: Local WebGPU
              controller.setMode("local");
              await controller.start();
              expect(controller.state()).toBe("recording");
              expect(await controller.stop()).toBe("local webgpu text");
              expect(localEngine.transcribe).toHaveBeenCalledTimes(1);
              expect(controller.transcript()).toBe("local webgpu text");
              expect(onTranscript).toHaveBeenCalledWith("local webgpu text", "local");

              dispose();
              resolve();
            } catch (err) {
              dispose();
              reject(err);
            }
          })();
        });
      });
    } finally {
      restoreMedia();
    }
  });

  it("cancels active recording on setMode() and aborts in-flight transcription on cancel()", async () => {
    const restoreMedia = installFakeMediaRecorder();
    try {
      await new Promise<void>((resolve, reject) => {
        createRoot((dispose) => {
          void (async () => {
            try {
              let capturedSignal: AbortSignal | undefined;
              let resolveTranscribe: ((value: { text: string }) => void) | undefined;
              const transcribeAudio = vi.fn(
                async (_blob: Blob, ctx: { signal: AbortSignal }) => {
                  capturedSignal = ctx.signal;
                  return await new Promise<{ text: string }>((res) => {
                    resolveTranscribe = res;
                  });
                },
              );

              const controller = createVoiceController({
                defaultMode: "provider",
                createBrowserSpeech: () => makeFakeBrowserSpeech(true),
                transcribeAudio,
              });

              await controller.start();
              const pendingStop = controller.stop();
              await Promise.resolve();
              expect(capturedSignal?.aborted).toBe(false);

              controller.cancel();
              expect(capturedSignal?.aborted).toBe(true);
              expect(controller.state()).toBe("idle");

              resolveTranscribe?.({ text: "stale transcript" });
              expect(await pendingStop).toBeNull();
              expect(controller.transcript()).toBe("");

              // Mode switch mid-recording cancels cleanly
              await controller.start();
              expect(controller.state()).toBe("recording");
              controller.setMode("browser");
              expect(controller.state()).toBe("idle");
              expect(controller.mode()).toBe("browser");

              dispose();
              resolve();
            } catch (err) {
              dispose();
              reject(err);
            }
          })();
        });
      });
    } finally {
      restoreMedia();
    }
  });

  it("reports error via error() when no voice mode is supported", async () => {
    await new Promise<void>((resolve, reject) => {
      createRoot((dispose) => {
        void (async () => {
          try {
            const onError = vi.fn();
            const controller = createVoiceController({
              defaultMode: "browser",
              createBrowserSpeech: () => makeFakeBrowserSpeech(false),
              localEngine: {
                ...makeFakeLocalEngine(),
                detectRuntime: async () => ({
                  webgpuSupported: false,
                  webgpuAdapterAvailable: false,
                  wasmSupported: false,
                  executionProvider: "none",
                  statusMessage: "Neither WebGPU nor WASM available.",
                }),
              } as LocalWebGpuEngine,
              onError,
            });
            await controller.refreshLocalRuntime();
            expect(controller.modeSupport().local.supported).toBe(false);
            await controller.start();
            expect(controller.error()).toContain("Firefox");
            expect(onError).toHaveBeenCalledTimes(1);
            dispose();
            resolve();
          } catch (err) {
            dispose();
            reject(err);
          }
        })();
      });
    });
  });

  it("deduplicates concurrent stop(), protects new sessions from stale stop(), and guards pending getUserMedia on setMode()", async () => {
    const restoreMedia = installFakeMediaRecorder();
    try {
      await new Promise<void>((resolve, reject) => {
        createRoot((dispose) => {
          void (async () => {
            try {
              let resolveTranscribe: ((v: { text: string }) => void) | undefined;
              const transcribeAudio = vi.fn(
                () =>
                  new Promise<{ text: string }>((res) => {
                    resolveTranscribe = res;
                  }),
              );
              const controller = createVoiceController({
                defaultMode: "provider",
                createBrowserSpeech: () => makeFakeBrowserSpeech(true),
                transcribeAudio,
              });

              await controller.start();
              const stop1 = controller.stop();
              const stop2 = controller.stop();
              expect(stop2).toBe(stop1);

              // Cancel first in-flight stop and start a second session before the first promise settles.
              controller.cancel();
              await controller.start();
              expect(controller.state()).toBe("recording");
              resolveTranscribe?.({ text: "stale" });
              expect(await stop1).toBeNull();
              expect(controller.state()).toBe("recording");
              controller.cancel();

              // Pending getUserMedia during start() is cancelled when setMode() runs.
              const lateTrackStop = vi.fn();
              let resolveMic: ((s: MediaStream) => void) | undefined;
              Object.defineProperty(navigator, "mediaDevices", {
                configurable: true,
                value: {
                  getUserMedia: () =>
                    new Promise<MediaStream>((res) => {
                      resolveMic = res;
                    }),
                },
              });
              const pendingStart = controller.start();
              controller.setMode("browser");
              resolveMic?.({ getTracks: () => [{ stop: lateTrackStop }] } as unknown as MediaStream);
              await pendingStart;
              expect(lateTrackStop).toHaveBeenCalledTimes(1);
              expect(controller.state()).toBe("idle");
              expect(controller.mode()).toBe("browser");

              dispose();
              resolve();
            } catch (err) {
              dispose();
              reject(err);
            }
          })();
        });
      });
    } finally {
      restoreMedia();
    }
  });

  it("auto-wires Provider API transcription via apiBase/transcribeUrl and tracks processLocally and localModelId", async () => {
    const restoreMedia = installFakeMediaRecorder();
    try {
      await new Promise<void>((resolve, reject) => {
        createRoot((dispose) => {
          void (async () => {
            try {
              const fetchMock = vi.fn().mockResolvedValue(
                Response.json({
                  text: "from pelen server",
                  route: { provider: "openai", model: "gpt-4o-mini-transcribe" },
                  language: "en",
                }),
              );
              const localEngine = makeFakeLocalEngine();
              const controller = createVoiceController({
                defaultMode: "provider",
                apiBase: "/api",
                fetch: fetchMock,
                createBrowserSpeech: () => makeFakeBrowserSpeech(true),
                localEngine,
              });

              expect(controller.modeSupport().provider.supported).toBe(true);
              expect(controller.composerVoice().modeLabel).toBe("Provider");

              await controller.start();
              expect(await controller.stop()).toBe("from pelen server");
              expect(fetchMock).toHaveBeenCalledWith(
                "/api/chat/transcribe",
                expect.objectContaining({ method: "POST" }),
              );

              controller.setProcessLocally(true);
              expect(controller.processLocally()).toBe(true);

              controller.setLocalModelId("whisper-base-int8");
              expect(localEngine.setModel).toHaveBeenCalledWith("whisper-base-int8");
              expect(controller.localModelId()).toBe("whisper-base-int8");

              dispose();
              resolve();
            } catch (err) {
              dispose();
              reject(err);
            }
          })();
        });
      });
    } finally {
      restoreMedia();
    }
  });
});

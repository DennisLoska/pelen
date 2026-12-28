import { createRoot } from "solid-js";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createAudioLevelMeter } from "../../../src/ui/voice/audio-levels.js";
import {
  checkMicrophonePermission,
  checkOnDeviceSpeechAvailability,
  createBrowserSpeechRecognizer,
  defaultSpeechLanguage,
  detectBrowserSpeechSupport,
  installOnDeviceSpeechPack,
  requestMicrophonePermission,
  type BrowserSpeechEnv,
  type SpeechRecognitionConstructorLike,
  type SpeechRecognitionErrorEventLike,
  type SpeechRecognitionInstanceLike,
  type SpeechRecognitionResultEventLike,
} from "../../../src/ui/voice/browser-speech.js";

function makeFakeSpeechRecognitionClass(options?: {
  available?: (o: { langs: string[]; processLocally?: boolean; quality?: string }) => Promise<string>;
  install?: (o: { langs: string[]; processLocally?: boolean; quality?: string }) => Promise<boolean | string>;
  withProcessLocallyProto?: boolean;
  onStart?: (instance: SpeechRecognitionInstanceLike) => void;
  onStop?: (instance: SpeechRecognitionInstanceLike) => void;
  onAbort?: (instance: SpeechRecognitionInstanceLike) => void;
  startError?: Error;
}) {
  const instances: FakeSpeechRecognition[] = [];

  class FakeSpeechRecognition implements SpeechRecognitionInstanceLike {
    lang = "";
    continuous = false;
    interimResults = false;
    maxAlternatives = 1;
    processLocally?: boolean;
    onresult: ((event: SpeechRecognitionResultEventLike) => void) | null = null;
    onerror: ((event: SpeechRecognitionErrorEventLike) => void) | null = null;
    onend: (() => void) | null = null;
    onstart?: (() => void) | null = null;

    constructor() {
      instances.push(this);
    }

    start(): void {
      if (options?.startError) {
        throw options.startError;
      }
      options?.onStart?.(this);
    }

    stop(): void {
      options?.onStop?.(this);
    }

    abort(): void {
      options?.onAbort?.(this);
    }
  }

  if (options?.withProcessLocallyProto) {
    Object.defineProperty(FakeSpeechRecognition.prototype, "processLocally", {
      writable: true,
      configurable: true,
      value: false,
    });
  }
  const ctor = FakeSpeechRecognition as unknown as SpeechRecognitionConstructorLike;
  if (options?.available) {
    ctor.available = options.available;
  }
  if (options?.install) {
    ctor.install = options.install;
  }
  return { ctor, instances };
}

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("detectBrowserSpeechSupport", () => {
  it("detects Chrome with standard SpeechRecognition and on-device SODA support", () => {
    const { ctor } = makeFakeSpeechRecognitionClass({
      available: async () => "available",
      install: async () => true,
      withProcessLocallyProto: true,
    });
    const support = detectBrowserSpeechSupport({
      globalScope: { SpeechRecognition: ctor, isSecureContext: true },
      navigator: { userAgent: "Mozilla/5.0 Chrome/139.0.0.0 Safari/537.36", language: "en-US" },
    });

    expect(support.supported).toBe(true);
    expect(support.engine).toBe("standard");
    expect(support.browser).toBe("chrome");
    expect(support.onDevice).toEqual({
      supported: true,
      canInstall: true,
      processLocallySupported: true,
    });
  });

  it("detects Safari via webkitSpeechRecognition without SODA", () => {
    const { ctor } = makeFakeSpeechRecognitionClass();
    const support = detectBrowserSpeechSupport({
      globalScope: { webkitSpeechRecognition: ctor, isSecureContext: true },
      navigator: {
        userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0) AppleWebKit/605.1.15 Version/17.0 Safari/605.1.15",
      },
    });

    expect(support.supported).toBe(true);
    expect(support.engine).toBe("webkit");
    expect(support.browser).toBe("safari");
    expect(support.onDevice.supported).toBe(false);
    expect(support.onDevice.canInstall).toBe(false);
  });

  it("returns clear unsupported status on Firefox without throwing", () => {
    const support = detectBrowserSpeechSupport({
      globalScope: { isSecureContext: true },
      navigator: { userAgent: "Mozilla/5.0 (X11; Linux x86_64; rv:135.0) Gecko/20100101 Firefox/135.0" },
    });

    expect(support.supported).toBe(false);
    expect(support.engine).toBe("none");
    expect(support.browser).toBe("firefox");
    expect(support.reason).toBe("unsupported_browser");
    expect(support.message.toLowerCase()).toContain("firefox");
  });

  it("detects Edge and flags insecure HTTP contexts", () => {
    const { ctor } = makeFakeSpeechRecognitionClass();
    const insecure = detectBrowserSpeechSupport({
      globalScope: { SpeechRecognition: ctor, isSecureContext: false },
      navigator: { userAgent: "Mozilla/5.0 Chrome/139.0.0.0 Safari/537.36 Edg/139.0.0.0" },
    });

    expect(insecure.supported).toBe(false);
    expect(insecure.browser).toBe("edge");
    expect(insecure.reason).toBe("insecure_context");
  });

  it("disables on-device SODA detection and IPC calls in HeadlessChrome", async () => {
    const available = vi.fn(async () => "available");
    const install = vi.fn(async () => true);
    const { ctor } = makeFakeSpeechRecognitionClass({
      available,
      install,
      withProcessLocallyProto: true,
    });
    const env: BrowserSpeechEnv = {
      globalScope: { SpeechRecognition: ctor, isSecureContext: true },
      navigator: {
        userAgent:
          "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) HeadlessChrome/161.0.8219.4 Safari/537.36",
        language: "en-US",
      },
    };

    const support = detectBrowserSpeechSupport(env);
    expect(support.supported).toBe(true);
    expect(support.onDevice).toEqual({
      supported: false,
      canInstall: false,
      processLocallySupported: false,
    });

    expect(await checkOnDeviceSpeechAvailability({ language: "en-US", env })).toBe("unavailable");
    expect(await installOnDeviceSpeechPack({ language: "en-US", env })).toMatchObject({
      ok: false,
      status: "unavailable",
    });
    expect(available).not.toHaveBeenCalled();
    expect(install).not.toHaveBeenCalled();
  });

  it("defaults language to navigator.language or en-US", () => {
    expect(defaultSpeechLanguage({ navigator: { language: "de-DE" } })).toBe("de-DE");
    expect(defaultSpeechLanguage({ navigator: { language: "   " } })).toBe("en-US");
    expect(defaultSpeechLanguage({ navigator: undefined })).toBe("en-US");
  });
});

describe("on-device SODA helpers and permissions", () => {
  it("normalizes available() states and handles thrown errors gracefully", async () => {
    const { ctor: readyCtor } = makeFakeSpeechRecognitionClass({
      available: async () => "available",
    });
    expect(
      await checkOnDeviceSpeechAvailability({
        language: "de-DE",
        quality: "dictation",
        env: { globalScope: { SpeechRecognition: readyCtor } },
      }),
    ).toBe("available");

    const { ctor: downloadableCtor } = makeFakeSpeechRecognitionClass({
      available: async () => "after-download",
    });
    expect(
      await checkOnDeviceSpeechAvailability({
        env: { globalScope: { SpeechRecognition: downloadableCtor } },
      }),
    ).toBe("downloadable");

    const { ctor: blockedCtor } = makeFakeSpeechRecognitionClass({
      available: async () => {
        throw new Error("Blocked by Permissions-Policy");
      },
    });
    expect(
      await checkOnDeviceSpeechAvailability({
        env: { globalScope: { SpeechRecognition: blockedCtor } },
      }),
    ).toBe("unavailable");

    expect(await checkOnDeviceSpeechAvailability({ env: { globalScope: {} } })).toBe("unavailable");
  });

  it("installs SODA packs and handles unsupported or failing installs without throwing", async () => {
    const installSpy = vi.fn().mockResolvedValue(true);
    const { ctor } = makeFakeSpeechRecognitionClass({ install: installSpy });
    const ok = await installOnDeviceSpeechPack({
      language: "en-US",
      quality: "conversation",
      env: { globalScope: { SpeechRecognition: ctor } },
    });
    expect(ok).toEqual({ ok: true, status: "available" });
    expect(installSpy).toHaveBeenCalledWith({
      langs: ["en-US"],
      processLocally: true,
      quality: "conversation",
    });

    const { ctor: failingCtor } = makeFakeSpeechRecognitionClass({
      install: async () => {
        throw new Error("Disk full");
      },
    });
    const failed = await installOnDeviceSpeechPack({
      env: { globalScope: { SpeechRecognition: failingCtor } },
    });
    expect(failed.ok).toBe(false);
    expect(failed.status).toBe("unavailable");
    expect(failed.message).toContain("Disk full");

    const missing = await installOnDeviceSpeechPack({ env: { globalScope: {} } });
    expect(missing.ok).toBe(false);
    expect(missing.status).toBe("unavailable");
  });

  it("checks and requests microphone permissions safely", async () => {
    const stopTrack = vi.fn();
    const env: BrowserSpeechEnv = {
      navigator: {
        permissions: {
          query: vi.fn().mockResolvedValue({ state: "prompt" }),
        },
        mediaDevices: {
          getUserMedia: vi.fn().mockResolvedValue({
            getTracks: () => [{ stop: stopTrack }],
          } as unknown as MediaStream),
        },
      },
    };

    expect(await checkMicrophonePermission(env)).toBe("prompt");
    const granted = await requestMicrophonePermission(env);
    expect(granted).toEqual({ granted: true, state: "granted" });
    expect(stopTrack).toHaveBeenCalledTimes(1);

    const deniedErr = new Error("Permission denied");
    deniedErr.name = "NotAllowedError";
    const denied = await requestMicrophonePermission({
      navigator: {
        mediaDevices: {
          getUserMedia: vi.fn().mockRejectedValue(deniedErr),
        },
      },
    });
    expect(denied.granted).toBe(false);
    expect(denied.state).toBe("denied");

    expect(
      await checkMicrophonePermission({
        navigator: {
          permissions: {
            query: vi.fn().mockRejectedValue(new TypeError("unsupported")),
          },
        },
      }),
    ).toBe("unknown");
  });
});

describe("createBrowserSpeechRecognizer", () => {
  it("runs Chrome recognition with processLocally, interim/final transcripts, simulated levels, stop, and cleanup", async () => {
    vi.useFakeTimers();
    const { ctor, instances } = makeFakeSpeechRecognitionClass({
      available: async () => "available",
      withProcessLocallyProto: true,
      onStop: (instance) => {
        instance.onend?.();
      },
    });

    await new Promise<void>((resolve, reject) => {
      createRoot((dispose) => {
        void (async () => {
          try {
            const onTranscript = vi.fn();
            const recognizer = createBrowserSpeechRecognizer({
              processLocally: true,
              meterMicrophone: false,
              barCount: 8,
              env: {
                globalScope: { SpeechRecognition: ctor, isSecureContext: true },
                navigator: { userAgent: "Chrome/139.0", language: "en-GB" },
              },
              onTranscript,
            });

            expect(recognizer.language()).toBe("en-GB");
            expect(recognizer.state()).toBe("idle");

            await recognizer.start();
            expect(recognizer.state()).toBe("recording");
            const active = instances[0]!;
            expect(active.lang).toBe("en-GB");
            expect(active.processLocally).toBe(true);

            vi.advanceTimersByTime(350);
            expect(recognizer.elapsedMs()).toBeGreaterThanOrEqual(300);
            expect(recognizer.levels()).toHaveLength(8);
            for (const level of recognizer.levels()) {
              expect(level).toBeGreaterThanOrEqual(0);
              expect(level).toBeLessThanOrEqual(1);
            }

            active.onresult?.({
              resultIndex: 0,
              results: {
                length: 2,
                0: { isFinal: true, length: 1, 0: { transcript: "Hello" } },
                1: { isFinal: false, length: 1, 0: { transcript: "wor" } },
              },
            });

            expect(recognizer.interimTranscript()).toBe("wor");
            expect(recognizer.transcript()).toBe("Hello wor");
            expect(onTranscript).toHaveBeenCalledWith("Hello");

            const finalText = await recognizer.stop();
            expect(finalText).toBe("Hello");
            expect(recognizer.state()).toBe("idle");
            expect(recognizer.levels()).toEqual([]);
            expect(recognizer.elapsedMs()).toBe(0);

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

  it("reports friendly error without throwing on Firefox or recognition errors", async () => {
    const onError = vi.fn();
    createRoot((dispose) => {
      const unsupported = createBrowserSpeechRecognizer({
        env: {
          globalScope: { isSecureContext: true },
          navigator: { userAgent: "Firefox/135.0" },
        },
        onError,
      });
      void unsupported.start();
      expect(unsupported.state()).toBe("idle");
      expect(unsupported.error()?.toLowerCase()).toContain("firefox");
      expect(onError).toHaveBeenCalledTimes(1);
      dispose();
    });

    const { ctor, instances } = makeFakeSpeechRecognitionClass();
    await new Promise<void>((resolve, reject) => {
      createRoot((dispose) => {
        void (async () => {
          try {
            const onErr = vi.fn();
            const recognizer = createBrowserSpeechRecognizer({
              meterMicrophone: false,
              env: {
                globalScope: { SpeechRecognition: ctor, isSecureContext: true },
                navigator: { userAgent: "Chrome/139.0" },
              },
              onError: onErr,
            });
            await recognizer.start();
            instances[0]!.onerror?.({ error: "not-allowed" });
            expect(recognizer.state()).toBe("idle");
            expect(recognizer.error()).toContain("permission");
            expect(onErr).toHaveBeenCalledTimes(1);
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

  it("aborts cleanly on cancel() and Solid onCleanup", async () => {
    const onAbort = vi.fn();
    const { ctor } = makeFakeSpeechRecognitionClass({ onAbort });

    await new Promise<void>((resolve, reject) => {
      createRoot((dispose) => {
        void (async () => {
          try {
            const recognizer = createBrowserSpeechRecognizer({
              meterMicrophone: false,
              env: {
                globalScope: { SpeechRecognition: ctor, isSecureContext: true },
                navigator: { userAgent: "Chrome/139.0" },
              },
            });
            await recognizer.start();
            expect(recognizer.state()).toBe("recording");
            recognizer.cancel();
            expect(onAbort).toHaveBeenCalledTimes(1);
            expect(recognizer.state()).toBe("idle");

            await recognizer.start();
            dispose();
            expect(onAbort).toHaveBeenCalledTimes(2);
            resolve();
          } catch (err) {
            dispose();
            reject(err);
          }
        })();
      });
    });
  });

  it("reports ssr when window is undefined even if globalThis.navigator exists", () => {
    const originalWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
    try {
      Object.defineProperty(globalThis, "window", {
        configurable: true,
        value: undefined,
      });
      const support = detectBrowserSpeechSupport();
      expect(support.supported).toBe(false);
      expect(support.reason).toBe("ssr");
    } finally {
      if (originalWindow) {
        Object.defineProperty(globalThis, "window", originalWindow);
      }
    }
  });

  it("does not duplicate onTranscript on repeated interim events, clears unfinalized interim text on finish, and handles synchronous onend", async () => {
    vi.useFakeTimers();
    const { ctor, instances } = makeFakeSpeechRecognitionClass({
      onStop: (instance) => {
        instance.onend?.();
      },
    });

    await new Promise<void>((resolve, reject) => {
      createRoot((dispose) => {
        void (async () => {
          try {
            const onTranscript = vi.fn();
            const recognizer = createBrowserSpeechRecognizer({
              meterMicrophone: false,
              env: {
                globalScope: { SpeechRecognition: ctor, isSecureContext: true },
                navigator: { userAgent: "Chrome/139.0" },
              },
              onTranscript,
            });
            await recognizer.start();
            const active = instances[0]!;

            active.onresult?.({
              resultIndex: 0,
              results: {
                length: 2,
                0: { isFinal: true, length: 1, 0: { transcript: "Hello" } },
                1: { isFinal: false, length: 1, 0: { transcript: "th" } },
              },
            });
            active.onresult?.({
              resultIndex: 1,
              results: {
                length: 2,
                0: { isFinal: true, length: 1, 0: { transcript: "Hello" } },
                1: { isFinal: false, length: 1, 0: { transcript: "there" } },
              },
            });
            expect(onTranscript).toHaveBeenCalledTimes(1);
            expect(onTranscript).toHaveBeenCalledWith("Hello");

            const finalText = await recognizer.stop();
            expect(finalText).toBe("Hello");
            expect(recognizer.transcript()).toBe("Hello");
            expect(recognizer.interimTranscript()).toBe("");
            expect(vi.getTimerCount()).toBe(0);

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
});

describe("createAudioLevelMeter", () => {
  it("samples AnalyserNode levels, falls back on denial, and stops tracks if stop() races getUserMedia", async () => {
    const originalMediaDevices = Object.getOwnPropertyDescriptor(navigator, "mediaDevices");
    const originalAudioContext = globalThis.AudioContext;
    const originalRaf = globalThis.requestAnimationFrame;
    const originalCaf = globalThis.cancelAnimationFrame;

    const trackStop = vi.fn();
    const closeCtx = vi.fn().mockResolvedValue(undefined);
    let resolveMic: ((s: MediaStream) => void) | undefined;
    const getUserMedia = vi.fn();

    class FakeAudioContext {
      state: AudioContextState = "running";
      close = closeCtx;
      createMediaStreamSource() {
        return { connect: vi.fn(), disconnect: vi.fn() };
      }
      createAnalyser() {
        return {
          fftSize: 256,
          frequencyBinCount: 64,
          getByteFrequencyData(buf: Uint8Array) {
            buf.fill(255);
          },
        };
      }
    }

    try {
      Object.defineProperty(navigator, "mediaDevices", {
        configurable: true,
        value: { getUserMedia },
      });
      (globalThis as unknown as { AudioContext: unknown }).AudioContext = FakeAudioContext;
      globalThis.requestAnimationFrame = () => 42;
      globalThis.cancelAnimationFrame = vi.fn();

      // 1. Live AnalyserNode sampling
      getUserMedia.mockResolvedValueOnce({ getTracks: () => [{ stop: trackStop }] });
      const levelsSeen: Array<readonly number[]> = [];
      const meter = createAudioLevelMeter({
        barCount: 4,
        acquireMic: true,
        onLevels: (lvl) => levelsSeen.push(lvl),
        onElapsedMs: () => {},
      });
      await meter.start();
      // Left-to-right time-series shifts the first live peak into index 0.
      expect(levelsSeen[levelsSeen.length - 1]).toEqual([1, 0, 0, 0]);
      meter.stop();
      expect(trackStop).toHaveBeenCalledTimes(1);
      expect(closeCtx).toHaveBeenCalledTimes(1);

      // 2. Permission denial falls back to simulated waves without throwing
      getUserMedia.mockRejectedValueOnce(new Error("denied"));
      await expect(meter.start()).resolves.toBeUndefined();
      expect(levelsSeen[levelsSeen.length - 1]).toHaveLength(4);
      meter.stop();

      // 3. stop() before getUserMedia resolves stops the late-arriving track immediately
      getUserMedia.mockImplementationOnce(
        () =>
          new Promise<MediaStream>((resolve) => {
            resolveMic = resolve;
          }),
      );
      const pendingStart = meter.start();
      meter.stop();
      const lateStop = vi.fn();
      resolveMic?.({ getTracks: () => [{ stop: lateStop }] } as unknown as MediaStream);
      await pendingStart;
      expect(lateStop).toHaveBeenCalledTimes(1);
    } finally {
      if (originalMediaDevices) {
        Object.defineProperty(navigator, "mediaDevices", originalMediaDevices);
      } else {
        delete (navigator as { mediaDevices?: unknown }).mediaDevices;
      }
      (globalThis as unknown as { AudioContext: unknown }).AudioContext = originalAudioContext;
      globalThis.requestAnimationFrame = originalRaf;
      globalThis.cancelAnimationFrame = originalCaf;
    }
  });
});

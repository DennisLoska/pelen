import { fireEvent, render, screen } from "@solidjs/testing-library";
import { createRoot, createSignal } from "solid-js";
import { axe } from "vitest-axe";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ChatComposer } from "../../src/ui/chat/chat-composer.js";
import { createVoiceRecorder } from "../../src/ui/chat/create-voice-recorder.js";
import {
  createWaveformHistory,
  sampleAnalyserAmplitude,
  sampleSimulatedLevels,
} from "../../src/ui/voice/audio-levels.js";

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("ChatComposer live voice recording waveform", () => {
  it("renders a compact button-free floating recording pill and moves the stop button inline to the composer", async () => {
    const onToggle = vi.fn();
    const onCancel = vi.fn();

    const { container } = render(() => (
      <main>
        <ChatComposer
          onSend={() => {}}
          voice={{
            state: "recording",
            elapsedMs: 14_000,
            levels: [0.2, 0.8, 0.5, 0.9],
            modeLabel: "Local",
            onToggle,
            onCancel,
          }}
        />
      </main>
    ));

    const recordingCard = container.querySelector<HTMLElement>("[data-voice-recording-card]");
    expect(recordingCard).not.toBeNull();
    expect(recordingCard).toHaveClass("w-fit");
    expect(recordingCard).not.toHaveClass("max-w-md");

    // Compact waveform area (~100px max width) with flowing bars
    const waveform = recordingCard!.querySelector<HTMLElement>("[data-voice-waveform]");
    expect(waveform).not.toBeNull();
    expect(waveform!.className).toContain("max-w-[100px]");

    // Elapsed tabular timer kept inside the floating pill
    const timer = screen.getByText("0:14");
    expect(timer).toBeInTheDocument();
    expect(recordingCard!.contains(timer)).toBe(true);
    expect(timer.className.includes("tabular-nums") || timer.closest(".tabular-nums") !== null).toBe(
      true,
    );

    // Pulsing red recording dot inside the floating pill
    expect(recordingCard!.querySelector(".bg-destructive")).not.toBeNull();

    // No mode label ("Local" / "Provider" / "Browser"), no cancel button, and no buttons inside the floating pill
    expect(screen.queryByText("Local")).toBeNull();
    expect(screen.queryByRole("button", { name: /cancel recording/i })).toBeNull();
    expect(recordingCard!.querySelectorAll("button")).toHaveLength(0);

    // Live bar-graph waveform driven by voice.levels
    const bars = [...recordingCard!.querySelectorAll<HTMLElement>("[data-voice-bar]")];
    expect(bars).toHaveLength(4);
    const parseHeight = (el: HTMLElement): number => Number.parseFloat(el.style.height || "0");
    expect(parseHeight(bars[3]!)).toBeGreaterThan(parseHeight(bars[0]!));

    // Inline Stop recording button replaces the mic button inside the composer input row
    const stopBtn = screen.getByRole("button", { name: /stop recording/i });
    expect(stopBtn).toHaveAttribute("aria-pressed", "true");
    expect(recordingCard!.contains(stopBtn)).toBe(false);
    expect(screen.getByRole("textbox").parentElement!.contains(stopBtn)).toBe(true);

    await fireEvent.click(stopBtn);
    expect(onToggle).toHaveBeenCalledTimes(1);
    expect(onCancel).not.toHaveBeenCalled();

    expect(await axe(container)).toHaveNoViolations();
  });

  it("renders a deterministic fallback waveform when voice.levels is omitted", () => {
    const onToggle = vi.fn();
    const { container } = render(() => (
      <ChatComposer
        onSend={() => {}}
        voice={{
          state: "recording",
          elapsedMs: 7_300,
          onToggle,
        }}
      />
    ));

    expect(screen.getByText("0:07")).toBeInTheDocument();
    expect(container.querySelectorAll("[data-voice-bar]").length).toBeGreaterThan(0);
    expect(screen.getByRole("button", { name: /stop recording/i })).toBeInTheDocument();
  });

  it("keeps [data-voice-bar] DOM node identity stable across reactive levels updates", () => {
    const [levels, setLevels] = createSignal<readonly number[]>([0.2, 0.8, 0.4, 0.6]);
    const [elapsedMs, setElapsedMs] = createSignal(1_000);

    const { container } = render(() => (
      <ChatComposer
        onSend={() => {}}
        voice={{
          state: "recording",
          elapsedMs: elapsedMs(),
          levels: levels(),
          onToggle: () => {},
        }}
      />
    ));

    const parseHeight = (el: HTMLElement): number => Number.parseFloat(el.style.height || "0");
    const barsBefore = [...container.querySelectorAll<HTMLElement>("[data-voice-bar]")];
    expect(barsBefore).toHaveLength(4);
    const heightsBefore = barsBefore.map(parseHeight);

    setLevels([0.9, 0.1, 0.75, 0.25]);
    setElapsedMs(2_000);

    const barsAfter = [...container.querySelectorAll<HTMLElement>("[data-voice-bar]")];
    expect(barsAfter).toHaveLength(4);
    for (let i = 0; i < barsBefore.length; i += 1) {
      expect(barsAfter[i]).toBe(barsBefore[i]);
    }
    expect(parseHeight(barsAfter[0]!)).toBeGreaterThan(heightsBefore[0]!);
    expect(parseHeight(barsAfter[1]!)).toBeLessThan(heightsBefore[1]!);
    expect(screen.getByText("0:02")).toBeInTheDocument();
  });

  it("transitions mic -> inline stop -> inline spinner and removes the floating card immediately on stop", async () => {
    const [voiceState, setVoiceState] = createSignal<"idle" | "recording" | "transcribing">("idle");
    const onSend = vi.fn();
    const onCancel = vi.fn();
    const scrollHeightSpy = vi
      .spyOn(HTMLTextAreaElement.prototype, "scrollHeight", "get")
      .mockReturnValue(120);

    const { container } = render(() => (
      <main>
        <ChatComposer
          value={"Line 1\nLine 2\nLine 3"}
          onSend={onSend}
          voice={{
            state: voiceState(),
            elapsedMs: 4_000,
            levels: [0.3, 0.7, 0.5, 0.8],
            modeLabel: "Browser",
            interimTranscript: "draft spoken words",
            onToggle: () => {},
            onCancel,
          }}
        />
      </main>
    ));

    const before = screen.getByRole("textbox");
    const inputRow = before.parentElement!;
    expect(before.style.height).toBe("120px");
    expect(container.querySelector("[data-voice-recording-card]")).toBeNull();
    const startBtn = screen.getByRole("button", { name: "Start voice input" });
    expect(startBtn).toBeInTheDocument();
    startBtn.focus();
    expect(document.activeElement).toBe(startBtn);

    setVoiceState("recording");
    const recordingCard = container.querySelector<HTMLElement>("[data-voice-recording-card]");
    expect(recordingCard).not.toBeNull();
    expect(recordingCard).toHaveAttribute("role", "group");
    expect(screen.queryByText("Browser")).toBeNull();
    expect(screen.getByText("draft spoken words")).toBeInTheDocument();
    expect(recordingCard!.querySelectorAll("button")).toHaveLength(0);

    // Inline stop button preserves the exact button DOM node and keyboard focus across idle <-> recording
    const stopBtn = screen.getByRole("button", { name: "Stop recording" });
    expect(stopBtn).toBe(startBtn);
    expect(document.activeElement).toBe(stopBtn);
    expect(inputRow.contains(stopBtn)).toBe(true);
    expect(screen.queryByRole("button", { name: "Start voice input" })).toBeNull();

    // Textarea remains mounted, visible, and usable below the floating card
    const during = screen.getByRole("textbox");
    expect(during).toBe(before);
    expect(during.style.height).toBe("120px");
    expect(
      recordingCard!.compareDocumentPosition(during) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();

    // Motion classes respect prefers-reduced-motion
    const bars = [...container.querySelectorAll<HTMLElement>("[data-voice-bar]")];
    expect(bars.length).toBe(4);
    expect(bars[0]!.className).toContain("motion-reduce:transition-none");

    // Transcribing state removes the floating card immediately and shows only the inline spinner button
    setVoiceState("transcribing");
    expect(container.querySelector("[data-voice-recording-card]")).toBeNull();
    expect(container.querySelector("[data-voice-transcribing-card]")).toBeNull();
    expect(screen.queryByRole("button", { name: /cancel transcription/i })).toBeNull();
    const spinnerBtn = screen.getByRole("button", { name: "Transcribing…" });
    expect(spinnerBtn).toBeDisabled();
    expect(inputRow.contains(spinnerBtn)).toBe(true);
    expect(screen.getByRole("status")).toHaveTextContent("Transcribing…");
    expect(screen.getByRole("textbox")).toBe(before);

    setVoiceState("idle");
    const after = screen.getByRole("textbox");
    expect(after).toBe(before);
    expect(after.style.height).toBe("120px");
    expect(screen.getByRole("button", { name: "Start voice input" })).toBeInTheDocument();
    expect(await axe(container)).toHaveNoViolations();
    scrollHeightSpy.mockRestore();
  });
});

describe("time-series left-to-right waveform sampling", () => {
  it("flows simulated levels left-to-right across the full width and freezes under reduced motion", () => {
    const t0 = sampleSimulatedLevels(16, 10);
    const t1 = sampleSimulatedLevels(16, 11);

    expect(t0).toHaveLength(16);
    expect(t1).toHaveLength(16);

    // Strictly flows left-to-right: each bar shifts one index to the right on the next tick
    for (let i = 0; i < 15; i += 1) {
      expect(t1[i + 1]).toBe(t0[i]);
    }

    // Full width is active (both left and right halves carry dynamic non-flat levels)
    const leftHalf = t0.slice(0, 8);
    const rightHalf = t0.slice(8);
    expect(Math.max(...leftHalf)).toBeGreaterThan(0.25);
    expect(Math.max(...rightHalf)).toBeGreaterThan(0.25);

    // Reduced motion returns a calm static profile independent of tick
    const reducedA = sampleSimulatedLevels(16, 10, true);
    const reducedB = sampleSimulatedLevels(16, 25, true);
    expect(reducedA).toEqual(reducedB);
  });

  it("extracts live voice amplitude from time-domain RMS and falls back to frequency data", () => {
    const silentTimeAnalyser = {
      fftSize: 256,
      frequencyBinCount: 128,
      getByteTimeDomainData(arr: Uint8Array) {
        arr.fill(128);
      },
    } as unknown as AnalyserNode;
    const loudTimeAnalyser = {
      fftSize: 256,
      frequencyBinCount: 128,
      getByteTimeDomainData(arr: Uint8Array) {
        for (let i = 0; i < arr.length; i += 1) {
          arr[i] = i % 2 === 0 ? 185 : 71;
        }
      },
    } as unknown as AnalyserNode;
    const freqOnlyAnalyser = {
      fftSize: 256,
      frequencyBinCount: 128,
      getByteFrequencyData(arr: Uint8Array) {
        arr.fill(0);
        // Speech energy concentrated in lower bins
        for (let i = 0; i < 20; i += 1) {
          arr[i] = 180;
        }
      },
    } as unknown as AnalyserNode;

    const buf = new Uint8Array(256);
    const oversizedSilentBuf = new Uint8Array(512);
    oversizedSilentBuf.fill(0);
    const clampedSilentAnalyser = {
      fftSize: 256,
      frequencyBinCount: 128,
      getByteTimeDomainData(arr: Uint8Array) {
        arr.fill(128, 0, 256);
      },
    } as unknown as AnalyserNode;
    const freqBuf = new Uint8Array(128);
    expect(sampleAnalyserAmplitude(silentTimeAnalyser, buf)).toBe(0);
    expect(sampleAnalyserAmplitude(clampedSilentAnalyser, oversizedSilentBuf)).toBe(0);
    expect(sampleAnalyserAmplitude(loudTimeAnalyser, buf)).toBeGreaterThan(0.7);
    expect(sampleAnalyserAmplitude(freqOnlyAnalyser, freqBuf)).toBeGreaterThan(0.5);
  });

  it("scrolls pushed amplitude peaks left-to-right across the full width and respects reduced motion", () => {
    const history = createWaveformHistory(8);

    // Push a loud pulse at t=0, then silence across subsequent scroll steps
    const step0 = history.push(0.95, 0);
    expect(step0).not.toBeNull();
    expect(step0![0]).toBeGreaterThan(0.8);

    // Intermediate frame inside the step window accumulates peaks without prematurely shifting
    expect(history.push(0.1, 20)).toBeNull();

    // Advance several steps: the initial pulse travels left-to-right across indices 0 -> 1 -> 2 -> ... -> 7
    let latest = step0!;
    for (let step = 1; step <= 6; step += 1) {
      const next = history.push(0.05, step * 70);
      expect(next).not.toBeNull();
      latest = next!;
    }
    const peakIndex = latest.indexOf(Math.max(...latest));
    expect(peakIndex).toBeGreaterThanOrEqual(5);

    // Reduced motion slows updates and avoids horizontal shifting
    const reducedHistory = createWaveformHistory(8);
    const r0 = reducedHistory.push(0.9, 0, true);
    expect(r0).not.toBeNull();
    expect(reducedHistory.push(0.1, 100, true)).toBeNull();
    const r1 = reducedHistory.push(0.2, 500, true);
    expect(r1).not.toBeNull();
    expect(r1![0]).toBeLessThan(r0![0]!);
  });
});

describe("createVoiceRecorder", () => {
  it("falls back cleanly to simulated levels and elapsed timer when MediaRecorder/AnalyserNode are absent", async () => {
    vi.useFakeTimers();

    await new Promise<void>((resolve, reject) => {
      createRoot((dispose) => {
        void (async () => {
          try {
            const recorder = createVoiceRecorder({ onAudio: vi.fn() });
            expect(recorder.state()).toBe("idle");
            expect(recorder.elapsedMs()).toBe(0);

            await recorder.start();
            expect(recorder.state()).toBe("recording");

            vi.advanceTimersByTime(1200);
            expect(recorder.elapsedMs()).toBeGreaterThanOrEqual(1000);
            const sampled = recorder.levels();
            expect(sampled.length).toBeGreaterThan(0);
            for (const level of sampled) {
              expect(level).toBeGreaterThanOrEqual(0);
              expect(level).toBeLessThanOrEqual(1);
            }

            recorder.cancel();
            expect(recorder.state()).toBe("idle");
            expect(recorder.elapsedMs()).toBe(0);

            await recorder.start();
            expect(recorder.state()).toBe("recording");
            const stopping = recorder.stop();
            // Simulated mode has no audio to transcribe, so stop() transitions straight to idle.
            expect(recorder.state()).toBe("idle");
            await stopping;
            expect(recorder.state()).toBe("idle");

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

  it("uses MediaRecorder + AudioContext/AnalyserNode when available and disposes tracks and context on cancel/cleanup", async () => {
    const trackStop = vi.fn();
    const fakeStream = {
      getTracks: () => [{ stop: trackStop }],
    } as unknown as MediaStream;

    const getUserMedia = vi.fn().mockResolvedValue(fakeStream);
    const originalMediaDevices = Object.getOwnPropertyDescriptor(navigator, "mediaDevices");
    const originalMediaRecorder = globalThis.MediaRecorder;
    const originalAudioContext = globalThis.AudioContext;

    const closeAudioContext = vi.fn().mockResolvedValue(undefined);
    const recorderStop = vi.fn();
    const recorderStart = vi.fn();

    class FakeMediaRecorder {
      state: RecordingState = "inactive";
      ondataavailable: ((ev: { data: Blob }) => void) | null = null;
      onstop: (() => void) | null = null;
      start(): void {
        this.state = "recording";
        recorderStart();
      }
      stop(): void {
        this.state = "inactive";
        recorderStop();
        this.ondataavailable?.({ data: new Blob(["audio"], { type: "audio/webm" }) });
        this.onstop?.();
      }
    }

    class FakeAudioContext {
      createMediaStreamSource() {
        return { connect: vi.fn(), disconnect: vi.fn() };
      }
      createAnalyser() {
        return {
          fftSize: 256,
          frequencyBinCount: 128,
          getByteFrequencyData(arr: Uint8Array) {
            arr.fill(180);
          },
          getByteTimeDomainData(arr: Uint8Array) {
            for (let i = 0; i < arr.length; i += 1) {
              arr[i] = i % 2 === 0 ? 220 : 40;
            }
          },
        };
      }
      close = closeAudioContext;
    }

    try {
      Object.defineProperty(navigator, "mediaDevices", {
        configurable: true,
        value: { getUserMedia },
      });
      (globalThis as unknown as { MediaRecorder: unknown }).MediaRecorder = FakeMediaRecorder;
      (globalThis as unknown as { AudioContext: unknown }).AudioContext = FakeAudioContext;

      await new Promise<void>((resolve, reject) => {
        createRoot((dispose) => {
          void (async () => {
            try {
              const recorder = createVoiceRecorder();
              await recorder.start();
              expect(getUserMedia).toHaveBeenCalledWith({ audio: true });
              expect(recorderStart).toHaveBeenCalledTimes(1);
              expect(recorder.state()).toBe("recording");

              // Disposing the owner cleans up tracks and AudioContext
              dispose();
              expect(trackStop).toHaveBeenCalled();
              expect(closeAudioContext).toHaveBeenCalled();
              resolve();
            } catch (err) {
              dispose();
              reject(err);
            }
          })();
        });
      });
    } finally {
      if (originalMediaDevices) {
        Object.defineProperty(navigator, "mediaDevices", originalMediaDevices);
      } else {
        delete (navigator as { mediaDevices?: unknown }).mediaDevices;
      }
      (globalThis as unknown as { MediaRecorder: unknown }).MediaRecorder = originalMediaRecorder;
      (globalThis as unknown as { AudioContext: unknown }).AudioContext = originalAudioContext;
    }
  });

  it("deduplicates re-entrant concurrent stop() calls and resolves cancel() cleanly during pending stop", async () => {
    const trackStop = vi.fn();
    const fakeStream = {
      getTracks: () => [{ stop: trackStop }],
    } as unknown as MediaStream;

    const getUserMedia = vi.fn().mockResolvedValue(fakeStream);
    const originalMediaDevices = Object.getOwnPropertyDescriptor(navigator, "mediaDevices");
    const originalMediaRecorder = globalThis.MediaRecorder;
    const originalAudioContext = globalThis.AudioContext;

    let flushActiveStop: ((payload: string) => void) | undefined;
    const recorderStop = vi.fn();

    class DeferredMediaRecorder {
      state: RecordingState = "inactive";
      ondataavailable: ((ev: { data: Blob }) => void) | null = null;
      onstop: (() => void) | null = null;
      start(): void {
        this.state = "recording";
        flushActiveStop = (payload: string) => {
          this.ondataavailable?.({ data: new Blob([payload], { type: "audio/webm" }) });
          this.onstop?.();
        };
      }
      stop(): void {
        this.state = "inactive";
        recorderStop();
      }
    }

    try {
      Object.defineProperty(navigator, "mediaDevices", {
        configurable: true,
        value: { getUserMedia },
      });
      (globalThis as unknown as { MediaRecorder: unknown }).MediaRecorder = DeferredMediaRecorder;
      (globalThis as unknown as { AudioContext: unknown }).AudioContext = undefined;

      await new Promise<void>((resolve, reject) => {
        createRoot((dispose) => {
          void (async () => {
            try {
              const onAudio = vi.fn();
              const recorder = createVoiceRecorder({ onAudio });

              // Concurrent stop() calls share the same in-flight promise and preserve the recorded Blob
              await recorder.start();
              expect(recorder.state()).toBe("recording");

              const p1 = recorder.stop();
              // Transitions synchronously to transcribing so the floating recording card disappears immediately
              expect(recorder.state()).toBe("transcribing");
              const p2 = recorder.stop();
              expect(p2).toBe(p1);
              expect(recorderStop).toHaveBeenCalledTimes(1);

              flushActiveStop?.("hello-audio");
              const [b1, b2] = await Promise.all([p1, p2]);
              expect(b1).toBeInstanceOf(Blob);
              expect(b1?.size).toBeGreaterThan(0);
              expect(b2).toBe(b1);
              expect(onAudio).toHaveBeenCalledTimes(1);
              expect(onAudio).toHaveBeenCalledWith(b1);
              expect(recorder.state()).toBe("idle");

              // cancel() cleanly supersedes an in-flight pendingStop without hanging
              await recorder.start();
              expect(recorder.state()).toBe("recording");
              const pendingCancelled = recorder.stop();
              recorder.cancel();
              const cancelledResult = await pendingCancelled;
              expect(cancelledResult).toBeNull();
              expect(recorder.state()).toBe("idle");
              expect(onAudio).toHaveBeenCalledTimes(1);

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
      if (originalMediaDevices) {
        Object.defineProperty(navigator, "mediaDevices", originalMediaDevices);
      } else {
        delete (navigator as { mediaDevices?: unknown }).mediaDevices;
      }
      (globalThis as unknown as { MediaRecorder: unknown }).MediaRecorder = originalMediaRecorder;
      (globalThis as unknown as { AudioContext: unknown }).AudioContext = originalAudioContext;
    }
  });

  it("resumes suspended AudioContext and handles recorder.onerror and unexpected onstop cleanly", async () => {
    const trackStop = vi.fn();
    const fakeStream = {
      getTracks: () => [{ stop: trackStop }],
    } as unknown as MediaStream;

    const getUserMedia = vi.fn().mockResolvedValue(fakeStream);
    const originalMediaDevices = Object.getOwnPropertyDescriptor(navigator, "mediaDevices");
    const originalMediaRecorder = globalThis.MediaRecorder;
    const originalAudioContext = globalThis.AudioContext;

    const resumeAudioContext = vi.fn().mockResolvedValue(undefined);
    const closeAudioContext = vi.fn().mockResolvedValue(undefined);
    let triggerError: ((ev: Event) => void) | undefined;
    let triggerUnexpectedStop: (() => void) | undefined;

    class ErrorableMediaRecorder {
      state: RecordingState = "inactive";
      ondataavailable: ((ev: { data: Blob }) => void) | null = null;
      onstop: (() => void) | null = null;
      onerror: ((ev: Event) => void) | null = null;
      start(): void {
        this.state = "recording";
        triggerError = (ev: Event) => {
          this.onerror?.(ev);
        };
        triggerUnexpectedStop = () => {
          this.onstop?.();
        };
      }
      stop(): void {
        this.state = "inactive";
      }
    }

    class SuspendedAudioContext {
      state: AudioContextState = "suspended";
      resume = resumeAudioContext;
      close = closeAudioContext;
      createMediaStreamSource() {
        return { connect: vi.fn(), disconnect: vi.fn() };
      }
      createAnalyser() {
        return {
          fftSize: 256,
          frequencyBinCount: 128,
          getByteFrequencyData(arr: Uint8Array) {
            arr.fill(120);
          },
        };
      }
    }

    try {
      Object.defineProperty(navigator, "mediaDevices", {
        configurable: true,
        value: { getUserMedia },
      });
      (globalThis as unknown as { MediaRecorder: unknown }).MediaRecorder = ErrorableMediaRecorder;
      (globalThis as unknown as { AudioContext: unknown }).AudioContext = SuspendedAudioContext;

      await new Promise<void>((resolve, reject) => {
        createRoot((dispose) => {
          void (async () => {
            try {
              const onError = vi.fn();
              const onAudio = vi.fn();
              const recorder = createVoiceRecorder({ onError, onAudio });

              // 1. Suspended AudioContext is resumed after getUserMedia; recorder.onerror during pendingStop settles cleanly
              await recorder.start();
              expect(resumeAudioContext).toHaveBeenCalledTimes(1);
              expect(recorder.state()).toBe("recording");

              const pending = recorder.stop();
              const boom = new Error("encoding failed");
              triggerError?.({ error: boom } as unknown as Event);

              expect(await pending).toBeNull();
              expect(recorder.state()).toBe("idle");
              expect(recorder.elapsedMs()).toBe(0);
              expect(recorder.levels()).toEqual([]);
              expect(onError).toHaveBeenCalledTimes(1);
              expect(onError).toHaveBeenCalledWith(boom);
              expect(onAudio).not.toHaveBeenCalled();
              expect(trackStop).toHaveBeenCalledTimes(1);
              expect(closeAudioContext).toHaveBeenCalledTimes(1);

              // 2. Unexpected onstop mid-recording tears down resources, resets to idle, and calls onError
              await recorder.start();
              expect(recorder.state()).toBe("recording");
              triggerUnexpectedStop?.();

              expect(recorder.state()).toBe("idle");
              expect(recorder.elapsedMs()).toBe(0);
              expect(recorder.levels()).toEqual([]);
              expect(onError).toHaveBeenCalledTimes(2);
              expect(trackStop).toHaveBeenCalledTimes(2);
              expect(closeAudioContext).toHaveBeenCalledTimes(2);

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
      if (originalMediaDevices) {
        Object.defineProperty(navigator, "mediaDevices", originalMediaDevices);
      } else {
        delete (navigator as { mediaDevices?: unknown }).mediaDevices;
      }
      (globalThis as unknown as { MediaRecorder: unknown }).MediaRecorder = originalMediaRecorder;
      (globalThis as unknown as { AudioContext: unknown }).AudioContext = originalAudioContext;
    }
  });
});

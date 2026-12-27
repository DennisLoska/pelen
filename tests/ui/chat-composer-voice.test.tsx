import { fireEvent, render, screen } from "@solidjs/testing-library";
import { createRoot, createSignal } from "solid-js";
import { axe } from "vitest-axe";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ChatComposer } from "../../src/ui/chat/chat-composer.js";
import { createVoiceRecorder } from "../../src/ui/chat/create-voice-recorder.js";

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("ChatComposer live voice recording waveform", () => {
  it("renders pulsing red indicator, live [data-voice-bar] waveform, tabular elapsed timer, cancel, and stop", async () => {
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
            onToggle,
            onCancel,
          }}
        />
      </main>
    ));

    // Elapsed tabular timer
    const timer = screen.getByText("0:14");
    expect(timer).toBeInTheDocument();
    expect(timer.className.includes("tabular-nums") || timer.closest(".tabular-nums") !== null).toBe(
      true,
    );

    // Pulsing red recording dot
    expect(container.querySelector(".bg-destructive")).not.toBeNull();

    // Live bar-graph waveform driven by voice.levels
    const bars = [...container.querySelectorAll<HTMLElement>("[data-voice-bar]")];
    expect(bars).toHaveLength(4);
    const parseHeight = (el: HTMLElement): number => Number.parseFloat(el.style.height || "0");
    expect(parseHeight(bars[3]!)).toBeGreaterThan(parseHeight(bars[0]!));

    // Cancel and Stop actions
    await fireEvent.click(screen.getByRole("button", { name: /cancel recording/i }));
    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(onToggle).not.toHaveBeenCalled();

    await fireEvent.click(screen.getByRole("button", { name: /stop recording/i }));
    expect(onToggle).toHaveBeenCalledTimes(1);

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

  it("keeps the textarea visible, usable, and properly sized during and after floating audio-waves recording", async () => {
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
    expect(before.style.height).toBe("120px");
    expect(container.querySelector("[data-voice-recording-card]")).toBeNull();

    setVoiceState("recording");
    const recordingCard = container.querySelector<HTMLElement>("[data-voice-recording-card]");
    expect(recordingCard).not.toBeNull();
    expect(recordingCard).toHaveAttribute("role", "group");
    expect(screen.getByText("Browser")).toBeInTheDocument();
    expect(screen.getByText("draft spoken words")).toBeInTheDocument();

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

    // Transcribing state shows accessible status pill with cancel while keeping textarea visible
    setVoiceState("transcribing");
    expect(container.querySelector("[data-voice-recording-card]")).toBeNull();
    const statusPill = container.querySelector<HTMLElement>("[data-voice-transcribing-card]");
    expect(statusPill).not.toBeNull();
    expect(statusPill).toHaveAttribute("role", "status");
    await fireEvent.click(screen.getByRole("button", { name: /cancel transcription/i }));
    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("textbox")).toBe(before);

    setVoiceState("idle");
    const after = screen.getByRole("textbox");
    expect(after).toBe(before);
    expect(after.style.height).toBe("120px");
    expect(await axe(container)).toHaveNoViolations();
    scrollHeightSpy.mockRestore();
  });
});

describe("createVoiceRecorder", () => {
  it("falls back cleanly to simulated levels and elapsed timer when MediaRecorder/AnalyserNode are absent", async () => {
    vi.useFakeTimers();

    await new Promise<void>((resolve, reject) => {
      createRoot((dispose) => {
        void (async () => {
          try {
            const recorder = createVoiceRecorder();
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
            await recorder.stop();
            expect(recorder.state()).not.toBe("recording");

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

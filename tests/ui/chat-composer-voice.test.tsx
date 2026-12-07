import { fireEvent, render, screen } from "@solidjs/testing-library";
import { createRoot } from "solid-js";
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
});

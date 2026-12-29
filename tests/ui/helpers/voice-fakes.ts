import { createRoot } from "solid-js";
import { vi } from "vitest";

export interface MediaGlobalsOptions {
  mediaRecorder?: unknown;
  audioContext?: unknown;
  getUserMedia?: ReturnType<typeof vi.fn>;
}

export function installMediaGlobals(options: MediaGlobalsOptions = {}) {
  const originalMediaDevices = Object.getOwnPropertyDescriptor(navigator, "mediaDevices");
  const originalMediaRecorder = globalThis.MediaRecorder;
  const originalAudioContext = globalThis.AudioContext;

  const trackStop = vi.fn();
  const fakeStream = {
    getTracks: () => [{ stop: trackStop }],
  } as unknown as MediaStream;
  const getUserMedia = options.getUserMedia ?? vi.fn().mockResolvedValue(fakeStream);

  Object.defineProperty(navigator, "mediaDevices", {
    configurable: true,
    value: { getUserMedia },
  });
  (globalThis as unknown as { MediaRecorder: unknown }).MediaRecorder = options.mediaRecorder;
  (globalThis as unknown as { AudioContext: unknown }).AudioContext = options.audioContext;

  return {
    trackStop,
    getUserMedia,
    restore() {
      if (originalMediaDevices) {
        Object.defineProperty(navigator, "mediaDevices", originalMediaDevices);
      } else {
        delete (navigator as { mediaDevices?: unknown }).mediaDevices;
      }
      (globalThis as unknown as { MediaRecorder: unknown }).MediaRecorder = originalMediaRecorder;
      (globalThis as unknown as { AudioContext: unknown }).AudioContext = originalAudioContext;
    },
  };
}

export function installFakeMediaRecorder() {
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

  return installMediaGlobals({ mediaRecorder: FakeMediaRecorder, audioContext: undefined });
}

export async function runInRoot(
  fn: (dispose: () => void) => Promise<void>,
): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    createRoot((rawDispose) => {
      let disposed = false;
      const dispose = () => {
        if (!disposed) {
          disposed = true;
          rawDispose();
        }
      };
      void fn(dispose).then(
        () => {
          dispose();
          resolve();
        },
        (err: unknown) => {
          dispose();
          reject(err);
        },
      );
    });
  });
}

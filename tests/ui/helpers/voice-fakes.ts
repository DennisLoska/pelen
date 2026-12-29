import { createRoot } from "solid-js";
import { vi } from "vitest";

export interface MediaGlobalsOptions {
  mediaRecorder?: unknown;
  audioContext?: unknown;
  getUserMedia?: ReturnType<typeof vi.fn>;
}

/** Fakes the media globals; `MediaRecorder` and `AudioContext` change only when their key is given. */
export function installMediaGlobals(options: MediaGlobalsOptions = {}) {
  const restores: Array<() => void> = [];
  const define = (target: object, key: string, value: unknown): void => {
    const original = Object.getOwnPropertyDescriptor(target, key);
    Object.defineProperty(target, key, { configurable: true, writable: true, value });
    restores.push(() => {
      if (original !== undefined) {
        Object.defineProperty(target, key, original);
      } else {
        Reflect.deleteProperty(target, key);
      }
    });
  };

  const trackStop = vi.fn();
  const fakeStream = {
    getTracks: () => [{ stop: trackStop }],
  } as unknown as MediaStream;
  const getUserMedia = options.getUserMedia ?? vi.fn().mockResolvedValue(fakeStream);

  define(navigator, "mediaDevices", { getUserMedia });
  if ("mediaRecorder" in options) define(globalThis, "MediaRecorder", options.mediaRecorder);
  if ("audioContext" in options) define(globalThis, "AudioContext", options.audioContext);

  return {
    trackStop,
    getUserMedia,
    restore() {
      for (const restore of restores) restore();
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

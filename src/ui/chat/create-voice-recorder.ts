import { createSignal, getOwner, onCleanup, type Accessor } from "solid-js";
import {
  WAVEFORM_STEP_MS,
  createAnalyserBuffer,
  createWaveformHistory,
  getAudioContextConstructor,
  prefersReducedMotion,
  sampleAnalyserAmplitude,
  sampleSimulatedLevels,
} from "../voice/audio-levels.js";

/** Lifecycle state of {@link VoiceRecorder}. */
export type VoiceRecorderState = "idle" | "recording" | "transcribing";

/** Options for {@link createVoiceRecorder}. */
export interface VoiceRecorderOptions {
  /** Number of normalized amplitude bars sampled for the waveform. @default 16 */
  barCount?: number;
  /**
   * Optional `MediaRecorder` MIME type hint, used only when `MediaRecorder.isTypeSupported` accepts it.
   * @default undefined — the browser picks its default format; the `Blob` type falls back to `"audio/webm"`.
   */
  mimeType?: string;
  /** Called by `stop()` with the captured audio `Blob`; `stop()` resolves after it settles. */
  onAudio?: (blob: Blob) => void | Promise<void>;
  /** Called if microphone acquisition, recording or `onAudio` fails. */
  onError?: (error: unknown) => void;
}

/** Reactive browser voice recorder controller compatible with {@link ComposerVoice}. */
export interface VoiceRecorder {
  /** Current recorder state (`"idle"`, `"recording"`, or `"transcribing"`). */
  state: Accessor<VoiceRecorderState>;
  /** Elapsed recording time in milliseconds. */
  elapsedMs: Accessor<number>;
  /** Normalized live waveform bar levels in `[0, 1]`. */
  levels: Accessor<readonly number[]>;
  /** Starts capturing microphone audio (or simulated waveform fallback when media APIs are unavailable). */
  start(): Promise<void>;
  /** Stops recording, releases media resources, and resolves with the recorded audio `Blob` (or `null`). */
  stop(): Promise<Blob | null>;
  /** Cancels recording, discards captured audio, resets timer/levels, and releases resources. */
  cancel(): void;
  /** Convenience toggle: starts when idle, stops when recording. */
  toggle(): Promise<void>;
}

const DEFAULT_BAR_COUNT = 16;

/**
 * Creates a reactive voice recorder wrapping `MediaRecorder` + `AudioContext`/`AnalyserNode`
 * + `requestAnimationFrame` level sampling, with a clean simulated-waveform fallback when
 * browser media APIs are unavailable. Automatically cleans up tracks, audio context, timers,
 * and animation frames on `stop()`, `cancel()`, and Solid `onCleanup`.
 *
 * @param opts - Waveform bar count, MIME type hint and audio/error callbacks.
 * @returns A {@link VoiceRecorder} whose `state`, `elapsedMs` and `levels` feed {@link ComposerVoice}.
 * @remarks Browser-only: uses `navigator.mediaDevices.getUserMedia`, `MediaRecorder` and
 * `AudioContext`. Without `getUserMedia` or `MediaRecorder` it runs a simulated waveform and
 * `stop()` resolves to `null`; without `AudioContext` it still records real audio and only
 * simulates the waveform.
 * While `onAudio` runs, `state` is `"transcribing"`; errors from microphone acquisition or
 * `onAudio` go to `onError` instead of rejecting.
 * @example
 * ```tsx
 * import { ChatComposer, createVoiceRecorder } from "@pelen/kit/ui";
 *
 * function VoiceComposer(props: { transcribe: (audio: Blob) => Promise<void> }) {
 *   const recorder = createVoiceRecorder({ barCount: 24, onAudio: props.transcribe });
 *   return (
 *     <ChatComposer
 *       onSend={(text) => console.log(text)}
 *       voice={{
 *         state: recorder.state(),
 *         elapsedMs: recorder.elapsedMs(),
 *         levels: recorder.levels(),
 *         onToggle: () => void recorder.toggle(),
 *       }}
 *     />
 *   );
 * }
 * ```
 */
export function createVoiceRecorder(opts: VoiceRecorderOptions = {}): VoiceRecorder {
  const barCount = Math.max(1, Math.trunc(opts.barCount ?? DEFAULT_BAR_COUNT));

  const [state, setState] = createSignal<VoiceRecorderState>("idle");
  const [elapsedMs, setElapsedMs] = createSignal(0);
  const [levels, setLevels] = createSignal<readonly number[]>([]);

  let sessionToken = 0;
  let disposed = false;
  let starting = false;
  let startedAt = 0;
  let simulatedTick = 0;
  let stream: MediaStream | undefined;
  let audioCtx: AudioContext | undefined;
  let sourceNode: MediaStreamAudioSourceNode | undefined;
  let mediaRecorder: MediaRecorder | undefined;
  let chunks: Blob[] = [];
  let elapsedTimer: ReturnType<typeof setInterval> | undefined;
  let rafId: number | undefined;
  let resolvePendingStop: (() => void) | undefined;
  let pendingStop: Promise<Blob | null> | null = null;

  const stopTracks = (target: MediaStream | undefined): void => {
    if (!target) {
      return;
    }
    try {
      for (const track of target.getTracks()) {
        try {
          track.stop();
        } catch {
          // Ignore track stop errors during teardown.
        }
      }
    } catch {
      // Ignore getTracks errors on synthetic streams.
    }
  };

  const cleanupMediaResources = (): void => {
    if (elapsedTimer !== undefined) {
      clearInterval(elapsedTimer);
      elapsedTimer = undefined;
    }
    if (rafId !== undefined && typeof cancelAnimationFrame === "function") {
      cancelAnimationFrame(rafId);
      rafId = undefined;
    }
    if (sourceNode) {
      try {
        sourceNode.disconnect();
      } catch {
        // Ignore disconnect errors during teardown.
      }
      sourceNode = undefined;
    }
    if (audioCtx) {
      try {
        const res = audioCtx.close();
        if (res && typeof res.catch === "function") {
          res.catch(() => undefined);
        }
      } catch {
        // Ignore AudioContext close errors during teardown.
      }
      audioCtx = undefined;
    }
    stopTracks(stream);
    stream = undefined;
    if (mediaRecorder) {
      mediaRecorder.ondataavailable = null;
      mediaRecorder.onstop = null;
      mediaRecorder.onerror = null;
      mediaRecorder = undefined;
    }
  };

  const abortRecordingWithError = (token: number, err: unknown): void => {
    if (disposed || token !== sessionToken) {
      return;
    }
    sessionToken += 1;
    pendingStop = null;
    const activeRecorder = mediaRecorder;
    if (activeRecorder) {
      activeRecorder.ondataavailable = null;
      activeRecorder.onstop = null;
      activeRecorder.onerror = null;
      if (activeRecorder.state !== "inactive") {
        try {
          activeRecorder.stop();
        } catch {
          // Ignore stop errors during error teardown.
        }
      }
    }
    const finishPendingStop = resolvePendingStop;
    resolvePendingStop = undefined;
    finishPendingStop?.();
    chunks = [];
    cleanupMediaResources();
    setState("idle");
    setElapsedMs(0);
    setLevels([]);
    opts.onError?.(err);
  };

  const startSimulatedMode = (token: number): void => {
    startedAt = Date.now();
    simulatedTick = 0;
    setElapsedMs(0);
    setLevels(sampleSimulatedLevels(barCount, simulatedTick, prefersReducedMotion()));
    setState("recording");

    elapsedTimer = setInterval(() => {
      if (disposed || token !== sessionToken) {
        return;
      }
      simulatedTick += 1;
      setElapsedMs(Math.max(0, Date.now() - startedAt));
      setLevels(sampleSimulatedLevels(barCount, simulatedTick, prefersReducedMotion()));
    }, WAVEFORM_STEP_MS);
  };

  const start = async (): Promise<void> => {
    if (disposed || starting || pendingStop !== null || state() !== "idle") {
      return;
    }
    starting = true;
    const token = ++sessionToken;
    chunks = [];

    const hasMediaRecorder = typeof globalThis.MediaRecorder === "function";
    const getUserMedia =
      typeof navigator !== "undefined" && typeof navigator.mediaDevices?.getUserMedia === "function"
        ? navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices)
        : undefined;

    if (!hasMediaRecorder || !getUserMedia) {
      starting = false;
      startSimulatedMode(token);
      return;
    }

    try {
      const acquired = await getUserMedia({ audio: true });
      if (disposed || token !== sessionToken) {
        stopTracks(acquired);
        return;
      }
      stream = acquired;

      const RecorderCtor = globalThis.MediaRecorder;
      const recorderOptions =
        opts.mimeType &&
        typeof RecorderCtor.isTypeSupported === "function" &&
        RecorderCtor.isTypeSupported(opts.mimeType)
          ? { mimeType: opts.mimeType }
          : undefined;
      const recorder = recorderOptions
        ? new RecorderCtor(acquired, recorderOptions)
        : new RecorderCtor(acquired);

      recorder.ondataavailable = (ev: BlobEvent) => {
        if (ev.data && ev.data.size > 0) {
          chunks.push(ev.data);
        }
      };
      recorder.onerror = (ev: Event) => {
        const err =
          (ev as { error?: unknown } | undefined)?.error ??
          ev ??
          new Error("MediaRecorder error");
        abortRecordingWithError(token, err);
      };
      recorder.onstop = () => {
        abortRecordingWithError(token, new Error("Recording stopped unexpectedly"));
      };
      mediaRecorder = recorder;

      const AudioCtxCtor = getAudioContextConstructor();
      let analyser: AnalyserNode | undefined;
      let sampleBuffer: Uint8Array | undefined;
      if (AudioCtxCtor) {
        try {
          audioCtx = new AudioCtxCtor();
          if (audioCtx.state === "suspended" && typeof audioCtx.resume === "function") {
            const resumed = audioCtx.resume();
            if (resumed && typeof resumed.catch === "function") {
              void resumed.catch(() => undefined);
            }
          }
          sourceNode = audioCtx.createMediaStreamSource(acquired);
          analyser = audioCtx.createAnalyser();
          analyser.fftSize = 256;
          sourceNode.connect(analyser);
          sampleBuffer = createAnalyserBuffer(analyser);
        } catch {
          analyser = undefined;
          sampleBuffer = undefined;
        }
      }

      const history = createWaveformHistory(barCount);
      startedAt = Date.now();
      simulatedTick = 0;
      setElapsedMs(0);
      if (analyser && sampleBuffer) {
        const first = history.push(
          sampleAnalyserAmplitude(analyser, sampleBuffer),
          startedAt,
          prefersReducedMotion(),
        );
        setLevels(first ?? history.current());
      } else {
        setLevels(sampleSimulatedLevels(barCount, 0, prefersReducedMotion()));
      }
      recorder.start();
      setState("recording");

      elapsedTimer = setInterval(() => {
        if (disposed || token !== sessionToken) {
          return;
        }
        const now = Date.now();
        setElapsedMs(Math.max(0, now - startedAt));
        if (!analyser || !sampleBuffer) {
          simulatedTick += 1;
          setLevels(sampleSimulatedLevels(barCount, simulatedTick, prefersReducedMotion()));
        } else if (typeof requestAnimationFrame !== "function") {
          const next = history.push(
            sampleAnalyserAmplitude(analyser, sampleBuffer),
            now,
            prefersReducedMotion(),
          );
          if (next) {
            setLevels(next);
          }
        }
      }, WAVEFORM_STEP_MS);

      if (analyser && sampleBuffer && typeof requestAnimationFrame === "function") {
        const activeAnalyser = analyser;
        const activeBuffer = sampleBuffer;
        const sampleFrame = (): void => {
          if (disposed || token !== sessionToken) {
            return;
          }
          const next = history.push(
            sampleAnalyserAmplitude(activeAnalyser, activeBuffer),
            Date.now(),
            prefersReducedMotion(),
          );
          if (next) {
            setLevels(next);
          }
          rafId = requestAnimationFrame(sampleFrame);
        };
        rafId = requestAnimationFrame(sampleFrame);
      }
    } catch (error) {
      // After cancel() the media resources belong to a newer start().
      if (token !== sessionToken) return;
      cleanupMediaResources();
      if (!disposed) {
        setState("idle");
        setElapsedMs(0);
        setLevels([]);
        opts.onError?.(error);
      }
    } finally {
      // After cancel() the flag belongs to a newer start().
      if (token === sessionToken) starting = false;
    }
  };

  const stop = (): Promise<Blob | null> => {
    if (pendingStop !== null) {
      return pendingStop;
    }
    if (state() !== "recording") {
      return Promise.resolve(null);
    }

    const token = sessionToken;
    const activeRecorder = mediaRecorder;

    if (elapsedTimer !== undefined) {
      clearInterval(elapsedTimer);
      elapsedTimer = undefined;
    }
    if (rafId !== undefined && typeof cancelAnimationFrame === "function") {
      cancelAnimationFrame(rafId);
      rafId = undefined;
    }
    // Transition out of "recording" synchronously so the floating audio-waves card disappears
    // immediately and the inline transcribing spinner appears right away when a real recorder
    // and `onAudio` handler are wired.
    if (!disposed) {
      setState(activeRecorder && opts.onAudio ? "transcribing" : "idle");
    }

    let run: Promise<Blob | null> | null = null;
    let settled = false;
    run = (async (): Promise<Blob | null> => {
      try {
        let blob: Blob | null = null;

        if (activeRecorder && activeRecorder.state !== "inactive") {
          await new Promise<void>((resolve) => {
            const finish = (): void => {
              if (resolvePendingStop === finish) {
                resolvePendingStop = undefined;
              }
              resolve();
            };
            resolvePendingStop = finish;
            activeRecorder.onstop = finish;
            try {
              activeRecorder.stop();
            } catch {
              finish();
            }
          });
          if (disposed || token !== sessionToken) {
            return null;
          }
          if (chunks.length > 0) {
            blob = new Blob(chunks, {
              type: chunks[0]?.type || opts.mimeType || "audio/webm",
            });
          }
        }

        if (disposed || token !== sessionToken) {
          return null;
        }

        chunks = [];
        cleanupMediaResources();

        if (blob !== null && opts.onAudio) {
          setState("transcribing");
          try {
            await opts.onAudio(blob);
          } catch (error) {
            opts.onError?.(error);
          } finally {
            if (!disposed && token === sessionToken) {
              setState("idle");
              setElapsedMs(0);
              setLevels([]);
            }
          }
          return disposed || token !== sessionToken ? null : blob;
        }

        setState("idle");
        setElapsedMs(0);
        setLevels([]);
        return blob;
      } finally {
        settled = true;
        if (run !== null && pendingStop === run) {
          pendingStop = null;
        }
      }
    })();

    if (!settled) {
      pendingStop = run;
    }
    return run;
  };

  const cancel = (): void => {
    sessionToken += 1;
    // A start() that still waits for the permission prompt is void, so the next one must not be ignored.
    starting = false;
    pendingStop = null;
    const activeRecorder = mediaRecorder;
    if (activeRecorder) {
      activeRecorder.ondataavailable = null;
      activeRecorder.onstop = null;
      activeRecorder.onerror = null;
      if (activeRecorder.state !== "inactive") {
        try {
          activeRecorder.stop();
        } catch {
          // Ignore stop errors during cancel.
        }
      }
    }
    const finishPendingStop = resolvePendingStop;
    resolvePendingStop = undefined;
    finishPendingStop?.();
    chunks = [];
    cleanupMediaResources();
    setState("idle");
    setElapsedMs(0);
    setLevels([]);
  };

  const toggle = async (): Promise<void> => {
    if (state() === "recording") {
      await stop();
    } else if (state() === "idle") {
      await start();
    }
  };

  if (getOwner()) {
    onCleanup(() => {
      disposed = true;
      cancel();
    });
  }

  return {
    state,
    elapsedMs,
    levels,
    start,
    stop,
    cancel,
    toggle,
  };
}

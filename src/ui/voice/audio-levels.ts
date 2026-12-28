const DEFAULT_BAR_COUNT = 16;

/** Step cadence (in milliseconds) for scrolling the live left-to-right waveform. */
export const WAVEFORM_STEP_MS = 65;

const REDUCED_MOTION_STEP_MS = 450;

/**
 * Checks whether the current browser environment requests reduced motion.
 *
 * @returns `true` when `(prefers-reduced-motion: reduce)` matches, otherwise `false`.
 */
export function prefersReducedMotion(): boolean {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
    return false;
  }
  try {
    return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  } catch {
    return false;
  }
}

function sampleSimulatedAmplitude(step: number): number {
  const t = step * 0.42;
  const syllable = 0.5 + 0.5 * Math.sin(t);
  const cadence = 0.5 + 0.5 * Math.sin(t * 0.37 + 1.1);
  const accent = 0.5 + 0.5 * Math.cos(t * 1.63 - 0.5);
  const raw =
    0.08 +
    0.92 *
      (0.55 * syllable + 0.3 * cadence + 0.15 * accent) *
      (0.35 + 0.65 * cadence);
  return Number(Math.min(1, Math.max(0.06, raw)).toFixed(3));
}

function buildCalmProfile(barCount: number, amplitude: number): number[] {
  const count = Math.max(1, Math.trunc(barCount));
  const level = Number.isFinite(amplitude) ? Math.min(1, Math.max(0, amplitude)) : 0;
  return Array.from({ length: count }, (_, i) => {
    const envelope = 0.45 + 0.55 * Math.sin(((i + 0.5) / count) * Math.PI);
    return Number(Math.min(1, Math.max(0.08, envelope * (0.14 + 0.66 * level))).toFixed(3));
  });
}

/**
 * Generates deterministic left-to-right flowing waveform bars in `[0, 1]` for
 * environments without Web Audio `AnalyserNode` access.
 *
 * Each tick advances the time-series by one slot to the right so `tick + 1`
 * places every previous bar `i` at index `i + 1`. When `reducedMotion` is
 * `true`, returns a calm static profile independent of `tick`.
 *
 * @param barCount - Number of bars to produce.
 * @param tick - Monotonic animation tick index.
 * @param reducedMotion - Whether to return a static reduced-motion profile.
 * @returns Normalized amplitude bars in `[0, 1]` ordered newest (left) to oldest (right).
 */
export function sampleSimulatedLevels(
  barCount: number,
  tick: number,
  reducedMotion = false,
): number[] {
  const count = Math.max(1, Math.trunc(barCount));
  if (reducedMotion) {
    return buildCalmProfile(count, 0.42);
  }
  return Array.from({ length: count }, (_, i) => sampleSimulatedAmplitude(tick - i));
}

/**
 * Computes a single normalized live voice amplitude in `[0, 1]` from a Web Audio
 * `AnalyserNode`. Prefers time-domain RMS (`getByteTimeDomainData`) so full speech
 * loudness is captured without FFT bin bias, falling back to speech-band
 * `getByteFrequencyData` when time-domain sampling is unavailable.
 *
 * @param analyser - Active Web Audio `AnalyserNode`.
 * @param buffer - Reusable byte buffer sized for the analyser.
 * @returns Normalized amplitude in `[0, 1]`.
 */
export function sampleAnalyserAmplitude(analyser: AnalyserNode, buffer: Uint8Array): number {
  if (buffer.length === 0) {
    return 0;
  }
  if (typeof analyser.getByteTimeDomainData === "function") {
    analyser.getByteTimeDomainData(buffer as Uint8Array<ArrayBuffer>);
    const sampleCount = Math.min(
      buffer.length,
      analyser.fftSize > 0 ? analyser.fftSize : buffer.length,
    );
    let sumSq = 0;
    for (let i = 0; i < sampleCount; i += 1) {
      const centered = ((buffer[i] ?? 128) - 128) / 128;
      sumSq += centered * centered;
    }
    const rms = Math.sqrt(sumSq / sampleCount);
    const gated = Math.max(0, rms - 0.012);
    if (gated <= 0) {
      return 0;
    }
    const compressed = Math.pow(Math.min(1, gated * 4.5), 0.72);
    return Number(Math.min(1, Math.max(0, compressed)).toFixed(3));
  }
  if (typeof analyser.getByteFrequencyData === "function") {
    analyser.getByteFrequencyData(buffer as Uint8Array<ArrayBuffer>);
    const usableBins = Math.min(
      buffer.length,
      analyser.frequencyBinCount > 0 ? analyser.frequencyBinCount : buffer.length,
    );
    const speechBins = Math.max(1, Math.ceil(usableBins * 0.4));
    let sumSq = 0;
    for (let i = 0; i < speechBins; i += 1) {
      const norm = (buffer[i] ?? 0) / 255;
      sumSq += norm * norm;
    }
    const rms = Math.sqrt(sumSq / speechBins);
    const level = Math.pow(Math.min(1, rms * 1.4), 0.75);
    return Number(Math.min(1, Math.max(0, level)).toFixed(3));
  }
  return 0;
}

/**
 * Allocates a byte buffer sized appropriately for {@link sampleAnalyserAmplitude}.
 *
 * @param analyser - Active Web Audio `AnalyserNode`.
 * @returns A `Uint8Array` ready for time-domain or frequency sampling.
 */
export function createAnalyserBuffer(analyser: AnalyserNode): Uint8Array {
  if (typeof analyser.getByteTimeDomainData === "function") {
    return new Uint8Array(Math.max(1, analyser.fftSize || 256));
  }
  return new Uint8Array(Math.max(1, analyser.frequencyBinCount || 128));
}

/** Stateful left-to-right scrolling waveform history buffer. */
export interface WaveformHistory {
  /**
   * Records a live amplitude reading in `[0, 1]` and returns a new bar snapshot
   * when the step interval elapses, or `null` while still accumulating peaks.
   */
  push(amplitude: number, nowMs: number, reducedMotion?: boolean): readonly number[] | null;
  /** Returns the current bars ordered newest (left) to oldest (right). */
  current(): readonly number[];
  /** Resets all bars and peak state to silence. */
  reset(): void;
}

/**
 * Creates a scrolling time-series waveform buffer that shifts new live voice
 * amplitude samples in from the left (`index 0`) and flows them across to the
 * right edge. Under `reducedMotion`, slows updates and avoids horizontal flow.
 *
 * @param barCount - Number of waveform bars tracked in the window.
 * @returns A {@link WaveformHistory} instance.
 */
export function createWaveformHistory(barCount: number): WaveformHistory {
  const count = Math.max(1, Math.trunc(barCount));
  let bars: number[] = Array.from({ length: count }, () => 0);
  let lastStepAt: number | null = null;
  let windowPeak = 0;
  let prevHead = 0;

  const push = (
    amplitude: number,
    nowMs: number,
    reducedMotion = false,
  ): readonly number[] | null => {
    const clamped = Number.isFinite(amplitude) ? Math.min(1, Math.max(0, amplitude)) : 0;
    if (clamped > windowPeak) {
      windowPeak = clamped;
    }

    const interval = reducedMotion ? REDUCED_MOTION_STEP_MS : WAVEFORM_STEP_MS;
    if (lastStepAt !== null && nowMs - lastStepAt < interval) {
      return null;
    }

    const isFirst = lastStepAt === null;
    lastStepAt = nowMs;
    const sample = windowPeak;
    windowPeak = 0;

    if (reducedMotion) {
      prevHead = sample;
      bars = buildCalmProfile(count, sample);
      return [...bars];
    }

    const smoothed = isFirst || sample >= prevHead ? sample : sample * 0.65 + prevHead * 0.35;
    prevHead = Number(Math.min(1, Math.max(0, smoothed)).toFixed(3));
    bars = [prevHead, ...bars.slice(0, count - 1)];
    return [...bars];
  };

  const current = (): readonly number[] => [...bars];

  const reset = (): void => {
    bars = Array.from({ length: count }, () => 0);
    lastStepAt = null;
    windowPeak = 0;
    prevHead = 0;
  };

  return { push, current, reset };
}

/**
 * Resolves the browser `AudioContext` constructor, including Safari's prefixed fallback.
 *
 * @returns `AudioContext` constructor when available, otherwise `undefined`.
 */
export function getAudioContextConstructor(): (typeof AudioContext) | undefined {
  const g = globalThis as {
    AudioContext?: typeof AudioContext;
    webkitAudioContext?: typeof AudioContext;
  };
  return typeof g.AudioContext === "function"
    ? g.AudioContext
    : typeof g.webkitAudioContext === "function"
      ? g.webkitAudioContext
      : undefined;
}

/** Internal options for {@link createAudioLevelMeter}. */
export interface AudioLevelMeterOptions {
  /** Number of waveform bars sampled per update. @default 16 */
  barCount?: number;
  /** Whether to request a microphone stream for real `AnalyserNode` metering. @default true */
  acquireMic?: boolean;
  /** Called on each level sample update with values in `[0, 1]`. */
  onLevels: (levels: readonly number[]) => void;
  /** Called on each elapsed tick with elapsed milliseconds. */
  onElapsedMs: (elapsedMs: number) => void;
}

/** Handle returned by {@link createAudioLevelMeter}. */
export interface AudioLevelMeter {
  /** Starts elapsed timing and live (or simulated) waveform metering. */
  start(): Promise<void>;
  /** Stops timing, disconnects audio nodes, and releases microphone tracks. */
  stop(): void;
}

/**
 * Creates a leak-free live audio level meter backed by `AnalyserNode` when
 * microphone access and `AudioContext` are available, falling back seamlessly
 * to deterministic left-to-right simulated waveform levels otherwise.
 *
 * @param options - Bar count and reactive update callbacks.
 * @returns An {@link AudioLevelMeter} handle.
 */
export function createAudioLevelMeter(options: AudioLevelMeterOptions): AudioLevelMeter {
  const barCount = Math.max(1, Math.trunc(options.barCount ?? DEFAULT_BAR_COUNT));
  const acquireMic = options.acquireMic ?? true;

  let activeToken = 0;
  let startedAt = 0;
  let simulatedTick = 0;
  let stream: MediaStream | undefined;
  let audioCtx: AudioContext | undefined;
  let sourceNode: MediaStreamAudioSourceNode | undefined;
  let elapsedTimer: ReturnType<typeof setInterval> | undefined;
  let rafId: number | undefined;

  const stopTracks = (target: MediaStream | undefined): void => {
    if (!target) {
      return;
    }
    try {
      for (const track of target.getTracks()) {
        try {
          track.stop();
        } catch {
          // Ignore individual track stop errors during teardown.
        }
      }
    } catch {
      // Ignore getTracks errors on synthetic streams.
    }
  };

  const cleanup = (): void => {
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
          void res.catch(() => undefined);
        }
      } catch {
        // Ignore close errors during teardown.
      }
      audioCtx = undefined;
    }
    stopTracks(stream);
    stream = undefined;
  };

  const start = async (): Promise<void> => {
    cleanup();
    const token = ++activeToken;
    startedAt = Date.now();
    simulatedTick = 0;
    const history = createWaveformHistory(barCount);
    options.onElapsedMs(0);
    options.onLevels(sampleSimulatedLevels(barCount, 0, prefersReducedMotion()));

    let analyser: AnalyserNode | undefined;
    let sampleBuffer: Uint8Array | undefined;

    const getUserMedia =
      acquireMic &&
      typeof navigator !== "undefined" &&
      typeof navigator.mediaDevices?.getUserMedia === "function"
        ? navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices)
        : undefined;
    const AudioCtxCtor = acquireMic ? getAudioContextConstructor() : undefined;

    // Start the elapsed clock right away so timing stays responsive even while mic prompts resolve.
    elapsedTimer = setInterval(() => {
      if (token !== activeToken) {
        return;
      }
      const now = Date.now();
      options.onElapsedMs(Math.max(0, now - startedAt));
      if (!analyser || !sampleBuffer) {
        simulatedTick += 1;
        options.onLevels(sampleSimulatedLevels(barCount, simulatedTick, prefersReducedMotion()));
      } else if (typeof requestAnimationFrame !== "function") {
        const amp = sampleAnalyserAmplitude(analyser, sampleBuffer);
        const next = history.push(amp, now, prefersReducedMotion());
        if (next) {
          options.onLevels(next);
        }
      }
    }, WAVEFORM_STEP_MS);

    if (!getUserMedia || !AudioCtxCtor) {
      return;
    }

    try {
      const acquired = await getUserMedia({ audio: true });
      if (token !== activeToken) {
        stopTracks(acquired);
        return;
      }
      stream = acquired;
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
      history.reset();
      const firstLevels = history.push(
        sampleAnalyserAmplitude(analyser, sampleBuffer),
        Date.now(),
        prefersReducedMotion(),
      );
      if (firstLevels) {
        options.onLevels(firstLevels);
      }

      if (typeof requestAnimationFrame === "function") {
        const activeAnalyser = analyser;
        const activeBuffer = sampleBuffer;
        const sampleFrame = (): void => {
          if (token !== activeToken) {
            return;
          }
          const amp = sampleAnalyserAmplitude(activeAnalyser, activeBuffer);
          const next = history.push(amp, Date.now(), prefersReducedMotion());
          if (next) {
            options.onLevels(next);
          }
          rafId = requestAnimationFrame(sampleFrame);
        };
        rafId = requestAnimationFrame(sampleFrame);
      }
    } catch {
      // Never fail speech recognition if mic metering is denied or unavailable; stay on simulated waves.
      if (token === activeToken) {
        if (sourceNode) {
          try {
            sourceNode.disconnect();
          } catch {
            // Ignore disconnect errors.
          }
          sourceNode = undefined;
        }
        if (audioCtx) {
          try {
            const res = audioCtx.close();
            if (res && typeof res.catch === "function") {
              void res.catch(() => undefined);
            }
          } catch {
            // Ignore close errors.
          }
          audioCtx = undefined;
        }
        stopTracks(stream);
        stream = undefined;
        analyser = undefined;
        sampleBuffer = undefined;
      }
    }
  };

  const stop = (): void => {
    activeToken += 1;
    cleanup();
  };

  return { start, stop };
}

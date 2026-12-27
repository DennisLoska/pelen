const DEFAULT_BAR_COUNT = 16;
const TICK_INTERVAL_MS = 100;

/**
 * Generates deterministic simulated waveform bars in `[0, 1]` for environments
 * without Web Audio `AnalyserNode` access.
 *
 * @param barCount - Number of bars to produce.
 * @param tick - Monotonic animation tick index.
 * @returns Normalized amplitude bars in `[0, 1]`.
 */
export function sampleSimulatedLevels(barCount: number, tick: number): number[] {
  const count = Math.max(1, Math.trunc(barCount));
  const phase = tick * 0.45;
  return Array.from({ length: count }, (_, i) => {
    const envelope = 0.4 + 0.6 * Math.sin(((i + 0.5) / count) * Math.PI);
    const wave = 0.5 + 0.5 * Math.sin(i * 0.75 + phase);
    return Number(Math.min(1, Math.max(0.08, (0.15 + 0.85 * wave) * envelope)).toFixed(3));
  });
}

function sampleAnalyserLevels(
  analyser: AnalyserNode,
  buffer: Uint8Array,
  barCount: number,
): number[] {
  analyser.getByteFrequencyData(buffer as Uint8Array<ArrayBuffer>);
  const binCount = buffer.length;
  if (binCount === 0) {
    return Array.from({ length: barCount }, () => 0);
  }
  const stride = Math.max(1, Math.floor(binCount / barCount));
  const out: number[] = [];
  for (let i = 0; i < barCount; i += 1) {
    const start = Math.min(binCount - 1, i * stride);
    const end = Math.min(binCount, start + stride);
    let sum = 0;
    for (let j = start; j < end; j += 1) {
      sum += buffer[j] ?? 0;
    }
    const avg = end > start ? sum / ((end - start) * 255) : 0;
    out.push(Number(Math.min(1, Math.max(0, avg)).toFixed(3)));
  }
  return out;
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
 * to deterministic simulated waveform levels otherwise.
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
    options.onElapsedMs(0);
    options.onLevels(sampleSimulatedLevels(barCount, 0));

    let analyser: AnalyserNode | undefined;
    let freqBuffer: Uint8Array | undefined;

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
      options.onElapsedMs(Math.max(0, Date.now() - startedAt));
      if (!analyser || !freqBuffer) {
        simulatedTick += 1;
        options.onLevels(sampleSimulatedLevels(barCount, simulatedTick));
      }
    }, TICK_INTERVAL_MS);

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
      freqBuffer = new Uint8Array(analyser.frequencyBinCount);
      options.onLevels(sampleAnalyserLevels(analyser, freqBuffer, barCount));

      if (typeof requestAnimationFrame === "function") {
        const activeAnalyser = analyser;
        const activeBuffer = freqBuffer;
        const sampleFrame = (): void => {
          if (token !== activeToken) {
            return;
          }
          options.onLevels(sampleAnalyserLevels(activeAnalyser, activeBuffer, barCount));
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
        freqBuffer = undefined;
      }
    }
  };

  const stop = (): void => {
    activeToken += 1;
    cleanup();
  };

  return { start, stop };
}

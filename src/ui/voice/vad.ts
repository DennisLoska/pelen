/**
 * Pure, deterministic Voice Activity Detection (VAD) state machine and PCM/WAV helpers.
 *
 * Operates strictly on mono `Float32Array` audio frames without DOM, microphone, or timer
 * dependencies so utterance boundaries are repeatable across tests and runtimes.
 */

/** Frame duration in milliseconds processed per VAD step. */
export const VAD_FRAME_MS = 20;
/** Audio kept before speech onset so the opening phoneme is not clipped. */
export const VAD_PRE_ROLL_MS = 300;
/** Consecutive voiced duration required before confirming speech start. */
export const VAD_ATTACK_MS = 150;
/** Silence duration required after speech before completing an utterance. */
export const VAD_HANGOVER_MS = 700;
/** Maximum duration of a single utterance before splitting and emitting. */
export const VAD_MAX_UTTERANCE_MS = 8_000;
/** Rolling window duration used to estimate the ambient noise floor. */
export const VAD_NOISE_WINDOW_MS = 3_000;

const MAX_EARLY_FLOOR = 0.01;
const ENOUGH_SOUND = 0.7;
const PAUSE_MS = 30;
const DIGITAL_SILENCE = 1e-5;
const RELEASE_RATIO = 0.6;
const SMOOTHED_FRAMES = 3;
const GATE_MS = 400;
const ONSET_FRAMES = 3;

/** Internal phase of a {@link VoiceActivityDetector}. */
export type VadPhase = "silence" | "attack" | "speech" | "hangover";

/** Event emitted by {@link VoiceActivityDetector.push}. */
export type VadEvent =
  /** Speech attack passed; the user is actively speaking. */
  | { readonly type: "speech-start" }
  /** Completed utterance including its pre-roll at the input sample rate. */
  | {
      /** Event discriminator for a completed utterance. */
      readonly type: "utterance";
      /** Captured mono PCM samples including pre-roll at the input sample rate. */
      readonly samples: Float32Array;
      /** Reason the utterance ended (`"silence"` after hangover or `"max-length"` cap). */
      readonly reason: "silence" | "max-length";
    }
  /** A candidate burst was rejected as steady background noise. */
  | { readonly type: "rejected" };

/** Configuration for {@link createVoiceActivityDetector}. */
export interface VoiceActivityDetectorOptions {
  /** Input PCM sample rate in Hz (must be a positive finite number). */
  readonly sampleRate: number;
  /**
   * Detection sensitivity from `0` (only loud speech) to `1` (whispers).
   * @default 0.5
   */
  readonly sensitivity?: number;
}

/** Deterministic Voice Activity Detector instance created by {@link createVoiceActivityDetector}. */
export interface VoiceActivityDetector {
  /** Feeds an arbitrary-length chunk of mono PCM samples and returns emitted VAD events. */
  push(samples: Float32Array): VadEvent[];
  /** Updates detection sensitivity in `[0, 1]` without discarding noise history. */
  setSensitivity(sensitivity: number): void;
  /** Clears buffered audio and returns to `"silence"`. */
  reset(): void;
  /** Current detector phase. */
  readonly phase: VadPhase;
  /** RMS amplitude of the most recent frame in `[0, 1]`. */
  readonly level: number;
  /** Estimated ambient noise floor RMS. */
  readonly noiseFloor: number;
  /** Effective RMS threshold currently required to trigger speech. */
  readonly threshold: number;
}

/**
 * Computes root-mean-square (RMS) energy of a mono PCM sample buffer.
 *
 * @param samples - Mono PCM samples in `[-1, 1]`.
 * @returns RMS amplitude, or `0` for an empty buffer.
 * @example
 * ```ts
 * import { computePcmRms } from "@pelen/kit/ui";
 *
 * computePcmRms(new Float32Array([0.5, -0.5])); // 0.5
 * ```
 */
export function computePcmRms(samples: Float32Array): number {
  if (samples.length === 0) return 0;
  let sum = 0;
  for (let i = 0; i < samples.length; i += 1) {
    const sample = samples[i]!;
    sum += sample * sample;
  }
  return Math.sqrt(sum / samples.length);
}

/**
 * Maps a linear RMS amplitude to a perceptual `[0, 1]` loudness meter value (`-55 dB` to `-15 dB`).
 *
 * @param level - Linear RMS amplitude.
 * @returns Normalized perceptual loudness in `[0, 1]`.
 * @example
 * ```ts
 * import { pcmLevelToLoudness } from "@pelen/kit/ui";
 *
 * pcmLevelToLoudness(0.05);
 * ```
 */
export function pcmLevelToLoudness(level: number): number {
  if (!Number.isFinite(level) || level <= 0) return 0;
  return Math.min(1, Math.max(0, (20 * Math.log10(level) + 55) / 40));
}

/**
 * Encodes mono `Float32Array` PCM samples into a 16-bit uncompressed `audio/wav` `Blob`.
 *
 * Used by continuous VAD when forwarding detected utterances to server-side Provider API
 * transcription endpoints.
 *
 * @param samples - Mono PCM samples in `[-1, 1]`.
 * @param sampleRate - Sample rate in Hz (for example `16000`).
 * @returns A `Blob` with MIME type `"audio/wav"`.
 * @example
 * ```ts
 * import { encodePcmToWavBlob } from "@pelen/kit/ui";
 *
 * const wav = encodePcmToWavBlob(new Float32Array(1600), 16000);
 * ```
 */
export function encodePcmToWavBlob(samples: Float32Array, sampleRate: number): Blob {
  const safeRate = Number.isFinite(sampleRate) && sampleRate > 0 ? Math.round(sampleRate) : 16_000;
  const dataBytes = samples.length * 2;
  const buffer = new ArrayBuffer(44 + dataBytes);
  const view = new DataView(buffer);

  const writeAscii = (offset: number, text: string): void => {
    for (let i = 0; i < text.length; i += 1) {
      view.setUint8(offset + i, text.charCodeAt(i));
    }
  };

  writeAscii(0, "RIFF");
  view.setUint32(4, 36 + dataBytes, true);
  writeAscii(8, "WAVE");
  writeAscii(12, "fmt ");
  view.setUint32(16, 16, true); // PCM format chunk size
  view.setUint16(20, 1, true); // PCM format = 1
  view.setUint16(22, 1, true); // mono
  view.setUint32(24, safeRate, true);
  view.setUint32(28, safeRate * 2, true); // byte rate
  view.setUint16(32, 2, true); // block align
  view.setUint16(34, 16, true); // bits per sample
  writeAscii(36, "data");
  view.setUint32(40, dataBytes, true);

  let offset = 44;
  for (let i = 0; i < samples.length; i += 1) {
    const raw = samples[i]!;
    const clamped = Number.isFinite(raw) ? Math.max(-1, Math.min(1, raw)) : 0;
    const pcm16 = clamped < 0 ? Math.round(clamped * 0x8000) : Math.round(clamped * 0x7fff);
    view.setInt16(offset, pcm16, true);
    offset += 2;
  }

  return new Blob([buffer], { type: "audio/wav" });
}

const framesIn = (ms: number): number => Math.ceil(ms / VAD_FRAME_MS);

function concatFloat32(parts: readonly Float32Array[]): Float32Array {
  let total = 0;
  for (let i = 0; i < parts.length; i += 1) {
    total += parts[i]!.length;
  }
  const joined = new Float32Array(total);
  let offset = 0;
  for (let i = 0; i < parts.length; i += 1) {
    const part = parts[i]!;
    joined.set(part, offset);
    offset += part.length;
  }
  return joined;
}

/**
 * Creates a pure adaptive Voice Activity Detector state machine.
 *
 * Tracks a rolling ambient noise floor so steady background noise (such as fans) is rejected
 * while speech bursts emit `"speech-start"` followed by `"utterance"` once silence resumes
 * or {@link VAD_MAX_UTTERANCE_MS} is reached.
 *
 * @param options - Input sample rate and optional sensitivity in `[0, 1]`.
 * @returns A {@link VoiceActivityDetector} instance.
 * @example
 * ```ts
 * import { createVoiceActivityDetector } from "@pelen/kit/ui";
 *
 * const vad = createVoiceActivityDetector({ sampleRate: 16000, sensitivity: 0.5 });
 * const events = vad.push(new Float32Array(320));
 * ```
 */
export function createVoiceActivityDetector(
  options: VoiceActivityDetectorOptions,
): VoiceActivityDetector {
  const { sampleRate } = options;
  if (!Number.isFinite(sampleRate) || sampleRate <= 0) {
    throw new RangeError(`Invalid sample rate: ${sampleRate}`);
  }
  const frameSize = Math.max(1, Math.round((sampleRate * VAD_FRAME_MS) / 1000));
  const pauseSize = Math.max(1, Math.round((sampleRate * PAUSE_MS) / 1000));

  let ratio = 0;
  let minimum = 0;
  let phase: VadPhase = "silence";
  let level = 0;
  let rest = new Float32Array(0);
  let recent: number[] = [];
  let history: Array<number | null> = [];
  let preRoll: Float32Array[] = [];
  let segment: Float32Array[] = [];
  let segmentLevels: number[] = [];
  let attack = 0;
  let silentFrames = 0;
  let silentSamples = 0;
  let framesSincePause = Number.POSITIVE_INFINITY;
  let gated = false;
  let carried = 0;

  const setSensitivity = (sensitivity: number): void => {
    const value = Number.isFinite(sensitivity) ? Math.min(1, Math.max(0, sensitivity)) : 0.5;
    ratio = 5 - 3.2 * value;
    minimum = 0.03 * 10 ** -value;
  };
  setSensitivity(options.sensitivity ?? 0.5);

  const soundFloor = (): number => {
    const levels = history.filter((value): value is number => value !== null);
    if (levels.length === 0) return 0;
    const quietest = Math.min(...levels);
    return levels.length < framesIn(VAD_NOISE_WINDOW_MS) * ENOUGH_SOUND
      ? Math.min(quietest, MAX_EARLY_FLOOR)
      : quietest;
  };

  const beganInSilence = (): boolean => {
    const before = history.slice(-framesIn(GATE_MS) - ONSET_FRAMES - 1, -1);
    const sounds = before.filter((value) => value !== null).length;
    return sounds < before.length && sounds <= ONSET_FRAMES;
  };

  const noiseFloor = (): number => {
    const paused = framesSincePause < framesIn(VAD_NOISE_WINDOW_MS);
    const headset = (gated && paused) || (phase === "silence" && beganInSilence());
    return headset ? Math.min(soundFloor(), MAX_EARLY_FLOOR) : soundFloor();
  };

  const threshold = (): number => Math.max(minimum, noiseFloor() * ratio);

  const measure = (frame: Float32Array): void => {
    level = computePcmRms(frame);
    framesSincePause += 1;
    for (let i = 0; i < frame.length; i += 1) {
      silentSamples = Math.abs(frame[i]!) < DIGITAL_SILENCE ? silentSamples + 1 : 0;
      if (silentSamples >= pauseSize) framesSincePause = 0;
    }
    let smoothed: number | null = null;
    if (level >= DIGITAL_SILENCE) {
      recent = [...recent, level].slice(-SMOOTHED_FRAMES);
      let sum = 0;
      for (let i = 0; i < recent.length; i += 1) sum += recent[i]!;
      smoothed = sum / recent.length;
    }
    history = [...history, smoothed].slice(-framesIn(VAD_NOISE_WINDOW_MS));
  };

  const resetSegment = (keep: readonly Float32Array[]): void => {
    phase = "silence";
    preRoll = keep.slice(-framesIn(VAD_PRE_ROLL_MS));
    segment = [];
    segmentLevels = [];
    attack = 0;
    silentFrames = 0;
    gated = carried > 0;
  };

  const finish = (reason: "silence" | "max-length"): VadEvent => {
    const limit = threshold();
    let voiced = 0;
    for (let i = 0; i < segmentLevels.length; i += 1) {
      if (segmentLevels[i]! >= limit) voiced += 1;
    }
    const samples = concatFloat32(segment);
    const accepted = voiced >= framesIn(VAD_ATTACK_MS);
    carried = accepted && gated && reason === "max-length" ? framesIn(GATE_MS) : 0;
    resetSegment([]);
    return accepted ? { type: "utterance", samples, reason } : { type: "rejected" };
  };

  const step = (frame: Float32Array): VadEvent | null => {
    measure(frame);
    const start = threshold();
    if (phase === "silence") {
      if (level < start) {
        preRoll = [...preRoll, frame].slice(-framesIn(VAD_PRE_ROLL_MS));
        if (carried > 0) gated = --carried > 0;
        return null;
      }
      phase = "attack";
      gated = carried > 0 || beganInSilence();
      segment = preRoll;
      preRoll = [];
    }

    segment.push(frame);
    segmentLevels.push(level);

    if (phase === "attack") {
      attack += level >= start * RELEASE_RATIO ? 1 : -1;
      if (attack <= 0) {
        resetSegment(segment);
      } else if (attack >= framesIn(VAD_ATTACK_MS)) {
        phase = "speech";
        return { type: "speech-start" };
      }
      return null;
    }

    silentFrames = level >= start * RELEASE_RATIO ? 0 : silentFrames + 1;
    phase = silentFrames > 0 ? "hangover" : "speech";
    if (silentFrames >= framesIn(VAD_HANGOVER_MS)) return finish("silence");
    if (segment.length >= framesIn(VAD_MAX_UTTERANCE_MS)) return finish("max-length");
    return null;
  };

  return {
    push(samples) {
      const input = concatFloat32([rest, samples]);
      const events: VadEvent[] = [];
      let offset = 0;
      for (; offset + frameSize <= input.length; offset += frameSize) {
        const event = step(input.slice(offset, offset + frameSize));
        if (event) events.push(event);
      }
      rest = input.slice(offset);
      return events;
    },
    setSensitivity,
    reset() {
      rest = new Float32Array(0);
      recent = [];
      history = [];
      level = 0;
      silentSamples = 0;
      framesSincePause = Number.POSITIVE_INFINITY;
      carried = 0;
      resetSegment([]);
    },
    get phase() {
      return phase;
    },
    get level() {
      return level;
    },
    get noiseFloor() {
      return noiseFloor();
    },
    get threshold() {
      return threshold();
    },
  };
}

import { getAudioContextConstructor } from "./audio-levels.js";

/** Extracted 2D log-mel spectrogram tensor in row-major `[numMels, numFrames]` layout. */
export interface LogMelSpectrogram {
  /** Flattened float32 features ordered as `[melBin * numFrames + frameIndex]`. */
  readonly data: Float32Array;
  /** Number of mel frequency bins (first tensor dimension). */
  readonly numMels: number;
  /** Number of time frames (second tensor dimension). */
  readonly numFrames: number;
  /** Number of valid (unpadded) frames. */
  readonly validFrames: number;
}

/** Options for {@link createMelFilterbank}. */
export interface MelFilterbankOptions {
  /** Sample rate of the audio signal in Hz. */
  sampleRate: number;
  /** FFT size used to produce the power spectrum. */
  nFft: number;
  /** Number of mel filterbank channels. */
  numMels: number;
  /** Lowest frequency edge in Hz. @default 0 */
  fMin?: number;
  /** Highest frequency edge in Hz. @default undefined */
  fMax?: number;
  /** Mel scale formula (`"slaney"` matches NeMo/Whisper; `"htk"` is classic HTK). @default "slaney" */
  scale?: "slaney" | "htk";
  /** Area normalization mode. @default "slaney" */
  norm?: "slaney" | "none";
}

/** Options for {@link extractParakeetLogMelFeatures}. */
export interface ParakeetFeatureOptions {
  /** Input sample rate in Hz. @default 16000 */
  sampleRate?: number;
  /** Number of mel bins (`128` for `nemo128`). @default 128 */
  numMels?: number;
  /** FFT size. @default 512 */
  nFft?: number;
  /** Analysis window length in samples (25 ms at 16 kHz). @default 400 */
  winLength?: number;
  /** Hop length in samples between frames (10 ms at 16 kHz). @default 160 */
  hopLength?: number;
  /** Pre-emphasis coefficient (`0` disables pre-emphasis). @default 0.97 */
  preemphasis?: number;
  /** Additive guard added before natural logarithm. @default 5.960464477539063e-8 */
  logZeroGuard?: number;
}

/** Options for {@link extractWhisperLogMelFeatures}. */
export interface WhisperFeatureOptions {
  /** Input sample rate in Hz. @default 16000 */
  sampleRate?: number;
  /** Number of mel bins (`80` for base/tiny). @default 80 */
  numMels?: number;
  /** FFT size. @default 400 */
  nFft?: number;
  /** Hop length in samples between frames. @default 160 */
  hopLength?: number;
  /** Fixed audio chunk duration in seconds. @default 30 */
  chunkLengthSec?: number;
}

/**
 * Mixes one or more PCM channel buffers into a single mono `Float32Array`.
 *
 * @param channels - Array of equal-length per-channel sample buffers.
 * @returns A newly allocated mono `Float32Array`.
 * @example
 * ```ts
 * import { mixToMono } from "@pelen/kit/ui";
 *
 * const mono = mixToMono([new Float32Array([1, 0]), new Float32Array([0, 1])]);
 * ```
 */
export function mixToMono(channels: readonly Float32Array[]): Float32Array {
  if (channels.length === 0) {
    return new Float32Array(0);
  }
  const first = channels[0]!;
  if (channels.length === 1) {
    return first.slice();
  }
  const length = first.length;
  const out = new Float32Array(length);
  const invCount = 1 / channels.length;
  for (let i = 0; i < length; i += 1) {
    let sum = 0;
    for (let c = 0; c < channels.length; c += 1) {
      sum += channels[c]?.[i] ?? 0;
    }
    out[i] = sum * invCount;
  }
  return out;
}

function lowPassDownsample(samples: Float32Array, cutoffRatio: number): Float32Array {
  const halfTaps = 7;
  const kernelSize = halfTaps * 2 + 1;
  const kernel = new Float32Array(kernelSize);
  let kernelSum = 0;
  for (let k = -halfTaps; k <= halfTaps; k += 1) {
    const window = 0.54 + 0.46 * Math.cos((Math.PI * k) / halfTaps);
    const sinc =
      k === 0
        ? 2 * cutoffRatio
        : Math.sin(2 * Math.PI * cutoffRatio * k) / (Math.PI * k);
    const coeff = sinc * window;
    kernel[k + halfTaps] = coeff;
    kernelSum += coeff;
  }
  for (let k = 0; k < kernelSize; k += 1) {
    kernel[k] = kernel[k]! / kernelSum;
  }

  const out = new Float32Array(samples.length);
  for (let i = 0; i < samples.length; i += 1) {
    let acc = 0;
    for (let k = -halfTaps; k <= halfTaps; k += 1) {
      const idx = i + k;
      const sample = idx < 0 ? samples[0]! : idx >= samples.length ? samples[samples.length - 1]! : samples[idx]!;
      acc += sample * kernel[k + halfTaps]!;
    }
    out[i] = acc;
  }
  return out;
}

/**
 * Resamples mono PCM audio to a target sample rate using a Hamming-windowed sinc
 * anti-aliasing prefilter when downsampling followed by linear interpolation.
 *
 * @param samples - Mono input PCM samples.
 * @param inputSampleRate - Sample rate of `samples` in Hz.
 * @param targetSampleRate - Desired output sample rate in Hz.
 * @returns Resampled mono `Float32Array` (copy when rates match).
 * @remarks Throws a `RangeError` if either sample rate is not finite and positive.
 * @example
 * ```ts
 * import { resamplePcm } from "@pelen/kit/ui";
 *
 * const pcm16k = resamplePcm(new Float32Array(4800), 48_000, 16_000);
 * ```
 */
export function resamplePcm(
  samples: Float32Array,
  inputSampleRate: number,
  targetSampleRate: number,
): Float32Array {
  if (!Number.isFinite(inputSampleRate) || inputSampleRate <= 0) {
    throw new RangeError(`Invalid inputSampleRate: ${inputSampleRate}`);
  }
  if (!Number.isFinite(targetSampleRate) || targetSampleRate <= 0) {
    throw new RangeError(`Invalid targetSampleRate: ${targetSampleRate}`);
  }
  if (samples.length === 0) {
    return new Float32Array(0);
  }
  if (inputSampleRate === targetSampleRate) {
    return samples.slice();
  }

  const ratio = inputSampleRate / targetSampleRate;
  const source = ratio > 1 ? lowPassDownsample(samples, Math.min(0.45, 0.45 / ratio)) : samples;
  const outLength = Math.max(1, Math.round(samples.length / ratio));
  const out = new Float32Array(outLength);
  const maxIndex = source.length - 1;

  for (let i = 0; i < outLength; i += 1) {
    const pos = i * ratio;
    const left = Math.min(maxIndex, Math.floor(pos));
    const right = Math.min(maxIndex, left + 1);
    const frac = pos - left;
    out[i] = source[left]! * (1 - frac) + source[right]! * frac;
  }
  return out;
}

/**
 * Decodes an encoded audio `Blob` via `AudioContext.decodeAudioData`, mixes it
 * down to mono, and resamples it to `targetSampleRate` (default 16 kHz).
 *
 * @param blob - Recorded or uploaded audio `Blob`.
 * @param targetSampleRate - Output sample rate in Hz.
 * @param audioContextFactory - Optional `AudioContext` factory for tests.
 * @returns Resolves to mono float32 PCM samples at `targetSampleRate`.
 * @remarks Rejects with an `Error` if `AudioContext` is unavailable or decoding fails.
 * @example
 * ```ts
 * import { decodeAudioBlobToPcm } from "@pelen/kit/ui";
 *
 * async function load(blob: Blob) {
 *   return await decodeAudioBlobToPcm(blob, 16_000);
 * }
 * ```
 */
export async function decodeAudioBlobToPcm(
  blob: Blob,
  targetSampleRate = 16_000,
  audioContextFactory?: () => Pick<AudioContext, "decodeAudioData" | "close">,
): Promise<Float32Array> {
  const createCtx =
    audioContextFactory ??
    (() => {
      const Ctor = getAudioContextConstructor();
      if (!Ctor) {
        throw new Error("AudioContext is not available to decode audio in this environment.");
      }
      return new Ctor();
    });

  const arrayBuffer = await blob.arrayBuffer();
  const ctx = createCtx();
  try {
    const decoded = await ctx.decodeAudioData(arrayBuffer.slice(0));
    const channels: Float32Array[] = [];
    for (let c = 0; c < decoded.numberOfChannels; c += 1) {
      channels.push(decoded.getChannelData(c));
    }
    const mono = mixToMono(channels);
    return resamplePcm(mono, decoded.sampleRate, targetSampleRate);
  } finally {
    try {
      const closeResult = ctx.close();
      if (closeResult && typeof closeResult.catch === "function") {
        await closeResult.catch(() => undefined);
      }
    } catch {
      // Ignore AudioContext close errors during teardown.
    }
  }
}

function nextPowerOfTwo(n: number): number {
  let p = 1;
  while (p < n) {
    p <<= 1;
  }
  return p;
}

/** In-place iterative radix-2 Cooley-Tukey complex FFT (inverse=true scales by 1/N). */
function radix2Fft(re: Float64Array, im: Float64Array, inverse: boolean): void {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i += 1) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) {
      j ^= bit;
    }
    j ^= bit;
    if (i < j) {
      const tr = re[i]!;
      re[i] = re[j]!;
      re[j] = tr;
      const ti = im[i]!;
      im[i] = im[j]!;
      im[j] = ti;
    }
  }

  const sign = inverse ? 1 : -1;
  for (let len = 2; len <= n; len <<= 1) {
    const half = len >> 1;
    const angle = (sign * 2 * Math.PI) / len;
    const wStepRe = Math.cos(angle);
    const wStepIm = Math.sin(angle);
    for (let start = 0; start < n; start += len) {
      let wRe = 1;
      let wIm = 0;
      for (let k = 0; k < half; k += 1) {
        const even = start + k;
        const odd = even + half;
        const oddRe = re[odd]!;
        const oddIm = im[odd]!;
        const tRe = wRe * oddRe - wIm * oddIm;
        const tIm = wRe * oddIm + wIm * oddRe;
        re[odd] = re[even]! - tRe;
        im[odd] = im[even]! - tIm;
        re[even] = re[even]! + tRe;
        im[even] = im[even]! + tIm;
        const nextWRe = wRe * wStepRe - wIm * wStepIm;
        wIm = wRe * wStepIm + wIm * wStepRe;
        wRe = nextWRe;
      }
    }
  }

  if (inverse) {
    const invN = 1 / n;
    for (let i = 0; i < n; i += 1) {
      re[i] = re[i]! * invN;
      im[i] = im[i]! * invN;
    }
  }
}

interface RfftPlan {
  readonly nFft: number;
  readonly bins: number;
  computePower(frame: Float64Array, outPower: Float64Array): void;
}

function createRfftPlan(nFft: number): RfftPlan {
  if (!Number.isInteger(nFft) || nFft <= 0) {
    throw new RangeError(`Invalid nFft: ${nFft}`);
  }
  const bins = Math.floor(nFft / 2) + 1;
  const isPow2 = (nFft & (nFft - 1)) === 0;

  if (isPow2) {
    const re = new Float64Array(nFft);
    const im = new Float64Array(nFft);
    return {
      nFft,
      bins,
      computePower(frame, outPower) {
        re.fill(0);
        im.fill(0);
        re.set(frame.subarray(0, Math.min(frame.length, nFft)));
        radix2Fft(re, im, false);
        for (let k = 0; k < bins; k += 1) {
          const r = re[k]!;
          const c = im[k]!;
          outPower[k] = r * r + c * c;
        }
      },
    };
  }

  // Bluestein chirp-z algorithm for arbitrary non-power-of-two nFft (e.g. Whisper n_fft = 400).
  const m = nextPowerOfTwo(2 * nFft - 1);
  const wRe = new Float64Array(nFft);
  const wIm = new Float64Array(nFft);
  const bRe = new Float64Array(m);
  const bIm = new Float64Array(m);
  const twoN = 2 * nFft;

  for (let n = 0; n < nFft; n += 1) {
    const mod = (n * n) % twoN;
    const angle = (-Math.PI * mod) / nFft;
    const wr = Math.cos(angle);
    const wi = Math.sin(angle);
    wRe[n] = wr;
    wIm[n] = wi;
    bRe[n] = wr;
    bIm[n] = -wi;
    if (n > 0) {
      bRe[m - n] = wr;
      bIm[m - n] = -wi;
    }
  }
  radix2Fft(bRe, bIm, false);

  const aRe = new Float64Array(m);
  const aIm = new Float64Array(m);

  return {
    nFft,
    bins,
    computePower(frame, outPower) {
      aRe.fill(0);
      aIm.fill(0);
      const copyLen = Math.min(frame.length, nFft);
      for (let n = 0; n < copyLen; n += 1) {
        const x = frame[n]!;
        aRe[n] = x * wRe[n]!;
        aIm[n] = x * wIm[n]!;
      }
      radix2Fft(aRe, aIm, false);
      for (let i = 0; i < m; i += 1) {
        const ar = aRe[i]!;
        const ai = aIm[i]!;
        const br = bRe[i]!;
        const bi = bIm[i]!;
        aRe[i] = ar * br - ai * bi;
        aIm[i] = ar * bi + ai * br;
      }
      radix2Fft(aRe, aIm, true);
      for (let k = 0; k < bins; k += 1) {
        const wr = wRe[k]!;
        const wi = wIm[k]!;
        const cr = aRe[k]!;
        const ci = aIm[k]!;
        const r = cr * wr - ci * wi;
        const c = cr * wi + ci * wr;
        outPower[k] = r * r + c * c;
      }
    },
  };
}

/**
 * Computes the single-sided real FFT power spectrum `|RFFT(frame)|^2`.
 * Supports both power-of-two sizes (for example `512` for Parakeet) and
 * arbitrary sizes (for example `400` for Whisper via Bluestein's algorithm).
 *
 * @param frame - Time-domain input frame.
 * @param nFft - FFT size.
 * @returns Power spectrum of length `Math.floor(nFft / 2) + 1`.
 * @example
 * ```ts
 * import { computeRfftPowerSpectrum } from "@pelen/kit/ui";
 *
 * const power = computeRfftPowerSpectrum(new Float32Array(512), 512);
 * ```
 */
export function computeRfftPowerSpectrum(frame: Float32Array, nFft: number): Float32Array {
  const plan = createRfftPlan(nFft);
  const input = new Float64Array(nFft);
  input.set(frame.subarray(0, Math.min(frame.length, nFft)));
  const out = new Float64Array(plan.bins);
  plan.computePower(input, out);
  return Float32Array.from(out);
}

const SLANEY_F_SP = 200 / 3;
const SLANEY_MIN_LOG_HZ = 1000;
const SLANEY_MIN_LOG_MEL = SLANEY_MIN_LOG_HZ / SLANEY_F_SP;
const SLANEY_LOG_STEP = Math.log(6.4) / 27;

function hzToMel(hz: number, scale: "slaney" | "htk"): number {
  if (scale === "htk") {
    return 2595 * Math.log10(1 + hz / 700);
  }
  if (hz < SLANEY_MIN_LOG_HZ) {
    return hz / SLANEY_F_SP;
  }
  return SLANEY_MIN_LOG_MEL + Math.log(hz / SLANEY_MIN_LOG_HZ) / SLANEY_LOG_STEP;
}

function melToHz(mel: number, scale: "slaney" | "htk"): number {
  if (scale === "htk") {
    return 700 * (Math.pow(10, mel / 2595) - 1);
  }
  if (mel < SLANEY_MIN_LOG_MEL) {
    return mel * SLANEY_F_SP;
  }
  return SLANEY_MIN_LOG_HZ * Math.exp(SLANEY_LOG_STEP * (mel - SLANEY_MIN_LOG_MEL));
}

/**
 * Builds a dense `[numMels, nFft / 2 + 1]` triangular mel filterbank matrix
 * matching `librosa` / NeMo / Whisper Slaney defaults.
 *
 * @param options - Sample rate, FFT size, mel count, and scale/norm options.
 * @returns Row-major `Float32Array` of shape `[numMels, Math.floor(nFft / 2) + 1]`.
 * @example
 * ```ts
 * import { createMelFilterbank } from "@pelen/kit/ui";
 *
 * const fb = createMelFilterbank({ sampleRate: 16_000, nFft: 512, numMels: 128 });
 * ```
 */
export function createMelFilterbank(options: MelFilterbankOptions): Float32Array {
  const { sampleRate, nFft, numMels } = options;
  const fMin = options.fMin ?? 0;
  const fMax = options.fMax ?? sampleRate / 2;
  const scale = options.scale ?? "slaney";
  const norm = options.norm ?? "slaney";
  const numBins = Math.floor(nFft / 2) + 1;

  const minMel = hzToMel(fMin, scale);
  const maxMel = hzToMel(fMax, scale);
  const melPoints = new Float64Array(numMels + 2);
  for (let i = 0; i < melPoints.length; i += 1) {
    melPoints[i] = minMel + ((maxMel - minMel) * i) / (numMels + 1);
  }
  const hzPoints = Array.from(melPoints, (mel) => melToHz(mel, scale));
  const fftFreqs = new Float64Array(numBins);
  for (let b = 0; b < numBins; b += 1) {
    fftFreqs[b] = (b * sampleRate) / nFft;
  }

  const fb = new Float32Array(numMels * numBins);
  for (let m = 0; m < numMels; m += 1) {
    const fLeft = hzPoints[m]!;
    const fCenter = hzPoints[m + 1]!;
    const fRight = hzPoints[m + 2]!;
    const lowerDenom = fCenter - fLeft;
    const upperDenom = fRight - fCenter;
    const enorm = norm === "slaney" && fRight > fLeft ? 2 / (fRight - fLeft) : 1;
    const rowOffset = m * numBins;
    for (let b = 0; b < numBins; b += 1) {
      const freq = fftFreqs[b]!;
      const lower = lowerDenom > 0 ? (freq - fLeft) / lowerDenom : 0;
      const upper = upperDenom > 0 ? (fRight - freq) / upperDenom : 0;
      fb[rowOffset + b] = Math.max(0, Math.min(lower, upper)) * enorm;
    }
  }
  return fb;
}

function createHannWindow(length: number, periodic: boolean): Float64Array {
  const win = new Float64Array(length);
  const denom = periodic ? length : Math.max(1, length - 1);
  for (let i = 0; i < length; i += 1) {
    win[i] = 0.5 * (1 - Math.cos((2 * Math.PI * i) / denom));
  }
  return win;
}

function readReflectPadded(signal: Float32Array, index: number): number {
  const len = signal.length;
  if (len === 0) {
    return 0;
  }
  if (len === 1) {
    return signal[0]!;
  }
  let idx = index;
  while (idx < 0 || idx >= len) {
    if (idx < 0) {
      idx = -idx;
    } else {
      idx = 2 * len - 2 - idx;
    }
  }
  return signal[idx]!;
}

const PARAKEET_DEFAULT_LOG_ZERO_GUARD = 2 ** -24;

/**
 * Extracts NeMo `nemo128` log-mel spectrogram features for NVIDIA Parakeet TDT
 * (`preemph = 0.97`, `n_fft = 512`, `win_length = 400`, `hop_length = 160`,
 * Slaney 128-bin mel filterbank, `log(mel + 2^-24)`, `per_feature` normalization).
 *
 * @param pcm - Mono float32 waveform sampled at `sampleRate` (default 16 kHz).
 * @param options - Optional framing and normalization overrides.
 * @returns A {@link LogMelSpectrogram} laid out as `[128, numFrames]`.
 * @example
 * ```ts
 * import { extractParakeetLogMelFeatures } from "@pelen/kit/ui";
 *
 * const features = extractParakeetLogMelFeatures(new Float32Array(16_000));
 * console.log(features.numMels, features.numFrames);
 * ```
 */
export function extractParakeetLogMelFeatures(
  pcm: Float32Array,
  options: ParakeetFeatureOptions = {},
): LogMelSpectrogram {
  const sampleRate = options.sampleRate ?? 16_000;
  const numMels = options.numMels ?? 128;
  const nFft = options.nFft ?? 512;
  const winLength = options.winLength ?? 400;
  const hopLength = options.hopLength ?? 160;
  const preemphasis = options.preemphasis ?? 0.97;
  const logZeroGuard = options.logZeroGuard ?? PARAKEET_DEFAULT_LOG_ZERO_GUARD;

  if (pcm.length === 0) {
    return {
      data: new Float32Array(0),
      numMels,
      numFrames: 0,
      validFrames: 0,
    };
  }

  // Apply pre-emphasis matching NeMo FilterbankFeatures.
  const emphasized = new Float32Array(pcm.length);
  emphasized[0] = pcm[0]!;
  for (let i = 1; i < pcm.length; i += 1) {
    emphasized[i] = pcm[i]! - preemphasis * pcm[i - 1]!;
  }

  const pad = Math.floor(nFft / 2);
  const numFrames = Math.floor(emphasized.length / hopLength) + 1;
  const validFrames = Math.min(numFrames, Math.floor(emphasized.length / hopLength));
  const winOffset = Math.floor((nFft - winLength) / 2);
  const window = createHannWindow(winLength, false);
  const filterbank = createMelFilterbank({
    sampleRate,
    nFft,
    numMels,
    fMin: 0,
    fMax: sampleRate / 2,
    scale: "slaney",
    norm: "slaney",
  });

  const plan = createRfftPlan(nFft);
  const bins = plan.bins;
  const binStarts = new Int32Array(numMels);
  const binEnds = new Int32Array(numMels);
  for (let m = 0; m < numMels; m += 1) {
    const fbRow = m * bins;
    let start = bins;
    let end = 0;
    for (let b = 0; b < bins; b += 1) {
      if (filterbank[fbRow + b]! > 0) {
        if (b < start) start = b;
        end = b + 1;
      }
    }
    binStarts[m] = start;
    binEnds[m] = end;
  }
  const frameBuf = new Float64Array(nFft);
  const powerBuf = new Float64Array(bins);
  const data = new Float32Array(numMels * numFrames);

  for (let t = 0; t < numFrames; t += 1) {
    frameBuf.fill(0);
    const frameStart = t * hopLength - pad;
    for (let w = 0; w < winLength; w += 1) {
      const sampleIdx = frameStart + winOffset + w;
      const sample = sampleIdx >= 0 && sampleIdx < emphasized.length ? emphasized[sampleIdx]! : 0;
      frameBuf[winOffset + w] = sample * window[w]!;
    }
    plan.computePower(frameBuf, powerBuf);

    for (let m = 0; m < numMels; m += 1) {
      const fbRow = m * bins;
      const bStart = binStarts[m]!;
      const bEnd = binEnds[m]!;
      let energy = 0;
      for (let b = bStart; b < bEnd; b += 1) {
        energy += filterbank[fbRow + b]! * powerBuf[b]!;
      }
      data[m * numFrames + t] = Math.log(energy + logZeroGuard);
    }
  }

  // Per-feature normalization across valid frames using sample std (matching PyTorch unbiased=True).
  const normCount = Math.max(0, validFrames);
  if (normCount > 1) {
    for (let m = 0; m < numMels; m += 1) {
      const row = m * numFrames;
      let sum = 0;
      for (let t = 0; t < normCount; t += 1) {
        sum += data[row + t]!;
      }
      const mean = sum / normCount;
      let sqSum = 0;
      for (let t = 0; t < normCount; t += 1) {
        const diff = data[row + t]! - mean;
        sqSum += diff * diff;
      }
      const std = Math.sqrt(sqSum / (normCount - 1)) + 1e-5;
      for (let t = 0; t < normCount; t += 1) {
        data[row + t] = (data[row + t]! - mean) / std;
      }
      for (let t = normCount; t < numFrames; t += 1) {
        data[row + t] = 0;
      }
    }
  } else {
    data.fill(0);
  }

  return {
    data,
    numMels,
    numFrames,
    validFrames: normCount,
  };
}

/**
 * Extracts OpenAI Whisper log-mel spectrogram features (`n_fft = 400`,
 * `hop_length = 160`, 80 Slaney mel bins, fixed 30-second chunk padded/trimmed
 * to `3000` frames, `log10` clamped to `max - 8`, scaled `(x + 4) / 4`).
 *
 * @param pcm - Mono float32 waveform sampled at `sampleRate` (default 16 kHz).
 * @param options - Optional framing and chunk-length overrides.
 * @returns A {@link LogMelSpectrogram} laid out as `[80, 3000]`.
 * @example
 * ```ts
 * import { extractWhisperLogMelFeatures } from "@pelen/kit/ui";
 *
 * const features = extractWhisperLogMelFeatures(new Float32Array(16_000));
 * console.log(features.numMels, features.numFrames);
 * ```
 */
export function extractWhisperLogMelFeatures(
  pcm: Float32Array,
  options: WhisperFeatureOptions = {},
): LogMelSpectrogram {
  const sampleRate = options.sampleRate ?? 16_000;
  const numMels = options.numMels ?? 80;
  const nFft = options.nFft ?? 400;
  const hopLength = options.hopLength ?? 160;
  const chunkLengthSec = options.chunkLengthSec ?? 30;
  const targetSamples = Math.round(sampleRate * chunkLengthSec);
  const numFrames = Math.floor(targetSamples / hopLength);

  const padded = new Float32Array(targetSamples);
  padded.set(pcm.subarray(0, Math.min(pcm.length, targetSamples)));

  const pad = Math.floor(nFft / 2);
  const window = createHannWindow(nFft, true);
  const filterbank = createMelFilterbank({
    sampleRate,
    nFft,
    numMels,
    fMin: 0,
    fMax: sampleRate / 2,
    scale: "slaney",
    norm: "slaney",
  });

  const plan = createRfftPlan(nFft);
  const bins = plan.bins;
  const binStarts = new Int32Array(numMels);
  const binEnds = new Int32Array(numMels);
  for (let m = 0; m < numMels; m += 1) {
    const fbRow = m * bins;
    let start = bins;
    let end = 0;
    for (let b = 0; b < bins; b += 1) {
      if (filterbank[fbRow + b]! > 0) {
        if (b < start) start = b;
        end = b + 1;
      }
    }
    binStarts[m] = start;
    binEnds[m] = end;
  }
  const frameBuf = new Float64Array(nFft);
  const powerBuf = new Float64Array(bins);
  const data = new Float32Array(numMels * numFrames);
  let maxLogSpec = -Infinity;

  for (let t = 0; t < numFrames; t += 1) {
    const start = t * hopLength - pad;
    for (let i = 0; i < nFft; i += 1) {
      frameBuf[i] = readReflectPadded(padded, start + i) * window[i]!;
    }
    plan.computePower(frameBuf, powerBuf);

    for (let m = 0; m < numMels; m += 1) {
      const fbRow = m * bins;
      const bStart = binStarts[m]!;
      const bEnd = binEnds[m]!;
      let energy = 0;
      for (let b = bStart; b < bEnd; b += 1) {
        energy += filterbank[fbRow + b]! * powerBuf[b]!;
      }
      const logVal = Math.log10(Math.max(energy, 1e-10));
      if (logVal > maxLogSpec) {
        maxLogSpec = logVal;
      }
      data[m * numFrames + t] = logVal;
    }
  }

  const floorVal = maxLogSpec - 8;
  for (let i = 0; i < data.length; i += 1) {
    const clamped = Math.max(data[i]!, floorVal);
    data[i] = (clamped + 4) / 4;
  }

  const validFrames = Math.min(numFrames, Math.ceil(pcm.length / hopLength));
  return {
    data,
    numMels,
    numFrames,
    validFrames,
  };
}

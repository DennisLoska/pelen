import { describe, expect, it, vi } from "vitest";
import {
  computeRfftPowerSpectrum,
  createMelFilterbank,
  decodeAudioBlobToPcm,
  extractParakeetLogMelFeatures,
  extractWhisperLogMelFeatures,
  mixToMono,
  resamplePcm,
} from "../../../src/ui/voice/audio-dsp.js";

function sineWave(freqHz: number, sampleRate: number, durationSec: number): Float32Array {
  const length = Math.round(sampleRate * durationSec);
  const out = new Float32Array(length);
  for (let i = 0; i < length; i += 1) {
    out[i] = Math.sin((2 * Math.PI * freqHz * i) / sampleRate);
  }
  return out;
}

describe("PCM mixing, resampling, and decoding", () => {
  it("mixes stereo channels to mono without mutating input buffers", () => {
    const left = new Float32Array([1, -1, 0.5]);
    const right = new Float32Array([0, 1, 0.5]);
    const mono = mixToMono([left, right]);
    expect([...mono]).toEqual([0.5, 0, 0.5]);
    expect([...left]).toEqual([1, -1, 0.5]);
    expect(mixToMono([])).toHaveLength(0);
  });

  it("resamples 48 kHz and 44.1 kHz signals to 16 kHz preserving target duration and dominant frequency", () => {
    const src48 = sineWave(440, 48_000, 0.5);
    const dst16 = resamplePcm(src48, 48_000, 16_000);
    expect(dst16.length).toBe(8_000);

    const same = resamplePcm(dst16, 16_000, 16_000);
    expect(same).not.toBe(dst16);
    expect(same.length).toBe(dst16.length);

    // Check peak bin matches ~440 Hz on a 512-pt FFT slice (bin 14 at 16kHz -> 437.5 Hz).
    const power = computeRfftPowerSpectrum(dst16.subarray(1000, 1512), 512);
    let peakBin = 0;
    for (let i = 1; i < power.length; i += 1) {
      if (power[i]! > power[peakBin]!) {
        peakBin = i;
      }
    }
    const peakHz = (peakBin * 16_000) / 512;
    expect(Math.abs(peakHz - 440)).toBeLessThan(35);

    const src44 = sineWave(1000, 44_100, 0.1);
    const dst44To16 = resamplePcm(src44, 44_100, 16_000);
    expect(dst44To16.length).toBe(Math.round((4410 * 16_000) / 44_100));

    expect(() => resamplePcm(src48, 0, 16_000)).toThrow(RangeError);
    expect(() => resamplePcm(src48, 16_000, -1)).toThrow(RangeError);
  });

  it("decodes audio blobs via AudioContext, mixes stereo, resamples to 16 kHz, and closes context", async () => {
    const close = vi.fn().mockResolvedValue(undefined);
    const ch0 = sineWave(440, 48_000, 0.05);
    const ch1 = sineWave(440, 48_000, 0.05);
    const fakeCtx = {
      decodeAudioData: vi.fn().mockResolvedValue({
        numberOfChannels: 2,
        sampleRate: 48_000,
        getChannelData: (c: number) => (c === 0 ? ch0 : ch1),
      }),
      close,
    };

    const pcm = await decodeAudioBlobToPcm(
      new Blob([new Uint8Array([1, 2, 3, 4])], { type: "audio/webm" }),
      16_000,
      () => fakeCtx,
    );
    expect(pcm.length).toBe(800);
    expect(close).toHaveBeenCalledTimes(1);
  });
});

describe("FFT, mel filterbank, and Parakeet/Whisper log-mel extractors", () => {
  it("computes accurate RFFT peak bin for both radix-2 (512) and Bluestein (400)", () => {
    const sig512 = sineWave(1000, 16_000, 512 / 16_000);
    const p512 = computeRfftPowerSpectrum(sig512, 512);
    expect(p512).toHaveLength(257);
    let peak512 = 0;
    for (let i = 1; i < p512.length; i += 1) {
      if (p512[i]! > p512[peak512]!) peak512 = i;
    }
    expect(peak512).toBe(32); // 32 * 16000 / 512 = 1000 Hz exact

    const sig400 = sineWave(1000, 16_000, 400 / 16_000);
    const p400 = computeRfftPowerSpectrum(sig400, 400);
    expect(p400).toHaveLength(201);
    let peak400 = 0;
    for (let i = 1; i < p400.length; i += 1) {
      if (p400[i]! > p400[peak400]!) peak400 = i;
    }
    expect(peak400).toBe(25); // 25 * 16000 / 400 = 1000 Hz exact
  });

  it("constructs non-negative Slaney mel filterbanks with proper shapes", () => {
    const fb128 = createMelFilterbank({ sampleRate: 16_000, nFft: 512, numMels: 128 });
    expect(fb128).toHaveLength(128 * 257);
    let nonzeroCount = 0;
    for (const v of fb128) {
      expect(Number.isFinite(v)).toBe(true);
      expect(v).toBeGreaterThanOrEqual(0);
      if (v > 0) nonzeroCount += 1;
    }
    expect(nonzeroCount).toBeGreaterThan(128);

    const fb80 = createMelFilterbank({ sampleRate: 16_000, nFft: 400, numMels: 80 });
    expect(fb80).toHaveLength(80 * 201);
  });

  it("extracts normalized [128, T] NeMo Parakeet log-mel features", () => {
    const pcm = sineWave(500, 16_000, 0.5);
    const feat = extractParakeetLogMelFeatures(pcm);
    expect(feat.numMels).toBe(128);
    expect(feat.numFrames).toBe(Math.floor(pcm.length / 160) + 1);
    expect(feat.validFrames).toBe(Math.floor(pcm.length / 160));
    expect(feat.data).toHaveLength(feat.numMels * feat.numFrames);

    // Every bin should be finite and normalized to ~zero mean across valid frames.
    for (let m = 0; m < feat.numMels; m += 1) {
      let sum = 0;
      for (let t = 0; t < feat.validFrames; t += 1) {
        const val = feat.data[m * feat.numFrames + t]!;
        expect(Number.isFinite(val)).toBe(true);
        sum += val;
      }
      expect(Math.abs(sum / feat.validFrames)).toBeLessThan(1e-4);
    }

    expect(extractParakeetLogMelFeatures(new Float32Array(0)).numFrames).toBe(0);

    // Non-multiple-of-160 length matches NeMo nemo128 framing and zeros the extra trailing frame.
    const uneven = sineWave(500, 16_000, 0.25).subarray(0, 3279);
    expect(uneven.length).toBe(3279);
    const unevenFeat = extractParakeetLogMelFeatures(uneven);
    expect(unevenFeat.numFrames).toBe(Math.floor(3279 / 160) + 1);
    expect(unevenFeat.validFrames).toBe(Math.floor(3279 / 160));
    for (let m = 0; m < unevenFeat.numMels; m += 1) {
      expect(unevenFeat.data[m * unevenFeat.numFrames + unevenFeat.validFrames]).toBe(0);
    }

    // 1-frame edge case (160..319 samples) and pure silence produce exact finite zeros without NaN.
    const oneFrame = extractParakeetLogMelFeatures(sineWave(440, 16_000, 0.015)); // 240 samples -> validFrames=1
    expect(oneFrame.validFrames).toBe(1);
    expect(oneFrame.data.every((v) => v === 0)).toBe(true);

    const silence = extractParakeetLogMelFeatures(new Float32Array(16_000));
    expect(silence.validFrames).toBe(100);
    expect(silence.data.every((v) => v === 0)).toBe(true);
  });

  it("extracts [80, 3000] Whisper log-mel features with proper range clamping", () => {
    const pcm = sineWave(440, 16_000, 0.25);
    const feat = extractWhisperLogMelFeatures(pcm);
    expect(feat.numMels).toBe(80);
    expect(feat.numFrames).toBe(3000);
    expect(feat.data).toHaveLength(80 * 3000);

    let maxVal = -Infinity;
    let minVal = Infinity;
    for (let i = 0; i < feat.data.length; i += 1) {
      const v = feat.data[i]!;
      expect(Number.isFinite(v)).toBe(true);
      if (v > maxVal) maxVal = v;
      if (v < minVal) minVal = v;
    }
    // Whisper clamps dynamic range to 8.0 before dividing by 4.0 -> span <= 2.0.
    expect(maxVal - minVal).toBeLessThanOrEqual(2.001);
  }, 15_000);
});

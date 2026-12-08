import { deflateSync } from "node:zlib";

export interface PngFixtureOptions {
  width?: number;
  height?: number;
  color?: readonly [number, number, number];
  accent?: readonly [number, number, number];
}

export interface WavFixtureOptions {
  durationSec?: number;
  sampleRate?: number;
  frequencyHz?: number;
  amplitude?: number;
}

export interface WebmFixtureOptions {
  width?: number;
  height?: number;
  durationMs?: number;
}

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i += 1) {
    let c = i;
    for (let k = 0; k < 8; k += 1) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i += 1) {
    crc = CRC32_TABLE[(crc ^ bytes[i]!) & 0xff]! ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function pngChunk(type: string, data: Buffer): Buffer {
  const typeBytes = Buffer.from(type, "ascii");
  const chunk = Buffer.alloc(12 + data.length);
  chunk.writeUInt32BE(data.length, 0);
  typeBytes.copy(chunk, 4);
  data.copy(chunk, 8);
  const crcInput = chunk.subarray(4, 8 + data.length);
  chunk.writeUInt32BE(crc32(crcInput), 8 + data.length);
  return chunk;
}

function clampByte(value: number): number {
  return Math.max(0, Math.min(255, Math.round(value)));
}

/**
 * Generates a deterministic, valid RGB PNG data URI using pure Node `Buffer`,
 * `node:zlib.deflateSync`, and IEEE CRC32 with zero network calls.
 */
export function createPngDataUri(options: PngFixtureOptions = {}): string {
  const width = Math.max(1, Math.min(256, Math.floor(options.width ?? 32)));
  const height = Math.max(1, Math.min(256, Math.floor(options.height ?? 18)));
  const [r1, g1, b1] = options.color ?? [28, 42, 74];
  const [r2, g2, b2] = options.accent ?? [122, 162, 247];

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // 8-bit depth
  ihdr[9] = 2; // RGB color type
  ihdr[10] = 0; // Deflate compression
  ihdr[11] = 0; // Adaptive filtering
  ihdr[12] = 0; // No interlace

  const stride = 1 + width * 3;
  const raw = Buffer.alloc(stride * height);
  const denomX = Math.max(1, width - 1);
  const denomY = Math.max(1, height - 1);

  for (let y = 0; y < height; y += 1) {
    const rowStart = y * stride;
    raw[rowStart] = 0; // Filter type 0 (None)
    const ty = y / denomY;
    for (let x = 0; x < width; x += 1) {
      const tx = x / denomX;
      const mix = (tx * 0.65 + ty * 0.35);
      const pixelOffset = rowStart + 1 + x * 3;
      raw[pixelOffset] = clampByte(r1 + (r2 - r1) * mix);
      raw[pixelOffset + 1] = clampByte(g1 + (g2 - g1) * mix);
      raw[pixelOffset + 2] = clampByte(b1 + (b2 - b1) * mix);
    }
  }

  const idat = deflateSync(raw);
  const png = Buffer.concat([
    PNG_SIGNATURE,
    pngChunk("IHDR", ihdr),
    pngChunk("IDAT", idat),
    pngChunk("IEND", Buffer.alloc(0)),
  ]);

  return `data:image/png;base64,${png.toString("base64")}`;
}

/**
 * Generates a deterministic, valid RIFF/WAVE PCM16 mono audio data URI with zero network calls.
 */
export function createWavDataUri(options: WavFixtureOptions = {}): string {
  const durationSec = Math.max(0.05, Math.min(5, options.durationSec ?? 0.2));
  const sampleRate = Math.max(8_000, Math.min(48_000, Math.floor(options.sampleRate ?? 16_000)));
  const frequencyHz = Math.max(80, Math.min(4_000, options.frequencyHz ?? 440));
  const amplitude = Math.max(0.01, Math.min(0.9, options.amplitude ?? 0.25));

  const numSamples = Math.max(1, Math.floor(durationSec * sampleRate));
  const dataSize = numSamples * 2;
  const wav = Buffer.alloc(44 + dataSize);

  wav.write("RIFF", 0, "ascii");
  wav.writeUInt32LE(36 + dataSize, 4);
  wav.write("WAVE", 8, "ascii");
  wav.write("fmt ", 12, "ascii");
  wav.writeUInt32LE(16, 16); // PCM format chunk size
  wav.writeUInt16LE(1, 20); // PCM format
  wav.writeUInt16LE(1, 22); // Mono
  wav.writeUInt32LE(sampleRate, 24);
  wav.writeUInt32LE(sampleRate * 2, 28); // Byte rate
  wav.writeUInt16LE(2, 32); // Block align
  wav.writeUInt16LE(16, 34); // Bits per sample
  wav.write("data", 36, "ascii");
  wav.writeUInt32LE(dataSize, 40);

  for (let i = 0; i < numSamples; i += 1) {
    const t = i / sampleRate;
    const progress = i / numSamples;
    const fadeIn = Math.min(1, progress / 0.1);
    const fadeOut = Math.min(1, (1 - progress) / 0.1);
    const sample = Math.sin(2 * Math.PI * frequencyHz * t) * amplitude * fadeIn * fadeOut;
    wav.writeInt16LE(Math.round(Math.max(-1, Math.min(1, sample)) * 32_767), 44 + i * 2);
  }

  return `data:audio/wav;base64,${wav.toString("base64")}`;
}

function encodeEbmlVintSize(size: number): Buffer {
  if (size < 0x7f) {
    return Buffer.from([0x80 | size]);
  }
  if (size < 0x3fff) {
    return Buffer.from([0x40 | (size >> 8), size & 0xff]);
  }
  return Buffer.from([0x20 | (size >> 16), (size >> 8) & 0xff, size & 0xff]);
}

function ebmlElement(idBytes: readonly number[], payload: Buffer): Buffer {
  return Buffer.concat([Buffer.from(idBytes), encodeEbmlVintSize(payload.length), payload]);
}

function ebmlUInt(idBytes: readonly number[], value: number): Buffer {
  const bytes: number[] = [];
  let remaining = Math.max(0, Math.floor(value));
  do {
    bytes.unshift(remaining & 0xff);
    remaining = Math.floor(remaining / 256);
  } while (remaining > 0);
  return ebmlElement(idBytes, Buffer.from(bytes));
}

function ebmlFloat32(idBytes: readonly number[], value: number): Buffer {
  const buf = Buffer.alloc(4);
  buf.writeFloatBE(value, 0);
  return ebmlElement(idBytes, buf);
}

/**
 * Generates a deterministic, minimal EBML/WebM container data URI starting with the
 * standard EBML magic header (`1A 45 DF A3`) with zero network calls.
 */
export function createWebmDataUri(options: WebmFixtureOptions = {}): string {
  const width = Math.max(16, Math.min(3840, Math.floor(options.width ?? 1920)));
  const height = Math.max(16, Math.min(2160, Math.floor(options.height ?? 1080)));
  const durationMs = Math.max(100, Math.min(60_000, Math.floor(options.durationMs ?? 4_000)));

  const ebmlHeader = ebmlElement(
    [0x1a, 0x45, 0xdf, 0xa3],
    Buffer.concat([
      ebmlUInt([0x42, 0x86], 1), // EBMLVersion
      ebmlUInt([0x42, 0xf7], 1), // EBMLReadVersion
      ebmlUInt([0x42, 0xf2], 4), // EBMLMaxIDLength
      ebmlUInt([0x42, 0xf3], 8), // EBMLMaxSizeLength
      ebmlElement([0x42, 0x82], Buffer.from("webm", "ascii")), // DocType
      ebmlUInt([0x42, 0x87], 2), // DocTypeVersion
      ebmlUInt([0x42, 0x85], 2), // DocTypeReadVersion
    ]),
  );

  const info = ebmlElement(
    [0x15, 0x49, 0xa9, 0x66],
    Buffer.concat([
      ebmlUInt([0x2a, 0xd7, 0xb1], 1_000_000), // TimecodeScale (1ms)
      ebmlFloat32([0x44, 0x89], durationMs), // Duration in timecode ticks
    ]),
  );

  const videoSettings = ebmlElement(
    [0xe0],
    Buffer.concat([
      ebmlUInt([0xb0], width), // PixelWidth
      ebmlUInt([0xba], height), // PixelHeight
    ]),
  );

  const trackEntry = ebmlElement(
    [0xae],
    Buffer.concat([
      ebmlUInt([0xd7], 1), // TrackNumber
      ebmlUInt([0x73, 0xc5], 1), // TrackUID
      ebmlUInt([0x83], 1), // TrackType (1 = video)
      ebmlElement([0x86], Buffer.from("V_VP8", "ascii")), // CodecID
      videoSettings,
    ]),
  );

  const tracks = ebmlElement([0x16, 0x54, 0xae, 0x6b], trackEntry);
  const segment = ebmlElement([0x18, 0x53, 0x80, 0x67], Buffer.concat([info, tracks]));

  const webm = Buffer.concat([ebmlHeader, segment]);
  return `data:video/webm;base64,${webm.toString("base64")}`;
}

/**
 * Binary fixtures covering every allowed Chat Attachment MIME type, plus deliberately
 * malformed containers.
 *
 * These fixtures are shared by the memory store suite (Task 1), the filesystem store
 * suite (Task 2), hydration tests (Task 4), HTTP handler tests (Task 5) and the demo
 * tests (Task 10) so signature validation, MIME policy and store round-trips all
 * exercise the same bytes.
 */

/** A single labelled binary fixture. */
export interface AttachmentFixture {
  /** Human-readable identifier used in assertion messages. */
  readonly label: string;
  /** Declared MIME type the fixture must be validated against. */
  readonly mimeType: string;
  /** Suggested upload filename. */
  readonly name: string;
  /** Raw container bytes. */
  readonly bytes: Uint8Array;
}

/** The ten MIME types that ship exactly one valid fixture each. */
export const FIXTURE_MIME_TYPES = [
  "image/jpeg",
  "image/png",
  "image/gif",
  "image/webp",
  "audio/mpeg",
  "audio/wav",
  "audio/ogg",
  "audio/webm",
  "video/mp4",
  "video/webm",
] as const;

/**
 * Concatenates fixture parts. Numbers are single bytes, strings contribute their
 * char codes (fixtures are ASCII only), and arrays or `Uint8Array`s are copied verbatim.
 */
export function fixtureBytes(
  ...parts: readonly (number | string | readonly number[] | Uint8Array)[]
): Uint8Array {
  const out: number[] = [];
  for (const part of parts) {
    if (typeof part === "number") {
      out.push(part & 0xff);
      continue;
    }
    if (typeof part === "string") {
      for (const ch of part) {
        out.push(ch.charCodeAt(0) & 0xff);
      }
      continue;
    }
    if (part instanceof Uint8Array) {
      for (const byte of part) {
        out.push(byte);
      }
      continue;
    }
    for (const byte of part) {
      out.push(byte & 0xff);
    }
  }
  return Uint8Array.from(out);
}

function be16(value: number): Uint8Array {
  return Uint8Array.of((value >>> 8) & 0xff, value & 0xff);
}

function be32(value: number): Uint8Array {
  return Uint8Array.of((value >>> 24) & 0xff, (value >>> 16) & 0xff, (value >>> 8) & 0xff, value & 0xff);
}

function le16(value: number): Uint8Array {
  return Uint8Array.of(value & 0xff, (value >>> 8) & 0xff);
}

function le32(value: number): Uint8Array {
  return Uint8Array.of(value & 0xff, (value >>> 8) & 0xff, (value >>> 16) & 0xff, (value >>> 24) & 0xff);
}

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

/** PNG signature followed by a well-formed `IHDR` chunk and `IEND`. */
function pngBytes(): Uint8Array {
  return fixtureBytes(
    PNG_SIGNATURE,
    be32(13),
    "IHDR",
    be32(1),
    be32(1),
    8,
    6,
    0,
    0,
    0,
    [0x1f, 0x15, 0xc4, 0x89],
    be32(0),
    "IEND",
    [0xae, 0x42, 0x60, 0x82],
  );
}

/** SOI, a complete APP0/JFIF segment and EOI. */
function jpegBytes(): Uint8Array {
  return fixtureBytes(
    0xff,
    0xd8,
    0xff,
    0xe0,
    be16(16),
    "JFIF",
    0x00,
    0x01,
    0x01,
    0x00,
    be16(1),
    be16(1),
    0x00,
    0x00,
    0xff,
    0xd9,
  );
}

/** `GIF89a` header, logical screen descriptor with a global colour table, and trailer. */
function gifBytes(version: "GIF87a" | "GIF89a" = "GIF89a"): Uint8Array {
  return fixtureBytes(
    version,
    le16(1),
    le16(1),
    0x80,
    0x00,
    0x00,
    [0x00, 0x00, 0x00],
    [0xff, 0xff, 0xff],
    0x3b,
  );
}

/** `RIFF`/`WEBP` container with a `VP8L` chunk and its pad byte. */
function webpBytes(): Uint8Array {
  const chunk = fixtureBytes("VP8L", le32(5), [0x2f, 0x00, 0x00, 0x00, 0x00], 0x00);
  const payload = fixtureBytes("WEBP", chunk);
  return fixtureBytes("RIFF", le32(payload.byteLength), payload);
}

/** `RIFF`/`WAVE` container with `fmt ` and `data` chunks for 8 kHz mono PCM. */
function wavBytes(): Uint8Array {
  const fmt = fixtureBytes("fmt ", le32(16), le16(1), le16(1), le32(8000), le32(16000), le16(2), le16(16));
  const data = fixtureBytes("data", le32(8), [0x00, 0x01, 0x02, 0x03, 0x04, 0x05, 0x06, 0x07]);
  const payload = fixtureBytes("WAVE", fmt, data);
  return fixtureBytes("RIFF", le32(payload.byteLength), payload);
}

/** MPEG-1 Layer III frame header (128 kbps, 44.1 kHz) plus frame payload bytes. */
const MPEG_FRAME_HEADER = [0xff, 0xfb, 0x90, 0x64];

/** Payload bytes completing one 417-byte MPEG-1 Layer III frame at 128 kbps / 44.1 kHz. */
const MPEG_FRAME_PAYLOAD = new Uint8Array(413);

function mp3Bytes(): Uint8Array {
  return fixtureBytes(MPEG_FRAME_HEADER, MPEG_FRAME_PAYLOAD);
}

/** Bounded `ID3` tag (10-byte body) followed by one complete MPEG frame. */
function mp3WithId3Bytes(): Uint8Array {
  return fixtureBytes(
    "ID3",
    0x04,
    0x00,
    0x00,
    [0x00, 0x00, 0x00, 0x0a],
    new Uint8Array(10),
    MPEG_FRAME_HEADER,
    MPEG_FRAME_PAYLOAD,
  );
}

/** One Ogg page carrying a single packet in the first segment. */
function oggPage(packet: Uint8Array): Uint8Array {
  return fixtureBytes(
    "OggS",
    0x00,
    0x02,
    new Uint8Array(8),
    [0x01, 0x00, 0x00, 0x00],
    [0x00, 0x00, 0x00, 0x00],
    [0x00, 0x00, 0x00, 0x00],
    0x01,
    packet.byteLength & 0xff,
    packet,
  );
}

/** A 19-byte `OpusHead` identification packet. */
function opusHeadPacket(): Uint8Array {
  return fixtureBytes(
    "OpusHead",
    0x01,
    0x02,
    [0x38, 0x01],
    [0x80, 0xbb, 0x00, 0x00],
    [0x00, 0x00],
    0x00,
  );
}

function oggOpusBytes(): Uint8Array {
  return oggPage(opusHeadPacket());
}

function oggVorbisBytes(): Uint8Array {
  return oggPage(fixtureBytes(0x01, "vorbis", 0x00, 0x00, 0x00, 0x00));
}

function oggTheoraBytes(): Uint8Array {
  return oggPage(fixtureBytes(0x80, "theora", 0x00, 0x01, 0x02, 0x03));
}

function ebmlElement(id: readonly number[], payload: string | Uint8Array): Uint8Array {
  const body = typeof payload === "string" ? fixtureBytes(payload) : payload;
  if (body.byteLength > 126) {
    throw new RangeError("fixture element too large for a one-byte EBML size");
  }
  return fixtureBytes(id, 0x80 | body.byteLength, body);
}

const EMPTY_SEGMENT_HEADER = [0x18, 0x53, 0x80, 0x67, 0x01, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff];

/** EBML header whose `DocType` element names the given container. */
function ebmlBytes(docType: string): Uint8Array {
  const content = fixtureBytes(
    ebmlElement([0x42, 0x86], fixtureBytes(0x01)),
    ebmlElement([0x42, 0xf7], fixtureBytes(0x01)),
    ebmlElement([0x42, 0xf2], fixtureBytes(0x04)),
    ebmlElement([0x42, 0xf3], fixtureBytes(0x08)),
    ebmlElement([0x42, 0x82], docType),
    ebmlElement([0x42, 0x87], fixtureBytes(0x04)),
    ebmlElement([0x42, 0x85], fixtureBytes(0x02)),
  );
  return fixtureBytes(0x1a, 0x45, 0xdf, 0xa3, 0x80 | content.byteLength, content, EMPTY_SEGMENT_HEADER);
}

function webmBytes(): Uint8Array {
  return ebmlBytes("webm");
}

function matroskaBytes(): Uint8Array {
  return ebmlBytes("matroska");
}

/** ISO-BMFF `ftyp` box; `declaredSize` overrides the box length for malformed fixtures. */
function isoBmffFtyp(majorBrand: string, compatibleBrands: readonly string[], declaredSize?: number): Uint8Array {
  const payload = fixtureBytes(majorBrand, be32(0), ...compatibleBrands.map((brand) => fixtureBytes(brand)));
  return fixtureBytes(be32(declaredSize ?? payload.byteLength + 8), "ftyp", payload);
}

function mp4Bytes(): Uint8Array {
  return isoBmffFtyp("isom", ["isom", "mp42"]);
}

/** One valid fixture per allowed MIME type, in `FIXTURE_MIME_TYPES` order. */
export const VALID_ATTACHMENT_FIXTURES: readonly AttachmentFixture[] = [
  { label: "jpeg", mimeType: "image/jpeg", name: "photo.jpg", bytes: jpegBytes() },
  { label: "png", mimeType: "image/png", name: "photo.png", bytes: pngBytes() },
  { label: "gif", mimeType: "image/gif", name: "anim.gif", bytes: gifBytes() },
  { label: "webp", mimeType: "image/webp", name: "photo.webp", bytes: webpBytes() },
  { label: "mp3", mimeType: "audio/mpeg", name: "voice.mp3", bytes: mp3Bytes() },
  { label: "wav", mimeType: "audio/wav", name: "voice.wav", bytes: wavBytes() },
  { label: "ogg-opus", mimeType: "audio/ogg", name: "voice.ogg", bytes: oggOpusBytes() },
  { label: "webm-audio", mimeType: "audio/webm", name: "voice.webm", bytes: webmBytes() },
  { label: "mp4", mimeType: "video/mp4", name: "clip.mp4", bytes: mp4Bytes() },
  { label: "webm-video", mimeType: "video/webm", name: "clip.webm", bytes: webmBytes() },
];

/** Additional valid containers that must also pass signature validation. */
export const VALID_ATTACHMENT_VARIANTS: readonly AttachmentFixture[] = [
  { label: "mp3-with-id3", mimeType: "audio/mpeg", name: "tagged.mp3", bytes: mp3WithId3Bytes() },
  { label: "gif87a", mimeType: "image/gif", name: "legacy.gif", bytes: gifBytes("GIF87a") },
  { label: "ogg-vorbis", mimeType: "audio/ogg", name: "vorbis.ogg", bytes: oggVorbisBytes() },
  { label: "mp4-mp42", mimeType: "video/mp4", name: "branded.mp4", bytes: isoBmffFtyp("mp42", ["mp42", "avc1"]) },
];

/** Containers that must be rejected for their declared MIME type. */
export const INVALID_ATTACHMENT_FIXTURES: readonly AttachmentFixture[] = [
  {
    label: "html-declared-as-png",
    mimeType: "image/png",
    name: "spoof.png",
    bytes: fixtureBytes("<html><body>not an image</body></html>"),
  },
  {
    label: "svg-declared-as-png",
    mimeType: "image/png",
    name: "spoof.png",
    bytes: fixtureBytes('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'),
  },
  {
    label: "svg-declared-as-jpeg",
    mimeType: "image/jpeg",
    name: "spoof.jpg",
    bytes: fixtureBytes('<svg xmlns="http://www.w3.org/2000/svg"></svg>'),
  },
  { label: "truncated-png-header", mimeType: "image/png", name: "cut.png", bytes: fixtureBytes(0x89, 0x50, 0x4e) },
  { label: "truncated-jpeg-header", mimeType: "image/jpeg", name: "cut.jpg", bytes: fixtureBytes(0xff, 0xd8) },
  { label: "truncated-gif-header", mimeType: "image/gif", name: "cut.gif", bytes: fixtureBytes("GIF8") },
  {
    label: "truncated-webp-header",
    mimeType: "image/webp",
    name: "cut.webp",
    bytes: fixtureBytes("RIFF", le32(4), new Uint8Array(4)),
  },
  {
    label: "truncated-wav-header",
    mimeType: "audio/wav",
    name: "cut.wav",
    bytes: fixtureBytes("RIFF", le32(4), "WAVE"),
  },
  {
    label: "png-bytes-declared-as-jpeg",
    mimeType: "image/jpeg",
    name: "mismatch.jpg",
    bytes: pngBytes(),
  },
  {
    label: "jpeg-bytes-declared-as-png",
    mimeType: "image/png",
    name: "mismatch.png",
    bytes: jpegBytes(),
  },
  {
    label: "oversized-id3-tag",
    mimeType: "audio/mpeg",
    name: "huge.mp3",
    bytes: fixtureBytes("ID3", 0x04, 0x00, 0x00, [0x7f, 0x7f, 0x7f, 0x7f], MPEG_FRAME_HEADER),
  },
  {
    label: "corrupt-id3-version",
    mimeType: "audio/mpeg",
    name: "corrupt.mp3",
    bytes: fixtureBytes("ID3", 0xff, 0xff, 0xff, [0x00, 0x00, 0x00, 0x00], MPEG_FRAME_HEADER),
  },
  {
    label: "mpeg-reserved-layer",
    mimeType: "audio/mpeg",
    name: "reserved-layer.mp3",
    bytes: fixtureBytes(0xff, 0xf1, 0x90, 0x00),
  },
  {
    label: "mpeg-reserved-bitrate",
    mimeType: "audio/mpeg",
    name: "reserved-bitrate.mp3",
    bytes: fixtureBytes(0xff, 0xfb, 0xf0, 0x00),
  },
  {
    label: "mpeg-reserved-sample-rate",
    mimeType: "audio/mpeg",
    name: "reserved-rate.mp3",
    bytes: fixtureBytes(0xff, 0xfb, 0x9c, 0x00),
  },
  {
    label: "truncated-ogg-page",
    mimeType: "audio/ogg",
    name: "cut.ogg",
    bytes: fixtureBytes("OggS", 0x00),
  },
  {
    label: "ogg-video-codec-packet",
    mimeType: "audio/ogg",
    name: "video.ogg",
    bytes: oggTheoraBytes(),
  },
  {
    label: "ebml-missing-webm-doctype",
    mimeType: "video/webm",
    name: "matroska.webm",
    bytes: matroskaBytes(),
  },
  {
    label: "ebml-missing-webm-doctype-audio",
    mimeType: "audio/webm",
    name: "matroska.webm",
    bytes: matroskaBytes(),
  },
  {
    label: "truncated-ebml-header",
    mimeType: "video/webm",
    name: "cut.webm",
    bytes: fixtureBytes(0x1a, 0x45, 0xdf),
  },
  {
    label: "mp4-box-size-below-header",
    mimeType: "video/mp4",
    name: "small.mp4",
    bytes: isoBmffFtyp("isom", ["isom"], 3),
  },
  {
    label: "mp4-box-size-beyond-buffer",
    mimeType: "video/mp4",
    name: "large.mp4",
    bytes: isoBmffFtyp("isom", ["isom"], 4096),
  },
  {
    label: "mp4-unrecognized-brand",
    mimeType: "video/mp4",
    name: "evil.mp4",
    bytes: isoBmffFtyp("evil", ["evil"]),
  },
  { label: "empty-png-body", mimeType: "image/png", name: "empty.png", bytes: new Uint8Array(0) },
  { label: "empty-mp4-body", mimeType: "video/mp4", name: "empty.mp4", bytes: new Uint8Array(0) },
];

/** Returns the canonical valid fixture for a MIME type. */
export function validAttachmentFixture(mimeType: string): AttachmentFixture {
  const fixture = VALID_ATTACHMENT_FIXTURES.find((candidate) => candidate.mimeType === mimeType);
  if (fixture === undefined) {
    throw new RangeError(`no attachment fixture for ${mimeType}`);
  }
  return fixture;
}

import type { AssetJsonObject, AssetKind, AssetMetadata, AssetMediaByKind } from "../../src/media/index.js";

export const SHA_A = "a".repeat(64);
export const SHA_B = "b".repeat(64);

const MEDIA: AssetMediaByKind = {
  image: { width: 1600, height: 900, transparent: false, animated: false },
  sticker: {
    width: 512,
    height: 512,
    transparent: true,
    animated: true,
    animation: {
      frameDurationsMs: [80, 80, 120],
      motion: "the lantern swings",
      file: { name: "lantern.webp", mediaType: "image/webp", bytes: 9000, sha256: SHA_B },
    },
    scaling: "nearest",
    palette: ["#ffcc00", "#102030"],
    cutout: { method: "colour-key", background: "flat green" },
    rests: ["hang"],
    artBox: [0.1, 0.05, 0.9, 0.95],
  },
  backdrop: {
    width: 1920,
    height: 1080,
    transparent: true,
    animated: false,
    plane: "foreground",
    world: "harbour",
    filmStyles: ["woodcut"],
    anchors: [{ kind: "ground", at: [0.25, 0.8], scale: 0.3, depth: 0.7, behind: false }],
    opening: [0.2, 0.1, 0.8, 0.7],
    keepOut: [[0, 0.9, 1, 1]],
  },
  video: {
    width: 1280,
    height: 720,
    durationS: 4.04,
    fps: 24,
    transparent: false,
    sound: [{ codec: "aac", channels: 2, sampleRateHz: 48000 }],
    frameCount: 97,
    codec: "h264",
  },
  audio: { codec: "mp3", channels: 1, sampleRateHz: 44100, durationS: 61.5, language: "en" },
  text: { characters: 1200, language: "en-GB" },
};

/** Valid metadata of a generated asset. Overrides replace whole top-level fields. */
export function asset(kind: AssetKind = "image", overrides: object = {}): AssetMetadata {
  return {
    schema: "pelen/media",
    version: 1,
    id: "asset-1",
    file: { name: "lantern.png", mediaType: "image/png", bytes: 1234, sha256: SHA_A },
    createdAt: "2026-05-01T10:00:00Z",
    content: { title: "Lantern", summary: "A brass lantern", subjects: ["lantern"] },
    provenance: {
      type: "generated",
      system: "example-studio",
      model: "example-image-1",
      prompt: "a brass lantern on a hook",
      seed: 42,
      loras: [{ name: "engraving", weight: 0.8 }],
    },
    rights: { license: "own_work", statement: null },
    quality: { verdict: "unreviewed" },
    kind,
    media: structuredClone(MEDIA[kind]),
    writers: [
      { kind: "person", name: "editor", fields: ["content.title"] },
      {
        kind: "model",
        name: "example-vision-1",
        at: "2026-05-02T10:00:00+02:00",
        sawSha256: SHA_A,
        fields: ["content.summary", "content.subjects"],
      },
    ],
    ...overrides,
  } as AssetMetadata;
}

/** A large, deep block as an application keeps it beside a rendered video. */
export const RENDER_EVIDENCE: AssetJsonObject = {
  snapshot: { revision: 7, docHash: "abc", fps: 24 },
  clips: [{ id: "c1", startS: 0, endS: 2.5, text: null }, { id: "c2", startS: 2.5, endS: 4, nested: [[1, 2], []] }],
  reviewContext: null,
  empty: {},
};

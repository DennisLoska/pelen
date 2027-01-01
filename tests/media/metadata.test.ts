import { describe, expect, expectTypeOf, it } from "vitest";
import { z } from "zod";
import {
  AssetMetadataError,
  AssetMetadataSchema,
  parseAssetMetadata,
  serializeAssetMetadata,
  unknownAssetFields,
  writeAssetFields,
  type AssetAnimation,
  type AssetAttribution,
  type AssetContent,
  type AssetCore,
  type AssetField,
  type AssetFile,
  type AssetKind,
  type AssetMediaByKind,
  type AssetMetadata,
  type AssetProvenance,
  type AssetQuality,
  type AssetRelation,
  type AssetWriter,
  type CollectedProvenance,
  type DerivedProvenance,
  type GeneratedProvenance,
  type ImageMedia,
} from "../../src/media/index.js";
import { runUpgrades } from "../../src/media/metadata.js";
import { RENDER_EVIDENCE, SHA_B, asset } from "./fixtures.js";

const KINDS: AssetKind[] = ["image", "sticker", "backdrop", "video", "audio", "text"];

const failure = (run: () => unknown): AssetMetadataError => {
  try {
    run();
  } catch (error) {
    if (error instanceof AssetMetadataError) return error;
    throw error;
  }
  throw new Error("expected an AssetMetadataError");
};
const paths = (run: () => unknown) => failure(run).issues.map(({ path }) => path);
const parsing = (overrides: object, kind: AssetKind = "image") => () =>
  parseAssetMetadata(asset(kind, overrides));

describe("parseAssetMetadata", () => {
  it.each(KINDS)("round-trips a complete %s without loss", (kind) => {
    const metadata = asset(kind, {
      role: "story-object",
      relations: [{ relation: "start-frame", sha256: SHA_B }],
      extensions: { "example-app": RENDER_EVIDENCE },
    });
    const text = serializeAssetMetadata(metadata);

    expect(JSON.parse(text)).toEqual(metadata);
    expect(serializeAssetMetadata(parseAssetMetadata(JSON.parse(text)))).toBe(text);
    expect(unknownAssetFields(metadata)).toEqual([]);
  });

  it("narrows the media block by kind", () => {
    const metadata = parseAssetMetadata(asset());
    if (metadata.kind === "image") expectTypeOf(metadata.media).toEqualTypeOf<ImageMedia>();
    expect(metadata.kind).toBe("image");
  });

  it("does not accept the media block of another kind", () => {
    expect(paths(parsing({ media: asset("audio").media }))).toContain("media.width");
  });

  it("keeps keys it does not know at every level, and names them", () => {
    const metadata = asset("backdrop");
    const input = {
      ...metadata,
      later: [1],
      file: { ...metadata.file, inode: 7 },
      content: { ...metadata.content, moood: ["calm"] },
      provenance: { ...metadata.provenance, sampler: "euler" },
      media: { ...metadata.media, anchors: [{ kind: "perch", at: [0, 1], scale: 1, depth: 0, behind: true, tilt: 3 }] },
    };
    const parsed = parseAssetMetadata(input);

    expect(parsed).toEqual(input);
    expect(unknownAssetFields(parsed).sort()).toEqual([
      "content.moood",
      "file.inode",
      "later",
      "media.anchors.0.tilt",
      "provenance.sampler",
    ]);
  });

  it("tells foreign JSON, a newer version and broken metadata apart", () => {
    for (const foreign of [null, [], "text", {}, { schema: "other", version: 1 }]) {
      expect(failure(() => parseAssetMetadata(foreign)).code).toBe("unrecognized");
    }
    expect(failure(parsing({ version: 2 })).code).toBe("newer_version");
    for (const version of [0, 1.5, "1", undefined]) {
      expect(failure(parsing({ version }))).toMatchObject({ code: "invalid", issues: [{ path: "version" }] });
    }
  });

  it("refuses what JSON would lose silently", () => {
    const reserved = JSON.parse('{"deep":{"__proto__":{"a":1}}}') as object;
    expect(paths(parsing({ extensions: { app: reserved } }))).toEqual(["extensions.app.deep.__proto__"]);
    for (const value of [Number.NaN, 1n, new Date(0), () => 1, [undefined]]) {
      expect(failure(parsing({ extensions: { app: { value } } })).code).toBe("invalid");
    }
    expect(parsing({ extensions: { app: { value: undefined } } })).not.toThrow();
  });

  it("survives very deep extension data", () => {
    let deep: object = {};
    for (let level = 0; level < 50_000; level++) deep = { deep };
    expect(parsing({ extensions: { app: deep } })).not.toThrow();
  });

  it.each([
    ["a path as filename", { file: { ...asset().file, name: "a/b.png" } }, "file.name"],
    ["a parent folder as filename", { file: { ...asset().file, name: ".." } }, "file.name"],
    ["an uppercase hash", { file: { ...asset().file, sha256: "A".repeat(64) } }, "file.sha256"],
    ["a time without zone", { createdAt: "2026-05-01T10:00:00" }, "createdAt"],
    ["a missing provenance fact", { provenance: { type: "generated", model: "m" } }, "provenance.prompt"],
    ["a seed that JSON rounded", { provenance: { ...asset().provenance, seed: 2 ** 60 } }, "provenance.seed"],
    ["a relation to nothing", { relations: [{ relation: "source" }] }, "relations.0"],
    ["a blank text", { rights: { license: null, statement: " " } }, "rights.statement"],
    ["an extension outside a namespace", { extensions: { "My App": {} } }, "extensions.My App"],
  ])("rejects %s", (_, overrides, path) => {
    expect(paths(parsing(overrides))).toContain(path);
  });

  it("accepts a seed of 64 bits as text", () => {
    const provenance = { ...asset().provenance, seed: "18446744073709551615" };
    expect(parseAssetMetadata(asset("image", { provenance })).provenance).toEqual(provenance);
  });

  it("requires animated to agree with the animation", () => {
    const media = { ...asset("sticker").media, animated: false };
    expect(paths(parsing({ media }, "sticker"))).toEqual(["media.animated"]);
  });

  it("asks for animated only where the schema knows an animation", () => {
    const video = asset("video");
    const foreign = { ...video, media: { ...video.media, animation: { loop: true } } };
    expect(parseAssetMetadata(foreign)).toEqual(foreign);
    expect(unknownAssetFields(foreign as AssetMetadata)).toEqual(["media.animation"]);
  });

  const languages = [
    "en", "en-GB", "gsw", "und", "zh-Hant-TW", "zh-cmn-Hans-CN", "es-419", "sl-rozaj-biske", "de-1996",
    "de-DE-u-co-phonebk", "en-x-pirate", "x-klingon", "FR-ca", "EN-U-CO-PHONEBK", "EN-X-PIRATE", "X-KLINGON",
  ];
  const noLanguages = [
    "fr_CA", "French", "French, maybe", "e", "en-", "-en", "en--GB", "en-GB-", "en-u", "en ", "x-", "en-GB-US",
    // Irregular tags that RFC 5646 keeps for old data.
    "en-GB-oed", "i-ami", "i-bnn", "i-default", "i-enochian", "i-hak", "i-klingon", "i-lux", "i-mingo", "i-navajo",
    "i-pwn", "i-tao", "i-tay", "i-tsu", "sgn-BE-FR", "sgn-BE-NL", "sgn-CH-DE",
  ];

  it.each(["audio", "text"] as const)("takes only well-formed BCP 47 tags as the language of %s", (kind) => {
    const spoken = (language: string) => asset(kind, { media: { ...asset(kind).media, language } });
    for (const tag of languages) expect(() => parseAssetMetadata(spoken(tag)), tag).not.toThrow();
    for (const tag of noLanguages) {
      expect(paths(() => parseAssetMetadata(spoken(tag))), tag).toEqual(["media.language"]);
    }
  });

  it("can be published as JSON Schema", () => {
    expect(z.toJSONSchema(AssetMetadataSchema)).toMatchObject({ oneOf: expect.any(Array) });
  });

  it("means the same in JSON Schema, which knows no flags of a pattern", () => {
    const patterns = (node: unknown, name: string, inside = false): RegExp[] =>
      typeof node !== "object" || node === null
        ? []
        : Object.entries(node).flatMap(([key, value]) =>
            inside && key === "pattern"
              ? [new RegExp(value, "u")]
              : patterns(value, name, inside || key === name),
          );
    const schema = z.toJSONSchema(AssetMetadataSchema);
    const language = patterns(schema, "language");
    const mediaType = patterns(schema, "mediaType");

    expect(language).toHaveLength(2);
    for (const pattern of language) {
      expect(languages.filter((tag) => !pattern.test(tag))).toEqual([]);
      expect(noLanguages.filter((tag) => pattern.test(tag))).toEqual([]);
    }
    expect(mediaType.length).toBeGreaterThan(0);
    for (const pattern of mediaType) {
      expect(pattern.test("image/png")).toBe(true);
      expect(pattern.test("Image/PNG")).toBe(true);
      expect(pattern.test("image")).toBe(false);
    }
    const upper = { ...asset().file, mediaType: "Image/PNG" };
    expect(parseAssetMetadata(asset("image", { file: upper })).file).toEqual(upper);
  });
});

describe("writers", () => {
  it("must name who wrote every description and judgement", () => {
    expect(paths(parsing({ writers: [] }))).toEqual(["content.title", "content.summary", "content.subjects"]);
    expect(paths(parsing({ quality: { verdict: "accepted", aestheticScore: 7 } }))).toEqual([
      "quality.verdict",
      "quality.aestheticScore",
    ]);
  });

  it("must not name a field twice or a field without a value", () => {
    const [person, model] = asset().writers;
    const twice = [person, { ...model, fields: [...model!.fields, "content.title"] }];
    const empty = [{ ...person, fields: ["content.title", "content.mood", "media.plane"] }, model];
    expect(paths(parsing({ writers: twice }))).toEqual(["writers.1.fields.2"]);
    expect(paths(parsing({ writers: empty }))).toEqual(["writers.0.fields.1", "writers.0.fields.2"]);
  });

  it("can also be recorded for media facts, role and rights", () => {
    const writers = [
      ...asset().writers,
      { kind: "program", name: "anchor-finder", fields: ["media.anchors", "rights"] },
    ];
    expect(parsing({ writers }, "backdrop")).not.toThrow();
  });
});

describe("writers of provenance and relations", () => {
  const model = { kind: "model", name: "example-vision-1" } as const;
  const collected = {
    type: "collected", source: "museum", sourceId: null, pageUrl: null, fileUrl: null, author: null, date: null,
    period: "baroque", medium: "oil on panel", collection: null,
  };

  it("can be recorded, but need not be", () => {
    const base = asset("image", { provenance: collected, relations: [{ relation: "duplicate-of", name: "b.png" }] });
    expect(parseAssetMetadata(base)).toEqual(base);
    const fields: AssetField[] = ["provenance.period", "provenance.medium", "relations"];
    const attributed = { ...base, writers: [...base.writers, { ...model, fields }] };
    expect(parseAssetMetadata(attributed)).toEqual(attributed);
  });

  it("must name a field that is there", () => {
    const fields: AssetField[] = ["provenance.period", "relations"];
    const base = asset();
    const wrong = { ...base, writers: [...base.writers, { ...model, fields }] };
    expect(paths(() => parseAssetMetadata(wrong))).toEqual(["writers.2.fields.0", "writers.2.fields.1"]);
  });
});

describe("writeAssetFields", () => {
  const model = { kind: "model", name: "example-vision-2" } as const;

  it("sets values, moves their authorship and leaves the input alone", () => {
    const before = asset();
    const copy = structuredClone(before);
    const after = writeAssetFields(before, model, {
      content: { summary: "A lit lantern", mood: ["warm"] },
      quality: { verdict: "accepted", aestheticScore: 8 },
    });

    expect(before).toEqual(copy);
    expect(after.content).toMatchObject({ title: "Lantern", summary: "A lit lantern", mood: ["warm"] });
    expect(after.writers.map(({ name, fields }) => [name, fields])).toEqual([
      ["editor", ["content.title"]],
      ["example-vision-1", ["content.subjects"]],
      ["example-vision-2", ["content.summary", "content.mood", "quality.verdict", "quality.aestheticScore"]],
    ]);
  });

  it("extends the entry of the same writer and drops entries without fields", () => {
    const once = writeAssetFields(asset(), model, { content: { title: "Lamp" } });
    const twice = writeAssetFields(once, model, { content: { style: "engraving" } });
    expect(twice.writers.map(({ name, fields }) => [name, fields])).toEqual([
      ["example-vision-1", ["content.summary", "content.subjects"]],
      ["example-vision-2", ["content.title", "content.style"]],
    ]);
  });

  it("keeps writers apart that differ only in a key the schema does not know", () => {
    const first = { kind: "person", name: "Ann", editor: { id: 1 } } as const;
    const second = { ...first, editor: { id: 2 } };
    const once = writeAssetFields(asset(), first, { content: { style: "engraving" } });
    const twice = writeAssetFields(once, second, { content: { mood: ["calm"] } });
    const again = writeAssetFields(twice, { ...second, at: undefined }, { content: { setting: "harbour" } });
    expect(again.writers.slice(2)).toEqual([
      { ...first, fields: ["content.style"] },
      { ...second, fields: ["content.mood", "content.setting"] },
    ]);
  });

  it.each([
    ["NaN beside null", null, Number.NaN],
    ["a date beside its text", "2026-05-01T10:00:00.000Z", new Date("2026-05-01T10:00:00Z")],
    ["a bigint", 1, 1n],
  ])("refuses a writer that JSON cannot hold: %s", (_, stored, lost) => {
    const ann = { kind: "person", name: "Ann" } as const;
    const base = asset("image", {
      content: { title: "Lantern" },
      writers: [{ ...ann, editor: stored, fields: ["content.title"] }],
    });
    const change = { content: { style: "engraving" } };
    const incoming = failure(() => writeAssetFields(base, { ...ann, editor: lost } as AssetWriter, change));
    expect([incoming.code, incoming.issues.map(({ path }) => path)]).toEqual(["invalid", ["writer.editor"]]);

    const broken = { ...base, writers: [{ ...base.writers[0]!, editor: lost }] };
    const existing = failure(() => writeAssetFields(broken, ann, change));
    expect([existing.code, existing.issues.map(({ path }) => path)]).toEqual(["invalid", ["writers.0.editor"]]);
  });

  it("removes a field together with its authorship", () => {
    const after = writeAssetFields(asset(), model, { content: { title: undefined } });
    expect("title" in JSON.parse(serializeAssetMetadata(after)).content).toBe(false);
    expect(after.writers.map(({ name }) => name)).toEqual(["example-vision-1"]);
  });

  it("refuses a value that breaks the schema", () => {
    expect(paths(() => writeAssetFields(asset(), model, { quality: { aestheticScore: 11 } }))).toEqual([
      "quality.aestheticScore",
    ]);
  });
});

describe("runUpgrades", () => {
  const steps = {
    1: ({ name, ...rest }: Record<string, unknown>) => ({ ...rest, title: name }),
    2: (metadata: Record<string, unknown>) => ({ ...metadata, added: true }),
  };

  it("runs every step in order and keeps unknown keys", () => {
    const old = { version: 1, name: "x", custom: { a: 1 } };
    expect(runUpgrades(old, steps, 3)).toEqual({ version: 3, title: "x", custom: { a: 1 }, added: true });
    expect(old).toEqual({ version: 1, name: "x", custom: { a: 1 } });
  });

  it("starts in the middle and stops at a gap", () => {
    expect(runUpgrades({ version: 2 }, steps, 3)).toEqual({ version: 3, added: true });
    expect(failure(() => runUpgrades({ version: 1 }, { 2: steps[2] }, 3)).code).toBe("invalid");
  });
});

describe("types and schema", () => {
  // `Required` makes the compiler ask for every field of the types, and the schema must know each of them.
  type Complete<T> = { [K in keyof T]-?: T[K] };
  const file: Complete<AssetFile> = {
    name: "a.png",
    mediaType: "image/png",
    bytes: 1,
    sha256: SHA_B,
    dhash: "0123456789abcdef",
    phash: "0f",
  };
  const picture: Complete<ImageMedia> = {
    width: 1,
    height: 1,
    transparent: true,
    animated: true,
    animation: { frameDurationsMs: [40], motion: "sways", file } satisfies Complete<AssetAnimation>,
    scaling: "smooth",
    palette: ["#000000"],
  };
  const media: { [K in AssetKind]: Complete<AssetMediaByKind[K]> } = {
    image: picture,
    sticker: { ...picture, cutout: { method: "key", background: "green" }, rests: ["perch"], artBox: [0, 0, 1, 1] },
    backdrop: {
      ...picture,
      plane: "frame",
      world: "harbour",
      filmStyles: ["woodcut"],
      anchors: [{ kind: "perch", at: [0, 0], scale: 1, depth: 1, behind: false }],
      opening: [0, 0, 1, 1],
      keepOut: [[0, 0, 1, 1]],
    },
    video: { width: 1, height: 1, durationS: 1, fps: 25, transparent: false, sound: [], frameCount: 25, codec: "vp9" },
    audio: { codec: "opus", channels: 2, sampleRateHz: 48000, durationS: 1, language: "de" },
    text: { characters: 1, language: "de" },
  };
  const content: Complete<AssetContent> = {
    title: "t",
    summary: "s",
    description: "d",
    subjects: ["s"],
    mood: ["m"],
    setting: "s",
    composition: "c",
    standsFor: ["f"],
    tags: ["t"],
    style: "s",
    genre: "other",
    genreSuggestion: "wood_cut",
    recreationPrompt: "r",
  };
  const quality: Complete<AssetQuality> = {
    verdict: "accepted",
    aestheticScore: 0,
    flaws: [],
    notes: "n",
    measurements: { haloScore: 0.25 },
  };
  const provenances: Complete<AssetProvenance>[] = [
    {
      type: "generated",
      system: "s",
      model: "m",
      prompt: "p",
      seed: -1,
      loras: [],
      negativePrompt: "n",
      workflowHash: "h",
      parameters: { steps: 20 },
    } satisfies Complete<GeneratedProvenance>,
    {
      type: "collected",
      source: "s",
      sourceId: "1",
      pageUrl: "p",
      fileUrl: "f",
      author: "a",
      date: "1642",
      period: "p",
      medium: "m",
      collection: "c",
      canonicalFileUrl: "f",
    } satisfies Complete<CollectedProvenance>,
    { type: "derived", process: "render", system: "s", parameters: {} } satisfies Complete<DerivedProvenance>,
    { type: "unknown" },
  ];
  const core: Omit<Complete<AssetCore>, "provenance"> = {
    schema: "pelen/media",
    version: 1,
    id: "1",
    file,
    createdAt: "2026-05-01T10:00:00.123456Z",
    role: "ornament",
    content,
    rights: { license: null, statement: "s" },
    relations: [{ relation: "source", id: "2", name: "b.png", sha256: SHA_B } satisfies Complete<AssetRelation>],
    quality,
    writers: [
      {
        kind: "program",
        name: "n",
        at: "2026-05-01T10:00:00Z",
        sawSha256: SHA_B,
        fields: [
          ...Object.keys(content).map((name) => `content.${name}` as AssetField),
          ...Object.keys(quality).map((name) => `quality.${name}` as AssetField),
        ],
      } satisfies Complete<AssetAttribution>,
    ],
    extensions: {},
  };

  it.each(KINDS.flatMap((kind) => provenances.map((provenance) => [kind, provenance.type, provenance] as const)))(
    "agree on every field of a %s that is %s",
    (kind, _, provenance) => {
      const complete = { ...core, provenance, kind, media: media[kind] } as AssetMetadata;
      expect(parseAssetMetadata(complete)).toEqual(complete);
      expect(unknownAssetFields(complete)).toEqual([]);
    },
  );
});

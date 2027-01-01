import { z } from "zod";
import type { AssetField, AssetMetadata } from "./types.js";

/** Current version of the asset metadata schema. */
export const ASSET_METADATA_VERSION = 1;

/** Value of the `schema` field that marks asset metadata. */
export const ASSET_METADATA_SCHEMA_ID = "pelen/media";

const SLUG = /^[a-z0-9]+(?:[_-][a-z0-9]+)*$/;

const text = z.string().regex(/\S/, "must not be blank");
const slug = z.string().regex(SLUG, "must be a lowercase slug");
const count = z.number().int().nonnegative();
const size = z.number().int().positive();
const seconds = z.number().nonnegative();
const share = z.number().min(0).max(1);
const sha256 = z.string().regex(/^[0-9a-f]{64}$/, "must be a lowercase hex SHA-256");
const time = z.iso.datetime({ offset: true });
const texts = z.array(text).min(1, "must not be empty: leave the field out instead");
const json = z.record(z.string(), z.unknown());
const field = z
  .string()
  .regex(
    /^(?:(?:content|quality|media|provenance)\.[A-Za-z]\w*|role|rights|relations)$/,
    "is no field that has a writer",
  ) as unknown as z.ZodType<AssetField>;
/**
 * Well-formed tags of RFC 5646, without the 17 irregular ones that it keeps for old data (`i-*`, `en-GB-oed`,
 * `sgn-BE-FR`, `sgn-BE-NL`, `sgn-CH-DE`). No language has a subtag of more than three letters, so `French` is refused.
 * Like every pattern here it has no flag `i`, because JSON Schema cannot express one.
 */
const language = z
  .string()
  .regex(
    /^(?:[A-Za-z]{2,3}(?:-[A-Za-z]{3}){0,3}(?:-[A-Za-z]{4})?(?:-(?:[A-Za-z]{2}|\d{3}))?(?:-(?:[A-Za-z\d]{5,8}|\d[A-Za-z\d]{3}))*(?:-[A-WYZa-wyz\d](?:-[A-Za-z\d]{2,8})+)*(?:-[Xx](?:-[A-Za-z\d]{1,8})+)?|[Xx](?:-[A-Za-z\d]{1,8})+)$/,
    "must be a BCP 47 language tag",
  );
const box = z
  .tuple([share, share, share, share])
  .refine(([x0, y0, x1, y1]) => x1 > x0 && y1 > y0, "must satisfy x1 > x0 and y1 > y0");

const contentShape = {
  title: text.optional(),
  summary: text.optional(),
  description: text.optional(),
  subjects: texts.optional(),
  mood: texts.optional(),
  setting: text.optional(),
  composition: text.optional(),
  standsFor: texts.optional(),
  tags: texts.optional(),
  style: text.optional(),
  genre: z
    .enum([
      "painting",
      "engraving",
      "illustration",
      "photography",
      "film_still",
      "game_screenshot",
      "meme",
      "manuscript",
      "diagram",
      "sculpture",
      "other",
    ])
    .optional(),
  genreSuggestion: slug.optional(),
  recreationPrompt: text.optional(),
};
const qualityShape = {
  verdict: z.enum(["unreviewed", "accepted", "rejected"]),
  aestheticScore: z.number().min(0).max(10).optional(),
  flaws: z.array(slug).optional(),
  notes: text.optional(),
  measurements: z.record(z.string(), z.number()).optional(),
};

/** The one difference between reading and {@link unknownFieldsSchema}: what an unknown key does. */
function build(object: typeof z.looseObject) {
  const file = object({
    name: z
      .string()
      .max(255)
      .regex(/^(?!\.{1,2}$)[^/\\\p{Cc}]+$/u, "must be a bare filename"),
    mediaType: z
      .string()
      .regex(/^[A-Za-z0-9][\w.+-]*\/[A-Za-z0-9][\w.+-]*$/, "must be a MIME type")
      .nullable(),
    bytes: count.nullable(),
    sha256: sha256.nullable(),
    dhash: z
      .string()
      .regex(/^[0-9a-f]{16}$/, "must be 16 lowercase hex digits")
      .optional(),
    phash: z
      .string()
      .regex(/^[0-9a-f]+$/, "must be lowercase hex")
      .optional(),
  });
  const provenance = z.discriminatedUnion("type", [
    object({
      type: z.literal("generated"),
      system: text.nullable(),
      model: text.nullable(),
      prompt: text.nullable(),
      seed: z
        .union([z.number().int(), z.string().regex(/^-?\d+$/, "must be a decimal integer")])
        .nullable(),
      loras: z.array(object({ name: text, weight: z.number().nullable() })).nullable(),
      negativePrompt: text.optional(),
      workflowHash: text.optional(),
      parameters: json.optional(),
    }),
    object({
      type: z.literal("collected"),
      source: text.nullable(),
      sourceId: text.nullable(),
      pageUrl: text.nullable(),
      fileUrl: text.nullable(),
      author: text.nullable(),
      date: text.nullable(),
      period: text.nullable(),
      medium: text.nullable(),
      collection: text.nullable(),
      canonicalFileUrl: text.optional(),
    }),
    object({
      type: z.literal("derived"),
      process: slug.nullable(),
      system: text.nullable(),
      parameters: json.optional(),
    }),
    object({ type: z.literal("unknown") }),
  ]);
  const core = {
    schema: z.literal(ASSET_METADATA_SCHEMA_ID),
    version: z.literal(ASSET_METADATA_VERSION),
    id: text.optional(),
    file,
    createdAt: time.nullable(),
    role: slug.optional(),
    content: object(contentShape),
    provenance,
    rights: object({
      license: z
        .enum([
          "public_domain",
          "cc0",
          "cc_by",
          "cc_by_sa",
          "cc_by_nc",
          "cc_by_nd",
          "cc_by_nc_sa",
          "cc_by_nc_nd",
          "restricted",
          "own_work",
        ])
        .nullable(),
      statement: text.nullable(),
    }),
    relations: z
      .array(
        object({
          relation: slug,
          id: text.optional(),
          name: text.optional(),
          sha256: sha256.optional(),
        }).refine(
          ({ id, name, sha256: hash }) => Boolean(id ?? name ?? hash),
          "must name the other asset by id, name or sha256",
        ),
      )
      .optional(),
    quality: object(qualityShape),
  };
  // Last in every file: the parts that only programs read.
  const tail = {
    writers: z.array(
      object({
        kind: z.enum(["model", "person", "program", "source", "unknown"]),
        name: text.nullable(),
        at: time.optional(),
        sawSha256: sha256.optional(),
        fields: z
          .array(
            field,
          )
          .min(1),
      }),
    ),
    extensions: z
      .record(z.string().regex(/^[a-z0-9]+(?:[._-][a-z0-9]+)*$/, "must be a lowercase namespace"), json)
      .optional(),
  };

  const picture = {
    width: size.nullable(),
    height: size.nullable(),
    transparent: z.boolean().nullable(),
    animated: z.boolean().nullable(),
    animation: object({
      frameDurationsMs: z.array(z.number().positive()).min(1).nullable(),
      motion: text.nullable(),
      file: file.optional(),
    }).optional(),
    scaling: z.enum(["smooth", "nearest"]).optional(),
    palette: z
      .array(z.string().regex(/^#[0-9a-f]{6}$/, "must be #rrggbb in lowercase"))
      .min(1)
      .optional(),
  };
  const sound = {
    codec: text.nullable(),
    channels: size.nullable(),
    sampleRateHz: size.nullable(),
  };
  const kind = <K extends string, M extends z.ZodType>(name: K, media: M) =>
    object({ ...core, kind: z.literal(name), media, ...tail });

  return z.discriminatedUnion("kind", [
    kind("image", object(picture)),
    kind(
      "sticker",
      object({
        ...picture,
        cutout: object({ method: text.nullable(), background: text.nullable() }).optional(),
        rests: z.array(slug).min(1).optional(),
        artBox: box.optional(),
      }),
    ),
    kind(
      "backdrop",
      object({
        ...picture,
        plane: slug.nullable(),
        world: text.optional(),
        filmStyles: texts.optional(),
        anchors: z
          .array(
            object({
              kind: slug,
              at: z.tuple([share, share]),
              scale: z.number().positive(),
              depth: share,
              behind: z.boolean(),
            }),
          )
          .optional(),
        opening: box.optional(),
        keepOut: z.array(box).optional(),
      }),
    ),
    kind(
      "video",
      object({
        width: size.nullable(),
        height: size.nullable(),
        durationS: seconds.nullable(),
        fps: z.number().positive().nullable(),
        transparent: z.boolean().nullable(),
        sound: z.array(object(sound)).nullable(),
        frameCount: size.optional(),
        codec: text.optional(),
      }),
    ),
    kind("audio", object({ ...sound, durationS: seconds.nullable(), language: language.optional() })),
    kind("text", object({ characters: count.nullable(), language: language.optional() })),
  ]);
}

/** Known fields that state something about the asset and so need a writer. An unknown key is kept without one. */
function describedFields({ content, quality }: AssetMetadata): string[] {
  const filled = (part: string, shape: object, values: object) =>
    Object.keys(shape)
      .filter((name) => (values as Record<string, unknown>)[name] !== undefined)
      .map((name) => `${part}.${name}`);

  return [
    ...filled("content", contentShape, content),
    ...filled("quality", qualityShape, quality).filter(
      (field) => field !== "quality.verdict" || quality.verdict !== "unreviewed",
    ),
  ];
}

function hasField(metadata: AssetMetadata, field: string): boolean {
  let value: unknown = metadata;
  for (const key of field.split(".")) {
    if (typeof value !== "object" || value === null || !Object.hasOwn(value, key)) return false;
    value = (value as Record<string, unknown>)[key];
  }
  return value !== undefined;
}

function checkWhole(metadata: AssetMetadata, report: (path: (string | number)[], message: string) => void) {
  const attributed = new Set<string>();
  metadata.writers.forEach(({ fields }, writer) => {
    fields.forEach((field, at) => {
      const path = ["writers", writer, "fields", at];
      if (attributed.has(field)) report(path, `${field} already has a writer`);
      else if (!hasField(metadata, field)) report(path, `${field} has no value`);
      attributed.add(field);
    });
  });
  for (const field of describedFields(metadata)) {
    if (!attributed.has(field)) {
      report(field.split("."), "has no entry in writers: name who wrote it, or the kind unknown");
    }
  }
  // In the other kinds `animation` is a key that the schema does not know, and those stay as they are.
  if (metadata.kind === "image" || metadata.kind === "sticker" || metadata.kind === "backdrop") {
    const { animation, animated } = metadata.media;
    if (animation && animated !== true) {
      report(["media", "animated"], "must be true when animation is given");
    }
  }
}

const checked = (object: typeof z.looseObject) =>
  build(object).superRefine((metadata, context) => {
    checkWhole(metadata, (path, message) =>
      context.addIssue({ code: "custom", path, message }),
    );
  });

/**
 * Zod v4 schema for {@link AssetMetadata} of the current version.
 *
 * It keeps keys it does not know at their place. Read files with {@link parseAssetMetadata}, which also upgrades
 * older versions and tells a newer version apart from a broken file.
 */
export const AssetMetadataSchema: z.ZodType<AssetMetadata> = checked(z.looseObject);

let strict: z.ZodType | undefined;

/** The same schema, except that it reports every key it does not know. */
export const unknownFieldsSchema = (): z.ZodType =>
  (strict ??= build(z.strictObject as unknown as typeof z.looseObject));

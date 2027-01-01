# Media metadata

`@pelen/kit/media` describes images, stickers, backdrops, video, audio, and text in one versioned schema. Keep the metadata as a JSON file next to each asset (a sidecar), and every application that reads it understands the same fields.

## Install

`zod` is the only peer dependency:

```bash
npm install @pelen/kit zod@^4
```

## Describe an asset

Every sidecar has the same core and one `media` block that depends on `kind`:

```ts
import { serializeAssetMetadata, sidecarFilename, type AssetMetadata } from "@pelen/kit/media";

const fox: AssetMetadata = {
  schema: "pelen/media",
  version: 1,
  kind: "sticker",
  file: { name: "fox.png", mediaType: "image/png", bytes: 48213, sha256: null },
  createdAt: "2026-05-01T10:00:00Z",
  content: { title: "Fox", summary: "A red fox in the snow", subjects: ["fox", "snow"] },
  provenance: {
    type: "generated",
    system: "example-studio",
    model: null,
    prompt: "a red fox, flat background",
    seed: 42,
    loras: [],
  },
  rights: { license: "own_work", statement: null },
  quality: { verdict: "unreviewed" },
  media: { width: 512, height: 512, transparent: true, animated: false, rests: ["ground"] },
  writers: [{ kind: "person", name: "editor", fields: ["content.title", "content.summary", "content.subjects"] }],
};

console.log(sidecarFilename(fox.file.name)); // "fox.png.meta.json"
console.log(serializeAssetMetadata(fox));
```

| Part | Answers |
| --- | --- |
| `file` | Is it the same file? Name, size, SHA-256, perceptual hashes. |
| `content` | What is it? Title, description, subjects, mood, setting, what it can stand for. |
| `kind`, `role`, `media` | How can it be used? Dimensions, duration, transparency, animation, plane, anchors. |
| `provenance`, `rights`, `relations` | Where did it come from? |
| `quality` | Is it any good? Verdict, score, flaws, measurements. |
| `writers` | Who says so? |

## State what is unknown

- `null` states that a fact is unknown. The example does not know which model painted the fox.
- A missing key states that nobody recorded it, or that it does not apply.
- An empty list means "none": `loras: []` had no LoRAs.

`provenance` is `generated`, `collected`, `derived` (a render, cut, or upscale of other assets), or `unknown`. Use `unknown` instead of a guess.

Values such as `pageUrl` come from outside. Check them before you render them as links.

## Record who wrote it

Each field in `content` and each judgement in `quality` needs a writer, or validation fails. Fields of `media` and `provenance`, `role`, `rights` and `relations` can name a writer too, for example when a model wrote the period of a painting.

`writeAssetFields` sets values and writer together:

```ts
import { writeAssetFields, type AssetMetadata } from "@pelen/kit/media";

declare const fox: AssetMetadata;

const described = writeAssetFields(
  fox,
  { kind: "model", name: "example-vision-model", at: new Date().toISOString() },
  { content: { mood: ["calm"], standsFor: ["patience"] } },
);
console.log(described.writers.length); // 2
```

## Read a sidecar

`parseAssetMetadata` validates parsed JSON and upgrades older versions in memory:

```ts
import { AssetMetadataError, parseAssetMetadata, unknownAssetFields } from "@pelen/kit/media";

declare const text: string;

try {
  const metadata = parseAssetMetadata(JSON.parse(text));
  if (metadata.kind === "video") console.log(metadata.media.durationS);
  console.log(unknownAssetFields(metadata));
} catch (error) {
  if (error instanceof AssetMetadataError) console.error(error.code, error.issues);
}
```

- Keys the schema does not know stay where they are. `unknownAssetFields` lists them, which also finds misspelt fields.
- The error code `newer_version` means that a later release wrote the file. Leave it alone.
- Keep data of your application in `extensions` under your own namespace.

## Import an older format

`importLegacyMetadata` converts other sidecars without losing data. Everything your converter does not `take` lands in the namespace:

```ts
import { importLegacyMetadata } from "@pelen/kit/media";

const metadata = importLegacyMetadata({
  source: { file: "fox.png", caption: "A red fox", shelf: 7 },
  namespace: "example-app",
  convert: (take) => ({
    schema: "pelen/media",
    version: 1,
    kind: "image",
    file: { name: String(take("file")), mediaType: "image/png", bytes: null, sha256: null },
    createdAt: null,
    content: { summary: String(take("caption")) },
    provenance: { type: "unknown" },
    rights: { license: null, statement: null },
    quality: { verdict: "unreviewed" },
    media: { width: null, height: null, transparent: null, animated: null },
    writers: [{ kind: "unknown", name: null, fields: ["content.summary"] }],
  }),
});
console.log(metadata.extensions); // { "example-app": { shelf: 7 } }
```

## Embed for search

`assetEmbeddingText` builds the text for a vector, so that all applications embed alike. It uses the prompt only when nobody described the asset:

```ts
import {
  ASSET_EMBEDDING_DIMENSIONS,
  ASSET_EMBEDDING_TEXT_VERSION,
  assetEmbeddingText,
  type AssetMetadata,
} from "@pelen/kit/media";

declare const fox: AssetMetadata;

const text = assetEmbeddingText(fox);
console.log(text, ASSET_EMBEDDING_TEXT_VERSION, ASSET_EMBEDDING_DIMENSIONS);
```

Store the text version, the model, and the number of dimensions with each vector. The recommended size is 1024 dimensions: with a Matryoshka model, keep the first 1024 values and scale them to length 1. An empty text means that there is nothing to embed.

## Next steps

- Browse every field in the [Media API reference](/api/media).
- Create the vectors with the embedding ladder of the [AI router](ai.md).

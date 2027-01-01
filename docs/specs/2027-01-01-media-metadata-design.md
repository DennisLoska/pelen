# Media Metadata Schema Design Spec

**Date:** 2027-01-01
**Status:** auto-approved | auto-approve: true
**Branch:** `feat/552-media-metadata-schema`
**Issue:** #552
**ADR:** [0032](../adr/0032-media-metadata-entry-point.md)

## 1. Purpose

Applications that keep images, stickers, backdrops, video, audio and text each describe them in their own way. The same fact has several names, other facts are missing, and an application that rewrites a foreign sidecar loses what it does not know. `@pelen/kit/media` defines one versioned schema for a file with metadata next to an asset (a **sidecar**), so that applications can exchange assets and compare them in one search index.

A sidecar answers six questions:

| Question | Where |
| --- | --- |
| What is it? | `content`: title, summary, description, subjects, mood, setting, composition, what it can stand for, tags, style, genre |
| How can it be used? | `kind`, `role` and the `media` block: dimensions, duration, transparency, animation, plane, anchors |
| Where did it come from? | `provenance`, `rights`, `relations` |
| Is it any good? | `quality`: verdict, aesthetic score, flaws, measurements, notes |
| Is it the same file? | `file`: name, bytes, SHA-256, perceptual hashes |
| Who says so? | `writers` |

Vectors and usage statistics are not part of a sidecar. Vectors can be built again from it, and usage changes without the asset.

## 2. Shape

```jsonc
{
  "schema": "pelen/media",
  "version": 1,
  "id": "asset-17",
  "file": { "name": "fox.png", "mediaType": "image/png", "bytes": 48213, "sha256": "…" },
  "createdAt": "2026-05-01T10:00:00Z",
  "role": "story-object",
  "content": { "title": "Fox", "summary": "A red fox in the snow", "subjects": ["fox", "snow"] },
  "provenance": { "type": "generated", "system": null, "model": "example-image-1", "prompt": null, "seed": 42, "loras": [] },
  "rights": { "license": "own_work", "statement": null },
  "relations": [{ "relation": "source", "sha256": "…" }],
  "quality": { "verdict": "accepted", "aestheticScore": 7.5 },
  "kind": "sticker",
  "media": { "width": 512, "height": 512, "transparent": true, "animated": false },
  "writers": [
    { "kind": "person", "name": "editor", "fields": ["content.title", "quality.verdict"] },
    { "kind": "model", "name": "example-vision-1", "sawSha256": "…", "fields": ["content.summary", "content.subjects", "quality.aestheticScore"] }
  ],
  "extensions": { "example-app": { "shelf": 7 } }
}
```

The full field list with its documentation is `src/media/types.ts`, published as the API reference of the Entry Point.

## 3. Decisions

### D1. Shared core plus one block per kind

`kind` is the discriminant and `media` holds the facts of that kind. TypeScript narrows `media` after a check of `kind`, and a sticker cannot carry a sample rate.

- *One flat schema:* most fields would be empty in most files, and nothing says which ones belong to which kind.
- *A block named after its kind (`"sticker": {…}`):* shared facts such as `width` would sit at another path for every kind.

`image`, `sticker` and `backdrop` share the picture facts. A sticker adds its cut-out, its ways of resting and the box of its art. A backdrop adds plane, world, film styles, anchors, opening and keep-out areas. An anchor kind and a resting way use the same words, so a sticker can be matched with a place.

### D2. `null` states "unknown", a missing key states "not recorded"

Facts that every asset of a type has are required keys that accept `null`: the writer must look, and then say that it does not know. Everything else is optional and left out. An empty list means "none": `loras: []` had no LoRAs, `sound: []` is silent, `flaws: []` was checked and is clean. Lists in `content` cannot be empty, because "described, but without subjects" says nothing.

A marker word such as `"unknown"` was rejected. It is a valid title, and every reader would have to filter it out of search texts.

### D3. Four types of provenance

- `generated`: a generative model made it. System, model, prompt, seed and LoRAs.
- `collected`: it was taken in from elsewhere, uploads included. Source, addresses, author, date, period, medium, collection.
- `derived`: software made it from other assets, such as a render, a cut, an upscale or an extracted sound track. It has no model and no prompt, and `null` there would wrongly say that they exist but are unknown. `relations` name the assets it came from.
- `unknown`: nobody recorded the origin.

The issue names the first two. `derived` is added because rendered films and upscales are neither, and `unknown` because guessing one of the others would invent a fact.

A seed beyond `Number.MAX_SAFE_INTEGER` is a decimal string. Generators use 64-bit seeds, and a JSON number would round them without notice.

A describing model sometimes writes a prompt that could recreate a collected picture. That is `content.recreationPrompt`. It never goes into `provenance.prompt`, which states how the asset was made.

### D4. `writers` records who wrote each field

An entry names a model, person, program or source and the fields it wrote. Every known field in `content` and every judgement in `quality` must appear in exactly one entry, and validation fails without it. A legacy value of unknown authorship gets `{ "kind": "unknown", "name": null }`. Fields of `media` and `provenance`, `role`, `rights` and `relations` can be listed too, but need not be: most of them are measured or copied. When a model wrote one, such as the period of a painting, it is listed.

- *An object per value (`{ "value": …, "by": … }`):* doubles the size of the file and makes every read longer.
- *One model for the whole file:* wrong as soon as a person corrects one title.

`sawSha256` is the hash of the file that the writer looked at. When it differs from `file.sha256`, the description is stale. `writeAssetFields` sets values and authorship together. It adds to an existing entry only when everything that entry says about its writer is equal, unknown keys included.

### D5. Zod, as an Optional Peer

The schema is a Zod v4 schema and the package guard allows `zod` in `dist/media`. `@trpc/*` stays confined to `dist/rpc`.

- `zod` already is an Optional Peer of the package (ADR-0011), so nothing new is installed by anybody who does not import `./media`.
- Validation is the purpose of this Entry Point. Written by hand, it would be a second validator to test, without error paths and without JSON Schema export for tools in other languages.
- `dist/media` may import `zod` and its own modules, nothing else. Both the boundary test and `verify:package` enforce it.

The public types are interfaces written by hand. The compiler checks that the schema returns them, and a test with every field set checks that the schema knows each one. Inferred types would lose their documentation in the published declarations.

### D6. Unknown data is never dropped

Three rules cover the three cases:

1. **Unknown keys** at any level stay where they are. `unknownAssetFields` lists them, so a writer notices a misspelt field. Strict parsing was rejected, because one foreign key would make a file unreadable.
2. **Application data** goes into `extensions.<namespace>`. Its content is not validated beyond being JSON. Large blocks such as the evidence of a render belong here unchanged.
3. **Legacy formats** are converted with `importLegacyMetadata`. The converter takes values out of the old sidecar, and everything it does not take lands in the namespace. Forgetting a field therefore cannot lose it.

`parseAssetMetadata` refuses what JSON would lose silently: `NaN`, functions, dates, and the key `__proto__`.

### D7. Versions

- `version` is an integer. Adding an optional field needs no new version, because older readers keep it as an unknown key. A new required field, a new value of a closed list (`kind`, `genre`, `license`, `verdict`, `provenance.type`, `writers.kind`), and a changed meaning or type need one.
- Reading upgrades an older version in memory, one step per version. A step keeps unknown keys, and moves a value without a new place into `extensions["pelen.v<n>"]`.
- A newer version fails with the code `newer_version`. An application must leave such a file alone.
- Lists that grow with use are open: `role`, `relation`, `plane`, resting ways, flaws and processes are slugs with documented common values.

Version 1 is the first one, so the table of steps is empty. The runner is tested with steps of its own.

### D8. One text for embeddings

`assetEmbeddingText(metadata)` is pure and the same for all kinds. It holds what the asset shows, and for collected works who made it and when. Filenames, addresses, hashes, scores and notes stay out.

- The prompt is used only when there is neither a summary nor a description. It says what was asked for, not what can be seen.
- One line per field, in order of weight, cut at 6000 code points. The cut hits the least important fields.
- `ASSET_EMBEDDING_TEXT_VERSION` changes with the text. Store it with the vector, together with the model and the number of dimensions.

**Recommended dimensions: 1024**, exported as `ASSET_EMBEDDING_DIMENSIONS`. Ask the model for its native vector, keep the first 1024 values and scale them to length 1. This needs a model trained for it (Matryoshka), such as Qwen3 Embedding 8B with 4096 native dimensions. 4096 is what the model returns, 1024 is what is stored. The two numbers do not contradict each other.

The reason is size: 40,000 vectors take 156 MiB instead of 625 MiB, and a scan reads a quarter of the memory. What it costs in recall was **not** measured here, because no full-length vectors of a real library were at hand. An application that rebuilds its index should compare the ten nearest neighbours of a sample at both lengths before it discards the long vectors.

### D9. One name for the sidecar

`<filename>.meta.json` in the folder of the asset: `fox.png` has `fox.png.meta.json`.

- The extension stays in the name. With the stem alone, `fox.png` and `fox.jpg` would share a sidecar.
- The file is not hidden. Hidden files are missed by globs, copies and archives, and then the asset arrives without its metadata.
- The name of the asset can be read back from it with `assetFilename`.

Older names stay the business of the application that used them: it reads them until its migration is verified.

### D10. Derived values are not stored

Aspect ratio, orientation, a label such as `1080p` and "is public domain" follow from other fields. Stored twice, they can contradict each other.

## 4. Public surface

`parseAssetMetadata`, `serializeAssetMetadata`, `unknownAssetFields`, `writeAssetFields`, `importLegacyMetadata`, `assetEmbeddingText`, `sidecarFilename`, `assetFilename`, `AssetMetadataSchema`, `AssetMetadataError`, the constants for schema, version and embedding, and the types. Reading and writing files stays with the application.

## 5. Rules for a migration

1. Take a backup and verify it before the first write.
2. Convert with `importLegacyMetadata`. Take a value only when the result holds it.
3. Turn `"unknown"`, `""` and empty lists of descriptions into missing keys or `null`.
4. Never derive a licence, source, prompt or model. When the old file does not say it, state `null` or the type `unknown`.
5. Give old descriptions the writer kind `unknown`, unless the old file names the model.
6. Measure what the file itself can answer: dimensions, bytes, SHA-256, transparency, duration.
7. Compare counts, and check that every old value is found in the new file or its namespace, before the old sidecars go.

## 6. Verification

Root tests in `tests/media/` cover the round trip of every kind, unknown keys at every level, authorship, upgrades, lossless import and the embedding text. The boundary test and `npm run verify:package` cover the package shape on Node, Bun, Deno and edge bundles. The demo does not use the Entry Point, so no Demo Surface can observe it.

## 7. Out of scope

Publishing a release, reading and writing files, search itself, and the conversion of any particular application.

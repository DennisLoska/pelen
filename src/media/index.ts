/**
 * One versioned schema for the metadata of media assets, with validation, lossless import of older sidecars, the text
 * for embeddings and the name of the sidecar file.
 *
 * Isomorphic and without Node-only APIs. Requires the Optional Peer `zod`.
 *
 * @packageDocumentation
 */

export { ASSET_METADATA_SCHEMA_ID, ASSET_METADATA_VERSION, AssetMetadataSchema } from "./schema.js";
export {
  importLegacyMetadata,
  parseAssetMetadata,
  serializeAssetMetadata,
  unknownAssetFields,
  writeAssetFields,
} from "./metadata.js";
export type {
  AssetFieldValues,
  ImportLegacyMetadataOptions,
  TakeLegacyValue,
} from "./metadata.js";
export {
  ASSET_EMBEDDING_DIMENSIONS,
  ASSET_EMBEDDING_TEXT_VERSION,
  assetEmbeddingText,
} from "./embedding-text.js";
export { assetFilename, sidecarFilename } from "./sidecar-name.js";
export { AssetMetadataError } from "./errors.js";
export type { AssetMetadataErrorCode, AssetMetadataIssue } from "./errors.js";
export type {
  AssetAnimation,
  AssetAttribution,
  AssetBox,
  AssetContent,
  AssetCore,
  AssetField,
  AssetFile,
  AssetGenre,
  AssetJsonObject,
  AssetKind,
  AssetLicense,
  AssetLora,
  AssetMediaByKind,
  AssetMetadata,
  AssetProvenance,
  AssetQuality,
  AssetRelation,
  AssetRights,
  AssetWriter,
  AudioMedia,
  BackdropAnchor,
  BackdropMedia,
  CollectedProvenance,
  DerivedProvenance,
  GeneratedProvenance,
  ImageMedia,
  SoundTrack,
  StickerCutout,
  StickerMedia,
  TextMedia,
  UnknownProvenance,
  VideoMedia,
} from "./types.js";

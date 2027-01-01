import type { AssetMetadata } from "./types.js";

/**
 * Version of the text that {@link assetEmbeddingText} builds. Store it with every vector: vectors of different versions
 * do not belong in one index.
 */
export const ASSET_EMBEDDING_TEXT_VERSION = 1;

/**
 * Recommended number of dimensions of a stored vector.
 *
 * Models with Matryoshka embeddings return more. Keep the first 1024 values and scale them to length 1.
 */
export const ASSET_EMBEDDING_DIMENSIONS = 1024;

const MAX_CODE_POINTS = 6000;

/** Lone surrogates have no UTF-8 form, and control characters mean nothing to a model. */
const clean = (value: string): string =>
  value
    .replace(/[\p{Cc}\p{Cs}]+/gu, " ")
    .normalize("NFKC")
    .replace(/\s+/g, " ")
    .trim();

/**
 * Builds the text of an asset that is turned into a vector for semantic search.
 *
 * It holds what the asset shows and, for collected works, who made it and when. Filenames, addresses, hashes, scores and
 * notes stay out. The prompt is used only when nobody described the asset, because it says what was asked for, not what
 * can be seen. Fields come in order of weight, so the limit of 6000 code points cuts the least important ones.
 *
 * @param metadata - Metadata of the asset.
 * @returns One line per field, or an empty string when there is nothing to embed. Skip the asset then.
 * @example
 * ```ts
 * import { assetEmbeddingText } from "@pelen/kit/media";
 * import type { AssetMetadata } from "@pelen/kit/media";
 *
 * declare const metadata: AssetMetadata;
 * declare function embed(text: string): Promise<number[]>;
 *
 * const text = assetEmbeddingText(metadata);
 * if (text) await embed(text);
 * ```
 */
export function assetEmbeddingText(metadata: AssetMetadata): string {
  const { content, provenance } = metadata;
  const work = provenance.type === "collected" ? provenance : undefined;
  const made = provenance.type === "generated" ? provenance.prompt : undefined;
  const described = content.summary ?? content.description;

  const lines: [label: string, value: string | readonly string[] | null | undefined][] = [
    ["", content.title],
    ["By", work?.author],
    ["Date", work?.date],
    ["", content.summary],
    ["", content.description],
    ["", described ? undefined : (content.recreationPrompt ?? made)],
    ["Subjects", content.subjects],
    ["Setting", content.setting],
    ["Mood", content.mood],
    ["Stands for", content.standsFor],
    ["Tags", content.tags],
    ["Style", content.style],
    ["Genre", content.genreSuggestion ?? (content.genre === "other" ? undefined : content.genre)],
    ["Period", work?.period],
    ["Medium", work?.medium],
    ["Collection", work?.collection],
    ["Composition", content.composition],
  ];
  const built = lines
    .map(([label, value]) => {
      const cleaned = (typeof value === "string" ? [value] : (value ?? []))
        .map(clean)
        .filter(Boolean)
        .join(", ");

      return label && cleaned ? `${label}: ${cleaned}` : cleaned;
    })
    .filter(Boolean)
    .join("\n");

  return Array.from(built).slice(0, MAX_CODE_POINTS).join("").trimEnd();
}

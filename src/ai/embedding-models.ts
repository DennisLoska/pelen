/**
 * Known Embedding Models: static catalog of curated text embedding models shipped by pelen.
 *
 * Pure data without runtime imports so it runs unchanged on Node, Bun, Deno, edge workers, and browsers.
 *
 * @module
 */

import type { EmbeddingModelDefinition } from "./types.js";

/** Built-in provider kinds with curated Known Embedding Models. */
export type KnownEmbeddingProvider = "openai" | "gemini" | "opencode-go";

/** Shape of {@link KNOWN_EMBEDDING_MODELS}: curated text embedding models by provider kind. */
export interface KnownEmbeddingModelsTable {
  /** OpenAI Embeddings models (`openai()`). */
  readonly openai: readonly EmbeddingModelDefinition[];
  /** Google Gemini embedding models (`gemini()`). */
  readonly gemini: readonly EmbeddingModelDefinition[];
  /** OpenCode Go embedding models (`opencodeGo()`). */
  readonly "opencode-go": readonly EmbeddingModelDefinition[];
}

function freezeAll(models: readonly EmbeddingModelDefinition[]): readonly EmbeddingModelDefinition[] {
  return Object.freeze(models.map((model) => Object.freeze(model)));
}

/**
 * Curated text embedding models for built-in providers with an embeddings API, keyed by provider
 * kind. Deep-frozen.
 *
 * Anthropic is intentionally excluded because it does not offer an embeddings API.
 *
 * @example
 * ```ts
 * import { KNOWN_EMBEDDING_MODELS } from "@pelen/kit/ai";
 *
 * const model = KNOWN_EMBEDDING_MODELS.openai.find((entry) => entry.default);
 * console.log(model?.id, model?.dimensions);
 * ```
 */
export const KNOWN_EMBEDDING_MODELS: KnownEmbeddingModelsTable = Object.freeze({
  openai: freezeAll([
    {
      provider: "openai",
      id: "text-embedding-3-small",
      label: "Text Embedding 3 Small",
      description: "Low-cost general-purpose text embeddings.",
      dimensions: 1536,
      default: true,
    },
    {
      provider: "openai",
      id: "text-embedding-3-large",
      label: "Text Embedding 3 Large",
      description: "Higher-accuracy text embeddings.",
      dimensions: 3072,
    },
  ]),
  gemini: freezeAll([
    {
      provider: "gemini",
      id: "gemini-embedding-2",
      label: "Gemini Embedding 2",
      description: "Current Gemini embedding model.",
      dimensions: 3072,
      default: true,
    },
    {
      provider: "gemini",
      id: "gemini-embedding-001",
      label: "Gemini Embedding 001",
      description: "Previous-generation Gemini text embeddings.",
      dimensions: 3072,
    },
  ]),
  "opencode-go": freezeAll([
    {
      provider: "opencode-go",
      id: "qwen3-embedding-8b",
      label: "Qwen3 Embedding 8B",
      description: "OpenCode Go multilingual text embeddings.",
      dimensions: 4096,
      default: true,
    },
  ]),
});

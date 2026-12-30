/**
 * Known Image Models: static catalog of curated image generation models shipped by pelen.
 *
 * Pure data without runtime imports so it runs unchanged on Node, Bun, Deno, edge workers, and browsers.
 *
 * @module
 */

import type { ImageModelDefinition } from "./types.js";

/** Built-in provider kinds with curated Known Image Models. */
export type KnownImageProvider = "openai" | "gemini";

/** Shape of {@link KNOWN_IMAGE_MODELS}: curated image generation models by provider kind. */
export interface KnownImageModelsTable {
  /** OpenAI GPT Image models (`openai()`). */
  readonly openai: readonly ImageModelDefinition[];
  /** Google Gemini image models (`gemini()`). */
  readonly gemini: readonly ImageModelDefinition[];
}

function freezeAll(models: readonly ImageModelDefinition[]): readonly ImageModelDefinition[] {
  return Object.freeze(models.map((model) => Object.freeze(model)));
}

/**
 * Curated image generation models for built-in providers, keyed by provider kind. Deep-frozen.
 *
 * @remarks Lists only models without an announced shutdown on 2026-12-30. The Router catalogs and
 * validates image routes but does not generate images.
 * @example
 * ```ts
 * import { KNOWN_IMAGE_MODELS } from "@pelen/kit/ai";
 *
 * const ids = KNOWN_IMAGE_MODELS.gemini.map((model) => model.id);
 * console.log(ids);
 * ```
 */
export const KNOWN_IMAGE_MODELS: KnownImageModelsTable = Object.freeze({
  openai: freezeAll([
    { provider: "openai", id: "gpt-image-2.6-sunburst", label: "GPT Image 2.6 Sunburst", default: true },
    { provider: "openai", id: "gpt-image-2.6-flare", label: "GPT Image 2.6 Flare" },
    { provider: "openai", id: "gpt-image-2.5-sunburst", label: "GPT Image 2.5 Sunburst" },
    { provider: "openai", id: "gpt-image-2.5-flare", label: "GPT Image 2.5 Flare" },
  ]),
  gemini: freezeAll([
    { provider: "gemini", id: "gemini-nano-banana-3", label: "Nano Banana 3", default: true },
    { provider: "gemini", id: "gemini-nano-banana-2.1", label: "Nano Banana 2.1" },
    { provider: "gemini", id: "gemini-3-pro-image", label: "Nano Banana Pro" },
    { provider: "gemini", id: "gemini-3.1-flash-lite-image", label: "Nano Banana 2 Lite" },
  ]),
});

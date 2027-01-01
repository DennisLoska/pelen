import type { ModelPricing, ProviderPricingTable } from "./types.js";

const ONE_MILLION = 1_000_000;
const MODELS_PREFIX = "models/";

/**
 * Built-in prices for common OpenAI, Anthropic, Google Gemini, Muse and DeepSeek Models, used for usage cost estimates.
 *
 * @remarks Frozen. Keys are bare Model IDs; {@link estimateUsageCostUsd} checks exact keys first and
 * falls back from a single `models/` prefix to the bare ID. Models missing from the table are estimated at `0`.
 * Pass {@link RouterConfig.pricing} to add or override entries.
 */
export const DEFAULT_MODEL_PRICING: ProviderPricingTable = Object.freeze({
  // Muse, DeepSeek and Claude Haiku 5.5: list rates read on 2027-01-01.
  // Muse: https://models.dev (`opencode-go`, updated 2026-12-16)
  "muse-ember-1.1": Object.freeze({
    inputPerMillionUsd: 0.07,
    outputPerMillionUsd: 0.35,
    cachedInputPerMillionUsd: 0.002,
  }),
  // DeepSeek: https://api-docs.deepseek.com/quick_start/pricing. Peak rate, so estimates never run
  // low; off-peak (all but 01:00-04:00 and 06:00-10:00 UTC on weekdays) is half.
  "deepseek-v4.1-flash": Object.freeze({
    inputPerMillionUsd: 0.3,
    outputPerMillionUsd: 1.2,
    cachedInputPerMillionUsd: 0.006,
  }),
  // Claude Haiku 5.5: https://platform.claude.com/docs/en/about-claude/pricing. Rate for prompts up
  // to 100,000 tokens; longer prompts cost five times as much, which a flat table cannot express.
  "claude-haiku-5-5": Object.freeze({
    inputPerMillionUsd: 0.1,
    outputPerMillionUsd: 0.5,
    cachedInputPerMillionUsd: 0.01,
    cacheWritePerMillionUsd: 0.125,
  }),
  // OpenAI
  "gpt-4o": Object.freeze({
    inputPerMillionUsd: 2.5,
    outputPerMillionUsd: 10,
    cachedInputPerMillionUsd: 1.25,
  }),
  "gpt-4o-mini": Object.freeze({
    inputPerMillionUsd: 0.15,
    outputPerMillionUsd: 0.6,
    cachedInputPerMillionUsd: 0.075,
  }),
  "gpt-4.1": Object.freeze({
    inputPerMillionUsd: 2,
    outputPerMillionUsd: 8,
    cachedInputPerMillionUsd: 0.5,
  }),
  "gpt-4.1-mini": Object.freeze({
    inputPerMillionUsd: 0.4,
    outputPerMillionUsd: 1.6,
    cachedInputPerMillionUsd: 0.1,
  }),
  "gpt-4.1-nano": Object.freeze({
    inputPerMillionUsd: 0.1,
    outputPerMillionUsd: 0.4,
    cachedInputPerMillionUsd: 0.025,
  }),
  "o3-mini": Object.freeze({
    inputPerMillionUsd: 1.1,
    outputPerMillionUsd: 4.4,
    cachedInputPerMillionUsd: 0.55,
  }),
  "o4-mini": Object.freeze({
    inputPerMillionUsd: 1.1,
    outputPerMillionUsd: 4.4,
    cachedInputPerMillionUsd: 0.275,
  }),
  "text-embedding-3-small": Object.freeze({
    inputPerMillionUsd: 0.02,
    outputPerMillionUsd: 0,
  }),
  "text-embedding-3-large": Object.freeze({
    inputPerMillionUsd: 0.13,
    outputPerMillionUsd: 0,
  }),
  // Anthropic
  "claude-sonnet-4-5": Object.freeze({
    inputPerMillionUsd: 3,
    outputPerMillionUsd: 15,
    cachedInputPerMillionUsd: 0.3,
    cacheWritePerMillionUsd: 3.75,
  }),
  "claude-sonnet-4-0": Object.freeze({
    inputPerMillionUsd: 3,
    outputPerMillionUsd: 15,
    cachedInputPerMillionUsd: 0.3,
    cacheWritePerMillionUsd: 3.75,
  }),
  "claude-3-5-sonnet-latest": Object.freeze({
    inputPerMillionUsd: 3,
    outputPerMillionUsd: 15,
    cachedInputPerMillionUsd: 0.3,
    cacheWritePerMillionUsd: 3.75,
  }),
  "claude-3-5-haiku-latest": Object.freeze({
    inputPerMillionUsd: 0.8,
    outputPerMillionUsd: 4,
    cachedInputPerMillionUsd: 0.08,
    cacheWritePerMillionUsd: 1,
  }),
  "claude-haiku-4-5": Object.freeze({
    inputPerMillionUsd: 1,
    outputPerMillionUsd: 5,
    cachedInputPerMillionUsd: 0.1,
    cacheWritePerMillionUsd: 1.25,
  }),
  "claude-opus-4-1": Object.freeze({
    inputPerMillionUsd: 15,
    outputPerMillionUsd: 75,
    cachedInputPerMillionUsd: 1.5,
    cacheWritePerMillionUsd: 18.75,
  }),
  "claude-opus-4-0": Object.freeze({
    inputPerMillionUsd: 15,
    outputPerMillionUsd: 75,
    cachedInputPerMillionUsd: 1.5,
    cacheWritePerMillionUsd: 18.75,
  }),
  // Google Gemini
  "gemini-4-hydrogen": Object.freeze({
    inputPerMillionUsd: 1.5,
    outputPerMillionUsd: 7.5,
    cachedInputPerMillionUsd: 0.075,
  }),
  "gemini-3.8-flash": Object.freeze({
    inputPerMillionUsd: 1.5,
    outputPerMillionUsd: 7.5,
    cachedInputPerMillionUsd: 0.15,
  }),
  "gemini-3.5-flash": Object.freeze({
    inputPerMillionUsd: 1.5,
    outputPerMillionUsd: 9,
    cachedInputPerMillionUsd: 0.15,
  }),
  "gemini-4-argon": Object.freeze({
    inputPerMillionUsd: 4,
    outputPerMillionUsd: 20,
    cachedInputPerMillionUsd: 0.2,
  }),
  "gemini-2.5-pro": Object.freeze({
    inputPerMillionUsd: 1.25,
    outputPerMillionUsd: 10,
    cachedInputPerMillionUsd: 0.125,
  }),
  "gemini-2.5-flash": Object.freeze({
    inputPerMillionUsd: 0.3,
    outputPerMillionUsd: 2.5,
    cachedInputPerMillionUsd: 0.03,
  }),
  "gemini-2.5-flash-lite": Object.freeze({
    inputPerMillionUsd: 0.1,
    outputPerMillionUsd: 0.4,
    cachedInputPerMillionUsd: 0.01,
  }),
  "gemini-embedding-2": Object.freeze({
    inputPerMillionUsd: 0.2,
    outputPerMillionUsd: 0,
  }),
  "gemini-embedding-001": Object.freeze({
    inputPerMillionUsd: 0.15,
    outputPerMillionUsd: 0,
  }),
});

function nonNegativeFinite(value: number | undefined): number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : 0;
}

function lookupPricing(
  model: string,
  pricing: ProviderPricingTable,
): ModelPricing | undefined {
  if (Object.hasOwn(pricing, model)) {
    return pricing[model];
  }
  if (model.startsWith(MODELS_PREFIX)) {
    const bare = model.slice(MODELS_PREFIX.length);
    if (bare.length > 0 && !bare.includes("/") && Object.hasOwn(pricing, bare)) {
      return pricing[bare];
    }
  }
  return undefined;
}

/**
 * Resolves USD cost and pricing coverage for a completion given token counts and a pricing table.
 *
 * Distinguishes a known `$0` rate (`pricingKnown: true`) from an unlisted Model
 * (`pricingKnown: false`). When `cachedInputTokens` or `cacheWriteInputTokens` are provided,
 * they are treated as disjoint subsets of `inputTokens` billed at `cachedInputPerMillionUsd`
 * and `cacheWritePerMillionUsd` respectively (falling back to `inputPerMillionUsd` when omitted).
 *
 * @param model - Exact Model ID to look up in `pricing`.
 * @param inputTokens - Input tokens, including cached and cache-write ones.
 * @param outputTokens - Output tokens.
 * @param pricing - Price table; defaults to {@link DEFAULT_MODEL_PRICING}.
 * @param cachedInputTokens - Cached subset of `inputTokens`, capped at `inputTokens`.
 * @param cacheWriteInputTokens - Prompt Cache write subset of `inputTokens`, capped at remaining `inputTokens` after `cachedInputTokens`.
 * @returns The non-negative USD cost and whether `model` was present in `pricing`.
 * @example
 * ```ts
 * import { DEFAULT_MODEL_PRICING, resolveUsageCostUsd } from "@pelen/kit/ai";
 *
 * const pricing = {
 *   ...DEFAULT_MODEL_PRICING,
 *   "gpt-6-luna": { inputPerMillionUsd: 0.4, outputPerMillionUsd: 1.6, cachedInputPerMillionUsd: 0.1 },
 * };
 * const { costUsd, pricingKnown } = resolveUsageCostUsd("gpt-6-luna", 12_000, 800, pricing, 4_000);
 * ```
 */
export function resolveUsageCostUsd(
  model: string,
  inputTokens: number,
  outputTokens: number,
  pricing: ProviderPricingTable = DEFAULT_MODEL_PRICING,
  cachedInputTokens?: number,
  cacheWriteInputTokens?: number,
): { costUsd: number; pricingKnown: boolean } {
  const entry = lookupPricing(model, pricing);
  if (entry === undefined) {
    return { costUsd: 0, pricingKnown: false };
  }

  const safeInput = nonNegativeFinite(inputTokens);
  const safeOutput = nonNegativeFinite(outputTokens);
  const safeCached = Math.min(nonNegativeFinite(cachedInputTokens), safeInput);
  const safeCacheWrite = Math.min(nonNegativeFinite(cacheWriteInputTokens), safeInput - safeCached);
  const uncachedInput = safeInput - safeCached - safeCacheWrite;

  const inputRate = nonNegativeFinite(entry.inputPerMillionUsd);
  const outputRate = nonNegativeFinite(entry.outputPerMillionUsd);
  const cachedRate =
    entry.cachedInputPerMillionUsd !== undefined
      ? nonNegativeFinite(entry.cachedInputPerMillionUsd)
      : inputRate;
  const cacheWriteRate =
    entry.cacheWritePerMillionUsd !== undefined
      ? nonNegativeFinite(entry.cacheWritePerMillionUsd)
      : inputRate;

  const cost =
    (uncachedInput / ONE_MILLION) * inputRate +
    (safeCached / ONE_MILLION) * cachedRate +
    (safeCacheWrite / ONE_MILLION) * cacheWriteRate +
    (safeOutput / ONE_MILLION) * outputRate;

  return {
    costUsd: Number.isFinite(cost) && cost >= 0 ? cost : 0,
    pricingKnown: true,
  };
}

/**
 * Estimates USD cost for a completion given token counts and a pricing table.
 *
 * Unknown Models return `0`. When `cachedInputTokens` or `cacheWriteInputTokens` are provided,
 * they are treated as disjoint subsets of `inputTokens` billed at `cachedInputPerMillionUsd`
 * and `cacheWritePerMillionUsd` respectively (falling back to `inputPerMillionUsd` when omitted).
 *
 * @param model - Model ID to look up in `pricing` (exact key first, then bare ID for a single `models/` prefix).
 * @param inputTokens - Input tokens, including cached and cache-write ones.
 * @param outputTokens - Output tokens.
 * @param pricing - Price table; defaults to {@link DEFAULT_MODEL_PRICING}.
 * @param cachedInputTokens - Cached subset of `inputTokens`, capped at `inputTokens`.
 * @param cacheWriteInputTokens - Prompt Cache write subset of `inputTokens`, capped at remaining `inputTokens` after `cachedInputTokens`.
 * @returns Estimated cost in US dollars, never negative.
 * @remarks Exact keys in `pricing` take precedence; if absent and `model` has a single `models/` prefix (as used by Google Gemini resource names), the bare Model ID is checked as a fallback.
 * @example
 * ```ts
 * import { DEFAULT_MODEL_PRICING, estimateUsageCostUsd } from "@pelen/kit/ai";
 *
 * const pricing = {
 *   ...DEFAULT_MODEL_PRICING,
 *   "gpt-6.2-sol": { inputPerMillionUsd: 2, outputPerMillionUsd: 8, cachedInputPerMillionUsd: 0.5 },
 * };
 * const usd = estimateUsageCostUsd("gpt-6.2-sol", 12_000, 800, pricing, 4_000);
 * ```
 */
export function estimateUsageCostUsd(
  model: string,
  inputTokens: number,
  outputTokens: number,
  pricing: ProviderPricingTable = DEFAULT_MODEL_PRICING,
  cachedInputTokens?: number,
  cacheWriteInputTokens?: number,
): number {
  return resolveUsageCostUsd(
    model,
    inputTokens,
    outputTokens,
    pricing,
    cachedInputTokens,
    cacheWriteInputTokens,
  ).costUsd;
}

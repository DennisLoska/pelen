import { createBuilder } from "./builder.js";
import { PelenError, type PelenErrorOptions } from "./errors.js";
import { PELEN_USER_AGENT, PELEN_VERSION } from "./providers/opencode-go.js";
import { createRouter } from "./router/router.js";
import type { Router, RouterBuilder, RouterConfig } from "./types.js";

export function pelen(): RouterBuilder;
export function pelen(config: RouterConfig): Router;
export function pelen(config?: RouterConfig): RouterBuilder | Router {
  return config === undefined ? createBuilder(createRouter) : createRouter(config);
}

export { createRouter };
export { opencodeGo, openai, anthropic, openaiCompatible, lmstudio, custom } from "./providers/index.js";
export { PELEN_VERSION, PELEN_USER_AGENT };
export { memoryCooldownStore, fileCooldownStore } from "./cooldowns/index.js";
export type { FileCooldownStoreOptions } from "./cooldowns/index.js";
export { parseRateLimitHeaders } from "./transports/rate-limits.js";
export type { ProviderRateLimits, RateLimitHeadersInput } from "./transports/rate-limits.js";
export {
  DEFAULT_MODEL_PRICING,
  estimateUsageCostUsd,
  evaluateProviderBudget,
  memoryUsageLedger,
} from "./usage/index.js";
export type {
  BudgetEvaluation,
  BudgetMode,
  BudgetPolicy,
  MemoryUsageLedgerOptions,
  ModelPricing,
  ProviderPricingTable,
  ProviderUsageStatus,
  UsageLedger,
  UsageRecord,
  UsageSummary,
  UsageSummaryFilter,
} from "./usage/index.js";
export { PelenError, ModelNotAllowedError, RoutesExhaustedError } from "./errors.js";
export type { PelenErrorOptions };
export type * from "./types.js";

/** @deprecated Use `pelen`. Removed in 1.0.0. */
export const kerf: typeof pelen = pelen;
/** @deprecated Use `PelenError`. Removed in 1.0.0. */
export const KerfError = PelenError;
/** @deprecated Use `PelenError`. Removed in 1.0.0. */
export type KerfError = PelenError;
/** @deprecated Use `PelenErrorOptions`. Removed in 1.0.0. */
export type KerfErrorOptions = PelenErrorOptions;
/** @deprecated Use `PELEN_VERSION`. Removed in 1.0.0. */
export const KERF_VERSION = PELEN_VERSION;
/** @deprecated Use `PELEN_USER_AGENT`. Removed in 1.0.0. */
export const KERF_USER_AGENT = PELEN_USER_AGENT;

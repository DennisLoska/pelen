import type { ProviderId } from "../types.js";

/**
 * Token prices of one Model in US dollars per million tokens.
 */
export interface ModelPricing {
  /** Price per million uncached input tokens. */
  readonly inputPerMillionUsd: number;
  /** Price per million output tokens. */
  readonly outputPerMillionUsd: number;
  /** Price per million cached input tokens; the input price applies when omitted. */
  readonly cachedInputPerMillionUsd?: number;
}

/**
 * Model prices keyed by exact Model ID, used for usage cost estimates.
 */
export type ProviderPricingTable = Readonly<Record<string, ModelPricing>>;

/**
 * Token counts and estimated cost of one successful completion, written to a {@link UsageLedger}.
 */
export interface UsageRecord {
  /** Provider that served the completion. */
  readonly provider: ProviderId;
  /** Model that served the completion. */
  readonly model: string;
  /** Input tokens, including cached ones. */
  readonly inputTokens: number;
  /** Output tokens. */
  readonly outputTokens: number;
  /** Cached subset of `inputTokens`, when reported. */
  readonly cachedInputTokens?: number;
  /** Estimated cost in US dollars; `0` for Models without pricing. */
  readonly estimatedCostUsd: number;
  /** Epoch milliseconds at which the completion finished. */
  readonly timestamp: number;
}

/**
 * Aggregated usage over the records that match a {@link UsageSummaryFilter}.
 */
export interface UsageSummary {
  /** Number of recorded completions. */
  readonly requests: number;
  /** Sum of input tokens. */
  readonly inputTokens: number;
  /** Sum of output tokens. */
  readonly outputTokens: number;
  /** Sum of estimated cost in US dollars. */
  readonly estimatedCostUsd: number;
}

/**
 * Filter for {@link UsageLedger.summary}.
 */
export interface UsageSummaryFilter {
  /** Only records of this Provider; all Providers when omitted. */
  readonly provider?: ProviderId;
  /** Only records with a `timestamp` at or after these epoch milliseconds; all records when omitted. */
  readonly since?: number;
}

/**
 * Database-agnostic persistence seam for provider token and cost usage tracking.
 *
 * @remarks The Router records every successful completion and reads summaries for its
 * {@link BudgetPolicy} and {@link Router.status}. Ledger failures are swallowed and never break a
 * request. {@link memoryUsageLedger} is the in-memory default.
 */
export interface UsageLedger {
  /**
   * Appends one usage record.
   * @param entry - Record to store.
   */
  record(entry: UsageRecord): Promise<void>;
  /**
   * Aggregates the records that match a filter.
   * @param filter - Provider and time filter; omit it to aggregate everything.
   * @returns Resolves to the aggregated usage.
   */
  summary(filter?: UsageSummaryFilter): Promise<UsageSummary>;
}

/**
 * Budget Policy mode: `warn` only reports exceeded caps, `enforce` skips Providers over a cap.
 */
export type BudgetMode = "warn" | "enforce";

/**
 * Spend caps evaluated against the Usage Ledger before each Route is attempted.
 */
export interface BudgetPolicy {
  /** Spend cap in US dollars per Provider ID. */
  readonly providerCapsUsd?: Readonly<Record<ProviderId, number>>;
  /** Spend cap in US dollars across all Providers. */
  readonly totalCapUsd?: number;
  /**
   * Whether exceeded caps are only reported or also block Routes.
   * @default "warn"
   */
  readonly mode?: BudgetMode;
}

/**
 * Result of {@link evaluateProviderBudget}.
 */
export interface BudgetEvaluation {
  /** Cap that applies: the Provider cap, else the total cap. */
  readonly capUsd?: number;
  /** Spend divided by `capUsd`; `1` or more means the cap is reached. */
  readonly utilization?: number;
  /** Whether the Provider cap or the total cap is reached. */
  readonly exceeded: boolean;
  /** Whether the Provider must be skipped: `exceeded` in `enforce` mode. */
  readonly blocked: boolean;
}

/**
 * Usage and Budget Policy state of one Provider, reported on {@link ProviderStatus.usage}.
 */
export interface ProviderUsageStatus {
  /** Number of recorded completions. */
  readonly requests: number;
  /** Sum of input tokens. */
  readonly inputTokens: number;
  /** Sum of output tokens. */
  readonly outputTokens: number;
  /** Sum of estimated cost in US dollars. */
  readonly estimatedCostUsd: number;
  /** Cap that applies to the Provider, when a Budget Policy sets one. */
  readonly capUsd?: number;
  /** Spend divided by `capUsd`. */
  readonly utilization?: number;
  /** Whether a cap is reached. */
  readonly exceeded?: boolean;
}

import type { ProviderId } from "../types.js";

export interface ModelPricing {
  readonly inputPerMillionUsd: number;
  readonly outputPerMillionUsd: number;
  readonly cachedInputPerMillionUsd?: number;
}

export type ProviderPricingTable = Readonly<Record<string, ModelPricing>>;

export interface UsageRecord {
  readonly provider: ProviderId;
  readonly model: string;
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly cachedInputTokens?: number;
  readonly estimatedCostUsd: number;
  readonly timestamp: number;
}

export interface UsageSummary {
  readonly requests: number;
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly estimatedCostUsd: number;
}

export interface UsageSummaryFilter {
  readonly provider?: ProviderId;
  readonly since?: number;
}

/**
 * Database-agnostic persistence seam for provider token and cost usage tracking.
 */
export interface UsageLedger {
  record(entry: UsageRecord): Promise<void>;
  summary(filter?: UsageSummaryFilter): Promise<UsageSummary>;
}

export type BudgetMode = "warn" | "enforce";

export interface BudgetPolicy {
  readonly providerCapsUsd?: Readonly<Record<ProviderId, number>>;
  readonly totalCapUsd?: number;
  readonly mode?: BudgetMode;
}

export interface BudgetEvaluation {
  readonly capUsd?: number;
  readonly utilization?: number;
  readonly exceeded: boolean;
  readonly blocked: boolean;
}

export interface ProviderUsageStatus {
  readonly requests: number;
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly estimatedCostUsd: number;
  readonly capUsd?: number;
  readonly utilization?: number;
  readonly exceeded?: boolean;
}

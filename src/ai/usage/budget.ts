import type { ProviderId } from "../types.js";
import type { BudgetEvaluation, BudgetPolicy } from "./types.js";

function nonNegativeFinite(value: number | undefined): number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : 0;
}

function validCap(value: number | undefined): number | undefined {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : undefined;
}

/**
 * Evaluates a Provider's spend against a {@link BudgetPolicy}.
 *
 * Mode defaults to `"warn"`, where exceeded budgets are reported but never blocked.
 * A Provider is blocked only when `mode === "enforce"` and either its Provider cap
 * or the Router-wide `totalCapUsd` has been reached or exceeded.
 *
 * @param policy - Budget Policy to apply; `undefined` never exceeds or blocks.
 * @param providerId - Provider whose cap in `providerCapsUsd` applies.
 * @param providerUsd - Spend of that Provider in US dollars.
 * @param totalUsd - Spend across all Providers in US dollars.
 * @returns The applicable cap, utilization, and whether the cap is exceeded and the Provider blocked.
 * @remarks Negative or non-finite amounts count as `0`, and invalid caps are ignored.
 * @example
 * ```ts
 * import { evaluateProviderBudget, memoryUsageLedger } from "@pelen/kit/ai";
 *
 * const ledger = memoryUsageLedger();
 * const policy = { providerCapsUsd: { openai: 5 }, totalCapUsd: 20, mode: "enforce" } as const;
 *
 * const [provider, total] = await Promise.all([
 *   ledger.summary({ provider: "openai" }),
 *   ledger.summary(),
 * ]);
 * const verdict = evaluateProviderBudget(policy, "openai", provider.estimatedCostUsd, total.estimatedCostUsd);
 * if (verdict.blocked) console.warn(`openai budget used: ${verdict.utilization}`);
 * ```
 */
export function evaluateProviderBudget(
  policy: BudgetPolicy | undefined,
  providerId: ProviderId,
  providerUsd: number,
  totalUsd: number,
): BudgetEvaluation {
  if (policy === undefined) {
    return { exceeded: false, blocked: false };
  }

  const mode = policy.mode ?? "warn";
  const safeProviderUsd = nonNegativeFinite(providerUsd);
  const safeTotalUsd = nonNegativeFinite(totalUsd);

  const providerCap =
    policy.providerCapsUsd !== undefined && Object.hasOwn(policy.providerCapsUsd, providerId)
      ? validCap(policy.providerCapsUsd[providerId])
      : undefined;
  const totalCap = validCap(policy.totalCapUsd);

  const providerExceeded = providerCap !== undefined && safeProviderUsd >= providerCap;
  const totalExceeded = totalCap !== undefined && safeTotalUsd >= totalCap;
  const exceeded = providerExceeded || totalExceeded;
  const blocked = mode === "enforce" && exceeded;

  let capUsd: number | undefined;
  let utilization: number | undefined;

  if (providerCap !== undefined) {
    capUsd = providerCap;
    utilization = providerCap > 0 ? safeProviderUsd / providerCap : safeProviderUsd > 0 ? 1 : 0;
  } else if (totalCap !== undefined) {
    capUsd = totalCap;
    utilization = totalCap > 0 ? safeTotalUsd / totalCap : safeTotalUsd > 0 ? 1 : 0;
  }

  return {
    ...(capUsd !== undefined ? { capUsd } : {}),
    ...(utilization !== undefined ? { utilization } : {}),
    exceeded,
    blocked,
  };
}

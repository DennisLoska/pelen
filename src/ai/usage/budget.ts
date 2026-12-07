import type { ProviderId } from "../types.js";
import type { BudgetEvaluation, BudgetPolicy } from "./types.js";

function nonNegativeFinite(value: number | undefined): number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : 0;
}

function validCap(value: number | undefined): number | undefined {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : undefined;
}

/**
 * Evaluates a provider's spend against a `BudgetPolicy`.
 * Mode defaults to `"warn"`, where exceeded budgets are reported but never blocked.
 * A provider is blocked only when `mode === "enforce"` and either its provider cap
 * or the router-wide `totalCapUsd` has been reached or exceeded.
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

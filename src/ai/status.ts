import { isCapabilityScope } from "./capabilities.js";
import type { RuntimeProvider } from "./providers/index.js";
import { cancellable, checkDeadline, createAttemptDeadline, requestDeadline } from "./router/deadline.js";
import type { ProviderRateLimits } from "./transports/rate-limits.js";
import type { Cooldown, CooldownStore, ProviderId, ProviderStatus, RouteLadder, RouterStatus, StatusOptions } from "./types.js";
import { evaluateProviderBudget } from "./usage/budget.js";
import type { BudgetPolicy, ProviderUsageStatus, UsageLedger, UsageSummary } from "./usage/types.js";

export interface BuildStatusTelemetry {
  readonly usage?: UsageLedger;
  readonly budget?: BudgetPolicy;
  readonly exposeEmptyUsage?: boolean;
  readonly rateLimits?: ReadonlyMap<ProviderId, ProviderRateLimits>;
  /**
   * Time source for cooldown filtering, in Unix epoch milliseconds.
   * @default Date.now
   */
  readonly now?: () => number;
}

// Internal route-scope metadata, kept off the serializable public RouterStatus.
const routeCooldownResolver = new WeakMap<RouterStatus, (provider: ProviderStatus, model: string) => readonly Cooldown[]>();

export function routeCooldowns(status: RouterStatus, provider: ProviderStatus, model: string): readonly Cooldown[] {
  const resolve = routeCooldownResolver.get(status);
  if (resolve !== undefined) return resolve(provider, model);
  // Third-party Router implementations can report provider-wide and conventional model scopes.
  return provider.cooldowns.filter(entry =>
    entry.key === provider.provider || entry.key === `${provider.provider}/${model}`);
}

function buildProviderUsageStatus(
  summary: UsageSummary,
  providerId: ProviderId,
  budget: BudgetPolicy | undefined,
  totalUsd: number,
): ProviderUsageStatus {
  const evaluation = evaluateProviderBudget(budget, providerId, summary.estimatedCostUsd, totalUsd);
  return {
    requests: summary.requests,
    inputTokens: summary.inputTokens,
    outputTokens: summary.outputTokens,
    estimatedCostUsd: summary.estimatedCostUsd,
    ...(evaluation.capUsd !== undefined ? { capUsd: evaluation.capUsd } : {}),
    ...(evaluation.utilization !== undefined ? { utilization: evaluation.utilization } : {}),
    ...(evaluation.capUsd !== undefined || evaluation.exceeded ? { exceeded: evaluation.exceeded } : {}),
  };
}

export async function buildStatus(
  providers: readonly RuntimeProvider[],
  cooldowns: CooldownStore,
  options: StatusOptions = {},
  routes?: RouteLadder,
  telemetry?: BuildStatusTelemetry,
): Promise<RouterStatus> {
  const providersById = new Map(providers.map(provider => [provider.id, provider]));
  const steps = options.ladder ?? routes;
  const ladderOrder = steps === undefined ? undefined : [...new Set(steps.map(step => step.provider))];
  const selectedModels = new Map<ProviderId, string>();
  for (const { provider, model } of options.ladder ?? []) {
    if (!selectedModels.has(provider)) selectedModels.set(provider, model);
  }
  const orderedProviders = options.ladder === undefined
    ? providers
    : [...new Set([
        ...selectedModels.keys(),
        ...(routes ?? []).map(route => route.provider),
        ...providersById.keys(),
      ])].map(id => providersById.get(id)!);
  const deadline = requestDeadline(options.timeoutMs ?? 30_000, options.signal);
  try {
    checkDeadline(deadline, options.signal);
    const active = await cancellable(() => cooldowns.list(), deadline.signal);
    const usageLedger = telemetry?.usage;
    let totalSummary: UsageSummary | undefined;
    if (usageLedger !== undefined && telemetry?.budget?.totalCapUsd !== undefined) {
      try {
        totalSummary = await cancellable(() => usageLedger.summary(), deadline.signal);
      } catch {
        checkDeadline(deadline, options.signal);
      }
    }
    const statuses = await Promise.all(orderedProviders.map(async (provider): Promise<ProviderStatus> => {
      const model = selectedModels.get(provider.id) ?? provider.config.defaultModel;
      const configured = await cancellable(() => provider.isConfigured(), deadline.signal);
      let health: ProviderStatus["health"] = "unknown";
      if (configured && options.probe) {
        const attempt = createAttemptDeadline(deadline, provider.config.timeoutMs);
        try {
          const probed = await cancellable(async () => {
            const transport = await provider.transportFor({ provider: provider.id, model });
            attempt.signal.throwIfAborted();
            if (attempt.remainingMs() <= 0) return "unreachable";
            return await transport.probe?.({ signal: attempt.signal }) ?? "unknown";
          }, attempt.signal);
          checkDeadline(deadline, options.signal);
          health = attempt.signal.aborted || attempt.remainingMs() <= 0 ? "unreachable" : probed;
        } catch {
          checkDeadline(deadline, options.signal);
          health = "unreachable";
        } finally {
          attempt.dispose();
        }
      }
      const now = telemetry?.now?.() ?? Date.now();
      const scopeKey = provider.config.quotaScope?.({ provider: provider.id, model }) ?? provider.id;
      const matched = new Map(
        active
          .filter(entry => entry.until > now && (entry.key === scopeKey ||
            (entry.provider === provider.id && !isCapabilityScope(provider.id, entry.key))))
          .map(entry => [entry.key, { ...entry }] as const),
      );
      let usageStatus: ProviderUsageStatus | undefined;
      if (usageLedger !== undefined) {
        try {
          const summary = await cancellable(() => usageLedger.summary({ provider: provider.id }), deadline.signal);
          if (telemetry?.exposeEmptyUsage === true || summary.requests > 0) {
            usageStatus = buildProviderUsageStatus(
              summary,
              provider.id,
              telemetry?.budget,
              totalSummary?.estimatedCostUsd ?? summary.estimatedCostUsd,
            );
          }
        } catch {
          checkDeadline(deadline, options.signal);
        }
      }
      const rateLimits = telemetry?.rateLimits?.get(provider.id);
      return {
        provider: provider.id,
        configured,
        defaultModel: model,
        health,
        cooldowns: [...matched.values()],
        ...(usageStatus !== undefined ? { usage: usageStatus } : {}),
        ...(rateLimits !== undefined ? { rateLimits: { ...rateLimits } } : {}),
      };
    }));
    checkDeadline(deadline, options.signal);
    const status: RouterStatus = {
      providers: statuses,
      ...(ladderOrder !== undefined ? { ladder: ladderOrder } : {}),
      ...(steps !== undefined ? { routes: steps.map(({ provider, model }) => ({ provider, model })) } : {}),
    };
    const now = telemetry?.now?.() ?? Date.now();
    routeCooldownResolver.set(status, (entry, model) => {
      const provider = providersById.get(entry.provider);
      const scope = provider?.config.quotaScope?.({ provider: entry.provider, model }) ?? entry.provider;
      return active.filter(cooldown => cooldown.until > now &&
        cooldown.key === scope);
    });
    return status;
  } catch (error) {
    checkDeadline(deadline, options.signal);
    throw error;
  } finally {
    deadline.dispose();
  }
}

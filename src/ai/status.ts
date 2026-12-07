import type { RuntimeProvider } from "./providers/index.js";
import { cancellable, checkDeadline, createAttemptDeadline, requestDeadline } from "./router/deadline.js";
import type { Cooldown, CooldownStore, ProviderId, ProviderStatus, RouterStatus, StatusOptions } from "./types.js";

// Internal route-scope metadata, kept off the serializable public RouterStatus.
const routeCooldownResolver = new WeakMap<RouterStatus, (provider: ProviderStatus, model: string) => readonly Cooldown[]>();

export function routeCooldowns(status: RouterStatus, provider: ProviderStatus, model: string): readonly Cooldown[] {
  const resolve = routeCooldownResolver.get(status);
  if (resolve !== undefined) return resolve(provider, model);
  // Third-party Router implementations can report provider-wide and conventional model scopes.
  return provider.cooldowns.filter(entry =>
    entry.key === provider.provider || entry.key === `${provider.provider}/${model}`);
}

export async function buildStatus(
  providers: readonly RuntimeProvider[],
  cooldowns: CooldownStore,
  options: StatusOptions = {},
  ladder?: readonly ProviderId[],
): Promise<RouterStatus> {
  const deadline = requestDeadline(options.timeoutMs ?? 30_000, options.signal);
  try {
    checkDeadline(deadline, options.signal);
    const active = await cancellable(() => cooldowns.list(), deadline.signal);
    const statuses = await Promise.all(providers.map(async provider => {
      const configured = await cancellable(() => provider.isConfigured(), deadline.signal);
      let health: ProviderStatus["health"] = "unknown";
      if (configured && options.probe) {
        const attempt = createAttemptDeadline(deadline, provider.config.timeoutMs);
        try {
          const probed = await cancellable(async () => {
            const transport = await provider.transportFor({ provider: provider.id, model: provider.config.defaultModel });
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
      const now = Date.now();
      const scopeKey = provider.config.quotaScope?.({ provider: provider.id, model: provider.config.defaultModel }) ?? provider.id;
      const matched = new Map(
        active
          .filter(entry => entry.until > now && (entry.provider === provider.id || entry.key === scopeKey))
          .map(entry => [entry.key, { ...entry }] as const),
      );
      return {
        provider: provider.id,
        configured,
        defaultModel: provider.config.defaultModel,
        health,
        cooldowns: [...matched.values()],
      };
    }));
    checkDeadline(deadline, options.signal);
    const status: RouterStatus = ladder !== undefined
      ? { providers: statuses, ladder: [...ladder] }
      : { providers: statuses };
    const now = Date.now();
    routeCooldownResolver.set(status, (entry, model) => {
      const provider = providers.find(candidate => candidate.id === entry.provider);
      const scope = provider?.config.quotaScope?.({ provider: entry.provider, model }) ?? entry.provider;
      return active.filter(cooldown => cooldown.until > now &&
        (cooldown.key === entry.provider || cooldown.key === scope));
    });
    return status;
  } catch (error) {
    checkDeadline(deadline, options.signal);
    throw error;
  } finally {
    deadline.dispose();
  }
}

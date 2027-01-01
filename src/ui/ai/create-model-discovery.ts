import { createSignal, untrack } from "solid-js";
import type { AiProviderModels } from "../../chat/index.js";

/** Discovery state of one provider's models for one AI Capability. */
export interface AiProviderDiscoveryState {
  /** Latest valid discovery result. */
  result?: AiProviderModels;
  /** Whether the first lookup is in flight. */
  loading: boolean;
  /** Whether a user-requested refresh is in flight. */
  refreshing: boolean;
  /** Whether the latest lookup failed. */
  failed: boolean;
}

/** Cache of the models that each provider offers for one AI Capability. */
export interface ModelDiscovery {
  /** Reads the discovery state of `provider` reactively. */
  entry(provider: string): AiProviderDiscoveryState;
  /** Requests a provider that was not requested yet. */
  load(provider: string): void;
  /** Asks the provider again. Resolves when the entry is up to date, also after a failure. */
  refresh(provider: string): Promise<void>;
  /** Aborts every lookup and forgets the results. */
  reset(): void;
}

const IDLE: AiProviderDiscoveryState = Object.freeze({ loading: false, refreshing: false, failed: false });

/**
 * Creates an empty {@link ModelDiscovery}.
 *
 * @param list - Requests one provider's models; rejects for an invalid answer.
 */
export function createModelDiscovery(
  list: (provider: string, refresh: boolean, signal: AbortSignal) => Promise<AiProviderModels>,
): ModelDiscovery {
  const [entries, setEntries] = createSignal<ReadonlyMap<string, AiProviderDiscoveryState>>(new Map());
  const lookups = new Map<string, { refresh: boolean; request: AbortController; done: Promise<void> }>();
  const setEntry = (provider: string, entry: AiProviderDiscoveryState): void => {
    setEntries((map) => new Map(map).set(provider, entry));
  };

  const start = (provider: string, refresh: boolean): Promise<void> => {
    const active = lookups.get(provider);
    if (active !== undefined && (active.refresh || !refresh)) return active.done;
    active?.request.abort();

    const previous = untrack(entries).get(provider)?.result;
    const lookup = { refresh, request: new AbortController(), done: Promise.resolve() };
    lookups.set(provider, lookup);
    setEntry(provider, { result: previous, loading: !refresh, refreshing: refresh, failed: false });
    lookup.done = (async () => {
      let next: AiProviderDiscoveryState;
      try {
        next = { ...IDLE, result: await list(provider, refresh, lookup.request.signal) };
      } catch {
        next = { ...IDLE, result: previous, failed: true };
      }
      // A reset or a newer lookup owns the entry now.
      if (lookups.get(provider) !== lookup) return;
      lookups.delete(provider);
      setEntry(provider, next);
    })();
    return lookup.done;
  };

  return {
    entry: (provider) => entries().get(provider) ?? IDLE,
    load(provider) {
      if (!untrack(entries).has(provider)) void start(provider, false);
    },
    refresh: (provider) => start(provider, true),
    reset() {
      const requests = [...lookups.values()].map(({ request }) => request);
      lookups.clear();
      setEntries(new Map());
      for (const request of requests) request.abort();
    },
  };
}

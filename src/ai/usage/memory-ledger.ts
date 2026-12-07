import type { UsageLedger, UsageRecord, UsageSummary, UsageSummaryFilter } from "./types.js";

const DEFAULT_MAX_ENTRIES = 10_000;

export interface MemoryUsageLedgerOptions {
  /** Maximum number of usage records retained in memory (defaults to 10,000). */
  readonly maxEntries?: number;
}

function nonNegativeFinite(value: number | undefined): number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : 0;
}

export function memoryUsageLedger(options?: MemoryUsageLedgerOptions): UsageLedger {
  const maxEntries =
    options?.maxEntries !== undefined &&
    Number.isInteger(options.maxEntries) &&
    options.maxEntries > 0
      ? options.maxEntries
      : DEFAULT_MAX_ENTRIES;

  const entries: UsageRecord[] = [];

  return {
    async record(entry: UsageRecord): Promise<void> {
      const sanitized: UsageRecord = {
        provider: entry.provider,
        model: entry.model,
        inputTokens: nonNegativeFinite(entry.inputTokens),
        outputTokens: nonNegativeFinite(entry.outputTokens),
        ...(entry.cachedInputTokens !== undefined
          ? { cachedInputTokens: nonNegativeFinite(entry.cachedInputTokens) }
          : {}),
        estimatedCostUsd: nonNegativeFinite(entry.estimatedCostUsd),
        timestamp: Number.isFinite(entry.timestamp) ? entry.timestamp : Date.now(),
      };

      entries.push(sanitized);
      if (entries.length > maxEntries) {
        entries.splice(0, entries.length - maxEntries);
      }
    },

    async summary(filter?: UsageSummaryFilter): Promise<UsageSummary> {
      const provider = filter?.provider;
      const since = filter?.since;

      let requests = 0;
      let inputTokens = 0;
      let outputTokens = 0;
      let estimatedCostUsd = 0;

      for (const entry of entries) {
        if (provider !== undefined && entry.provider !== provider) {
          continue;
        }
        if (since !== undefined && entry.timestamp < since) {
          continue;
        }
        requests += 1;
        inputTokens += entry.inputTokens;
        outputTokens += entry.outputTokens;
        estimatedCostUsd += entry.estimatedCostUsd;
      }

      return {
        requests,
        inputTokens,
        outputTokens,
        estimatedCostUsd,
      };
    },
  };
}

import type { UsageLedger, UsageRecord, UsageSummary, UsageSummaryFilter } from "./types.js";

const DEFAULT_MAX_ENTRIES = 10_000;

/** Options for {@link memoryUsageLedger}. */
export interface MemoryUsageLedgerOptions {
  /**
   * Maximum number of usage records retained in memory; the oldest are dropped first.
   * @default 10000 — also used when the value is not a positive integer.
   */
  readonly maxEntries?: number;
}

function nonNegativeFinite(value: number | undefined): number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : 0;
}

/**
 * Creates an in-memory {@link UsageLedger} that keeps the most recent usage records.
 *
 * @param options - Record retention limit.
 * @returns A Usage Ledger for `pelen().usage(…)` or {@link RouterConfig.usage}.
 * @remarks Records live only for the process lifetime and are not shared between processes;
 * implement {@link UsageLedger} over your database for durable spend tracking. Negative or
 * non-finite token counts and costs are stored as `0`. Models without a pricing entry (in
 * {@link DEFAULT_MODEL_PRICING} or `pelen().pricing(…)`) are recorded at $0, so their usage never
 * counts toward a cap (they are still blocked once other spend reaches it); price every Model you cap.
 * @example
 * ```ts
 * import { memoryUsageLedger, openai, pelen } from "@pelen/kit/ai";
 *
 * const ledger = memoryUsageLedger({ maxEntries: 50_000 });
 * const router = pelen()
 *   .use(openai({ defaultModel: "gpt-6.2-sol" }))
 *   .pricing({ "gpt-6.2-sol": { inputPerMillionUsd: 2, outputPerMillionUsd: 8 } })
 *   .usage(ledger)
 *   .budget({ totalCapUsd: 25, mode: "enforce" })
 *   .build();
 *
 * const today = await ledger.summary({ since: Date.now() - 86_400_000 });
 * console.log(today.estimatedCostUsd);
 * ```
 */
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

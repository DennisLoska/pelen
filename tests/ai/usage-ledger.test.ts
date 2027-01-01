import { describe, expect, it } from "vitest";

import {
  createRouter,
  custom,
  DEFAULT_MODEL_PRICING,
  estimateUsageCostUsd,
  evaluateProviderBudget,
  memoryUsageLedger,
  pelen,
  PelenError,
  resolveUsageCostUsd,
  RoutesExhaustedError,
} from "../../src/ai/index.js";
import type { BudgetPolicy, ProviderPricingTable } from "../../src/ai/index.js";
import { fakeTransport } from "./helpers/fake-transport.js";

const REQUEST = { messages: [{ role: "user" as const, content: "hello" }] };

describe("DEFAULT_MODEL_PRICING and estimateUsageCostUsd", () => {
  it("estimates positive cost for known models and falls back to 0 for unknown models", () => {
    const knownCost = estimateUsageCostUsd("gpt-4o-mini", 1_000_000, 500_000, DEFAULT_MODEL_PRICING);
    expect(Number.isFinite(knownCost)).toBe(true);
    expect(knownCost).toBeGreaterThan(0);

    const unknownCost = estimateUsageCostUsd(
      "totally-unknown-model-xyz",
      1_000_000,
      500_000,
      DEFAULT_MODEL_PRICING,
    );
    expect(unknownCost).toBe(0);
  });

  it("uses custom ProviderPricingTable overrides and accounts for cachedInputTokens when provided", () => {
    const pricing: ProviderPricingTable = {
      "custom-model": {
        inputPerMillionUsd: 10,
        outputPerMillionUsd: 20,
        cachedInputPerMillionUsd: 2,
      },
    };

    const uncached = estimateUsageCostUsd("custom-model", 1_000_000, 500_000, pricing);
    expect(uncached).toBeCloseTo(20, 6);

    const withCache = estimateUsageCostUsd("custom-model", 1_000_000, 500_000, pricing, 500_000);
    expect(withCache).toBeLessThan(uncached);
    expect(withCache).toBeCloseTo(16, 6);
  });

  it("bills uncachedInput, cachedInputTokens, and cacheWriteInputTokens at their respective rates", () => {
    const pricing: ProviderPricingTable = {
      "cache-write-model": {
        inputPerMillionUsd: 10,
        outputPerMillionUsd: 20,
        cachedInputPerMillionUsd: 2,
        cacheWritePerMillionUsd: 12.5,
      },
      "no-write-rate-model": {
        inputPerMillionUsd: 10,
        outputPerMillionUsd: 20,
        cachedInputPerMillionUsd: 2,
      },
    };

    // uncached = 500k ($5), cached = 200k ($0.4), cacheWrite = 300k ($3.75), output = 500k ($10) => $19.15
    const resolved = resolveUsageCostUsd(
      "cache-write-model",
      1_000_000,
      500_000,
      pricing,
      200_000,
      300_000,
    );
    expect(resolved.pricingKnown).toBe(true);
    expect(resolved.costUsd).toBeCloseTo(19.15, 6);
    expect(
      estimateUsageCostUsd("cache-write-model", 1_000_000, 500_000, pricing, 200_000, 300_000),
    ).toBeCloseTo(19.15, 6);

    // When cacheWritePerMillionUsd is omitted, cacheWriteInputTokens defaults to inputPerMillionUsd
    // uncached = 500k ($5), cached = 200k ($0.4), cacheWrite = 300k ($3) => $8.4
    const fallbackResolved = resolveUsageCostUsd(
      "no-write-rate-model",
      1_000_000,
      0,
      pricing,
      200_000,
      300_000,
    );
    expect(fallbackResolved.pricingKnown).toBe(true);
    expect(fallbackResolved.costUsd).toBeCloseTo(8.4, 6);
    expect(
      estimateUsageCostUsd("no-write-rate-model", 1_000_000, 0, pricing, 200_000, 300_000),
    ).toBeCloseTo(8.4, 6);
  });

  it("clamps cachedInputTokens and cacheWriteInputTokens so uncachedInput never goes negative", () => {
    const pricing: ProviderPricingTable = {
      "cache-write-model": {
        inputPerMillionUsd: 10,
        outputPerMillionUsd: 20,
        cachedInputPerMillionUsd: 2,
        cacheWritePerMillionUsd: 12.5,
      },
    };

    // cached (700k) + cacheWrite (600k) > input (1M): safeCached = 700k, safeCacheWrite = 300k, uncached = 0
    // 0.7 * 2 + 0.3 * 12.5 = 1.4 + 3.75 = 5.15
    const clampedWrite = resolveUsageCostUsd(
      "cache-write-model",
      1_000_000,
      0,
      pricing,
      700_000,
      600_000,
    );
    expect(clampedWrite.costUsd).toBeCloseTo(5.15, 6);
    expect(
      estimateUsageCostUsd("cache-write-model", 1_000_000, 0, pricing, 700_000, 600_000),
    ).toBeCloseTo(5.15, 6);

    // cached (1.5M) > input (1M): safeCached = 1M, safeCacheWrite = 0, uncached = 0 => 1.0 * 2 = 2
    const clampedCached = resolveUsageCostUsd(
      "cache-write-model",
      1_000_000,
      0,
      pricing,
      1_500_000,
      400_000,
    );
    expect(clampedCached.costUsd).toBeCloseTo(2, 6);
  });

  it("sanitizes negative, NaN, and Infinity cache token counts to 0", () => {
    const pricing: ProviderPricingTable = {
      "cache-write-model": {
        inputPerMillionUsd: 10,
        outputPerMillionUsd: 20,
        cachedInputPerMillionUsd: 2,
        cacheWritePerMillionUsd: 12.5,
      },
    };

    for (const invalid of [-500_000, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
      // safeCacheWrite = 0, safeCached = 200k, uncached = 800k => 0.8 * 10 + 0.2 * 2 = 8.4
      expect(
        resolveUsageCostUsd("cache-write-model", 1_000_000, 0, pricing, 200_000, invalid).costUsd,
      ).toBeCloseTo(8.4, 6);
      expect(
        estimateUsageCostUsd("cache-write-model", 1_000_000, 0, pricing, 200_000, invalid),
      ).toBeCloseTo(8.4, 6);

      // safeCached = 0, safeCacheWrite = 300k, uncached = 700k => 0.7 * 10 + 0.3 * 12.5 = 10.75
      expect(
        resolveUsageCostUsd("cache-write-model", 1_000_000, 0, pricing, invalid, 300_000).costUsd,
      ).toBeCloseTo(10.75, 6);
    }
  });

  it("includes Gemini cached input rates and Anthropic 5-minute cache write rates in DEFAULT_MODEL_PRICING", () => {
    expect(DEFAULT_MODEL_PRICING["gemini-2.5-pro"]?.cachedInputPerMillionUsd).toBe(0.125);
    expect(DEFAULT_MODEL_PRICING["gemini-2.5-flash"]?.cachedInputPerMillionUsd).toBe(0.03);

    expect(DEFAULT_MODEL_PRICING["claude-sonnet-4-5"]?.cacheWritePerMillionUsd).toBe(3.75);
    expect(DEFAULT_MODEL_PRICING["claude-sonnet-4-0"]?.cacheWritePerMillionUsd).toBe(3.75);
    expect(DEFAULT_MODEL_PRICING["claude-3-5-sonnet-latest"]?.cacheWritePerMillionUsd).toBe(3.75);
    expect(DEFAULT_MODEL_PRICING["claude-3-5-haiku-latest"]?.cacheWritePerMillionUsd).toBe(1);
    expect(DEFAULT_MODEL_PRICING["claude-haiku-4-5"]?.cacheWritePerMillionUsd).toBe(1.25);
    expect(DEFAULT_MODEL_PRICING["claude-opus-4-1"]?.cacheWritePerMillionUsd).toBe(18.75);
    expect(DEFAULT_MODEL_PRICING["claude-opus-4-0"]?.cacheWritePerMillionUsd).toBe(18.75);
  });

  it("rejects negative or non-finite cacheWritePerMillionUsd in createRouter pricing config", () => {
    const invalidRates = [-0.01, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY];

    for (const rate of invalidRates) {
      let caught: unknown;
      try {
        createRouter({
          providers: [
            custom({ id: "anthropic", defaultModel: "claude-sonnet-4-5", transport: fakeTransport() }),
          ],
          pricing: {
            "claude-sonnet-4-5": {
              inputPerMillionUsd: 3,
              outputPerMillionUsd: 15,
              cacheWritePerMillionUsd: rate,
            },
          },
        });
      } catch (error) {
        caught = error;
      }

      expect(caught).toBeInstanceOf(PelenError);
      expect((caught as PelenError).code).toBe("configuration");
    }
  });
});

describe("memoryUsageLedger", () => {
  it("records entries and aggregates summaries by provider and since timestamp", async () => {
    const ledger = memoryUsageLedger();
    const t1 = 1_700_000_000_000;
    const t2 = 1_700_000_060_000;
    const t3 = 1_700_000_120_000;

    await ledger.record({
      provider: "openai",
      model: "gpt-4o-mini",
      inputTokens: 1_000,
      outputTokens: 500,
      estimatedCostUsd: 0.01,
      timestamp: t1,
    });
    await ledger.record({
      provider: "openai",
      model: "gpt-4o-mini",
      inputTokens: 2_000,
      outputTokens: 1_000,
      estimatedCostUsd: 0.02,
      timestamp: t2,
    });
    await ledger.record({
      provider: "anthropic",
      model: "claude-sonnet-4-5",
      inputTokens: 500,
      outputTokens: 250,
      estimatedCostUsd: 0.05,
      timestamp: t3,
    });

    const openaiSummary = await ledger.summary({ provider: "openai" });
    expect(openaiSummary.requests).toBe(2);
    expect(openaiSummary.inputTokens).toBe(3_000);
    expect(openaiSummary.outputTokens).toBe(1_500);
    expect(openaiSummary.estimatedCostUsd).toBeCloseTo(0.03, 6);

    const sinceSummary = await ledger.summary({ provider: "openai", since: t2 });
    expect(sinceSummary.requests).toBe(1);
    expect(sinceSummary.inputTokens).toBe(2_000);
    expect(sinceSummary.outputTokens).toBe(1_000);
    expect(sinceSummary.estimatedCostUsd).toBeCloseTo(0.02, 6);

    const totalSummary = await ledger.summary();
    expect(totalSummary.requests).toBe(3);
    expect(totalSummary.inputTokens).toBe(3_500);
    expect(totalSummary.outputTokens).toBe(1_750);
    expect(totalSummary.estimatedCostUsd).toBeCloseTo(0.08, 6);

    const emptySummary = await ledger.summary({ provider: "unknown-provider" });
    expect(emptySummary).toEqual({
      requests: 0,
      inputTokens: 0,
      outputTokens: 0,
      estimatedCostUsd: 0,
    });
  });

  it("omits cacheWriteInputTokens when no matching record reports it", async () => {
    const ledger = memoryUsageLedger();
    await ledger.record({
      provider: "openai",
      model: "gpt-4o-mini",
      inputTokens: 1_000,
      outputTokens: 200,
      cachedInputTokens: 100,
      estimatedCostUsd: 0.01,
      timestamp: 1_700_000_000_000,
      attribution: { scope: "chat" },
    });

    const report = await ledger.query();
    expect(report.totals.cacheWriteInputTokens).toBeUndefined();
    expect("cacheWriteInputTokens" in report.totals).toBe(false);
    expect("cacheWriteInputTokens" in report.byProvider![0]!).toBe(false);
    expect("cacheWriteInputTokens" in report.byModel![0]!).toBe(false);
    expect("cacheWriteInputTokens" in report.byScope![0]!).toBe(false);
  });

  it("sums cacheWriteInputTokens, preserves explicit 0, and sanitizes invalid values", async () => {
    const ledger = memoryUsageLedger();
    const baseTime = 1_700_000_000_000;

    await ledger.record({
      provider: "anthropic",
      model: "claude-sonnet-4-5",
      inputTokens: 2_000,
      outputTokens: 100,
      cacheWriteInputTokens: 1_200,
      estimatedCostUsd: 0.02,
      timestamp: baseTime,
      attribution: { scope: "chat" },
    });
    await ledger.record({
      provider: "anthropic",
      model: "claude-sonnet-4-5",
      inputTokens: 1_500,
      outputTokens: 100,
      cacheWriteInputTokens: 800,
      estimatedCostUsd: 0.01,
      timestamp: baseTime + 1_000,
      attribution: { scope: "chat" },
    });
    await ledger.record({
      provider: "openai",
      model: "gpt-4o-mini",
      inputTokens: 500,
      outputTokens: 50,
      estimatedCostUsd: 0.005,
      timestamp: baseTime + 2_000,
      attribution: { scope: "eval" },
    });

    const report = await ledger.query();
    expect(report.totals.cacheWriteInputTokens).toBe(2_000);
    const anthropicRow = report.byProvider?.find((row) => row.key === "anthropic");
    const openaiRow = report.byProvider?.find((row) => row.key === "openai");
    expect(anthropicRow?.cacheWriteInputTokens).toBe(2_000);
    expect(openaiRow?.cacheWriteInputTokens).toBeUndefined();
    expect("cacheWriteInputTokens" in openaiRow!).toBe(false);

    const modelRow = report.byModel?.find((row) => row.key === "claude-sonnet-4-5");
    expect(modelRow?.cacheWriteInputTokens).toBe(2_000);
    const chatScopeRow = report.byScope?.find((row) => row.key === "chat");
    expect(chatScopeRow?.cacheWriteInputTokens).toBe(2_000);

    // Explicit 0 and invalid counts (negative, NaN, Infinity) sanitize to 0 and stay defined
    const zeroAndInvalidLedger = memoryUsageLedger();
    await zeroAndInvalidLedger.record({
      provider: "anthropic",
      model: "claude-sonnet-4-5",
      inputTokens: 100,
      outputTokens: 10,
      cacheWriteInputTokens: 0,
      estimatedCostUsd: 0,
      timestamp: baseTime,
    });
    const zeroReport = await zeroAndInvalidLedger.query();
    expect(zeroReport.totals.cacheWriteInputTokens).toBe(0);
    expect("cacheWriteInputTokens" in zeroReport.totals).toBe(true);

    const invalidLedger = memoryUsageLedger();
    for (const invalid of [-50, Number.NaN, Number.POSITIVE_INFINITY]) {
      await invalidLedger.record({
        provider: "anthropic",
        model: "claude-sonnet-4-5",
        inputTokens: 100,
        outputTokens: 10,
        cacheWriteInputTokens: invalid,
        estimatedCostUsd: 0,
        timestamp: baseTime,
      });
    }
    const invalidReport = await invalidLedger.query();
    expect(invalidReport.totals.cacheWriteInputTokens).toBe(0);
    expect("cacheWriteInputTokens" in invalidReport.totals).toBe(true);
  });
});

describe("evaluateProviderBudget", () => {
  it("defaults mode to warn so exceeded budgets are never blocked", () => {
    const policy: BudgetPolicy = { providerCapsUsd: { openai: 5 } };
    const result = evaluateProviderBudget(policy, "openai", 10, 10);

    expect(result.capUsd).toBe(5);
    expect(result.utilization).toBeCloseTo(2, 6);
    expect(result.exceeded).toBe(true);
    expect(result.blocked).toBe(false);
  });

  it("blocks exceeded providers only when mode is enforce", () => {
    const policy: BudgetPolicy = { providerCapsUsd: { openai: 5 }, mode: "enforce" };

    const under = evaluateProviderBudget(policy, "openai", 2.5, 2.5);
    expect(under.capUsd).toBe(5);
    expect(under.utilization).toBeCloseTo(0.5, 6);
    expect(under.exceeded).toBe(false);
    expect(under.blocked).toBe(false);

    const atCap = evaluateProviderBudget(policy, "openai", 5, 5);
    expect(atCap.exceeded).toBe(true);
    expect(atCap.blocked).toBe(true);
  });

  it("enforces totalCapUsd across providers", () => {
    const warnPolicy: BudgetPolicy = { totalCapUsd: 10 };
    const warnEval = evaluateProviderBudget(warnPolicy, "backup", 1, 12);
    expect(warnEval.exceeded).toBe(true);
    expect(warnEval.blocked).toBe(false);

    const enforcePolicy: BudgetPolicy = { totalCapUsd: 10, mode: "enforce" };
    const enforceEval = evaluateProviderBudget(enforcePolicy, "backup", 1, 12);
    expect(enforceEval.exceeded).toBe(true);
    expect(enforceEval.blocked).toBe(true);
  });
});

describe("Router UsageLedger and BudgetPolicy integration", () => {
  it("defaults BudgetPolicy mode to warn (never blocks) and marks usage.exceeded in router.status()", async () => {
    const ledger = memoryUsageLedger();
    await ledger.record({
      provider: "openai",
      model: "gpt-4o-mini",
      inputTokens: 1_000,
      outputTokens: 1_000,
      estimatedCostUsd: 10,
      timestamp: Date.now(),
    });

    const primaryTransport = fakeTransport({
      completions: [{ text: "ok-warn", usage: { inputTokens: 100, outputTokens: 50 } }],
    });

    const router = createRouter({
      providers: [custom({ id: "openai", defaultModel: "gpt-4o-mini", transport: primaryTransport })],
      usage: ledger,
      budget: { providerCapsUsd: { openai: 5 } },
    });

    const completion = await router.complete(REQUEST);
    expect(completion.text).toBe("ok-warn");
    expect(completion.route.provider).toBe("openai");

    const status = await router.status();
    const openaiStatus = status.providers.find((entry) => entry.provider === "openai");
    expect(openaiStatus?.usage).toMatchObject({
      requests: 2,
      inputTokens: 1_100,
      outputTokens: 1_050,
      capUsd: 5,
      exceeded: true,
    });
    expect(openaiStatus?.usage?.utilization).toBeGreaterThanOrEqual(2);
  });

  it("skips over-budget providers and falls back in enforce mode", async () => {
    const ledger = memoryUsageLedger();
    await ledger.record({
      provider: "openai",
      model: "gpt-4o",
      inputTokens: 1_000,
      outputTokens: 1_000,
      estimatedCostUsd: 10,
      timestamp: Date.now(),
    });

    const primaryTransport = fakeTransport({
      completions: [{ text: "must-not-run" }],
    });
    const backupTransport = fakeTransport({
      completions: [{ text: "fallback-ok", usage: { inputTokens: 20, outputTokens: 10 } }],
    });

    const router = createRouter({
      providers: [
        custom({ id: "openai", defaultModel: "gpt-4o", transport: primaryTransport }),
        custom({ id: "backup", defaultModel: "backup-1", transport: backupTransport }),
      ],
      usage: ledger,
      budget: { providerCapsUsd: { openai: 5 }, mode: "enforce" },
    });

    const completion = await router.complete(REQUEST);
    expect(completion.text).toBe("fallback-ok");
    expect(completion.route.provider).toBe("backup");
    expect(primaryTransport.completionRequests).toHaveLength(0);
    expect(backupTransport.completionRequests).toHaveLength(1);
  });

  it("stops cleanly with RoutesExhaustedError when totalCapUsd is exceeded in enforce mode", async () => {
    const ledger = memoryUsageLedger();
    await ledger.record({
      provider: "openai",
      model: "gpt-4o",
      inputTokens: 1_000,
      outputTokens: 1_000,
      estimatedCostUsd: 12,
      timestamp: Date.now(),
    });

    const primaryTransport = fakeTransport({ completions: [{ text: "never-1" }] });
    const backupTransport = fakeTransport({ completions: [{ text: "never-2" }] });

    const router = createRouter({
      providers: [
        custom({ id: "openai", defaultModel: "gpt-4o", transport: primaryTransport }),
        custom({ id: "backup", defaultModel: "backup-1", transport: backupTransport }),
      ],
      usage: ledger,
      budget: { totalCapUsd: 10, mode: "enforce" },
    });

    await expect(router.complete(REQUEST)).rejects.toBeInstanceOf(RoutesExhaustedError);
    expect(primaryTransport.completionRequests).toHaveLength(0);
    expect(backupTransport.completionRequests).toHaveLength(0);
  });

  it("records token usage and estimated USD cost on stream() completions and supports pelen() builder methods", async () => {
    const ledger = memoryUsageLedger();
    const pricing: ProviderPricingTable = {
      "stream-model": {
        inputPerMillionUsd: 10,
        outputPerMillionUsd: 20,
      },
    };
    const streamTransport = fakeTransport({
      streamScripts: [
        [
          { type: "start" },
          { type: "text-delta", text: "hel" },
          { type: "text-delta", text: "lo" },
          {
            type: "finish",
            reason: "stop",
            usage: { inputTokens: 100_000, outputTokens: 50_000 },
          },
        ],
      ],
    });

    const router = pelen()
      .use(custom({ id: "streamer", defaultModel: "stream-model", transport: streamTransport }))
      .usage(ledger)
      .pricing(pricing)
      .budget({ providerCapsUsd: { streamer: 10 }, mode: "warn" })
      .build();

    let text = "";
    for await (const event of router.stream(REQUEST)) {
      if (event.type === "text-delta") {
        text += event.text;
      }
    }

    expect(text).toBe("hello");

    const summary = await ledger.summary({ provider: "streamer" });
    expect(summary.requests).toBe(1);
    expect(summary.inputTokens).toBe(100_000);
    expect(summary.outputTokens).toBe(50_000);
    // 0.1M * $10 + 0.05M * $20 = $1 + $1 = $2
    expect(summary.estimatedCostUsd).toBeCloseTo(2, 6);

    const status = await router.status();
    const streamerStatus = status.providers.find((entry) => entry.provider === "streamer");
    expect(streamerStatus?.usage).toMatchObject({
      requests: 1,
      inputTokens: 100_000,
      outputTokens: 50_000,
      capUsd: 10,
      exceeded: false,
    });
    expect(streamerStatus?.usage?.estimatedCostUsd).toBeCloseTo(2, 6);
    expect(streamerStatus?.usage?.utilization).toBeCloseTo(0.2, 6);
  });

  it("never breaks complete(), stream(), or status() when a custom UsageLedger throws", async () => {
    const brokenLedger = {
      async record(): Promise<void> {
        throw new Error("db write failed");
      },
      async summary(): Promise<never> {
        throw new Error("db read failed");
      },
    };

    const transport = fakeTransport({
      completions: [{ text: "still-works", usage: { inputTokens: 10, outputTokens: 5 } }],
      streamScripts: [
        [
          { type: "start" },
          { type: "text-delta", text: "stream-ok" },
          { type: "finish", reason: "stop", usage: { inputTokens: 10, outputTokens: 5 } },
        ],
      ],
    });

    const router = createRouter({
      providers: [custom({ id: "openai", defaultModel: "gpt-4o-mini", transport })],
      usage: brokenLedger,
      budget: { providerCapsUsd: { openai: 1 }, totalCapUsd: 1, mode: "enforce" },
    });

    const completion = await router.complete(REQUEST);
    expect(completion.text).toBe("still-works");

    let streamed = "";
    for await (const event of router.stream(REQUEST)) {
      if (event.type === "text-delta") {
        streamed += event.text;
      }
    }
    expect(streamed).toBe("stream-ok");

    const status = await router.status();
    expect(status.providers[0]?.provider).toBe("openai");
    expect(status.providers[0]?.usage).toBeUndefined();
  });

  it("bounds memoryUsageLedger entries, guards prototype keys, and isolates pricing/budget snapshots", async () => {
    expect(estimateUsageCostUsd("toString", 1_000_000, 1_000_000, DEFAULT_MODEL_PRICING)).toBe(0);
    expect(
      evaluateProviderBudget({ providerCapsUsd: {} }, "constructor", 5, 5),
    ).toEqual({ exceeded: false, blocked: false });

    const bounded = memoryUsageLedger({ maxEntries: 2 });
    await bounded.record({
      provider: "openai",
      model: "gpt-4o-mini",
      inputTokens: 100,
      outputTokens: 50,
      estimatedCostUsd: 1,
      timestamp: 1,
    });
    await bounded.record({
      provider: "openai",
      model: "gpt-4o-mini",
      inputTokens: 200,
      outputTokens: 100,
      estimatedCostUsd: 2,
      timestamp: 2,
    });
    await bounded.record({
      provider: "openai",
      model: "gpt-4o-mini",
      inputTokens: 300,
      outputTokens: 150,
      estimatedCostUsd: 3,
      timestamp: 3,
    });
    expect(await bounded.summary()).toEqual({
      requests: 2,
      inputTokens: 500,
      outputTokens: 250,
      estimatedCostUsd: 5,
    });

    const mutableCaps: Record<string, number> = { openai: 5 };
    const mutablePricing: Record<string, { inputPerMillionUsd: number; outputPerMillionUsd: number }> = {
      "custom-m": { inputPerMillionUsd: 10, outputPerMillionUsd: 20 },
    };
    const ledger = memoryUsageLedger();
    const router = pelen()
      .use(
        custom({
          id: "openai",
          defaultModel: "custom-m",
          transport: fakeTransport({
            completions: [{ text: "ok", usage: { inputTokens: 100_000, outputTokens: 0 } }],
          }),
        }),
      )
      .usage(ledger)
      .pricing(mutablePricing)
      .budget({ providerCapsUsd: mutableCaps, mode: "enforce" })
      .build();

    mutableCaps.openai = 0;
    mutablePricing["custom-m"]!.inputPerMillionUsd = 9_999;

    const result = await router.complete(REQUEST);
    expect(result.text).toBe("ok");
    expect((await ledger.summary({ provider: "openai" })).estimatedCostUsd).toBeCloseTo(1, 6);
  });
});

describe("built-in rates for the reference ladder Models", () => {
  it.each([
    ["muse-ember-1.1", 0.07, 0.35, 0.002],
    ["deepseek-v4.1-flash", 0.3, 1.2, 0.006],
    ["claude-haiku-5-5", 0.1, 0.5, 0.01],
  ])("prices %s", (model, input, output, cached) => {
    expect(DEFAULT_MODEL_PRICING[model]).toMatchObject({
      inputPerMillionUsd: input,
      outputPerMillionUsd: output,
      cachedInputPerMillionUsd: cached,
    });
  });
});

import { describe, expect, it } from "vitest";

import {
  anthropic,
  createRouter,
  openai,
  parseRateLimitHeaders,
  RoutesExhaustedError,
} from "../../src/ai/index.js";
import type { ProviderRateLimits } from "../../src/ai/index.js";
import { createRecordingFetch } from "./helpers/fetch.js";

const ALLOWED_RATE_LIMIT_KEYS: ReadonlySet<string> = new Set<keyof ProviderRateLimits>([
  "limitRequests",
  "remainingRequests",
  "resetRequests",
  "limitTokens",
  "remainingTokens",
  "resetTokens",
  "resetAt",
  "remainingCredits",
  "balanceUsd",
  "updatedAt",
]);

const OPENAI_OK_BODY = {
  id: "chatcmpl-rl-1",
  object: "chat.completion",
  created: 1_700_000_000,
  model: "gpt-4.1",
  choices: [
    {
      index: 0,
      message: { role: "assistant", content: "ok" },
      finish_reason: "stop",
    },
  ],
  usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 },
};

const OPENAI_429_BODY = {
  error: {
    message: "Rate limit exceeded",
    type: "rate_limit_error",
    code: "rate_limit_exceeded",
  },
};

const ANTHROPIC_OK_BODY = {
  id: "msg_rl_1",
  type: "message",
  role: "assistant",
  model: "claude-sonnet-4-5",
  content: [{ type: "text", text: "ok" }],
  stop_reason: "end_turn",
  usage: { input_tokens: 12, output_tokens: 6 },
};

const ANTHROPIC_429_BODY = {
  type: "error",
  error: {
    type: "rate_limit_error",
    message: "Rate limit exceeded",
  },
};

describe("parseRateLimitHeaders", () => {
  it("parses allowlisted OpenAI rate-limit and credit headers from Headers and ignores secrets", () => {
    const parsed = parseRateLimitHeaders(
      new Headers({
        "X-RateLimit-Limit-Requests": "500",
        "X-RateLimit-Remaining-Requests": "498",
        "X-RateLimit-Reset-Requests": "12s",
        "X-RateLimit-Limit-Tokens": "200000",
        "X-RateLimit-Remaining-Tokens": "198500",
        "X-RateLimit-Reset-Tokens": "1m30s",
        "X-Credits-Remaining": "42.50",
        authorization: "Bearer sk-secret-openai",
        "x-api-key": "sk-ant-secret",
        cookie: "session=super-secret",
        "set-cookie": "sid=top-secret",
        "x-internal-token": "do-not-expose",
      }),
    );

    expect(parsed).toBeDefined();
    expect(parsed).toMatchObject({
      limitRequests: 500,
      remainingRequests: 498,
      resetRequests: "12s",
      limitTokens: 200000,
      remainingTokens: 198500,
      resetTokens: "1m30s",
      remainingCredits: 42.5,
    });
    for (const key of Object.keys(parsed!)) {
      expect(ALLOWED_RATE_LIMIT_KEYS.has(key), `unexpected key: ${key}`).toBe(true);
    }
    const serialized = JSON.stringify(parsed);
    expect(serialized).not.toContain("sk-secret-openai");
    expect(serialized).not.toContain("sk-ant-secret");
    expect(serialized).not.toContain("super-secret");
    expect(serialized).not.toContain("top-secret");
    expect(serialized).not.toContain("do-not-expose");
  });

  it("parses allowlisted Anthropic, balance, and credit headers from plain records and normalizes resetAt", () => {
    const parsed = parseRateLimitHeaders({
      "Anthropic-RateLimit-Requests-Limit": "100",
      "Anthropic-RateLimit-Requests-Remaining": "95",
      "Anthropic-RateLimit-Requests-Reset": "2026-12-07T12:00:00Z",
      "Anthropic-RateLimit-Tokens-Limit": "80000",
      "Anthropic-RateLimit-Tokens-Remaining": "79000",
      "Anthropic-RateLimit-Tokens-Reset": "2026-12-07T12:01:00Z",
      "x-ratelimit-remaining-credits": "15.75",
      "x-balance-usd": "19.25",
      "x-unused": undefined,
    });

    expect(parsed).toBeDefined();
    expect(parsed).toMatchObject({
      limitRequests: 100,
      remainingRequests: 95,
      resetRequests: "2026-12-07T12:00:00Z",
      limitTokens: 80000,
      remainingTokens: 79000,
      resetTokens: "2026-12-07T12:01:00Z",
      remainingCredits: 15.75,
      balanceUsd: 19.25,
    });
    expect(parsed?.resetAt).toBeDefined();
    expect(Number.isFinite(Date.parse(parsed!.resetAt!))).toBe(true);
  });

  it("normalizes resetAt from relative duration headers", () => {
    const parsed = parseRateLimitHeaders({
      "x-ratelimit-remaining-requests": "0",
      "x-ratelimit-reset-requests": "30s",
    });

    expect(parsed).toMatchObject({
      remainingRequests: 0,
      resetRequests: "30s",
    });
    expect(parsed?.resetAt).toBeDefined();
    expect(Number.isFinite(Date.parse(parsed!.resetAt!))).toBe(true);
  });

  it("ignores invalid or non-finite numeric headers", () => {
    const partial = parseRateLimitHeaders({
      "x-ratelimit-limit-requests": "not-a-number",
      "x-ratelimit-remaining-requests": "NaN",
      "x-ratelimit-limit-tokens": "Infinity",
      "x-ratelimit-remaining-tokens": "-Infinity",
      "x-balance-usd": "   ",
      "x-credits-remaining": "7.5",
    });

    expect(partial).toMatchObject({ remainingCredits: 7.5 });
    expect(partial?.limitRequests).toBeUndefined();
    expect(partial?.remainingRequests).toBeUndefined();
    expect(partial?.limitTokens).toBeUndefined();
    expect(partial?.remainingTokens).toBeUndefined();
    expect(partial?.balanceUsd).toBeUndefined();

    const allInvalid = parseRateLimitHeaders({
      "x-ratelimit-limit-requests": "abc",
      "x-ratelimit-remaining-tokens": "Infinity",
      "x-balance-usd": "",
    });
    expect(allInvalid).toBeUndefined();
  });

  it("returns undefined when headers are empty or contain no allowlisted fields", () => {
    expect(parseRateLimitHeaders(new Headers())).toBeUndefined();
    expect(parseRateLimitHeaders({})).toBeUndefined();
    expect(
      parseRateLimitHeaders(
        new Headers({
          "content-type": "application/json",
          "x-request-id": "req_123",
          authorization: "Bearer sk-secret",
        }),
      ),
    ).toBeUndefined();
  });

  it("handles oversized duration and nanosecond epoch reset headers without throwing", () => {
    const oversized = parseRateLimitHeaders(
      {
        "x-ratelimit-remaining-requests": "0",
        "x-ratelimit-reset-requests": "999999999999d",
      },
      1_700_000_000_000,
    );

    expect(oversized).toMatchObject({
      remainingRequests: 0,
      resetRequests: "999999999999d",
      updatedAt: new Date(1_700_000_000_000).toISOString(),
    });
    expect(oversized?.resetAt).toBeUndefined();

    const nanosecond = parseRateLimitHeaders(
      {
        "x-ratelimit-remaining-requests": "10",
        "x-ratelimit-reset-requests": "1733572800000000000",
      },
      1_700_000_000_000,
    );

    expect(nanosecond).toMatchObject({
      remainingRequests: 10,
      resetRequests: "1733572800000000000",
      updatedAt: new Date(1_700_000_000_000).toISOString(),
    });
    expect(nanosecond?.resetAt).toBeUndefined();

    const mixed = parseRateLimitHeaders(
      {
        "x-ratelimit-remaining-requests": "5",
        "x-ratelimit-reset-requests": "999999999999d",
        "x-ratelimit-reset-tokens": "30s",
      },
      1_700_000_000_000,
    );

    expect(mixed?.resetAt).toBe(new Date(1_700_000_030_000).toISOString());
  });

  it("falls back to Date.now() when nowMs is outside the valid Date range", () => {
    const before = Date.now();
    const high = parseRateLimitHeaders(
      {
        "x-ratelimit-remaining-requests": "4",
        "x-ratelimit-reset-requests": "30s",
      },
      9_000_000_000_000_000,
    );
    const low = parseRateLimitHeaders(
      {
        "x-ratelimit-remaining-requests": "4",
        "x-ratelimit-reset-requests": "30s",
      },
      -9_000_000_000_000_000,
    );
    const after = Date.now();

    for (const result of [high, low]) {
      expect(result).toBeDefined();
      expect(result?.updatedAt).toBeDefined();
      const updatedMs = Date.parse(result!.updatedAt!);
      expect(Number.isFinite(updatedMs)).toBe(true);
      expect(updatedMs).toBeGreaterThanOrEqual(before);
      expect(updatedMs).toBeLessThanOrEqual(after);

      expect(result?.resetAt).toBeDefined();
      const resetMs = Date.parse(result!.resetAt!);
      expect(resetMs).toBeGreaterThanOrEqual(before + 30_000);
      expect(resetMs).toBeLessThanOrEqual(after + 30_000);
    }
  });
});

describe("transport rate-limit header capture into router.status()", () => {
  it("surfaces OpenAI response rate-limit headers on successful completions", async () => {
    const recording = createRecordingFetch([
      {
        json: OPENAI_OK_BODY,
        headers: {
          "x-ratelimit-limit-requests": "100",
          "x-ratelimit-remaining-requests": "99",
          "x-ratelimit-reset-requests": "6s",
          "x-ratelimit-limit-tokens": "100000",
          "x-ratelimit-remaining-tokens": "99985",
          "x-ratelimit-reset-tokens": "10s",
          authorization: "Bearer must-not-leak",
        },
      },
    ]);

    const router = createRouter({
      providers: [
        openai({
          id: "openai",
          apiKey: "test-oai-key",
          defaultModel: "gpt-4.1",
          fetch: recording.fetch,
        }),
      ],
    });

    await router.complete({ messages: [{ role: "user", content: "hi" }] });
    const status = await router.status();
    const providerStatus = status.providers.find((entry) => entry.provider === "openai");

    expect(providerStatus?.rateLimits).toMatchObject({
      limitRequests: 100,
      remainingRequests: 99,
      resetRequests: "6s",
      limitTokens: 100000,
      remainingTokens: 99985,
      resetTokens: "10s",
    });
    expect(JSON.stringify(providerStatus?.rateLimits)).not.toContain("must-not-leak");
    recording.assertExhausted();
  });

  it("surfaces OpenAI rate-limit headers even on 429 error responses", async () => {
    const recording = createRecordingFetch([
      {
        status: 429,
        json: OPENAI_429_BODY,
        headers: {
          "retry-after": "30",
          "x-ratelimit-limit-requests": "100",
          "x-ratelimit-remaining-requests": "0",
          "x-ratelimit-reset-requests": "30s",
        },
      },
    ]);

    const router = createRouter({
      providers: [
        openai({
          id: "openai",
          apiKey: "test-oai-key",
          defaultModel: "gpt-4.1",
          fetch: recording.fetch,
        }),
      ],
      policy: {
        retry: { maxRetries: 0, baseDelayMs: 0, maxDelayMs: 0 },
      },
    });

    await expect(
      router.complete({ messages: [{ role: "user", content: "hi" }] }),
    ).rejects.toBeInstanceOf(RoutesExhaustedError);

    const status = await router.status();
    const providerStatus = status.providers.find((entry) => entry.provider === "openai");
    expect(providerStatus?.rateLimits).toMatchObject({
      limitRequests: 100,
      remainingRequests: 0,
      resetRequests: "30s",
    });
    recording.assertExhausted();
  });

  it("surfaces Anthropic response rate-limit headers on successful completions", async () => {
    const recording = createRecordingFetch([
      {
        json: ANTHROPIC_OK_BODY,
        headers: {
          "anthropic-ratelimit-requests-limit": "50",
          "anthropic-ratelimit-requests-remaining": "49",
          "anthropic-ratelimit-requests-reset": "2026-12-07T12:00:00Z",
          "anthropic-ratelimit-tokens-limit": "80000",
          "anthropic-ratelimit-tokens-remaining": "79982",
          "anthropic-ratelimit-tokens-reset": "2026-12-07T12:00:30Z",
        },
      },
    ]);

    const router = createRouter({
      providers: [
        anthropic({
          id: "anthropic",
          apiKey: "test-ant-key",
          defaultModel: "claude-sonnet-4-5",
          fetch: recording.fetch,
        }),
      ],
    });

    await router.complete({ messages: [{ role: "user", content: "hi" }] });
    const status = await router.status();
    const providerStatus = status.providers.find((entry) => entry.provider === "anthropic");

    expect(providerStatus?.rateLimits).toMatchObject({
      limitRequests: 50,
      remainingRequests: 49,
      resetRequests: "2026-12-07T12:00:00Z",
      limitTokens: 80000,
      remainingTokens: 79982,
      resetTokens: "2026-12-07T12:00:30Z",
    });
    recording.assertExhausted();
  });

  it("surfaces Anthropic rate-limit headers even on 429 error responses", async () => {
    const recording = createRecordingFetch([
      {
        status: 429,
        json: ANTHROPIC_429_BODY,
        headers: {
          "retry-after": "60",
          "anthropic-ratelimit-requests-limit": "50",
          "anthropic-ratelimit-requests-remaining": "0",
          "anthropic-ratelimit-requests-reset": "2026-12-07T12:05:00Z",
        },
      },
    ]);

    const router = createRouter({
      providers: [
        anthropic({
          id: "anthropic",
          apiKey: "test-ant-key",
          defaultModel: "claude-sonnet-4-5",
          fetch: recording.fetch,
        }),
      ],
      policy: {
        retry: { maxRetries: 0, baseDelayMs: 0, maxDelayMs: 0 },
      },
    });

    await expect(
      router.complete({ messages: [{ role: "user", content: "hi" }] }),
    ).rejects.toBeInstanceOf(RoutesExhaustedError);

    const status = await router.status();
    const providerStatus = status.providers.find((entry) => entry.provider === "anthropic");
    expect(providerStatus?.rateLimits).toMatchObject({
      limitRequests: 50,
      remainingRequests: 0,
      resetRequests: "2026-12-07T12:05:00Z",
    });
    recording.assertExhausted();
  });

  it("ignores negative numeric header values and isolates router.status() rateLimits snapshots", async () => {
    expect(
      parseRateLimitHeaders({
        "x-ratelimit-remaining-requests": "-5",
        "x-balance-usd": "-1.5",
      }),
    ).toBeUndefined();

    const recording = createRecordingFetch([
      {
        text: [
          `data: ${JSON.stringify({
            id: "chatcmpl-s1",
            object: "chat.completion.chunk",
            created: 1_700_000_000,
            model: "gpt-4.1",
            choices: [{ index: 0, delta: { content: "hi" }, finish_reason: "stop" }],
          })}\n\n`,
          "data: [DONE]\n\n",
        ].join(""),
        headers: {
          "content-type": "text/event-stream",
          "x-ratelimit-limit-requests": "250",
          "x-ratelimit-remaining-requests": "249",
          "x-ratelimit-reset-requests": "5s",
        },
      },
      {
        text: [
          `event: message_start\ndata: ${JSON.stringify({
            type: "message_start",
            message: { id: "msg_s1", usage: { input_tokens: 4, output_tokens: 1 } },
          })}\n\n`,
          `event: content_block_start\ndata: ${JSON.stringify({
            type: "content_block_start",
            index: 0,
            content_block: { type: "text", text: "ok" },
          })}\n\n`,
          `event: content_block_stop\ndata: ${JSON.stringify({
            type: "content_block_stop",
            index: 0,
          })}\n\n`,
          `event: message_delta\ndata: ${JSON.stringify({
            type: "message_delta",
            delta: { stop_reason: "end_turn" },
            usage: { output_tokens: 2 },
          })}\n\n`,
          `event: message_stop\ndata: ${JSON.stringify({ type: "message_stop" })}\n\n`,
        ].join(""),
        headers: {
          "content-type": "text/event-stream",
          "anthropic-ratelimit-requests-limit": "40",
          "anthropic-ratelimit-requests-remaining": "39",
          "anthropic-ratelimit-requests-reset": "2026-12-07T12:10:00Z",
        },
      },
    ]);

    const router = createRouter({
      providers: [
        openai({
          id: "openai",
          apiKey: "test-oai-key",
          defaultModel: "gpt-4.1",
          fetch: recording.fetch,
        }),
        anthropic({
          id: "anthropic",
          apiKey: "test-ant-key",
          defaultModel: "claude-sonnet-4-5",
          fetch: recording.fetch,
        }),
      ],
    });

    for await (const event of router.stream({
      provider: "openai",
      messages: [{ role: "user", content: "hi" }],
    })) {
      void event;
    }
    for await (const event of router.stream({
      provider: "anthropic",
      messages: [{ role: "user", content: "hi" }],
    })) {
      void event;
    }

    const firstStatus = await router.status();
    const oai = firstStatus.providers.find((entry) => entry.provider === "openai");
    const ant = firstStatus.providers.find((entry) => entry.provider === "anthropic");
    expect(oai?.rateLimits).toMatchObject({ limitRequests: 250, remainingRequests: 249 });
    expect(ant?.rateLimits).toMatchObject({ limitRequests: 40, remainingRequests: 39 });

    // Mutate returned snapshot and verify router internal state stays intact.
    if (oai?.rateLimits !== undefined) {
      oai.rateLimits.remainingRequests = 0;
    }
    const secondStatus = await router.status();
    expect(
      secondStatus.providers.find((entry) => entry.provider === "openai")?.rateLimits
        ?.remainingRequests,
    ).toBe(249);
    recording.assertExhausted();
  });

  it("does not fail complete() when OpenAI or Anthropic returns out-of-range reset headers", async () => {
    const recording = createRecordingFetch([
      {
        json: OPENAI_OK_BODY,
        headers: {
          "x-ratelimit-limit-requests": "100",
          "x-ratelimit-remaining-requests": "99",
          "x-ratelimit-reset-requests": "999999999999d",
        },
      },
      {
        json: ANTHROPIC_OK_BODY,
        headers: {
          "anthropic-ratelimit-requests-limit": "50",
          "anthropic-ratelimit-requests-remaining": "49",
          "anthropic-ratelimit-requests-reset": "1733572800000000000",
        },
      },
    ]);

    const router = createRouter({
      providers: [
        openai({
          id: "openai",
          apiKey: "test-oai-key",
          defaultModel: "gpt-4.1",
          fetch: recording.fetch,
        }),
        anthropic({
          id: "anthropic",
          apiKey: "test-ant-key",
          defaultModel: "claude-sonnet-4-5",
          fetch: recording.fetch,
        }),
      ],
    });

    const oaiRes = await router.complete({
      provider: "openai",
      messages: [{ role: "user", content: "hi" }],
    });
    expect(oaiRes.text).toBe("ok");

    const antRes = await router.complete({
      provider: "anthropic",
      messages: [{ role: "user", content: "hi" }],
    });
    expect(antRes.text).toBe("ok");

    const status = await router.status();
    const oai = status.providers.find((entry) => entry.provider === "openai");
    const ant = status.providers.find((entry) => entry.provider === "anthropic");
    expect(oai?.rateLimits).toMatchObject({
      limitRequests: 100,
      remainingRequests: 99,
      resetRequests: "999999999999d",
    });
    expect(oai?.rateLimits?.resetAt).toBeUndefined();
    expect(ant?.rateLimits).toMatchObject({
      limitRequests: 50,
      remainingRequests: 49,
      resetRequests: "1733572800000000000",
    });
    expect(ant?.rateLimits?.resetAt).toBeUndefined();
    recording.assertExhausted();
  });
});

import { describe, expect, it } from "vitest";

import {
  createRouter,
  custom,
  defineAgent,
  pelen,
  PelenError,
} from "../../src/ai/index.js";
import { isNonResponseFormatCapabilityError } from "../../src/ai/errors.js";
import {
  isValidPromptCacheOption,
  normalizePromptCacheOption,
  resolvePromptCache,
} from "../../src/ai/prompt-cache.js";
import {
  CapabilityMemo,
  MAX_CAPABILITY_MEMO_ENTRIES,
} from "../../src/ai/transports/cache-memo.js";
import { classifyHttpFailure } from "../../src/ai/transports/http-errors.js";
import type {
  CompletionRequest,
  PromptCacheConfig,
  PromptCacheOption,
  StreamEvent,
} from "../../src/ai/types.js";
import { fakeTransport } from "./helpers/fake-transport.js";

type Mutable<T> = { -readonly [K in keyof T]: T[K] };

describe("prompt-cache normalization and validation", () => {
  it("normalizes undefined, boolean, and string shorthands", () => {
    expect(normalizePromptCacheOption(undefined)).toBeUndefined();
    expect(normalizePromptCacheOption(true)).toStrictEqual({ mode: "auto" });
    expect(normalizePromptCacheOption("auto")).toStrictEqual({ mode: "auto" });
    expect(normalizePromptCacheOption(false)).toStrictEqual({ mode: "off" });
    expect(normalizePromptCacheOption("off")).toStrictEqual({ mode: "off" });
  });

  it("trims key and returns an isolated clone for object configs", () => {
    const input: Mutable<PromptCacheConfig> = {
      mode: "auto",
      key: "  sess-1  ",
      retention: "extended",
    };

    const normalized = normalizePromptCacheOption(input);

    input.mode = "off";
    input.key = "mutated";
    input.retention = "default";

    expect(normalized).toStrictEqual({
      mode: "auto",
      key: "sess-1",
      retention: "extended",
    });
  });

  it("drops blank keys during normalization", () => {
    const normalized = normalizePromptCacheOption({
      mode: "auto",
      key: "   ",
    });

    expect(normalized).toStrictEqual({ mode: "auto" });
    expect(normalized !== undefined && "key" in normalized).toBe(false);
  });

  it("validates valid options and rejects invalid shapes", () => {
    expect(isValidPromptCacheOption(true)).toBe(true);
    expect(isValidPromptCacheOption(false)).toBe(true);
    expect(isValidPromptCacheOption("auto")).toBe(true);
    expect(isValidPromptCacheOption("off")).toBe(true);
    expect(isValidPromptCacheOption({})).toBe(true);
    expect(
      isValidPromptCacheOption({ mode: "auto", retention: "extended", key: "k" }),
    ).toBe(true);

    expect(isValidPromptCacheOption(null)).toBe(false);
    expect(isValidPromptCacheOption(42)).toBe(false);
    expect(isValidPromptCacheOption("always")).toBe(false);
    expect(isValidPromptCacheOption([])).toBe(false);
    expect(isValidPromptCacheOption({ mode: "always" })).toBe(false);
    expect(isValidPromptCacheOption({ retention: "forever" })).toBe(false);
    expect(isValidPromptCacheOption({ key: 123 })).toBe(false);
    expect(isValidPromptCacheOption({ key: null })).toBe(false);
  });
});

describe("resolvePromptCache", () => {
  it("defaults to auto mode and default retention with no key when all inputs are undefined", () => {
    const resolved = resolvePromptCache({});

    expect(resolved).toStrictEqual({ mode: "auto", retention: "default" });
    expect("key" in resolved).toBe(false);
  });

  it("applies independent default -> router -> provider -> request precedence for mode and retention", () => {
    expect(
      resolvePromptCache({
        router: { mode: "off", retention: "extended" },
        provider: { mode: "auto" },
      }),
    ).toStrictEqual({ mode: "auto", retention: "extended" });

    expect(
      resolvePromptCache({
        router: { retention: "extended" },
        provider: { retention: "default" },
        request: { mode: "auto" },
      }),
    ).toStrictEqual({ mode: "auto", retention: "default" });

    expect(
      resolvePromptCache({
        router: { retention: "default" },
        provider: { retention: "default" },
        request: { retention: "extended" },
      }),
    ).toStrictEqual({ mode: "auto", retention: "extended" });
  });

  it("resolves keys in order request.promptCache.key > requestKey > provider > router and skips blank keys", () => {
    expect(
      resolvePromptCache({
        router: { key: "router-key" },
        provider: { key: "provider-key" },
        requestKey: "req-key",
        request: { key: "  explicit-key  " },
      }),
    ).toStrictEqual({ mode: "auto", retention: "default", key: "explicit-key" });

    expect(
      resolvePromptCache({
        router: { key: "router-key" },
        provider: { key: "provider-key" },
        requestKey: "  req-key  ",
        request: { key: "   " },
      }),
    ).toStrictEqual({ mode: "auto", retention: "default", key: "req-key" });

    expect(
      resolvePromptCache({
        router: { key: "router-key" },
        provider: { key: "provider-key" },
        requestKey: "   ",
      }),
    ).toStrictEqual({ mode: "auto", retention: "default", key: "provider-key" });

    expect(
      resolvePromptCache({
        router: { key: "router-key" },
        provider: { key: "   " },
      }),
    ).toStrictEqual({ mode: "auto", retention: "default", key: "router-key" });
  });

  it("omits key when resolved mode is off even if keys were provided", () => {
    const resolved = resolvePromptCache({
      router: { key: "router-key" },
      provider: { key: "provider-key" },
      requestKey: "req-key",
      request: { mode: "off", key: "explicit-key" },
    });

    expect(resolved).toStrictEqual({ mode: "off", retention: "default" });
    expect("key" in resolved).toBe(false);
  });

  it("allows a narrower scope to re-enable caching over router promptCache: false and preserves resolved key", () => {
    const viaObject = resolvePromptCache({
      router: false,
      provider: { mode: "auto", key: "provider-key" },
    });
    expect(viaObject).toStrictEqual({
      mode: "auto",
      retention: "default",
      key: "provider-key",
    });

    const viaBoolean = resolvePromptCache({
      router: false,
      request: true,
      requestKey: "req-key",
    });
    expect(viaBoolean).toStrictEqual({
      mode: "auto",
      retention: "default",
      key: "req-key",
    });
  });
});

describe("CapabilityMemo", () => {
  it("exposes MAX_CAPABILITY_MEMO_ENTRIES as 256", () => {
    expect(MAX_CAPABILITY_MEMO_ENTRIES).toBe(256);
  });

  it("stores and updates entries without growing size on existing keys", () => {
    const memo = new CapabilityMemo<boolean>();

    expect(memo.size).toBe(0);
    expect(memo.get("model-a")).toBeUndefined();

    memo.set("model-a", true);
    expect(memo.get("model-a")).toBe(true);
    expect(memo.size).toBe(1);

    memo.set("model-a", false);
    expect(memo.get("model-a")).toBe(false);
    expect(memo.size).toBe(1);
  });

  it("evicts the oldest key (FIFO) when exceeding 256 entries", () => {
    const memo = new CapabilityMemo<number>();

    for (let i = 1; i <= 257; i += 1) {
      memo.set(`model-${i}`, i);
    }

    expect(memo.size).toBe(256);
    expect(memo.get("model-1")).toBeUndefined();
    expect(memo.get("model-2")).toBe(2);
    expect(memo.get("model-257")).toBe(257);
  });
});

describe("config, builder, defineAgent, http-errors, and discovery wiring", () => {
  it("snapshots promptCache on pelen() builder and createRouter() so post-build mutations have no effect", async () => {
    const builderCache: Mutable<PromptCacheConfig> = {
      mode: "auto",
      retention: "extended",
      key: "builder-key",
    };
    const builderTransport = fakeTransport({ completions: [{ text: "ok" }] });
    const builtRouter = pelen()
      .use(custom({ id: "p1", defaultModel: "m1", transport: builderTransport }))
      .promptCache(builderCache)
      .build();

    builderCache.mode = "off";
    builderCache.retention = "default";
    builderCache.key = "mutated";

    await builtRouter.complete({ messages: [{ role: "user", content: "hi" }] });

    expect(builderTransport.completionRequests).toHaveLength(1);
    expect(builderTransport.completionRequests[0]?.request.promptCache).toStrictEqual({
      mode: "auto",
      retention: "extended",
      key: "builder-key",
    });

    const directTransport = fakeTransport({ completions: [{ text: "ok" }] });
    const directRouter = createRouter({
      providers: [custom({ id: "p2", defaultModel: "m2", transport: directTransport })],
      promptCache: false,
    });

    await directRouter.complete({ messages: [{ role: "user", content: "hi" }] });

    expect(directTransport.completionRequests).toHaveLength(1);
    expect(directTransport.completionRequests[0]?.request.promptCache).toStrictEqual({
      mode: "off",
      retention: "default",
    });
  });

  it("throws PelenError(configuration) for invalid promptCache on RouterConfig or ProviderConfig", () => {
    const transport = fakeTransport({ completions: [{ text: "ok" }] });

    let routerError: unknown;
    try {
      createRouter({
        providers: [custom({ id: "p1", defaultModel: "m1", transport })],
        promptCache: { mode: "bogus" } as unknown as PromptCacheOption,
      });
    } catch (error) {
      routerError = error;
    }
    expect(routerError).toBeInstanceOf(PelenError);
    expect((routerError as PelenError).code).toBe("configuration");

    let providerError: unknown;
    try {
      createRouter({
        providers: [
          custom({
            id: "p1",
            defaultModel: "m1",
            transport,
            promptCache: { retention: "century" } as unknown as PromptCacheOption,
          }),
        ],
      });
    } catch (error) {
      providerError = error;
    }
    expect(providerError).toBeInstanceOf(PelenError);
    expect((providerError as PelenError).code).toBe("configuration");
  });

  it("throws PelenError(invalid_request) for invalid request.promptCache", async () => {
    const transport = fakeTransport({ completions: [{ text: "ok" }] });
    const router = createRouter({
      providers: [custom({ id: "p1", defaultModel: "m1", transport })],
    });

    let captured: unknown;
    try {
      await router.complete({
        messages: [{ role: "user", content: "hi" }],
        promptCache: 123 as unknown as PromptCacheOption,
      });
    } catch (error) {
      captured = error;
    }

    expect(captured).toBeInstanceOf(PelenError);
    expect((captured as PelenError).code).toBe("invalid_request");
    expect(transport.completionRequests).toHaveLength(0);
  });

  it("snapshots promptCache in defineAgent and throws TypeError on invalid promptCache", () => {
    const cacheInput: Mutable<PromptCacheConfig> = {
      mode: "auto",
      retention: "extended",
      key: "  agent-key  ",
    };
    const agent = defineAgent({
      name: "a",
      systemPrompt: "hi",
      promptCache: cacheInput,
    });

    cacheInput.mode = "off";
    cacheInput.retention = "default";
    cacheInput.key = "mutated";

    expect(agent.promptCache).toStrictEqual({
      mode: "auto",
      retention: "extended",
      key: "agent-key",
    });

    expect(() =>
      defineAgent({
        name: "bad",
        systemPrompt: "hi",
        promptCache: { mode: "nope" } as unknown as PromptCacheOption,
      }),
    ).toThrow(TypeError);
  });

  it("classifies prompt_cache_retention HTTP 400 as a non-response-format unsupported_capability error", () => {
    const error = classifyHttpFailure({
      route: { provider: "openai", model: "gpt-6-luna" },
      status: 400,
      parameter: "prompt_cache_retention",
    });

    expect(error).toBeInstanceOf(PelenError);
    expect(error.code).toBe("unsupported_capability");
    expect(isNonResponseFormatCapabilityError(error)).toBe(true);
  });

  it("preserves capabilities.promptCache: false in provider model discovery", async () => {
    const transport = fakeTransport({ completions: [{ text: "ok" }] });
    const router = createRouter({
      providers: [
        custom({
          id: "alpha",
          defaultModel: "alpha-1",
          models: [{ id: "alpha-1", capabilities: { promptCache: false } }],
          transport,
        }),
      ],
    });

    const discovery = await router.modelSettings!.listProviderModels("alpha");
    const entry = discovery.models.find((model) => model.id === "alpha-1");

    expect(entry?.capabilities?.promptCache).toBe(false);
  });
});

describe("router per-candidate promptCache resolution and request immutability", () => {
  it("resolves promptCache independently per fallback candidate", async () => {
    const providerATransport = fakeTransport({
      completions: [{ error: new PelenError("rate_limited") }],
    });
    const providerBTransport = fakeTransport({
      completions: [{ text: "from-b" }],
    });

    const router = createRouter({
      providers: [
        custom({
          id: "provider-a",
          defaultModel: "model-a",
          transport: providerATransport,
          promptCache: false,
        }),
        custom({
          id: "provider-b",
          defaultModel: "model-b",
          transport: providerBTransport,
        }),
      ],
      fallback: ["provider-a", "provider-b"],
      promptCache: { mode: "auto", retention: "extended" },
    });

    const completion = await router.complete({
      messages: [{ role: "user", content: "hello" }],
      promptCacheKey: "req-key",
    });

    expect(completion.text).toBe("from-b");
    expect(providerATransport.completionRequests).toHaveLength(1);
    expect(providerATransport.completionRequests[0]?.request.promptCache).toStrictEqual({
      mode: "off",
      retention: "default",
    });
    expect(providerATransport.completionRequests[0]?.request.promptCacheKey).toBeUndefined();

    expect(providerBTransport.completionRequests).toHaveLength(1);
    expect(providerBTransport.completionRequests[0]?.request.promptCache).toStrictEqual({
      mode: "auto",
      retention: "extended",
      key: "req-key",
    });
    expect(providerBTransport.completionRequests[0]?.request.promptCacheKey).toBe("req-key");
  });

  it("never mutates caller CompletionRequest or nested promptCache during complete or stream", async () => {
    const completeTransport = fakeTransport({ completions: [{ text: "done" }] });
    const streamTransport = fakeTransport({
      streamScripts: [[{ type: "start" }, { type: "text-delta", text: "hi" }, { type: "finish" }]],
    });

    const completeRouter = createRouter({
      providers: [custom({ id: "p1", defaultModel: "m1", transport: completeTransport })],
      promptCache: { mode: "auto", retention: "extended", key: "router-key" },
    });

    const completeCache: PromptCacheConfig = { key: "  caller-key  " };
    const completeRequest: CompletionRequest = {
      messages: [{ role: "user", content: "hello" }],
      promptCache: completeCache,
    };

    await completeRouter.complete(completeRequest);

    expect(completeRequest.promptCache).toBe(completeCache);
    expect(completeCache).toStrictEqual({ key: "  caller-key  " });
    expect("promptCacheKey" in completeRequest).toBe(false);

    const streamRouter = createRouter({
      providers: [custom({ id: "p2", defaultModel: "m2", transport: streamTransport })],
      promptCache: { mode: "auto", retention: "extended", key: "router-key" },
    });

    const streamCache: PromptCacheConfig = { key: "  stream-key  " };
    const streamRequest: CompletionRequest = {
      messages: [{ role: "user", content: "hello" }],
      promptCache: streamCache,
    };

    const events: StreamEvent[] = [];
    for await (const event of streamRouter.stream(streamRequest)) {
      events.push(event);
    }

    expect(events.some((event) => event.type === "finish")).toBe(true);
    expect(streamRequest.promptCache).toBe(streamCache);
    expect(streamCache).toStrictEqual({ key: "  stream-key  " });
    expect("promptCacheKey" in streamRequest).toBe(false);
    expect(streamTransport.streamRequests[0]?.request.promptCache).toStrictEqual({
      mode: "auto",
      retention: "extended",
      key: "stream-key",
    });
    expect(streamTransport.streamRequests[0]?.request.promptCacheKey).toBe("stream-key");
  });
});

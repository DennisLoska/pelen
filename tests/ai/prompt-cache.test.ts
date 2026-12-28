import { describe, expect, it } from "vitest";

import {
  anthropic,
  createRouter,
  custom,
  defineAgent,
  openai,
  openaiCompatible,
  opencodeGo,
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
import { sseData } from "./helpers/fetch.js";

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

interface RecordedWireRequest {
  readonly url: string;
  readonly headers: Readonly<Record<string, string>>;
  readonly body: Record<string, unknown>;
}

function recordWireRequest(input: RequestInfo | URL, init?: RequestInit): RecordedWireRequest {
  const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
  const headers = new Headers(
    init?.headers ?? (input instanceof Request ? input.headers : undefined),
  );
  const rawBody = typeof init?.body === "string" ? init.body : undefined;
  const parsed: unknown = rawBody !== undefined ? JSON.parse(rawBody) : undefined;
  if (typeof parsed !== "object" || parsed === null) {
    throw new Error(`expected JSON object request body, got: ${rawBody ?? "<empty>"}`);
  }
  return {
    url,
    headers: Object.fromEntries(headers.entries()),
    body: parsed as Record<string, unknown>,
  };
}

function wireRequestAt(
  requests: readonly RecordedWireRequest[],
  index: number,
): RecordedWireRequest {
  const recorded = requests[index];
  if (recorded === undefined) {
    throw new Error(`missing recorded wire request at index ${index}`);
  }
  return recorded;
}

function anthropicSuccessResponse(model: string, streaming: boolean): Response {
  if (streaming) {
    const frames = [
      {
        event: "message_start",
        data: {
          type: "message_start",
          message: {
            id: "msg_stream",
            type: "message",
            role: "assistant",
            model,
            content: [],
            stop_reason: null,
            usage: { input_tokens: 10, cache_read_input_tokens: 3 },
          },
        },
      },
      {
        event: "content_block_start",
        data: {
          type: "content_block_start",
          index: 0,
          content_block: { type: "text", text: "" },
        },
      },
      {
        event: "content_block_delta",
        data: {
          type: "content_block_delta",
          index: 0,
          delta: { type: "text_delta", text: "Hello" },
        },
      },
      {
        event: "content_block_stop",
        data: { type: "content_block_stop", index: 0 },
      },
      {
        event: "message_delta",
        data: {
          type: "message_delta",
          delta: { stop_reason: "end_turn" },
          usage: { output_tokens: 2 },
        },
      },
      { event: "message_stop", data: { type: "message_stop" } },
    ];
    return new Response(
      frames.map((frame) => `event: ${frame.event}\ndata: ${JSON.stringify(frame.data)}\n\n`).join(""),
      {
        status: 200,
        headers: { "content-type": "text/event-stream" },
      },
    );
  }

  return new Response(
    JSON.stringify({
      id: "msg_test",
      type: "message",
      role: "assistant",
      model,
      content: [{ type: "text", text: "Hello" }],
      stop_reason: "end_turn",
      usage: { input_tokens: 3, output_tokens: 2 },
    }),
    {
      status: 200,
      headers: { "content-type": "application/json" },
    },
  );
}

function anthropicTopLevelRejectResponse(): Response {
  return new Response(
    JSON.stringify({
      type: "error",
      error: {
        type: "invalid_request_error",
        param: "cache_control",
        message: "Top-level cache_control is not supported",
      },
    }),
    {
      status: 400,
      headers: { "content-type": "application/json" },
    },
  );
}

function openaiSuccessResponse(model: string, streaming: boolean): Response {
  if (streaming) {
    const chunks = [
      sseData({
        id: "chatcmpl-stream",
        object: "chat.completion.chunk",
        created: 1,
        model,
        choices: [{ index: 0, delta: { role: "assistant", content: "Hello" }, finish_reason: "stop" }],
      }),
      sseData({
        id: "chatcmpl-stream",
        object: "chat.completion.chunk",
        created: 1,
        model,
        choices: [],
        usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 },
      }),
      sseData("[DONE]"),
    ];
    return new Response(chunks.join(""), {
      status: 200,
      headers: { "content-type": "text/event-stream" },
    });
  }

  return new Response(
    JSON.stringify({
      id: "chatcmpl-test",
      object: "chat.completion",
      created: 1,
      model,
      choices: [
        {
          index: 0,
          message: { role: "assistant", content: "Hello" },
          finish_reason: "stop",
        },
      ],
      usage: { prompt_tokens: 3, completion_tokens: 2, total_tokens: 5 },
    }),
    {
      status: 200,
      headers: { "content-type": "application/json" },
    },
  );
}

function openaiRetentionRejectResponse(): Response {
  return new Response(
    JSON.stringify({
      error: {
        message: "Unsupported parameter: prompt_cache_retention",
        type: "invalid_request_error",
        param: "prompt_cache_retention",
        code: "unsupported_parameter",
      },
    }),
    {
      status: 400,
      headers: { "content-type": "application/json" },
    },
  );
}

function createAnthropicCacheStub(options: { rejectTopLevel: boolean }): {
  readonly fetch: typeof globalThis.fetch;
  readonly requests: RecordedWireRequest[];
  readonly getRejections: () => number;
} {
  const requests: RecordedWireRequest[] = [];
  let rejections = 0;

  const fetchImpl: typeof globalThis.fetch = async (input, init) => {
    const recorded = recordWireRequest(input, init);
    requests.push(recorded);

    if (options.rejectTopLevel && recorded.body.cache_control !== undefined) {
      rejections += 1;
      return anthropicTopLevelRejectResponse();
    }

    const model = typeof recorded.body.model === "string" ? recorded.body.model : "claude-sonnet-5-5";
    return anthropicSuccessResponse(model, recorded.body.stream === true);
  };

  return {
    fetch: fetchImpl,
    requests,
    getRejections: () => rejections,
  };
}

function createOpenAICacheStub(): {
  readonly fetch: typeof globalThis.fetch;
  readonly requests: RecordedWireRequest[];
  readonly getRejections: () => number;
} {
  const requests: RecordedWireRequest[] = [];
  let rejections = 0;

  const fetchImpl: typeof globalThis.fetch = async (input, init) => {
    const recorded = recordWireRequest(input, init);
    requests.push(recorded);

    if (recorded.body.prompt_cache_retention !== undefined) {
      rejections += 1;
      return openaiRetentionRejectResponse();
    }

    const model = typeof recorded.body.model === "string" ? recorded.body.model : "gpt-6-luna";
    return openaiSuccessResponse(model, recorded.body.stream === true);
  };

  return {
    fetch: fetchImpl,
    requests,
    getRejections: () => rejections,
  };
}

async function collectStreamText(stream: AsyncIterable<StreamEvent>): Promise<{
  readonly text: string;
  readonly finished: boolean;
}> {
  let text = "";
  let finished = false;
  for await (const event of stream) {
    if (event.type === "text-delta") {
      text += event.text;
    }
    if (event.type === "finish") {
      finished = true;
    }
  }
  return { text, finished };
}

describe("router provider prompt-cache CapabilityMemo persistence", () => {
  it("persists Anthropic block-level fallback across consecutive complete and stream calls via built-in anthropic()", async () => {
    const stub = createAnthropicCacheStub({ rejectTopLevel: true });
    const router = createRouter({
      providers: [
        anthropic({
          apiKey: "test-key",
          defaultModel: "claude-sonnet-5-5",
          fetch: stub.fetch,
        }),
      ],
    });

    const baseMessages = [
      { role: "system" as const, content: "You are helpful." },
      { role: "user" as const, content: "Hello" },
    ];

    const first = await router.complete({ messages: baseMessages });
    expect(first.text).toBe("Hello");
    expect(stub.requests).toHaveLength(2);
    expect(stub.getRejections()).toBe(1);
    expect(wireRequestAt(stub.requests, 0).body.cache_control).toStrictEqual({
      type: "ephemeral",
    });
    expect(wireRequestAt(stub.requests, 1).body.cache_control).toBeUndefined();
    expect(wireRequestAt(stub.requests, 1).body.system).toStrictEqual([
      { type: "text", text: "You are helpful.", cache_control: { type: "ephemeral" } },
    ]);

    const second = await router.complete({
      messages: [
        { role: "system", content: "You are helpful." },
        { role: "user", content: "Follow up" },
      ],
    });
    expect(second.text).toBe("Hello");
    expect(stub.requests).toHaveLength(3);
    expect(stub.getRejections()).toBe(1);
    expect(wireRequestAt(stub.requests, 2).body.cache_control).toBeUndefined();
    expect(wireRequestAt(stub.requests, 2).body.system).toStrictEqual([
      { type: "text", text: "You are helpful.", cache_control: { type: "ephemeral" } },
    ]);

    const streamed = await collectStreamText(
      router.stream({
        messages: [
          { role: "system", content: "You are helpful." },
          { role: "user", content: "Stream this" },
        ],
      }),
    );
    expect(streamed).toStrictEqual({ text: "Hello", finished: true });
    expect(stub.requests).toHaveLength(4);
    expect(stub.getRejections()).toBe(1);
    expect(wireRequestAt(stub.requests, 3).body.cache_control).toBeUndefined();
    expect(wireRequestAt(stub.requests, 3).body.system).toStrictEqual([
      { type: "text", text: "You are helpful.", cache_control: { type: "ephemeral" } },
    ]);
  });

  it.each([
    {
      label: "openaiCompatible()",
      makeProvider: (fetch: typeof globalThis.fetch) =>
        openaiCompatible({
          id: "local",
          baseURL: "https://example.test/v1",
          apiKey: "test-key",
          defaultModel: "local-model",
          fetch,
        }),
    },
    {
      label: "openai()",
      makeProvider: (fetch: typeof globalThis.fetch) =>
        openai({
          apiKey: "test-key",
          defaultModel: "gpt-6-luna",
          fetch,
        }),
    },
  ] as const)(
    "persists OpenAI prompt_cache_retention fallback across consecutive complete and stream calls via built-in $label",
    async ({ makeProvider }) => {
      const stub = createOpenAICacheStub();
      const router = createRouter({
        providers: [makeProvider(stub.fetch)],
      });

      const request: CompletionRequest = {
        messages: [{ role: "user", content: "Hello" }],
        promptCache: { mode: "auto", key: "sess-k", retention: "extended" },
      };

      const first = await router.complete(request);
      expect(first.text).toBe("Hello");
      expect(stub.requests).toHaveLength(2);
      expect(stub.getRejections()).toBe(1);
      expect(wireRequestAt(stub.requests, 0).body).toMatchObject({
        prompt_cache_key: "sess-k",
        prompt_cache_retention: "24h",
      });
      expect(wireRequestAt(stub.requests, 1).body.prompt_cache_key).toBe("sess-k");
      expect(wireRequestAt(stub.requests, 1).body.prompt_cache_retention).toBeUndefined();

      const second = await router.complete(request);
      expect(second.text).toBe("Hello");
      expect(stub.requests).toHaveLength(3);
      expect(stub.getRejections()).toBe(1);
      expect(wireRequestAt(stub.requests, 2).body.prompt_cache_key).toBe("sess-k");
      expect(wireRequestAt(stub.requests, 2).body.prompt_cache_retention).toBeUndefined();

      const streamed = await collectStreamText(router.stream(request));
      expect(streamed).toStrictEqual({ text: "Hello", finished: true });
      expect(stub.requests).toHaveLength(4);
      expect(stub.getRejections()).toBe(1);
      expect(wireRequestAt(stub.requests, 3).body.prompt_cache_key).toBe("sess-k");
      expect(wireRequestAt(stub.requests, 3).body.prompt_cache_retention).toBeUndefined();
    },
  );

  it("persists separate per-protocol memos across consecutive calls on built-in opencodeGo()", async () => {
    const anthropicRequests: RecordedWireRequest[] = [];
    const openaiRequests: RecordedWireRequest[] = [];
    let anthropicRejections = 0;
    let openaiRejections = 0;

    const fetchImpl: typeof globalThis.fetch = async (input, init) => {
      const recorded = recordWireRequest(input, init);
      const pathname = new URL(recorded.url).pathname;

      if (pathname.endsWith("/messages")) {
        anthropicRequests.push(recorded);
        if (recorded.body.cache_control !== undefined) {
          anthropicRejections += 1;
          return anthropicTopLevelRejectResponse();
        }
        return anthropicSuccessResponse("claude-sonnet-5-5", recorded.body.stream === true);
      }

      if (pathname.endsWith("/chat/completions")) {
        openaiRequests.push(recorded);
        if (recorded.body.prompt_cache_retention !== undefined) {
          openaiRejections += 1;
          return openaiRetentionRejectResponse();
        }
        return openaiSuccessResponse("deepseek-v4.1-flash", recorded.body.stream === true);
      }

      throw new Error(`unexpected OpenCode Go request path: ${pathname}`);
    };

    const router = createRouter({
      providers: [
        opencodeGo({
          apiKey: "test-key",
          session: "oc-sess",
          defaultModel: "claude-sonnet-5-5",
          models: [
            { id: "claude-sonnet-5-5", protocol: "anthropic-messages" },
            { id: "deepseek-v4.1-flash", protocol: "openai-chat" },
          ],
          fetch: fetchImpl,
        }),
      ],
    });

    // Call 1 (Anthropic protocol): learns block-level fallback in 2 HTTP requests.
    const claudeFirst = await router.complete({
      model: "claude-sonnet-5-5",
      messages: [
        { role: "system", content: "Be concise." },
        { role: "user", content: "Hi Claude" },
      ],
    });
    expect(claudeFirst.text).toBe("Hello");
    expect(anthropicRequests).toHaveLength(2);
    expect(anthropicRejections).toBe(1);
    expect(wireRequestAt(anthropicRequests, 0).headers["x-opencode-session"]).toBe("oc-sess");
    expect(wireRequestAt(anthropicRequests, 1).body.cache_control).toBeUndefined();

    // Call 2 (OpenAI protocol): learns retention fallback in 2 HTTP requests.
    const deepseekFirst = await router.complete({
      model: "deepseek-v4.1-flash",
      messages: [{ role: "user", content: "Hi DeepSeek" }],
      promptCache: { mode: "auto", key: "oc-cache-key", retention: "extended" },
    });
    expect(deepseekFirst.text).toBe("Hello");
    expect(openaiRequests).toHaveLength(2);
    expect(openaiRejections).toBe(1);
    expect(wireRequestAt(openaiRequests, 0).headers["x-opencode-session"]).toBe("oc-sess");
    expect(wireRequestAt(openaiRequests, 1).body.prompt_cache_key).toBe("oc-cache-key");
    expect(wireRequestAt(openaiRequests, 1).body.prompt_cache_retention).toBeUndefined();

    // Call 3 (Anthropic protocol, stream): reuses Anthropic memo directly (1 request, 0 new 400s).
    const claudeSecond = await collectStreamText(
      router.stream({
        model: "claude-sonnet-5-5",
        messages: [
          { role: "system", content: "Be concise." },
          { role: "user", content: "Stream Claude" },
        ],
      }),
    );
    expect(claudeSecond).toStrictEqual({ text: "Hello", finished: true });
    expect(anthropicRequests).toHaveLength(3);
    expect(anthropicRejections).toBe(1);
    expect(wireRequestAt(anthropicRequests, 2).body.cache_control).toBeUndefined();
    expect(wireRequestAt(anthropicRequests, 2).body.system).toStrictEqual([
      { type: "text", text: "Be concise.", cache_control: { type: "ephemeral" } },
    ]);

    // Call 4 (OpenAI protocol, stream): reuses OpenAI memo directly (1 request, 0 new 400s).
    const deepseekSecond = await collectStreamText(
      router.stream({
        model: "deepseek-v4.1-flash",
        messages: [{ role: "user", content: "Stream DeepSeek" }],
        promptCache: { mode: "auto", key: "oc-cache-key", retention: "extended" },
      }),
    );
    expect(deepseekSecond).toStrictEqual({ text: "Hello", finished: true });
    expect(openaiRequests).toHaveLength(3);
    expect(openaiRejections).toBe(1);
    expect(wireRequestAt(openaiRequests, 2).body.prompt_cache_key).toBe("oc-cache-key");
    expect(wireRequestAt(openaiRequests, 2).body.prompt_cache_retention).toBeUndefined();
  });

  it("isolates CapabilityMemo state across independent createRouter() instances", async () => {
    const stubA = createAnthropicCacheStub({ rejectTopLevel: true });
    const stubB = createAnthropicCacheStub({ rejectTopLevel: false });

    const routerA = createRouter({
      providers: [
        anthropic({
          apiKey: "test-key",
          defaultModel: "claude-sonnet-5-5",
          fetch: stubA.fetch,
        }),
      ],
    });
    const routerB = createRouter({
      providers: [
        anthropic({
          apiKey: "test-key",
          defaultModel: "claude-sonnet-5-5",
          fetch: stubB.fetch,
        }),
      ],
    });

    const messages = [
      { role: "system" as const, content: "You are helpful." },
      { role: "user" as const, content: "Hello" },
    ];

    // Router A downgrades to block-level and remembers it on its next call.
    await routerA.complete({ messages });
    await routerA.complete({ messages });
    expect(stubA.requests).toHaveLength(3);
    expect(stubA.getRejections()).toBe(1);
    expect(wireRequestAt(stubA.requests, 2).body.cache_control).toBeUndefined();

    // Router B starts fresh with top-level cache_control and does not inherit Router A's memo.
    const resultB = await routerB.complete({ messages });
    expect(resultB.text).toBe("Hello");
    expect(stubB.requests).toHaveLength(1);
    expect(stubB.getRejections()).toBe(0);
    expect(wireRequestAt(stubB.requests, 0).body.cache_control).toStrictEqual({
      type: "ephemeral",
    });
  });
});

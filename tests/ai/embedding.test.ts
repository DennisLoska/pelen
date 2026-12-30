import { describe, expect, it, vi } from "vitest";
import {
  KNOWN_EMBEDDING_MODELS,
  anthropic,
  createRouter,
  custom,
  gemini,
  lmstudio,
  openai,
  openaiCompatible,
  opencodeGo,
  pelen,
} from "../../src/ai/index.js";
import type {
  EmbeddingConfig,
  EmbeddingRequest,
  ProviderConfig,
  Router,
  TextEmbedder,
  Transport,
} from "../../src/ai/types.js";
import {
  createTestRouter,
  fail,
  inspectableCooldownStore,
  recordingUsageLedger,
  reply,
  scriptedProvider,
} from "../../src/testing/index.js";
import { createRecordingFetch, type SyntheticResponse } from "./helpers/fetch.js";

const QWEN = "text-embedding-qwen3-embedding-8b";
const embed = (router: TextEmbedder, request: Partial<EmbeddingRequest> = {}) =>
  router.embed({ input: "hello", ...request });

function openaiVectors(vectors: readonly (readonly number[])[], tokens = 3): SyntheticResponse {
  return {
    json: {
      object: "list",
      data: vectors.map((embedding, index) => ({ object: "embedding", index, embedding })),
      usage: { prompt_tokens: tokens, total_tokens: tokens },
    },
  };
}

const chatReply: SyntheticResponse = {
  json: { id: "c", object: "chat.completion", choices: [{ index: 0, message: { role: "assistant", content: "hi" }, finish_reason: "stop" }] },
};
const ask = { messages: [{ role: "user" as const, content: "hi" }] };

describe("embed() with OpenAI and compatible servers", () => {
  it("posts floats to /embeddings, restores input order and reports usage", async () => {
    const http = createRecordingFetch([
      {
        json: {
          data: [{ index: 1, embedding: [0, 1] }, { index: 0, embedding: [1, 0] }],
          usage: { prompt_tokens: 7, total_tokens: 7 },
        },
      },
    ]);
    const usage = recordingUsageLedger();
    const router = createRouter({
      providers: [openai({ defaultModel: "gpt-6-luna", apiKey: "sk-test", fetch: http.fetch })],
      usage,
    });

    const result = await router.embed({ input: ["first", "second"], attribution: { scope: "index" } });

    expect(result).toEqual({
      embeddings: [[1, 0], [0, 1]],
      route: { provider: "openai", model: "text-embedding-3-small" },
      dimensions: 2,
      space: "text-embedding-3-small",
      usage: { inputTokens: 7, outputTokens: 0, totalTokens: 7 },
    });
    expect(http.requests).toHaveLength(1);
    expect(http.requests[0]).toMatchObject({
      url: "https://api.openai.com/v1/embeddings",
      body: { model: "text-embedding-3-small", input: ["first", "second"], encoding_format: "float" },
    });
    expect(http.requests[0]?.body).not.toHaveProperty("dimensions");
    expect(usage.records[0]).toMatchObject({
      model: "text-embedding-3-small",
      inputTokens: 7,
      outputTokens: 0,
      pricingKnown: true,
      tokensReported: true,
      attribution: { scope: "index" },
    });
    expect(usage.records[0]?.estimatedCostUsd).toBeCloseTo((7 * 0.02) / 1_000_000);
  });

  it("sends dimensions and makes them part of the Embedding Space", async () => {
    const http = createRecordingFetch([openaiVectors([[1, 2]]), openaiVectors([[1, 2, 3]])]);
    const router = createRouter({
      providers: [openai({ defaultModel: "gpt-6-luna", apiKey: "sk-test", fetch: http.fetch })],
    });

    await expect(embed(router, { dimensions: 2 })).resolves.toMatchObject({
      dimensions: 2,
      space: "text-embedding-3-small@2",
    });
    expect(http.requests[0]?.body).toMatchObject({ dimensions: 2 });
    // A server that ignores the parameter would mix lengths in one index.
    await expect(embed(router, { dimensions: 2 })).rejects.toMatchObject({ code: "invalid_output" });
  });

  it("splits long lists into batches of 2048 and keeps input order", async () => {
    const input = Array.from({ length: 2_050 }, (_, index) => `text ${index}`);
    const http = createRecordingFetch([
      openaiVectors(input.slice(0, 2_048).map((_, index) => [index]), 2_048),
      openaiVectors([[2_048], [2_049]], 2),
    ]);
    const router = createRouter({
      providers: [openai({ defaultModel: "gpt-6-luna", apiKey: "sk-test", fetch: http.fetch })],
    });
    const result = await router.embed({ input });
    expect(http.requests.map((request) => (request.body as { input: string[] }).input.length)).toEqual([2_048, 2]);
    expect(result.embeddings.map(([value]) => value)).toEqual(input.map((_, index) => index));
    expect(result.usage).toEqual({ inputTokens: 2_050, outputTokens: 0, totalTokens: 2_050 });
  });

  it("records the tokens of a billed reply it rejects", async () => {
    const http = createRecordingFetch([openaiVectors([[1, 2, 3]], 9), openaiVectors([], 4)]);
    const usage = recordingUsageLedger();
    const router = createRouter({
      providers: [openai({ defaultModel: "gpt-6-luna", apiKey: "sk-test", fetch: http.fetch })],
      usage,
    });
    await expect(embed(router, { dimensions: 2 })).rejects.toMatchObject({ code: "invalid_output" });
    await expect(embed(router)).rejects.toMatchObject({ code: "invalid_output" });
    expect(usage.records.map((record) => record.inputTokens)).toEqual([9, 4]);
  });

  it("does not report token counts that cannot be real", async () => {
    const http = createRecordingFetch([
      { json: { data: [{ index: 0, embedding: [1] }], usage: { prompt_tokens: -5, total_tokens: 1.5 } } },
    ]);
    const router = createRouter({
      providers: [openai({ defaultModel: "gpt-6-luna", apiKey: "sk-test", fetch: http.fetch })],
    });
    expect(await embed(router)).not.toHaveProperty("usage");
  });

  it("reports a 200 reply that is not JSON as invalid_output", async () => {
    const router = createRouter({
      providers: [openai({
        defaultModel: "gpt-6-luna",
        apiKey: "sk-test",
        fetch: () => Promise.resolve(new Response("{oops", { headers: { "content-type": "application/json" } })),
      })],
    });
    await expect(embed(router)).rejects.toMatchObject({ code: "invalid_output" });
  });

  it.each([
    ["LM Studio without a loaded model", 400, { error: "No models loaded. Please load a model in the developer page or use the 'lms load' command." }],
    ["a named model that is not loaded", 404, { error: { message: `Model "${QWEN}" is not loaded` } }],
    ["a model that fails to load", 500, { error: { message: `Failed to load model "${QWEN}"` } }],
  ])("maps %s to provider_unavailable with a load hint", async (_name, status, json) => {
    const http = createRecordingFetch([{ status, json }]);
    const router = createRouter({
      providers: [lmstudio({ defaultModel: "qwen4-35b-a3b", fetch: http.fetch })],
      embedding: { routes: [{ provider: "lmstudio", model: QWEN }] },
    });

    const error = await embed(router).catch((caught: unknown) => caught);
    expect(error).toMatchObject({
      code: "routes_exhausted",
      hint: expect.stringContaining("Load the model"),
      attempts: [{ outcome: "failed", code: "provider_unavailable" }],
    });
  });

  it("keeps other client errors of compatible servers as invalid_request", async () => {
    const http = createRecordingFetch([{ status: 400, json: { error: { message: "input is too long" } } }]);
    const router = createRouter({
      providers: [openaiCompatible({ id: "vllm", baseURL: "http://localhost:8000/v1", defaultModel: "chat", fetch: http.fetch })],
      embedding: { routes: [{ provider: "vllm", model: "bge-m3" }] },
    });
    await expect(embed(router)).rejects.toMatchObject({ code: "invalid_request", status: 400 });
  });

  it.each([
    ["a missing vector", { data: [] }],
    ["a repeated index", { data: [{ index: 0, embedding: [1] }, { index: 0, embedding: [2] }] }],
    ["an index out of range", { data: [{ index: 5, embedding: [1] }, { index: 0, embedding: [2] }] }],
    ["vectors of different length", { data: [{ index: 0, embedding: [1] }, { index: 1, embedding: [1, 2] }] }],
    ["a base64 string", { data: [{ index: 0, embedding: "AAAA" }, { index: 1, embedding: "AAAA" }] }],
    ["a non-number", { data: [{ index: 0, embedding: [null] }, { index: 1, embedding: [1] }] }],
  ])("rejects %s as invalid_output", async (_name, json) => {
    const http = createRecordingFetch([{ json }]);
    const router = createRouter({
      providers: [openai({ defaultModel: "gpt-6-luna", apiKey: "sk-test", fetch: http.fetch })],
    });
    await expect(router.embed({ input: ["a", "b"] })).rejects.toMatchObject({ code: "invalid_output" });
  });
});

describe("embed() with Google Gemini", () => {
  const router = (responses: SyntheticResponse[], config?: EmbeddingConfig) => {
    const http = createRecordingFetch(responses);
    return {
      http,
      router: createRouter({
        providers: [gemini({ defaultModel: "gemini-4-hydrogen", apiKey: "AIza-test", fetch: http.fetch })],
        ...(config !== undefined ? { embedding: config } : {}),
      }),
    };
  };

  it("uses batchEmbedContents with one request per text", async () => {
    const t = router([{ json: { embeddings: [{ values: [1, 0] }, { values: [0, 1] }], usageMetadata: { promptTokenCount: 5 } } }]);

    const result = await t.router.embed({ input: ["a", "b"], dimensions: 2 });

    expect(result).toEqual({
      embeddings: [[1, 0], [0, 1]],
      route: { provider: "gemini", model: "gemini-embedding-2" },
      dimensions: 2,
      space: "gemini-embedding-2@2",
      usage: { inputTokens: 5, outputTokens: 0, totalTokens: 5 },
    });
    expect(t.http.requests[0]?.url).toBe(
      "https://generativelanguage.googleapis.com/v1beta/models/gemini-embedding-2:batchEmbedContents",
    );
    expect(t.http.requests[0]?.headers["x-goog-api-key"]).toBe("AIza-test");
    expect(t.http.requests[0]?.body).toEqual({
      requests: ["a", "b"].map((text) => ({
        model: "models/gemini-embedding-2",
        content: { parts: [{ text }] },
        outputDimensionality: 2,
      })),
    });
  });

  it("splits more than 100 texts into sequential batches and adds up tokens", async () => {
    const page = (count: number, start = 0): SyntheticResponse => ({
      json: {
        embeddings: Array.from({ length: count }, (_, index) => ({ values: [start + index] })),
        usageMetadata: { promptTokenCount: count },
      },
    });
    const t = router([page(100), page(30, 100)]);
    const result = await t.router.embed({ input: Array.from({ length: 130 }, (_, index) => `text ${index}`) });
    expect(result.embeddings.map(([value]) => value)).toEqual(Array.from({ length: 130 }, (_, index) => index));
    expect(result.usage?.inputTokens).toBe(130);
    const texts = t.http.requests.map((request) =>
      (request.body as { requests: { content: { parts: { text: string }[] } }[] }).requests
        .map((entry) => entry.content.parts[0]?.text));
    expect(texts.map((batch) => [batch.length, batch[0], batch.at(-1)])).toEqual([
      [100, "text 0", "text 99"],
      [30, "text 100", "text 129"],
    ]);
  });

  it.each([
    ["negative", -5],
    ["fractional", 1.5],
  ])("does not report a %s token count", async (_name, promptTokenCount) => {
    const t = router([{ json: { embeddings: [{ values: [1] }], usageMetadata: { promptTokenCount } } }]);
    expect(await embed(t.router)).not.toHaveProperty("usage");
  });

  it("does not report a token sum that misses a batch", async () => {
    const values = (count: number) => Array.from({ length: count }, () => ({ values: [1] }));
    const t = router([
      { json: { embeddings: values(100) } },
      { json: { embeddings: values(30), usageMetadata: { promptTokenCount: 30 } } },
    ]);
    expect(await t.router.embed({ input: Array.from({ length: 130 }, () => "text") })).not.toHaveProperty("usage");
  });

  it("rejects a pinned invalid Gemini ID before any Attempt", async () => {
    const http = createRecordingFetch([]);
    const router = createRouter({
      providers: [gemini({ defaultModel: "gemini-4-hydrogen", fetch: http.fetch })],
      env: {},
    });
    await expect(embed(router, { provider: "gemini", model: "models/../../etc" }))
      .rejects.toMatchObject({ code: "invalid_request" });
    expect(http.requests).toHaveLength(0);
  });

  it("rejects model IDs that are not valid in a Gemini path", () => {
    const providers = [gemini({ defaultModel: "gemini-4-hydrogen", apiKey: "AIza-test" })];
    for (const model of ["models/../../etc", "models/", "foo?bar=1"]) {
      const route = { provider: "gemini", model };
      expect(() => createRouter({ providers, embedding: { routes: [route] } }))
        .toThrow(expect.objectContaining({ code: "configuration" }));
      expect(() => createRouter({ providers, image: { models: [{ provider: "gemini", id: model, label: "X" }] } }))
        .toThrow(expect.objectContaining({ code: "configuration" }));
      const settings = createRouter({ providers }).capabilitySettings!;
      for (const capability of [settings.embedding, settings.image]) {
        expect(() => capability.validateRoutes([route])).toThrow(expect.objectContaining({ code: "invalid_request" }));
      }
    }
  });

  it("records the tokens of batches that finished before a failure", async () => {
    const http = createRecordingFetch([
      { json: { embeddings: Array.from({ length: 100 }, () => ({ values: [1] })), usageMetadata: { promptTokenCount: 100 } } },
      { status: 429, json: { error: { code: 429, status: "RESOURCE_EXHAUSTED" } } },
    ]);
    const usage = recordingUsageLedger();
    const router = createRouter({
      providers: [gemini({ defaultModel: "gemini-4-hydrogen", apiKey: "AIza-test", fetch: http.fetch })],
      usage,
    });
    await expect(router.embed({ input: Array.from({ length: 130 }, () => "text") })).rejects.toMatchObject({
      code: "routes_exhausted",
    });
    expect(usage.records.map((record) => record.inputTokens)).toEqual([100]);
  });

  it("cools down and settles on time although the usage ledger never answers", async () => {
    const http = createRecordingFetch([
      { json: { embeddings: Array.from({ length: 100 }, () => ({ values: [1] })), usageMetadata: { promptTokenCount: 100 } } },
      { status: 429, json: { error: { code: 429, status: "RESOURCE_EXHAUSTED" } } },
    ]);
    const cooldowns = inspectableCooldownStore();
    const record = vi.fn(() => new Promise<void>(() => undefined));
    const router = createRouter({
      providers: [gemini({ defaultModel: "gemini-4-hydrogen", apiKey: "AIza-test", fetch: http.fetch })],
      cooldowns,
      usage: { ...recordingUsageLedger(), record },
    });
    await expect(router.embed({ input: Array.from({ length: 130 }, () => "text"), timeoutMs: 200 }))
      .rejects.toBeInstanceOf(Error);
    expect(record).toHaveBeenCalledOnce();
    expect(await cooldowns.list()).toMatchObject([{ key: "gemini:embedding", reason: "rate_limited" }]);
  });

  it("classifies quota errors and treats models/<id> as the same Embedding Space", async () => {
    const limited = router([{ status: 429, json: { error: { code: 429, status: "RESOURCE_EXHAUSTED" } } }]);
    await expect(embed(limited.router)).rejects.toMatchObject({
      code: "routes_exhausted",
      attempts: [{ code: "rate_limited" }],
    });

    const prefixed = router([{ json: { embeddings: [{ values: [1] }] } }], {
      routes: [{ provider: "gemini", model: "models/gemini-embedding-001" }],
    });
    const result = await embed(prefixed.router);
    expect(result.space).toBe("gemini-embedding-001");
    expect(result).not.toHaveProperty("usage");
  });
});

describe("embedding ladder selection", () => {
  const key = { apiKey: "sk-test" };

  it("derives one step from the first registered provider with a known embedding model", async () => {
    const router = pelen()
      .use(anthropic({ defaultModel: "claude-sonnet-5-5", ...key }))
      .use(lmstudio({ defaultModel: "qwen4-35b-a3b" }))
      .use(gemini({ defaultModel: "gemini-4-hydrogen", ...key }))
      .use(openai({ defaultModel: "gpt-6-luna", ...key }))
      .build();
    const offline = vi.spyOn(globalThis, "fetch").mockRejectedValue(new TypeError("fetch failed"));
    try {
      const status = await router.capabilitySettings!.embedding.status();
      expect(status.routes).toEqual([{ provider: "gemini", model: "gemini-embedding-2" }]);
    } finally {
      offline.mockRestore();
    }
  });

  it("prefers a configured model over the known model of an earlier provider", async () => {
    const cloud = createRecordingFetch([]);
    const local = createRecordingFetch([openaiVectors([[1]]), openaiVectors([[1]])]);
    const build = (models: EmbeddingConfig["models"]) =>
      createRouter({
        providers: [
          openai({ defaultModel: "gpt-6-luna", ...key, fetch: cloud.fetch }),
          lmstudio({ defaultModel: "local-chat-model", fetch: local.fetch }),
        ],
        embedding: { models },
      });
    const first = { provider: "lmstudio", id: "local-a", label: "A" };
    const second = { provider: "lmstudio", id: "local-b", label: "B", default: true };

    expect((await embed(build([first]))).route).toEqual({ provider: "lmstudio", model: "local-a" });
    expect((await embed(build([first, second]))).route).toEqual({ provider: "lmstudio", model: "local-b" });
    expect(cloud.requests).toHaveLength(0);
  });

  it("takes the first default in config order", async () => {
    const host = (id: string) => openaiCompatible({ id, baseURL: "http://localhost:8000/v1", defaultModel: "chat" });
    const router = createRouter({
      providers: [host("a"), host("b")],
      embedding: {
        models: [
          { provider: "a", id: "a1", label: "A1" },
          { provider: "b", id: "b1", label: "B1", default: true },
          { provider: "a", id: "a2", label: "A2", default: true },
        ],
      },
    });
    const offline = vi.spyOn(globalThis, "fetch").mockRejectedValue(new TypeError("fetch failed"));
    try {
      expect((await router.capabilitySettings!.embedding.status()).routes).toEqual([{ provider: "b", model: "b1" }]);
    } finally {
      offline.mockRestore();
    }
  });

  it("rejects steps that declare different vector lengths for one space", () => {
    const provider = (id: string) =>
      openaiCompatible({ id, baseURL: "http://localhost:8000/v1", defaultModel: "chat" });
    expect(() => createRouter({
      providers: [provider("a"), provider("b")],
      embedding: {
        routes: [{ provider: "a", model: "m" }, { provider: "b", model: "m" }],
        models: [
          { provider: "a", id: "m", label: "A", dimensions: 3 },
          { provider: "b", id: "m", label: "B", dimensions: 2 },
        ],
      },
    })).toThrow(expect.objectContaining({ code: "configuration", hint: expect.stringContaining("dimensions") }));
  });

  it("never sends a chat defaultModel to an embeddings API", async () => {
    const transport: Transport = {
      complete: vi.fn(),
      stream: vi.fn(),
      embed: vi.fn(async () => ({ embeddings: [[1]] })),
    };
    const http = createRecordingFetch([]);
    const router = createRouter({
      providers: [
        lmstudio({ defaultModel: "qwen4-35b-a3b", fetch: http.fetch }),
        custom({ id: "mine", defaultModel: "chat-model", transport }),
      ],
    });
    await expect(embed(router)).rejects.toMatchObject({ code: "unsupported_capability" });
    await expect(embed(router, { provider: "mine" })).rejects.toMatchObject({ code: "route_unresolved" });
    await expect(embed(router, { provider: "lmstudio" })).rejects.toMatchObject({ code: "route_unresolved" });
    expect(transport.embed).not.toHaveBeenCalled();
    expect(http.requests).toHaveLength(0);

    await expect(embed(router, { model: "mine/embedder" })).resolves.toMatchObject({
      route: { provider: "mine", model: "embedder" },
      space: "embedder",
    });
  });

  it.each([
    ["anthropic", anthropic({ defaultModel: "claude-sonnet-5-5", ...key })],
    ["custom without embed", custom({ id: "plain", defaultModel: "m", transport: { complete: vi.fn(), stream: vi.fn() } })],
  ] as [string, ProviderConfig][])("rejects %s with unsupported_capability", async (_name, provider) => {
    const id = provider.id ?? provider.kind;
    const router = createRouter({ providers: [provider] });
    await expect(embed(router, { provider: id })).rejects.toMatchObject({ code: "unsupported_capability" });
    await expect(embed(router, { provider: id, model: "x" })).rejects.toMatchObject({ code: "unsupported_capability" });
    expect(() => createRouter({ providers: [provider], embedding: { routes: [{ provider: id, model: "x" }] } }))
      .toThrow(expect.objectContaining({ code: "configuration" }));
  });

  it("routes opencode-go embeddings via its OpenAI-compatible base URL and headers, even with strictProtocols", async () => {
    const http = createRecordingFetch([
      {
        json: {
          object: "list",
          data: [{ object: "embedding", index: 0, embedding: [0.25, 0.75] }],
          usage: { prompt_tokens: 4, total_tokens: 4 },
        },
      },
    ]);
    const router = createRouter({
      providers: [
        opencodeGo({
          defaultModel: "glm-5.4",
          apiKey: "oc-key",
          session: "sess-embed-1",
          strictProtocols: true,
          protocols: { "glm-5.4": "openai-chat" },
          fetch: http.fetch,
        }),
      ],
    });

    const result = await embed(router, { input: "hello" });
    expect(result).toMatchObject({
      route: { provider: "opencode-go", model: "qwen3-embedding-8b" },
      embeddings: [[0.25, 0.75]],
      dimensions: 2,
      space: "qwen3-embedding-8b",
      usage: { inputTokens: 4, outputTokens: 0, totalTokens: 4 },
    });
    expect(http.requests).toHaveLength(1);
    expect(http.requests[0]?.url).toBe("https://opencode.ai/inference/go/openai/v1/embeddings");
    expect(http.requests[0]?.headers["authorization"]).toBe("Bearer oc-key");
    expect(http.requests[0]?.headers["x-opencode-session"]).toBe("sess-embed-1");
    expect(http.requests[0]?.headers["user-agent"]).toMatch(/^Pelen\//);
    expect(http.requests[0]?.body).toMatchObject({
      model: "qwen3-embedding-8b",
      input: ["hello"],
      encoding_format: "float",
    });
  });

  it("resolves bare providers, pins and unambiguous model IDs", async () => {
    const t = createTestRouter({
      providers: [
        scriptedProvider("a", [reply.embedding([1]), reply.embedding([1])]),
        scriptedProvider("b", [reply.embedding([2]), reply.embedding([2])]),
      ],
      embedding: {
        models: [
          { provider: "a", id: "m-a", label: "A", space: "shared" },
          { provider: "b", id: "m-b", label: "B", space: "shared", default: true },
          { provider: "b", id: "other", label: "Other" },
        ],
        routes: ["a", "b"],
      },
    });
    expect((await embed(t.router)).route).toEqual({ provider: "a", model: "m-a" });
    expect((await embed(t.router, { provider: "b" })).route).toEqual({ provider: "b", model: "m-b" });
    expect((await embed(t.router, { model: "other" })).space).toBe("other");
    expect((await embed(t.router, { provider: "a", model: "a/m-a" })).route.model).toBe("m-a");
    await expect(embed(t.router, { model: "nope" })).rejects.toMatchObject({ code: "route_unresolved" });
    await expect(embed(t.router, { provider: "nope" })).rejects.toMatchObject({ code: "route_unresolved" });
    t.verify();
  });

  it.each([
    ["empty string", { input: "" }],
    ["empty list", { input: [] }],
    ["blank entry", { input: ["a", ""] }],
    ["non-string", { input: [1] }],
    ["zero dimensions", { dimensions: 0 }],
    ["fractional dimensions", { dimensions: 1.5 }],
    ["empty routes", { routes: [] }],
    ["repeated routes", { routes: [{ provider: "a", model: "m" }, { provider: "a", model: "m" }] }],
  ])("rejects %s as invalid_request before any call", async (_name, request) => {
    const t = createTestRouter({
      providers: [scriptedProvider("a")],
      embedding: { routes: [{ provider: "a", model: "m" }] },
    });
    await expect(embed(t.router, request as Partial<EmbeddingRequest>)).rejects.toMatchObject({ code: "invalid_request" });
    expect(t.provider("a").calls).toHaveLength(0);
  });
});

describe("Embedding Space invariant", () => {
  const providers = () => [
    openai({ defaultModel: "gpt-6-luna", apiKey: "sk-test" }),
    gemini({ defaultModel: "gemini-4-hydrogen", apiKey: "AIza-test" }),
    lmstudio({ defaultModel: "qwen4-35b-a3b" }),
    openaiCompatible({ id: "cloud", baseURL: "https://example.com/v1", defaultModel: "chat" }),
  ];

  it("rejects mixed spaces at build time", () => {
    for (const routes of [
      ["openai", "gemini"],
      [{ provider: "openai", model: "text-embedding-3-small" }, { provider: "openai", model: "text-embedding-3-large" }],
    ] satisfies EmbeddingConfig["routes"][]) {
      expect(() => createRouter({ providers: providers(), embedding: { routes } }))
        .toThrow(expect.objectContaining({ code: "configuration", hint: expect.stringContaining("Embedding Space") }));
    }
  });

  it("rejects mixed spaces per request and when a ladder is saved", async () => {
    const router = createRouter({ providers: providers() });
    const mixed = [
      { provider: "openai", model: "text-embedding-3-small" },
      { provider: "gemini", model: "gemini-embedding-2" },
    ];
    await expect(embed(router, { routes: mixed })).rejects.toMatchObject({ code: "invalid_request" });
    expect(() => router.capabilitySettings!.embedding.validateRoutes(mixed))
      .toThrow(expect.objectContaining({ code: "invalid_request" }));
    // Images are not compared with each other, so the same rule does not apply there.
    expect(() => router.capabilitySettings!.image.validateRoutes([
      { provider: "openai", model: "gpt-image-2.6-sunburst" },
      { provider: "gemini", model: "gemini-nano-banana-3" },
    ])).not.toThrow();
  });

  it("falls back between two hosts of one declared space, including requested dimensions", async () => {
    const local = createRecordingFetch([{ status: 503, json: { error: { message: "busy" } } }]);
    const cloud = createRecordingFetch([openaiVectors([[1, 2]])]);
    const router = createRouter({
      providers: [
        lmstudio({ defaultModel: "qwen4-35b-a3b", fetch: local.fetch }),
        openaiCompatible({ id: "cloud", baseURL: "https://example.com/v1", defaultModel: "chat", fetch: cloud.fetch }),
      ],
      embedding: {
        routes: [{ provider: "lmstudio", model: QWEN }, { provider: "cloud", model: "qwen/qwen3-embedding-8b" }],
        models: [
          { provider: "lmstudio", id: QWEN, label: "Qwen3 Embedding 8B", space: "qwen3-embedding-8b" },
          { provider: "cloud", id: "qwen/qwen3-embedding-8b", label: "Qwen3 Embedding 8B", space: "qwen3-embedding-8b" },
        ],
      },
    });
    await expect(embed(router, { dimensions: 2 })).resolves.toMatchObject({
      route: { provider: "cloud" },
      space: "qwen3-embedding-8b@2",
    });
  });

  it.each([
    ["an unknown provider", { routes: ["nope"] }],
    ["a provider without a default embedding model", { routes: ["lmstudio"] }],
    ["repeated steps", { routes: ["openai", { provider: "openai", model: "text-embedding-3-small" }] }],
    ["repeated Gemini aliases", { routes: ["gemini", { provider: "gemini", model: "models/gemini-embedding-2" }] }],
    ["no steps", { routes: [] }],
    ["a malformed model", { models: [{ provider: "openai", id: "x", label: " " }] }],
    ["invalid dimensions", { models: [{ provider: "openai", id: "x", label: "X", dimensions: 0 }] }],
    ["a bad timeout", { timeoutMs: 0 }],
  ] as [string, EmbeddingConfig][])("rejects a config with %s", (_name, embedding) => {
    expect(() => createRouter({ providers: providers(), embedding }))
      .toThrow(expect.objectContaining({ code: "configuration" }));
  });

  it("ships frozen seeds with one default per provider", () => {
    for (const models of Object.values(KNOWN_EMBEDDING_MODELS)) {
      expect(Object.isFrozen(models)).toBe(true);
      expect(models.filter((model: { default?: boolean }) => model.default)).toHaveLength(1);
    }
  });
});

describe("cooldown isolation between chat and embeddings", () => {
  const limited: SyntheticResponse = { status: 429, json: { error: { message: "slow down" } }, headers: { "retry-after": "30" } };
  const build = (responses: SyntheticResponse[], quotaScope?: () => string) => {
    const http = createRecordingFetch(responses);
    const cooldowns = inspectableCooldownStore();
    const router = createRouter({
      providers: [openai({
        defaultModel: "gpt-6-luna",
        apiKey: "sk-test",
        fetch: http.fetch,
        ...(quotaScope !== undefined ? { quotaScope } : {}),
      })],
      cooldowns,
    });
    return { router, cooldowns, http };
  };

  it("keeps embeddings available after a chat 429", async () => {
    const t = build([limited, openaiVectors([[1]])]);
    await expect(t.router.complete(ask)).rejects.toMatchObject({ code: "routes_exhausted" });
    await expect(embed(t.router)).resolves.toMatchObject({ dimensions: 1 });
    const status = await t.router.capabilitySettings!.embedding.status();
    expect(status.providers[0]?.state).toBe("ready");
  });

  it("keeps chat available after an embedding 429 and hides it from chat status", async () => {
    const t = build([limited, chatReply]);
    await expect(embed(t.router)).rejects.toMatchObject({ code: "routes_exhausted" });
    expect((await t.cooldowns.list()).map((entry) => entry.key)).toEqual(["openai:embedding"]);
    expect((await t.router.status()).providers[0]?.cooldowns).toEqual([]);
    await expect(t.router.complete(ask)).resolves.toMatchObject({ text: "hi" });
    await expect(embed(t.router)).rejects.toMatchObject({ attempts: [{ outcome: "skipped", reason: "cooldown" }] });
  });

  it("enforces budgets before calling the provider", async () => {
    const http = createRecordingFetch([]);
    const router = createRouter({
      providers: [openai({ defaultModel: "gpt-6-luna", apiKey: "sk-test", fetch: http.fetch })],
      budget: { mode: "enforce", providerCapsUsd: { openai: 0 } },
    });
    await expect(embed(router)).rejects.toMatchObject({
      code: "routes_exhausted",
      attempts: [{ outcome: "skipped", reason: "budget" }],
    });
    expect(http.requests).toHaveLength(0);
  });

  it("rejects a sparse vector from a custom Transport", async () => {
    const sparse = Object.assign(new Array<number>(3), { 0: 1 });
    const transport = { embed: () => Promise.resolve({ embeddings: [sparse] }) } as unknown as Transport;
    const router = createRouter({
      providers: [custom({ id: "house", defaultModel: "chat", transport })],
      embedding: { routes: [{ provider: "house", model: "vectors" }] },
    });
    await expect(embed(router)).rejects.toMatchObject({ code: "invalid_output" });
  });

  it("lets an explicit quotaScope join both capabilities", async () => {
    const t = build([limited], () => "shared");
    await expect(t.router.complete(ask)).rejects.toMatchObject({ code: "routes_exhausted" });
    await expect(embed(t.router)).rejects.toMatchObject({ attempts: [{ outcome: "skipped", reason: "cooldown" }] });
    expect((await t.router.status()).providers[0]?.cooldowns).toHaveLength(1);
    expect(t.http.requests).toHaveLength(1);
  });
});

describe("embed() run control", () => {
  it("retries, honours the embedding timeout and reports aborts", async () => {
    const retried = createTestRouter({
      providers: [scriptedProvider("a", [fail.timeout(), reply.embedding([1])])],
      policy: { retry: { maxRetries: 1, baseDelayMs: 10, maxDelayMs: 10 } },
      embedding: { routes: [{ provider: "a", model: "m" }] },
    });
    await expect(embed(retried.router)).resolves.toMatchObject({ dimensions: 1 });

    const slow = createTestRouter({
      providers: [scriptedProvider("a", [fail.hang(), fail.hang()])],
      embedding: { routes: [{ provider: "a", model: "m" }], timeoutMs: 20 },
    });
    await expect(embed(slow.router)).rejects.toMatchObject({ code: "timeout" });
    const controller = new AbortController();
    const pending = embed(slow.router, { signal: controller.signal, timeoutMs: 5_000 });
    setTimeout(() => controller.abort(), 5);
    await expect(pending).rejects.toMatchObject({ code: "aborted" });
  });

  it("strips reserved headers and reports a missing pinned credential", async () => {
    const http = createRecordingFetch([openaiVectors([[1]])]);
    const router = createRouter({
      providers: [openai({ defaultModel: "gpt-6-luna", apiKey: "sk-test", fetch: http.fetch })],
    });
    await embed(router, { headers: { "x-trace": "1", authorization: "Bearer stolen" } });
    expect(http.requests[0]?.headers).toMatchObject({ "x-trace": "1", authorization: "Bearer sk-test" });

    const keyless = createRouter({ providers: [openai({ defaultModel: "gpt-6-luna" })], env: {} });
    await expect(embed(keyless, { provider: "openai" })).rejects.toMatchObject({ code: "auth" });
    await expect(embed(keyless)).rejects.toMatchObject({ code: "routes_exhausted" });
  });

  it("keeps embed optional on the plain Router type", () => {
    const fake: Router = {
      complete: vi.fn(),
      stream: vi.fn(),
      completeObject: vi.fn(),
      transcribe: vi.fn(),
      listModels: vi.fn(),
      status: vi.fn(),
    };
    expect(fake).not.toHaveProperty("embed");
  });
});

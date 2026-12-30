import { describe, expect, it } from "vitest";
import { classifyDiscoveredModel, type DiscoveredModelMetadata } from "../../src/ai/discovery-metadata.js";
import {
  KNOWN_IMAGE_MODELS,
  anthropic,
  createRouter,
  gemini,
  lmstudio,
  openai,
  openaiCompatible,
  opencodeGo,
} from "../../src/ai/index.js";
import { testClock } from "../../src/testing/index.js";
import { createRecordingFetch, type SyntheticResponse } from "./helpers/fetch.js";

const QWEN = "text-embedding-qwen3-embedding-8b";
const CHAT = "qwen4-35b-a3b";

const page = (...models: (string | Record<string, unknown>)[]): SyntheticResponse => ({
  json: { object: "list", data: models.map((model) => (typeof model === "string" ? { id: model, object: "model" } : model)) },
});

/** Shaped like a real LM Studio `/api/v1/models` answer. */
const native: SyntheticResponse = {
  json: {
    models: [
      { type: "llm", key: CHAT, display_name: "Qwen4 35B A3B", loaded_instances: [{ id: CHAT, config: {} }] },
      { type: "embedding", key: QWEN, display_name: "Qwen3 Embedding 8B", loaded_instances: [] },
      { type: "embedding", key: "nomic", display_name: "Nomic", loaded_instances: [{ id: "my-embedder", config: {} }] },
      { type: "llm", key: "e5-chat", display_name: "E5 Chat", loaded_instances: [] },
      { type: "embedding", key: 7 },
      null,
    ],
  },
};

/** Answers the two parallel LM Studio listings by path instead of by arrival order. */
function lmStudioFetch(compatible: SyntheticResponse, nativeListing: SyntheticResponse) {
  const http = createRecordingFetch([compatible]);
  const nativeHttp = createRecordingFetch([nativeListing]);
  const fetchImpl: typeof fetch = (input, init) =>
    (String(input).endsWith("/api/v1/models") ? nativeHttp : http).fetch(input, init);
  return { fetch: fetchImpl, http, nativeHttp };
}

describe("LM Studio native discovery", () => {
  const build = (compatible: SyntheticResponse, nativeListing: SyntheticResponse, embedding = true) => {
    const http = lmStudioFetch(compatible, nativeListing);
    const router = createRouter({
      providers: [lmstudio({ defaultModel: CHAT, fetch: http.fetch })],
      ...(embedding ? { embedding: { routes: [{ provider: "lmstudio", model: QWEN }] } } : {}),
    });
    return { http, router, settings: router.capabilitySettings! };
  };

  it("finds embedding models that are downloaded but not loaded, with one /v1/models probe", async () => {
    const t = build(page(CHAT, "my-embedder", "e5-chat"), native, false);

    const embeddings = await t.settings.embedding.listProviderModels("lmstudio");
    const chat = await t.router.modelSettings!.listProviderModels("lmstudio");
    await t.settings.image.listProviderModels("lmstudio");
    await t.settings.transcription.listProviderModels("lmstudio");

    expect(embeddings.models.map(({ id, label, loaded, source }) => ({ id, label, loaded, source }))).toEqual([
      { id: QWEN, label: "Qwen3 Embedding 8B", loaded: false, source: "live" },
      { id: "nomic", label: "Nomic", loaded: true, source: "live" },
      { id: "my-embedder", label: "Nomic", loaded: true, source: "live" },
    ]);
    expect(embeddings.models[0]?.space).toBe(QWEN);
    // The native listing feeds the embedding bucket only.
    expect(chat.models.map((model) => model.id)).toEqual([CHAT, "my-embedder", "e5-chat"]);
    expect(t.http.http.requests).toHaveLength(1);
    expect(t.http.nativeHttp.requests).toHaveLength(1);
  });

  it.each([
    ["404", { text: "Not found", status: 404 }],
    ["a network failure", { networkError: "fetch failed" }],
    ["malformed JSON", { text: "<html>" }],
    ["an unexpected shape", { json: { data: [] } }],
  ] as [string, SyntheticResponse][])("silently falls back to /v1/models on %s", async (_name, response) => {
    const t = build(page(CHAT, "text-embedding-nomic"), response, false);
    const result = await t.settings.embedding.listProviderModels("lmstudio");
    expect(result.issues).toEqual([]);
    expect(result.models.map((model) => model.id)).toEqual(["text-embedding-nomic"]);
    expect(result.models[0]).not.toHaveProperty("loaded");
  });

  it("queries the native API only for providers that opt in, below any path prefix", async () => {
    const plain = createRecordingFetch([page("a")]);
    await createRouter({
      providers: [openaiCompatible({ id: "vllm", baseURL: "http://localhost:8000/v1", defaultModel: "a", fetch: plain.fetch })],
    }).capabilitySettings!.embedding.listProviderModels("vllm");
    expect(plain.requests).toHaveLength(1);

    const proxied = lmStudioFetch(page("a"), native);
    await createRouter({
      providers: [lmstudio({ baseURL: "https://box.example/lm/v1/", defaultModel: "a", fetch: proxied.fetch })],
    }).capabilitySettings!.embedding.listProviderModels("lmstudio");
    expect(proxied.nativeHttp.requests[0]?.url).toBe("https://box.example/lm/api/v1/models");
  });

  it("does not let a hanging native API hold up chat discovery", async () => {
    const http = createRecordingFetch([page(CHAT)]);
    const router = createRouter({
      providers: [lmstudio({
        defaultModel: CHAT,
        // Never settles and ignores its signal.
        fetch: (input, init) => String(input).endsWith("/api/v1/models")
          ? new Promise<Response>(() => undefined)
          : http.fetch(input, init),
      })],
    });
    const chat = await router.modelSettings!.listProviderModels("lmstudio", { signal: AbortSignal.timeout(1_500) });
    expect(chat.issues).toEqual([]);
    expect(chat.models.map((model) => model.source)).toEqual(["live"]);
  });

  it("does not wait for the native API after a failed probe", async () => {
    const router = createRouter({
      providers: [lmstudio({
        defaultModel: CHAT,
        fetch: (input) => String(input).endsWith("/api/v1/models")
          ? new Promise<Response>(() => undefined)
          : Promise.resolve(new Response("{}", { status: 503 })),
      })],
    });
    const { issues } = await router.modelSettings!.listProviderModels("lmstudio", { signal: AbortSignal.timeout(300) });
    expect(issues).toEqual(["unavailable"]);
  });

  it("reports the ladder, readiness and load state in status()", async () => {
    const t = build(page(CHAT), native);
    const status = await t.settings.embedding.status();
    expect(status).toMatchObject({
      capability: "embedding",
      routes: [{ provider: "lmstudio", model: QWEN }],
      providers: [{ provider: "lmstudio", kind: "openai-compatible", configured: true, state: "ready", defaultModel: QWEN }],
    });
    expect(status.catalog.find((model) => model.id === QWEN)).toMatchObject({ default: true, loaded: false });
  });

  it("keeps the configured model selectable while the server is offline", async () => {
    const t = build({ networkError: "fetch failed" }, { networkError: "fetch failed" });
    const status = await t.settings.embedding.status();
    expect(status.catalog).toEqual([
      { provider: "lmstudio", id: QWEN, label: QWEN, default: true, source: "catalog", space: QWEN },
    ]);
  });
});

describe("embedding and image buckets", () => {
  it("sorts one OpenAI listing into every capability", async () => {
    const http = createRecordingFetch([
      page("gpt-6-luna", "text-embedding-3-small", "gpt-image-2.6-sunburst", "gpt-4o-mini-transcribe"),
    ]);
    const router = createRouter({ providers: [openai({ defaultModel: "gpt-6-luna", apiKey: "k", fetch: http.fetch })] });
    const { embedding, image, transcription } = router.capabilitySettings!;

    expect((await embedding.listProviderModels("openai")).models).toEqual([
      {
        provider: "openai",
        id: "text-embedding-3-small",
        label: "Text Embedding 3 Small",
        description: "Low-cost general-purpose text embeddings.",
        default: true,
        source: "live",
        dimensions: 1536,
        space: "text-embedding-3-small",
      },
    ]);
    const images = (await image.listProviderModels("openai")).models;
    expect(images.map((model) => model.id)).toEqual(["gpt-image-2.6-sunburst"]);
    expect(images[0]).not.toHaveProperty("space");
    expect((await transcription.listProviderModels("openai")).models).toMatchObject([
      { id: "gpt-4o-mini-transcribe", source: "live" },
    ]);
    expect(http.requests).toHaveLength(1);
  });

  it("classifies by server metadata before the model ID", async () => {
    const http = createRecordingFetch([
      page(
        { id: "acme-vectors", type: "embedding" },
        { id: "acme-pictures", task: "text-to-image" },
        { id: "embed-but-chat", type: "llm" },
        { id: "router-vectors", endpoints: ["/v1/embeddings"] },
        { id: "painter", architecture: { output_modalities: ["image"] } },
        { id: "bge-m3" },
        { id: "flux.1-dev" },
        { id: "flag", capabilities: { embeddings: true } },
      ),
    ]);
    const router = createRouter({
      providers: [openaiCompatible({ id: "hub", baseURL: "http://hub/v1", defaultModel: "chat", fetch: http.fetch })],
    });
    const { embedding, image } = router.capabilitySettings!;
    expect((await embedding.listProviderModels("hub")).models.map((model) => model.id))
      .toEqual(["acme-vectors", "router-vectors", "bge-m3", "flag"]);
    expect((await image.listProviderModels("hub")).models.map((model) => model.id))
      .toEqual(["acme-pictures", "painter", "flux.1-dev"]);
  });

  it("keeps Gemini embedding models out of chat discovery and the refreshed catalog", async () => {
    const listing: SyntheticResponse = {
      json: {
        models: [
          { name: "models/gemini-4-hydrogen", supportedGenerationMethods: ["generateContent"] },
          { name: "models/gemini-embedding-2", supportedGenerationMethods: ["embedContent"] },
          { name: "models/gemini-nano-banana-3", supportedGenerationMethods: ["generateContent"] },
        ],
      },
    };
    const http = createRecordingFetch([listing, listing]);
    const router = createRouter({ providers: [gemini({ defaultModel: "gemini-4-hydrogen", apiKey: "k", fetch: http.fetch })] });
    const { embedding, image } = router.capabilitySettings!;

    expect((await embedding.listProviderModels("gemini")).models.map((model) => model.id)).toEqual(["gemini-embedding-2"]);
    expect((await image.listProviderModels("gemini")).models.map((model) => model.id)).toEqual(["gemini-nano-banana-3"]);
    const chat = await router.modelSettings!.listProviderModels("gemini");
    expect(chat.models.map((model) => model.id)).not.toContain("gemini-embedding-2");
    expect(http.requests).toHaveLength(1);
    const catalog = await router.listModels({ refresh: true });
    expect(catalog.models.map((model) => model.id)).not.toContain("gemini-embedding-2");
  });

  it("evicts every bucket when the credential changes or disappears", async () => {
    const env: Record<string, string> = { OPENAI_API_KEY: "first" };
    const http = createRecordingFetch([
      page("text-embedding-3-large", "gpt-image-2.5-flare"),
      page("text-embedding-3-small", "gpt-image-2.6-flare"),
    ]);
    const router = createRouter({ providers: [openai({ defaultModel: "gpt-6-luna", fetch: http.fetch })], env });
    const { embedding, image } = router.capabilitySettings!;
    const live = async (settings: typeof embedding) =>
      (await settings.listProviderModels("openai")).models.filter((model) => model.source === "live").map((model) => model.id);

    expect(await live(embedding)).toEqual(["text-embedding-3-large"]);
    env.OPENAI_API_KEY = "second";
    expect(await live(image)).toEqual(["gpt-image-2.6-flare"]);
    expect(await live(embedding)).toEqual(["text-embedding-3-small"]);
    delete env.OPENAI_API_KEY;
    expect(await live(embedding)).toEqual([]);
    expect(await live(image)).toEqual([]);
    expect((await embedding.status()).providers).toMatchObject([{ configured: false, state: "unconfigured" }]);
    expect(http.requests).toHaveLength(2);
  });

  it("labels stale models as stale in status() of every capability", async () => {
    const clock = testClock();
    const http = createRecordingFetch([
      page("text-embedding-3-small", KNOWN_IMAGE_MODELS.openai.find((model) => model.default)!.id, "gpt-4o-mini-transcribe"),
      { status: 503, json: {} },
    ]);
    const router = createRouter({
      providers: [openai({ defaultModel: "gpt-6-luna", apiKey: "k", fetch: http.fetch })],
      clock,
    });
    const settings = router.capabilitySettings!;
    const sources = async () => Promise.all((["embedding", "image", "transcription"] as const).map(async (capability) =>
      [...new Set((await settings[capability].status()).catalog.map((model) => model.source))]));
    expect(await sources()).toEqual([["live"], ["live"], ["live"]]);
    clock.advance(400_000);
    expect(await sources()).toEqual([["stale"], ["stale"], ["stale"]]);
  });

  it.each(["embedding", "transcription"] as const)("keeps %s labels in step with the cache", async (capability) => {
    const clock = testClock();
    const listing = page("text-embedding-3-small", "gpt-4o-mini-transcribe");
    const http = createRecordingFetch([listing, { status: 503, json: {} }]);
    let hang = false;
    const router = createRouter({
      providers: [openai({
        defaultModel: "gpt-6-luna",
        apiKey: "k",
        fetch: (input, init) => (hang ? new Promise<Response>(() => undefined) : http.fetch(input, init)),
      })],
      clock,
    });
    const settings = router.capabilitySettings![capability];
    const sources = async (options?: Parameters<typeof settings.status>[0]) =>
      [...new Set((await settings.status(options)).catalog.map((model) => model.source))];

    expect(await sources()).toEqual(["live"]);
    clock.advance(10_000);
    expect(await sources({ refresh: true })).toEqual(["stale"]);
    // The last success is still fresh, so a plain read serves it as live again.
    expect(await sources()).toEqual(["live"]);

    clock.advance(400_000);
    hang = true;
    expect(await sources({ timeoutMs: 50 })).toEqual(["stale"]);
  });

  it("does not name a default model that the live listing lacks", async () => {
    const http = createRecordingFetch([page("text-embedding-3-large")]);
    const router = createRouter({
      providers: [
        gemini({ defaultModel: "gemini-4-hydrogen", apiKey: "k", fetch: async () => { throw new TypeError("fetch failed"); } }),
        openai({ defaultModel: "gpt-6-luna", apiKey: "k", fetch: http.fetch }),
      ],
    });
    const status = await router.capabilitySettings!.embedding.status();
    expect(status.catalog.filter((model) => model.provider === "openai").map((model) => model.id))
      .toEqual(["text-embedding-3-large"]);
    expect(status.providers.find((provider) => provider.provider === "openai")).not.toHaveProperty("defaultModel");
  });

  it("lists transcription models of a provider outside the configured ladder", async () => {
    const http = createRecordingFetch([page("gpt-4o-mini-transcribe")]);
    const router = createRouter({
      providers: [
        gemini({ defaultModel: "gemini-4-hydrogen", apiKey: "k" }),
        openai({ defaultModel: "gpt-6-luna", apiKey: "k", fetch: http.fetch }),
      ],
      transcription: { routes: ["gemini"] },
    });
    const { models } = await router.capabilitySettings!.transcription.listProviderModels("openai");
    expect(models).toMatchObject([{ id: "gpt-4o-mini-transcribe", source: "live" }]);
  });

  it("serves stale buckets while the provider is down", async () => {
    const clock = testClock();
    const http = createRecordingFetch([page("text-embedding-3-small"), { status: 503, json: {} }]);
    const router = createRouter({
      providers: [openai({ defaultModel: "gpt-6-luna", apiKey: "k", fetch: http.fetch })],
      clock,
    });
    const { embedding } = router.capabilitySettings!;
    await embedding.listProviderModels("openai");
    clock.advance(400_000);
    const stale = await embedding.listProviderModels("openai");
    expect(stale.issues).toEqual(["unavailable"]);
    expect(stale.models).toMatchObject([{ id: "text-embedding-3-small", source: "stale" }]);
  });
});

describe("capabilitySettings facade", () => {
  const router = createRouter({
    providers: [
      anthropic({ defaultModel: "claude-sonnet-5-5", apiKey: "k" }),
      openai({ defaultModel: "gpt-6-luna", apiKey: "k", fetch: async () => { throw new TypeError("fetch failed"); } }),
    ],
    image: {
      routes: ["openai", { provider: "openai", model: "house-style" }],
      models: [{ provider: "openai", id: "house-style", label: "House style" }],
    },
  });
  const settings = router.capabilitySettings!;

  it.each(["embedding", "image", "transcription"] as const)("reports %s and refuses unsupported providers", async (capability) => {
    const status = await settings[capability].status();
    expect(status.capability).toBe(capability);
    expect(status.providers.map((provider) => provider.provider)).toEqual(["openai"]);
    expect(status.catalog.every((model) => model.source === "catalog")).toBe(true);
    await expect(settings[capability].listProviderModels("anthropic")).rejects.toMatchObject({ code: "unsupported_capability" });
    await expect(settings[capability].listProviderModels("nope")).rejects.toMatchObject({ code: "invalid_request" });

    const code = (routes: unknown) => {
      try {
        settings[capability].validateRoutes(routes as never);
        return "ok";
      } catch (error) {
        return (error as { code?: string }).code;
      }
    };
    expect(code([{ provider: "openai", model: "x" }])).toBe("ok");
    expect(code([])).toBe("invalid_request");
    expect(code([{ provider: "openai" }])).toBe("invalid_request");
    expect(code([{ provider: "openai", model: "x" }, { provider: "openai", model: "x" }])).toBe("invalid_request");
    expect(code([{ provider: "nope", model: "x" }])).toBe("route_unresolved");
    expect(code([{ provider: "anthropic", model: "x" }])).toBe("unsupported_capability");
  });

  it("merges configured image models and marks the known default", async () => {
    const { catalog, routes } = await settings.image.status();
    expect(routes).toEqual([
      { provider: "openai", model: "gpt-image-2.6-sunburst" },
      { provider: "openai", model: "house-style" },
    ]);
    expect(catalog.map((model) => model.id)).toEqual(["house-style", ...KNOWN_IMAGE_MODELS.openai.map((model) => model.id)]);
    expect(catalog.filter((model) => model.default).map((model) => model.id)).toEqual(["gpt-image-2.6-sunburst"]);
  });

  it("reports aborts", async () => {
    await expect(settings.embedding.status({ signal: AbortSignal.abort() })).rejects.toMatchObject({ code: "aborted" });
  });
});

describe("classifyDiscoveredModel()", () => {
  const classify = (capability: "embedding" | "image", id: string, metadata?: DiscoveredModelMetadata) =>
    classifyDiscoveredModel(capability, "openai-compatible", { id }, metadata);

  it("does not list rerankers as embedding models", () => {
    expect(classify("embedding", "BAAI/bge-reranker-v2-m3")).toBe(false);
    expect(classify("embedding", "gte-reranker-modernbert-base")).toBe(false);
    expect(classify("embedding", "BAAI/bge-m3")).toBe(true);
  });

  it("does not list a vision model as an image generator", () => {
    expect(classify("image", "some-vlm", { type: "vlm", capabilities: { images: true } })).toBe(false);
    expect(classify("image", "painter", { capabilities: { images: true } })).toBe(true);
  });

  it("reads every capability flag and output modality", () => {
    expect(classify("image", "m1", { capabilities: { image: false, image_generation: true } })).toBe(true);
    expect(classify("image", "m2", { type: "vlm", outputModalities: ["text", "image"] })).toBe(true);
    expect(classify("image", "m4", { type: "image", capabilities: { image: false } })).toBe(false);
    expect(classify("image", "m5", { task: "chat", capabilities: { images: true } })).toBe(false);
    expect(classify("image", "m6", { type: "vlm", capabilities: ["images", "tools"] })).toBe(false);
    expect(classify("image", "flux-off", { capabilities: { image: false } })).toBe(false);
    expect(classify("embedding", "m3", { type: "llm", capabilities: { embedding: true } })).toBe(true);
  });

  it("classifies opencode-go embedding models while keeping image unsupported", async () => {
    const http = createRecordingFetch([
      page("glm-5.4", { id: "qwen3-embedding-8b", name: "Qwen3 Embedding 8B" }),
      { json: { data: [] } },
    ]);
    const router = createRouter({
      providers: [opencodeGo({ defaultModel: "glm-5.4", apiKey: "oc-key", fetch: http.fetch })],
    });
    const { embedding, image } = router.capabilitySettings!;

    const embeddings = await embedding.listProviderModels("opencode-go");
    expect(embeddings.models).toEqual([
      {
        provider: "opencode-go",
        id: "qwen3-embedding-8b",
        label: "Qwen3 Embedding 8B",
        description: "OpenCode Go multilingual text embeddings.",
        default: true,
        source: "live",
        dimensions: 4096,
        space: "qwen3-embedding-8b",
      },
    ]);

    const chat = await router.modelSettings!.listProviderModels("opencode-go");
    expect(chat.models.map((model) => model.id)).toEqual(["glm-5.4"]);
    await expect(image.listProviderModels("opencode-go")).rejects.toMatchObject({ code: "unsupported_capability" });
    expect(classifyDiscoveredModel("embedding", "opencode-go", { id: "qwen3-embedding-8b" })).toBe(true);
    expect(classifyDiscoveredModel("image", "opencode-go", { id: "gpt-image-2.6-sunburst" })).toBe(false);
  });
});

import { describe, expect, it, vi } from "vitest";
import {
  RoutesExhaustedError,
  anthropic,
  custom,
  gemini,
  lmstudio,
  memoryCooldownStore,
  memoryUsageLedger,
  openai,
  openaiCompatible,
  pelen,
  type FallbackEvent,
  type RouterEvent,
  type Transport,
} from "../../src/ai/index.js";
import type { AiVoiceOverride } from "../../src/chat/protocol.js";
import {
  buildAiSettingsSnapshot,
  createAiSettingsService,
  createAiSettingsVoiceHandler,
} from "../../src/chat/server/index.js";
import { testClock } from "../../src/testing/index.js";

const SAMPLE_AUDIO = new Uint8Array([0x52, 0x49, 0x46, 0x46, 0x24, 0x00, 0x00, 0x00, 0x57, 0x41, 0x56, 0x45]);

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function openaiModelsResponse(items: readonly (string | Record<string, unknown>)[]): Response {
  return jsonResponse({
    object: "list",
    data: items.map((item) =>
      typeof item === "string"
        ? { id: item, object: "model", created: 1_700_000_000, owned_by: "organization_owner" }
        : { object: "model", created: 1_700_000_000, ...item },
    ),
  });
}

describe("automated API-backed STT model discovery", () => {
  it("excludes LM Studio chat/VLM models (qwen4-35b-a3b) from Voice Settings and rejects voice overrides", async () => {
    const lmFetch = vi.fn<typeof fetch>(async (input) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      if (url.endsWith("/models")) {
        return openaiModelsResponse([
          { id: "qwen4-35b-a3b", owned_by: "organization_owner" },
          { id: "qwen2.5-vl-72b-instruct", type: "vlm" },
          { id: "text-embedding-qwen3-embedding-8b", type: "embeddings" },
        ]);
      }
      throw new Error(`unexpected LM Studio request: ${url}`);
    });
    const openaiFetch = vi.fn<typeof fetch>(async (input) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      if (url.endsWith("/models")) {
        return openaiModelsResponse(["gpt-6.2-sol", "gpt-4o-mini-transcribe"]);
      }
      throw new Error(`unexpected OpenAI request: ${url}`);
    });

    const router = pelen({
      providers: [
        lmstudio({ defaultModel: "qwen4-35b-a3b", fetch: lmFetch }),
        openai({ defaultModel: "gpt-6.2-sol", apiKey: "sk-openai-secret", fetch: openaiFetch }),
      ],
      env: {},
    });

    // Before discovery runs, lmstudio must NEVER blindly promote qwen4-35b-a3b.
    expect(router.transcriptionSettings!.allows({ provider: "lmstudio", model: "qwen4-35b-a3b" })).toBe(false);

    let saved: AiVoiceOverride | null = null;
    const service = createAiSettingsService({
      router,
      getVoiceOverride: () => saved,
      setVoiceOverride: (_ctx, next) => {
        saved = next;
      },
    });
    const handler = createAiSettingsVoiceHandler({ service });

    const snapshot = await service.get(undefined);
    expect(snapshot.voiceSettings?.providers.map((p) => p.id)).toEqual(["openai"]);
    expect(snapshot.voiceSettings?.catalog.map((m) => `${m.provider}/${m.model}`)).toEqual([
      "openai/gpt-4o-mini-transcribe",
    ]);
    expect(snapshot.voiceSettings?.routes).toEqual([
      { provider: "openai", model: "gpt-4o-mini-transcribe" },
    ]);
    expect(snapshot.voiceSettings?.catalog.some((m) => m.model === "qwen4-35b-a3b")).toBe(false);
    expect(JSON.stringify(snapshot)).not.toContain("sk-openai-secret");

    // PUT /ai/settings/voice must reject selecting lmstudio / qwen4-35b-a3b.
    const rejected = await handler(
      new Request("https://app.example/api/ai/settings/voice", {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ provider: "lmstudio", model: "qwen4-35b-a3b" }),
      }),
    );
    expect(rejected.status).toBe(400);
    expect(saved).toBeNull();

    // A stale persisted override (e.g., upgraded from 0.10.1) resolves to null.
    saved = { provider: "lmstudio", model: "qwen4-35b-a3b" };
    expect(await service.voice!.resolveOverride(undefined)).toBeNull();
  });

  it("never auto-routes unpinned transcribe() to an LM Studio-only chat server", async () => {
    const lmFetch = vi.fn<typeof fetch>(async (input) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      if (url.endsWith("/models")) {
        return openaiModelsResponse(["qwen4-35b-a3b"]);
      }
      throw new Error(`must not call ${url}`);
    });

    const router = pelen({
      providers: [lmstudio({ defaultModel: "qwen4-35b-a3b", fetch: lmFetch })],
      env: {},
    });

    await expect(
      router.transcribe({ audio: SAMPLE_AUDIO, mimeType: "audio/wav" }),
    ).rejects.toMatchObject({ code: "unsupported_capability" });
  });

  it("excludes offline/unreachable openai-compatible providers with no explicit transcription config", async () => {
    const offlineFetch = vi.fn<typeof fetch>(async () => {
      throw new TypeError("fetch failed: ECONNREFUSED");
    });

    const router = pelen({
      providers: [
        lmstudio({ defaultModel: "qwen4-35b-a3b", fetch: offlineFetch }),
        openaiCompatible({
          id: "local-vllm",
          baseURL: "http://127.0.0.1:8000/v1",
          defaultModel: "llama-3.3-70b",
          fetch: offlineFetch,
        }),
      ],
      env: {},
    });

    const status = await router.transcriptionSettings!.status();
    expect(status.providers).toEqual([]);
    expect(status.catalog).toEqual([]);
    expect(status.routes).toEqual([]);
    expect(router.transcriptionSettings!.allows({ provider: "lmstudio", model: "qwen4-35b-a3b" })).toBe(false);
    expect(router.transcriptionSettings!.allows({ provider: "local-vllm", model: "llama-3.3-70b" })).toBe(false);
  });

  it("respects explicit transcription.routes provider restrictions so excluded providers do not leak", async () => {
    const lmFetch = vi.fn<typeof fetch>(async () => {
      throw new Error("lmstudio must not be queried when excluded by transcription.routes");
    });
    const geminiFetch = vi.fn<typeof fetch>(async () => {
      throw new Error("gemini must not be queried when excluded by transcription.routes");
    });
    const openaiFetch = vi.fn<typeof fetch>(async () =>
      openaiModelsResponse(["gpt-6-luna", "gpt-4o-mini-transcribe", "gpt-6-transcribe"]),
    );

    const router = pelen({
      providers: [
        openai({ defaultModel: "gpt-6-luna", apiKey: "sk-openai", fetch: openaiFetch }),
        gemini({ defaultModel: "gemini-4-hydrogen", apiKey: "gm-key", fetch: geminiFetch }),
        lmstudio({ defaultModel: "qwen4-35b-a3b", fetch: lmFetch }),
      ],
      transcription: { routes: ["openai"] },
      env: {},
    });

    const snapshot = await buildAiSettingsSnapshot(router, null);
    expect(snapshot.voiceSettings?.providers.map((p) => p.id)).toEqual(["openai"]);
    expect(snapshot.voiceSettings?.catalog.map((m) => `${m.provider}/${m.model}`)).toEqual([
      "openai/gpt-4o-mini-transcribe",
      "openai/gpt-6-transcribe",
    ]);
    expect(lmFetch).not.toHaveBeenCalled();
    expect(geminiFetch).not.toHaveBeenCalled();
    expect(router.transcriptionSettings!.allows({ provider: "gemini", model: "gemini-2.5-flash" })).toBe(false);
    expect(router.transcriptionSettings!.allows({ provider: "lmstudio", model: "qwen4-35b-a3b" })).toBe(false);
  });

  it("automatically discovers novel/future OpenAI STT models from live /v1/models and filters out non-STT models", async () => {
    const openaiFetch = vi.fn<typeof fetch>(async () =>
      openaiModelsResponse([
        "gpt-6.2-sol",
        "gpt-6-luna",
        "gpt-4o",
        "gpt-4o-mini",
        "gpt-4o-audio-preview",
        "gpt-4o-realtime-preview",
        "gpt-4o-mini-tts",
        "tts-1",
        "tts-1-hd",
        "text-embedding-3-large",
        "omni-moderation-latest",
        "dall-e-3",
        "gpt-image-1",
        "sora-2",
        "gpt-4o-mini-transcribe",
        "gpt-6-transcribe",
        "whisper-v4",
        "whisper-1",
      ]),
    );

    const router = pelen({
      providers: [
        openai({
          defaultModel: "gpt-6.2-sol",
          allow: ["gpt-6.2-sol"], // Chat allowlist must not hide discovered STT models
          apiKey: "sk-openai-live",
          fetch: openaiFetch,
        }),
      ],
      env: {},
    });

    let saved: AiVoiceOverride | null = null;
    const service = createAiSettingsService({
      router,
      getVoiceOverride: () => saved,
      setVoiceOverride: (_ctx, next) => {
        saved = next;
      },
    });
    const handler = createAiSettingsVoiceHandler({ service });

    // Cold PUT for a novel live-discovered model (gpt-6-transcribe) must succeed!
    const putNovel = await handler(
      new Request("https://app.example/api/ai/settings/voice", {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ provider: "openai", model: "gpt-6-transcribe" }),
      }),
    );
    expect(putNovel.status).toBe(200);
    expect(saved).toEqual({ provider: "openai", model: "gpt-6-transcribe" });

    const body = (await putNovel.json()) as {
      voiceSettings: NonNullable<Awaited<ReturnType<typeof service.get>>["voiceSettings"]>;
    };
    const modelIds = body.voiceSettings.catalog.map((m) => m.model);
    expect(modelIds).toContain("gpt-4o-mini-transcribe");
    expect(modelIds).toContain("gpt-6-transcribe");
    expect(modelIds).toContain("whisper-v4");
    expect(modelIds).toContain("whisper-1");
    expect(modelIds).toHaveLength(4);
    expect(body.voiceSettings.catalog.find((m) => m.model === "gpt-4o-mini-transcribe")?.default).toBe(true);
    expect(body.voiceSettings.effective).toEqual({ provider: "openai", model: "gpt-6-transcribe" });

    // Non-STT models returned by /v1/models must be rejected.
    for (const badModel of ["gpt-4o", "gpt-6.2-sol", "tts-1", "gpt-4o-mini-tts", "text-embedding-3-large", "dall-e-3"]) {
      const res = await handler(
        new Request("https://app.example/api/ai/settings/voice", {
          method: "PUT",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ provider: "openai", model: badModel }),
        }),
      );
      expect(res.status).toBe(400);
    }

    // Shared cache: only 1 GET /v1/models call across all requests.
    expect(openaiFetch).toHaveBeenCalledTimes(1);
  });

  it("discovers STT models on OpenAI-compatible ASR servers via metadata and family patterns", async () => {
    const speachesFetch = vi.fn<typeof fetch>(async (input) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      if (url.endsWith("/models")) {
        return openaiModelsResponse([
          { id: "acme-speech-v1", type: "asr", display_name: "Acme Speech v1" },
          { id: "acme-audio-v2", type: "audio" },
          { id: "acme-transcriber", task: "automatic-speech-recognition" },
          { id: "acme-cap-asr", capabilities: { transcription: true } },
          { id: "acme-modal-audio", modalities: ["audio"] },
          { id: "acme-endpoint-stt", supported_endpoints: ["/v1/audio/transcriptions"] },
          { id: "Systran/faster-whisper-large-v3" },
          { id: "nvidia/parakeet-tdt-0.6b-v2" },
          { id: "mistral/voxtral-mini-2507" },
          { id: "FunAudioLLM/SenseVoiceSmall" },
          { id: "usefulsensors/moonshine-base" },
          { id: "nvidia/canary-1b" },
          { id: "facebook/wav2vec2-large-960h" },
          // Must be excluded despite names or metadata:
          { id: "whisper-chat-override", type: "llm" },
          { id: "parakeet-vlm", type: "vlm" },
          { id: "asr-embed-v1", type: "embeddings" },
          { id: "whisper-disabled", capabilities: { transcription: false } },
          { id: "kokoro-tts", type: "audio", task: "text-to-speech" },
          { id: "chat-only-endpoint", supported_endpoints: ["/v1/chat/completions"] },
          { id: "llama-3.3-70b-versatile" },
          { id: "qwen4-35b-a3b" },
        ]);
      }
      if (url.endsWith("/audio/transcriptions")) {
        return jsonResponse({ text: "hello from speaches" });
      }
      throw new Error(`unexpected URL ${url}`);
    });

    const router = pelen({
      providers: [
        openaiCompatible({
          id: "speaches",
          baseURL: "http://127.0.0.1:8000/v1",
          defaultModel: "unused-chat-model",
          fetch: speachesFetch,
        }),
      ],
      env: {},
    });

    const status = await router.transcriptionSettings!.status();
    expect(status.providers.map((p) => p.provider)).toEqual(["speaches"]);
    const ids = status.catalog.map((m) => m.id);
    expect(ids).toEqual([
      "acme-speech-v1",
      "acme-audio-v2",
      "acme-transcriber",
      "acme-cap-asr",
      "acme-modal-audio",
      "acme-endpoint-stt",
      "Systran/faster-whisper-large-v3",
      "nvidia/parakeet-tdt-0.6b-v2",
      "mistral/voxtral-mini-2507",
      "FunAudioLLM/SenseVoiceSmall",
      "usefulsensors/moonshine-base",
      "nvidia/canary-1b",
      "facebook/wav2vec2-large-960h",
    ]);
    expect(status.catalog.find((m) => m.id === "acme-speech-v1")?.label).toBe("Acme Speech v1");
    expect(status.routes).toEqual([{ provider: "speaches", model: "acme-speech-v1" }]);

    // Unpinned router.transcribe() auto-routes to discovered STT model.
    const transcript = await router.transcribe({ audio: SAMPLE_AUDIO, mimeType: "audio/wav" });
    expect(transcript).toEqual({
      text: "hello from speaches",
      route: { provider: "speaches", model: "acme-speech-v1" },
    });
  });

  it("discovers audio-capable Gemini models from /v1beta/models and falls back gracefully when offline", async () => {
    const liveGeminiFetch = vi.fn<typeof fetch>(async () =>
      jsonResponse({
        models: [
          {
            name: "models/gemini-2.5-flash",
            displayName: "Gemini 2.5 Flash",
            supportedGenerationMethods: ["generateContent", "countTokens"],
          },
          {
            name: "models/gemini-3.8-flash",
            displayName: "Gemini 3.8 Flash",
            supportedGenerationMethods: ["generateContent"],
          },
          {
            name: "models/gemini-4-hydrogen",
            displayName: "Gemini 4 Hydrogen",
            supportedGenerationMethods: ["generateContent"],
          },
          {
            name: "models/gemini-2.5-flash-preview-tts",
            displayName: "Gemini 2.5 Flash TTS",
            supportedGenerationMethods: ["generateContent"],
          },
          {
            name: "models/gemini-2.5-flash-image-preview",
            displayName: "Gemini 2.5 Flash Image",
            supportedGenerationMethods: ["generateContent"],
          },
          {
            name: "models/gemma-3-27b-it",
            displayName: "Gemma 3 27B",
            supportedGenerationMethods: ["generateContent"],
          },
          {
            name: "models/gemini-1.0-pro",
            displayName: "Gemini 1.0 Pro",
            supportedGenerationMethods: ["generateContent"],
          },
          {
            name: "models/embedding-001",
            displayName: "Embedding 001",
            supportedGenerationMethods: ["embedContent"],
          },
        ],
      }),
    );

    const liveRouter = pelen({
      providers: [gemini({ defaultModel: "gemini-4-hydrogen", apiKey: "gm-live", fetch: liveGeminiFetch })],
      env: {},
    });

    const liveStatus = await liveRouter.transcriptionSettings!.status();
    expect(liveStatus.providers.map((p) => [p.provider, p.defaultModel])).toEqual([
      ["gemini", "gemini-2.5-flash"],
    ]);
    expect(liveStatus.catalog.map((m) => m.id)).toEqual([
      "gemini-2.5-flash",
      "gemini-3.8-flash",
      "gemini-4-hydrogen",
    ]);
    expect(liveRouter.transcriptionSettings!.allows({ provider: "gemini", model: "gemini-3.8-flash" })).toBe(true);
    expect(liveRouter.transcriptionSettings!.allows({ provider: "gemini", model: "gemma-3-27b-it" })).toBe(false);
    expect(liveRouter.transcriptionSettings!.allows({ provider: "gemini", model: "gemini-2.5-flash-preview-tts" })).toBe(false);

    // Offline fallback when /v1beta/models fails -> falls back to KNOWN_TRANSCRIPTION_MODELS.gemini
    const offlineGeminiFetch = vi.fn<typeof fetch>(async () => jsonResponse({ error: { message: "down" } }, 503));
    const offlineRouter = pelen({
      providers: [gemini({ defaultModel: "gemini-4-hydrogen", apiKey: "gm-offline", fetch: offlineGeminiFetch })],
      env: {},
    });
    const offlineStatus = await offlineRouter.transcriptionSettings!.status();
    expect(offlineStatus.catalog.map((m) => m.id)).toEqual(["gemini-2.5-flash", "gemini-2.5-flash-lite"]);
    expect(offlineStatus.routes).toEqual([{ provider: "gemini", model: "gemini-2.5-flash" }]);
  });

  it("keeps explicit transcription.models and transcription.routes working as an opt-in escape hatch", async () => {
    const offlineFetch = vi.fn<typeof fetch>(async () => jsonResponse({ error: { message: "not found" } }, 404));

    const router = pelen({
      providers: [
        anthropic({ defaultModel: "claude-sonnet-5-5", apiKey: "sk-ant" }),
        openaiCompatible({
          id: "custom-asr",
          baseURL: "http://127.0.0.1:9000/v1",
          defaultModel: "chat-default",
          fetch: offlineFetch,
        }),
      ],
      transcription: {
        models: [
          {
            provider: "custom-asr",
            id: "acme-proprietary-v9",
            label: "Acme Proprietary v9",
            default: true,
          },
        ],
      },
      env: {},
    });

    const status = await router.transcriptionSettings!.status();
    expect(status.providers.map((p) => [p.provider, p.defaultModel])).toEqual([
      ["custom-asr", "acme-proprietary-v9"],
    ]);
    expect(status.catalog.map((m) => m.id)).toEqual(["acme-proprietary-v9"]);
    expect(status.routes).toEqual([{ provider: "custom-asr", model: "acme-proprietary-v9" }]);
    expect(router.transcriptionSettings!.allows({ provider: "custom-asr", model: "acme-proprietary-v9" })).toBe(true);
    expect(router.transcriptionSettings!.allows({ provider: "custom-asr", model: "chat-default" })).toBe(false);
  });

  it("shares the discovery cache and TTL between modelSettings and transcriptionSettings and invalidates on key rotation", async () => {
    const clock = testClock();
    let apiKey = "sk-key-v1";
    let calls = 0;
    const openaiFetch = vi.fn<typeof fetch>(async () => {
      calls += 1;
      return calls === 1
        ? openaiModelsResponse(["gpt-6-luna", "gpt-6-transcribe"])
        : openaiModelsResponse(["gpt-6-luna", "whisper-v5"]);
    });

    const router = pelen({
      providers: [
        openai({
          defaultModel: "gpt-6-luna",
          credentialSource: async () => apiKey,
          fetch: openaiFetch,
        }),
      ],
      clock,
      env: {},
    });

    // 1. modelSettings discovery populates the shared cache.
    const chatModels = await router.modelSettings!.listProviderModels("openai");
    expect(chatModels.models.map((m) => m.id)).toContain("gpt-6-luna");
    expect(openaiFetch).toHaveBeenCalledTimes(1);

    // 2. transcriptionSettings.status() reuses the fresh cache without a second HTTP fetch.
    const stt1 = await router.transcriptionSettings!.status();
    expect(stt1.catalog.map((m) => m.id)).toEqual(["gpt-6-transcribe"]);
    expect(openaiFetch).toHaveBeenCalledTimes(1);

    // 3. Rotating the credential immediately invalidates the shared cache.
    apiKey = "sk-key-v2";
    const stt2 = await router.transcriptionSettings!.status();
    expect(stt2.catalog.map((m) => m.id)).toEqual(["whisper-v5"]);
    expect(openaiFetch).toHaveBeenCalledTimes(2);

    // 4. Advancing clock past FRESH_MS (300_000 ms) refreshes again; transient 500 falls back to stale cache.
    clock.advance(301_000);
    openaiFetch.mockResolvedValueOnce(jsonResponse({ error: { message: "boom" } }, 500));
    const sttStale = await router.transcriptionSettings!.status();
    expect(sttStale.catalog.map((m) => m.id)).toEqual(["whisper-v5"]);
    expect(openaiFetch).toHaveBeenCalledTimes(3);
  });

  it("auto-discovers an openai-compatible ASR fallback when unconfigured cloud providers are present", async () => {
    const speachesFetch = vi.fn<typeof fetch>(async (input) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      if (url.endsWith("/models")) {
        return openaiModelsResponse(["whisper-large-v3", "qwen4-35b-a3b"]);
      }
      if (url.endsWith("/audio/transcriptions")) {
        return jsonResponse({ text: "fallback via speaches" });
      }
      throw new Error(`unexpected URL: ${url}`);
    });

    const router = pelen({
      providers: [
        openai({ defaultModel: "gpt-6-luna" }), // unconfigured
        openaiCompatible({
          id: "speaches",
          baseURL: "http://127.0.0.1:8000/v1",
          defaultModel: "qwen4-35b-a3b",
          fetch: speachesFetch,
        }),
      ],
      env: {},
    });

    const result = await router.transcribe({ audio: SAMPLE_AUDIO, mimeType: "audio/wav" });
    expect(result).toEqual({
      text: "fallback via speaches",
      route: { provider: "speaches", model: "whisper-large-v3" },
    });
  });

  it("returns 499 without invoking onError when PUT /ai/settings/voice is aborted mid-discovery", async () => {
    const controller = new AbortController();
    const onError = vi.fn();
    const slowFetch: typeof fetch = (_input, init) =>
      new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener(
          "abort",
          () => reject(new DOMException("Aborted", "AbortError")),
          { once: true },
        );
        controller.abort();
      });

    const router = pelen({
      providers: [openai({ defaultModel: "gpt-6-luna", apiKey: "sk-openai", fetch: slowFetch })],
      env: {},
    });
    const service = createAiSettingsService({
      router,
      getVoiceOverride: () => null,
      setVoiceOverride: () => {},
    });
    const handler = createAiSettingsVoiceHandler({ service, onError });

    const response = await handler(
      new Request("https://app.example/api/ai/settings/voice", {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ provider: "openai", model: "gpt-6-transcribe" }),
        signal: controller.signal,
      }),
    );
    expect(response.status).toBe(499);
    expect(onError).not.toHaveBeenCalled();
  });

  it("does not promote chat defaultModel when a bare openai-compatible provider is named in transcription.routes (F1)", async () => {
    const localFetch = vi.fn<typeof fetch>(async (input) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      if (url.endsWith("/models")) {
        return openaiModelsResponse([
          { id: "qwen4-35b-a3b", type: "llm" },
          { id: "whisper-large-v3", type: "asr" },
        ]);
      }
      if (url.endsWith("/audio/transcriptions")) {
        return jsonResponse({ text: "transcribed via whisper" });
      }
      throw new Error(`unexpected URL: ${url}`);
    });

    const router = pelen({
      providers: [
        openaiCompatible({
          id: "local-ai",
          baseURL: "http://127.0.0.1:8000/v1",
          defaultModel: "qwen4-35b-a3b",
          fetch: localFetch,
        }),
      ],
      transcription: { routes: ["local-ai"] },
      env: {},
    });

    const status = await router.transcriptionSettings!.status();
    expect(status.catalog.map((m) => m.id)).toEqual(["whisper-large-v3"]);
    expect(status.routes).toEqual([{ provider: "local-ai", model: "whisper-large-v3" }]);
    expect(router.transcriptionSettings!.allows({ provider: "local-ai", model: "qwen4-35b-a3b" })).toBe(false);
    expect(router.transcriptionSettings!.allows({ provider: "local-ai", model: "whisper-large-v3" })).toBe(true);

    // Unpinned transcribe() must send whisper-large-v3, never qwen4-35b-a3b.
    const result = await router.transcribe({ audio: SAMPLE_AUDIO, mimeType: "audio/wav" });
    expect(result.route).toEqual({ provider: "local-ai", model: "whisper-large-v3" });
  });

  it("evicts cached live STT inventory when a provider credential is removed (F2)", async () => {
    let apiKey: string | undefined = "sk-key-active";
    const openaiFetch = vi.fn<typeof fetch>(async () =>
      openaiModelsResponse(["gpt-6-transcribe"]),
    );

    const router = pelen({
      providers: [
        openai({
          defaultModel: "gpt-6-luna",
          credentialSource: async () => apiKey,
          fetch: openaiFetch,
        }),
      ],
      env: {},
    });

    const active = await router.transcriptionSettings!.status();
    expect(active.catalog.map((m) => m.id)).toEqual(["gpt-6-transcribe"]);
    expect(router.transcriptionSettings!.allows({ provider: "openai", model: "gpt-6-transcribe" })).toBe(true);

    // Remove the credential -> status() must evict the old live cache with zero extra network calls.
    apiKey = undefined;
    const unconfigured = await router.transcriptionSettings!.status();
    expect(openaiFetch).toHaveBeenCalledTimes(1);
    expect(unconfigured.providers[0]?.configured).toBe(false);
    expect(unconfigured.catalog.map((m) => m.id)).toContain("gpt-4o-mini-transcribe");
    expect(unconfigured.catalog.map((m) => m.id)).not.toContain("gpt-6-transcribe");
    expect(router.transcriptionSettings!.allows({ provider: "openai", model: "gpt-6-transcribe" })).toBe(false);
    expect(router.transcriptionSettings!.allows({ provider: "openai", model: "gpt-4o-mini-transcribe" })).toBe(true);
  });

  it("routes bare provider steps in transcription.routes to the live-discovered default and rejects zero-STT providers (F3, F4)", async () => {
    const seenModels: string[] = [];
    const openaiFetch = vi.fn<typeof fetch>(async (input, init) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      if (url.endsWith("/models")) {
        return openaiModelsResponse(["gpt-6-luna", "gpt-6-transcribe"]);
      }
      if (url.endsWith("/audio/transcriptions")) {
        const form = init?.body as FormData;
        seenModels.push(String(form.get("model") ?? ""));
        return jsonResponse({ text: "novel transcript" });
      }
      throw new Error(`unexpected URL: ${url}`);
    });

    const router = pelen({
      providers: [openai({ defaultModel: "gpt-6-luna", apiKey: "sk-openai", fetch: openaiFetch })],
      transcription: { routes: ["openai"] },
      env: {},
    });

    const status = await router.transcriptionSettings!.status();
    expect(status.routes).toEqual([{ provider: "openai", model: "gpt-6-transcribe" }]);
    const result = await router.transcribe({ audio: SAMPLE_AUDIO, mimeType: "audio/wav" });
    expect(result.route).toEqual({ provider: "openai", model: "gpt-6-transcribe" });
    expect(seenModels).toEqual(["gpt-6-transcribe"]);

    // When live discovery confirms zero STT models for a provider, unpinned transcribe() must not
    // silently fall back to the static catalog model.
    const chatOnlyFetch = vi.fn<typeof fetch>(async (input) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      if (url.endsWith("/models")) {
        return openaiModelsResponse(["gpt-6-luna"]);
      }
      throw new Error(`must not call ${url}`);
    });
    const chatOnlyRouter = pelen({
      providers: [openai({ defaultModel: "gpt-6-luna", apiKey: "sk-openai", fetch: chatOnlyFetch })],
      env: {},
    });
    const emptyStatus = await chatOnlyRouter.transcriptionSettings!.status();
    expect(emptyStatus.routes).toEqual([]);
    await expect(
      chatOnlyRouter.transcribe({ audio: SAMPLE_AUDIO, mimeType: "audio/wav" }),
    ).rejects.toMatchObject({ code: "unsupported_capability" });
  });

  it("classifies *-transcription* model IDs and avoids raw models/ labels on Gemini (F5, F6)", async () => {
    const compatFetch = vi.fn<typeof fetch>(async () =>
      openaiModelsResponse(["acme-transcription-v1", "audio-transcription-large", "qwen4-35b-a3b"]),
    );
    const geminiFetch = vi.fn<typeof fetch>(async () =>
      jsonResponse({
        models: [
          {
            name: "models/gemini-4-hydrogen",
            supportedGenerationMethods: ["generateContent"],
          },
        ],
      }),
    );

    const router = pelen({
      providers: [
        openaiCompatible({
          id: "asr-box",
          baseURL: "http://127.0.0.1:8000/v1",
          defaultModel: "qwen4-35b-a3b",
          fetch: compatFetch,
        }),
        gemini({ defaultModel: "gemini-4-hydrogen", apiKey: "gm-key", fetch: geminiFetch }),
      ],
      env: {},
    });

    const status = await router.transcriptionSettings!.status();
    expect(status.catalog.filter((m) => m.provider === "asr-box").map((m) => m.id)).toEqual([
      "acme-transcription-v1",
      "audio-transcription-large",
    ]);
    const geminiEntry = status.catalog.find((m) => m.provider === "gemini");
    expect(geminiEntry?.id).toBe("gemini-4-hydrogen");
    expect(geminiEntry?.label).toBe("gemini-4-hydrogen");
    expect(geminiEntry?.label).not.toContain("models/");
  });

  it("keeps custom provider status() and allows() aligned after a transient listModels failure (F7)", async () => {
    let failListing = false;
    const customTransport: Transport = {
      complete: async () => { throw new Error("unused"); },
      stream: () => { throw new Error("unused"); },
      transcribe: async (req) => ({ text: "ok", route: req.route }),
      listModels: async () => {
        if (failListing) throw new Error("temporary listing outage");
        return [{ id: "whisper-custom-1" }];
      },
    };

    const router = pelen({
      providers: [custom({ id: "my-custom", defaultModel: "fallback-stt", transport: customTransport })],
    });

    const live = await router.transcriptionSettings!.status();
    expect(live.catalog.map((m) => m.id)).toEqual(["whisper-custom-1"]);
    expect(router.transcriptionSettings!.allows({ provider: "my-custom", model: "whisper-custom-1" })).toBe(true);

    failListing = true;
    const degraded = await router.transcriptionSettings!.status();
    expect(degraded.catalog.map((m) => m.id)).toEqual(["fallback-stt"]);
    expect(router.transcriptionSettings!.allows({ provider: "my-custom", model: "fallback-stt" })).toBe(true);
    expect(router.transcriptionSettings!.allows({ provider: "my-custom", model: "whisper-custom-1" })).toBe(false);
  });

  it("validates audio before discovery and falls back to cold compatible ASR when cloud fails or is cooled down (F8)", async () => {
    const now = 1_700_000_000_000;
    const clock = testClock({ start: now });
    const cooldowns = memoryCooldownStore({ now: () => clock.now() });
    const openaiFetch = vi.fn<typeof fetch>(async () => jsonResponse({ error: { message: "down" } }, 503));
    const speachesFetch = vi.fn<typeof fetch>(async (input) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      if (url.endsWith("/models")) {
        return openaiModelsResponse(["whisper-large-v3"]);
      }
      if (url.endsWith("/audio/transcriptions")) {
        return jsonResponse({ text: "rescued by speaches" });
      }
      throw new Error(`unexpected URL: ${url}`);
    });

    const router = pelen({
      providers: [
        openai({ defaultModel: "gpt-6-luna", apiKey: "sk-openai", fetch: openaiFetch }),
        openaiCompatible({
          id: "speaches",
          baseURL: "http://127.0.0.1:8000/v1",
          defaultModel: "unused",
          fetch: speachesFetch,
        }),
      ],
      cooldowns,
      clock,
      env: {},
    });

    // Invalid empty audio must fail before any discovery fetch.
    await expect(
      router.transcribe({ audio: new Uint8Array(0), mimeType: "audio/wav" }),
    ).rejects.toMatchObject({ code: "invalid_request" });
    expect(openaiFetch).not.toHaveBeenCalled();
    expect(speachesFetch).not.toHaveBeenCalled();

    // Cold router where openai returns 503 -> discovers speaches and succeeds!
    const result = await router.transcribe({ audio: SAMPLE_AUDIO, mimeType: "audio/wav" });
    expect(result).toEqual({
      text: "rescued by speaches",
      route: { provider: "speaches", model: "whisper-large-v3" },
    });
  });

  it("backs off repeated non-refresh discovery probes for unreachable servers and degrades cleanly under short timeoutMs (F9)", async () => {
    const clock = testClock();
    const offlineFetch = vi.fn<typeof fetch>(async () => {
      throw new TypeError("fetch failed: ECONNREFUSED");
    });

    const router = pelen({
      providers: [
        lmstudio({ defaultModel: "qwen4-35b-a3b", fetch: offlineFetch }),
        openai({ defaultModel: "gpt-6-luna", apiKey: "sk-openai", fetch: offlineFetch }),
      ],
      clock,
      timeoutMs: 1_000,
      env: {},
    });

    const first = await router.transcriptionSettings!.status();
    expect(first.providers.map((p) => p.provider)).toEqual(["openai"]);
    const callsAfterFirst = offlineFetch.mock.calls.length;

    // Immediate second non-refresh status() hits the 30s failure backoff instead of re-probing.
    await router.transcriptionSettings!.status();
    expect(offlineFetch.mock.calls.length).toBe(callsAfterFirst);

    // Explicit refresh: true bypasses the non-refresh failure backoff.
    await router.transcriptionSettings!.status({ refresh: true });
    expect(offlineFetch.mock.calls.length).toBeGreaterThan(callsAfterFirst);
  });

  it("lazily probes bare openai-compatible fallback steps on cold failure/budget-block and skips chat-only middle steps (R2-F1)", async () => {
    const localTranscriptions: string[] = [];
    const openaiFetch = vi.fn<typeof fetch>(async () => jsonResponse({ error: { message: "down" } }, 503));
    const localFetch = vi.fn<typeof fetch>(async (input, init) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      if (url.endsWith("/models")) {
        return openaiModelsResponse([
          { id: "qwen4-35b-a3b", type: "llm" },
          { id: "whisper-large-v3", type: "asr" },
        ]);
      }
      if (url.endsWith("/audio/transcriptions")) {
        const form = init?.body as FormData;
        localTranscriptions.push(String(form.get("model") ?? ""));
        return jsonResponse({ text: "from local whisper" });
      }
      throw new Error(`unexpected local URL: ${url}`);
    });

    const fallbacks: FallbackEvent[] = [];
    const router = pelen({
      providers: [
        openai({ defaultModel: "gpt-6-luna", apiKey: "sk-openai", fetch: openaiFetch }),
        openaiCompatible({
          id: "local-ai",
          baseURL: "http://127.0.0.1:8000/v1",
          defaultModel: "qwen4-35b-a3b",
          fetch: localFetch,
        }),
      ],
      transcription: { routes: ["openai", "local-ai"] },
      hooks: { onFallback: (ev) => fallbacks.push(ev) },
      env: {},
    });

    const result = await router.transcribe({ audio: SAMPLE_AUDIO, mimeType: "audio/wav" });
    expect(result).toEqual({
      text: "from local whisper",
      route: { provider: "local-ai", model: "whisper-large-v3" },
    });
    expect(localTranscriptions).toEqual(["whisper-large-v3"]);
    expect(fallbacks).toHaveLength(1);
    expect(fallbacks[0]?.to).toEqual({ provider: "local-ai", model: "whisper-large-v3" });

    // Middle chat-only bare compatible step must be skipped cleanly in favor of gemini.
    const chatOnlyLocal = vi.fn<typeof fetch>(async (input) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      if (url.endsWith("/models")) return openaiModelsResponse([{ id: "qwen4-35b-a3b", type: "llm" }]);
      throw new Error(`must not transcribe on chat-only local: ${url}`);
    });
    const geminiFetch = vi.fn<typeof fetch>(async () =>
      jsonResponse({
        candidates: [{ content: { role: "model", parts: [{ text: "from gemini" }] }, finishReason: "STOP" }],
      }),
    );
    const middleRouter = pelen({
      providers: [
        openai({ defaultModel: "gpt-6-luna", apiKey: "sk-openai", fetch: openaiFetch }),
        openaiCompatible({
          id: "local-chat",
          baseURL: "http://127.0.0.1:8001/v1",
          defaultModel: "qwen4-35b-a3b",
          fetch: chatOnlyLocal,
        }),
        gemini({ defaultModel: "gemini-4-hydrogen", apiKey: "gm-key", fetch: geminiFetch }),
      ],
      transcription: { routes: ["openai", "local-chat", "gemini"] },
      env: {},
    });

    const rescued = await middleRouter.transcribe({ audio: SAMPLE_AUDIO, mimeType: "audio/wav" });
    expect(rescued).toEqual({
      text: "from gemini",
      route: { provider: "gemini", model: "gemini-2.5-flash" },
    });
  });

  it("probes only compatible ASR servers during fallback so a hanging cloud provider does not block discovery (R2-F2)", async () => {
    const clock = testClock();
    const cooldowns = memoryCooldownStore({ now: () => clock.now() });
    await cooldowns.set({
      key: "openai",
      provider: "openai",
      reason: "rate_limited",
      until: clock.now() + 60_000,
    });
    // Hanging openai fetch must never be called for /v1/models when falling back to speaches.
    const hangingOpenaiFetch = vi.fn<typeof fetch>((_input, init) =>
      new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError")), {
          once: true,
        });
      }),
    );
    const speachesFetch = vi.fn<typeof fetch>(async (input) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      if (url.endsWith("/models")) return openaiModelsResponse(["whisper-large-v3"]);
      if (url.endsWith("/audio/transcriptions")) return jsonResponse({ text: "fast speaches" });
      throw new Error(`unexpected URL: ${url}`);
    });

    const router = pelen({
      providers: [
        openai({ defaultModel: "gpt-6-luna", apiKey: "sk-openai", fetch: hangingOpenaiFetch }),
        openaiCompatible({
          id: "speaches",
          baseURL: "http://127.0.0.1:8000/v1",
          defaultModel: "unused",
          fetch: speachesFetch,
        }),
      ],
      cooldowns,
      clock,
      timeoutMs: 300,
      env: {},
    });

    const result = await router.transcribe({ audio: SAMPLE_AUDIO, mimeType: "audio/wav" });
    expect(result).toEqual({
      text: "fast speaches",
      route: { provider: "speaches", model: "whisper-large-v3" },
    });
    expect(hangingOpenaiFetch).not.toHaveBeenCalled();
  });

  it("keeps status() and allows() aligned on hanging discovery under short timeoutMs (cold and stale cache) and on 404 unsupported (R2-F3, R2-F4, R2-F6)", async () => {
    const clock = testClock();
    let mode: "live" | "hang" | "unsupported" = "hang";
    const openaiFetch = vi.fn<typeof fetch>((_input, init) => {
      if (mode === "live") {
        return Promise.resolve(openaiModelsResponse(["gpt-6-transcribe"]));
      }
      if (mode === "unsupported") {
        return Promise.resolve(jsonResponse({ error: { message: "not found" } }, 404));
      }
      return new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError")), {
          once: true,
        });
      });
    });

    const router = pelen({
      providers: [
        openai({ defaultModel: "gpt-6-luna", apiKey: "sk-openai", timeoutMs: 120, fetch: openaiFetch }),
      ],
      clock,
      timeoutMs: 50,
      env: {},
    });

    let saved: AiVoiceOverride | null = null;
    const service = createAiSettingsService({
      router,
      getVoiceOverride: () => saved,
      setVoiceOverride: (_ctx, next) => {
        saved = next;
      },
    });
    const handler = createAiSettingsVoiceHandler({ service });

    // 1. Cold hanging fetch under short timeoutMs (50ms) degrades cleanly to static fallback.
    const cold = await router.transcriptionSettings!.status({ timeoutMs: 50 });
    expect(cold.catalog.map((m) => m.id)).toContain("gpt-4o-mini-transcribe");
    expect(router.transcriptionSettings!.allows({ provider: "openai", model: "gpt-4o-mini-transcribe" })).toBe(true);

    // 2. Live refresh succeeds with novel gpt-6-transcribe.
    mode = "live";
    const live = await router.transcriptionSettings!.status({ refresh: true });
    expect(live.catalog.map((m) => m.id)).toEqual(["gpt-6-transcribe"]);

    // 3. Past FRESH_MS (< STALE_MS), hanging refresh under tight timeoutMs reuses stale live cache
    // so status() and allows() stay aligned and PUT /ai/settings/voice accepts gpt-6-transcribe.
    clock.advance(6 * 60_000);
    mode = "hang";
    const staleStatus = await router.transcriptionSettings!.status({ timeoutMs: 50 });
    expect(staleStatus.catalog.map((m) => m.id)).toEqual(["gpt-6-transcribe"]);
    expect(router.transcriptionSettings!.allows({ provider: "openai", model: "gpt-6-transcribe" })).toBe(true);
    const putStale = await handler(
      new Request("https://app.example/api/ai/settings/voice", {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ provider: "openai", model: "gpt-6-transcribe" }),
      }),
    );
    expect(putStale.status).toBe(200);
    expect(saved).toEqual({ provider: "openai", model: "gpt-6-transcribe" });

    // 4. HTTP 404 (unsupported) on explicit refresh evicts active.success so status() and allows()
    // both fall back to static catalog and PUT accepts gpt-4o-mini-transcribe.
    clock.advance(10_000);
    mode = "unsupported";
    const after404 = await router.transcriptionSettings!.status({ refresh: true });
    expect(after404.catalog.map((m) => m.id)).toContain("gpt-4o-mini-transcribe");
    expect(router.transcriptionSettings!.allows({ provider: "openai", model: "gpt-6-transcribe" })).toBe(false);
    expect(router.transcriptionSettings!.allows({ provider: "openai", model: "gpt-4o-mini-transcribe" })).toBe(true);
    const putFallback = await handler(
      new Request("https://app.example/api/ai/settings/voice", {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ provider: "openai", model: "gpt-4o-mini-transcribe" }),
      }),
    );
    expect(putFallback.status).toBe(200);
  });

  it("enforces policy.maxAttempts, monotonic attempt numbering, and hooks.onFallback across lazy compatible expansion (R2-F5)", async () => {
    const openaiFetch = vi.fn<typeof fetch>(async () => jsonResponse({ error: { message: "down" } }, 503));
    const speachesFetch = vi.fn<typeof fetch>(async (input) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      if (url.endsWith("/models")) return openaiModelsResponse(["whisper-large-v3"]);
      if (url.endsWith("/audio/transcriptions")) return jsonResponse({ text: "speaches ok" });
      throw new Error(`unexpected URL: ${url}`);
    });

    // 1. maxAttempts: 1 must stop after openai fails without attempting speaches.
    const cappedRouter = pelen({
      providers: [
        openai({ defaultModel: "gpt-6-luna", apiKey: "sk-openai", fetch: openaiFetch }),
        openaiCompatible({
          id: "speaches",
          baseURL: "http://127.0.0.1:8000/v1",
          defaultModel: "unused",
          fetch: speachesFetch,
        }),
      ],
      policy: { maxAttempts: 1 },
      env: {},
    });
    await expect(
      cappedRouter.transcribe({ audio: SAMPLE_AUDIO, mimeType: "audio/wav" }),
    ).rejects.toBeInstanceOf(RoutesExhaustedError);
    expect(speachesFetch).not.toHaveBeenCalled();

    // 2. With default maxAttempts, attempt numbers stay monotonic (1 -> 2) and onFallback fires.
    const events: RouterEvent[] = [];
    const fallbacks: FallbackEvent[] = [];
    const fallbackRouter = pelen({
      providers: [
        openai({ defaultModel: "gpt-6-luna", apiKey: "sk-openai", fetch: openaiFetch }),
        openaiCompatible({
          id: "speaches",
          baseURL: "http://127.0.0.1:8000/v1",
          defaultModel: "unused",
          fetch: speachesFetch,
        }),
      ],
      hooks: {
        onEvent: (ev) => events.push(ev),
        onFallback: (ev) => fallbacks.push(ev),
      },
      env: {},
    });

    const result = await fallbackRouter.transcribe({ audio: SAMPLE_AUDIO, mimeType: "audio/wav" });
    expect(result).toEqual({
      text: "speaches ok",
      route: { provider: "speaches", model: "whisper-large-v3" },
    });
    await new Promise((resolve) => setTimeout(resolve, 0));
    const attemptStarts = events
      .filter((ev): ev is Extract<RouterEvent, { type: "attempt-start" }> => ev.type === "attempt-start")
      .map((ev) => [ev.attempt, `${ev.route.provider}/${ev.route.model}`]);
    expect(attemptStarts).toEqual([
      [1, "openai/gpt-4o-mini-transcribe"],
      [2, "speaches/whisper-large-v3"],
    ]);
    expect(fallbacks).toHaveLength(1);
    expect(fallbacks[0]).toMatchObject({
      from: { provider: "openai", model: "gpt-4o-mini-transcribe" },
      to: { provider: "speaches", model: "whisper-large-v3" },
      reason: "provider_unavailable",
    });
  });

  it("preserves provider-prefixed explicit models and blocks warm-cached chat-only bare targets (R3-F1, R3-F2)", async () => {
    const seenModels: string[] = [];
    const localFetch = vi.fn<typeof fetch>(async (input, init) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      if (url.endsWith("/models")) {
        return openaiModelsResponse([{ id: "qwen4-35b-a3b", type: "llm" }]);
      }
      if (url.endsWith("/audio/transcriptions")) {
        const form = init?.body as FormData;
        seenModels.push(String(form.get("model") ?? ""));
        return jsonResponse({ text: "custom asr ok" });
      }
      throw new Error(`unexpected URL: ${url}`);
    });

    const router = pelen({
      providers: [
        openaiCompatible({
          id: "local-ai",
          baseURL: "http://127.0.0.1:8000/v1",
          defaultModel: "qwen4-35b-a3b",
          fetch: localFetch,
        }),
      ],
      transcription: { routes: ["local-ai"] },
      env: {},
    });

    // R3-F1: provider-prefixed explicit model without request.provider must be sent verbatim.
    const explicit = await router.transcribe({
      audio: SAMPLE_AUDIO,
      mimeType: "audio/wav",
      model: "local-ai/custom-asr",
    });
    expect(explicit).toEqual({
      text: "custom asr ok",
      route: { provider: "local-ai", model: "custom-asr" },
    });
    expect(seenModels).toEqual(["custom-asr"]);

    // R3-F2: once local-ai caches 0 STT models, both cold and warm provider-only calls must reject.
    await expect(
      router.transcribe({ audio: SAMPLE_AUDIO, mimeType: "audio/wav", provider: "local-ai" }),
    ).rejects.toMatchObject({ code: "unsupported_capability" });
    await expect(
      router.transcribe({ audio: SAMPLE_AUDIO, mimeType: "audio/wav", provider: "local-ai" }),
    ).rejects.toMatchObject({ code: "unsupported_capability" });
    expect(seenModels).toEqual(["custom-asr"]);
  });

  it("skips cooled-down/budget-blocked hanging compatible servers, resolves fallback:false leading bare steps, and bounds multi-peer discovery (R3-F3, R3-F4, R3-F6, R3-F7)", async () => {
    const clock = testClock();
    const cooldowns = memoryCooldownStore({ now: () => clock.now() });
    await cooldowns.set({
      key: "local-hang",
      provider: "local-hang",
      reason: "timeout",
      until: clock.now() + 60_000,
    });
    const hangingFetch = vi.fn<typeof fetch>((_input, init) =>
      new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError")), {
          once: true,
        });
      }),
    );
    const openaiOkFetch = vi.fn<typeof fetch>(async () => jsonResponse({ text: "openai ok" }));

    // R3-F3: cooled-down hanging bare compatible server must be skipped without /v1/models probe.
    const cooledRouter = pelen({
      providers: [
        openaiCompatible({
          id: "local-hang",
          baseURL: "http://127.0.0.1:8000/v1",
          defaultModel: "qwen4-35b-a3b",
          fetch: hangingFetch,
        }),
        openai({ defaultModel: "gpt-6-luna", apiKey: "sk-openai", fetch: openaiOkFetch }),
      ],
      transcription: { routes: ["local-hang", "openai"] },
      cooldowns,
      clock,
      timeoutMs: 200,
      env: {},
    });
    const cooledRes = await cooledRouter.transcribe({ audio: SAMPLE_AUDIO, mimeType: "audio/wav" });
    expect(cooledRes).toEqual({
      text: "openai ok",
      route: { provider: "openai", model: "gpt-4o-mini-transcribe" },
    });
    expect(hangingFetch).not.toHaveBeenCalled();

    // R3-F4: cold fallback:false with leading chat-only bare compatible step skips it just like warm call.
    const chatOnlyFetch = vi.fn<typeof fetch>(async (input) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      if (url.endsWith("/models")) return openaiModelsResponse([{ id: "qwen4-35b-a3b", type: "llm" }]);
      throw new Error(`must not transcribe on chat-only server: ${url}`);
    });
    const noFallbackRouter = pelen({
      providers: [
        openaiCompatible({
          id: "local-chat",
          baseURL: "http://127.0.0.1:8001/v1",
          defaultModel: "qwen4-35b-a3b",
          fetch: chatOnlyFetch,
        }),
        openai({ defaultModel: "gpt-6-luna", apiKey: "sk-openai", fetch: openaiOkFetch }),
      ],
      transcription: { routes: ["local-chat", "openai"] },
      env: {},
    });
    const coldNoFallback = await noFallbackRouter.transcribe({
      audio: SAMPLE_AUDIO,
      mimeType: "audio/wav",
      fallback: false,
    });
    const warmNoFallback = await noFallbackRouter.transcribe({
      audio: SAMPLE_AUDIO,
      mimeType: "audio/wav",
      fallback: false,
    });
    expect(coldNoFallback).toEqual({
      text: "openai ok",
      route: { provider: "openai", model: "gpt-4o-mini-transcribe" },
    });
    expect(warmNoFallback).toEqual(coldNoFallback);

    // R3-F6: two unprobed compatible peers where one hangs under timeoutMs <= 5000 must still
    // let the healthy peer succeed within the remaining budget.
    const speachesFetch = vi.fn<typeof fetch>(async (input) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      if (url.endsWith("/models")) return openaiModelsResponse(["whisper-large-v3"]);
      if (url.endsWith("/audio/transcriptions")) return jsonResponse({ text: "peer ok" });
      throw new Error(`unexpected URL: ${url}`);
    });
    const multiPeerRouter = pelen({
      providers: [
        lmstudio({ defaultModel: "qwen4-35b-a3b", fetch: hangingFetch }),
        openaiCompatible({
          id: "speaches",
          baseURL: "http://127.0.0.1:8002/v1",
          defaultModel: "unused",
          fetch: speachesFetch,
        }),
      ],
      timeoutMs: 300,
      env: {},
    });
    const peerResult = await multiPeerRouter.transcribe({ audio: SAMPLE_AUDIO, mimeType: "audio/wav" });
    expect(peerResult).toEqual({
      text: "peer ok",
      route: { provider: "speaches", model: "whisper-large-v3" },
    });

    // R3-F7: budget-enforced cloud provider skips cleanly and lazily probes bare compatible fallback.
    const ledger = memoryUsageLedger();
    await ledger.record({
      provider: "openai",
      model: "gpt-4o-mini-transcribe",
      inputTokens: 100,
      outputTokens: 100,
      estimatedCostUsd: 5,
      timestamp: clock.now(),
      pricingKnown: true,
      tokensReported: true,
    });
    const openaiBudgetSpy = vi.fn<typeof fetch>(async () => {
      throw new Error("budget-blocked openai must not be called");
    });
    const budgetRouter = pelen({
      providers: [
        openai({ defaultModel: "gpt-6-luna", apiKey: "sk-openai", fetch: openaiBudgetSpy }),
        openaiCompatible({
          id: "local-asr",
          baseURL: "http://127.0.0.1:8003/v1",
          defaultModel: "qwen4-35b-a3b",
          fetch: speachesFetch,
        }),
      ],
      transcription: { routes: ["openai", "local-asr"] },
      usage: ledger,
      budget: { mode: "enforce", providerCapsUsd: { openai: 1 } },
      clock,
      env: {},
    });
    const budgetResult = await budgetRouter.transcribe({ audio: SAMPLE_AUDIO, mimeType: "audio/wav" });
    expect(budgetResult).toEqual({
      text: "peer ok",
      route: { provider: "local-asr", model: "whisper-large-v3" },
    });
    expect(openaiBudgetSpy).not.toHaveBeenCalled();
  });

  it("keeps custom provider status() and allows() aligned when listModels hangs under a tight timeout (R3-F5)", async () => {
    let hang = false;
    const transport: Transport = {
      complete: async () => { throw new Error("unused"); },
      stream: () => { throw new Error("unused"); },
      transcribe: async (req) => ({ text: "ok", route: req.route }),
      listModels: ({ signal }) => {
        if (!hang) return Promise.resolve([{ id: "whisper-custom-1" }]);
        return new Promise((_resolve, reject) => {
          signal.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError")), {
            once: true,
          });
        });
      },
    };

    const router = pelen({
      providers: [custom({ id: "my-custom", defaultModel: "fallback-stt", transport })],
      timeoutMs: 50,
    });
    let saved: AiVoiceOverride | null = null;
    const service = createAiSettingsService({
      router,
      getVoiceOverride: () => saved,
      setVoiceOverride: (_ctx, next) => {
        saved = next;
      },
    });
    const handler = createAiSettingsVoiceHandler({ service });

    const first = await router.transcriptionSettings!.status();
    expect(first.catalog.map((m) => m.id)).toEqual(["whisper-custom-1"]);

    hang = true;
    const timedOut = await router.transcriptionSettings!.status({ timeoutMs: 50 });
    expect(timedOut.catalog.map((m) => m.id)).toEqual(["fallback-stt"]);
    expect(router.transcriptionSettings!.allows({ provider: "my-custom", model: "fallback-stt" })).toBe(true);
    expect(router.transcriptionSettings!.allows({ provider: "my-custom", model: "whisper-custom-1" })).toBe(false);

    const put = await handler(
      new Request("https://app.example/api/ai/settings/voice", {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ provider: "my-custom", model: "fallback-stt" }),
      }),
    );
    expect(put.status).toBe(200);
    expect(saved).toEqual({ provider: "my-custom", model: "fallback-stt" });
  });
});

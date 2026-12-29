import { describe, expect, it, vi } from "vitest";
import {
  KNOWN_TRANSCRIPTION_MODELS,
  PelenError,
  RoutesExhaustedError,
  anthropic,
  custom,
  gemini,
  lmstudio,
  memoryCooldownStore,
  openai,
  openaiCompatible,
  opencodeGo,
  pelen,
  type SpeechTranscriber,
  type TranscriptionModelDefinition,
  type TranscriptionRequest,
  type TranscriptionResult,
  type TranscriptionRoute,
  type Transport,
} from "../../src/ai/index.js";

const SAMPLE_AUDIO = new Uint8Array([0x52, 0x49, 0x46, 0x46, 0x24, 0x00, 0x00, 0x00, 0x57, 0x41, 0x56, 0x45]);

function jsonResponse(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", ...headers },
  });
}

describe("KNOWN_TRANSCRIPTION_MODELS", () => {
  it("lists curated OpenAI and Gemini transcription models and is deep-frozen", () => {
    expect(Object.isFrozen(KNOWN_TRANSCRIPTION_MODELS)).toBe(true);
    expect(Object.isFrozen(KNOWN_TRANSCRIPTION_MODELS.openai)).toBe(true);
    expect(Object.isFrozen(KNOWN_TRANSCRIPTION_MODELS.gemini)).toBe(true);

    expect(KNOWN_TRANSCRIPTION_MODELS.openai.map((m: TranscriptionModelDefinition) => m.id)).toEqual([
      "gpt-4o-mini-transcribe",
      "gpt-4o-transcribe",
      "whisper-1",
    ]);
    expect(KNOWN_TRANSCRIPTION_MODELS.openai.find((m) => m.default)?.id).toBe("gpt-4o-mini-transcribe");

    expect(KNOWN_TRANSCRIPTION_MODELS.gemini.map((m: TranscriptionModelDefinition) => m.id)).toEqual([
      "gemini-2.5-flash",
      "gemini-2.5-flash-lite",
    ]);
    expect(KNOWN_TRANSCRIPTION_MODELS.gemini.find((m) => m.default)?.id).toBe("gemini-2.5-flash");
  });
});

describe("router.transcribe - OpenAI & OpenAI-compatible adapters", () => {
  it("transcribes audio via OpenAI audio.transcriptions.create using the existing openai SDK", async () => {
    let seenUrl = "";
    let seenAuth = "";
    let seenModel = "";
    let seenLanguage = "";
    let seenPrompt = "";
    let seenFileName = "";
    let seenFileType = "";
    let seenFileBytes: Uint8Array | undefined;

    const fakeFetch: typeof fetch = async (input, init) => {
      seenUrl = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      const headers = new Headers(init?.headers);
      seenAuth = headers.get("authorization") ?? "";
      const form = init?.body as FormData;
      seenModel = String(form.get("model") ?? "");
      seenLanguage = String(form.get("language") ?? "");
      seenPrompt = String(form.get("prompt") ?? "");
      const file = form.get("file") as File;
      seenFileName = file.name;
      seenFileType = file.type;
      seenFileBytes = new Uint8Array(await file.arrayBuffer());
      return jsonResponse({
        text: "Hello from OpenAI",
        usage: { type: "tokens", input_tokens: 42, output_tokens: 7, total_tokens: 49 },
      });
    };

    const router = pelen({
      providers: [
        openai({
          defaultModel: "gpt-6.2-sol",
          allow: ["gpt-6.2-sol"], // Chat allowlist must not block STT models
          apiKey: "sk-test-openai-secret",
          fetch: fakeFetch,
        }),
      ],
    });
    const transcriber: SpeechTranscriber = router;

    const req: TranscriptionRequest = {
      audio: SAMPLE_AUDIO,
      mimeType: "audio/wav; codecs=1",
      filename: "clip.wav",
      language: "en-US",
      prompt: "Pelen transcription",
    };
    const result: TranscriptionResult = await transcriber.transcribe(req);

    expect(seenUrl).toBe("https://api.openai.com/v1/audio/transcriptions");
    expect(seenAuth).toBe("Bearer sk-test-openai-secret");
    expect(seenModel).toBe("gpt-4o-mini-transcribe");
    expect(seenLanguage).toBe("en");
    expect(seenPrompt).toBe("Pelen transcription");
    expect(seenFileName).toBe("clip.wav");
    expect(seenFileType).toBe("audio/wav");
    expect(seenFileBytes).toEqual(SAMPLE_AUDIO);

    expect(result).toEqual({
      text: "Hello from OpenAI",
      route: { provider: "openai", model: "gpt-4o-mini-transcribe" },
      usage: { inputTokens: 42, outputTokens: 7, totalTokens: 49 },
    });
  });

  it("transcribes audio via OpenAI-compatible provider against custom baseURL (Groq / Voicebox / Speaches)", async () => {
    let seenUrl = "";
    let seenAuth = "";
    let seenModel = "";

    const fakeFetch: typeof fetch = async (input, init) => {
      seenUrl = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      seenAuth = new Headers(init?.headers).get("authorization") ?? "";
      const form = init?.body as FormData;
      seenModel = String(form.get("model") ?? "");
      return jsonResponse({
        text: "Local whisper transcript",
        language: "de",
        duration: 3.5,
      });
    };

    const router = pelen()
      .use(
        openaiCompatible({
          id: "voicebox",
          baseURL: "http://127.0.0.1:8000/v1",
          defaultModel: "whisper-large-v3-turbo",
          fetch: fakeFetch,
        }),
      )
      .build();

    const result = await router.transcribe({
      audio: new Blob([SAMPLE_AUDIO], { type: "audio/webm;codecs=opus" }),
      provider: "voicebox",
    });

    expect(seenUrl).toBe("http://127.0.0.1:8000/v1/audio/transcriptions");
    expect(seenAuth).toBe("Bearer local");
    expect(seenModel).toBe("whisper-large-v3-turbo");
    expect(result).toEqual({
      text: "Local whisper transcript",
      route: { provider: "voicebox", model: "whisper-large-v3-turbo" },
      language: "de",
      durationSec: 3.5,
    });
  });

  it("resolves credentials via EnvSource and CredentialSource for transcription", async () => {
    let seenAuth = "";
    const fakeFetch: typeof fetch = async (_input, init) => {
      seenAuth = new Headers(init?.headers).get("authorization") ?? "";
      return jsonResponse({ text: "from credential source" });
    };

    const router = pelen({
      providers: [
        openai({
          defaultModel: "gpt-6-luna",
          credentialSource: async () => "sk-vault-secret",
          fetch: fakeFetch,
        }),
      ],
      env: {},
    });

    const result = await router.transcribe({ audio: SAMPLE_AUDIO, mimeType: "audio/wav" });
    expect(seenAuth).toBe("Bearer sk-vault-secret");
    expect(result.text).toBe("from credential source");
  });
});

describe("router.transcribe - Google Gemini adapter", () => {
  it("transcribes audio via Gemini generateContent with inlineData and verbatim prompt", async () => {
    let seenUrl = "";
    let seenKey = "";
    let seenBody: Record<string, unknown> | undefined;

    const fakeFetch: typeof fetch = async (input, init) => {
      seenUrl = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      seenKey = new Headers(init?.headers).get("x-goog-api-key") ?? "";
      seenBody = JSON.parse(String(init?.body)) as Record<string, unknown>;
      return jsonResponse({
        candidates: [
          {
            content: {
              role: "model",
              parts: [{ text: "  Hallo Welt aus Gemini  " }],
            },
            finishReason: "STOP",
          },
        ],
        usageMetadata: {
          promptTokenCount: 100,
          candidatesTokenCount: 12,
          totalTokenCount: 112,
        },
      });
    };

    const router = pelen({
      providers: [
        gemini({
          defaultModel: "gemini-4-hydrogen",
          apiKey: "gm-test-secret",
          fetch: fakeFetch,
        }),
      ],
    });

    const result = await router.transcribe({
      audio: SAMPLE_AUDIO,
      mimeType: "audio/webm;codecs=opus",
      language: "de-DE",
      prompt: "Proper noun: Pelen",
    });

    expect(seenUrl).toBe(
      "https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent",
    );
    expect(seenUrl).not.toContain("gm-test-secret");
    expect(seenKey).toBe("gm-test-secret");

    const contents = seenBody?.contents as Array<{ role: string; parts: Array<Record<string, unknown>> }>;
    expect(contents).toHaveLength(1);
    expect(contents[0]?.role).toBe("user");
    const inlinePart = contents[0]?.parts.find((part) => "inlineData" in part);
    expect(inlinePart?.inlineData).toEqual({
      mimeType: "audio/webm",
      data: Buffer.from(SAMPLE_AUDIO).toString("base64"),
    });
    const textPart = contents[0]?.parts.find((part) => "text" in part);
    expect(String(textPart?.text)).toContain("de-DE");
    expect(String(textPart?.text)).toContain("Pelen");
    expect(seenBody?.systemInstruction).toBeDefined();
    expect((seenBody?.generationConfig as Record<string, unknown>)?.temperature).toBe(0);

    expect(result).toEqual({
      text: "Hallo Welt aus Gemini",
      route: { provider: "gemini", model: "gemini-2.5-flash" },
      usage: { inputTokens: 100, outputTokens: 12, totalTokens: 112 },
    });
  });

  it("never leaks Gemini API keys on upstream error responses", async () => {
    const fakeFetch: typeof fetch = async () =>
      jsonResponse(
        { error: { code: 401, message: "Invalid key gm-SUPER-SECRET-VALUE", status: "UNAUTHENTICATED" } },
        401,
      );

    const router = pelen({
      providers: [gemini({ defaultModel: "gemini-4-hydrogen", apiKey: "gm-SUPER-SECRET-VALUE", fetch: fakeFetch })],
    });

    const error = await router
      .transcribe({ audio: SAMPLE_AUDIO, mimeType: "audio/wav", provider: "gemini" })
      .catch((err) => err);
    expect(error).toBeInstanceOf(PelenError);
    expect((error as PelenError).code).toBe("auth");
    expect((error as PelenError).message).not.toContain("gm-SUPER-SECRET-VALUE");
  });
});

describe("router.transcribe - Anthropic & unsupported providers", () => {
  it("excludes Anthropic from STT catalog and rejects direct targeting with a clear error", async () => {
    const router = pelen({
      providers: [
        anthropic({ defaultModel: "claude-sonnet-5-5", apiKey: "sk-ant-test" }),
        openai({
          defaultModel: "gpt-6-luna",
          apiKey: "sk-openai-test",
          fetch: async () =>
            jsonResponse({
              object: "list",
              data: [{ id: "gpt-4o-mini-transcribe", object: "model" }],
            }),
        }),
      ],
    });

    const status = await router.transcriptionSettings!.status();
    expect(status.providers.map((p) => p.provider)).toEqual(["openai"]);
    expect(status.catalog.every((m) => m.provider !== "anthropic")).toBe(true);
    expect(router.transcriptionSettings!.allows({ provider: "anthropic", model: "claude-sonnet-5-5" })).toBe(false);

    const err = await router
      .transcribe({ audio: SAMPLE_AUDIO, mimeType: "audio/wav", provider: "anthropic" })
      .catch((e) => e);
    expect(err).toBeInstanceOf(PelenError);
    expect((err as PelenError).code).toBe("unsupported_capability");
    expect((err as PelenError).message.toLowerCase()).toContain("anthropic");
    expect((err as PelenError).message.toLowerCase()).toContain("transcription");
  });

  it("rejects configuring Anthropic in transcription.routes at router construction", () => {
    expect(() =>
      pelen({
        providers: [anthropic({ defaultModel: "claude-sonnet-5-5", apiKey: "sk-ant-test" })],
        transcription: {
          routes: [{ provider: "anthropic", model: "claude-sonnet-5-5" }],
        },
      }),
    ).toThrow(PelenError);
  });

  it("fails clearly when transcribing on an Anthropic-only router with no STT providers", async () => {
    const router = pelen({
      providers: [anthropic({ defaultModel: "claude-sonnet-5-5", apiKey: "sk-ant-test" })],
    });

    const err = await router.transcribe({ audio: SAMPLE_AUDIO, mimeType: "audio/wav" }).catch((e) => e);
    expect(err).toBeInstanceOf(PelenError);
    expect((err as PelenError).code).toBe("unsupported_capability");
  });

  it("rejects OpenCode Go and custom providers without transcribe()", async () => {
    const noSttTransport: Transport = {
      complete: async () => { throw new Error("unused"); },
      stream: () => { throw new Error("unused"); },
    };
    const router = pelen({
      providers: [
        opencodeGo({ defaultModel: "gpt-6-luna", apiKey: "oc-test" }),
        custom({ id: "chat-only", defaultModel: "m1", transport: noSttTransport }),
      ],
    });

    const status = await router.transcriptionSettings!.status();
    expect(status.providers).toEqual([]);
    await expect(
      router.transcribe({ audio: SAMPLE_AUDIO, mimeType: "audio/wav", provider: "opencode-go" }),
    ).rejects.toMatchObject({ code: "unsupported_capability" });
    await expect(
      router.transcribe({ audio: SAMPLE_AUDIO, mimeType: "audio/wav", provider: "chat-only" }),
    ).rejects.toMatchObject({ code: "unsupported_capability" });
  });
});

describe("router.transcribe - dedicated mini-ladder, cooldowns & fallback", () => {
  it("uses dedicated transcription ladder completely independent from chat fallback ladder", async () => {
    let chatCalls = 0;
    const sttCalls: string[] = [];

    const openaiFetch: typeof fetch = async (input) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      if (url.includes("/audio/transcriptions")) {
        sttCalls.push("openai");
        return jsonResponse({ text: "from openai stt" });
      }
      chatCalls += 1;
      return jsonResponse({ choices: [{ message: { role: "assistant", content: "chat" }, finish_reason: "stop" }] });
    };
    const geminiFetch: typeof fetch = async () => {
      sttCalls.push("gemini");
      return jsonResponse({
        candidates: [{ content: { role: "model", parts: [{ text: "from gemini stt" }] }, finishReason: "STOP" }],
      });
    };

    const routes: readonly TranscriptionRoute[] = [
      { provider: "gemini", model: "gemini-2.5-flash-lite" },
      { provider: "openai", model: "gpt-4o-transcribe" },
    ];
    const router = pelen()
      .use(anthropic({ defaultModel: "claude-sonnet-5-5", apiKey: "sk-ant" }))
      .use(openai({ defaultModel: "gpt-6-luna", apiKey: "sk-openai", fetch: openaiFetch }))
      .use(gemini({ defaultModel: "gemini-4-hydrogen", apiKey: "gm-key", fetch: geminiFetch }))
      .fallback("anthropic", "openai", "gemini")
      .transcription({ routes })
      .build();

    const result = await router.transcribe({ audio: SAMPLE_AUDIO, mimeType: "audio/wav" });
    expect(result).toEqual({
      text: "from gemini stt",
      route: { provider: "gemini", model: "gemini-2.5-flash-lite" },
    });
    expect(sttCalls).toEqual(["gemini"]);
    expect(chatCalls).toBe(0);
  });

  it("falls back on rate_limited and shares cooldowns with the router", async () => {
    const now = 1_700_000_000_000;
    const clock = { now: () => now };
    const cooldowns = memoryCooldownStore({ now: () => now });
    const openaiTranscribeSpy = vi.fn();
    const geminiTranscribeSpy = vi.fn();
    const openaiFetch: typeof fetch = async (input) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      if (url.endsWith("/models")) {
        return jsonResponse({ object: "list", data: [{ id: "gpt-4o-mini-transcribe", object: "model" }] });
      }
      openaiTranscribeSpy();
      return jsonResponse({ error: { message: "rate limited" } }, 429, { "retry-after": "30" });
    };
    const geminiFetch: typeof fetch = async (input) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      if (url.endsWith("/models")) {
        return jsonResponse({
          models: [{ name: "models/gemini-2.5-flash", supportedGenerationMethods: ["generateContent"] }],
        });
      }
      geminiTranscribeSpy();
      return jsonResponse({
        candidates: [{ content: { role: "model", parts: [{ text: "fallback transcript" }] }, finishReason: "STOP" }],
      });
    };

    const onFallback = vi.fn();
    const router = pelen({
      providers: [
        openai({ defaultModel: "gpt-6-luna", apiKey: "sk-openai", fetch: openaiFetch }),
        gemini({ defaultModel: "gemini-4-hydrogen", apiKey: "gm-key", fetch: geminiFetch }),
      ],
      cooldowns,
      clock,
      hooks: { onFallback },
    });

    const first = await router.transcribe({ audio: SAMPLE_AUDIO, mimeType: "audio/wav" });
    expect(first.route).toEqual({ provider: "gemini", model: "gemini-2.5-flash" });
    expect(first.text).toBe("fallback transcript");
    expect(openaiTranscribeSpy).toHaveBeenCalledTimes(1);
    expect(onFallback).toHaveBeenCalledTimes(1);

    // Cooldown recorded in shared store; second call skips openai without calling fetch.
    expect(await cooldowns.get("openai")).toMatchObject({
      key: "openai",
      provider: "openai",
      reason: "rate_limited",
      until: now + 30_000,
    });

    const sttStatus = await router.transcriptionSettings!.status();
    expect(sttStatus.providers.find((p) => p.provider === "openai")).toMatchObject({
      configured: true,
      state: "cooldown",
      cooldownUntil: new Date(now + 30_000).toISOString(),
    });

    const second = await router.transcribe({ audio: SAMPLE_AUDIO, mimeType: "audio/wav" });
    expect(second.route.provider).toBe("gemini");
    expect(openaiTranscribeSpy).toHaveBeenCalledTimes(1);
    expect(geminiTranscribeSpy).toHaveBeenCalledTimes(2);
  });

  it("prioritizes native STT providers ahead of openai-compatible when transcription.routes is omitted", async () => {
    const lmFetch = vi.fn<typeof fetch>(async () => {
      throw new Error("lmstudio must not be called when openai is ready");
    });
    const openaiFetch = vi.fn<typeof fetch>(async () => jsonResponse({ text: "openai first" }));

    const router = pelen({
      providers: [
        lmstudio({ defaultModel: "qwen3-32b", fetch: lmFetch }),
        openai({ defaultModel: "gpt-6-luna", apiKey: "sk-openai", fetch: openaiFetch }),
      ],
    });

    const result = await router.transcribe({ audio: SAMPLE_AUDIO, mimeType: "audio/wav" });
    expect(result.route).toEqual({ provider: "openai", model: "gpt-4o-mini-transcribe" });
    expect(lmFetch).not.toHaveBeenCalled();
  });

  it("throws RoutesExhaustedError when all STT routes fail with fallback-eligible errors", async () => {
    const router = pelen({
      providers: [
        openai({
          defaultModel: "gpt-6-luna",
          apiKey: "sk-openai",
          fetch: async () => jsonResponse({}, 503),
        }),
        gemini({
          defaultModel: "gemini-4-hydrogen",
          apiKey: "gm-key",
          fetch: async () => jsonResponse({}, 503),
        }),
      ],
    });

    const err = await router.transcribe({ audio: SAMPLE_AUDIO, mimeType: "audio/wav" }).catch((e) => e);
    expect(err).toBeInstanceOf(RoutesExhaustedError);
    expect((err as RoutesExhaustedError).attempts).toHaveLength(2);
  });

  it("validates audio input and MIME type before making network requests", async () => {
    const spy = vi.fn<typeof fetch>();
    const router = pelen({
      providers: [openai({ defaultModel: "gpt-6-luna", apiKey: "sk-openai", fetch: spy })],
    });

    await expect(
      router.transcribe({ audio: new Uint8Array(0), mimeType: "audio/wav" }),
    ).rejects.toMatchObject({ code: "invalid_request" });
    await expect(
      router.transcribe({ audio: SAMPLE_AUDIO, mimeType: "image/png" }),
    ).rejects.toMatchObject({ code: "invalid_request" });
    await expect(
      router.transcribe({ audio: SAMPLE_AUDIO }),
    ).rejects.toMatchObject({ code: "invalid_request" });
    expect(spy).not.toHaveBeenCalled();
  });

  it("restricts transcriptionSettings.allows to configured STT catalog models and validates Gemini IDs", () => {
    const router = pelen()
      .use(openai({ defaultModel: "gpt-6-luna", apiKey: "sk-openai" }))
      .use(gemini({ defaultModel: "gemini-4-hydrogen", apiKey: "gm-key" }))
      .build();

    expect(router.transcriptionSettings!.allows({ provider: "openai", model: "gpt-4o-mini-transcribe" })).toBe(true);
    expect(router.transcriptionSettings!.allows({ provider: "gemini", model: "gemini-2.5-flash" })).toBe(true);
    expect(router.transcriptionSettings!.allows({ provider: "gemini", model: "gemini-2.5-pro" })).toBe(false);
    expect(router.transcriptionSettings!.allows({ provider: "openai", model: "gpt-6-luna" })).toBe(false);
    expect(router.transcriptionSettings!.allows({ provider: "gemini", model: "../../v1/files" })).toBe(false);

    expect(() =>
      pelen()
        .use(gemini({ defaultModel: "gemini-4-hydrogen", apiKey: "gm-key" }))
        .transcription({
          models: [{ provider: "gemini", id: "../../v1/files", label: "Malformed" }],
        })
        .build(),
    ).toThrow(PelenError);

    expect(() =>
      pelen()
        .use(gemini({ defaultModel: "gemini-4-hydrogen", apiKey: "gm-key" }))
        .transcription({
          routes: [{ provider: "gemini", model: "../../v1/files" }],
        })
        .build(),
    ).toThrow(PelenError);
  });

  it("isolates STT status cooldowns by per-model quotaScope instead of matching any cooldown on the provider", async () => {
    const now = 1_700_000_000_000;
    const clock = { now: () => now };
    const cooldowns = memoryCooldownStore({ now: () => now });
    await cooldowns.set({
      key: "openai/gpt-6-luna",
      provider: "openai",
      reason: "rate_limited",
      until: now + 30_000,
    });

    const router = pelen({
      providers: [
        openai({
          defaultModel: "gpt-6-luna",
          apiKey: "sk-openai",
          quotaScope: (route) => `${route.provider}/${route.model}`,
          fetch: async () => jsonResponse({ text: "stt unaffected by chat cooldown" }),
        }),
      ],
      cooldowns,
      clock,
    });

    const sttStatus = await router.transcriptionSettings!.status();
    expect(sttStatus.providers.find((p) => p.provider === "openai")).toMatchObject({
      configured: true,
      state: "ready",
    });

    const result = await router.transcribe({ audio: SAMPLE_AUDIO, mimeType: "audio/wav" });
    expect(result.text).toBe("stt unaffected by chat cooldown");
  });

  it("falls back on unpinned auth errors without cooldown and keeps pinned auth terminal", async () => {
    const cooldowns = memoryCooldownStore();
    const geminiFetch = vi.fn<typeof fetch>(async () =>
      jsonResponse({
        candidates: [{ content: { parts: [{ text: "Fallback transcript" }] } }],
      }),
    );
    const router = pelen({
      providers: [
        openai({
          defaultModel: "gpt-6-luna",
          apiKey: "sk-openai",
          fetch: async () => jsonResponse({ error: { message: "bad key" } }, 401),
        }),
        gemini({
          defaultModel: "gemini-4-hydrogen",
          apiKey: "gm-key",
          fetch: geminiFetch,
        }),
      ],
      cooldowns,
    });

    const result = await router.transcribe({ audio: SAMPLE_AUDIO, mimeType: "audio/wav" });
    expect(result.text).toBe("Fallback transcript");
    expect(result.route).toEqual({ provider: "gemini", model: "gemini-2.5-flash" });
    expect(await cooldowns.list()).toEqual([]);

    const pinnedErr = await router
      .transcribe({ audio: SAMPLE_AUDIO, mimeType: "audio/wav", provider: "openai" })
      .catch((e) => e);
    expect(pinnedErr).toBeInstanceOf(PelenError);
    expect((pinnedErr as PelenError).code).toBe("auth");
    expect(geminiFetch).toHaveBeenCalledTimes(1);
  });
});

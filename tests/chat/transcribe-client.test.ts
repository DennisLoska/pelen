import { describe, expect, it, vi } from "vitest";
import {
  ALLOWED_TRANSCRIPTION_MIME_TYPES,
  ChatTranscribeError,
  aiSettingsVoiceEndpoint,
  chatEndpoints,
  chatTranscribeEndpoint,
  createVoiceSettingsClient,
  transcribeChatAudio,
  type AiSettingsSnapshot,
} from "../../src/chat/index.js";

const SAMPLE_AUDIO = new Uint8Array([0x52, 0x49, 0x46, 0x46, 0x24, 0x00, 0x00, 0x00]);

describe("chat voice endpoint helpers", () => {
  it("derives transcribe and ai settings voice endpoints cleanly", () => {
    expect(chatTranscribeEndpoint()).toBe("/api/chat/transcribe");
    expect(chatTranscribeEndpoint("/")).toBe("/chat/transcribe");
    expect(chatTranscribeEndpoint("/v1/")).toBe("/v1/chat/transcribe");
    expect(aiSettingsVoiceEndpoint(chatEndpoints("/api").aiSettings)).toBe("/api/ai/settings/voice");
    expect(aiSettingsVoiceEndpoint("/api/ai/settings/")).toBe("/api/ai/settings/voice");
    expect(() => chatTranscribeEndpoint("/api?x=1")).toThrow(TypeError);
    expect(() => aiSettingsVoiceEndpoint("   ")).toThrow(TypeError);
    expect(ALLOWED_TRANSCRIPTION_MIME_TYPES).toContain("audio/webm");
    expect(ALLOWED_TRANSCRIPTION_MIME_TYPES).toContain("audio/wav");
  });
});

describe("transcribeChatAudio", () => {
  it("uploads audio as multipart/form-data by default and returns validated transcript", async () => {
    let seenUrl = "";
    let seenBody: FormData | undefined;
    let seenCredentials: RequestCredentials | undefined;

    const fakeFetch = vi.fn<typeof fetch>(async (input, init) => {
      seenUrl = String(input);
      seenBody = init?.body as FormData;
      seenCredentials = init?.credentials;
      return new Response(
        JSON.stringify({
          text: "Hello voice",
          route: { provider: "openai", model: "gpt-4o-mini-transcribe" },
          language: "en",
          durationSec: 2.1,
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    });

    const blob = new Blob([SAMPLE_AUDIO], { type: "audio/webm;codecs=opus" });
    const result = await transcribeChatAudio(blob, {
      apiBase: "/api",
      language: "en",
      prompt: "Pelen",
      fetch: fakeFetch,
    });

    expect(seenUrl).toBe("/api/chat/transcribe");
    expect(seenCredentials).toBe("same-origin");
    expect(seenBody).toBeInstanceOf(FormData);
    expect(seenBody?.get("language")).toBe("en");
    expect(seenBody?.get("prompt")).toBe("Pelen");
    const uploaded = seenBody?.get("file") as File;
    expect(uploaded).toBeInstanceOf(Blob);
    expect(uploaded.type).toBe("audio/webm");
    expect(result).toEqual({
      text: "Hello voice",
      route: { provider: "openai", model: "gpt-4o-mini-transcribe" },
      language: "en",
      durationSec: 2.1,
    });
  });

  it("supports raw audio upload mode with X-Pelen-* metadata headers", async () => {
    let seenHeaders: Headers | undefined;
    let seenBody: BodyInit | null | undefined;

    const fakeFetch = vi.fn<typeof fetch>(async (_input, init) => {
      seenHeaders = new Headers(init?.headers);
      seenBody = init?.body;
      return new Response(
        JSON.stringify({
          text: "Raw mode ok",
          route: { provider: "gemini", model: "gemini-2.5-flash" },
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    });

    const result = await transcribeChatAudio(SAMPLE_AUDIO, {
      mode: "raw",
      mimeType: "audio/wav",
      filename: "note.wav",
      language: "de",
      prompt: "Custom hint",
      fetch: fakeFetch,
    });

    expect(seenHeaders?.get("content-type")).toBe("audio/wav");
    expect(seenHeaders?.get("x-pelen-filename")).toBe("note.wav");
    expect(seenHeaders?.get("x-pelen-language")).toBe("de");
    expect(seenHeaders?.get("x-pelen-prompt")).toBe(encodeURIComponent("Custom hint"));
    expect(seenBody).toBeInstanceOf(Uint8Array);
    expect(result.text).toBe("Raw mode ok");
  });

  it("pre-validates empty audio and unsupported MIME types before calling fetch", async () => {
    const spy = vi.fn<typeof fetch>();
    await expect(
      transcribeChatAudio(new Uint8Array(0), { mimeType: "audio/wav", fetch: spy }),
    ).rejects.toMatchObject({ name: "ChatTranscribeError", status: 0, code: "bad_request", retryable: false });
    await expect(
      transcribeChatAudio(new Blob([SAMPLE_AUDIO], { type: "image/png" }), { fetch: spy }),
    ).rejects.toMatchObject({ name: "ChatTranscribeError", status: 0, code: "bad_request", retryable: false });
    expect(spy).not.toHaveBeenCalled();
  });

  it("maps JSON server errors and never leaks non-JSON error bodies", async () => {
    const jsonErrFetch: typeof fetch = async () =>
      new Response(
        JSON.stringify({ error: { code: "rate_limited", message: "Busy", retryable: true } }),
        { status: 429, headers: { "content-type": "application/json" } },
      );
    const err1 = await transcribeChatAudio(SAMPLE_AUDIO, { mimeType: "audio/wav", fetch: jsonErrFetch }).catch((e) => e);
    expect(err1).toBeInstanceOf(ChatTranscribeError);
    expect(err1).toMatchObject({ status: 429, code: "rate_limited", message: "Busy", retryable: true });

    const htmlErrFetch: typeof fetch = async () =>
      new Response("<html>sk-RAW-LEAK</html>", { status: 502, headers: { "content-type": "text/html" } });
    const err2 = await transcribeChatAudio(SAMPLE_AUDIO, { mimeType: "audio/wav", fetch: htmlErrFetch }).catch((e) => e);
    expect(err2).toBeInstanceOf(ChatTranscribeError);
    expect((err2 as ChatTranscribeError).message).not.toContain("sk-RAW-LEAK");
    expect((err2 as ChatTranscribeError).retryable).toBe(true);
  });

  it("propagates caller AbortError unchanged", async () => {
    const controller = new AbortController();
    controller.abort();
    const fakeFetch: typeof fetch = async () => {
      throw new DOMException("aborted", "AbortError");
    };
    await expect(
      transcribeChatAudio(SAMPLE_AUDIO, { mimeType: "audio/wav", signal: controller.signal, fetch: fakeFetch }),
    ).rejects.toMatchObject({ name: "AbortError" });
  });
});

describe("createVoiceSettingsClient", () => {
  const sampleSnapshot: AiSettingsSnapshot = {
    source: "defaults",
    effective: { provider: "openai", model: "gpt-6-luna" },
    override: null,
    ladder: ["openai"],
    providers: [{ id: "openai", state: "ready", ladderIndex: 0 }],
    catalog: [{ provider: "openai", model: "gpt-6-luna", capabilities: [] }],
    quickPicks: [],
    voiceSettings: {
      source: "override",
      editable: true,
      effective: { provider: "openai", model: "gpt-4o-transcribe" },
      override: { provider: "openai", model: "gpt-4o-transcribe" },
      providers: [
        {
          id: "openai",
          kind: "openai",
          configured: true,
          state: "ready",
          defaultModel: "gpt-4o-mini-transcribe",
        },
      ],
      catalog: [
        {
          provider: "openai",
          model: "gpt-4o-transcribe",
          label: "GPT-4o Transcribe",
        },
      ],
      routes: [{ provider: "openai", model: "gpt-4o-mini-transcribe" }],
    },
    updatedAt: "2026-01-01T00:00:00.000Z",
  };

  it("sends PUT on save() and DELETE on reset() to the voice settings endpoint", async () => {
    const calls: Array<{ url: string; method: string; body?: string }> = [];
    const fakeFetch: typeof fetch = async (input, init) => {
      calls.push({
        url: String(input),
        method: init?.method ?? "GET",
        ...(typeof init?.body === "string" ? { body: init.body } : {}),
      });
      return new Response(JSON.stringify(sampleSnapshot), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    };

    const client = createVoiceSettingsClient({ apiBase: "/api", fetch: fakeFetch });
    const saved = await client.save({ provider: "openai", model: "gpt-4o-transcribe" });
    expect(saved.voiceSettings?.override).toEqual({ provider: "openai", model: "gpt-4o-transcribe" });

    const reset = await client.reset();
    expect(reset.updatedAt).toBe(sampleSnapshot.updatedAt);

    expect(calls).toEqual([
      {
        url: "/api/ai/settings/voice",
        method: "PUT",
        body: JSON.stringify({ provider: "openai", model: "gpt-4o-transcribe" }),
      },
      {
        url: "/api/ai/settings/voice",
        method: "DELETE",
      },
    ]);
  });

  it("rejects non-2xx responses with sanitized messages without leaking HTML bodies", async () => {
    const fakeFetch: typeof fetch = async () =>
      new Response("<html>secret-stack-trace</html>", {
        status: 500,
        headers: { "content-type": "text/html" },
      });

    const client = createVoiceSettingsClient({ fetch: fakeFetch });
    const err = await client.reset().catch((e) => e);
    expect(err).toBeInstanceOf(Error);
    expect((err as Error).message).not.toContain("secret-stack-trace");
  });
});

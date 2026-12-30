import { describe, expect, it, vi } from "vitest";
import { PelenError, anthropic, openai, pelen } from "../../../src/ai/index.js";
import { createChatTranscribeHandler } from "../../../src/chat/server/index.js";
import { createTestRouter, fail, reply, scriptedProvider } from "../../../src/testing/index.js";

const SAMPLE_AUDIO = new Uint8Array([0x52, 0x49, 0x46, 0x46, 0x24, 0x00, 0x00, 0x00, 0x57, 0x41, 0x56, 0x45]);

function multipartReq(
  file: Blob,
  fields: Record<string, string> = {},
  headers: Record<string, string> = {},
): Request {
  const form = new FormData();
  form.set("file", file, file instanceof File ? file.name : "clip.webm");
  for (const [k, v] of Object.entries(fields)) {
    form.set(k, v);
  }
  return new Request("https://app.example/api/chat/transcribe", {
    method: "POST",
    headers: { origin: "https://app.example", ...headers },
    body: form,
  });
}

describe("createChatTranscribeHandler", () => {
  it("handles multipart/form-data uploads and returns sanitized JSON transcript", async () => {
    const t = createTestRouter({
      providers: [
        scriptedProvider("openai", [
          reply.transcript("Multipart transcript", { language: "en", durationSec: 1.5 }),
        ]),
      ],
    });
    const handler = createChatTranscribeHandler({
      transcriber: t.router,
      authorize: () => ({ userId: "alice" }),
    });

    const res = await handler(
      multipartReq(new File([SAMPLE_AUDIO], "speech.webm", { type: "audio/webm;codecs=opus" }), {
        language: "en",
        prompt: "Pelen",
      }),
    );

    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
    expect(await res.json()).toEqual({
      text: "Multipart transcript",
      route: { provider: "openai", model: "test-model" },
      language: "en",
      durationSec: 1.5,
    });
    expect(t.provider("openai").calls[0]?.transcription).toMatchObject({
      mimeType: "audio/webm",
      filename: "speech.webm",
      language: "en",
      prompt: "Pelen",
    });
    t.verify();
  });

  it("handles raw audio bodies with X-Pelen-* headers", async () => {
    const t = createTestRouter({
      providers: [scriptedProvider("openai", [reply.transcript("Raw transcript")])],
    });
    const handler = createChatTranscribeHandler({
      transcriber: t.router,
      authorize: () => ({ userId: "alice" }),
    });

    const req = new Request("https://app.example/api/chat/transcribe", {
      method: "POST",
      headers: {
        origin: "https://app.example",
        "content-type": "audio/wav",
        "x-pelen-filename": "voice.wav",
        "x-pelen-language": "de",
        "x-pelen-prompt": encodeURIComponent("Technical terms"),
      },
      body: SAMPLE_AUDIO,
    });
    const res = await handler(req);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      text: "Raw transcript",
      route: { provider: "openai", model: "test-model" },
    });
    expect(t.provider("openai").calls[0]?.transcription).toMatchObject({
      mimeType: "audio/wav",
      filename: "voice.wav",
      language: "de",
      prompt: "Technical terms",
    });
    t.verify();
  });

  it("enforces Origin Guard, authorize, method check, MIME validation, and size caps", async () => {
    const t = createTestRouter({
      providers: [scriptedProvider("openai", [])],
    });
    const handler = createChatTranscribeHandler({
      transcriber: t.router,
      authorize: (req) => (req.headers.get("x-user") ? { userId: req.headers.get("x-user")! } : null),
      maxBytes: 8,
    });

    // 405 wrong method
    const wrongMethod = await handler(new Request("https://app.example/api/chat/transcribe", { method: "GET" }));
    expect(wrongMethod.status).toBe(405);
    expect(wrongMethod.headers.get("allow")).toBe("POST");

    // 403 cross-origin
    const crossOrigin = await handler(
      new Request("https://app.example/api/chat/transcribe", {
        method: "POST",
        headers: { origin: "https://evil.example", "content-type": "audio/wav", "x-user": "alice" },
        body: new Uint8Array([1, 2, 3]),
      }),
    );
    expect(crossOrigin.status).toBe(403);

    // 401 unauthorized
    const unauth = await handler(
      new Request("https://app.example/api/chat/transcribe", {
        method: "POST",
        headers: { origin: "https://app.example", "content-type": "audio/wav" },
        body: new Uint8Array([1, 2, 3]),
      }),
    );
    expect(unauth.status).toBe(401);

    // 415 unsupported media type (raw)
    const badMime = await handler(
      new Request("https://app.example/api/chat/transcribe", {
        method: "POST",
        headers: { origin: "https://app.example", "content-type": "image/png", "x-user": "alice" },
        body: new Uint8Array([1, 2, 3]),
      }),
    );
    expect(badMime.status).toBe(415);

    // 415 unsupported media type inside multipart
    const badPartMime = await handler(
      multipartReq(
        new File([new Uint8Array([1, 2, 3])], "pic.png", { type: "image/png" }),
        {},
        { "x-user": "alice" },
      ),
    );
    expect(badPartMime.status).toBe(415);

    // 413 oversized raw audio (streamed without content-length)
    const oversizedRaw = await handler(
      new Request("https://app.example/api/chat/transcribe", {
        method: "POST",
        headers: { origin: "https://app.example", "content-type": "audio/wav", "x-user": "alice" },
        body: new Uint8Array(16),
      }),
    );
    expect(oversizedRaw.status).toBe(413);

    // 413 oversized multipart audio
    const oversizedPart = await handler(
      multipartReq(
        new File([new Uint8Array(16)], "big.wav", { type: "audio/wav" }),
        {},
        { "x-user": "alice" },
      ),
    );
    expect(oversizedPart.status).toBe(413);

    // 400 empty raw audio
    const emptyRaw = await handler(
      new Request("https://app.example/api/chat/transcribe", {
        method: "POST",
        headers: { origin: "https://app.example", "content-type": "audio/wav", "x-user": "alice" },
        body: new Uint8Array(0),
      }),
    );
    expect(emptyRaw.status).toBe(400);

    // 415 unsupported Content-Encoding
    const gzipped = await handler(
      new Request("https://app.example/api/chat/transcribe", {
        method: "POST",
        headers: {
          origin: "https://app.example",
          "content-type": "audio/wav",
          "content-encoding": "gzip",
          "x-user": "alice",
        },
        body: new Uint8Array([1, 2, 3]),
      }),
    );
    expect(gzipped.status).toBe(415);
  });

  it("sanitizes upstream provider errors, never leaks secrets, and reports to onError", async () => {
    const onError = vi.fn();
    const router = pelen({
      providers: [
        openai({
          defaultModel: "gpt-6-luna",
          apiKey: "sk-CANARY-SECRET-1234",
          fetch: async () =>
            new Response(JSON.stringify({ error: { message: "bad key sk-CANARY-SECRET-1234" } }), {
              status: 401,
              headers: { "content-type": "application/json" },
            }),
        }),
      ],
    });
    const handler = createChatTranscribeHandler({
      transcriber: router,
      authorize: () => ({ userId: "alice" }),
      onError,
    });

    const res = await handler(
      new Request("https://app.example/api/chat/transcribe", {
        method: "POST",
        headers: { origin: "https://app.example", "content-type": "audio/wav" },
        body: SAMPLE_AUDIO,
      }),
    );
    const text = await res.text();
    // Provider auth failure maps to 503 unavailable (never 401 to end user, never leaks key).
    expect(res.status).toBe(503);
    expect(text).not.toContain("sk-CANARY-SECRET-1234");
    expect(JSON.parse(text)).toMatchObject({
      error: { code: "unavailable", retryable: true },
    });
    expect(onError).toHaveBeenCalledTimes(1);
    expect(onError.mock.calls[0]?.[0]).toBeInstanceOf(PelenError);
  });

  it("maps rate_limited to 429 retryable and unsupported_capability (Anthropic) to 400 non-retryable", async () => {
    const rateLimited = createTestRouter({
      providers: [scriptedProvider("openai", [fail.rateLimited()])],
    });
    const h1 = createChatTranscribeHandler({
      transcriber: rateLimited.router,
    });
    const r1 = await h1(
      new Request("https://app.example/api/chat/transcribe", {
        method: "POST",
        headers: { origin: "https://app.example", "content-type": "audio/wav" },
        body: SAMPLE_AUDIO,
      }),
    );
    expect(r1.status).toBe(429);
    expect(await r1.json()).toMatchObject({ error: { code: "rate_limited", retryable: true } });

    const anthropicRouter = pelen({
      providers: [anthropic({ defaultModel: "claude-sonnet-5-5", apiKey: "sk-ant" })],
    });
    const h2 = createChatTranscribeHandler({
      transcriber: anthropicRouter,
    });
    const r2 = await h2(
      new Request("https://app.example/api/chat/transcribe", {
        method: "POST",
        headers: { origin: "https://app.example", "content-type": "audio/wav" },
        body: SAMPLE_AUDIO,
      }),
    );
    expect(r2.status).toBe(400);
    expect(await r2.json()).toMatchObject({ error: { code: "bad_request", retryable: false } });
  });

  it("applies resolved route override per principal", async () => {
    const t = createTestRouter({
      providers: [
        scriptedProvider("openai", []),
        scriptedProvider("gemini", [reply.transcript("From pinned voice override")], {
          defaultModel: "gemini-2.5-flash-lite",
        }),
      ],
    });
    const handler = createChatTranscribeHandler<{ userId: string }>({
      transcriber: t.router,
      authorize: () => ({ userId: "bob" }),
      route: (ctx) =>
        ctx.userId === "bob"
          ? { provider: "gemini", model: "gemini-2.5-flash-lite" }
          : undefined,
    });

    const res = await handler(
      new Request("https://app.example/api/chat/transcribe", {
        method: "POST",
        headers: { origin: "https://app.example", "content-type": "audio/wav" },
        body: SAMPLE_AUDIO,
      }),
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      text: "From pinned voice override",
      route: { provider: "gemini", model: "gemini-2.5-flash-lite" },
    });
    t.verify();
  });

  it("returns 499 without calling onError when client aborts an in-flight router.transcribe request", async () => {
    const onError = vi.fn();
    const controller = new AbortController();
    const router = pelen({
      providers: [
        openai({
          defaultModel: "gpt-6-luna",
          apiKey: "sk-openai",
          fetch: (_input, init) =>
            new Promise<Response>((_resolve, reject) => {
              const abort = () => reject(new DOMException("Aborted", "AbortError"));
              if (init?.signal?.aborted) {
                abort();
                return;
              }
              init?.signal?.addEventListener("abort", abort, { once: true });
              queueMicrotask(() => controller.abort());
            }),
        }),
      ],
    });
    const handler = createChatTranscribeHandler({
      transcriber: router,
      authorize: () => ({ userId: "alice" }),
      onError,
    });

    const res = await handler(
      new Request("https://app.example/api/chat/transcribe", {
        method: "POST",
        headers: { origin: "https://app.example", "content-type": "audio/wav" },
        body: SAMPLE_AUDIO,
        signal: controller.signal,
      }),
    );

    expect(res.status).toBe(499);
    expect(await res.json()).toEqual({
      error: {
        code: "bad_request",
        message: "Request cancelled.",
        retryable: false,
      },
    });
    expect(onError).not.toHaveBeenCalled();
  });

  it("falls back along `routes` when `route` pins nothing", async () => {
    const openaiRoute = { provider: "openai", model: "test-model" };
    const geminiRoute = { provider: "gemini", model: "test-model" };
    const t = createTestRouter({
      providers: [
        scriptedProvider("openai", [reply.transcript("fallback"), reply.transcript("pinned"), reply.transcript("default")]),
        scriptedProvider("gemini", [fail.rateLimited()]),
      ],
    });
    let pinned: typeof openaiRoute | null = null;
    const routes = vi.fn((): typeof openaiRoute[] | null => [geminiRoute, openaiRoute]);
    const handler = createChatTranscribeHandler({ transcriber: t.router, route: () => pinned, routes });
    const send = async () =>
      ((await (await handler(multipartReq(new File([SAMPLE_AUDIO], "a.wav", { type: "audio/wav" })))).json()) as { text: string }).text;

    expect(await send()).toBe("fallback");
    pinned = openaiRoute;
    expect(await send()).toBe("pinned");
    expect(routes).toHaveBeenCalledOnce();
    pinned = null;
    routes.mockReturnValue(null);
    expect(await send()).toBe("default");
    t.verify();
    expect(() => createChatTranscribeHandler({ transcriber: t.router, routes: [] as never })).toThrow(TypeError);
  });
});

import { describe, expect, it, vi } from "vitest";
import {
  createVoiceSettingsClient,
  transcribeChatAudio,
  type AiVoiceOverride,
} from "../../src/chat/index.js";
import { aiSettingsFeature, chatFeature, createPelenServer } from "../../src/server/index.js";
import { createTestRouter, reply, scriptedProvider } from "../../src/testing/index.js";

const SAMPLE_AUDIO = new Uint8Array([0x52, 0x49, 0x46, 0x46, 0x24, 0x00, 0x00, 0x00, 0x57, 0x41, 0x56, 0x45]);

describe("Pelen Server voice transcription & voice settings features", () => {
  it("mounts POST /chat/transcribe and PUT/DELETE /ai/settings/voice and auto-wires voice overrides", async () => {
    const t = createTestRouter({
      providers: [
        scriptedProvider("openai", [reply.transcript("from openai default")], {
          defaultModel: "gpt-4o-mini-transcribe",
        }),
        scriptedProvider("gemini", [reply.transcript("from gemini override")], {
          defaultModel: "gemini-2.5-flash",
        }),
      ],
    });

    const overrides = new Map<string, AiVoiceOverride>();
    const onError = vi.fn();
    const server = createPelenServer<{ userId: string }>({
      router: t.router,
      authorize: (req) => {
        const userId = req.headers.get("x-user");
        return userId ? { userId } : null;
      },
      onError,
      chat: chatFeature<{ userId: string }>({ voice: true }),
      settings: aiSettingsFeature<{ userId: string }>({
        voice: {
          getOverride: (ctx) => overrides.get(ctx.userId) ?? null,
          setOverride: (ctx, override) => {
            if (override === null) overrides.delete(ctx.userId);
            else overrides.set(ctx.userId, override);
          },
        },
      }),
    });

    const routePaths = server.routes.map((r) => `${r.methods.join(",")} ${r.path}`);
    expect(routePaths).toContain("POST /api/chat/transcribe");
    expect(routePaths).toContain("PUT,DELETE /api/ai/settings/voice");

    const authedFetch: typeof fetch = (input, init) => {
      const url = typeof input === "string" ? `https://app.example${input}` : String(input);
      const headers = new Headers(init?.headers);
      headers.set("origin", "https://app.example");
      headers.set("x-user", "alice");
      return server.fetch(new Request(url, { ...init, headers }));
    };

    // 1. Default route uses openai
    const first = await transcribeChatAudio(SAMPLE_AUDIO, {
      apiBase: "/api",
      mimeType: "audio/wav",
      fetch: authedFetch,
    });
    expect(first).toEqual({
      text: "from openai default",
      route: { provider: "openai", model: "gpt-4o-mini-transcribe" },
    });

    // 2. Save voice override for alice to gemini via isomorphic voice settings client
    const voiceClient = createVoiceSettingsClient({ apiBase: "/api", fetch: authedFetch });
    const updated = await voiceClient.save({ provider: "gemini", model: "gemini-2.5-flash" });
    expect(updated.voiceSettings?.source).toBe("override");
    expect(updated.voiceSettings?.override).toEqual({ provider: "gemini", model: "gemini-2.5-flash" });

    // 3. Next transcription automatically follows alice's persisted voice override
    const second = await transcribeChatAudio(SAMPLE_AUDIO, {
      apiBase: "/api",
      mimeType: "audio/wav",
      mode: "raw",
      fetch: authedFetch,
    });
    expect(second).toEqual({
      text: "from gemini override",
      route: { provider: "gemini", model: "gemini-2.5-flash" },
    });

    // 4. Reset voice override back to defaults
    const reset = await voiceClient.reset();
    expect(reset.voiceSettings?.source).toBe("defaults");
    expect(reset.voiceSettings?.override).toBeNull();
    expect(onError).not.toHaveBeenCalled();
    t.verify();
  });

  it("enforces Origin Guard, authorize, Content-Type, and size cap once in Pelen Server pipeline", async () => {
    const authorize = vi.fn((req: Request) =>
      req.headers.get("x-user") ? { userId: req.headers.get("x-user")! } : null,
    );
    const t = createTestRouter({
      providers: [scriptedProvider("openai", [reply.transcript("ok")])],
    });
    const server = createPelenServer<{ userId: string }>({
      router: t.router,
      authorize,
      chat: chatFeature<{ userId: string }>({ voice: { maxBytes: 16 } }),
      settings: aiSettingsFeature<{ userId: string }>({ voice: true }),
    });

    // Cross-origin blocked before authorize
    const csrf = await server.fetch(
      new Request("https://app.example/api/chat/transcribe", {
        method: "POST",
        headers: { origin: "https://evil.example", "content-type": "audio/wav", "x-user": "alice" },
        body: new Uint8Array([1, 2, 3]),
      }),
    );
    expect(csrf.status).toBe(403);
    expect(authorize).not.toHaveBeenCalled();

    // Unsupported Content-Type blocked with 415 before authorize
    const badMime = await server.fetch(
      new Request("https://app.example/api/chat/transcribe", {
        method: "POST",
        headers: { origin: "https://app.example", "content-type": "application/json", "x-user": "alice" },
        body: "{}",
      }),
    );
    expect(badMime.status).toBe(415);
    expect(authorize).not.toHaveBeenCalled();

    // Unauthorized returns 401
    const unauth = await server.fetch(
      new Request("https://app.example/api/chat/transcribe", {
        method: "POST",
        headers: { origin: "https://app.example", "content-type": "audio/wav" },
        body: new Uint8Array([1, 2, 3]),
      }),
    );
    expect(unauth.status).toBe(401);
    expect(authorize).toHaveBeenCalledTimes(1);

    // Valid request authorizes exactly once
    authorize.mockClear();
    const ok = await server.fetch(
      new Request("https://app.example/api/chat/transcribe", {
        method: "POST",
        headers: { origin: "https://app.example", "content-type": "audio/wav", "x-user": "alice" },
        body: SAMPLE_AUDIO,
      }),
    );
    expect(ok.status).toBe(200);
    expect(authorize).toHaveBeenCalledTimes(1);
    t.verify();
  });

  it("validates invalid voice options at construction time", () => {
    expect(() => chatFeature({ voice: { maxBytes: -1 } })).toThrow(TypeError);
    expect(() =>
      aiSettingsFeature({ voice: { getOverride: () => null } as unknown as true }),
    ).toThrow(TypeError);
  });
});

import { describe, expect, it } from "vitest";
import { anthropic, gemini, openai, openaiCompatible, pelen } from "../../../src/ai/index.js";
import type { AiVoiceOverride } from "../../../src/chat/protocol.js";
import {
  buildAiSettingsSnapshot,
  createAiSettingsService,
  createAiSettingsVoiceHandler,
} from "../../../src/chat/server/index.js";

describe("AI Settings voiceSettings snapshot & voice override handler", () => {
  it("exposes sanitized STT providers & catalog, excludes Anthropic, and never leaks API keys", async () => {
    const router = pelen({
      providers: [
        anthropic({ defaultModel: "claude-sonnet-5-5", apiKey: "sk-ant-SECRET-KEY" }),
        openai({ defaultModel: "gpt-6-luna", apiKey: "sk-openai-SECRET-KEY" }),
        gemini({ defaultModel: "gemini-4-hydrogen" }), // unconfigured (env is {})
        openaiCompatible({
          id: "groq",
          baseURL: "https://api.groq.com/openai/v1",
          defaultModel: "whisper-large-v3-turbo",
          apiKey: "gsk-SECRET-KEY",
        }),
      ],
      env: {},
    });

    const snapshot = await buildAiSettingsSnapshot(router, null);
    const rawJson = JSON.stringify(snapshot);
    expect(rawJson).not.toContain("sk-ant-SECRET-KEY");
    expect(rawJson).not.toContain("sk-openai-SECRET-KEY");
    expect(rawJson).not.toContain("gsk-SECRET-KEY");

    expect(snapshot.voiceSettings).toBeDefined();
    expect(snapshot.voiceSettings?.source).toBe("defaults");
    expect(snapshot.voiceSettings?.editable).toBe(false);
    expect(snapshot.voiceSettings?.override).toBeNull();
    expect(snapshot.voiceSettings?.effective).toEqual({
      provider: "openai",
      model: "gpt-4o-mini-transcribe",
    });
    expect(snapshot.voiceSettings?.providers.map((p) => [p.id, p.configured, p.state])).toEqual([
      ["openai", true, "ready"],
      ["gemini", false, "unconfigured"],
      ["groq", true, "ready"],
    ]);
    // Anthropic must be completely excluded from STT providers and catalog.
    expect(snapshot.voiceSettings?.providers.some((p) => p.id === "anthropic")).toBe(false);
    expect(snapshot.voiceSettings?.catalog.some((m) => m.provider === "anthropic")).toBe(false);
    expect(snapshot.voiceSettings?.catalog.some((m) => m.provider === "openai" && m.model === "gpt-4o-mini-transcribe")).toBe(true);
    expect(snapshot.voiceSettings?.catalog.some((m) => m.provider === "gemini" && m.model === "gemini-2.5-flash")).toBe(true);
  });

  it("saves and resets principal-scoped voice overrides via PUT/DELETE and rejects Anthropic", async () => {
    const router = pelen({
      providers: [
        anthropic({ defaultModel: "claude-sonnet-5-5", apiKey: "sk-ant" }),
        openai({ defaultModel: "gpt-6-luna", apiKey: "sk-openai" }),
        gemini({ defaultModel: "gemini-4-hydrogen", apiKey: "gm-key" }),
      ],
      env: {},
    });

    const voiceOverrides = new Map<string, AiVoiceOverride>();
    const service = createAiSettingsService<{ userId: string }>({
      router,
      getVoiceOverride: (ctx) => voiceOverrides.get(ctx.userId) ?? null,
      setVoiceOverride: (ctx, override) => {
        if (override === null) voiceOverrides.delete(ctx.userId);
        else voiceOverrides.set(ctx.userId, override);
      },
    });
    const handler = createAiSettingsVoiceHandler({
      service,
      authorize: (req) => {
        const userId = req.headers.get("x-user");
        return userId ? { userId } : null;
      },
    });

    // Save valid voice override for alice
    const put = await handler(
      new Request("https://app.example/api/ai/settings/voice", {
        method: "PUT",
        headers: { "content-type": "application/json", "x-user": "alice" },
        body: JSON.stringify({ provider: "gemini", model: "gemini-2.5-flash-lite" }),
      }),
    );
    expect(put.status).toBe(200);
    expect(put.headers.get("cache-control")).toBe("no-store");
    const putSnap = (await put.json()) as { voiceSettings: NonNullable<Awaited<ReturnType<typeof service.get>>["voiceSettings"]> };
    expect(putSnap.voiceSettings.source).toBe("override");
    expect(putSnap.voiceSettings.editable).toBe(true);
    expect(putSnap.voiceSettings.override).toEqual({ provider: "gemini", model: "gemini-2.5-flash-lite" });
    expect(putSnap.voiceSettings.effective).toEqual({ provider: "gemini", model: "gemini-2.5-flash-lite" });

    // Bob is unaffected (principal isolation)
    const bobSnap = await service.get({ userId: "bob" });
    expect(bobSnap.voiceSettings?.source).toBe("defaults");
    expect(bobSnap.voiceSettings?.override).toBeNull();

    // Reject Anthropic voice override
    const badProvider = await handler(
      new Request("https://app.example/api/ai/settings/voice", {
        method: "PUT",
        headers: { "content-type": "application/json", "x-user": "alice" },
        body: JSON.stringify({ provider: "anthropic", model: "claude-sonnet-5-5" }),
      }),
    );
    expect(badProvider.status).toBe(400);

    // Reject extra fields / malformed body
    const extraField = await handler(
      new Request("https://app.example/api/ai/settings/voice", {
        method: "PUT",
        headers: { "content-type": "application/json", "x-user": "alice" },
        body: JSON.stringify({ provider: "openai", model: "whisper-1", extra: true }),
      }),
    );
    expect(extraField.status).toBe(400);

    // Reset via DELETE
    const del = await handler(
      new Request("https://app.example/api/ai/settings/voice", {
        method: "DELETE",
        headers: { "x-user": "alice" },
      }),
    );
    expect(del.status).toBe(200);
    const delSnap = (await del.json()) as { voiceSettings: NonNullable<Awaited<ReturnType<typeof service.get>>["voiceSettings"]> };
    expect(delSnap.voiceSettings.source).toBe("defaults");
    expect(delSnap.voiceSettings.override).toBeNull();
    expect(delSnap.voiceSettings.effective).toEqual({ provider: "openai", model: "gpt-4o-mini-transcribe" });
  });

  it("answers 404 when voice override editing is not enabled on the service", async () => {
    const router = pelen({
      providers: [openai({ defaultModel: "gpt-6-luna", apiKey: "sk-openai" })],
      env: {},
    });
    const service = createAiSettingsService({ router });
    const handler = createAiSettingsVoiceHandler({ service });

    const res = await handler(
      new Request("https://app.example/api/ai/settings/voice", {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ provider: "openai", model: "whisper-1" }),
      }),
    );
    expect(res.status).toBe(404);
  });
});

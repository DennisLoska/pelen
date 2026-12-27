import { describe, expect, it } from "vitest";
import { anthropic, gemini, lmstudio, memoryCooldownStore, openai, openaiCompatible, pelen } from "../../../src/ai/index.js";
import type { AiVoiceOverride } from "../../../src/chat/protocol.js";
import {
  buildAiSettingsSnapshot,
  createAiSettingsService,
  createAiSettingsVoiceHandler,
} from "../../../src/chat/server/index.js";

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function openaiModelsFetch(ids: readonly string[]): typeof fetch {
  return async () =>
    jsonResponse({
      object: "list",
      data: ids.map((id) => ({ id, object: "model", owned_by: "organization" })),
    });
}

function geminiModelsFetch(ids: readonly string[]): typeof fetch {
  return async () =>
    jsonResponse({
      models: ids.map((id) => ({
        name: `models/${id}`,
        supportedGenerationMethods: ["generateContent"],
      })),
    });
}

const offlineFetch: typeof fetch = async () => jsonResponse({ error: { message: "offline" } }, 503);

describe("AI Settings voiceSettings snapshot & voice override handler", () => {
  it("exposes sanitized STT providers & catalog, excludes Anthropic and chat-only LM Studio, and never leaks API keys", async () => {
    const router = pelen({
      providers: [
        anthropic({ defaultModel: "claude-sonnet-5-5", apiKey: "sk-ant-SECRET-KEY" }),
        openai({
          defaultModel: "gpt-6-luna",
          apiKey: "sk-openai-SECRET-KEY",
          fetch: openaiModelsFetch(["gpt-6-luna", "gpt-4o-mini-transcribe", "gpt-4o-transcribe", "whisper-1"]),
        }),
        gemini({ defaultModel: "gemini-4-hydrogen", fetch: offlineFetch }), // unconfigured (env is {})
        openaiCompatible({
          id: "groq",
          baseURL: "https://api.groq.com/openai/v1",
          defaultModel: "whisper-large-v3-turbo",
          apiKey: "gsk-SECRET-KEY",
          fetch: openaiModelsFetch(["whisper-large-v3-turbo", "llama-3.3-70b-versatile"]),
        }),
        lmstudio({
          defaultModel: "qwen4-35b-a3b",
          fetch: openaiModelsFetch(["qwen4-35b-a3b"]),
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
    // Anthropic and chat-only LM Studio must be completely excluded from STT providers and catalog.
    expect(snapshot.voiceSettings?.providers.some((p) => p.id === "anthropic")).toBe(false);
    expect(snapshot.voiceSettings?.providers.some((p) => p.id === "lmstudio")).toBe(false);
    expect(snapshot.voiceSettings?.catalog.some((m) => m.provider === "anthropic")).toBe(false);
    expect(snapshot.voiceSettings?.catalog.some((m) => m.provider === "lmstudio")).toBe(false);
    expect(snapshot.voiceSettings?.catalog.some((m) => m.model === "llama-3.3-70b-versatile")).toBe(false);
    expect(snapshot.voiceSettings?.catalog.some((m) => m.provider === "groq" && m.model === "whisper-large-v3-turbo")).toBe(true);
    expect(snapshot.voiceSettings?.catalog.some((m) => m.provider === "openai" && m.model === "gpt-4o-mini-transcribe")).toBe(true);
    expect(snapshot.voiceSettings?.catalog.some((m) => m.provider === "gemini" && m.model === "gemini-2.5-flash")).toBe(true);
  });

  it("saves and resets principal-scoped voice overrides via PUT/DELETE and rejects Anthropic", async () => {
    const router = pelen({
      providers: [
        anthropic({ defaultModel: "claude-sonnet-5-5", apiKey: "sk-ant" }),
        openai({
          defaultModel: "gpt-6-luna",
          apiKey: "sk-openai",
          fetch: openaiModelsFetch(["gpt-4o-mini-transcribe", "whisper-1"]),
        }),
        gemini({
          defaultModel: "gemini-4-hydrogen",
          apiKey: "gm-key",
          fetch: geminiModelsFetch(["gemini-2.5-flash", "gemini-2.5-flash-lite"]),
        }),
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
      providers: [openai({ defaultModel: "gpt-6-luna", apiKey: "sk-openai", fetch: offlineFetch })],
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

  it("rejects unlisted or malformed models on PUT /ai/settings/voice", async () => {
    let saved: AiVoiceOverride | null = null;
    const router = pelen({
      providers: [
        openai({ defaultModel: "gpt-6-luna", apiKey: "sk-openai", fetch: offlineFetch }),
        gemini({ defaultModel: "gemini-4-hydrogen", apiKey: "gm-key", fetch: offlineFetch }),
      ],
      env: {},
    });
    const service = createAiSettingsService({
      router,
      getVoiceOverride: () => saved,
      setVoiceOverride: (_ctx, next) => {
        saved = next;
      },
    });
    const handler = createAiSettingsVoiceHandler({ service });

    const unlisted = await handler(
      new Request("https://app.example/api/ai/settings/voice", {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ provider: "gemini", model: "gemini-2.5-pro" }),
      }),
    );
    expect(unlisted.status).toBe(400);
    expect(saved).toBeNull();

    const traversal = await handler(
      new Request("https://app.example/api/ai/settings/voice", {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ provider: "gemini", model: "../../v1/files" }),
      }),
    );
    expect(traversal.status).toBe(400);
    expect(saved).toBeNull();
  });

  it("evaluates per-route quotaScope cooldowns for automatic voice routes and pinned voice overrides", async () => {
    let now = 1_700_000_000_000;
    const clock = { now: () => now };
    const cooldowns = memoryCooldownStore({ now: () => now });
    let saved: AiVoiceOverride | null = null;

    const router = pelen({
      providers: [
        openai({
          defaultModel: "gpt-6-luna",
          apiKey: "sk-openai",
          quotaScope: (route) => `${route.provider}/${route.model}`,
          fetch: offlineFetch,
        }),
      ],
      transcription: {
        routes: [
          { provider: "openai", model: "gpt-4o-mini-transcribe" },
          { provider: "openai", model: "gpt-4o-transcribe" },
        ],
      },
      cooldowns,
      clock,
      env: {},
    });
    const service = createAiSettingsService({
      router,
      getVoiceOverride: () => saved,
      setVoiceOverride: (_ctx, next) => {
        saved = next;
      },
    });

    // Chat model cooldown must not mark STT provider or route as cooled down.
    await cooldowns.set({
      key: "openai/gpt-6-luna",
      provider: "openai",
      reason: "rate_limited",
      until: now + 30_000,
    });
    const chatCooled = await service.get(undefined);
    expect(chatCooled.voiceSettings?.providers.find((p) => p.id === "openai")?.state).toBe("ready");
    expect(chatCooled.voiceSettings?.effective).toEqual({
      provider: "openai",
      model: "gpt-4o-mini-transcribe",
    });

    // Cooling down step 1 promotes ready step 2 automatically.
    await cooldowns.set({
      key: "openai/gpt-4o-mini-transcribe",
      provider: "openai",
      reason: "rate_limited",
      until: now + 30_000,
    });
    const step1Cooled = await service.get(undefined);
    expect(step1Cooled.voiceSettings?.effective).toEqual({
      provider: "openai",
      model: "gpt-4o-transcribe",
    });
    expect(step1Cooled.voiceSettings?.effectiveStatus).toEqual({ state: "ready" });

    // Pinned override on ready step 2 stays ready while step 1 is cooled down.
    saved = { provider: "openai", model: "gpt-4o-transcribe" };
    const pinnedReady = await service.get(undefined);
    expect(pinnedReady.voiceSettings?.effective).toEqual({
      provider: "openai",
      model: "gpt-4o-transcribe",
    });
    expect(pinnedReady.voiceSettings?.effectiveStatus).toEqual({ state: "ready" });

    // Cooling down the pinned route marks effective as null + cooldown even if another route is ready.
    now += 31_000;
    await cooldowns.set({
      key: "openai/gpt-4o-transcribe",
      provider: "openai",
      reason: "rate_limited",
      until: now + 60_000,
    });
    const pinnedCooled = await service.get(undefined);
    expect(pinnedCooled.voiceSettings?.effective).toBeNull();
    expect(pinnedCooled.voiceSettings?.effectiveStatus).toEqual({
      state: "cooldown",
      cooldownUntil: new Date(now + 60_000).toISOString(),
    });
  });
});

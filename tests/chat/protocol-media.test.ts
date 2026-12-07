import { describe, expect, it } from "vitest";

import {
  encodeSSE,
  initialChatState,
  isChatEvent,
  messageText,
  parseChatEvent,
  reduceChat,
  type AiModelOverride,
  type AiProviderRateLimits,
  type AiProviderStatus,
  type AiProviderUsage,
  type AiSettingsClient,
  type AiSettingsSnapshot,
  type ChatEvent,
  type ChatState,
  type MediaKind,
  type MediaPart,
  type ToolPart,
  type UiMessagePart,
} from "../../src/chat/index.js";

const freezeDeep = <T>(value: T): T => {
  if (value !== null && typeof value === "object" && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const child of Object.values(value)) freezeDeep(child);
  }
  return value;
};

describe("chat protocol media, activityLabel, and AI settings extensions", () => {
  it("validates media ChatEvents via isChatEvent and SSE round-trip", () => {
    const imageMedia: MediaPart = {
      type: "media",
      id: "med-1",
      kind: "image",
      url: "/img/sunset.png",
      alt: "Sunset over ridge",
      title: "Sunset",
      mimeType: "image/png",
      width: 1024,
      height: 768,
      meta: { model: "flux", steps: 20 },
    };
    const videoEvent: ChatEvent = {
      type: "media",
      media: {
        type: "media",
        kind: "video",
        url: "https://cdn.example.com/clip.mp4",
        poster: "https://cdn.example.com/clip.jpg",
        mimeType: "video/mp4",
        durationSec: 12.5,
      },
    };
    const audioEvent: ChatEvent = {
      type: "media",
      media: {
        type: "media",
        kind: "audio",
        url: "/audio/voice.mp3",
        title: "Narration",
        durationSec: 4.2,
      },
    };
    const imageEvent: ChatEvent = { type: "media", media: imageMedia };

    for (const evt of [imageEvent, videoEvent, audioEvent]) {
      expect(isChatEvent(evt)).toBe(true);
      const wire = encodeSSE(evt);
      const dataLine = wire.replace(/^data: /, "").trim();
      expect(parseChatEvent(dataLine)).toEqual(evt);
    }
  });

  it("rejects malformed or unsafe media ChatEvents", () => {
    const invalidEvents: unknown[] = [
      { type: "media" },
      { type: "media", media: null },
      { type: "media", media: { type: "text", kind: "image", url: "/ok.png" } },
      { type: "media", media: { type: "media", kind: "pdf", url: "/doc.pdf" } },
      { type: "media", media: { type: "media", kind: "image", url: "" } },
      { type: "media", media: { type: "media", kind: "image", url: "javascript:alert(1)" } },
      { type: "media", media: { type: "media", kind: "image", url: "//evil.example/a.png" } },
      { type: "media", media: { type: "media", kind: "image", url: "file:///etc/passwd" } },
      {
        type: "media",
        media: { type: "media", kind: "image", url: "data:image/svg+xml,<svg onload=alert(1)>" },
      },
      {
        type: "media",
        media: { type: "media", kind: "image", url: "/ok.png", width: Number.NaN },
      },
      {
        type: "media",
        media: { type: "media", kind: "video", url: "/ok.mp4", poster: "javascript:alert(1)" },
      },
    ];

    for (const candidate of invalidEvents) {
      expect(isChatEvent(candidate), JSON.stringify(candidate)).toBe(false);
    }
  });

  it("validates optional activityLabel on tool_call events", () => {
    expect(
      isChatEvent({
        type: "tool_call",
        id: "tc1",
        name: "render_preview",
        args: { prompt: "sunset" },
        activityLabel: "Rendering preview…",
      }),
    ).toBe(true);

    expect(
      isChatEvent({
        type: "tool_call",
        id: "tc1",
        name: "render_preview",
        args: {},
        activityLabel: 42,
      }),
    ).toBe(false);
  });

  it("exports AiProviderUsage, AiProviderRateLimits on AiProviderStatus, and AiSettingsClient seam", async () => {
    const kind: MediaKind = "image";
    const part: UiMessagePart = { type: "media", kind, url: "/img/a.png" };
    expect(part.type).toBe("media");

    const usage: AiProviderUsage = {
      requests: 14,
      inputTokens: 50_000,
      outputTokens: 12_000,
      estimatedCostUsd: 3.5,
      capUsd: 10,
      utilization: 0.35,
      exceeded: false,
    };
    const rateLimits: AiProviderRateLimits = {
      limitRequests: 500,
      remainingRequests: 480,
      limitTokens: 200_000,
      remainingTokens: 195_000,
      resetAt: "2026-12-07T11:00:00.000Z",
      remainingCredits: 25,
      balanceUsd: 18.75,
    };
    const provider: AiProviderStatus = {
      id: "openai",
      state: "ready",
      usage,
      rateLimits,
    };
    const snapshot: AiSettingsSnapshot = {
      source: "defaults",
      effective: { provider: "openai", model: "gpt-4o" },
      override: null,
      ladder: ["openai"],
      providers: [provider],
      catalog: [],
      quickPicks: [],
      updatedAt: "2026-12-07T10:00:00.000Z",
    };

    const client: AiSettingsClient = {
      get: async () => snapshot,
      save: async (override: AiModelOverride | null) => ({
        ...snapshot,
        source: override ? "override" : "defaults",
        override,
      }),
      reset: async () => snapshot,
    };

    expect((await client.get()).providers[0]?.usage?.estimatedCostUsd).toBe(3.5);
    expect((await client.save({ provider: "openai", model: "gpt-4o" })).source).toBe("override");
    expect((await client.reset()).override).toBeNull();
  });
});

describe("reduceChat media and calm activity extensions", () => {
  it("tracks status.label and tool_call.activityLabel on ChatState and ToolPart, and appends media parts", () => {
    let state: ChatState = initialChatState();
    state = reduceChat(state, { type: "session", sessionId: "s1", messageId: "m1" }, 100);
    state = reduceChat(state, { type: "status", phase: "thinking", label: "Analyzing prompt…" });
    expect(state.statusLabel).toBe("Analyzing prompt…");
    expect(state.activityLabel).toBe("Analyzing prompt…");

    state = reduceChat(state, {
      type: "tool_call",
      id: "tc1",
      name: "render_preview",
      args: { prompt: "sunset" },
      activityLabel: "Rendering preview…",
    });
    expect(state.activityLabel).toBe("Rendering preview…");

    const runningTool = state.messages.at(-1)?.parts.find((p): p is ToolPart => p.type === "tool");
    expect(runningTool).toEqual({
      type: "tool",
      id: "tc1",
      name: "render_preview",
      args: { prompt: "sunset" },
      activityLabel: "Rendering preview…",
      status: "running",
    });

    state = reduceChat(state, { type: "tool_result", id: "tc1", ok: true, summary: "Rendered" });
    state = reduceChat(state, { type: "delta", text: "Here is your preview." });

    const mediaPayload: MediaPart = {
      type: "media",
      kind: "image",
      url: "/img/sunset.png",
      alt: "Sunset",
      meta: { model: "flux", seed: 7 },
    };
    state = reduceChat(freezeDeep(state), {
      type: "media",
      media: mediaPayload,
    });

    // Mutate original payload after reduction to verify clean cloning.
    mediaPayload.alt = "Mutated";
    if (mediaPayload.meta) {
      mediaPayload.meta.seed = 999;
    }

    state = reduceChat(state, { type: "done", finishReason: "stop" });

    const assistant = state.messages.at(-1);
    expect(assistant?.parts).toContainEqual({
      type: "tool",
      id: "tc1",
      name: "render_preview",
      args: { prompt: "sunset" },
      activityLabel: "Rendering preview…",
      status: "done",
      summary: "Rendered",
    });
    expect(assistant?.parts).toContainEqual({
      type: "media",
      kind: "image",
      url: "/img/sunset.png",
      alt: "Sunset",
      meta: { model: "flux", seed: 7 },
    });
    expect(messageText(assistant!)).toBe("Here is your preview.");
    expect(state.activityLabel).toBeUndefined();
  });

  it("clears activityLabel on done, aborted, abort, and error terminal events", () => {
    let streaming = reduceChat(
      initialChatState(),
      { type: "session", sessionId: "s1", messageId: "m1" },
      1,
    );
    streaming = reduceChat(streaming, {
      type: "tool_call",
      id: "t1",
      name: "search",
      args: {},
      activityLabel: "Searching docs…",
    });
    expect(streaming.activityLabel).toBe("Searching docs…");

    const terminals = [
      { type: "done", finishReason: "stop" } as const,
      { type: "aborted" } as const,
      { type: "abort" } as const,
      { type: "error", code: "unavailable", message: "Oops", retryable: true } as const,
    ];
    for (const terminal of terminals) {
      const next = reduceChat(streaming, terminal);
      expect(next.activityLabel, terminal.type).toBeUndefined();
    }
  });

  it("clears stale activityLabel across unlabelled tool_call, tool_result, and text delta", () => {
    let state = reduceChat(
      initialChatState(),
      { type: "session", sessionId: "s1", messageId: "m1" },
      10,
    );
    state = reduceChat(state, { type: "status", phase: "thinking", label: "Analyzing prompt…" });
    expect(state.activityLabel).toBe("Analyzing prompt…");

    // Unlabelled tool call clears prior status activityLabel so UI falls back to humanized tool name
    state = reduceChat(state, { type: "tool_call", id: "t1", name: "fetch_docs", args: {} });
    expect(state.activityLabel).toBeUndefined();

    // Parallel labelled tool sets activityLabel, then completing it clears back to undefined
    state = reduceChat(state, {
      type: "tool_call",
      id: "t2",
      name: "render_chart",
      args: {},
      activityLabel: "Rendering chart…",
    });
    expect(state.activityLabel).toBe("Rendering chart…");

    state = reduceChat(state, { type: "tool_result", id: "t2", ok: true });
    expect(state.activityLabel).toBeUndefined();

    state = reduceChat(state, { type: "tool_result", id: "t1", ok: true });
    expect(state.activityLabel).toBeUndefined();

    // Subsequent status clears once text delta begins streaming
    state = reduceChat(state, { type: "status", phase: "thinking", label: "Synthesizing…" });
    expect(state.activityLabel).toBe("Synthesizing…");
    state = reduceChat(state, { type: "delta", text: "Answer." });
    expect(state.activityLabel).toBeUndefined();
  });

  it("synthesizes a streaming assistant message when media arrives before session", () => {
    const next = reduceChat(
      initialChatState(),
      {
        type: "media",
        media: { type: "media", kind: "audio", url: "/audio/clip.mp3", durationSec: 3 },
      },
      500,
    );
    expect(next.status).toBe("streaming");
    expect(next.activeMessageId).toBe("assistant-0");
    expect(next.messages).toHaveLength(1);
    expect(next.messages[0]).toMatchObject({
      id: "assistant-0",
      role: "assistant",
      status: "streaming",
      createdAt: 500,
      parts: [{ type: "media", kind: "audio", url: "/audio/clip.mp3", durationSec: 3 }],
    });
  });

  it("deeply clones MediaPart metadata in initialChatState and load actions", () => {
    const meta = { model: "flux", steps: 12 };
    const seeded = initialChatState({
      messages: [
        {
          id: "m1",
          role: "assistant",
          status: "done",
          createdAt: 1,
          parts: [{ type: "media", kind: "image", url: "/a.png", meta }],
        },
      ],
    });
    meta.steps = 99;
    const seededPart = seeded.messages[0]?.parts[0];
    expect(seededPart).toEqual({
      type: "media",
      kind: "image",
      url: "/a.png",
      meta: { model: "flux", steps: 12 },
    });

    const loadMeta = { model: "sdxl", seed: 42 };
    const loaded = reduceChat(initialChatState(), {
      type: "load",
      sessionId: "s-loaded",
      messages: [
        {
          id: "m2",
          role: "assistant",
          status: "done",
          createdAt: 2,
          parts: [{ type: "media", kind: "image", url: "/b.png", meta: loadMeta }],
        },
      ],
    });
    loadMeta.seed = 777;
    const loadedPart = loaded.messages[0]?.parts[0];
    expect(loaded.sessionId).toBe("s-loaded");
    expect(loadedPart).toEqual({
      type: "media",
      kind: "image",
      url: "/b.png",
      meta: { model: "sdxl", seed: 42 },
    });
  });
});

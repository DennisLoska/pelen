import { describe, expect, expectTypeOf, it, vi } from "vitest";

import {
  aiSettingsEndpoints,
  chatEndpoints,
  sseTransport,
  type AiCapability,
  type AiCapabilityModel,
  type AiCapabilityState,
  type AiLadderState,
  type AiLadderWrite,
  type AiModelEnabledWrite,
  type AiModelsQuery,
  type AiModelSettings,
  type AiProviderModelDiscoveryIssue,
  type AiProviderModelOption,
  type AiProviderModels,
  type AiProviderModelSource,
  type AiRoute,
  type AiSettingsClient,
  type AiSettingsEndpoints,
  type AiSettingsSnapshot,
} from "../../src/chat/index.js";

const okResponse = () =>
  new Response('data: {"type":"done","finishReason":"stop"}\n\n', {
    status: 200,
    headers: { "content-type": "text/event-stream", "x-pelen-chat": "1" },
  });

const drain = async (transport: ReturnType<typeof sseTransport>) => {
  const events: unknown[] = [];
  for await (const event of transport({ message: { content: "hi" } }, new AbortController().signal)) {
    events.push(event);
  }
  return events;
};

describe("chatEndpoints", () => {
  it.each([
    [
      undefined,
      {
        chat: "/api/chat",
        sessions: "/api/chat/sessions",
        aiSettings: "/api/ai/settings",
        attachments: "/api/chat/attachments",
      },
    ],
    [
      "/api",
      {
        chat: "/api/chat",
        sessions: "/api/chat/sessions",
        aiSettings: "/api/ai/settings",
        attachments: "/api/chat/attachments",
      },
    ],
    [
      "/api/",
      {
        chat: "/api/chat",
        sessions: "/api/chat/sessions",
        aiSettings: "/api/ai/settings",
        attachments: "/api/chat/attachments",
      },
    ],
    [
      "/v1/pelen//",
      {
        chat: "/v1/pelen/chat",
        sessions: "/v1/pelen/chat/sessions",
        aiSettings: "/v1/pelen/ai/settings",
        attachments: "/v1/pelen/chat/attachments",
      },
    ],
    [
      "",
      {
        chat: "/chat",
        sessions: "/chat/sessions",
        aiSettings: "/ai/settings",
        attachments: "/chat/attachments",
      },
    ],
    [
      "/",
      {
        chat: "/chat",
        sessions: "/chat/sessions",
        aiSettings: "/ai/settings",
        attachments: "/chat/attachments",
      },
    ],
    [
      "https://api.example.com/api/",
      {
        chat: "https://api.example.com/api/chat",
        sessions: "https://api.example.com/api/chat/sessions",
        aiSettings: "https://api.example.com/api/ai/settings",
        attachments: "https://api.example.com/api/chat/attachments",
      },
    ],
  ])("derives endpoints from apiBase %j", (apiBase, expected) => {
    expect(chatEndpoints(apiBase)).toEqual(expected);
  });

  it.each(["/api?x=1", "/api#frag"])("rejects %j with TypeError", (apiBase) => {
    expect(() => chatEndpoints(apiBase)).toThrow(/apiBase/);
    expect(() => chatEndpoints(apiBase)).toThrow(TypeError);
  });

  it("still returns exactly the chat, sessions, aiSettings and attachments keys", () => {
    expect(Object.keys(chatEndpoints("/api")).sort()).toEqual([
      "aiSettings",
      "attachments",
      "chat",
      "sessions",
    ]);
  });
});

describe("aiSettingsEndpoints", () => {
  it.each([
    ["/api/ai/settings", "/api/ai/settings"],
    ["/custom/ai/settings//", "/custom/ai/settings"],
    ["https://example.test/ai/settings/", "https://example.test/ai/settings"],
  ])("derives the ladder and model endpoints from %j", (endpoint, base) => {
    expect(aiSettingsEndpoints(endpoint)).toEqual({ ladders: `${base}/ladders`, models: `${base}/models` });
  });

  it.each(["", "   ", "/api/ai/settings?x=1", "/api/ai/settings#top"])("rejects %j with TypeError", (endpoint) => {
    expect(() => aiSettingsEndpoints(endpoint)).toThrow(TypeError);
    expect(() => aiSettingsEndpoints(endpoint)).toThrow(/settingsEndpoint/);
  });
});

describe("AI Settings contract types", () => {
  it("keeps one shape for every capability", () => {
    expectTypeOf<AiCapability>().toEqualTypeOf<"chat" | "embedding" | "image" | "transcription">();
    expectTypeOf<AiSettingsSnapshot["capabilities"]>().toEqualTypeOf<Partial<Record<AiCapability, AiCapabilityState>>>();
    expectTypeOf<AiSettingsSnapshot["models"]>().toEqualTypeOf<AiModelSettings>();
    expectTypeOf<AiCapabilityState["ladder"]>().toEqualTypeOf<AiLadderState | undefined>();
    expectTypeOf<AiLadderState["deployment"]>().toEqualTypeOf<readonly AiRoute[]>();
    expectTypeOf<AiLadderState["saved"]>().toEqualTypeOf<readonly AiRoute[] | null>();
    expectTypeOf<AiLadderWrite["routes"]>().toEqualTypeOf<readonly AiRoute[] | null>();
  });

  it("describes provider models and their issues", () => {
    expectTypeOf<AiProviderModelSource>().toEqualTypeOf<"live" | "stale" | "catalog" | "saved">();
    expectTypeOf<AiProviderModelDiscoveryIssue>().toEqualTypeOf<
      "unconfigured" | "unsupported" | "unauthorized" | "rate_limited" | "timeout" | "unavailable"
    >();
    expectTypeOf<AiProviderModelOption>().toExtend<AiCapabilityModel>();
    expectTypeOf<AiProviderModelOption["source"]>().toEqualTypeOf<AiProviderModelSource>();
    expectTypeOf<AiProviderModels["models"]>().toEqualTypeOf<readonly AiProviderModelOption[]>();
    expectTypeOf<AiProviderModels["checkedAt"]>().toEqualTypeOf<string | null>();
  });

  it("gives the client four methods that accept a signal", () => {
    expectTypeOf<keyof AiSettingsClient>().toEqualTypeOf<"get" | "saveLadder" | "models" | "setModelEnabled">();
    expectTypeOf<AiSettingsClient["saveLadder"]>().toEqualTypeOf<
      (input: AiLadderWrite, signal?: AbortSignal) => Promise<AiSettingsSnapshot>
    >();
    expectTypeOf<AiSettingsClient["models"]>().toEqualTypeOf<
      (query: AiModelsQuery, signal?: AbortSignal) => Promise<AiProviderModels>
    >();
    expectTypeOf<AiSettingsClient["setModelEnabled"]>().toEqualTypeOf<
      (input: AiModelEnabledWrite, signal?: AbortSignal) => Promise<AiSettingsSnapshot>
    >();
    expectTypeOf<keyof AiSettingsEndpoints>().toEqualTypeOf<"ladders" | "models">();
  });
});

describe("sseTransport defaults", () => {
  it("posts to /api/chat when called without options", async () => {
    const fetch = vi.fn<typeof globalThis.fetch>(async () => okResponse());
    vi.stubGlobal("fetch", fetch);
    try {
      await drain(sseTransport());
    } finally {
      vi.unstubAllGlobals();
    }
    expect(fetch.mock.calls[0]![0]).toBe("/api/chat");
  });

  it("derives the URL from apiBase and lets an explicit url win", async () => {
    const fetch = vi.fn<typeof globalThis.fetch>(async () => okResponse());
    await drain(sseTransport({ apiBase: "/v2/", fetch }));
    await drain(sseTransport({ apiBase: "/v2", url: "/custom", fetch }));
    expect(fetch.mock.calls.map((call) => call[0])).toEqual(["/v2/chat", "/custom"]);
  });

  it("throws TypeError at creation for an invalid apiBase", () => {
    expect(() => sseTransport({ apiBase: "/api?x" })).toThrow(TypeError);
    expect(() => sseTransport({ apiBase: "?bad" })).toThrow(TypeError);
  });

  it("does not evaluate a browser-only url getter during construction", () => {
    const opts = {
      get url(): string {
        throw new Error("SSR no window");
      },
    };
    expect(() => sseTransport(opts)).not.toThrow();
  });

  it("reads an inherited url getter once per request and falls back to apiBase", async () => {
    const urls = ["/one", "/two"];
    class Options {
      apiBase = "/v2";
      fetch = vi.fn<typeof globalThis.fetch>(async () => okResponse());
      get url() {
        return urls.shift();
      }
    }
    const opts = new Options();
    const transport = sseTransport(opts);
    expect(urls).toHaveLength(2);
    await drain(transport);
    await drain(transport);
    await drain(transport);
    expect(opts.fetch.mock.calls.map((call) => call[0])).toEqual(["/one", "/two", "/v2/chat"]);
  });

  it("reads options.url per request so later mutations and getters are honoured", async () => {
    const fetch = vi.fn<typeof globalThis.fetch>(async () => okResponse());
    const opts: { url?: string; fetch: typeof globalThis.fetch } = { url: "/first", fetch };
    const transport = sseTransport(opts);
    await drain(transport);
    opts.url = "/second";
    await drain(transport);

    let current = "/getter-a";
    const getterTransport = sseTransport({
      fetch,
      get url() {
        return current;
      },
    });
    await drain(getterTransport);
    current = "/getter-b";
    await drain(getterTransport);

    expect(fetch.mock.calls.map((call) => call[0])).toEqual([
      "/first",
      "/second",
      "/getter-a",
      "/getter-b",
    ]);
  });

  it("validates apiBase at creation even when url is resolved per request", () => {
    expect(() => sseTransport({ apiBase: "/api#frag" })).toThrow(TypeError);
  });
});

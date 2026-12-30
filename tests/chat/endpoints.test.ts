import { describe, expect, expectTypeOf, it, vi } from "vitest";

import {
  aiSettingsLadderEndpoints,
  aiSettingsCapabilitiesEndpoint,
  aiSettingsModelsEndpoint,
  chatEndpoints,
  sseTransport,
  type AiCatalogModel,
  type AiLadderClient,
  type AiLadderState,
  type AiLadderWrite,
  type AiModelOverride,
  type AiModelsClient,
  type AiModelSettings,
  type AiProviderModelDiscoveryIssue,
  type AiProviderModels,
  type AiProviderModelOption,
  type AiProviderModelSource,
  type AiSettingsClient,
  type AiSettingsLadderEndpoints,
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

describe("aiSettingsLadderEndpoints", () => {
  it.each([
    [
      "/api/ai/settings",
      { ladder: "/api/ai/settings/ladder", models: "/api/ai/settings/ladder/models" },
    ],
    [
      "/custom/ai/settings/",
      { ladder: "/custom/ai/settings/ladder", models: "/custom/ai/settings/ladder/models" },
    ],
    [
      "https://example.test/ai/settings/",
      {
        ladder: "https://example.test/ai/settings/ladder",
        models: "https://example.test/ai/settings/ladder/models",
      },
    ],
  ])("derives ladder endpoints from settingsEndpoint %j", (settingsEndpoint, expected) => {
    expect(aiSettingsLadderEndpoints(settingsEndpoint)).toEqual(expected);
  });

  it("rejects a query, fragment or blank settingsEndpoint with TypeError", () => {
    expect(aiSettingsLadderEndpoints("/api/ai/settings")).toEqual({
      ladder: "/api/ai/settings/ladder",
      models: "/api/ai/settings/ladder/models",
    });

    for (const settingsEndpoint of ["/api/ai/settings?x=1", "/api/ai/settings#frag", "", "   "]) {
      expect(() => aiSettingsLadderEndpoints(settingsEndpoint)).toThrow(TypeError);
    }
  });
});

describe("aiSettingsModelsEndpoint", () => {
  it.each([
    ["/api/ai/settings", "/api/ai/settings/models"],
    ["/custom/ai/settings//", "/custom/ai/settings/models"],
    ["https://example.test/ai/settings/", "https://example.test/ai/settings/models"],
  ])("derives the models endpoint from %j", (endpoint, expected) => {
    expect(aiSettingsModelsEndpoint(endpoint)).toBe(expected);
  });

  it.each(["", "   ", "/api/ai/settings?x=1", "/api/ai/settings#top"])("rejects %j with TypeError", (endpoint) => {
    expect(() => aiSettingsModelsEndpoint(endpoint)).toThrow(TypeError);
    expect(() => aiSettingsModelsEndpoint(endpoint)).toThrow(/settingsEndpoint/);
  });

  it("keeps the model surfaces optional", () => {
    expectTypeOf<AiSettingsSnapshot["modelSettings"]>().toEqualTypeOf<AiModelSettings | undefined>();
    expectTypeOf<AiSettingsClient["models"]>().toEqualTypeOf<AiModelsClient | undefined>();
  });
});

describe("aiSettingsCapabilitiesEndpoint", () => {
  it("derives the capabilities endpoint and rejects invalid input", () => {
    expect(aiSettingsCapabilitiesEndpoint("/api/ai/settings/")).toBe("/api/ai/settings/capabilities");
    expect(() => aiSettingsCapabilitiesEndpoint("/api/ai/settings?x=1")).toThrow(TypeError);
  });
});

describe("AI Settings ladder contract types", () => {
  it("exposes the documented Ladder Override literals and nullability", () => {
    expectTypeOf<AiProviderModelSource>().toEqualTypeOf<"live" | "stale" | "catalog" | "saved">();
    expectTypeOf<AiProviderModelDiscoveryIssue>().toEqualTypeOf<
      "unconfigured" | "unsupported" | "unauthorized" | "rate_limited" | "timeout" | "unavailable"
    >();

    expectTypeOf<AiLadderState["revision"]>().toEqualTypeOf<string>();
    expectTypeOf<AiLadderState["deployment"]>().toEqualTypeOf<readonly AiModelOverride[]>();
    expectTypeOf<AiLadderState["saved"]>().toEqualTypeOf<readonly AiModelOverride[] | null>();
    expectTypeOf<AiLadderState["invalid"]>().toEqualTypeOf<boolean>();

    expectTypeOf<AiLadderWrite["expectedRevision"]>().toEqualTypeOf<string>();
    expectTypeOf<AiLadderWrite["routes"]>().toEqualTypeOf<readonly AiModelOverride[] | null>();

    expectTypeOf<AiProviderModelOption>().toExtend<AiCatalogModel>();
    expectTypeOf<AiProviderModelOption["source"]>().toEqualTypeOf<AiProviderModelSource>();
    expectTypeOf<AiProviderModels["provider"]>().toEqualTypeOf<string>();
    expectTypeOf<AiProviderModels["models"]>().toEqualTypeOf<readonly AiProviderModelOption[]>();
    expectTypeOf<AiProviderModels["issues"]>().toEqualTypeOf<
      readonly AiProviderModelDiscoveryIssue[]
    >();
    expectTypeOf<AiProviderModels["checkedAt"]>().toEqualTypeOf<string | null>();
  });

  it("accepts the documented values at runtime", () => {
    const state = {
      revision: "rev-1",
      deployment: [{ provider: "openai", model: "gpt-6.2-sol" }],
      saved: null,
      invalid: false,
    } satisfies AiLadderState;
    const write = { expectedRevision: state.revision, routes: null } satisfies AiLadderWrite;
    const models = {
      provider: "openai",
      models: [{ provider: "openai", model: "gpt-6.2-sol", capabilities: [], source: "live" }],
      issues: [],
      checkedAt: null,
    } satisfies AiProviderModels;

    expect(write.routes).toBeNull();
    expect(state.deployment).toHaveLength(1);
    expect(models.models[0]?.source).toBe("live");
    expect(models.checkedAt).toBeNull();
  });

  it("adds optional ladder members without breaking the existing snapshot and client", () => {
    expectTypeOf<AiSettingsSnapshot["ladderSettings"]>().toEqualTypeOf<
      AiLadderState | undefined
    >();
    expectTypeOf<AiSettingsClient["ladder"]>().toEqualTypeOf<AiLadderClient | undefined>();
    expectTypeOf<AiSettingsLadderEndpoints>().toEqualTypeOf<{
      readonly ladder: string;
      readonly models: string;
    }>();

    expectTypeOf<AiLadderClient["save"]>().toEqualTypeOf<
      (input: AiLadderWrite, signal?: AbortSignal) => Promise<AiSettingsSnapshot>
    >();
    expectTypeOf<AiLadderClient["models"]>().toEqualTypeOf<
      (provider: string, signal?: AbortSignal) => Promise<AiProviderModels>
    >();
    expectTypeOf<AiLadderClient["refreshModels"]>().toEqualTypeOf<
      (provider: string, signal?: AbortSignal) => Promise<AiProviderModels>
    >();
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

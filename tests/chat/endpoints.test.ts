import { describe, expect, it, vi } from "vitest";

import { chatEndpoints, sseTransport } from "../../src/chat/index.js";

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
      { chat: "/api/chat", sessions: "/api/chat/sessions", aiSettings: "/api/ai/settings" },
    ],
    ["/api", { chat: "/api/chat", sessions: "/api/chat/sessions", aiSettings: "/api/ai/settings" }],
    ["/api/", { chat: "/api/chat", sessions: "/api/chat/sessions", aiSettings: "/api/ai/settings" }],
    [
      "/v1/pelen//",
      {
        chat: "/v1/pelen/chat",
        sessions: "/v1/pelen/chat/sessions",
        aiSettings: "/v1/pelen/ai/settings",
      },
    ],
    ["", { chat: "/chat", sessions: "/chat/sessions", aiSettings: "/ai/settings" }],
    ["/", { chat: "/chat", sessions: "/chat/sessions", aiSettings: "/ai/settings" }],
    [
      "https://api.example.com/api/",
      {
        chat: "https://api.example.com/api/chat",
        sessions: "https://api.example.com/api/chat/sessions",
        aiSettings: "https://api.example.com/api/ai/settings",
      },
    ],
  ])("derives endpoints from apiBase %j", (apiBase, expected) => {
    expect(chatEndpoints(apiBase)).toEqual(expected);
  });

  it.each(["/api?x=1", "/api#frag"])("rejects %j with TypeError", (apiBase) => {
    expect(() => chatEndpoints(apiBase)).toThrow(/apiBase/);
    expect(() => chatEndpoints(apiBase)).toThrow(TypeError);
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
  });
});

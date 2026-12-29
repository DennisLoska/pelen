import { describe, expect, it, vi } from "vitest";
import { AnthropicMessagesTransport } from "../../../src/ai/transports/anthropic-messages.js";
import type { CompletionRequest, Router, StreamEvent } from "../../../src/ai/types.js";
import {
  defaultRouterStreamAdapter,
  streamRouterTurnInternal,
} from "../../../src/chat/server/router-adapter.js";
import {
  createTestRouter,
  fail,
  reply,
  runChatTurn,
  scriptedProvider,
  testSessionStore,
} from "../../../src/testing/index.js";

describe("defaultRouterStreamAdapter", () => {
  it("maps streamed text, reasoning, tool calls, route, usage and forwards options", async () => {
    const route = { provider: "p", model: "m" }; const usage = { inputTokens: 2, outputTokens: 3, totalTokens: 5 };
    const events: StreamEvent[] = [
      { type: "start", route }, { type: "text-delta", text: "hello" }, { type: "reasoning-delta", text: "think" },
      { type: "tool-call", toolCall: { id: "t", name: "search", arguments: '{"q":"x"}' } }, { type: "finish", route, reason: "length", usage },
    ];
    const stream = vi.fn(function* () { for (const event of events) yield event; });
    const router = { stream } as unknown as Router;
    const controller = new AbortController(); const onText = vi.fn(); const onReasoning = vi.fn(); const tools = [{ name: "search", description: "s", parameters: {}, execute: async () => null }];
    const result = await defaultRouterStreamAdapter({ router, messages: [], tools, route: { provider: "p", model: "pinned" }, signal: controller.signal, onText, onReasoning });
    expect(onText).toHaveBeenCalledWith("hello"); expect(onReasoning).toHaveBeenCalledWith("think");
    expect(result).toMatchObject({ text: "hello", reasoning: "think", toolCalls: [{ id: "t", name: "search", args: { q: "x" } }], finish: "length", route, usage });
    expect(stream).toHaveBeenCalledWith(expect.objectContaining({ signal: controller.signal, tools: [{ name: "search", description: "s", inputSchema: {} }], provider: "p", model: "pinned" }));
  });

  it("drops streamed tool calls and replay metadata when the finish reason is content_filter", async () => {
    const route = { provider: "google", model: "gemini-4-hydrogen" };
    const events: StreamEvent[] = [
      { type: "start", route },
      {
        type: "tool-call",
        toolCall: {
          id: "gemini-call-0",
          name: "dangerous",
          arguments: '{"cmd":"rm"}',
          providerMetadata: { gemini: { thoughtSignature: "sig-blocked" } },
        },
      },
      { type: "finish", route, reason: "content_filter" },
    ];
    const stream = vi.fn(function* () {
      for (const event of events) yield event;
    });
    const router = { stream } as unknown as Router;
    const input = {
      router,
      messages: [],
      tools: [],
      signal: new AbortController().signal,
      onText: () => {},
      onReasoning: () => {},
    };

    const internal = await streamRouterTurnInternal(input);
    expect(internal.turn.finish).toBe("content_filter");
    expect(internal.turn.toolCalls).toEqual([]);
    expect(internal.toolCallMetadata).toEqual([]);

    const turn = await defaultRouterStreamAdapter(input);
    expect(turn.finish).toBe("content_filter");
    expect(turn.toolCalls).toEqual([]);
  });
});

it.each([
  ['"hello"', { _raw: "hello" }],
  ['[1,2]', { _raw: [1, 2] }],
  ['42', { _raw: 42 }],
  ['true', { _raw: true }],
  ['null', { _raw: null }],
  ['{malformed', { _raw: "{malformed" }],
  ['{"x":1}', { x: 1 }],
])("replays tool args %s as an Anthropic-compatible object", async (raw, expected) => {
  const route = { provider: "anthropic", model: "claude-test" };
  const events: StreamEvent[] = [{ type: "tool-call", toolCall: { id: "t", name: "lookup", arguments: raw } }];
  const upstream = vi.fn<typeof fetch>(async () => new Response(JSON.stringify({
    id: "msg", type: "message", role: "assistant", model: route.model,
    content: [{ type: "text", text: "done" }], stop_reason: "end_turn",
    usage: { input_tokens: 1, output_tokens: 1 },
  }), { headers: { "content-type": "application/json" } }));
  const transport = new AnthropicMessagesTransport({ apiKey: "test", baseURL: "https://provider.invalid", fetch: upstream });
  const signal = new AbortController().signal;
  const router = {
    async *stream(request: CompletionRequest) {
      if (request.messages.some(m => m.role === "tool")) {
        const completion = await transport.complete({ request, route, signal, headers: {} });
        yield { type: "text-delta", text: completion.text };
      } else yield* events;
    },
  } as unknown as Router;
  const input = { router, tools: [], signal, onText: () => {}, onReasoning: () => {} };
  const user = { id: "u", role: "user" as const, content: "hello", createdAt: 0 };
  const first = await defaultRouterStreamAdapter({ ...input, messages: [user] });
  const second = await defaultRouterStreamAdapter({ ...input, messages: [
    user, { id: "a", role: "assistant", content: "", createdAt: 0, toolCalls: first.toolCalls },
    { id: "r", role: "tool", toolCallId: "t", content: "result", createdAt: 0 },
  ] });
  expect(second.text).toBe("done");
  expect(upstream).toHaveBeenCalledOnce();
  const requestInit = upstream.mock.calls[0]?.[1] as RequestInit | undefined;
  expect(JSON.parse(String(requestInit?.body)).messages[1].content).toContainEqual(expect.objectContaining({ type: "tool_use", input: expected }));
});

it.each([false, true])("keeps attachment-only turns valid through Anthropic (history replay: %s)", async (replay) => {
  const route = { provider: "anthropic", model: "claude-test" };
  const upstream = vi.fn<typeof fetch>(async (_input, init) => {
    const body = JSON.parse(String(init?.body));
    if (body.messages.some((message: { role: string; content: unknown }) => message.role === "user" && message.content === "")) {
      return new Response(JSON.stringify({ error: { type: "invalid_request_error", message: "empty content" } }), { status: 400 });
    }
    return new Response(JSON.stringify({
      id: "msg", type: "message", role: "assistant", model: route.model,
      content: [{ type: "text", text: "done" }], stop_reason: "end_turn",
      usage: { input_tokens: 1, output_tokens: 1 },
    }), { headers: { "content-type": "application/json" } });
  });
  const transport = new AnthropicMessagesTransport({ apiKey: "test", baseURL: "https://provider.invalid", fetch: upstream });
  const signal = new AbortController().signal;
  const router = {
    async *stream(request: CompletionRequest) {
      const completion = await transport.complete({ request, route, signal, headers: {} });
      yield { type: "text-delta", text: completion.text };
    },
  } as unknown as Router;
  const attachment = { id: "private-id", name: "notes.pdf", mimeType: "application/pdf", size: 512, url: "https://private.invalid/file", secret: "private-field" };
  const user = { id: "u", role: "user" as const, content: "", createdAt: 0, attachments: [attachment] };
  const messages = replay ? [
    user,
    { id: "a", role: "assistant" as const, content: "previous reply", createdAt: 1 },
    { id: "u2", role: "user" as const, content: "review", createdAt: 2, attachments: [attachment] },
  ] : [user];
  const result = await defaultRouterStreamAdapter({ router, messages, tools: [], signal, onText: () => {}, onReasoning: () => {} });
  expect(result.text).toBe("done");
  expect(upstream).toHaveBeenCalledOnce();
  const body = String(upstream.mock.calls[0]?.[1]?.body);
  const wire = JSON.parse(body);
  expect(wire.messages[0].content).toBe("[Attachments: notes.pdf (application/pdf, 512 B)]");
  if (replay) expect(wire.messages[2].content).toBe("review\n\n[Attachments: notes.pdf (application/pdf, 512 B)]");
  expect(body).not.toContain(attachment.url);
  expect(body).not.toContain(attachment.secret);
  expect(body).not.toContain(attachment.id);
});

describe("defaultRouterStreamAdapter ladder forwarding", () => {
  const ladder = [
    { provider: "alpha", model: "alpha-live" },
    { provider: "beta", model: "beta-default" },
  ];

  it("forwards a Route Ladder onto the CompletionRequest when supplied", async () => {
    const requests: CompletionRequest[] = [];
    const stream = vi.fn(function* (request: CompletionRequest) {
      requests.push(request);
      yield { type: "start" as const, route: ladder[0]! };
      yield { type: "text-delta" as const, text: "ok" };
      yield { type: "finish" as const, route: ladder[0]!, reason: "stop" as const };
    });
    const router = { stream } as unknown as Router;

    const turn = await defaultRouterStreamAdapter({
      router,
      messages: [],
      tools: [],
      ladder,
      signal: new AbortController().signal,
      onText: () => {},
      onReasoning: () => {},
    });

    expect(turn.text).toBe("ok");
    expect(requests).toHaveLength(1);
    expect(requests[0]?.ladder).toEqual(ladder);
    expect(requests[0]?.provider).toBeUndefined();
    expect(requests[0]?.model).toBeUndefined();
  });

  it("does not add a ladder key when none is supplied", async () => {
    const requests: CompletionRequest[] = [];
    const stream = vi.fn(function* (request: CompletionRequest) {
      requests.push(request);
      yield { type: "finish" as const, route: { provider: "p", model: "m" }, reason: "stop" as const };
    });
    const router = { stream } as unknown as Router;

    await defaultRouterStreamAdapter({
      router,
      messages: [],
      tools: [],
      signal: new AbortController().signal,
      onText: () => {},
      onReasoning: () => {},
    });

    expect(requests).toHaveLength(1);
    expect(Object.prototype.hasOwnProperty.call(requests[0], "ladder")).toBe(false);
  });
});

describe("defaultRouterStreamAdapter promptCache and cacheWriteInputTokens", () => {
  it("forwards promptCache and promptCacheKey onto CompletionRequest when supplied", async () => {
    const requests: CompletionRequest[] = [];
    const stream = vi.fn(function* (request: CompletionRequest) {
      requests.push(request);
      yield { type: "finish" as const, route: { provider: "p", model: "m" }, reason: "stop" as const };
    });
    const router = { stream } as unknown as Router;

    await defaultRouterStreamAdapter({
      router,
      messages: [],
      tools: [],
      promptCache: { mode: "auto", retention: "extended" },
      promptCacheKey: "pelen-chat-0123456789abcdef0123456789abcdef",
      signal: new AbortController().signal,
      onText: () => {},
      onReasoning: () => {},
    });

    expect(requests).toHaveLength(1);
    expect(requests[0]?.promptCache).toEqual({ mode: "auto", retention: "extended" });
    expect(requests[0]?.promptCacheKey).toBe("pelen-chat-0123456789abcdef0123456789abcdef");
  });

  it("copies event.usage.cacheWriteInputTokens onto turn.usage and passes it to router.usage.estimate", async () => {
    const route = { provider: "anthropic", model: "claude-sonnet-4-5" };
    const eventUsage = {
      inputTokens: 1_000,
      outputTokens: 200,
      totalTokens: 1_200,
      cachedInputTokens: 100,
      cacheWriteInputTokens: 400,
    };
    const stream = vi.fn(function* () {
      yield { type: "start" as const, route };
      yield { type: "text-delta" as const, text: "cached" };
      yield { type: "finish" as const, route, reason: "stop" as const, usage: eventUsage };
    });
    const estimate = vi.fn(() => 0.0063);
    const router = { stream, usage: { estimate } } as unknown as Router;

    const turn = await defaultRouterStreamAdapter({
      router,
      messages: [],
      tools: [],
      signal: new AbortController().signal,
      onText: () => {},
      onReasoning: () => {},
    });

    expect(estimate).toHaveBeenCalledWith(
      "claude-sonnet-4-5",
      expect.objectContaining({
        inputTokens: 1_000,
        outputTokens: 200,
        cachedInputTokens: 100,
        cacheWriteInputTokens: 400,
      }),
    );
    expect(turn.usage).toEqual({
      inputTokens: 1_000,
      outputTokens: 200,
      totalTokens: 1_200,
      cachedInputTokens: 100,
      cacheWriteInputTokens: 400,
      estimatedCostUsd: 0.0063,
    });
  });
});

describe("chat engine auth fallback with default Router policy", () => {
  it("falls back to the second Route when the first Route fails with auth", async () => {
    const rig = createTestRouter({
      providers: [
        scriptedProvider("opencode-go", [fail.auth({ status: 403 })], {
          defaultModel: "deepseek-v4.1-flash",
        }),
        scriptedProvider("anthropic", [reply.text("Fallback answer")], {
          defaultModel: "claude-haiku-5-5",
        }),
      ],
    });

    const turn = await runChatTurn(
      { router: rig.router, store: testSessionStore() },
      { message: { content: "hello" } },
    );

    expect(turn.error).toBeUndefined();
    expect(turn.text).toBe("Fallback answer");
    expect(rig.provider("opencode-go").calls).toHaveLength(1);
    expect(rig.provider("anthropic").calls).toHaveLength(1);
    rig.verify();
  });
});

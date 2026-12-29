import { describe, expect, it } from "vitest";

import { isNonResponseFormatCapabilityError, PelenError } from "../../../src/ai/errors.js";
import { AnthropicMessagesTransport } from "../../../src/ai/transports/anthropic-messages.js";
import type {
  CompletionRequest,
  ContentPart,
  ModelDefinition,
  Route,
  StreamEvent,
  ToolChoice,
  TransportRequest,
} from "../../../src/ai/types.js";
import type { TransportProviderKind } from "../../../src/ai/transports/http-errors.js";
import { createRecordingFetch } from "../helpers/fetch.js";
import type { RecordedRequest, RecordingFetch, SyntheticResponse } from "../helpers/fetch.js";

const API_KEY = "synthetic-key";
const BASE_URL = "https://provider.invalid/v1";
const DEFAULT_VERSION = "2023-06-01";
const ANTHROPIC_MODEL = "claude-sonnet-5-5";

const route: Route = { provider: "anthropic", model: ANTHROPIC_MODEL };

interface Frame {
  event: string;
  data: unknown;
}

function setup(
  responses: readonly SyntheticResponse[],
  options: {
    anthropicVersion?: string;
    models?: readonly ModelDefinition[];
    providerKind?: TransportProviderKind;
  } = {},
): { transport: AnthropicMessagesTransport; recording: RecordingFetch } {
  const recording = createRecordingFetch(responses);
  const transport = new AnthropicMessagesTransport({
    apiKey: API_KEY,
    baseURL: BASE_URL,
    fetch: recording.fetch,
    ...(options.anthropicVersion !== undefined
      ? { anthropicVersion: options.anthropicVersion }
      : {}),
    ...(options.models !== undefined ? { models: options.models } : {}),
    ...(options.providerKind !== undefined ? { providerKind: options.providerKind } : {}),
  });
  return { transport, recording };
}

function requestFor(
  request: CompletionRequest,
  options: {
    route?: Route;
    signal?: AbortSignal;
    headers?: Readonly<Record<string, string>>;
  } = {},
): TransportRequest {
  return {
    route: options.route ?? route,
    request,
    signal: options.signal ?? new AbortController().signal,
    headers: options.headers ?? {},
  };
}

function requestAt(requests: readonly RecordedRequest[], index: number): RecordedRequest {
  const request = requests[index];
  if (request === undefined) {
    throw new Error(`missing recorded request at index ${index}`);
  }
  return request;
}

function bodyOf(request: RecordedRequest): Record<string, unknown> {
  if (typeof request.body !== "object" || request.body === null) {
    throw new Error(`request body was not a JSON object: ${request.rawBody ?? "<empty>"}`);
  }
  return request.body as Record<string, unknown>;
}

function pathOf(request: RecordedRequest): string {
  return new URL(request.url).pathname;
}

function messagesOf(body: Record<string, unknown>): readonly Record<string, unknown>[] {
  const messages = body.messages;
  if (!Array.isArray(messages)) {
    throw new Error("request body has no messages array");
  }
  return messages as readonly Record<string, unknown>[];
}

function contentBlocksOf(message: Record<string, unknown>): readonly Record<string, unknown>[] {
  const content = message.content;
  if (typeof content === "string") {
    return [{ type: "text", text: content }];
  }
  if (!Array.isArray(content)) {
    throw new Error(`message content was neither a string nor an array: ${String(content)}`);
  }
  return content as readonly Record<string, unknown>[];
}

function textOfContent(message: Record<string, unknown>): string {
  return contentBlocksOf(message)
    .flatMap((block) =>
      block.type === "text" && typeof block.text === "string" ? [block.text] : [],
    )
    .join("");
}

function messageResponse(
  options: {
    content?: readonly Record<string, unknown>[];
    stopReason?: string;
    usage?: Record<string, unknown>;
  } = {},
): SyntheticResponse {
  return {
    json: {
      id: "msg_test",
      type: "message",
      role: "assistant",
      model: ANTHROPIC_MODEL,
      content: options.content ?? [{ type: "text", text: "Hello" }],
      stop_reason: options.stopReason ?? "end_turn",
      usage: options.usage ?? { input_tokens: 3, output_tokens: 2 },
    },
  };
}

function sseResponse(frames: readonly Frame[]): SyntheticResponse {
  return {
    sse: frames.map((frame) => `event: ${frame.event}\ndata: ${JSON.stringify(frame.data)}\n\n`),
  };
}

function sseErrorResponse(errorType: string): SyntheticResponse {
  return sseResponse([
    {
      event: "error",
      data: { type: "error", error: { type: errorType, message: "synthetic failure" } },
    },
  ]);
}

function textStreamFrames(textDeltas: readonly string[]): readonly Frame[] {
  return [
    {
      event: "message_start",
      data: {
        type: "message_start",
        message: {
          id: "msg_stream",
          type: "message",
          role: "assistant",
          model: ANTHROPIC_MODEL,
          content: [],
          stop_reason: null,
          usage: { input_tokens: 10, cache_read_input_tokens: 3 },
        },
      },
    },
    {
      event: "content_block_start",
      data: { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } },
    },
    ...textDeltas.map<Frame>((text) => ({
      event: "content_block_delta",
      data: {
        type: "content_block_delta",
        index: 0,
        delta: { type: "text_delta", text },
      },
    })),
    {
      event: "content_block_stop",
      data: { type: "content_block_stop", index: 0 },
    },
    {
      event: "message_delta",
      data: {
        type: "message_delta",
        delta: { stop_reason: "end_turn" },
        usage: { output_tokens: 5 },
      },
    },
    { event: "message_stop", data: { type: "message_stop" } },
  ];
}

function thinkingStreamFrames(): readonly Frame[] {
  return [
    {
      event: "message_start",
      data: {
        type: "message_start",
        message: {
          id: "msg_thinking",
          type: "message",
          role: "assistant",
          model: ANTHROPIC_MODEL,
          content: [],
          stop_reason: null,
          usage: { input_tokens: 6 },
        },
      },
    },
    {
      event: "content_block_start",
      data: {
        type: "content_block_start",
        index: 0,
        content_block: { type: "thinking", thinking: "" },
      },
    },
    {
      event: "content_block_delta",
      data: {
        type: "content_block_delta",
        index: 0,
        delta: { type: "thinking_delta", thinking: "Let me think" },
      },
    },
    { event: "content_block_stop", data: { type: "content_block_stop", index: 0 } },
    {
      event: "content_block_start",
      data: { type: "content_block_start", index: 1, content_block: { type: "text", text: "" } },
    },
    {
      event: "content_block_delta",
      data: {
        type: "content_block_delta",
        index: 1,
        delta: { type: "text_delta", text: "Answer" },
      },
    },
    { event: "content_block_stop", data: { type: "content_block_stop", index: 1 } },
    {
      event: "message_delta",
      data: {
        type: "message_delta",
        delta: { stop_reason: "end_turn" },
        usage: { output_tokens: 3 },
      },
    },
    { event: "message_stop", data: { type: "message_stop" } },
  ];
}

function toolStreamFrames(): readonly Frame[] {
  return [
    {
      event: "message_start",
      data: {
        type: "message_start",
        message: {
          id: "msg_tool",
          type: "message",
          role: "assistant",
          model: ANTHROPIC_MODEL,
          content: [],
          stop_reason: null,
          usage: { input_tokens: 4 },
        },
      },
    },
    {
      event: "content_block_start",
      data: {
        type: "content_block_start",
        index: 0,
        content_block: {
          type: "tool_use",
          id: "toolu_1",
          name: "get_weather",
          input: {},
        },
      },
    },
    {
      event: "content_block_delta",
      data: {
        type: "content_block_delta",
        index: 0,
        delta: { type: "input_json_delta", partial_json: '{"city":' },
      },
    },
    {
      event: "content_block_delta",
      data: {
        type: "content_block_delta",
        index: 0,
        delta: { type: "input_json_delta", partial_json: '"Paris"}' },
      },
    },
    { event: "content_block_stop", data: { type: "content_block_stop", index: 0 } },
    {
      event: "message_delta",
      data: {
        type: "message_delta",
        delta: { stop_reason: "tool_use" },
        usage: { output_tokens: 2 },
      },
    },
    { event: "message_stop", data: { type: "message_stop" } },
  ];
}

async function collect(events: AsyncIterable<StreamEvent>): Promise<StreamEvent[]> {
  const collected: StreamEvent[] = [];
  for await (const event of events) {
    collected.push(event);
  }
  return collected;
}

async function drain(
  events: AsyncIterable<StreamEvent>,
): Promise<{ collected: StreamEvent[]; error: unknown }> {
  const collected: StreamEvent[] = [];
  try {
    for await (const event of events) {
      collected.push(event);
    }
    return { collected, error: undefined };
  } catch (error) {
    return { collected, error };
  }
}

function textOf(events: readonly StreamEvent[]): string {
  return events
    .flatMap((event) => (event.type === "text-delta" ? [event.text] : []))
    .join("");
}

function reasoningOf(events: readonly StreamEvent[]): string {
  return events
    .flatMap((event) => (event.type === "reasoning-delta" ? [event.text] : []))
    .join("");
}

function toolCallsOf(events: readonly StreamEvent[]): readonly unknown[] {
  return events.flatMap((event) => (event.type === "tool-call" ? [event.toolCall] : []));
}

describe("AnthropicMessagesTransport.complete", () => {
  it("POSTs to /v1/messages and normalizes a basic completion", async () => {
    const { transport, recording } = setup([messageResponse()]);

    const result = await transport.complete(
      requestFor({ messages: [{ role: "user", content: "Hello" }], maxTokens: 64 }),
    );

    expect(recording.requests).toHaveLength(1);
    const sent = requestAt(recording.requests, 0);
    expect(sent.method).toBe("POST");
    expect(pathOf(sent)).toBe("/v1/messages");
    expect(pathOf(sent)).not.toBe("/v1/v1/messages");

    const body = bodyOf(sent);
    expect(body.model).toBe(ANTHROPIC_MODEL);
    expect(body.max_tokens).toBe(64);
    expect(body.stream).toBeUndefined();
    expect(body.cache_control).toEqual({ type: "ephemeral" });

    expect(result.route).toEqual(route);
    expect(result.text).toBe("Hello");
    expect(result.toolCalls).toEqual([]);
    expect(result.finishReason).toBe("stop");
    expect(result.usage).toEqual({ inputTokens: 3, outputTokens: 2, totalTokens: 5 });
    recording.assertExhausted();
  });

  it("defaults max_tokens to 4096 and anthropic-version to 2023-06-01", async () => {
    const { transport, recording } = setup([messageResponse()]);

    await transport.complete(requestFor({ messages: [{ role: "user", content: "hi" }] }));

    const sent = requestAt(recording.requests, 0);
    expect(bodyOf(sent).max_tokens).toBe(4096);
    expect(sent.headers["x-api-key"]).toBe(API_KEY);
    expect(sent.headers["anthropic-version"]).toBe(DEFAULT_VERSION);
  });

  it("honors a configured anthropicVersion", async () => {
    const { transport, recording } = setup([messageResponse()], {
      anthropicVersion: "2024-11-01",
    });

    await transport.complete(requestFor({ messages: [{ role: "user", content: "hi" }] }));

    expect(requestAt(recording.requests, 0).headers["anthropic-version"]).toBe("2024-11-01");
  });

  it("ignores conflicting credential headers supplied by the caller", async () => {
    const { transport, recording } = setup([messageResponse()]);

    await transport.complete(
      requestFor(
        { messages: [{ role: "user", content: "hi" }] },
        {
          headers: {
            authorization: "Bearer attacker",
            "x-api-key": "attacker",
          },
        },
      ),
    );

    const headers = requestAt(recording.requests, 0).headers;
    expect(headers["x-api-key"]).toBe(API_KEY);
    expect(headers.authorization).toBeUndefined();
    expect(headers["anthropic-version"]).toBe(DEFAULT_VERSION);
  });

  it("extracts system messages into the top-level system field", async () => {
    const { transport, recording } = setup([messageResponse()]);

    await transport.complete(
      requestFor({
        messages: [
          { role: "system", content: "You are helpful." },
          { role: "system", content: "Be terse." },
          { role: "user", content: "hi" },
        ],
      }),
    );

    const body = bodyOf(requestAt(recording.requests, 0));
    expect(body.system).toBe("You are helpful.\n\nBe terse.");

    const messages = messagesOf(body);
    expect(messages).toHaveLength(1);
    const user = messages[0];
    if (user === undefined) {
      throw new Error("missing user message");
    }
    expect(user.role).toBe("user");
    expect(textOfContent(user)).toBe("hi");
  });

  it("translates tools and every tool choice variant", async () => {
    const weatherSchema = {
      type: "object",
      properties: { city: { type: "string" } },
      required: ["city"],
    };
    const weatherTool = {
      name: "get_weather",
      description: "Get the weather",
      inputSchema: weatherSchema,
    } as const;

    const cases: readonly { choice: ToolChoice; expected: unknown }[] = [
      { choice: "auto", expected: { type: "auto" } },
      { choice: "required", expected: { type: "any" } },
      { choice: "none", expected: { type: "none" } },
      { choice: { name: "get_weather" }, expected: { type: "tool", name: "get_weather" } },
    ];

    for (const { choice, expected } of cases) {
      const { transport, recording } = setup([messageResponse()]);

      await transport.complete(
        requestFor({
          messages: [{ role: "user", content: "hi" }],
          tools: [weatherTool],
          toolChoice: choice,
        }),
      );

      const body = bodyOf(requestAt(recording.requests, 0));
      expect(body.tools, JSON.stringify(choice)).toEqual([
        {
          name: "get_weather",
          description: "Get the weather",
          input_schema: weatherSchema,
        },
      ]);
      expect(body.tool_choice, JSON.stringify(choice)).toEqual(expected);
    }
  });

  it("serializes assistant tool_use blocks and tool_result blocks across turns", async () => {
    const { transport, recording } = setup([messageResponse()]);

    await transport.complete(
      requestFor({
        messages: [
          { role: "user", content: "What is the weather in Paris?" },
          {
            role: "assistant",
            content: "Checking.",
            toolCalls: [{ id: "call_1", name: "get_weather", arguments: '{"city":"Paris"}' }],
          },
          { role: "tool", toolCallId: "call_1", content: "sunny", isError: true },
        ],
      }),
    );

    const messages = messagesOf(bodyOf(requestAt(recording.requests, 0)));
    expect(messages[1]).toMatchObject({
      role: "assistant",
      content: [
        { type: "text", text: "Checking." },
        { type: "tool_use", id: "call_1", name: "get_weather", input: { city: "Paris" } },
      ],
    });
    expect(messages[2]).toEqual({
      role: "user",
      content: [{ type: "tool_result", tool_use_id: "call_1", content: "sunny", is_error: true }],
    });
  });

  it("rejects malformed assistant tool arguments before making any HTTP request", async () => {
    const { transport, recording } = setup([]);

    const error = await transport
      .complete(
        requestFor({
          messages: [
            { role: "user", content: "weather?" },
            {
              role: "assistant",
              toolCalls: [{ id: "call_1", name: "get_weather", arguments: '{"city":' }],
            },
          ],
        }),
      )
      .catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(PelenError);
    expect((error as PelenError).code).toBe("invalid_request");
    expect((error as PelenError).route).toEqual(route);
    expect(recording.requests).toHaveLength(0);
  });

  it.each(['["Paris"]', "null", '"Paris"', "42"])(
    "rejects non-object JSON assistant tool arguments (%s) before HTTP",
    async (rawArgs) => {
      const { transport, recording } = setup([]);

      const error = await transport
        .complete(
          requestFor({
            messages: [
              { role: "user", content: "weather?" },
              {
                role: "assistant",
                toolCalls: [{ id: "call_1", name: "get_weather", arguments: rawArgs }],
              },
            ],
          }),
        )
        .catch((caught: unknown) => caught);

      expect(error).toBeInstanceOf(PelenError);
      expect((error as PelenError).code).toBe("invalid_request");
      expect((error as PelenError).route).toEqual(route);
      expect(recording.requests).toHaveLength(0);
    },
  );

  it("maps base64 and URL images to native image source blocks", async () => {
    const content: readonly ContentPart[] = [
      { type: "text", text: "look" },
      { type: "image", source: { type: "url", url: "https://img.invalid/a.png" } },
      { type: "image", source: { type: "base64", data: "AAA" }, mediaType: "image/jpeg" },
    ];
    const { transport, recording } = setup([messageResponse()]);

    await transport.complete(requestFor({ messages: [{ role: "user", content }] }));

    const messages = messagesOf(bodyOf(requestAt(recording.requests, 0)));
    const user = messages[0];
    if (user === undefined) {
      throw new Error("missing user message");
    }

    expect(contentBlocksOf(user)).toEqual([
      { type: "text", text: "look" },
      { type: "image", source: { type: "url", url: "https://img.invalid/a.png" } },
      { type: "image", source: { type: "base64", media_type: "image/jpeg", data: "AAA" } },
    ]);
  });

  it("maps base64 and URL PDFs to native document source blocks", async () => {
    const content: readonly ContentPart[] = [
      {
        type: "file",
        source: { type: "base64", data: "JVBERi0=" },
        mediaType: "application/pdf",
        filename: "doc.pdf",
      },
      {
        type: "file",
        source: { type: "url", url: "https://files.invalid/doc.pdf" },
        mediaType: "application/pdf",
      },
    ];
    const { transport, recording } = setup([messageResponse()]);

    await transport.complete(requestFor({ messages: [{ role: "user", content }] }));

    const messages = messagesOf(bodyOf(requestAt(recording.requests, 0)));
    const user = messages[0];
    if (user === undefined) {
      throw new Error("missing user message");
    }

    expect(
      contentBlocksOf(user).map((block) => ({ type: block.type, source: block.source })),
    ).toEqual([
      {
        type: "document",
        source: { type: "base64", media_type: "application/pdf", data: "JVBERi0=" },
      },
      { type: "document", source: { type: "url", url: "https://files.invalid/doc.pdf" } },
    ]);
  });

  it("rejects unsupported file media types before making any HTTP request", async () => {
    const content: readonly ContentPart[] = [
      {
        type: "file",
        source: { type: "base64", data: "UEsDBA==" },
        mediaType: "application/zip",
        filename: "archive.zip",
      },
    ];

    const completeSetup = setup([]);
    const completeError = await completeSetup.transport
      .complete(requestFor({ messages: [{ role: "user", content }] }))
      .catch((caught: unknown) => caught);

    expect(completeError).toBeInstanceOf(PelenError);
    expect((completeError as PelenError).code).toBe("unsupported_capability");
    expect((completeError as PelenError).route).toEqual(route);
    expect(completeSetup.recording.requests).toHaveLength(0);

    const streamSetup = setup([]);
    const streamResult = await drain(
      streamSetup.transport.stream(requestFor({ messages: [{ role: "user", content }] })),
    );

    expect(streamResult.error).toBeInstanceOf(PelenError);
    expect((streamResult.error as PelenError).code).toBe("unsupported_capability");
    expect((streamResult.error as PelenError).route).toEqual(route);
    expect(streamSetup.recording.requests).toHaveLength(0);
  });

  it.each([
    { label: "json_object", format: { type: "json_object" } as const },
    {
      label: "json_schema",
      format: {
        type: "json_schema",
        name: "person",
        schema: { type: "object", properties: { name: { type: "string" } } },
      } as const,
    },
  ])(
    "rejects native $label response formats before making any HTTP request",
    async ({ format }) => {
      const { transport, recording } = setup([]);

      const error = await transport
        .complete(
          requestFor({
            messages: [{ role: "user", content: "hi" }],
            responseFormat: format,
          }),
        )
        .catch((caught: unknown) => caught);

      expect(error).toBeInstanceOf(PelenError);
      expect((error as PelenError).code).toBe("unsupported_capability");
      expect((error as PelenError).route).toEqual(route);
      expect(recording.requests).toHaveLength(0);
    },
  );

  it("sends text response formats through as a normal completion", async () => {
    const { transport, recording } = setup([messageResponse()]);

    const result = await transport.complete(
      requestFor({
        messages: [{ role: "user", content: "hi" }],
        responseFormat: { type: "text" },
      }),
    );

    expect(result.text).toBe("Hello");
    expect(recording.requests).toHaveLength(1);
    expect(bodyOf(requestAt(recording.requests, 0)).response_format).toBeUndefined();
  });

  it.each([
    { stopReason: "end_turn", expected: "stop" },
    { stopReason: "max_tokens", expected: "length" },
    { stopReason: "tool_use", expected: "tool_calls" },
  ])("maps stop reason $stopReason to $expected", async ({ stopReason, expected }) => {
    const { transport } = setup([messageResponse({ stopReason })]);

    const result = await transport.complete(
      requestFor({ messages: [{ role: "user", content: "hi" }] }),
    );

    expect(result.finishReason).toBe(expected);
  });

  it("preserves thinking blocks in preserve mode", async () => {
    const { transport } = setup([
      messageResponse({
        content: [
          { type: "thinking", thinking: "Let me think", signature: "sig" },
          { type: "text", text: "Answer" },
        ],
      }),
    ]);

    const result = await transport.complete(
      requestFor({ messages: [{ role: "user", content: "hi" }], reasoning: "preserve" }),
    );

    expect(result.text).toBe("Answer");
    expect(result.reasoning).toBe("Let me think");
  });

  it("hides thinking blocks in strip mode", async () => {
    const { transport } = setup([
      messageResponse({
        content: [
          { type: "thinking", thinking: "Let me think", signature: "sig" },
          { type: "text", text: "Answer" },
        ],
      }),
    ]);

    const result = await transport.complete(
      requestFor({ messages: [{ role: "user", content: "hi" }], reasoning: "strip" }),
    );

    expect(result.text).toBe("Answer");
    expect(result.text).not.toContain("Let me think");
    expect(result.reasoning).toBeUndefined();
  });

  it("normalizes cache read, cache creation, and total token usage", async () => {
    const { transport } = setup([
      messageResponse({
        usage: {
          input_tokens: 10,
          output_tokens: 5,
          cache_read_input_tokens: 3,
          cache_creation_input_tokens: 2,
        },
      }),
    ]);

    const result = await transport.complete(
      requestFor({ messages: [{ role: "user", content: "hi" }] }),
    );

    expect(result.usage).toEqual({
      inputTokens: 15,
      outputTokens: 5,
      totalTokens: 20,
      cachedInputTokens: 3,
      cacheWriteInputTokens: 2,
    });
  });

  it("makes exactly one request for HTTP 429 and preserves delta-seconds Retry-After", async () => {
    const { transport, recording } = setup([
      {
        status: 429,
        headers: { "retry-after": "2" },
        json: { type: "error", error: { type: "rate_limit_error", message: "slow down" } },
      },
    ]);

    const error = await transport
      .complete(requestFor({ messages: [{ role: "user", content: "hi" }] }))
      .catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(PelenError);
    expect((error as PelenError).code).toBe("rate_limited");
    expect((error as PelenError).retryAfterMs).toBe(2_000);
    expect(recording.requests).toHaveLength(1);
  });

  it("preserves an HTTP-date Retry-After on HTTP 429", async () => {
    const retryAt = new Date(Date.now() + 5_000).toUTCString();
    const { transport, recording } = setup([
      {
        status: 429,
        headers: { "retry-after": retryAt },
        json: { type: "error", error: { type: "rate_limit_error", message: "slow down" } },
      },
    ]);

    const error = await transport
      .complete(requestFor({ messages: [{ role: "user", content: "hi" }] }))
      .catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(PelenError);
    expect((error as PelenError).code).toBe("rate_limited");
    expect((error as PelenError).retryAfterMs).toBeGreaterThanOrEqual(4_000);
    expect((error as PelenError).retryAfterMs).toBeLessThanOrEqual(5_000);
    expect(recording.requests).toHaveLength(1);
  });

  it("sends redirect: manual on all requests and rejects 302 redirects cleanly", async () => {
    const redirects: (RequestRedirect | undefined)[] = [];
    const fetchImpl: typeof globalThis.fetch = (_input, init) => {
      redirects.push(init?.redirect);
      return Promise.resolve(
        new Response(null, {
          status: 302,
          headers: { location: "https://other-origin.invalid/v1/messages" },
        }),
      );
    };

    const transport = new AnthropicMessagesTransport({
      apiKey: API_KEY,
      baseURL: BASE_URL,
      fetch: fetchImpl,
    });

    const completeError = await transport
      .complete(requestFor({ messages: [{ role: "user", content: "hi" }] }))
      .catch((caught: unknown) => caught);
    expect(completeError).toBeInstanceOf(PelenError);
    expect((completeError as PelenError).code).toBe("invalid_request");
    expect((completeError as PelenError).status).toBe(302);
    expect((completeError as PelenError).route).toEqual(route);

    const streamResult = await drain(
      transport.stream(requestFor({ messages: [{ role: "user", content: "hi" }] })),
    );
    expect(streamResult.collected).toEqual([]);
    expect(streamResult.error).toBeInstanceOf(PelenError);
    expect((streamResult.error as PelenError).code).toBe("invalid_request");
    expect((streamResult.error as PelenError).status).toBe(302);
    expect((streamResult.error as PelenError).route).toEqual(route);

    const listError = await transport
      .listModels({ signal: new AbortController().signal })
      .catch((caught: unknown) => caught);
    expect(listError).toBeInstanceOf(PelenError);
    expect((listError as PelenError).code).toBe("invalid_request");
    expect((listError as PelenError).status).toBe(302);
    expect((listError as PelenError).route).toBeUndefined();

    const probeResult = await transport.probe({ signal: new AbortController().signal });
    expect(probeResult).toBe("unreachable");

    expect(redirects).toEqual(["manual", "manual", "manual", "manual"]);
  });

  it("throws a sanitized PelenError without leaking credentials on invalid header values", async () => {
    const secret = "sk-ant-super-secret-value";
    const recording = createRecordingFetch([]);
    const transport = new AnthropicMessagesTransport({
      apiKey: `${secret}\r\nX-Injected: evil`,
      baseURL: BASE_URL,
      fetch: recording.fetch,
    });

    const assertNoLeak = (caught: unknown): void => {
      expect(caught).toBeInstanceOf(PelenError);
      const pelenError = caught as PelenError;
      const serialized = [
        pelenError.message,
        String(pelenError),
        JSON.stringify(pelenError),
        pelenError.stack ?? "",
      ].join("\n");
      expect(serialized).not.toContain(secret);
      expect(serialized).not.toContain("X-Injected");
    };

    const completeError = await transport
      .complete(requestFor({ messages: [{ role: "user", content: "hi" }] }))
      .catch((caught: unknown) => caught);
    assertNoLeak(completeError);
    expect((completeError as PelenError).code).toBe("invalid_request");
    expect((completeError as PelenError).route).toEqual(route);

    const streamResult = await drain(
      transport.stream(requestFor({ messages: [{ role: "user", content: "hi" }] })),
    );
    assertNoLeak(streamResult.error);
    expect((streamResult.error as PelenError).code).toBe("invalid_request");
    expect((streamResult.error as PelenError).route).toEqual(route);

    const listError = await transport
      .listModels({ signal: new AbortController().signal })
      .catch((caught: unknown) => caught);
    assertNoLeak(listError);
    expect((listError as PelenError).code).toBe("configuration");
    expect((listError as PelenError).route).toBeUndefined();

    const probeResult = await transport.probe({ signal: new AbortController().signal });
    expect(probeResult).toBe("unreachable");
    expect(recording.requests).toHaveLength(0);
  });

  it("classifies a confirmed network error while reading response.text() as provider_unavailable", async () => {
    const networkFailure = Object.assign(new Error("socket hang up"), { code: "ECONNRESET" });
    const failingResponse = (): Response => {
      const response = new Response("{}", {
        status: 200,
        headers: { "content-type": "application/json" },
      });
      response.text = () => Promise.reject(networkFailure);
      return response;
    };

    const transport = new AnthropicMessagesTransport({
      apiKey: API_KEY,
      baseURL: BASE_URL,
      fetch: () => Promise.resolve(failingResponse()),
    });

    const completeError = await transport
      .complete(requestFor({ messages: [{ role: "user", content: "hi" }] }))
      .catch((caught: unknown) => caught);
    expect(completeError).toBeInstanceOf(PelenError);
    expect((completeError as PelenError).code).toBe("provider_unavailable");
    expect((completeError as PelenError).route).toEqual(route);

    const listError = await transport
      .listModels({ signal: new AbortController().signal })
      .catch((caught: unknown) => caught);
    expect(listError).toBeInstanceOf(PelenError);
    expect((listError as PelenError).code).toBe("provider_unavailable");

    const malformedSetup = setup([{ text: "{not valid json" }]);
    const malformedError = await malformedSetup.transport
      .complete(requestFor({ messages: [{ role: "user", content: "hi" }] }))
      .catch((caught: unknown) => caught);
    expect(malformedError).toBeInstanceOf(PelenError);
    expect((malformedError as PelenError).code).toBe("invalid_output");
    expect((malformedError as PelenError).route).toEqual(route);
  });
});

describe("AnthropicMessagesTransport.stream", () => {
  it("streams text deltas, usage, and one finish event", async () => {
    const { transport, recording } = setup([sseResponse(textStreamFrames(["Hel", "lo"]))]);

    const events = await collect(
      transport.stream(requestFor({ messages: [{ role: "user", content: "hi" }] })),
    );

    expect(events[0]).toEqual({ type: "start", route });
    expect(textOf(events)).toBe("Hello");

    const finishes = events.filter((event) => event.type === "finish");
    expect(finishes).toHaveLength(1);
    expect(finishes[0]).toEqual({
      type: "finish",
      route,
      reason: "stop",
      usage: {
        inputTokens: 13,
        outputTokens: 5,
        totalTokens: 18,
        cachedInputTokens: 3,
      },
    });

    const body = bodyOf(requestAt(recording.requests, 0));
    expect(body.stream).toBe(true);
    expect(body.max_tokens).toBe(4096);
    expect(body.cache_control).toEqual({ type: "ephemeral" });
    recording.assertExhausted();
  });

  it("assembles streamed tool call JSON fragments into one tool call", async () => {
    const { transport } = setup([sseResponse(toolStreamFrames())]);

    const events = await collect(
      transport.stream(requestFor({ messages: [{ role: "user", content: "hi" }] })),
    );

    const deltas = events.filter(
      (event): event is Extract<StreamEvent, { type: "tool-call-delta" }> =>
        event.type === "tool-call-delta",
    );
    expect(deltas.length).toBeGreaterThan(0);
    expect(deltas[0]).toMatchObject({ index: 0, id: "toolu_1", name: "get_weather" });

    expect(toolCallsOf(events)).toEqual([
      { id: "toolu_1", name: "get_weather", arguments: '{"city":"Paris"}' },
    ]);

    const finishes = events.filter((event) => event.type === "finish");
    expect(finishes).toHaveLength(1);
    expect(finishes[0]).toEqual({
      type: "finish",
      route,
      reason: "tool_calls",
      usage: { inputTokens: 4, outputTokens: 2, totalTokens: 6 },
    });
  });

  it("preserves streamed thinking text and emits reasoning activity in preserve mode", async () => {
    const { transport } = setup([sseResponse(thinkingStreamFrames())]);

    const events = await collect(
      transport.stream(
        requestFor({ messages: [{ role: "user", content: "hi" }], reasoning: "preserve" }),
      ),
    );

    expect(reasoningOf(events)).toBe("Let me think");
    expect(textOf(events)).toBe("Answer");
    expect(
      events.some((event) => event.type === "reasoning-activity" && event.active),
    ).toBe(true);
  });

  it("strips streamed thinking text while still emitting reasoning activity", async () => {
    const { transport } = setup([sseResponse(thinkingStreamFrames())]);

    const events = await collect(
      transport.stream(
        requestFor({ messages: [{ role: "user", content: "hi" }], reasoning: "strip" }),
      ),
    );

    expect(reasoningOf(events)).toBe("");
    expect(textOf(events)).toBe("Answer");
    expect(textOf(events)).not.toContain("Let me think");
    expect(
      events.some((event) => event.type === "reasoning-activity" && event.active),
    ).toBe(true);
  });

  it.each([
    { errorType: "rate_limit_error", code: "rate_limited" },
    { errorType: "overloaded_error", code: "provider_unavailable" },
    { errorType: "content_policy_violation", code: "policy" },
  ])("classifies an SSE $errorType frame as $code without emitting start", async ({ errorType, code }) => {
    const { transport, recording } = setup([sseErrorResponse(errorType)]);

    const { collected, error } = await drain(
      transport.stream(requestFor({ messages: [{ role: "user", content: "hi" }] })),
    );

    expect(collected).toEqual([]);
    expect(error).toBeInstanceOf(PelenError);
    expect((error as PelenError).code).toBe(code);
    expect(collected.some((event) => event.type === "finish")).toBe(false);
    expect(recording.requests).toHaveLength(1);
  });

  it("does not emit start when ping precedes an initial SSE error frame", async () => {
    const { transport, recording } = setup([
      sseResponse([
        { event: "ping", data: { type: "ping" } },
        {
          event: "error",
          data: { type: "error", error: { type: "overloaded_error", message: "busy" } },
        },
      ]),
    ]);

    const { collected, error } = await drain(
      transport.stream(requestFor({ messages: [{ role: "user", content: "hi" }] })),
    );

    expect(collected).toEqual([]);
    expect(error).toBeInstanceOf(PelenError);
    expect((error as PelenError).code).toBe("provider_unavailable");
    expect(recording.requests).toHaveLength(1);
  });

  it("does not emit start when message_start and ping precede an SSE error frame", async () => {
    const { transport, recording } = setup([
      sseResponse([
        {
          event: "message_start",
          data: {
            type: "message_start",
            message: {
              id: "msg_pre_output_err",
              type: "message",
              role: "assistant",
              model: ANTHROPIC_MODEL,
              content: [],
              stop_reason: null,
              usage: { input_tokens: 12 },
            },
          },
        },
        { event: "ping", data: { type: "ping" } },
        {
          event: "error",
          data: { type: "error", error: { type: "overloaded_error", message: "overloaded" } },
        },
      ]),
    ]);

    const { collected, error } = await drain(
      transport.stream(requestFor({ messages: [{ role: "user", content: "hi" }] })),
    );

    expect(collected).toEqual([]);
    expect(error).toBeInstanceOf(PelenError);
    expect((error as PelenError).code).toBe("provider_unavailable");
    expect(recording.requests).toHaveLength(1);
  });

  it("emits start followed by finish for a valid empty stream with zero content deltas", async () => {
    const { transport, recording } = setup([
      sseResponse([
        {
          event: "message_start",
          data: {
            type: "message_start",
            message: {
              id: "msg_empty",
              type: "message",
              role: "assistant",
              model: ANTHROPIC_MODEL,
              content: [],
              stop_reason: null,
              usage: { input_tokens: 7 },
            },
          },
        },
        {
          event: "message_delta",
          data: {
            type: "message_delta",
            delta: { stop_reason: "end_turn" },
            usage: { output_tokens: 0 },
          },
        },
        { event: "message_stop", data: { type: "message_stop" } },
      ]),
    ]);

    const events = await collect(
      transport.stream(requestFor({ messages: [{ role: "user", content: "hi" }] })),
    );

    expect(events).toEqual([
      { type: "start", route },
      {
        type: "finish",
        route,
        reason: "stop",
        usage: { inputTokens: 7, outputTokens: 0, totalTokens: 7 },
      },
    ]);
    expect(recording.requests).toHaveLength(1);
  });

  it("emits start strictly first before text-delta, reasoning-delta, and tool-call-delta streams", async () => {
    const { transport } = setup([
      sseResponse(textStreamFrames(["Hi"])),
      sseResponse(thinkingStreamFrames()),
      sseResponse(toolStreamFrames()),
    ]);

    const textEvents = await collect(
      transport.stream(requestFor({ messages: [{ role: "user", content: "hi" }] })),
    );
    expect(textEvents[0]).toEqual({ type: "start", route });
    expect(textEvents[1]?.type).toBe("text-delta");
    expect(textEvents.filter((event) => event.type === "start")).toHaveLength(1);

    const thinkingEvents = await collect(
      transport.stream(
        requestFor({ messages: [{ role: "user", content: "hi" }], reasoning: "preserve" }),
      ),
    );
    expect(thinkingEvents[0]).toEqual({ type: "start", route });
    expect(thinkingEvents.findIndex((event) => event.type === "reasoning-delta")).toBeGreaterThan(0);
    expect(thinkingEvents.filter((event) => event.type === "start")).toHaveLength(1);

    const toolEvents = await collect(
      transport.stream(requestFor({ messages: [{ role: "user", content: "hi" }] })),
    );
    expect(toolEvents[0]).toEqual({ type: "start", route });
    expect(toolEvents[1]?.type).toBe("tool-call-delta");
    expect(toolEvents.filter((event) => event.type === "start")).toHaveLength(1);
  });

  it("rejects a truncated stream that never sends message_stop", async () => {
    const frames = textStreamFrames(["Hi"]).slice(0, -1);
    const { transport, recording } = setup([sseResponse(frames)]);

    const { collected, error } = await drain(
      transport.stream(requestFor({ messages: [{ role: "user", content: "hi" }] })),
    );

    expect(error).toBeInstanceOf(PelenError);
    expect((error as PelenError).code).toBe("invalid_output");
    expect(collected.some((event) => event.type === "finish")).toBe(false);
    expect(recording.requests).toHaveLength(1);
  });

  it("rejects message_stop when a started content block has not received content_block_stop", async () => {
    const frames = textStreamFrames(["Hi"]).filter((frame) => frame.event !== "content_block_stop");
    const { transport, recording } = setup([sseResponse(frames)]);

    const { collected, error } = await drain(
      transport.stream(requestFor({ messages: [{ role: "user", content: "hi" }] })),
    );

    expect(error).toBeInstanceOf(PelenError);
    expect((error as PelenError).code).toBe("invalid_output");
    expect((error as PelenError).route).toEqual(route);
    expect(collected.some((event) => event.type === "finish")).toBe(false);
    expect(recording.requests).toHaveLength(1);
  });

  it("does not emit start when the streaming HTTP response fails", async () => {
    const { transport, recording } = setup([
      {
        status: 429,
        headers: { "retry-after": "3" },
        json: { type: "error", error: { type: "rate_limit_error", message: "slow down" } },
      },
    ]);

    const { collected, error } = await drain(
      transport.stream(requestFor({ messages: [{ role: "user", content: "hi" }] })),
    );

    expect(collected).toEqual([]);
    expect(error).toBeInstanceOf(PelenError);
    expect((error as PelenError).code).toBe("rate_limited");
    expect((error as PelenError).retryAfterMs).toBe(3_000);
    expect(recording.requests).toHaveLength(1);
  });

  it("cancels the response body stream when the caller breaks on the start event", async () => {
    let cancelled = false;
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        // Emit message_start plus first text delta so the transport yields start, then keep the stream open until cancelled.
        controller.enqueue(
          new TextEncoder().encode(
            `event: message_start\ndata: ${JSON.stringify({
              type: "message_start",
              message: {
                id: "msg_cancel",
                type: "message",
                role: "assistant",
                model: ANTHROPIC_MODEL,
                content: [],
                stop_reason: null,
                usage: { input_tokens: 1 },
              },
            })}\n\n` +
              `event: content_block_start\ndata: ${JSON.stringify({
                type: "content_block_start",
                index: 0,
                content_block: { type: "text", text: "" },
              })}\n\n` +
              `event: content_block_delta\ndata: ${JSON.stringify({
                type: "content_block_delta",
                index: 0,
                delta: { type: "text_delta", text: "Hi" },
              })}\n\n`,
          ),
        );
      },
      cancel() {
        cancelled = true;
      },
    });

    const transport = new AnthropicMessagesTransport({
      apiKey: API_KEY,
      baseURL: BASE_URL,
      fetch: () =>
        Promise.resolve(
          new Response(body, {
            status: 200,
            headers: { "content-type": "text/event-stream" },
          }),
        ),
    });

    const seen: StreamEvent[] = [];
    for await (const event of transport.stream(
      requestFor({ messages: [{ role: "user", content: "hi" }] }),
    )) {
      seen.push(event);
      if (event.type === "start") {
        break;
      }
    }

    expect(seen).toEqual([{ type: "start", route }]);
    expect(cancelled).toBe(true);
  });

  it("classifies confirmed network errors as provider_unavailable and unknown errors as internal", async () => {
    const networkSetup = setup([{ networkError: "fetch failed" }]);
    const networkError = await networkSetup.transport
      .complete(requestFor({ messages: [{ role: "user", content: "hi" }] }))
      .catch((caught: unknown) => caught);

    expect(networkError).toBeInstanceOf(PelenError);
    expect((networkError as PelenError).code).toBe("provider_unavailable");

    const bugTransport = new AnthropicMessagesTransport({
      apiKey: API_KEY,
      baseURL: BASE_URL,
      fetch: () => Promise.reject(new Error("unexpected internal bug")),
    });
    const internalError = await bugTransport
      .complete(requestFor({ messages: [{ role: "user", content: "hi" }] }))
      .catch((caught: unknown) => caught);

    expect(internalError).toBeInstanceOf(PelenError);
    expect((internalError as PelenError).code).toBe("internal");
  });
});

describe("AnthropicMessagesTransport catalog and health", () => {
  it("lists models through GET /v1/models with Anthropic headers", async () => {
    const { transport, recording } = setup([
      {
        json: {
          data: [
            {
              id: "claude-sonnet-5-5",
              type: "model",
              display_name: "Claude Sonnet 5.5",
              created_at: "2025-01-01T00:00:00Z",
            },
            {
              id: "claude-haiku-5-5",
              type: "model",
              display_name: "Claude Haiku 5.5",
              created_at: "2025-01-01T00:00:00Z",
            },
          ],
          has_more: false,
        },
      },
    ]);

    const models = await transport.listModels({ signal: new AbortController().signal });

    expect(recording.requests).toHaveLength(1);
    const sent = requestAt(recording.requests, 0);
    expect(sent.method).toBe("GET");
    expect(pathOf(sent)).toBe("/v1/models");
    expect(sent.headers["x-api-key"]).toBe(API_KEY);
    expect(sent.headers["anthropic-version"]).toBe(DEFAULT_VERSION);
    expect(models.map((model) => model.id)).toEqual(["claude-sonnet-5-5", "claude-haiku-5-5"]);
    expect(recording.requests.every((request) => pathOf(request) !== "/v1/messages")).toBe(true);
    recording.assertExhausted();
  });

  it("probes readiness through GET /v1/models", async () => {
    const { transport, recording } = setup([{ json: { data: [], has_more: false } }]);

    const health = await transport.probe({ signal: new AbortController().signal });

    expect(health).toBe("ready");
    expect(recording.requests).toHaveLength(1);
    expect(pathOf(requestAt(recording.requests, 0))).toBe("/v1/models");
    expect(recording.requests.every((request) => pathOf(request) !== "/v1/messages")).toBe(true);
  });

  it("reports unreachable when the probe fails", async () => {
    const { transport, recording } = setup([
      {
        status: 503,
        json: { type: "error", error: { type: "overloaded_error", message: "unavailable" } },
      },
    ]);

    const health = await transport.probe({ signal: new AbortController().signal });

    expect(health).toBe("unreachable");
    expect(recording.requests).toHaveLength(1);
    expect(pathOf(requestAt(recording.requests, 0))).toBe("/v1/models");
  });
});

describe("AnthropicMessagesTransport edge cases and abort paths", () => {
  it("normalizes Headers/tuple headers, structured parts, coalesced tool results, refusal/unknown finish reasons, and tool_use blocks", async () => {
    const recording = createRecordingFetch([
      {
        json: {
          id: "msg-edge-1",
          type: "message",
          role: "assistant",
          model: "claude-sonnet-5-5",
          content: [
            null,
            { type: "tool_use", id: "toolu_abc", name: "lookup", input: { q: "pelen" } },
          ],
          stop_reason: "refusal",
          usage: { input_tokens: 10, output_tokens: 4 },
        },
      },
      {
        json: {
          id: "msg-edge-2",
          type: "message",
          role: "assistant",
          model: "claude-sonnet-5-5",
          content: [{ type: "text", text: "ok" }],
          stop_reason: "future_reason",
        },
      },
      {
        json: {
          id: "msg-edge-bad-tool",
          type: "message",
          role: "assistant",
          model: "claude-sonnet-5-5",
          content: [{ type: "tool_use", id: "", name: "lookup", input: {} }],
          stop_reason: "tool_use",
        },
      },
      {
        json: { id: "msg-malformed", content: "not-an-array" },
      },
    ]);

    const transportWithHeaders = new AnthropicMessagesTransport({
      apiKey: API_KEY,
      baseURL: BASE_URL,
      headers: new Headers({ "x-custom-ant": "from-headers", "x-api-key": "blocked" }),
      fetch: recording.fetch,
    });

    const first = await transportWithHeaders.complete(
      requestFor({
        messages: [
          { role: "system", content: [{ type: "text", text: "System instructions" }] },
          { role: "user", content: "Run tools" },
          { role: "assistant", content: "" },
          { role: "assistant", content: [{ type: "text", text: "Calling" }] },
          { role: "tool", toolCallId: "t1", content: [{ type: "text", text: "res1" }] },
          { role: "tool", toolCallId: "t2", content: "res2", isError: true },
        ],
      }),
    );

    expect(first.finishReason).toBe("content_filter");
    expect(first.toolCalls).toEqual([{ id: "toolu_abc", name: "lookup", arguments: '{"q":"pelen"}' }]);
    expect(requestAt(recording.requests, 0).headers["x-custom-ant"]).toBe("from-headers");
    expect(requestAt(recording.requests, 0).headers["x-api-key"]).toBe(API_KEY);
    const body0 = bodyOf(requestAt(recording.requests, 0));
    expect(body0.system).toBe("System instructions");

    const transportWithTuples = new AnthropicMessagesTransport({
      apiKey: API_KEY,
      baseURL: BASE_URL,
      headers: [
        ["x-tuple-ant", "tuple-ok"],
        ["anthropic-version", "blocked"],
      ],
      fetch: recording.fetch,
    });

    const second = await transportWithTuples.complete(
      requestFor({ messages: [{ role: "user", content: "hi" }] }),
    );
    expect(second.finishReason).toBe("unknown");
    expect(requestAt(recording.requests, 1).headers["x-tuple-ant"]).toBe("tuple-ok");

    const badToolErr = await transportWithTuples
      .complete(requestFor({ messages: [{ role: "user", content: "hi" }] }))
      .catch((caught: unknown) => caught);
    expect((badToolErr as PelenError).code).toBe("invalid_output");

    const malformedErr = await transportWithTuples
      .complete(requestFor({ messages: [{ role: "user", content: "hi" }] }))
      .catch((caught: unknown) => caught);
    expect((malformedErr as PelenError).code).toBe("invalid_output");

    // Non-text content parts in system/assistant messages throw invalid_request
    const badSysErr = await transportWithTuples
      .complete(
        requestFor({
          messages: [
            {
              role: "system",
              content: [{ type: "image", source: { type: "url", url: "https://example.test/i.png" } }],
            },
          ],
        }),
      )
      .catch((caught: unknown) => caught);
    expect((badSysErr as PelenError).code).toBe("invalid_request");

    const badAsstErr = await transportWithTuples
      .complete(
        requestFor({
          messages: [
            {
              role: "assistant",
              content: [{ type: "image", source: { type: "url", url: "https://example.test/i.png" } }],
            },
          ],
        }),
      )
      .catch((caught: unknown) => caught);
    expect((badAsstErr as PelenError).code).toBe("invalid_request");

    recording.assertExhausted();
  });

  it("handles SSE error variants, ping, initial block text/thinking, fallback tool input, and malformed SSE", async () => {
    const { transport } = setup([
      sseErrorResponse("timeout_error"),
      sseErrorResponse("authentication_error"),
      sseErrorResponse("invalid_request_error"),
      sseErrorResponse("mystery_error"),
      sseResponse([
        { event: "ping", data: { type: "ping" } },
        {
          event: "message_start",
          data: { type: "message_start", message: { stop_reason: "end_turn", usage: { input_tokens: 2 } } },
        },
        {
          event: "content_block_start",
          data: { type: "content_block_start", index: 0, content_block: { type: "thinking", thinking: "hmm" } },
        },
        { event: "content_block_stop", data: { type: "content_block_stop", index: 0 } },
        {
          event: "content_block_start",
          data: { type: "content_block_start", index: 1, content_block: { type: "text", text: "Initial " } },
        },
        { event: "content_block_stop", data: { type: "content_block_stop", index: 1 } },
        {
          event: "content_block_start",
          data: {
            type: "content_block_start",
            index: 2,
            content_block: { type: "tool_use", id: "toolu_no_delta", name: "ping_tool", input: { ok: true } },
          },
        },
        { event: "content_block_stop", data: { type: "content_block_stop", index: 2 } },
        { event: "message_stop", data: { type: "message_stop" } },
      ]),
      { sse: ["data: {invalid-json\n\n"] },
      { sse: ["data: [1,2,3]\n\n"] },
      sseResponse([
        {
          event: "content_block_start",
          data: { type: "content_block_start", index: 0, content_block: { type: "tool_use", id: "", name: "" } },
        },
      ]),
    ]);

    for (const expected of ["timeout", "auth", "invalid_request", "internal"] as const) {
      const { error } = await drain(
        transport.stream(requestFor({ messages: [{ role: "user", content: "hi" }] })),
      );
      expect((error as PelenError).code).toBe(expected);
    }

    const events = await collect(
      transport.stream(requestFor({ messages: [{ role: "user", content: "hi" }], reasoning: "preserve" })),
    );
    expect(reasoningOf(events)).toBe("hmm");
    expect(textOf(events)).toBe("Initial ");
    expect(toolCallsOf(events)).toEqual([
      { id: "toolu_no_delta", name: "ping_tool", arguments: '{"ok":true}' },
    ]);

    for (let i = 0; i < 3; i += 1) {
      const { error } = await drain(
        transport.stream(requestFor({ messages: [{ role: "user", content: "hi" }] })),
      );
      expect((error as PelenError).code).toBe("invalid_output");
    }
  });

  it("handles pre-aborted signals, null stream body, and listModels malformed entries/errors", async () => {
    const aborted = new AbortController();
    aborted.abort();
    const { transport } = setup([]);

    expect(
      (
        (await transport
          .complete(requestFor({ messages: [{ role: "user", content: "hi" }] }, { signal: aborted.signal }))
          .catch((e: unknown) => e)) as PelenError
      ).code,
    ).toBe("aborted");

    expect(
      (
        (await drain(
          transport.stream(
            requestFor({ messages: [{ role: "user", content: "hi" }] }, { signal: aborted.signal }),
          ),
        )).error as PelenError
      ).code,
    ).toBe("aborted");

    expect(
      (
        (await transport.listModels({ signal: aborted.signal }).catch((e: unknown) => e)) as PelenError
      ).code,
    ).toBe("aborted");

    expect(await transport.probe({ signal: aborted.signal })).toBe("unreachable");

    const nullBodyTransport = new AnthropicMessagesTransport({
      apiKey: API_KEY,
      baseURL: BASE_URL,
      fetch: async () => new Response(null, { status: 200 }),
    });
    const nullBodyRes = await drain(
      nullBodyTransport.stream(requestFor({ messages: [{ role: "user", content: "hi" }] })),
    );
    expect((nullBodyRes.error as PelenError).code).toBe("invalid_output");

    const listSetup = setup([
      { json: { data: [null, { id: "" }, { id: "claude-opus-5-5", display_name: "Opus" }] } },
      { status: 500, json: { error: { type: "api_error" } } },
      { networkError: "fetch failed" },
    ]);
    const listed = await listSetup.transport.listModels({ signal: new AbortController().signal });
    expect(listed.map((m) => m.id)).toEqual(["claude-opus-5-5"]);

    const list500 = await listSetup.transport
      .listModels({ signal: new AbortController().signal })
      .catch((e: unknown) => e);
    expect((list500 as PelenError).code).toBe("provider_unavailable");

    const listNet = await listSetup.transport
      .listModels({ signal: new AbortController().signal })
      .catch((e: unknown) => e);
    expect((listNet as PelenError).code).toBe("provider_unavailable");
  });
});

describe("AnthropicMessagesTransport.listModels pagination", () => {
  it("follows has_more cursors with an encoded after_id and preserves metadata and auth headers", async () => {
    const recording = createRecordingFetch([
      {
        json: {
          data: [{ id: "claude-sonnet-5-5", type: "model", display_name: "Claude Sonnet 5.5" }],
          has_more: true,
          last_id: "page two/id",
        },
      },
      {
        json: {
          data: [{ id: "claude-haiku-5-5", type: "model", display_name: "Claude Haiku 5.5" }],
          has_more: false,
        },
      },
    ]);
    const transport = new AnthropicMessagesTransport({
      apiKey: API_KEY,
      baseURL: BASE_URL,
      anthropicVersion: "2024-11-01",
      models: [
        {
          id: "claude-sonnet-5-5",
          name: "Configured Sonnet",
          capabilities: { tools: true },
        },
      ],
      fetch: recording.fetch,
    });

    const models = await transport.listModels({ signal: new AbortController().signal });

    expect(recording.requests).toHaveLength(2);
    const first = requestAt(recording.requests, 0);
    expect(first.method).toBe("GET");
    expect(pathOf(first)).toBe("/v1/models");
    expect(first.headers["x-api-key"]).toBe(API_KEY);
    expect(first.headers["anthropic-version"]).toBe("2024-11-01");
    expect(new URL(first.url).searchParams.get("after_id")).toBeNull();

    const second = requestAt(recording.requests, 1);
    expect(second.method).toBe("GET");
    expect(pathOf(second)).toBe("/v1/models");
    expect(new URL(second.url).searchParams.get("after_id")).toBe("page two/id");
    expect(second.url).not.toContain("page two/id");
    expect(second.headers["x-api-key"]).toBe(API_KEY);
    expect(second.headers["anthropic-version"]).toBe("2024-11-01");

    expect(models).toEqual([
      {
        id: "claude-sonnet-5-5",
        name: "Configured Sonnet",
        protocol: "anthropic-messages",
        capabilities: { tools: true },
      },
      { id: "claude-haiku-5-5", name: "Claude Haiku 5.5", protocol: "anthropic-messages" },
    ]);
    expect(recording.requests.every((request) => pathOf(request) !== "/v1/messages")).toBe(true);
    recording.assertExhausted();
  });

  it("caps cursor pagination at 10 pages", async () => {
    const recording = createRecordingFetch(
      Array.from({ length: 10 }, (_, index) => ({
        json: {
          data: [{ id: `claude-page-${index}`, type: "model" }],
          has_more: true,
          last_id: `cursor-${index}`,
        },
      })),
    );
    const transport = new AnthropicMessagesTransport({
      apiKey: API_KEY,
      baseURL: BASE_URL,
      fetch: recording.fetch,
    });

    const models = await transport.listModels({ signal: new AbortController().signal });

    expect(recording.requests).toHaveLength(10);
    expect(models).toHaveLength(10);
    expect(models.map((model) => model.id)).toEqual(
      Array.from({ length: 10 }, (_, index) => `claude-page-${index}`),
    );
    recording.assertExhausted();
  });

  it("caps cursor pagination at 1,000 items", async () => {
    const page = (pageIndex: number): SyntheticResponse => ({
      json: {
        data: Array.from({ length: 250 }, (_, itemIndex) => ({
          id: `claude-${pageIndex}-${itemIndex}`,
          type: "model",
        })),
        has_more: true,
        last_id: `cursor-${pageIndex}`,
      },
    });
    const recording = createRecordingFetch([page(0), page(1), page(2), page(3)]);
    const transport = new AnthropicMessagesTransport({
      apiKey: API_KEY,
      baseURL: BASE_URL,
      fetch: recording.fetch,
    });

    const models = await transport.listModels({ signal: new AbortController().signal });

    expect(recording.requests).toHaveLength(4);
    expect(models).toHaveLength(1_000);
    expect(models[0]?.id).toBe("claude-0-0");
    expect(models[999]?.id).toBe("claude-3-249");
    recording.assertExhausted();
  });

  it.each([
    { label: "missing data", response: { json: { has_more: false } } as SyntheticResponse },
    { label: "non-array data", response: { json: { data: "not-an-array" } } as SyntheticResponse },
    { label: "object data", response: { json: { data: { items: [] } } } as SyntheticResponse },
  ])("rejects a malformed $label envelope with a sanitized PelenError", async ({ response }) => {
    const { transport, recording } = setup([response]);

    const error = await transport
      .listModels({ signal: new AbortController().signal })
      .catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(PelenError);
    expect((error as PelenError).code).toBe("invalid_output");
    expect((error as PelenError).route).toBeUndefined();
    const serialized = [
      (error as PelenError).message,
      String(error),
      JSON.stringify(error),
      (error as PelenError).stack ?? "",
    ].join("\n");
    expect(serialized).not.toContain(API_KEY);
    expect(recording.requests).toHaveLength(1);
    recording.assertExhausted();
  });

  it("rejects has_more without a cursor instead of retrying unbounded", async () => {
    const { transport, recording } = setup([
      { json: { data: [{ id: "claude-sonnet-5-5", type: "model" }], has_more: true } },
    ]);

    const error = await transport
      .listModels({ signal: new AbortController().signal })
      .catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(PelenError);
    expect((error as PelenError).code).toBe("invalid_output");
    expect(recording.requests).toHaveLength(1);
    recording.assertExhausted();
  });

  it("rejects a repeated cursor instead of looping", async () => {
    const { transport, recording } = setup([
      {
        json: {
          data: [{ id: "claude-sonnet-5-5", type: "model" }],
          has_more: true,
          last_id: "same-cursor",
        },
      },
      {
        json: {
          data: [{ id: "claude-haiku-5-5", type: "model" }],
          has_more: true,
          last_id: "same-cursor",
        },
      },
    ]);

    const error = await transport
      .listModels({ signal: new AbortController().signal })
      .catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(PelenError);
    expect((error as PelenError).code).toBe("invalid_output");
    expect(recording.requests).toHaveLength(2);
    recording.assertExhausted();
  });
});

describe("AnthropicMessagesTransport prompt caching", () => {
  const weatherTool = {
    name: "get_weather",
    description: "Get the weather",
    inputSchema: {
      type: "object",
      properties: { city: { type: "string" } },
      required: ["city"],
    },
  } as const;

  const lookupTool = {
    name: "lookup_doc",
    description: "Lookup a document",
    inputSchema: {
      type: "object",
      properties: { id: { type: "string" } },
      required: ["id"],
    },
  } as const;

  it("enables top-level ephemeral cache_control by default for complete and stream without mutating system, tools, or messages", async () => {
    const { transport, recording } = setup([
      messageResponse(),
      sseResponse(textStreamFrames(["Hi"])),
    ]);

    const req: CompletionRequest = {
      messages: [
        { role: "system", content: "You are helpful." },
        { role: "user", content: "Hello" },
      ],
      tools: [weatherTool],
    };

    await transport.complete(requestFor(req));
    await collect(transport.stream(requestFor(req)));

    expect(recording.requests).toHaveLength(2);

    for (const index of [0, 1]) {
      const body = bodyOf(requestAt(recording.requests, index));
      expect(body.cache_control).toEqual({ type: "ephemeral" });
      expect(body.system).toBe("You are helpful.");
      expect(body.tools).toEqual([
        {
          name: "get_weather",
          description: "Get the weather",
          input_schema: weatherTool.inputSchema,
        },
      ]);
      expect(body.messages).toEqual([{ role: "user", content: "Hello" }]);
    }

    recording.assertExhausted();
  });

  it("sends top-level cache_control with ttl 1h for extended retention", async () => {
    const { transport, recording } = setup([
      messageResponse(),
      sseResponse(textStreamFrames(["Hi"])),
    ]);

    const req: CompletionRequest = {
      messages: [{ role: "user", content: "Hello" }],
      promptCache: { mode: "auto", retention: "extended" },
    };

    await transport.complete(requestFor(req));
    await collect(transport.stream(requestFor(req)));

    expect(recording.requests).toHaveLength(2);
    expect(bodyOf(requestAt(recording.requests, 0)).cache_control).toEqual({
      type: "ephemeral",
      ttl: "1h",
    });
    expect(bodyOf(requestAt(recording.requests, 1)).cache_control).toEqual({
      type: "ephemeral",
      ttl: "1h",
    });
    recording.assertExhausted();
  });

  it.each([
    { label: "promptCache: false", promptCache: false as const },
    { label: 'promptCache: "off"', promptCache: "off" as const },
    { label: 'promptCache: { mode: "off" }', promptCache: { mode: "off" as const } },
  ])("emits no cache_control anywhere when opted out via $label", async ({ promptCache }) => {
    const { transport, recording } = setup([
      messageResponse(),
      sseResponse(textStreamFrames(["Hi"])),
    ]);

    const req: CompletionRequest = {
      messages: [
        { role: "system", content: "You are helpful." },
        { role: "user", content: "Hello" },
      ],
      tools: [weatherTool],
      promptCache,
    };

    await transport.complete(requestFor(req));
    await collect(transport.stream(requestFor(req)));

    expect(recording.requests).toHaveLength(2);
    for (const index of [0, 1]) {
      const body = bodyOf(requestAt(recording.requests, index));
      expect(body.cache_control).toBeUndefined();
      expect(JSON.stringify(body)).not.toContain("cache_control");
    }
    recording.assertExhausted();
  });

  it("emits no cache_control anywhere when model capabilities.promptCache is false", async () => {
    const { transport, recording } = setup(
      [messageResponse(), sseResponse(textStreamFrames(["Hi"]))],
      {
        models: [
          {
            id: ANTHROPIC_MODEL,
            capabilities: { promptCache: false },
          },
        ],
      },
    );

    const req: CompletionRequest = {
      messages: [
        { role: "system", content: "You are helpful." },
        { role: "user", content: "Hello" },
      ],
      tools: [weatherTool],
      promptCache: { mode: "auto", retention: "extended" },
    };

    await transport.complete(requestFor(req));
    await collect(transport.stream(requestFor(req)));

    expect(recording.requests).toHaveLength(2);
    for (const index of [0, 1]) {
      const body = bodyOf(requestAt(recording.requests, index));
      expect(body.cache_control).toBeUndefined();
      expect(JSON.stringify(body)).not.toContain("cache_control");
    }
    recording.assertExhausted();
  });

  it.each([
    {
      label: "HTTP 400 with error.param ttl",
      rejection: {
        status: 400,
        json: {
          type: "error",
          error: {
            type: "invalid_request_error",
            param: "ttl",
            message: "Unsupported parameter",
          },
        },
      } satisfies SyntheticResponse,
    },
    {
      label: "HTTP 422 with error.message mentioning ttl without param",
      rejection: {
        status: 422,
        json: {
          type: "error",
          error: {
            type: "invalid_request_error",
            message: "Invalid field ttl in cache_control",
          },
        },
      } satisfies SyntheticResponse,
    },
  ])("downgrades extended ttl and memoizes per model on $label", async ({ rejection }) => {
    const { transport, recording } = setup([rejection, messageResponse(), messageResponse()]);

    const req: CompletionRequest = {
      messages: [{ role: "user", content: "Hello" }],
      promptCache: { mode: "auto", retention: "extended" },
    };

    const first = await transport.complete(requestFor(req));
    expect(first.text).toBe("Hello");
    expect(recording.requests).toHaveLength(2);
    expect(bodyOf(requestAt(recording.requests, 0)).cache_control).toEqual({
      type: "ephemeral",
      ttl: "1h",
    });
    expect(bodyOf(requestAt(recording.requests, 1)).cache_control).toEqual({
      type: "ephemeral",
    });

    const second = await transport.complete(requestFor(req));
    expect(second.text).toBe("Hello");
    expect(recording.requests).toHaveLength(3);
    expect(bodyOf(requestAt(recording.requests, 2)).cache_control).toEqual({
      type: "ephemeral",
    });
    recording.assertExhausted();
  });

  it("falls back from top-level to block-level with up to 3 breakpoints and memoizes", async () => {
    const { transport, recording } = setup([
      {
        status: 400,
        json: {
          type: "error",
          error: {
            type: "invalid_request_error",
            param: "cache_control",
            message: "Top-level cache_control is not supported",
          },
        },
      },
      messageResponse(),
      messageResponse(),
    ]);

    const req: CompletionRequest = {
      messages: [
        { role: "system", content: "You are helpful." },
        { role: "user", content: "First question" },
        { role: "assistant", content: "First answer" },
        { role: "user", content: "Follow up" },
      ],
      tools: [weatherTool, lookupTool],
    };

    const messagesSnapshot = structuredClone(req.messages);
    const toolsSnapshot = structuredClone(req.tools);

    const first = await transport.complete(requestFor(req));
    expect(first.text).toBe("Hello");
    expect(recording.requests).toHaveLength(2);

    const firstBody = bodyOf(requestAt(recording.requests, 0));
    expect(firstBody.cache_control).toEqual({ type: "ephemeral" });

    const retryBody = bodyOf(requestAt(recording.requests, 1));
    expect(retryBody.cache_control).toBeUndefined();
    expect(retryBody.system).toEqual([
      { type: "text", text: "You are helpful.", cache_control: { type: "ephemeral" } },
    ]);
    expect(retryBody.tools).toEqual([
      {
        name: "get_weather",
        description: "Get the weather",
        input_schema: weatherTool.inputSchema,
      },
      {
        name: "lookup_doc",
        description: "Lookup a document",
        input_schema: lookupTool.inputSchema,
        cache_control: { type: "ephemeral" },
      },
    ]);
    const retryMessages = messagesOf(retryBody);
    expect(retryMessages[0]).toEqual({ role: "user", content: "First question" });
    expect(retryMessages[1]).toEqual({
      role: "assistant",
      content: [{ type: "text", text: "First answer" }],
    });
    expect(retryMessages[2]).toEqual({
      role: "user",
      content: [{ type: "text", text: "Follow up", cache_control: { type: "ephemeral" } }],
    });

    // Caller objects must never be mutated across retries.
    expect(req.messages).toEqual(messagesSnapshot);
    expect(req.tools).toEqual(toolsSnapshot);

    // Subsequent call goes straight to block-level in 1 request.
    const second = await transport.complete(requestFor(req));
    expect(second.text).toBe("Hello");
    expect(recording.requests).toHaveLength(3);
    const thirdBody = bodyOf(requestAt(recording.requests, 2));
    expect(thirdBody.cache_control).toBeUndefined();
    expect(thirdBody.system).toEqual([
      { type: "text", text: "You are helpful.", cache_control: { type: "ephemeral" } },
    ]);
    recording.assertExhausted();
  });

  it("walks messages backward in block-level mode skipping empty text and tool_use blocks", async () => {
    const { transport, recording } = setup([
      {
        status: 422,
        json: {
          type: "error",
          error: {
            type: "invalid_request_error",
            message: "Unknown top-level field cache_control",
          },
        },
      },
      messageResponse(),
      messageResponse(),
      messageResponse(),
    ]);

    // Case A: trailing assistant message has empty text and tool_use; breakpoint must land on prior tool_result.
    await transport.complete(
      requestFor({
        messages: [
          { role: "user", content: "Check Paris" },
          {
            role: "assistant",
            content: "Checking",
            toolCalls: [{ id: "call_1", name: "get_weather", arguments: '{"city":"Paris"}' }],
          },
          { role: "tool", toolCallId: "call_1", content: "sunny" },
          {
            role: "assistant",
            content: [{ type: "text", text: "" }],
            toolCalls: [{ id: "call_2", name: "lookup_doc", arguments: '{"id":"1"}' }],
          },
        ],
      }),
    );

    const bodyA = bodyOf(requestAt(recording.requests, 1));
    expect(bodyA.cache_control).toBeUndefined();
    const msgsA = messagesOf(bodyA);
    expect(msgsA[2]).toEqual({
      role: "user",
      content: [
        {
          type: "tool_result",
          tool_use_id: "call_1",
          content: "sunny",
          cache_control: { type: "ephemeral" },
        },
      ],
    });
    expect(msgsA[3]).toEqual({
      role: "assistant",
      content: [
        { type: "text", text: "" },
        { type: "tool_use", id: "call_2", name: "lookup_doc", input: { id: "1" } },
      ],
    });

    // Case B: image followed by empty text -> breakpoint lands on image.
    await transport.complete(
      requestFor({
        messages: [
          {
            role: "user",
            content: [
              { type: "image", source: { type: "url", url: "https://img.invalid/a.png" } },
              { type: "text", text: "" },
            ],
          },
        ],
      }),
    );

    const bodyB = bodyOf(requestAt(recording.requests, 2));
    expect(messagesOf(bodyB)[0]).toEqual({
      role: "user",
      content: [
        {
          type: "image",
          source: { type: "url", url: "https://img.invalid/a.png" },
          cache_control: { type: "ephemeral" },
        },
        { type: "text", text: "" },
      ],
    });

    // Case C: PDF document followed by empty text -> breakpoint lands on document.
    await transport.complete(
      requestFor({
        messages: [
          {
            role: "user",
            content: [
              {
                type: "file",
                source: { type: "url", url: "https://files.invalid/doc.pdf" },
                mediaType: "application/pdf",
              },
              { type: "text", text: "" },
            ],
          },
        ],
      }),
    );

    const bodyC = bodyOf(requestAt(recording.requests, 3));
    expect(messagesOf(bodyC)[0]).toEqual({
      role: "user",
      content: [
        {
          type: "document",
          source: { type: "url", url: "https://files.invalid/doc.pdf" },
          cache_control: { type: "ephemeral" },
        },
        { type: "text", text: "" },
      ],
    });

    recording.assertExhausted();
  });

  it("falls back from block-level to none and caps worst-case extended chain at 4 HTTP requests", async () => {
    const { transport, recording } = setup([
      {
        status: 400,
        json: {
          type: "error",
          error: { type: "invalid_request_error", param: "ttl", message: "ttl not supported" },
        },
      },
      {
        status: 400,
        json: {
          type: "error",
          error: {
            type: "invalid_request_error",
            param: "cache_control",
            message: "top-level cache_control not supported",
          },
        },
      },
      {
        status: 422,
        json: {
          type: "error",
          error: {
            type: "invalid_request_error",
            message: "block-level cache_control not supported",
          },
        },
      },
      messageResponse(),
      messageResponse(),
    ]);

    const req: CompletionRequest = {
      messages: [
        { role: "system", content: "You are helpful." },
        { role: "user", content: "Hello" },
      ],
      tools: [weatherTool],
      promptCache: { mode: "auto", retention: "extended" },
    };

    const first = await transport.complete(requestFor(req));
    expect(first.text).toBe("Hello");
    expect(recording.requests).toHaveLength(4);

    // Attempt 0: top-level with ttl
    expect(bodyOf(requestAt(recording.requests, 0)).cache_control).toEqual({
      type: "ephemeral",
      ttl: "1h",
    });
    // Attempt 1: top-level without ttl
    expect(bodyOf(requestAt(recording.requests, 1)).cache_control).toEqual({
      type: "ephemeral",
    });
    // Attempt 2: block-level without ttl
    const blockBody = bodyOf(requestAt(recording.requests, 2));
    expect(blockBody.cache_control).toBeUndefined();
    expect(JSON.stringify(blockBody)).toContain('"cache_control":{"type":"ephemeral"}');
    // Attempt 3: none (no cache_control anywhere)
    const noneBody = bodyOf(requestAt(recording.requests, 3));
    expect(noneBody.cache_control).toBeUndefined();
    expect(JSON.stringify(noneBody)).not.toContain("cache_control");

    // Subsequent call goes straight to none in 1 request.
    const second = await transport.complete(requestFor(req));
    expect(second.text).toBe("Hello");
    expect(recording.requests).toHaveLength(5);
    const futureBody = bodyOf(requestAt(recording.requests, 4));
    expect(futureBody.cache_control).toBeUndefined();
    expect(JSON.stringify(futureBody)).not.toContain("cache_control");

    recording.assertExhausted();
  });

  it("fast-fails on a generic non-cache HTTP 400 without retrying or mutating the memo", async () => {
    const { transport, recording } = setup([
      {
        status: 400,
        json: {
          type: "error",
          error: {
            type: "invalid_request_error",
            param: "max_tokens",
            message: "max_tokens must be positive",
          },
        },
      },
      messageResponse(),
    ]);

    const error = await transport
      .complete(requestFor({ messages: [{ role: "user", content: "Hello" }], maxTokens: 0 }))
      .catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(PelenError);
    expect((error as PelenError).code).toBe("invalid_request");
    expect(recording.requests).toHaveLength(1);

    // Next valid call still uses top-level cache_control.
    const next = await transport.complete(
      requestFor({ messages: [{ role: "user", content: "Hello" }] }),
    );
    expect(next.text).toBe("Hello");
    expect(recording.requests).toHaveLength(2);
    expect(bodyOf(requestAt(recording.requests, 1)).cache_control).toEqual({
      type: "ephemeral",
    });
    recording.assertExhausted();
  });

  it("preserves OpenCode Go MissingSessionID precedence over cache_control rejection in complete and stream", async () => {
    const missingSessionResponse: SyntheticResponse = {
      status: 400,
      json: {
        type: "MissingSessionID",
        error: {
          type: "invalid_request_error",
          param: "cache_control",
          message: "cache_control unsupported",
        },
      },
    };

    const { transport, recording } = setup(
      [missingSessionResponse, missingSessionResponse, messageResponse()],
      { providerKind: "opencode-go" },
    );

    const completeError = await transport
      .complete(requestFor({ messages: [{ role: "user", content: "Hello" }] }))
      .catch((caught: unknown) => caught);

    expect(completeError).toBeInstanceOf(PelenError);
    expect((completeError as PelenError).code).toBe("configuration");
    expect(recording.requests).toHaveLength(1);

    const streamResult = await drain(
      transport.stream(requestFor({ messages: [{ role: "user", content: "Hello" }] })),
    );
    expect(streamResult.collected).toEqual([]);
    expect(streamResult.error).toBeInstanceOf(PelenError);
    expect((streamResult.error as PelenError).code).toBe("configuration");
    expect(recording.requests).toHaveLength(2);

    // Neither call wrote to the memo: a subsequent call still uses top-level cache_control.
    const ok = await transport.complete(
      requestFor({ messages: [{ role: "user", content: "Hello" }] }),
    );
    expect(ok.text).toBe("Hello");
    expect(recording.requests).toHaveLength(3);
    expect(bodyOf(requestAt(recording.requests, 2)).cache_control).toEqual({
      type: "ephemeral",
    });
    recording.assertExhausted();
  });

  it("aborts without retrying when AbortSignal is aborted before fallback retry", async () => {
    const controller = new AbortController();
    let fetchCalls = 0;

    const transport = new AnthropicMessagesTransport({
      apiKey: API_KEY,
      baseURL: BASE_URL,
      fetch: async () => {
        fetchCalls += 1;
        controller.abort();
        return new Response(
          JSON.stringify({
            type: "error",
            error: {
              type: "invalid_request_error",
              param: "cache_control",
              message: "cache_control unsupported",
            },
          }),
          { status: 400, headers: { "content-type": "application/json" } },
        );
      },
    });

    const error = await transport
      .complete(
        requestFor({ messages: [{ role: "user", content: "Hello" }] }, { signal: controller.signal }),
      )
      .catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(PelenError);
    expect((error as PelenError).code).toBe("aborted");
    expect(fetchCalls).toBe(1);
  });

  it("supports streaming fallback before any SSE frame is read and never retries after HTTP 200 SSE error", async () => {
    const fallbackSetup = setup([
      {
        status: 400,
        json: {
          type: "error",
          error: {
            type: "invalid_request_error",
            param: "cache_control",
            message: "top-level cache_control unsupported",
          },
        },
      },
      sseResponse(textStreamFrames(["Hi"])),
    ]);

    const events = await collect(
      fallbackSetup.transport.stream(
        requestFor({
          messages: [
            { role: "system", content: "Be concise." },
            { role: "user", content: "Hello" },
          ],
        }),
      ),
    );

    expect(events[0]).toEqual({ type: "start", route });
    expect(textOf(events)).toBe("Hi");
    expect(fallbackSetup.recording.requests).toHaveLength(2);
    expect(bodyOf(requestAt(fallbackSetup.recording.requests, 0)).cache_control).toEqual({
      type: "ephemeral",
    });
    expect(bodyOf(requestAt(fallbackSetup.recording.requests, 1)).cache_control).toBeUndefined();
    expect(bodyOf(requestAt(fallbackSetup.recording.requests, 1)).system).toEqual([
      { type: "text", text: "Be concise.", cache_control: { type: "ephemeral" } },
    ]);
    fallbackSetup.recording.assertExhausted();

    // SSE error after HTTP 200 never triggers a cache retry or memo downgrade.
    const sseErrSetup = setup([
      sseResponse([
        {
          event: "error",
          data: {
            type: "error",
            error: {
              type: "invalid_request_error",
              message: "cache_control rejected mid-stream",
            },
          },
        },
      ]),
      sseResponse(textStreamFrames(["Recovered"])),
    ]);

    const failed = await drain(
      sseErrSetup.transport.stream(requestFor({ messages: [{ role: "user", content: "Hello" }] })),
    );
    expect(failed.error).toBeInstanceOf(PelenError);
    expect((failed.error as PelenError).code).toBe("invalid_request");
    expect(sseErrSetup.recording.requests).toHaveLength(1);

    const next = await collect(
      sseErrSetup.transport.stream(requestFor({ messages: [{ role: "user", content: "Hello" }] })),
    );
    expect(textOf(next)).toBe("Recovered");
    expect(sseErrSetup.recording.requests).toHaveLength(2);
    expect(bodyOf(requestAt(sseErrSetup.recording.requests, 1)).cache_control).toEqual({
      type: "ephemeral",
    });
    sseErrSetup.recording.assertExhausted();
  });

  it("isolates capability memoization per model on the same transport instance", async () => {
    const modelARoute: Route = { provider: "anthropic", model: "claude-sonnet-5-5" };
    const modelBRoute: Route = { provider: "anthropic", model: "claude-haiku-5-5" };

    const { transport, recording } = setup([
      {
        status: 400,
        json: {
          type: "error",
          error: { type: "invalid_request_error", param: "ttl", message: "ttl unsupported" },
        },
      },
      {
        status: 400,
        json: {
          type: "error",
          error: {
            type: "invalid_request_error",
            param: "cache_control",
            message: "top-level cache_control unsupported",
          },
        },
      },
      messageResponse(),
      messageResponse(),
    ]);

    const req: CompletionRequest = {
      messages: [{ role: "user", content: "Hello" }],
      promptCache: { mode: "auto", retention: "extended" },
    };

    await transport.complete(requestFor(req, { route: modelARoute }));
    expect(recording.requests).toHaveLength(3);
    expect(bodyOf(requestAt(recording.requests, 2)).cache_control).toBeUndefined();

    // Model B is unaffected by model A's downgrades.
    await transport.complete(requestFor(req, { route: modelBRoute }));
    expect(recording.requests).toHaveLength(4);
    expect(bodyOf(requestAt(recording.requests, 3)).cache_control).toEqual({
      type: "ephemeral",
      ttl: "1h",
    });
    recording.assertExhausted();
  });
});

describe("AnthropicMessagesTransport OpenCode Go SSE usage limits", () => {
  it("classifies OpenCode Go GoUsageLimitError SSE events as rate_limited only for opencode-go", async () => {
    const goRoute: Route = { provider: "opencode-go", model: "claude-haiku-5-5" };
    const errorFrame: Frame = {
      event: "error",
      data: { type: "error", error: { name: "GoUsageLimitError", message: "quota reached" } },
    };

    const goRecording = createRecordingFetch([sseResponse([errorFrame])]);
    const goTransport = new AnthropicMessagesTransport({
      apiKey: API_KEY,
      baseURL: BASE_URL,
      fetch: goRecording.fetch,
      providerKind: "opencode-go",
    });
    const goResult = await drain(
      goTransport.stream(
        requestFor({ messages: [{ role: "user", content: "hi" }] }, { route: goRoute }),
      ),
    );
    expect(goResult.collected).toEqual([]);
    expect(goResult.error).toBeInstanceOf(PelenError);
    expect((goResult.error as PelenError).code).toBe("rate_limited");

    const anthropicRecording = createRecordingFetch([sseResponse([errorFrame])]);
    const anthropicTransport = new AnthropicMessagesTransport({
      apiKey: API_KEY,
      baseURL: BASE_URL,
      fetch: anthropicRecording.fetch,
      providerKind: "anthropic",
    });
    const anthropicResult = await drain(
      anthropicTransport.stream(requestFor({ messages: [{ role: "user", content: "hi" }] })),
    );
    expect(anthropicResult.collected).toEqual([]);
    expect(anthropicResult.error).toBeInstanceOf(PelenError);
    expect((anthropicResult.error as PelenError).code).toBe("internal");
  });

  it("classifies dual-field SSE error events using both code and type and forwards param", async () => {
    const { transport } = setup([
      sseResponse([
        {
          event: "error",
          data: {
            type: "error",
            error: { type: "error", code: "rate_limit_error", message: "slow down" },
          },
        },
      ]),
      sseResponse([
        {
          event: "error",
          data: {
            type: "error",
            error: { type: "rate_limit_error", code: "vendor_subcode", message: "slow down" },
          },
        },
      ]),
      sseResponse([
        {
          event: "error",
          data: {
            type: "error",
            error: {
              type: "invalid_request_error",
              code: "unsupported_parameter",
              param: "prompt_cache_key",
              message: "unsupported",
            },
          },
        },
      ]),
      sseResponse([
        {
          event: "error",
          data: {
            type: "error",
            error: {
              type: "invalid_request_error",
              code: "unsupported_value",
              param: "temperature",
              message: "unsupported temperature",
            },
          },
        },
      ]),
    ]);

    const codeRecognized = await drain(
      transport.stream(requestFor({ messages: [{ role: "user", content: "hi" }] })),
    );
    expect(codeRecognized.error).toBeInstanceOf(PelenError);
    expect((codeRecognized.error as PelenError).code).toBe("rate_limited");

    const typeRecognized = await drain(
      transport.stream(requestFor({ messages: [{ role: "user", content: "hi" }] })),
    );
    expect(typeRecognized.error).toBeInstanceOf(PelenError);
    expect((typeRecognized.error as PelenError).code).toBe("rate_limited");

    const paramForwarded = await drain(
      transport.stream(requestFor({ messages: [{ role: "user", content: "hi" }] })),
    );
    expect(paramForwarded.error).toBeInstanceOf(PelenError);
    expect((paramForwarded.error as PelenError).code).toBe("unsupported_capability");
    expect(isNonResponseFormatCapabilityError(paramForwarded.error)).toBe(true);

    const unrelatedParam = await drain(
      transport.stream(requestFor({ messages: [{ role: "user", content: "hi" }] })),
    );
    expect(unrelatedParam.error).toBeInstanceOf(PelenError);
    expect((unrelatedParam.error as PelenError).code).toBe("invalid_request");
  });
});

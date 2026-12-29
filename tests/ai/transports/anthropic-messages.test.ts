import { describe, expect, it } from "vitest";

import { isNonResponseFormatCapabilityError, PelenError } from "../../../src/ai/errors.js";
import { AnthropicMessagesTransport } from "../../../src/ai/transports/anthropic-messages.js";
import type { TransportProviderKind } from "../../../src/ai/transports/http-errors.js";
import type {
  CompletionRequest,
  ContentPart,
  ModelDefinition,
  Route,
  StreamEvent,
  ToolChoice,
} from "../../../src/ai/types.js";
import { createRecordingFetch } from "../helpers/fetch.js";
import type { RecordingFetch, SyntheticResponse } from "../helpers/fetch.js";
import {
  TEST_API_KEY as API_KEY,
  TEST_BASE_URL as BASE_URL,
  bodyOf,
  caught,
  drain,
  hiRequest,
  makeRequestFor,
  messagesOf,
  pathOf,
  reasoningOf,
  requestAt,
  textOf,
  toolCallsOf,
} from "../helpers/transport.js";
import { collect } from "../../helpers/async.js";

const DEFAULT_VERSION = "2023-06-01";
const ANTHROPIC_MODEL = "claude-sonnet-5-5";
const route: Route = { provider: "anthropic", model: ANTHROPIC_MODEL };
const requestFor = makeRequestFor(route);

interface Frame {
  event: string;
  data: unknown;
}

interface SetupOptions {
  readonly anthropicVersion?: string;
  readonly models?: readonly ModelDefinition[];
  readonly providerKind?: TransportProviderKind;
  readonly headers?: ConstructorParameters<typeof AnthropicMessagesTransport>[0]["headers"];
  readonly fetch?: typeof globalThis.fetch;
}

function setup(
  responses: readonly SyntheticResponse[],
  options: SetupOptions = {},
): { transport: AnthropicMessagesTransport; recording: RecordingFetch } {
  const recording = createRecordingFetch(responses);
  const transport = new AnthropicMessagesTransport({
    apiKey: API_KEY,
    baseURL: BASE_URL,
    fetch: options.fetch ?? recording.fetch,
    ...(options.anthropicVersion !== undefined
      ? { anthropicVersion: options.anthropicVersion }
      : {}),
    ...(options.models !== undefined ? { models: options.models } : {}),
    ...(options.providerKind !== undefined ? { providerKind: options.providerKind } : {}),
    ...(options.headers !== undefined ? { headers: options.headers } : {}),
  });
  return { transport, recording };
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

/** `usage: null` leaves the field out of the payload. */
function messageResponse(
  options: {
    id?: string;
    content?: readonly unknown[];
    stopReason?: string;
    usage?: Record<string, unknown> | null;
  } = {},
): SyntheticResponse {
  return {
    json: {
      id: options.id ?? "msg_test",
      type: "message",
      role: "assistant",
      model: ANTHROPIC_MODEL,
      content: options.content ?? [{ type: "text", text: "Hello" }],
      stop_reason: options.stopReason ?? "end_turn",
      ...(options.usage !== null
        ? { usage: options.usage ?? { input_tokens: 3, output_tokens: 2 } }
        : {}),
    },
  };
}

function anthropicError(
  status: number,
  error: Record<string, unknown>,
  headers?: Readonly<Record<string, string>>,
  topLevel: Record<string, unknown> = { type: "error" },
): SyntheticResponse {
  return {
    status,
    ...(headers !== undefined ? { headers } : {}),
    json: { ...topLevel, error },
  };
}

function sseResponse(frames: readonly Frame[]): SyntheticResponse {
  return {
    sse: frames.map((frame) => `event: ${frame.event}\ndata: ${JSON.stringify(frame.data)}\n\n`),
  };
}

function sseErrorFrame(error: Record<string, unknown>): Frame {
  return { event: "error", data: { type: "error", error } };
}

function sseErrorResponse(errorType: string, message = "synthetic failure"): SyntheticResponse {
  return sseResponse([sseErrorFrame({ type: errorType, message })]);
}

function messageStartFrame(id: string, usage: Record<string, unknown>): Frame {
  return {
    event: "message_start",
    data: {
      type: "message_start",
      message: {
        id,
        type: "message",
        role: "assistant",
        model: ANTHROPIC_MODEL,
        content: [],
        stop_reason: null,
        usage,
      },
    },
  };
}

function blockStartFrame(index: number, contentBlock: Record<string, unknown>): Frame {
  return {
    event: "content_block_start",
    data: { type: "content_block_start", index, content_block: contentBlock },
  };
}

function blockDeltaFrame(index: number, delta: Record<string, unknown>): Frame {
  return {
    event: "content_block_delta",
    data: { type: "content_block_delta", index, delta },
  };
}

function blockStopFrame(index: number): Frame {
  return { event: "content_block_stop", data: { type: "content_block_stop", index } };
}

function messageDeltaFrame(stopReason: string, outputTokens: number): Frame {
  return {
    event: "message_delta",
    data: {
      type: "message_delta",
      delta: { stop_reason: stopReason },
      usage: { output_tokens: outputTokens },
    },
  };
}

const messageStopFrame: Frame = { event: "message_stop", data: { type: "message_stop" } };
const pingFrame: Frame = { event: "ping", data: { type: "ping" } };

function textStreamFrames(textDeltas: readonly string[]): readonly Frame[] {
  return [
    messageStartFrame("msg_stream", { input_tokens: 10, cache_read_input_tokens: 3 }),
    blockStartFrame(0, { type: "text", text: "" }),
    ...textDeltas.map((text) => blockDeltaFrame(0, { type: "text_delta", text })),
    blockStopFrame(0),
    messageDeltaFrame("end_turn", 5),
    messageStopFrame,
  ];
}

function thinkingStreamFrames(): readonly Frame[] {
  return [
    messageStartFrame("msg_thinking", { input_tokens: 6 }),
    blockStartFrame(0, { type: "thinking", thinking: "" }),
    blockDeltaFrame(0, { type: "thinking_delta", thinking: "Let me think" }),
    blockStopFrame(0),
    blockStartFrame(1, { type: "text", text: "" }),
    blockDeltaFrame(1, { type: "text_delta", text: "Answer" }),
    blockStopFrame(1),
    messageDeltaFrame("end_turn", 3),
    messageStopFrame,
  ];
}

function toolStreamFrames(): readonly Frame[] {
  return [
    messageStartFrame("msg_tool", { input_tokens: 4 }),
    blockStartFrame(0, { type: "tool_use", id: "toolu_1", name: "get_weather", input: {} }),
    blockDeltaFrame(0, { type: "input_json_delta", partial_json: '{"city":' }),
    blockDeltaFrame(0, { type: "input_json_delta", partial_json: '"Paris"}' }),
    blockStopFrame(0),
    messageDeltaFrame("tool_use", 2),
    messageStopFrame,
  ];
}

function expectPelenError(
  error: unknown,
  code: PelenError["code"],
  options: {
    route?: Route | null;
    status?: number;
    retryAfterMs?: number;
  } = {},
): PelenError {
  expect(error).toBeInstanceOf(PelenError);
  const pelenError = error as PelenError;
  expect(pelenError.code).toBe(code);
  if (options.route === null) {
    expect(pelenError.route).toBeUndefined();
  } else if (options.route !== undefined) {
    expect(pelenError.route).toEqual(options.route);
  }
  if (options.status !== undefined) {
    expect(pelenError.status).toBe(options.status);
  }
  if (options.retryAfterMs !== undefined) {
    expect(pelenError.retryAfterMs).toBe(options.retryAfterMs);
  }
  return pelenError;
}

function serializedError(error: unknown): string {
  const pelenError = error as PelenError;
  return [pelenError.message, String(pelenError), JSON.stringify(pelenError), pelenError.stack ?? ""].join("\n");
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

    await transport.complete(requestFor(hiRequest()));

    const sent = requestAt(recording.requests, 0);
    expect(bodyOf(sent).max_tokens).toBe(4096);
    expect(sent.headers["x-api-key"]).toBe(API_KEY);
    expect(sent.headers["anthropic-version"]).toBe(DEFAULT_VERSION);
  });

  it("honors a configured anthropicVersion", async () => {
    const { transport, recording } = setup([messageResponse()], { anthropicVersion: "2024-11-01" });

    await transport.complete(requestFor(hiRequest()));

    expect(requestAt(recording.requests, 0).headers["anthropic-version"]).toBe("2024-11-01");
  });

  it("ignores conflicting credential headers supplied by the caller", async () => {
    const { transport, recording } = setup([messageResponse()]);

    await transport.complete(
      requestFor(hiRequest(), {
        headers: {
          authorization: "Bearer attacker",
          "x-api-key": "attacker",
        },
      }),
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
        requestFor({ ...hiRequest(), tools: [weatherTool], toolChoice: choice }),
      );

      const body = bodyOf(requestAt(recording.requests, 0));
      expect(body.tools, JSON.stringify(choice)).toEqual([
        { name: "get_weather", description: "Get the weather", input_schema: weatherSchema },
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

    expectPelenError(
      await caught(
        transport.complete(
          requestFor({
            messages: [
              { role: "user", content: "weather?" },
              {
                role: "assistant",
                toolCalls: [{ id: "call_1", name: "get_weather", arguments: '{"city":' }],
              },
            ],
          }),
        ),
      ),
      "invalid_request",
      { route },
    );
    expect(recording.requests).toHaveLength(0);
  });

  it.each(['["Paris"]', "null", '"Paris"', "42"])(
    "rejects non-object JSON assistant tool arguments (%s) before HTTP",
    async (rawArgs) => {
      const { transport, recording } = setup([]);

      expectPelenError(
        await caught(
          transport.complete(
            requestFor({
              messages: [
                { role: "user", content: "weather?" },
                {
                  role: "assistant",
                  toolCalls: [{ id: "call_1", name: "get_weather", arguments: rawArgs }],
                },
              ],
            }),
          ),
        ),
        "invalid_request",
        { route },
      );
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

    const user = messagesOf(bodyOf(requestAt(recording.requests, 0)))[0];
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

    const user = messagesOf(bodyOf(requestAt(recording.requests, 0)))[0];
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
    expectPelenError(
      await caught(completeSetup.transport.complete(requestFor({ messages: [{ role: "user", content }] }))),
      "unsupported_capability",
      { route },
    );
    expect(completeSetup.recording.requests).toHaveLength(0);

    const streamSetup = setup([]);
    const streamResult = await drain(
      streamSetup.transport.stream(requestFor({ messages: [{ role: "user", content }] })),
    );
    expectPelenError(streamResult.error, "unsupported_capability", { route });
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

      expectPelenError(
        await caught(transport.complete(requestFor({ ...hiRequest(), responseFormat: format }))),
        "unsupported_capability",
        { route },
      );
      expect(recording.requests).toHaveLength(0);
    },
  );

  it("sends text response formats through as a normal completion", async () => {
    const { transport, recording } = setup([messageResponse()]);

    const result = await transport.complete(
      requestFor({ ...hiRequest(), responseFormat: { type: "text" } }),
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

    const result = await transport.complete(requestFor(hiRequest()));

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
      requestFor({ ...hiRequest(), reasoning: "preserve" }),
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
      requestFor({ ...hiRequest(), reasoning: "strip" }),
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

    const result = await transport.complete(requestFor(hiRequest()));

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
      anthropicError(429, { type: "rate_limit_error", message: "slow down" }, { "retry-after": "2" }),
    ]);

    expectPelenError(await caught(transport.complete(requestFor(hiRequest()))), "rate_limited", {
      retryAfterMs: 2_000,
    });
    expect(recording.requests).toHaveLength(1);
  });

  it("preserves an HTTP-date Retry-After on HTTP 429", async () => {
    const retryAt = new Date(Date.now() + 5_000).toUTCString();
    const { transport, recording } = setup([
      anthropicError(
        429,
        { type: "rate_limit_error", message: "slow down" },
        { "retry-after": retryAt },
      ),
    ]);

    const error = expectPelenError(
      await caught(transport.complete(requestFor(hiRequest()))),
      "rate_limited",
    );
    expect(error.retryAfterMs).toBeGreaterThanOrEqual(4_000);
    expect(error.retryAfterMs).toBeLessThanOrEqual(5_000);
    expect(recording.requests).toHaveLength(1);
  });

  it("sends redirect: manual on all requests and rejects 302 redirects cleanly", async () => {
    const redirects: (RequestRedirect | undefined)[] = [];
    const { transport } = setup([], {
      fetch: (_input, init) => {
        redirects.push(init?.redirect);
        return Promise.resolve(
          new Response(null, {
            status: 302,
            headers: { location: "https://other-origin.invalid/v1/messages" },
          }),
        );
      },
    });

    expectPelenError(await caught(transport.complete(requestFor(hiRequest()))), "invalid_request", {
      status: 302,
      route,
    });

    const streamResult = await drain(transport.stream(requestFor(hiRequest())));
    expect(streamResult.collected).toEqual([]);
    expectPelenError(streamResult.error, "invalid_request", { status: 302, route });

    expectPelenError(
      await caught(transport.listModels({ signal: new AbortController().signal })),
      "invalid_request",
      { status: 302, route: null },
    );

    expect(await transport.probe({ signal: new AbortController().signal })).toBe("unreachable");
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

    const assertNoLeak = (error: unknown): PelenError => {
      expect(error).toBeInstanceOf(PelenError);
      const serialized = serializedError(error);
      expect(serialized).not.toContain(secret);
      expect(serialized).not.toContain("X-Injected");
      return error as PelenError;
    };

    const completeError = assertNoLeak(await caught(transport.complete(requestFor(hiRequest()))));
    expect(completeError.code).toBe("invalid_request");
    expect(completeError.route).toEqual(route);

    const streamResult = await drain(transport.stream(requestFor(hiRequest())));
    const streamError = assertNoLeak(streamResult.error);
    expect(streamError.code).toBe("invalid_request");
    expect(streamError.route).toEqual(route);

    const listError = assertNoLeak(
      await caught(transport.listModels({ signal: new AbortController().signal })),
    );
    expect(listError.code).toBe("configuration");
    expect(listError.route).toBeUndefined();

    expect(await transport.probe({ signal: new AbortController().signal })).toBe("unreachable");
    expect(recording.requests).toHaveLength(0);
  });

  it("classifies a confirmed network error while reading response.text() as provider_unavailable", async () => {
    const networkFailure = Object.assign(new Error("socket hang up"), { code: "ECONNRESET" });
    const { transport } = setup([], {
      fetch: () => {
        const response = new Response("{}", {
          status: 200,
          headers: { "content-type": "application/json" },
        });
        response.text = () => Promise.reject(networkFailure);
        return Promise.resolve(response);
      },
    });

    expectPelenError(
      await caught(transport.complete(requestFor(hiRequest()))),
      "provider_unavailable",
      { route },
    );

    expectPelenError(
      await caught(transport.listModels({ signal: new AbortController().signal })),
      "provider_unavailable",
    );

    const malformedSetup = setup([{ text: "{not valid json" }]);
    expectPelenError(
      await caught(malformedSetup.transport.complete(requestFor(hiRequest()))),
      "invalid_output",
      { route },
    );
  });
});

describe("AnthropicMessagesTransport.stream", () => {
  it("streams text deltas, usage, and one finish event", async () => {
    const { transport, recording } = setup([sseResponse(textStreamFrames(["Hel", "lo"]))]);

    const events = await collect(transport.stream(requestFor(hiRequest())));

    expect(events[0]).toEqual({ type: "start", route });
    expect(textOf(events)).toBe("Hello");

    const finishes = events.filter((event) => event.type === "finish");
    expect(finishes).toHaveLength(1);
    expect(finishes[0]).toEqual({
      type: "finish",
      route,
      reason: "stop",
      usage: { inputTokens: 13, outputTokens: 5, totalTokens: 18, cachedInputTokens: 3 },
    });

    const body = bodyOf(requestAt(recording.requests, 0));
    expect(body.stream).toBe(true);
    expect(body.max_tokens).toBe(4096);
    expect(body.cache_control).toEqual({ type: "ephemeral" });
    recording.assertExhausted();
  });

  it("assembles streamed tool call JSON fragments into one tool call", async () => {
    const { transport } = setup([sseResponse(toolStreamFrames())]);

    const events = await collect(transport.stream(requestFor(hiRequest())));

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
      transport.stream(requestFor({ ...hiRequest(), reasoning: "preserve" })),
    );

    expect(reasoningOf(events)).toBe("Let me think");
    expect(textOf(events)).toBe("Answer");
    expect(events.some((event) => event.type === "reasoning-activity" && event.active)).toBe(true);
  });

  it("strips streamed thinking text while still emitting reasoning activity", async () => {
    const { transport } = setup([sseResponse(thinkingStreamFrames())]);

    const events = await collect(
      transport.stream(requestFor({ ...hiRequest(), reasoning: "strip" })),
    );

    expect(reasoningOf(events)).toBe("");
    expect(textOf(events)).toBe("Answer");
    expect(textOf(events)).not.toContain("Let me think");
    expect(events.some((event) => event.type === "reasoning-activity" && event.active)).toBe(true);
  });

  it.each([
    { errorType: "rate_limit_error", code: "rate_limited" },
    { errorType: "overloaded_error", code: "provider_unavailable" },
    { errorType: "content_policy_violation", code: "policy" },
  ])("classifies an SSE $errorType frame as $code without emitting start", async ({ errorType, code }) => {
    const { transport, recording } = setup([sseErrorResponse(errorType)]);

    const { collected, error } = await drain(transport.stream(requestFor(hiRequest())));

    expect(collected).toEqual([]);
    expectPelenError(error, code as PelenError["code"]);
    expect(collected.some((event) => event.type === "finish")).toBe(false);
    expect(recording.requests).toHaveLength(1);
  });

  it("does not emit start when ping precedes an initial SSE error frame", async () => {
    const { transport, recording } = setup([
      sseResponse([pingFrame, sseErrorFrame({ type: "overloaded_error", message: "busy" })]),
    ]);

    const { collected, error } = await drain(transport.stream(requestFor(hiRequest())));

    expect(collected).toEqual([]);
    expectPelenError(error, "provider_unavailable");
    expect(recording.requests).toHaveLength(1);
  });

  it("does not emit start when message_start and ping precede an SSE error frame", async () => {
    const { transport, recording } = setup([
      sseResponse([
        messageStartFrame("msg_pre_output_err", { input_tokens: 12 }),
        pingFrame,
        sseErrorFrame({ type: "overloaded_error", message: "overloaded" }),
      ]),
    ]);

    const { collected, error } = await drain(transport.stream(requestFor(hiRequest())));

    expect(collected).toEqual([]);
    expectPelenError(error, "provider_unavailable");
    expect(recording.requests).toHaveLength(1);
  });

  it("emits start followed by finish for a valid empty stream with zero content deltas", async () => {
    const { transport, recording } = setup([
      sseResponse([
        messageStartFrame("msg_empty", { input_tokens: 7 }),
        messageDeltaFrame("end_turn", 0),
        messageStopFrame,
      ]),
    ]);

    const events = await collect(transport.stream(requestFor(hiRequest())));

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

    const textEvents = await collect(transport.stream(requestFor(hiRequest())));
    expect(textEvents[0]).toEqual({ type: "start", route });
    expect(textEvents[1]?.type).toBe("text-delta");
    expect(textEvents.filter((event) => event.type === "start")).toHaveLength(1);

    const thinkingEvents = await collect(
      transport.stream(requestFor({ ...hiRequest(), reasoning: "preserve" })),
    );
    expect(thinkingEvents[0]).toEqual({ type: "start", route });
    expect(thinkingEvents.findIndex((event) => event.type === "reasoning-delta")).toBeGreaterThan(0);
    expect(thinkingEvents.filter((event) => event.type === "start")).toHaveLength(1);

    const toolEvents = await collect(transport.stream(requestFor(hiRequest())));
    expect(toolEvents[0]).toEqual({ type: "start", route });
    expect(toolEvents[1]?.type).toBe("tool-call-delta");
    expect(toolEvents.filter((event) => event.type === "start")).toHaveLength(1);
  });

  it("rejects a truncated stream that never sends message_stop", async () => {
    const { transport, recording } = setup([sseResponse(textStreamFrames(["Hi"]).slice(0, -1))]);

    const { collected, error } = await drain(transport.stream(requestFor(hiRequest())));

    expectPelenError(error, "invalid_output");
    expect(collected.some((event) => event.type === "finish")).toBe(false);
    expect(recording.requests).toHaveLength(1);
  });

  it("rejects message_stop when a started content block has not received content_block_stop", async () => {
    const frames = textStreamFrames(["Hi"]).filter((frame) => frame.event !== "content_block_stop");
    const { transport, recording } = setup([sseResponse(frames)]);

    const { collected, error } = await drain(transport.stream(requestFor(hiRequest())));

    expectPelenError(error, "invalid_output", { route });
    expect(collected.some((event) => event.type === "finish")).toBe(false);
    expect(recording.requests).toHaveLength(1);
  });

  it("does not emit start when the streaming HTTP response fails", async () => {
    const { transport, recording } = setup([
      anthropicError(429, { type: "rate_limit_error", message: "slow down" }, { "retry-after": "3" }),
    ]);

    const { collected, error } = await drain(transport.stream(requestFor(hiRequest())));

    expect(collected).toEqual([]);
    expectPelenError(error, "rate_limited", { retryAfterMs: 3_000 });
    expect(recording.requests).toHaveLength(1);
  });

  it("cancels the response body stream when the caller breaks on the start event", async () => {
    let cancelled = false;
    const wire = [
      messageStartFrame("msg_cancel", { input_tokens: 1 }),
      blockStartFrame(0, { type: "text", text: "" }),
      blockDeltaFrame(0, { type: "text_delta", text: "Hi" }),
    ]
      .map((frame) => `event: ${frame.event}\ndata: ${JSON.stringify(frame.data)}\n\n`)
      .join("");
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        // Emit message_start plus first text delta so the transport yields start, then keep the stream open until cancelled.
        controller.enqueue(new TextEncoder().encode(wire));
      },
      cancel() {
        cancelled = true;
      },
    });

    const { transport } = setup([], {
      fetch: () =>
        Promise.resolve(
          new Response(body, { status: 200, headers: { "content-type": "text/event-stream" } }),
        ),
    });

    const seen: StreamEvent[] = [];
    for await (const event of transport.stream(requestFor(hiRequest()))) {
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
    expectPelenError(
      await caught(networkSetup.transport.complete(requestFor(hiRequest()))),
      "provider_unavailable",
    );

    const bugSetup = setup([], {
      fetch: () => Promise.reject(new Error("unexpected internal bug")),
    });
    expectPelenError(await caught(bugSetup.transport.complete(requestFor(hiRequest()))), "internal");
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
      anthropicError(503, { type: "overloaded_error", message: "unavailable" }),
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
      messageResponse({
        id: "msg-edge-1",
        content: [
          null,
          { type: "tool_use", id: "toolu_abc", name: "lookup", input: { q: "pelen" } },
        ],
        stopReason: "refusal",
        usage: { input_tokens: 10, output_tokens: 4 },
      }),
      messageResponse({
        id: "msg-edge-2",
        content: [{ type: "text", text: "ok" }],
        stopReason: "future_reason",
        usage: null,
      }),
      messageResponse({
        id: "msg-edge-bad-tool",
        content: [{ type: "tool_use", id: "", name: "lookup", input: {} }],
        stopReason: "tool_use",
        usage: null,
      }),
      { json: { id: "msg-malformed", content: "not-an-array" } },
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
    expect(bodyOf(requestAt(recording.requests, 0)).system).toBe("System instructions");

    const transportWithTuples = new AnthropicMessagesTransport({
      apiKey: API_KEY,
      baseURL: BASE_URL,
      headers: [
        ["x-tuple-ant", "tuple-ok"],
        ["anthropic-version", "blocked"],
      ],
      fetch: recording.fetch,
    });

    const second = await transportWithTuples.complete(requestFor(hiRequest()));
    expect(second.finishReason).toBe("unknown");
    expect(requestAt(recording.requests, 1).headers["x-tuple-ant"]).toBe("tuple-ok");

    expect((await caught(transportWithTuples.complete(requestFor(hiRequest()))) as PelenError).code).toBe("invalid_output");
    expect((await caught(transportWithTuples.complete(requestFor(hiRequest()))) as PelenError).code).toBe("invalid_output");

    // Non-text content parts in system/assistant messages throw invalid_request
    const imagePart: ContentPart = {
      type: "image",
      source: { type: "url", url: "https://example.test/i.png" },
    };
    for (const role of ["system", "assistant"] as const) {
      const err = await caught(
        transportWithTuples.complete(requestFor({ messages: [{ role, content: [imagePart] }] })),
      );
      expect((err as PelenError).code).toBe("invalid_request");
    }

    recording.assertExhausted();
  });

  it("handles SSE error variants, ping, initial block text/thinking, fallback tool input, and malformed SSE", async () => {
    const { transport } = setup([
      sseErrorResponse("timeout_error"),
      sseErrorResponse("authentication_error"),
      sseErrorResponse("invalid_request_error"),
      sseErrorResponse("mystery_error"),
      sseResponse([
        pingFrame,
        {
          event: "message_start",
          data: { type: "message_start", message: { stop_reason: "end_turn", usage: { input_tokens: 2 } } },
        },
        blockStartFrame(0, { type: "thinking", thinking: "hmm" }),
        blockStopFrame(0),
        blockStartFrame(1, { type: "text", text: "Initial " }),
        blockStopFrame(1),
        blockStartFrame(2, {
          type: "tool_use",
          id: "toolu_no_delta",
          name: "ping_tool",
          input: { ok: true },
        }),
        blockStopFrame(2),
        messageStopFrame,
      ]),
      { sse: ["data: {invalid-json\n\n"] },
      { sse: ["data: [1,2,3]\n\n"] },
      sseResponse([blockStartFrame(0, { type: "tool_use", id: "", name: "" })]),
    ]);

    for (const expected of ["timeout", "auth", "invalid_request", "internal"] as const) {
      const { error } = await drain(transport.stream(requestFor(hiRequest())));
      expect((error as PelenError).code).toBe(expected);
    }

    const events = await collect(
      transport.stream(requestFor({ ...hiRequest(), reasoning: "preserve" })),
    );
    expect(reasoningOf(events)).toBe("hmm");
    expect(textOf(events)).toBe("Initial ");
    expect(toolCallsOf(events)).toEqual([
      { id: "toolu_no_delta", name: "ping_tool", arguments: '{"ok":true}' },
    ]);

    for (let i = 0; i < 3; i += 1) {
      const { error } = await drain(transport.stream(requestFor(hiRequest())));
      expect((error as PelenError).code).toBe("invalid_output");
    }
  });

  it("handles pre-aborted signals, null stream body, and listModels malformed entries/errors", async () => {
    const aborted = new AbortController();
    aborted.abort();
    const { transport } = setup([]);

    expect((await caught(transport.complete(requestFor(hiRequest(), { signal: aborted.signal }))) as PelenError).code).toBe("aborted");
    expect(((await drain(transport.stream(requestFor(hiRequest(), { signal: aborted.signal })))).error as PelenError).code).toBe("aborted");
    expect((await caught(transport.listModels({ signal: aborted.signal })) as PelenError).code).toBe("aborted");
    expect(await transport.probe({ signal: aborted.signal })).toBe("unreachable");

    const nullBody = setup([], { fetch: async () => new Response(null, { status: 200 }) });
    expect(((await drain(nullBody.transport.stream(requestFor(hiRequest())))).error as PelenError).code).toBe("invalid_output");

    const listSetup = setup([
      { json: { data: [null, { id: "" }, { id: "claude-opus-5-5", display_name: "Opus" }] } },
      anthropicError(500, { type: "api_error" }, undefined, {}),
      { networkError: "fetch failed" },
    ]);
    const listed = await listSetup.transport.listModels({ signal: new AbortController().signal });
    expect(listed.map((m) => m.id)).toEqual(["claude-opus-5-5"]);

    expect((await caught(listSetup.transport.listModels({ signal: new AbortController().signal })) as PelenError).code).toBe("provider_unavailable");
    expect((await caught(listSetup.transport.listModels({ signal: new AbortController().signal })) as PelenError).code).toBe("provider_unavailable");
  });
});

describe("AnthropicMessagesTransport.listModels pagination", () => {
  it("follows has_more cursors with an encoded after_id and preserves metadata and auth headers", async () => {
    const { transport, recording } = setup(
      [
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
      ],
      {
        anthropicVersion: "2024-11-01",
        models: [
          {
            id: "claude-sonnet-5-5",
            name: "Configured Sonnet",
            capabilities: { tools: true },
          },
        ],
      },
    );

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
    const { transport, recording } = setup(
      Array.from({ length: 10 }, (_, index) => ({
        json: {
          data: [{ id: `claude-page-${index}`, type: "model" }],
          has_more: true,
          last_id: `cursor-${index}`,
        },
      })),
    );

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
    const { transport, recording } = setup([page(0), page(1), page(2), page(3)]);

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

    const error = expectPelenError(
      await caught(transport.listModels({ signal: new AbortController().signal })),
      "invalid_output",
      { route: null },
    );
    expect(serializedError(error)).not.toContain(API_KEY);
    expect(recording.requests).toHaveLength(1);
    recording.assertExhausted();
  });

  it("rejects has_more without a cursor instead of retrying unbounded", async () => {
    const { transport, recording } = setup([
      { json: { data: [{ id: "claude-sonnet-5-5", type: "model" }], has_more: true } },
    ]);

    expectPelenError(
      await caught(transport.listModels({ signal: new AbortController().signal })),
      "invalid_output",
    );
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

    expectPelenError(
      await caught(transport.listModels({ signal: new AbortController().signal })),
      "invalid_output",
    );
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

  function expectNoCacheControl(recording: RecordingFetch, indices: readonly number[]): void {
    for (const index of indices) {
      const body = bodyOf(requestAt(recording.requests, index));
      expect(body.cache_control).toBeUndefined();
      expect(JSON.stringify(body)).not.toContain("cache_control");
    }
  }

  const invalidRequest = (
    status: number,
    message: string,
    param?: string,
  ): SyntheticResponse =>
    anthropicError(status, {
      type: "invalid_request_error",
      ...(param !== undefined ? { param } : {}),
      message,
    });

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
        { name: "get_weather", description: "Get the weather", input_schema: weatherTool.inputSchema },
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
    expectNoCacheControl(recording, [0, 1]);
    recording.assertExhausted();
  });

  it("emits no cache_control anywhere when model capabilities.promptCache is false", async () => {
    const { transport, recording } = setup(
      [messageResponse(), sseResponse(textStreamFrames(["Hi"]))],
      { models: [{ id: ANTHROPIC_MODEL, capabilities: { promptCache: false } }] },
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
    expectNoCacheControl(recording, [0, 1]);
    recording.assertExhausted();
  });

  it.each([
    {
      label: "HTTP 400 with error.param ttl",
      rejection: invalidRequest(400, "Unsupported parameter", "ttl"),
    },
    {
      label: "HTTP 422 with error.message mentioning ttl without param",
      rejection: invalidRequest(422, "Invalid field ttl in cache_control"),
    },
  ])("downgrades extended ttl and memoizes per model on $label", async ({ rejection }) => {
    const { transport, recording } = setup([rejection, messageResponse(), messageResponse()]);
    const req: CompletionRequest = {
      messages: [{ role: "user", content: "Hello" }],
      promptCache: { mode: "auto", retention: "extended" },
    };

    expect((await transport.complete(requestFor(req))).text).toBe("Hello");
    expect(recording.requests).toHaveLength(2);
    expect(bodyOf(requestAt(recording.requests, 0)).cache_control).toEqual({
      type: "ephemeral",
      ttl: "1h",
    });
    expect(bodyOf(requestAt(recording.requests, 1)).cache_control).toEqual({ type: "ephemeral" });

    expect((await transport.complete(requestFor(req))).text).toBe("Hello");
    expect(recording.requests).toHaveLength(3);
    expect(bodyOf(requestAt(recording.requests, 2)).cache_control).toEqual({ type: "ephemeral" });
    recording.assertExhausted();
  });

  it("falls back from top-level to block-level with up to 3 breakpoints and memoizes", async () => {
    const { transport, recording } = setup([
      invalidRequest(400, "Top-level cache_control is not supported", "cache_control"),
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

    expect((await transport.complete(requestFor(req))).text).toBe("Hello");
    expect(recording.requests).toHaveLength(2);
    expect(bodyOf(requestAt(recording.requests, 0)).cache_control).toEqual({ type: "ephemeral" });

    const retryBody = bodyOf(requestAt(recording.requests, 1));
    expect(retryBody.cache_control).toBeUndefined();
    expect(retryBody.system).toEqual([
      { type: "text", text: "You are helpful.", cache_control: { type: "ephemeral" } },
    ]);
    expect(retryBody.tools).toEqual([
      { name: "get_weather", description: "Get the weather", input_schema: weatherTool.inputSchema },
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
    expect((await transport.complete(requestFor(req))).text).toBe("Hello");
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
      invalidRequest(422, "Unknown top-level field cache_control"),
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

    expect(messagesOf(bodyOf(requestAt(recording.requests, 2)))[0]).toEqual({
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

    expect(messagesOf(bodyOf(requestAt(recording.requests, 3)))[0]).toEqual({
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
      invalidRequest(400, "ttl not supported", "ttl"),
      invalidRequest(400, "top-level cache_control not supported", "cache_control"),
      invalidRequest(422, "block-level cache_control not supported"),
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

    expect((await transport.complete(requestFor(req))).text).toBe("Hello");
    expect(recording.requests).toHaveLength(4);

    // Attempt 0: top-level with ttl
    expect(bodyOf(requestAt(recording.requests, 0)).cache_control).toEqual({
      type: "ephemeral",
      ttl: "1h",
    });
    // Attempt 1: top-level without ttl
    expect(bodyOf(requestAt(recording.requests, 1)).cache_control).toEqual({ type: "ephemeral" });
    // Attempt 2: block-level without ttl
    const blockBody = bodyOf(requestAt(recording.requests, 2));
    expect(blockBody.cache_control).toBeUndefined();
    expect(JSON.stringify(blockBody)).toContain('"cache_control":{"type":"ephemeral"}');
    // Attempt 3: none (no cache_control anywhere)
    expectNoCacheControl(recording, [3]);

    // Subsequent call goes straight to none in 1 request.
    expect((await transport.complete(requestFor(req))).text).toBe("Hello");
    expect(recording.requests).toHaveLength(5);
    expectNoCacheControl(recording, [4]);

    recording.assertExhausted();
  });

  it("fast-fails on a generic non-cache HTTP 400 without retrying or mutating the memo", async () => {
    const { transport, recording } = setup([
      invalidRequest(400, "max_tokens must be positive", "max_tokens"),
      messageResponse(),
    ]);

    expectPelenError(
      await caught(
        transport.complete(requestFor({ messages: [{ role: "user", content: "Hello" }], maxTokens: 0 })),
      ),
      "invalid_request",
    );
    expect(recording.requests).toHaveLength(1);

    // Next valid call still uses top-level cache_control.
    const next = await transport.complete(
      requestFor({ messages: [{ role: "user", content: "Hello" }] }),
    );
    expect(next.text).toBe("Hello");
    expect(recording.requests).toHaveLength(2);
    expect(bodyOf(requestAt(recording.requests, 1)).cache_control).toEqual({ type: "ephemeral" });
    recording.assertExhausted();
  });

  it("preserves OpenCode Go MissingSessionID precedence over cache_control rejection in complete and stream", async () => {
    const missingSessionResponse = anthropicError(
      400,
      { type: "invalid_request_error", param: "cache_control", message: "cache_control unsupported" },
      undefined,
      { type: "MissingSessionID" },
    );

    const { transport, recording } = setup(
      [missingSessionResponse, missingSessionResponse, messageResponse()],
      { providerKind: "opencode-go" },
    );
    const hello = { messages: [{ role: "user" as const, content: "Hello" }] };

    expectPelenError(await caught(transport.complete(requestFor(hello))), "configuration");
    expect(recording.requests).toHaveLength(1);

    const streamResult = await drain(transport.stream(requestFor(hello)));
    expect(streamResult.collected).toEqual([]);
    expectPelenError(streamResult.error, "configuration");
    expect(recording.requests).toHaveLength(2);

    // Neither call wrote to the memo: a subsequent call still uses top-level cache_control.
    expect((await transport.complete(requestFor(hello))).text).toBe("Hello");
    expect(recording.requests).toHaveLength(3);
    expect(bodyOf(requestAt(recording.requests, 2)).cache_control).toEqual({ type: "ephemeral" });
    recording.assertExhausted();
  });

  it("aborts without retrying when AbortSignal is aborted before fallback retry", async () => {
    const controller = new AbortController();
    let fetchCalls = 0;

    const { transport } = setup([], {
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

    expectPelenError(
      await caught(
        transport.complete(
          requestFor({ messages: [{ role: "user", content: "Hello" }] }, { signal: controller.signal }),
        ),
      ),
      "aborted",
    );
    expect(fetchCalls).toBe(1);
  });

  it("supports streaming fallback before any SSE frame is read and never retries after HTTP 200 SSE error", async () => {
    const fallbackSetup = setup([
      invalidRequest(400, "top-level cache_control unsupported", "cache_control"),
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
      sseErrorResponse("invalid_request_error", "cache_control rejected mid-stream"),
      sseResponse(textStreamFrames(["Recovered"])),
    ]);
    const hello = { messages: [{ role: "user" as const, content: "Hello" }] };

    const failed = await drain(sseErrSetup.transport.stream(requestFor(hello)));
    expectPelenError(failed.error, "invalid_request");
    expect(sseErrSetup.recording.requests).toHaveLength(1);

    const next = await collect(sseErrSetup.transport.stream(requestFor(hello)));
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
      invalidRequest(400, "ttl unsupported", "ttl"),
      invalidRequest(400, "top-level cache_control unsupported", "cache_control"),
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
    const errorFrame = sseErrorFrame({ name: "GoUsageLimitError", message: "quota reached" });

    const goSetup = setup([sseResponse([errorFrame])], { providerKind: "opencode-go" });
    const goResult = await drain(goSetup.transport.stream(requestFor(hiRequest(), { route: goRoute })));
    expect(goResult.collected).toEqual([]);
    expectPelenError(goResult.error, "rate_limited");

    const anthropicSetup = setup([sseResponse([errorFrame])], { providerKind: "anthropic" });
    const anthropicResult = await drain(anthropicSetup.transport.stream(requestFor(hiRequest())));
    expect(anthropicResult.collected).toEqual([]);
    expectPelenError(anthropicResult.error, "internal");
  });

  it("classifies dual-field SSE error events using both code and type and forwards param", async () => {
    const { transport } = setup([
      sseResponse([sseErrorFrame({ type: "error", code: "rate_limit_error", message: "slow down" })]),
      sseResponse([
        sseErrorFrame({ type: "rate_limit_error", code: "vendor_subcode", message: "slow down" }),
      ]),
      sseResponse([
        sseErrorFrame({
          type: "invalid_request_error",
          code: "unsupported_parameter",
          param: "prompt_cache_key",
          message: "unsupported",
        }),
      ]),
      sseResponse([
        sseErrorFrame({
          type: "invalid_request_error",
          code: "unsupported_value",
          param: "temperature",
          message: "unsupported temperature",
        }),
      ]),
    ]);

    expectPelenError((await drain(transport.stream(requestFor(hiRequest())))).error, "rate_limited");
    expectPelenError((await drain(transport.stream(requestFor(hiRequest())))).error, "rate_limited");

    const paramForwarded = await drain(transport.stream(requestFor(hiRequest())));
    expectPelenError(paramForwarded.error, "unsupported_capability");
    expect(isNonResponseFormatCapabilityError(paramForwarded.error)).toBe(true);

    expectPelenError(
      (await drain(transport.stream(requestFor(hiRequest())))).error,
      "invalid_request",
    );
  });
});

import { describe, expect, it } from "vitest";

import { PelenError } from "../../../src/ai/errors.js";
import { OpenAIChatTransport } from "../../../src/ai/transports/openai-chat.js";
import type {
  CompletionRequest,
  ContentPart,
  ModelDefinition,
  Route,
  StreamEvent,
  ToolChoice,
  TransportRequest,
} from "../../../src/ai/types.js";
import { createRecordingFetch, sseData } from "../helpers/fetch.js";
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

const route: Route = { provider: "openai", model: "gpt-4.1" };
const goRoute: Route = { provider: "opencode-go", model: "deepseek-v4.1-flash" };
const requestFor = makeRequestFor(route);

const THINK_OPEN = "<think>";
const THINK_CLOSE = "</think>";
const INLINE_REASONING = `before${THINK_OPEN}hidden${THINK_CLOSE}after`;

type OpenAIProviderKind = "openai" | "opencode-go" | "openai-compatible";

interface SetupOptions {
  readonly models?: readonly ModelDefinition[];
  readonly providerKind?: OpenAIProviderKind;
  readonly headers?: ConstructorParameters<typeof OpenAIChatTransport>[0]["headers"];
  readonly fetch?: typeof globalThis.fetch;
}

function setup(
  responses: readonly SyntheticResponse[],
  options: SetupOptions = {},
): { transport: OpenAIChatTransport; recording: RecordingFetch } {
  const recording = createRecordingFetch(responses);
  const transport = new OpenAIChatTransport({
    apiKey: API_KEY,
    baseURL: BASE_URL,
    fetch: options.fetch ?? recording.fetch,
    ...(options.models !== undefined ? { models: options.models } : {}),
    ...(options.providerKind !== undefined ? { providerKind: options.providerKind } : {}),
    ...(options.headers !== undefined ? { headers: options.headers } : {}),
  });
  return { transport, recording };
}

function throwingTransport(factory: () => never): OpenAIChatTransport {
  return new OpenAIChatTransport({
    apiKey: API_KEY,
    baseURL: BASE_URL,
    fetch: async () => factory(),
  });
}

function errorWithCode(message: string, code: string): Error {
  return Object.assign(new Error(message), { code });
}

function completionResponse(): SyntheticResponse {
  return {
    json: {
      id: "chatcmpl-test",
      object: "chat.completion",
      created: 1,
      model: "gpt-4.1",
      choices: [
        {
          index: 0,
          message: { role: "assistant", content: "Hello" },
          finish_reason: "stop",
        },
      ],
      usage: { prompt_tokens: 3, completion_tokens: 2, total_tokens: 5 },
    },
  };
}

function chatCompletion(
  message: Record<string, unknown>,
  finishReason = "stop",
  id = "chatcmpl-edge",
  usage?: Record<string, unknown>,
): SyntheticResponse {
  return {
    json: {
      id,
      object: "chat.completion",
      created: 1,
      model: "gpt-4.1",
      choices: [{ index: 0, message: { role: "assistant", ...message }, finish_reason: finishReason }],
      ...(usage !== undefined ? { usage } : {}),
    },
  };
}

function streamChunk(
  delta: Record<string, unknown>,
  finishReason: string | null = null,
  id = "chatcmpl-stream",
): Record<string, unknown> {
  return {
    id,
    object: "chat.completion.chunk",
    created: 1,
    model: "gpt-4.1",
    choices: [{ index: 0, delta, finish_reason: finishReason }],
  };
}

function usageChunk(): Record<string, unknown> {
  return {
    id: "chatcmpl-stream",
    object: "chat.completion.chunk",
    created: 1,
    model: "gpt-4.1",
    choices: [],
    usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 },
  };
}

function sseResponse(...payloads: readonly unknown[]): SyntheticResponse {
  return { sse: [...payloads.map((payload) => sseData(payload)), sseData("[DONE]")] };
}

function httpError(
  status: number,
  error: Record<string, unknown>,
  headers?: Readonly<Record<string, string>>,
): SyntheticResponse {
  return { status, ...(headers !== undefined ? { headers } : {}), json: { error } };
}

function expectPelenError(
  error: unknown,
  code: PelenError["code"],
  options: {
    route?: Route;
    notCode?: PelenError["code"];
    status?: number;
    retryAfterMs?: number;
  } = {},
): PelenError {
  expect(error).toBeInstanceOf(PelenError);
  const pelenError = error as PelenError;
  expect(pelenError.code).toBe(code);
  if (options.notCode !== undefined) {
    expect(pelenError.code).not.toBe(options.notCode);
  }
  if (options.route !== undefined) {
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

describe("OpenAIChatTransport.complete", () => {
  it("sends exactly one POST and normalizes a basic completion", async () => {
    const { transport, recording } = setup([completionResponse()]);

    const result = await transport.complete(
      requestFor({
        messages: [{ role: "user", content: "Hello" }],
        maxTokens: 64,
        temperature: 0.2,
      }),
    );

    expect(recording.requests).toHaveLength(1);
    const request = requestAt(recording.requests, 0);
    expect(request.method).toBe("POST");
    expect(pathOf(request)).toBe("/v1/chat/completions");
    expect(bodyOf(request).model).toBe("gpt-4.1");

    expect(result.route).toEqual(route);
    expect(result.text).toBe("Hello");
    expect(result.toolCalls).toEqual([]);
    expect(result.finishReason).toBe("stop");
    expect(result.usage).toEqual({ inputTokens: 3, outputTokens: 2, totalTokens: 5 });
    recording.assertExhausted();
  });

  it("uses the transport API key and ignores incoming credential headers", async () => {
    const { transport, recording } = setup([completionResponse()]);

    await transport.complete(
      requestFor(hiRequest(), {
        headers: {
          authorization: "Bearer attacker",
          "x-api-key": "attacker",
        },
      }),
    );

    const headers = requestAt(recording.requests, 0).headers;
    expect(headers.authorization).toBe(`Bearer ${API_KEY}`);
    expect(headers["x-api-key"]).toBeUndefined();
  });

  it.each([
    { model: "gpt-6-luna", tokenField: "max_completion_tokens", sendsTemperature: false },
    { model: "gpt-4.1", tokenField: "max_tokens", sendsTemperature: true },
  ] as const)(
    "maps token and temperature options for $model",
    async ({ model, tokenField, sendsTemperature }) => {
      const { transport, recording } = setup([completionResponse()]);

      await transport.complete(
        requestFor(
          { ...hiRequest(), maxTokens: 128, temperature: 0.5 },
          { route: { provider: "openai", model } },
        ),
      );

      const body = bodyOf(requestAt(recording.requests, 0));
      expect(body[tokenField]).toBe(128);

      const otherTokenField =
        tokenField === "max_tokens" ? "max_completion_tokens" : "max_tokens";
      expect(body[otherTokenField]).toBeUndefined();

      if (sendsTemperature) {
        expect(body.temperature).toBe(0.5);
      } else {
        expect(body.temperature).toBeUndefined();
      }
    },
  );

  it("forwards prompt_cache_key for capable models", async () => {
    const { transport, recording } = setup([completionResponse()]);

    await transport.complete(requestFor({ ...hiRequest(), promptCacheKey: "cache-abc" }));

    expect(bodyOf(requestAt(recording.requests, 0)).prompt_cache_key).toBe("cache-abc");
  });

  it("retries once without prompt_cache_key when the provider rejects that parameter", async () => {
    const { transport, recording } = setup([
      httpError(400, {
        message: "Unsupported parameter: prompt_cache_key",
        type: "invalid_request_error",
        param: "prompt_cache_key",
        code: "unsupported_parameter",
      }),
      completionResponse(),
    ]);

    const result = await transport.complete(
      requestFor({ ...hiRequest(), promptCacheKey: "cache-abc" }),
    );

    expect(recording.requests).toHaveLength(2);
    expect(bodyOf(requestAt(recording.requests, 0)).prompt_cache_key).toBe("cache-abc");
    expect(bodyOf(requestAt(recording.requests, 1)).prompt_cache_key).toBeUndefined();
    expect(result.text).toBe("Hello");
    recording.assertExhausted();
  });

  it("does not retry a generic HTTP 400", async () => {
    const { transport, recording } = setup([
      httpError(400, {
        message: "Bad request",
        type: "invalid_request_error",
        param: "messages",
        code: "invalid_value",
      }),
    ]);

    expectPelenError(await caught(transport.complete(requestFor(hiRequest()))), "invalid_request");
    expect(recording.requests).toHaveLength(1);
  });

  it("translates tools and every tool choice variant", async () => {
    const weatherTool = {
      name: "get_weather",
      description: "Get the weather",
      inputSchema: {
        type: "object",
        properties: { city: { type: "string" } },
        required: ["city"],
      },
      strict: true,
    } as const;

    const cases: readonly { choice: ToolChoice; expected: unknown }[] = [
      { choice: "auto", expected: "auto" },
      { choice: "none", expected: "none" },
      { choice: "required", expected: "required" },
      {
        choice: { name: "get_weather" },
        expected: { type: "function", function: { name: "get_weather" } },
      },
    ];

    for (const { choice, expected } of cases) {
      const { transport, recording } = setup([completionResponse()]);

      await transport.complete(
        requestFor({ ...hiRequest(), tools: [weatherTool], toolChoice: choice }),
      );

      const body = bodyOf(requestAt(recording.requests, 0));
      expect(body.tools, JSON.stringify(choice)).toEqual([
        {
          type: "function",
          function: {
            name: "get_weather",
            description: "Get the weather",
            parameters: weatherTool.inputSchema,
            strict: true,
          },
        },
      ]);
      expect(body.tool_choice, JSON.stringify(choice)).toEqual(expected);
    }
  });

  it("serializes assistant tool calls and tool results across turns", async () => {
    const { transport, recording } = setup([completionResponse()]);

    await transport.complete(
      requestFor({
        messages: [
          { role: "user", content: "What is the weather in Paris?" },
          {
            role: "assistant",
            toolCalls: [{ id: "call_1", name: "get_weather", arguments: '{"city":"Paris"}' }],
          },
          { role: "tool", toolCallId: "call_1", content: "sunny" },
        ],
      }),
    );

    const messages = messagesOf(bodyOf(requestAt(recording.requests, 0)));

    expect(messages[1]).toMatchObject({
      role: "assistant",
      tool_calls: [
        {
          id: "call_1",
          type: "function",
          function: { name: "get_weather", arguments: '{"city":"Paris"}' },
        },
      ],
    });
    expect(messages[1]?.content ?? null).toBeNull();
    expect(messages[2]).toEqual({ role: "tool", tool_call_id: "call_1", content: "sunny" });
  });

  it("maps URL and base64 images to image_url content", async () => {
    const content: readonly ContentPart[] = [
      { type: "text", text: "look" },
      { type: "image", source: { type: "url", url: "https://img.invalid/a.png" } },
      { type: "image", source: { type: "base64", data: "AAA" }, mediaType: "image/png" },
    ];
    const { transport, recording } = setup([completionResponse()]);

    await transport.complete(requestFor({ messages: [{ role: "user", content }] }));

    const messages = messagesOf(bodyOf(requestAt(recording.requests, 0)));
    expect(messages[0]?.content).toEqual([
      { type: "text", text: "look" },
      { type: "image_url", image_url: { url: "https://img.invalid/a.png" } },
      { type: "image_url", image_url: { url: "data:image/png;base64,AAA" } },
    ]);
  });

  it("maps base64 files to file content parts", async () => {
    const content: readonly ContentPart[] = [
      {
        type: "file",
        source: { type: "base64", data: "JVBERi0=" },
        mediaType: "application/pdf",
        filename: "doc.pdf",
      },
    ];
    const { transport, recording } = setup([completionResponse()]);

    await transport.complete(requestFor({ messages: [{ role: "user", content }] }));

    const messages = messagesOf(bodyOf(requestAt(recording.requests, 0)));
    const parts = messages[0]?.content as readonly Record<string, unknown>[];

    expect(parts).toEqual([
      {
        type: "file",
        file: { filename: "doc.pdf", file_data: "data:application/pdf;base64,JVBERi0=" },
      },
    ]);
  });

  it("rejects URL files with unsupported_capability before making any HTTP request", async () => {
    const content: readonly ContentPart[] = [
      {
        type: "file",
        source: { type: "url", url: "https://files.invalid/doc.pdf" },
        mediaType: "application/pdf",
        filename: "remote.pdf",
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
    expectPelenError(
      await caught(collect(streamSetup.transport.stream(requestFor({ messages: [{ role: "user", content }] })))),
      "unsupported_capability",
      { route },
    );
    expect(streamSetup.recording.requests).toHaveLength(0);
  });

  it("maps a json_object response format", async () => {
    const { transport, recording } = setup([completionResponse()]);

    await transport.complete(
      requestFor({ ...hiRequest(), responseFormat: { type: "json_object" } }),
    );

    expect(bodyOf(requestAt(recording.requests, 0)).response_format).toEqual({
      type: "json_object",
    });
  });

  it("maps a named json_schema response format", async () => {
    const schema = { type: "object", properties: { name: { type: "string" } } };
    const { transport, recording } = setup([completionResponse()]);

    await transport.complete(
      requestFor({
        ...hiRequest(),
        responseFormat: { type: "json_schema", name: "person", schema, strict: true },
      }),
    );

    expect(bodyOf(requestAt(recording.requests, 0)).response_format).toEqual({
      type: "json_schema",
      json_schema: { name: "person", schema, strict: true },
    });
  });

  it("normalizes cached and reasoning token counts", async () => {
    const { transport } = setup([
      chatCompletion({ content: "Hello" }, "stop", "chatcmpl-usage", {
        prompt_tokens: 10,
        completion_tokens: 5,
        total_tokens: 15,
        prompt_tokens_details: { cached_tokens: 4 },
        completion_tokens_details: { reasoning_tokens: 2 },
      }),
    ]);

    const result = await transport.complete(requestFor(hiRequest()));

    expect(result.usage).toEqual({
      inputTokens: 10,
      outputTokens: 5,
      totalTokens: 15,
      cachedInputTokens: 4,
      reasoningTokens: 2,
    });
  });
});

describe("OpenAIChatTransport.stream", () => {
  it("streams text deltas and one finish with usage from a trailing chunk", async () => {
    const { transport, recording } = setup([
      sseResponse(
        streamChunk({ role: "assistant", content: "Hel" }),
        streamChunk({ content: "lo" }),
        streamChunk({}, "stop"),
        usageChunk(),
      ),
    ]);

    const events = await collect(transport.stream(requestFor(hiRequest())));

    expect(events[0]).toEqual({ type: "start", route });
    expect(textOf(events)).toBe("Hello");

    const finishes = events.filter((event) => event.type === "finish");
    expect(finishes).toHaveLength(1);
    expect(finishes[0]).toEqual({
      type: "finish",
      route,
      reason: "stop",
      usage: { inputTokens: 10, outputTokens: 5, totalTokens: 15 },
    });

    const body = bodyOf(requestAt(recording.requests, 0));
    expect(body.stream).toBe(true);
    expect(body.stream_options).toEqual({ include_usage: true });
    recording.assertExhausted();
  });

  it("strips inline and dedicated reasoning in strip mode", async () => {
    const { transport } = setup([
      sseResponse(
        streamChunk({ content: INLINE_REASONING }),
        streamChunk({ reasoning_content: "private" }),
        streamChunk({}, "stop"),
        usageChunk(),
      ),
    ]);

    const events = await collect(
      transport.stream(requestFor({ ...hiRequest(), reasoning: "strip" })),
    );

    expect(textOf(events)).toBe("beforeafter");
    expect(reasoningOf(events)).toBe("");
    expect(textOf(events)).not.toContain("hidden");
    expect(textOf(events)).not.toContain("private");
  });

  it("preserves inline reasoning text and emits dedicated reasoning in preserve mode", async () => {
    const { transport } = setup([
      sseResponse(
        streamChunk({ content: INLINE_REASONING }),
        streamChunk({ reasoning_content: "private" }),
        streamChunk({}, "stop"),
        usageChunk(),
      ),
    ]);

    const events = await collect(
      transport.stream(requestFor({ ...hiRequest(), reasoning: "preserve" })),
    );

    expect(textOf(events)).toBe(INLINE_REASONING);
    expect(reasoningOf(events)).toBe("private");
  });

  it("streams tool-call deltas and assembles the final tool call", async () => {
    const { transport } = setup([
      sseResponse(
        streamChunk({
          role: "assistant",
          tool_calls: [
            {
              index: 0,
              id: "call_1",
              type: "function",
              function: { name: "get_weather", arguments: '{"city":' },
            },
          ],
        }),
        streamChunk({
          tool_calls: [{ index: 0, function: { arguments: '"Paris"}' } }],
        }),
        streamChunk({}, "tool_calls"),
        usageChunk(),
      ),
    ]);

    const events = await collect(transport.stream(requestFor(hiRequest())));

    const deltas = events.filter(
      (event): event is Extract<StreamEvent, { type: "tool-call-delta" }> =>
        event.type === "tool-call-delta",
    );
    expect(deltas.length).toBeGreaterThanOrEqual(2);
    expect(deltas[0]).toMatchObject({ index: 0, id: "call_1", name: "get_weather" });
    expect(deltas[1]?.argumentsDelta).toBe('"Paris"}');

    expect(toolCallsOf(events)).toEqual([
      { id: "call_1", name: "get_weather", arguments: '{"city":"Paris"}' },
    ]);

    const finishes = events.filter((event) => event.type === "finish");
    expect(finishes).toHaveLength(1);
    expect(finishes[0]).toMatchObject({ type: "finish", reason: "tool_calls" });
  });

  it("forwards the caller abort signal and rejects with an aborted PelenError", async () => {
    const { transport, recording } = setup([{ pending: true }]);
    const controller = new AbortController();

    const pending = caught(transport.complete(requestFor(hiRequest(), { signal: controller.signal })));

    await recording.waitForRequests(1);
    controller.abort();

    expectPelenError(await pending, "aborted");
    expect(requestAt(recording.requests, 0).signal?.aborted).toBe(true);
  });

  it("rejects a truncated stream that closes without a finish_reason chunk", async () => {
    const { transport, recording } = setup([
      { sse: [sseData(streamChunk({ role: "assistant", content: "partial" }))] },
    ]);

    const { collected, error } = await drain(transport.stream(requestFor(hiRequest())));

    expectPelenError(error, "invalid_output", { route });
    expect(collected.some((event) => event.type === "finish")).toBe(false);
    expect(textOf(collected)).toBe("partial");
    expect(recording.requests).toHaveLength(1);
  });

  it("rejects an empty stream without emitting start or finish", async () => {
    const { transport, recording } = setup([{ sse: [sseData("[DONE]")] }]);

    const { collected, error } = await drain(transport.stream(requestFor(hiRequest())));

    expect(collected).toEqual([]);
    expectPelenError(error, "invalid_output", { route });
    expect(recording.requests).toHaveLength(1);
  });

  it("defers start until the first non-error chunk arrives", async () => {
    const errorChunkSetup = setup([
      {
        sse: [
          `event: error\ndata: ${JSON.stringify({ error: { message: "overloaded", type: "server_error" } })}\n\n`,
        ],
      },
    ]);

    const { collected, error } = await drain(errorChunkSetup.transport.stream(requestFor(hiRequest())));

    expect(collected).toEqual([]);
    expect(error).toBeInstanceOf(PelenError);
    expect((error as PelenError).route).toEqual(route);
  });
});

describe("OpenAIChatTransport catalog and health", () => {
  it("lists models through GET /v1/models", async () => {
    const { transport, recording } = setup([
      {
        json: {
          object: "list",
          data: [
            { id: "gpt-4.1", object: "model", created: 1, owned_by: "openai" },
            { id: "gpt-6-luna", object: "model", created: 1, owned_by: "openai" },
          ],
        },
      },
    ]);

    const models = await transport.listModels({ signal: new AbortController().signal });

    expect(recording.requests).toHaveLength(1);
    const request = requestAt(recording.requests, 0);
    expect(request.method).toBe("GET");
    expect(pathOf(request)).toBe("/v1/models");
    expect(models.map((model: ModelDefinition) => model.id)).toEqual(["gpt-4.1", "gpt-6-luna"]);
  });

  it("probes readiness through GET /v1/models without generating", async () => {
    const { transport, recording } = setup([
      {
        json: {
          object: "list",
          data: [{ id: "gpt-4.1", object: "model", created: 1, owned_by: "openai" }],
        },
      },
    ]);

    const health = await transport.probe({ signal: new AbortController().signal });

    expect(health).toBe("ready");
    expect(recording.requests).toHaveLength(1);
    expect(pathOf(requestAt(recording.requests, 0))).toBe("/v1/models");
  });

  it("reports unreachable when the probe fails", async () => {
    const { transport, recording } = setup([
      httpError(503, { message: "unavailable", type: "server_error" }),
    ]);

    const health = await transport.probe({ signal: new AbortController().signal });

    expect(health).toBe("unreachable");
    expect(recording.requests).toHaveLength(1);
  });
});

describe("OpenAIChatTransport retry policy", () => {
  it("makes exactly one request for HTTP 429 and preserves retryAfterMs", async () => {
    const { transport, recording } = setup([
      httpError(429, { message: "slow down", type: "rate_limit_error" }, { "retry-after": "2" }),
    ]);

    expectPelenError(await caught(transport.complete(requestFor(hiRequest()))), "rate_limited", {
      retryAfterMs: 2_000,
    });
    expect(recording.requests).toHaveLength(1);
  });

  it("makes exactly one request for HTTP 503 and preserves retryAfterMs", async () => {
    const { transport, recording } = setup([
      httpError(503, { message: "unavailable", type: "server_error" }, { "retry-after": "5" }),
    ]);

    expectPelenError(
      await caught(transport.complete(requestFor(hiRequest()))),
      "provider_unavailable",
      { retryAfterMs: 5_000 },
    );
    expect(recording.requests).toHaveLength(1);
  });

  it("classifies invalid_value on prompt_cache_key as invalid_request without retrying", async () => {
    const { transport, recording } = setup([
      httpError(400, {
        message: "Invalid prompt_cache_key",
        type: "invalid_request_error",
        param: "prompt_cache_key",
        code: "invalid_value",
      }),
    ]);

    expectPelenError(
      await caught(transport.complete(requestFor({ ...hiRequest(), promptCacheKey: "bad-key" }))),
      "invalid_request",
    );
    expect(recording.requests).toHaveLength(1);
  });

  it("classifies invalid_request_error on response_format without unsupported code as invalid_request", async () => {
    const { transport, recording } = setup([
      httpError(400, {
        message: "Invalid schema in response_format",
        type: "invalid_request_error",
        param: "response_format",
      }),
    ]);

    expectPelenError(
      await caught(
        transport.complete(requestFor({ ...hiRequest(), responseFormat: { type: "json_object" } })),
      ),
      "invalid_request",
    );
    expect(recording.requests).toHaveLength(1);
  });

  it("classifies malformed JSON completion responses as internal rather than provider_unavailable", async () => {
    const { transport, recording } = setup([
      { status: 200, headers: { "content-type": "application/json" }, text: "{not-json" },
    ]);

    expectPelenError(await caught(transport.complete(requestFor(hiRequest()))), "internal", {
      notCode: "provider_unavailable",
      route,
    });
    expect(recording.requests).toHaveLength(1);
  });

  it("classifies malformed SSE JSON and unexpected stream errors as internal rather than provider_unavailable", async () => {
    const malformedSse = setup([{ sse: ["data: {not-json\n\n"] }]);
    expectPelenError(
      await caught(collect(malformedSse.transport.stream(requestFor(hiRequest())))),
      "internal",
      { notCode: "provider_unavailable", route },
    );

    const malformedChunk = setup([
      sseResponse({
        id: "chatcmpl-stream",
        object: "chat.completion.chunk",
        created: 1,
        model: "gpt-4.1",
        choices: null,
      }),
    ]);
    expectPelenError(
      await caught(collect(malformedChunk.transport.stream(requestFor(hiRequest())))),
      "internal",
      { notCode: "provider_unavailable", route },
    );
  });

  it("classifies confirmed network errors and mid-stream socket disconnects as provider_unavailable", async () => {
    const { transport } = setup([{ networkError: "fetch failed" }]);
    expectPelenError(await caught(transport.complete(requestFor(hiRequest()))), "provider_unavailable");

    const streamDisconnectTransport = new OpenAIChatTransport({
      apiKey: API_KEY,
      baseURL: BASE_URL,
      fetch: async () =>
        new Response(
          new ReadableStream<Uint8Array>({
            start(controller) {
              const cause = errorWithCode("socket hang up", "ECONNRESET");
              controller.error(new TypeError("terminated", { cause }));
            },
          }),
          { status: 200, headers: { "content-type": "text/event-stream" } },
        ),
    });

    expectPelenError(
      await caught(collect(streamDisconnectTransport.stream(requestFor(hiRequest())))),
      "provider_unavailable",
      { route },
    );
  });

  it("classifies UND_ERR_INVALID_ARG thrown by fetch as internal rather than provider_unavailable", async () => {
    const direct = throwingTransport(() => {
      throw errorWithCode("invalid argument", "UND_ERR_INVALID_ARG");
    });
    expectPelenError(await caught(direct.complete(requestFor(hiRequest()))), "internal", {
      notCode: "provider_unavailable",
      route,
    });

    const wrapped = throwingTransport(() => {
      throw new TypeError("fetch failed", {
        cause: errorWithCode("invalid argument", "UND_ERR_INVALID_ARG"),
      });
    });
    expectPelenError(await caught(wrapped.complete(requestFor(hiRequest()))), "internal", {
      notCode: "provider_unavailable",
      route,
    });

    const socket = throwingTransport(() => {
      throw new TypeError("fetch failed", {
        cause: errorWithCode("other side closed", "UND_ERR_SOCKET"),
      });
    });
    expectPelenError(
      await caught(socket.complete(requestFor(hiRequest()))),
      "provider_unavailable",
      { route },
    );
  });

  it("does not classify UND_ERR_RESPONSE_STATUS_CODE as provider_unavailable", async () => {
    const direct = throwingTransport(() => {
      throw errorWithCode("response status code error", "UND_ERR_RESPONSE_STATUS_CODE");
    });
    expectPelenError(await caught(direct.complete(requestFor(hiRequest()))), "internal", {
      notCode: "provider_unavailable",
      route,
    });

    const wrapped = throwingTransport(() => {
      throw new TypeError("fetch failed", {
        cause: errorWithCode("response status code error", "UND_ERR_RESPONSE_STATUS_CODE"),
      });
    });
    expectPelenError(await caught(wrapped.complete(requestFor(hiRequest()))), "internal", {
      notCode: "provider_unavailable",
      route,
    });
  });

  it("classifies non-network custom fetch errors as internal and propagates PelenError causes", async () => {
    const ssrf = throwingTransport(() => {
      throw new Error("SSRF blocked");
    });
    expectPelenError(await caught(ssrf.complete(requestFor(hiRequest()))), "internal", {
      notCode: "provider_unavailable",
      route,
    });

    const thrownPolicyError = new PelenError("policy");
    const policy = throwingTransport(() => {
      throw thrownPolicyError;
    });
    const policyError = await caught(policy.complete(requestFor(hiRequest())));
    expect(policyError).toBe(thrownPolicyError);
    expectPelenError(policyError, "policy");
  });
});

describe("OpenAIChatTransport edge cases and abort paths", () => {
  it("normalizes Headers instances, tuple headers, models metadata, system/assistant/tool parts, and text responseFormat", async () => {
    const recording = createRecordingFetch([
      chatCompletion({ content: "done", reasoning: "internal steps" }, "length"),
      chatCompletion({ content: "" }, "content_filter", "chatcmpl-filter"),
      chatCompletion({ content: "mystery" }, "unexpected_reason", "chatcmpl-unknown"),
    ]);

    const transportWithHeaders = new OpenAIChatTransport({
      apiKey: API_KEY,
      baseURL: BASE_URL,
      headers: new Headers({ "x-custom-h": "from-headers", authorization: "Bearer blocked" }),
      models: [{ id: "gpt-4.1", name: "GPT 4.1", capabilities: { temperature: true } }],
      fetch: recording.fetch,
    });

    const first = await transportWithHeaders.complete(
      requestFor({
        messages: [
          { role: "system", content: [{ type: "text", text: "System part" }] },
          { role: "user", content: "Hi" },
          { role: "assistant", content: "Ack" },
          { role: "assistant", content: [{ type: "text", text: "Part ack" }] },
          { role: "tool", toolCallId: "tc-1", content: [{ type: "text", text: "tool out" }] },
        ],
        responseFormat: { type: "text" },
        reasoning: "preserve",
      }),
    );

    expect(first.finishReason).toBe("length");
    expect(first.reasoning).toBe("internal steps");
    expect(first.text).toBe("done");
    expect(requestAt(recording.requests, 0).headers["x-custom-h"]).toBe("from-headers");
    expect(requestAt(recording.requests, 0).headers.authorization).toBe(`Bearer ${API_KEY}`);

    const transportWithTuples = new OpenAIChatTransport({
      apiKey: API_KEY,
      baseURL: BASE_URL,
      headers: [
        ["x-tuple-hdr", "tuple-val"],
        ["x-api-key", "blocked"],
      ],
      fetch: recording.fetch,
    });

    const second = await transportWithTuples.complete(
      requestFor({ messages: [{ role: "system", content: "sys" }, { role: "user", content: "hi" }] }),
    );
    expect(second.finishReason).toBe("content_filter");
    expect(requestAt(recording.requests, 1).headers["x-tuple-hdr"]).toBe("tuple-val");

    const third = await transportWithTuples.complete(requestFor(hiRequest()));
    expect(third.finishReason).toBe("unknown");
    recording.assertExhausted();
  });

  it("rejects non-text parts in system messages and empty choices in completion responses", async () => {
    const { transport } = setup([
      {
        json: {
          id: "chatcmpl-empty",
          object: "chat.completion",
          created: 1,
          model: "gpt-4.1",
          choices: [],
        },
      },
    ]);

    expectPelenError(
      await caught(
        transport.complete(
          requestFor({
            messages: [
              {
                role: "system",
                content: [{ type: "image", source: { type: "url", url: "https://example.test/a.png" } }],
              },
            ],
          }),
        ),
      ),
      "invalid_request",
    );

    expectPelenError(await caught(transport.complete(requestFor(hiRequest()))), "invalid_output");
  });

  it("handles pre-aborted signals across complete, stream, and listModels, and aborts stream on early break", async () => {
    const aborted = new AbortController();
    aborted.abort();
    const { transport, recording } = setup([]);

    expect((await caught(transport.complete(requestFor(hiRequest(), { signal: aborted.signal }))) as PelenError).code).toBe("aborted");
    expect((await caught(collect(transport.stream(requestFor(hiRequest(), { signal: aborted.signal })))) as PelenError).code).toBe("aborted");
    expect((await caught(transport.listModels({ signal: aborted.signal })) as PelenError).code).toBe("aborted");
    expect(recording.requests).toHaveLength(0);

    // Early break during streaming triggers sdkStream.controller.abort()
    const streamSetup = setup([
      sseResponse(
        streamChunk({ reasoning_content: "thinking..." }, null, "c1"),
        streamChunk({ content: "answer" }, null, "c2"),
        streamChunk(
          { tool_calls: [{ index: 0, id: "t1", function: { name: "fn", arguments: "{}" } }] },
          "tool_calls",
          "c3",
        ),
      ),
    ]);

    const received: StreamEvent[] = [];
    for await (const event of streamSetup.transport.stream(requestFor(hiRequest()))) {
      received.push(event);
      if (event.type === "text-delta") {
        break;
      }
    }
    expect(received.some((e) => e.type === "reasoning-activity" && e.active === false)).toBe(true);
  });

  it("does not abort the upstream request signal when the consumer stops immediately on finish", async () => {
    const { transport, recording } = setup([
      sseResponse(streamChunk({ content: "hello" }), streamChunk({}, "stop"), usageChunk()),
    ]);

    const stream = transport.stream(requestFor(hiRequest()));
    const iterator = stream[Symbol.asyncIterator]();
    const received: StreamEvent[] = [];
    while (true) {
      const next = await iterator.next();
      if (next.done) {
        break;
      }
      received.push(next.value);
      if (next.value.type === "finish") {
        await iterator.return?.();
        break;
      }
    }

    expect(received.at(-1)).toMatchObject({ type: "finish", reason: "stop" });
    expect(recording.requests).toHaveLength(1);
    expect(requestAt(recording.requests, 0).signal?.aborted).toBe(false);
    recording.assertExhausted();
  });

  it("retries stream without prompt_cache_key on unsupported_parameter and maps listModels errors", async () => {
    const { transport, recording } = setup([
      httpError(400, {
        code: "unsupported_parameter",
        param: "prompt_cache_key",
        message: "unsupported",
      }),
      sseResponse(streamChunk({ content: "retried ok" }, "stop", "c1")),
      // listModels with empty id filtered out
      { json: { object: "list", data: [{ id: "" }, { id: "gpt-4.1", object: "model" }] } },
      // listModels HTTP failure
      httpError(500, { message: "boom", type: "server_error" }),
    ]);

    const events = await collect(
      transport.stream(requestFor({ ...hiRequest(), promptCacheKey: "cache-k" })),
    );
    expect(events.some((e) => e.type === "text-delta" && e.text === "retried ok")).toBe(true);
    expect(recording.requests).toHaveLength(2);
    expect(bodyOf(requestAt(recording.requests, 0)).prompt_cache_key).toBe("cache-k");
    expect(bodyOf(requestAt(recording.requests, 1)).prompt_cache_key).toBeUndefined();

    const models = await transport.listModels({ signal: new AbortController().signal });
    expect(models.map((m) => m.id)).toEqual(["gpt-4.1"]);

    expect((await caught(transport.listModels({ signal: new AbortController().signal })) as PelenError).code).toBe("provider_unavailable");
    recording.assertExhausted();
  });
});

describe("OpenCode Go MissingSessionID exact diagnostic at the Chat transport", () => {
  const cacheRejection = {
    type: "invalid_request_error",
    param: "prompt_cache_key",
    code: "unsupported_parameter",
    message: "Unsupported parameter: prompt_cache_key",
  };

  const goSetup = (
    responses: readonly SyntheticResponse[],
    providerKind: "opencode-go" | "openai-compatible" = "opencode-go",
  ) => setup(responses, { providerKind });

  const goRequest = (promptCacheKey?: string): TransportRequest =>
    requestFor(
      { ...hiRequest(), ...(promptCacheKey !== undefined ? { promptCacheKey } : {}) },
      { route: goRoute },
    );

  async function completeError(
    transport: OpenAIChatTransport,
    request: TransportRequest,
  ): Promise<PelenError> {
    const error = await caught(transport.complete(request));
    expect(error).toBeInstanceOf(PelenError);
    return error as PelenError;
  }

  async function streamError(
    transport: OpenAIChatTransport,
    request: TransportRequest,
  ): Promise<PelenError> {
    const error = await caught(collect(transport.stream(request)));
    expect(error).toBeInstanceOf(PelenError);
    return error as PelenError;
  }

  it("keeps the exact top-level/one-level semantics: an identifier two levels deep in an HTTP 400 stays generic", async () => {
    for (const key of ["type", "code"] as const) {
      const body = { error: { error: { [key]: "MissingSessionID" } } };
      const complete = goSetup([{ status: 400, json: body }]);
      expect(await completeError(complete.transport, goRequest())).toMatchObject({
        code: "invalid_request",
        status: 400,
      });
      const stream = goSetup([{ status: 400, json: body }]);
      expect(await streamError(stream.transport, goRequest())).toMatchObject({
        code: "invalid_request",
        status: 400,
      });
    }
    // Positive controls at the top level and one level deep.
    for (const body of [{ type: "MissingSessionID" }, { error: { code: "MissingSessionID" } }]) {
      const { transport } = goSetup([{ status: 400, json: body }]);
      expect(await completeError(transport, goRequest())).toMatchObject({
        code: "configuration",
        status: 400,
      });
    }
  });

  it("keeps an identifier two levels deep in a Chat SSE error event generic", async () => {
    for (const frame of [
      sseData({ error: { error: { type: "MissingSessionID" } } }),
      `event: error\n${sseData({ error: { error: { code: "MissingSessionID" } } })}`,
    ]) {
      const { transport } = goSetup([{ sse: [frame] }]);
      expect((await streamError(transport, goRequest())).code).toBe("internal");
    }
    const { transport } = goSetup([{ sse: [sseData({ error: { type: "MissingSessionID" } })] }]);
    expect((await streamError(transport, goRequest())).code).toBe("configuration");
  });

  it("parses SSE payloads with escaped property names before deciding whether the SDK throws", async () => {
    // `\u0065rror` decodes to `error`, so the SDK throws on this first event.
    const escapedFirst = 'data: {"\\u0065rror":{"type":"overloaded","message":"x"}}\n\n';
    const outerEnvelope = sseData({ type: "MissingSessionID", error: { message: "x" } });
    const later = goSetup([{ sse: [escapedFirst, outerEnvelope] }]);
    expect((await streamError(later.transport, goRequest())).code).toBe("internal");

    const escapedEnvelope = 'data: {"type":"MissingSessionID","\\u0065rror":{"message":"x"}}\n\n';
    const exact = goSetup([{ sse: [escapedEnvelope] }]);
    expect((await streamError(exact.transport, goRequest())).code).toBe("configuration");
  });

  it("matches the SDK's per-line BOM normalization before considering later SSE errors", async () => {
    const laterEnvelope = sseData({ type: "MissingSessionID", error: { message: "x" } });
    for (const first of [
      "\uFEFF" + sseData({ error: { type: "overloaded", message: "x" } }),
      "\uFEFFevent: error\n" + sseData({ type: "overloaded", message: "x" }),
    ]) {
      const { transport } = goSetup([{ sse: [": prelude\n" + first + laterEnvelope] }]);
      expect((await streamError(transport, goRequest())).code).toBe("internal");
    }
    const exact = goSetup([{ sse: [": prelude\n\uFEFF" + laterEnvelope] }]);
    expect((await streamError(exact.transport, goRequest())).code).toBe("configuration");
    const doubleBom = goSetup([
      {
        sse: [
          "\uFEFF\uFEFF" + sseData({ error: { type: "overloaded", message: "x" } }) + laterEnvelope,
        ],
      },
    ]);
    expect((await streamError(doubleBom.transport, goRequest())).code).toBe("configuration");
    const httpBom = goSetup([
      {
        status: 400,
        text: "\uFEFF" + JSON.stringify({ type: "MissingSessionID", error: { message: "x" } }),
        headers: { "content-type": "application/json" },
      },
    ]);
    expect(await completeError(httpBom.transport, goRequest())).toMatchObject({
      code: "configuration",
      status: 400,
    });
  });

  it("reports the exact diagnostic before the prompt-cache compatibility retry (complete and stream)", async () => {
    const body = { type: "MissingSessionID", error: cacheRejection };
    const complete = goSetup([{ status: 400, json: body }]);
    expect(await completeError(complete.transport, goRequest("cache-abc"))).toMatchObject({
      code: "configuration",
      status: 400,
    });
    expect(complete.recording.requests).toHaveLength(1);

    const stream = goSetup([{ status: 400, json: body }]);
    expect(await streamError(stream.transport, goRequest("cache-abc"))).toMatchObject({
      code: "configuration",
      status: 400,
    });
    expect(stream.recording.requests).toHaveLength(1);
  });

  it("keeps the generic prompt-cache compatibility retry for Go without the identifier and for other kinds", async () => {
    const plain = goSetup([httpError(400, cacheRejection), completionResponse()]);
    expect((await plain.transport.complete(goRequest("cache-abc"))).text).toBe("Hello");
    expect(plain.recording.requests).toHaveLength(2);
    expect(bodyOf(requestAt(plain.recording.requests, 1)).prompt_cache_key).toBeUndefined();

    const twoDeep = goSetup([
      httpError(400, { ...cacheRejection, error: { type: "MissingSessionID" } }),
      completionResponse(),
    ]);
    expect((await twoDeep.transport.complete(goRequest("cache-abc"))).text).toBe("Hello");
    expect(twoDeep.recording.requests).toHaveLength(2);

    const otherKind = goSetup(
      [
        { status: 400, json: { type: "MissingSessionID", error: cacheRejection } },
        sseResponse(streamChunk({ content: "ok" }, "stop")),
      ],
      "openai-compatible",
    );
    expect(textOf(await collect(otherKind.transport.stream(goRequest("cache-abc"))))).toBe("ok");
    expect(otherKind.recording.requests).toHaveLength(2);

    const goStream = goSetup([
      httpError(400, cacheRejection),
      sseResponse(streamChunk({ content: "ok" }, "stop")),
    ]);
    expect(textOf(await collect(goStream.transport.stream(goRequest("cache-abc"))))).toBe("ok");
    expect(goStream.recording.requests).toHaveLength(2);
  });
});

describe("OpenAIChatTransport prompt caching, retention, and memoization", () => {
  const okStream = (): SyntheticResponse =>
    sseResponse(streamChunk({ role: "assistant", content: "Hello" }, "stop"), usageChunk());

  const keyParamReject = (): SyntheticResponse =>
    httpError(400, {
      message: "Unsupported parameter: prompt_cache_key",
      type: "invalid_request_error",
      param: "prompt_cache_key",
      code: "unsupported_parameter",
    });

  const keyMessageReject = (): SyntheticResponse =>
    httpError(400, {
      message: "Unsupported field prompt_cache_key for this model",
      type: "invalid_request_error",
    });

  const retentionParamReject = (): SyntheticResponse =>
    httpError(400, {
      message: "Unsupported parameter: prompt_cache_retention",
      type: "invalid_request_error",
      param: "prompt_cache_retention",
      code: "unsupported_parameter",
    });

  const retentionMessageReject = (): SyntheticResponse =>
    httpError(400, {
      message: "Unknown parameter: 'prompt_cache_retention' is not supported",
      type: "invalid_request_error",
    });

  const bothMessageReject = (): SyntheticResponse =>
    httpError(400, {
      message: "Unsupported parameters: prompt_cache_key and prompt_cache_retention",
      type: "invalid_request_error",
    });

  async function runText(
    mode: "complete" | "stream",
    transport: OpenAIChatTransport,
    req: CompletionRequest,
    options?: { route?: Route },
  ): Promise<string> {
    if (mode === "complete") {
      return (await transport.complete(requestFor(req, options))).text;
    }
    return textOf(await collect(transport.stream(requestFor(req, options))));
  }

  async function runError(
    mode: "complete" | "stream",
    transport: OpenAIChatTransport,
    req: CompletionRequest,
    options?: { route?: Route },
  ): Promise<unknown> {
    if (mode === "complete") {
      return caught(transport.complete(requestFor(req, options)));
    }
    return caught(collect(transport.stream(requestFor(req, options))));
  }

  function expectCacheMemo(
    recording: RecordingFetch,
    expectations: readonly { key?: string; retention?: string }[],
  ): void {
    expect(recording.requests).toHaveLength(expectations.length);
    for (let i = 0; i < expectations.length; i += 1) {
      const body = bodyOf(requestAt(recording.requests, i));
      const expected = expectations[i]!;
      if (expected.key === undefined) {
        expect(body.prompt_cache_key).toBeUndefined();
      } else {
        expect(body.prompt_cache_key).toBe(expected.key);
      }
      if (expected.retention === undefined) {
        expect(body.prompt_cache_retention).toBeUndefined();
      } else {
        expect(body.prompt_cache_retention).toBe(expected.retention);
      }
    }
  }

  it("forwards prompt_cache_key and omits prompt_cache_retention under default retention (complete and stream)", async () => {
    const { transport, recording } = setup([completionResponse(), okStream()]);

    await transport.complete(requestFor({ ...hiRequest(), promptCacheKey: "cache-default" }));
    await collect(
      transport.stream(
        requestFor({
          ...hiRequest(),
          promptCache: { mode: "auto", key: "cache-default", retention: "default" },
        }),
      ),
    );

    expectCacheMemo(recording, [{ key: "cache-default" }, { key: "cache-default" }]);
    recording.assertExhausted();
  });

  it("sends prompt_cache_retention '24h' for extended retention in both complete and stream", async () => {
    const { transport, recording } = setup([completionResponse(), okStream()]);

    await transport.complete(
      requestFor({ ...hiRequest(), promptCache: { mode: "auto", retention: "extended" } }),
    );
    await collect(
      transport.stream(
        requestFor({
          ...hiRequest(),
          promptCacheKey: "cache-ext",
          promptCache: { mode: "auto", retention: "extended" },
        }),
      ),
    );

    expectCacheMemo(recording, [
      { retention: "24h" },
      { key: "cache-ext", retention: "24h" },
    ]);
    recording.assertExhausted();
  });

  it("suppresses both prompt_cache_key and prompt_cache_retention for promptCache false, mode off, and capabilities.promptCache false", async () => {
    const noCacheRoute: Route = { provider: "openai", model: "no-cache-model" };
    const { transport, recording } = setup(
      [
        completionResponse(),
        okStream(),
        completionResponse(),
        okStream(),
        completionResponse(),
        okStream(),
      ],
      { models: [{ id: "no-cache-model", capabilities: { promptCache: false } }] },
    );

    const variants: readonly [CompletionRequest, { route?: Route }?][] = [
      [{ ...hiRequest(), promptCacheKey: "cache-1", promptCache: false }],
      [
        {
          ...hiRequest(),
          promptCacheKey: "cache-2",
          promptCache: { mode: "off", key: "cache-2", retention: "extended" },
        },
      ],
      [
        {
          ...hiRequest(),
          promptCacheKey: "cache-3",
          promptCache: { mode: "auto", key: "cache-3", retention: "extended" },
        },
        { route: noCacheRoute },
      ],
    ];

    for (const [req, options] of variants) {
      await runText("complete", transport, req, options);
      await runText("stream", transport, req, options);
    }

    expectCacheMemo(recording, [{}, {}, {}, {}, {}, {}]);
    recording.assertExhausted();
  });

  it("suppresses prompt_cache_key when capabilities.promptCacheKey is false while keeping prompt_cache_retention", async () => {
    const { transport, recording } = setup([completionResponse(), okStream()], {
      models: [{ id: "gpt-4.1", capabilities: { promptCacheKey: false } }],
    });
    const req: CompletionRequest = {
      ...hiRequest(),
      promptCacheKey: "cache-suppressed",
      promptCache: { mode: "auto", retention: "extended" },
    };

    await runText("complete", transport, req);
    await runText("stream", transport, req);

    expectCacheMemo(recording, [{ retention: "24h" }, { retention: "24h" }]);
    recording.assertExhausted();
  });

  it.each([
    { label: "error.param", rejectResponse: keyParamReject },
    { label: "error.message without param", rejectResponse: keyMessageReject },
  ] as const)(
    "retries and memoizes prompt_cache_key rejection via $label (complete and stream)",
    async ({ rejectResponse }) => {
      const req: CompletionRequest = { ...hiRequest(), promptCacheKey: "cache-key" };

      for (const [mode, ok] of [
        ["complete", completionResponse],
        ["stream", okStream],
      ] as const) {
        const { transport, recording } = setup([rejectResponse(), ok(), ok()]);
        expect(await runText(mode, transport, req)).toBe("Hello");
        expect(recording.requests).toHaveLength(2);
        expect(bodyOf(requestAt(recording.requests, 0)).prompt_cache_key).toBe("cache-key");
        expect(bodyOf(requestAt(recording.requests, 1)).prompt_cache_key).toBeUndefined();

        expect(await runText(mode, transport, req)).toBe("Hello");
        expect(recording.requests).toHaveLength(3);
        expect(bodyOf(requestAt(recording.requests, 2)).prompt_cache_key).toBeUndefined();
        recording.assertExhausted();
      }
    },
  );

  it.each([
    { label: "error.param", rejectResponse: retentionParamReject },
    { label: "error.message without param", rejectResponse: retentionMessageReject },
  ] as const)(
    "retries and memoizes prompt_cache_retention rejection via $label while preserving prompt_cache_key (complete and stream)",
    async ({ rejectResponse }) => {
      const req: CompletionRequest = {
        ...hiRequest(),
        promptCacheKey: "cache-key",
        promptCache: { mode: "auto", retention: "extended" },
      };

      for (const [mode, ok] of [
        ["complete", completionResponse],
        ["stream", okStream],
      ] as const) {
        const { transport, recording } = setup([rejectResponse(), ok(), ok()]);
        expect(await runText(mode, transport, req)).toBe("Hello");
        expect(recording.requests).toHaveLength(2);
        expect(bodyOf(requestAt(recording.requests, 0))).toMatchObject({
          prompt_cache_key: "cache-key",
          prompt_cache_retention: "24h",
        });
        expect(bodyOf(requestAt(recording.requests, 1)).prompt_cache_key).toBe("cache-key");
        expect(bodyOf(requestAt(recording.requests, 1)).prompt_cache_retention).toBeUndefined();

        expect(await runText(mode, transport, req)).toBe("Hello");
        expect(recording.requests).toHaveLength(3);
        expect(bodyOf(requestAt(recording.requests, 2)).prompt_cache_key).toBe("cache-key");
        expect(bodyOf(requestAt(recording.requests, 2)).prompt_cache_retention).toBeUndefined();
        recording.assertExhausted();
      }
    },
  );

  it("drops both prompt_cache_key and prompt_cache_retention in one retry on simultaneous rejection and memoizes both (complete and stream)", async () => {
    const req: CompletionRequest = {
      ...hiRequest(),
      promptCacheKey: "cache-key",
      promptCache: { mode: "auto", retention: "extended" },
    };

    const completeCase = setup([bothMessageReject(), completionResponse(), completionResponse()]);
    expect(await runText("complete", completeCase.transport, req)).toBe("Hello");
    expect(completeCase.recording.requests).toHaveLength(2);
    expect(bodyOf(requestAt(completeCase.recording.requests, 0))).toMatchObject({
      prompt_cache_key: "cache-key",
      prompt_cache_retention: "24h",
    });
    expect(bodyOf(requestAt(completeCase.recording.requests, 1)).prompt_cache_key).toBeUndefined();
    expect(bodyOf(requestAt(completeCase.recording.requests, 1)).prompt_cache_retention).toBeUndefined();

    expect(await runText("complete", completeCase.transport, req)).toBe("Hello");
    expect(completeCase.recording.requests).toHaveLength(3);
    expect(bodyOf(requestAt(completeCase.recording.requests, 2)).prompt_cache_key).toBeUndefined();
    expect(bodyOf(requestAt(completeCase.recording.requests, 2)).prompt_cache_retention).toBeUndefined();
    completeCase.recording.assertExhausted();

    const streamCase = setup([bothMessageReject(), okStream(), okStream()]);
    expect(await runText("stream", streamCase.transport, req)).toBe("Hello");
    expect(streamCase.recording.requests).toHaveLength(2);
    expect(bodyOf(requestAt(streamCase.recording.requests, 1)).prompt_cache_key).toBeUndefined();
    expect(bodyOf(requestAt(streamCase.recording.requests, 1)).prompt_cache_retention).toBeUndefined();

    expect(await runText("stream", streamCase.transport, req)).toBe("Hello");
    expect(streamCase.recording.requests).toHaveLength(3);
    expect(bodyOf(requestAt(streamCase.recording.requests, 2)).prompt_cache_key).toBeUndefined();
    expect(bodyOf(requestAt(streamCase.recording.requests, 2)).prompt_cache_retention).toBeUndefined();
    streamCase.recording.assertExhausted();
  });

  it("handles sequential rejection of prompt_cache_retention then prompt_cache_key in 3 requests and memoizes both (complete and stream)", async () => {
    const req: CompletionRequest = {
      ...hiRequest(),
      promptCacheKey: "cache-key",
      promptCache: { mode: "auto", retention: "extended" },
    };

    const completeCase = setup([
      retentionParamReject(),
      keyParamReject(),
      completionResponse(),
      completionResponse(),
    ]);
    expect(await runText("complete", completeCase.transport, req)).toBe("Hello");
    expect(completeCase.recording.requests).toHaveLength(3);
    expect(bodyOf(requestAt(completeCase.recording.requests, 0))).toMatchObject({
      prompt_cache_key: "cache-key",
      prompt_cache_retention: "24h",
    });
    expect(bodyOf(requestAt(completeCase.recording.requests, 1)).prompt_cache_key).toBe("cache-key");
    expect(bodyOf(requestAt(completeCase.recording.requests, 1)).prompt_cache_retention).toBeUndefined();
    expect(bodyOf(requestAt(completeCase.recording.requests, 2)).prompt_cache_key).toBeUndefined();
    expect(bodyOf(requestAt(completeCase.recording.requests, 2)).prompt_cache_retention).toBeUndefined();

    expect(await runText("complete", completeCase.transport, req)).toBe("Hello");
    expect(completeCase.recording.requests).toHaveLength(4);
    expect(bodyOf(requestAt(completeCase.recording.requests, 3)).prompt_cache_key).toBeUndefined();
    expect(bodyOf(requestAt(completeCase.recording.requests, 3)).prompt_cache_retention).toBeUndefined();
    completeCase.recording.assertExhausted();

    const streamCase = setup([retentionMessageReject(), keyMessageReject(), okStream(), okStream()]);
    expect(await runText("stream", streamCase.transport, req)).toBe("Hello");
    expect(streamCase.recording.requests).toHaveLength(3);
    expect(bodyOf(requestAt(streamCase.recording.requests, 1)).prompt_cache_key).toBe("cache-key");
    expect(bodyOf(requestAt(streamCase.recording.requests, 1)).prompt_cache_retention).toBeUndefined();
    expect(bodyOf(requestAt(streamCase.recording.requests, 2)).prompt_cache_key).toBeUndefined();
    expect(bodyOf(requestAt(streamCase.recording.requests, 2)).prompt_cache_retention).toBeUndefined();

    expect(await runText("stream", streamCase.transport, req)).toBe("Hello");
    expect(streamCase.recording.requests).toHaveLength(4);
    expect(bodyOf(requestAt(streamCase.recording.requests, 3)).prompt_cache_key).toBeUndefined();
    expect(bodyOf(requestAt(streamCase.recording.requests, 3)).prompt_cache_retention).toBeUndefined();
    streamCase.recording.assertExhausted();
  });

  it("fails immediately on non-cache HTTP 400 without mutating the cache memo (complete and stream)", async () => {
    const nonCache400 = httpError(400, {
      message: "messages cannot be empty",
      type: "invalid_request_error",
      param: "messages",
      code: "invalid_value",
    });
    const req: CompletionRequest = {
      ...hiRequest(),
      promptCacheKey: "cache-key",
      promptCache: { mode: "auto", retention: "extended" },
    };

    for (const [mode, ok] of [
      ["complete", completionResponse],
      ["stream", okStream],
    ] as const) {
      const { transport, recording } = setup([nonCache400, ok()]);
      expectPelenError(await runError(mode, transport, req), "invalid_request");
      expect(recording.requests).toHaveLength(1);

      await runText(mode, transport, req);
      expect(recording.requests).toHaveLength(2);
      expect(bodyOf(requestAt(recording.requests, 1))).toMatchObject({
        prompt_cache_key: "cache-key",
        prompt_cache_retention: "24h",
      });
      recording.assertExhausted();
    }
  });

  it("preserves OpenCode Go MissingSessionID precedence over prompt_cache_retention rejection without retry or memoization (complete and stream)", async () => {
    const missingSessionWithRetention: SyntheticResponse = {
      status: 400,
      json: {
        type: "MissingSessionID",
        error: {
          type: "invalid_request_error",
          param: "prompt_cache_retention",
          code: "unsupported_parameter",
          message: "Unsupported parameter: prompt_cache_retention",
        },
      },
    };
    const req: CompletionRequest = {
      ...hiRequest(),
      promptCacheKey: "cache-go",
      promptCache: { mode: "auto", retention: "extended" },
    };

    for (const [mode, ok] of [
      ["complete", completionResponse],
      ["stream", okStream],
    ] as const) {
      const { transport, recording } = setup([missingSessionWithRetention, ok()], {
        providerKind: "opencode-go",
      });
      const err = await runError(mode, transport, req, { route: goRoute });
      expect(err).toBeInstanceOf(PelenError);
      expect(err).toMatchObject({ code: "configuration", status: 400 });
      expect(recording.requests).toHaveLength(1);

      await runText(mode, transport, req, { route: goRoute });
      expect(recording.requests).toHaveLength(2);
      expect(bodyOf(requestAt(recording.requests, 1))).toMatchObject({
        prompt_cache_key: "cache-go",
        prompt_cache_retention: "24h",
      });
      recording.assertExhausted();
    }
  });

  it("evicts the oldest entry after 256 distinct models in FIFO order", async () => {
    const responses: SyntheticResponse[] = [];
    // model-0 through model-256 (257 distinct models): each rejects prompt_cache_key then succeeds
    for (let i = 0; i <= 256; i += 1) {
      responses.push(keyParamReject(), completionResponse());
    }
    // Follow-up calls: model-0 (evicted -> sends key), model-1 (still memoized -> omits key)
    responses.push(completionResponse(), completionResponse());

    const { transport, recording } = setup(responses);
    const req: CompletionRequest = { ...hiRequest(), promptCacheKey: "cache-fifo" };

    for (let i = 0; i <= 256; i += 1) {
      await transport.complete(requestFor(req, { route: { provider: "openai", model: `model-${i}` } }));
    }

    const beforeFollowUps = recording.requests.length;
    expect(beforeFollowUps).toBe(257 * 2);

    await transport.complete(requestFor(req, { route: { provider: "openai", model: "model-0" } }));
    expect(bodyOf(requestAt(recording.requests, beforeFollowUps)).prompt_cache_key).toBe("cache-fifo");

    await transport.complete(requestFor(req, { route: { provider: "openai", model: "model-1" } }));
    expect(bodyOf(requestAt(recording.requests, beforeFollowUps + 1)).prompt_cache_key).toBeUndefined();
    recording.assertExhausted();
  });
});

describe("OpenAIChatTransport lazy start and in-stream SSE error classification", () => {
  async function drainError(
    responses: readonly SyntheticResponse[],
    code: PelenError["code"],
    options: {
      providerKind?: OpenAIProviderKind;
      route?: Route;
      reasoning?: CompletionRequest["reasoning"];
      expectedEvents?: readonly StreamEvent[];
    } = {},
  ): Promise<void> {
    const { transport } = setup(responses, { providerKind: options.providerKind });
    const req: CompletionRequest = {
      ...hiRequest(),
      ...(options.reasoning !== undefined ? { reasoning: options.reasoning } : {}),
    };
    const { collected, error } = await drain(
      transport.stream(requestFor(req, { route: options.route })),
    );
    expect(collected).toEqual(options.expectedEvents ?? []);
    expectPelenError(error, code);
  }

  it("does not emit start on a role-only prelude chunk before an in-stream SSE error", async () => {
    await drainError(
      [
        {
          sse: [
            sseData(streamChunk({ role: "assistant" })),
            sseData({
              error: {
                type: "rate_limit_error",
                code: "rate_limit_exceeded",
                message: "slow down",
              },
            }),
          ],
        },
      ],
      "rate_limited",
    );
  });

  it("does not emit start on non-emitting prelude chunks (usage-only or buffered strip think prefix) before an in-stream error", async () => {
    await drainError(
      [
        {
          sse: [
            sseData(usageChunk()),
            sseData(streamChunk({ content: "<th" })),
            sseData({ error: { type: "server_error", message: "upstream boom" } }),
          ],
        },
      ],
      "provider_unavailable",
      { reasoning: "strip" },
    );
  });

  it("emits start and reasoning-activity when stripped reasoning_content precedes an in-stream error", async () => {
    await drainError(
      [
        {
          sse: [
            sseData(streamChunk({ reasoning_content: "hidden thinking" })),
            sseData({ error: { type: "server_error", message: "upstream boom" } }),
          ],
        },
      ],
      "provider_unavailable",
      {
        reasoning: "strip",
        expectedEvents: [
          { type: "start", route },
          { type: "reasoning-activity", active: true },
        ],
      },
    );
  });

  it("emits start then finish for an empty completion that carries finish_reason", async () => {
    const { transport } = setup([
      sseResponse(streamChunk({ role: "assistant" }), streamChunk({}, "stop")),
    ]);

    const emitted = await collect(transport.stream(requestFor(hiRequest())));

    expect(emitted).toEqual([
      { type: "start", route },
      { type: "finish", route, reason: "stop" },
    ]);
  });

  it("throws invalid_output without emitting start when truncated after only a role prelude", async () => {
    await drainError([sseResponse(streamChunk({ role: "assistant" }))], "invalid_output");
  });

  it("classifies OpenCode Go in-stream GoUsageLimitError as rate_limited", async () => {
    await drainError(
      [
        {
          sse: [
            sseData(streamChunk({ role: "assistant" })),
            sseData({ error: { name: "GoUsageLimitError", message: "quota reached" } }),
          ],
        },
      ],
      "rate_limited",
      { providerKind: "opencode-go", route: goRoute },
    );
  });

  it.each(["name", "type", "code"] as const)(
    "classifies OpenCode Go outer-envelope %s GoUsageLimitError SSE chunks as rate_limited without emitting start",
    async (field) => {
      await drainError(
        [
          {
            sse: [
              sseData(streamChunk({ role: "assistant" })),
              sseData({ [field]: "GoUsageLimitError", error: { message: "quota" } }),
            ],
          },
        ],
        "rate_limited",
        { providerKind: "opencode-go", route: goRoute },
      );
    },
  );

  it("keeps two-deep GoUsageLimitError SSE payloads on OpenCode Go as internal", async () => {
    for (const frame of [
      sseData({ error: { error: { name: "GoUsageLimitError" } } }),
      `event: error\n${sseData({ error: { error: { name: "GoUsageLimitError" } } })}`,
    ]) {
      await drainError([{ sse: [frame] }], "internal", {
        providerKind: "opencode-go",
        route: goRoute,
      });
    }
  });

  it("gives MissingSessionID precedence over GoUsageLimitError in the same OpenCode Go SSE error event", async () => {
    await drainError(
      [
        {
          sse: [
            sseData({
              type: "MissingSessionID",
              error: { name: "GoUsageLimitError", message: "missing session" },
            }),
          ],
        },
      ],
      "configuration",
      { providerKind: "opencode-go", route: goRoute },
    );
  });

  it.each(["openai", "openai-compatible"] as const)(
    "keeps outer-envelope GoUsageLimitError SSE chunks as internal for non-opencode-go providerKind %s",
    async (providerKind) => {
      await drainError(
        [{ sse: [sseData({ name: "GoUsageLimitError", error: { message: "quota" } })] }],
        "internal",
        { providerKind },
      );
    },
  );
});

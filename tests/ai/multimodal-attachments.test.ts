import { describe, expect, it } from "vitest";

import { isNonResponseFormatCapabilityError, PelenError } from "../../src/ai/errors.js";
import { createRouter, custom } from "../../src/ai/index.js";
import { AnthropicMessagesTransport } from "../../src/ai/transports/anthropic-messages.js";
import { GoogleGeminiTransport } from "../../src/ai/transports/google-gemini.js";
import { OpenAIChatTransport } from "../../src/ai/transports/openai-chat.js";
import type {
  CompletionRequest,
  ContentPart,
  ModelCapabilities,
  Route,
  StreamEvent,
  StructuredSchema,
  Transport,
  TransportRequest,
} from "../../src/ai/types.js";
import { createRecordingFetch, sseData } from "./helpers/fetch.js";
import type { RecordedRequest, RecordingFetch, SyntheticResponse } from "./helpers/fetch.js";

const API_KEY = "synthetic-key";
const OPENAI_BASE_URL = "https://provider.invalid/v1";
const ANTHROPIC_BASE_URL = "https://anthropic.invalid/v1";
const GEMINI_BASE_URL = "https://gemini.invalid/v1beta";

const openaiRoute: Route = { provider: "openai", model: "gpt-4.1" };
const anthropicRoute: Route = { provider: "anthropic", model: "claude-sonnet-5-5" };
const geminiRoute: Route = { provider: "gemini", model: "gemini-4-hydrogen" };

function openaiSetup(responses: readonly SyntheticResponse[]): {
  transport: OpenAIChatTransport;
  recording: RecordingFetch;
} {
  const recording = createRecordingFetch(responses);
  const transport = new OpenAIChatTransport({
    apiKey: API_KEY,
    baseURL: OPENAI_BASE_URL,
    fetch: recording.fetch,
  });
  return { transport, recording };
}

function anthropicSetup(responses: readonly SyntheticResponse[]): {
  transport: AnthropicMessagesTransport;
  recording: RecordingFetch;
} {
  const recording = createRecordingFetch(responses);
  const transport = new AnthropicMessagesTransport({
    apiKey: API_KEY,
    baseURL: ANTHROPIC_BASE_URL,
    fetch: recording.fetch,
  });
  return { transport, recording };
}

function geminiSetup(
  responses: readonly SyntheticResponse[],
  capabilities?: ModelCapabilities,
): {
  transport: GoogleGeminiTransport;
  recording: RecordingFetch;
} {
  const recording = createRecordingFetch(responses);
  const transport = new GoogleGeminiTransport({
    apiKey: API_KEY,
    baseURL: GEMINI_BASE_URL,
    fetch: recording.fetch,
    ...(capabilities !== undefined
      ? { models: [{ id: geminiRoute.model, capabilities }] }
      : {}),
  });
  return { transport, recording };
}

function geminiCompletionResponse(text = "Hello"): SyntheticResponse {
  return {
    json: {
      candidates: [
        {
          content: { role: "model", parts: [{ text }] },
          finishReason: "STOP",
        },
      ],
      usageMetadata: { promptTokenCount: 3, candidatesTokenCount: 2, totalTokenCount: 5 },
    },
  };
}

function requestFor(request: CompletionRequest, route: Route): TransportRequest {
  return {
    route,
    request,
    signal: new AbortController().signal,
    headers: {},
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

function messagesOf(body: Record<string, unknown>): readonly Record<string, unknown>[] {
  const messages = body.messages;
  if (!Array.isArray(messages)) {
    throw new Error("request body has no messages array");
  }
  return messages as readonly Record<string, unknown>[];
}

function userParts(recording: RecordingFetch, index = 0): readonly Record<string, unknown>[] {
  const message = messagesOf(bodyOf(requestAt(recording.requests, index)))[0];
  if (message === undefined) {
    throw new Error("request body has no user message");
  }
  const content = message.content;
  if (!Array.isArray(content)) {
    throw new Error(`user message content was not an array: ${String(content)}`);
  }
  return content as readonly Record<string, unknown>[];
}

function openaiCompletionResponse(text = "Hello"): SyntheticResponse {
  return {
    json: {
      id: "chatcmpl-test",
      object: "chat.completion",
      created: 1,
      model: "gpt-4.1",
      choices: [
        {
          index: 0,
          message: { role: "assistant", content: text },
          finish_reason: "stop",
        },
      ],
      usage: { prompt_tokens: 3, completion_tokens: 2, total_tokens: 5 },
    },
  };
}

function openaiStreamResponse(text = "Hello"): SyntheticResponse {
  return {
    sse: [
      sseData({
        id: "chatcmpl-stream",
        object: "chat.completion.chunk",
        created: 1,
        model: "gpt-4.1",
        choices: [{ index: 0, delta: { role: "assistant", content: text }, finish_reason: null }],
      }),
      sseData({
        id: "chatcmpl-stream",
        object: "chat.completion.chunk",
        created: 1,
        model: "gpt-4.1",
        choices: [{ index: 0, delta: {}, finish_reason: "stop" }],
      }),
      sseData("[DONE]"),
    ],
  };
}

async function collectStream(events: AsyncIterable<StreamEvent>): Promise<StreamEvent[]> {
  const collected: StreamEvent[] = [];
  for await (const event of events) {
    collected.push(event);
  }
  return collected;
}

function anthropicMessageResponse(): SyntheticResponse {
  return {
    json: {
      id: "msg_test",
      type: "message",
      role: "assistant",
      model: anthropicRoute.model,
      content: [{ type: "text", text: "Hello" }],
      stop_reason: "end_turn",
      usage: { input_tokens: 3, output_tokens: 2 },
    },
  };
}

function base64File(mediaType: string, data = "QUJD", filename?: string): ContentPart {
  return {
    type: "file",
    source: { type: "base64", data },
    mediaType,
    ...(filename !== undefined ? { filename } : {}),
  };
}

async function capture(promise: Promise<unknown>): Promise<unknown> {
  try {
    await promise;
  } catch (error) {
    return error;
  }

  throw new Error("expected the promise to reject");
}

describe("OpenAIChatTransport multimodal audio mapping", () => {
  it("maps base64 audio/wav to an input_audio part", async () => {
    const { transport, recording } = openaiSetup([openaiCompletionResponse()]);

    await transport.complete(
      requestFor(
        {
          messages: [
            { role: "user", content: [base64File("audio/wav", "UklGRg==")] },
          ],
        },
        openaiRoute,
      ),
    );

    expect(userParts(recording)).toEqual([
      { type: "input_audio", input_audio: { data: "UklGRg==", format: "wav" } },
    ]);
    recording.assertExhausted();
  });

  it("normalizes mixed case and surrounding whitespace in the audio MIME type", async () => {
    const { transport, recording } = openaiSetup([openaiCompletionResponse()]);

    await transport.complete(
      requestFor(
        {
          messages: [{ role: "user", content: [base64File(" Audio/WAV ", "UklGRg==")] }],
        },
        openaiRoute,
      ),
    );

    expect(userParts(recording)).toEqual([
      { type: "input_audio", input_audio: { data: "UklGRg==", format: "wav" } },
    ]);
    recording.assertExhausted();
  });

  it("maps base64 audio/mpeg to an mp3 input_audio part", async () => {
    const { transport, recording } = openaiSetup([openaiCompletionResponse()]);

    await transport.complete(
      requestFor(
        {
          messages: [{ role: "user", content: [base64File("audio/mpeg", "SUQz")] }],
        },
        openaiRoute,
      ),
    );

    expect(userParts(recording)).toEqual([
      { type: "input_audio", input_audio: { data: "SUQz", format: "mp3" } },
    ]);
    recording.assertExhausted();
  });

  it("preserves ordering and formats for mixed text, image, audio and PDF content", async () => {
    const { transport, recording } = openaiSetup([openaiCompletionResponse()]);
    const content: readonly ContentPart[] = [
      { type: "text", text: "summarize these" },
      { type: "image", source: { type: "url", url: "https://img.invalid/a.png" } },
      base64File("audio/wav", "UklGRg=="),
      base64File("application/pdf", "JVBERi0=", "doc.pdf"),
    ];

    await transport.complete(
      requestFor({ messages: [{ role: "user", content }] }, openaiRoute),
    );

    expect(userParts(recording)).toEqual([
      { type: "text", text: "summarize these" },
      { type: "image_url", image_url: { url: "https://img.invalid/a.png" } },
      { type: "input_audio", input_audio: { data: "UklGRg==", format: "wav" } },
      {
        type: "file",
        file: { file_data: "data:application/pdf;base64,JVBERi0=", filename: "doc.pdf" },
      },
    ]);
    recording.assertExhausted();
  });

  it("strips semicolon MIME parameters on audio/wav and audio/mpeg", async () => {
    const { transport, recording } = openaiSetup([
      openaiCompletionResponse(),
      openaiCompletionResponse(),
    ]);

    await transport.complete(
      requestFor(
        {
          messages: [
            { role: "user", content: [base64File("audio/wav; codecs=pcm", "UklGRg==")] },
          ],
        },
        openaiRoute,
      ),
    );
    await transport.complete(
      requestFor(
        {
          messages: [
            { role: "user", content: [base64File("audio/mpeg; rate=44100", "SUQz")] },
          ],
        },
        openaiRoute,
      ),
    );

    expect(userParts(recording, 0)).toEqual([
      { type: "input_audio", input_audio: { data: "UklGRg==", format: "wav" } },
    ]);
    expect(userParts(recording, 1)).toEqual([
      { type: "input_audio", input_audio: { data: "SUQz", format: "mp3" } },
    ]);
    recording.assertExhausted();
  });

  it("maps base64 audio/wav and audio/mpeg to input_audio parts in transport.stream()", async () => {
    const { transport, recording } = openaiSetup([
      openaiStreamResponse("wav ok"),
      openaiStreamResponse("mp3 ok"),
    ]);

    const wavEvents = await collectStream(
      transport.stream(
        requestFor(
          {
            messages: [{ role: "user", content: [base64File("audio/wav", "UklGRg==")] }],
          },
          openaiRoute,
        ),
      ),
    );
    const mp3Events = await collectStream(
      transport.stream(
        requestFor(
          {
            messages: [{ role: "user", content: [base64File("audio/mpeg", "SUQz")] }],
          },
          openaiRoute,
        ),
      ),
    );

    expect(userParts(recording, 0)).toEqual([
      { type: "input_audio", input_audio: { data: "UklGRg==", format: "wav" } },
    ]);
    expect(userParts(recording, 1)).toEqual([
      { type: "input_audio", input_audio: { data: "SUQz", format: "mp3" } },
    ]);
    expect(wavEvents.some((event) => event.type === "text-delta" && event.text === "wav ok")).toBe(
      true,
    );
    expect(mp3Events.some((event) => event.type === "text-delta" && event.text === "mp3 ok")).toBe(
      true,
    );
    recording.assertExhausted();
  });
});

describe("OpenAIChatTransport rejects unsupported audio and video before fetch", () => {
  const unsupported: readonly { readonly label: string; readonly part: ContentPart }[] = [
    { label: "audio/ogg", part: base64File("audio/ogg", "T2dnUw==") },
    { label: "audio/ogg with MIME parameter", part: base64File("audio/ogg; codecs=opus", "T2dnUw==") },
    { label: "audio/webm", part: base64File("audio/webm", "GkXfow==") },
    {
      label: "URL-only audio/wav",
      part: {
        type: "file",
        source: { type: "url", url: "https://files.invalid/sound.wav" },
        mediaType: "audio/wav",
      },
    },
    { label: "video/mp4", part: base64File("video/mp4", "AAAAIGZ0eXA=") },
    { label: "video/mp4 with MIME parameter", part: base64File("video/mp4; codecs=avc1", "AAAAIGZ0eXA=") },
    { label: "video/webm", part: base64File("video/webm", "GkXfo59C") },
  ];

  it.each(unsupported)(
    "rejects $label with unsupported_capability without calling fetch",
    async ({ part }) => {
      const { transport, recording } = openaiSetup([]);

      const error = await capture(
        transport.complete(
          requestFor({ messages: [{ role: "user", content: [part] }] }, openaiRoute),
        ),
      );

      expect(error).toBeInstanceOf(PelenError);
      expect((error as PelenError).code).toBe("unsupported_capability");
      expect((error as PelenError).route).toEqual(openaiRoute);
      expect(isNonResponseFormatCapabilityError(error)).toBe(true);
      expect(recording.requests).toHaveLength(0);
    },
  );

  it.each(unsupported)(
    "rejects $label in transport.stream() with unsupported_capability without calling fetch",
    async ({ part }) => {
      const { transport, recording } = openaiSetup([]);

      const error = await capture(
        collectStream(
          transport.stream(
            requestFor({ messages: [{ role: "user", content: [part] }] }, openaiRoute),
          ),
        ),
      );

      expect(error).toBeInstanceOf(PelenError);
      expect((error as PelenError).code).toBe("unsupported_capability");
      expect((error as PelenError).route).toEqual(openaiRoute);
      expect(isNonResponseFormatCapabilityError(error)).toBe(true);
      expect(recording.requests).toHaveLength(0);
    },
  );
});

describe("router fallback keeps multimodal content and structured format intact", () => {
  interface Answer {
    answer: number;
  }

  const answerSchema: StructuredSchema<Answer> = {
    name: "answer",
    jsonSchema: {
      type: "object",
      properties: { answer: { type: "number" } },
      required: ["answer"],
    },
    validate: (value) => value as Answer,
  };

  const rejections: readonly { readonly label: string; readonly part: ContentPart }[] = [
    { label: "video/mp4", part: base64File("video/mp4", "AAAAIGZ0eXA=") },
    { label: "audio/ogg", part: base64File("audio/ogg", "T2dnUw==") },
  ];

  it.each(rejections)(
    "does not downgrade the response format for $label and passes the unmodified parts to the fallback route",
    async ({ part }) => {
      const openai = openaiSetup([openaiCompletionResponse('{"answer":99}')]);
      const routeOneRequests: CompletionRequest[] = [];
      const routeOneTransport: Transport = {
        complete: (request) => {
          routeOneRequests.push(request.request);
          return openai.transport.complete(request);
        },
        stream: (request) => openai.transport.stream(request),
      };

      const routeTwoRequests: TransportRequest[] = [];
      const fallbackTransport: Transport = {
        async complete(request) {
          routeTwoRequests.push(request);
          return {
            route: request.route,
            text: '{"answer":7}',
            toolCalls: [],
            finishReason: "stop",
          };
        },
        stream() {
          throw new Error("unexpected stream request");
        },
      };

      const router = createRouter({
        providers: [
          custom({ id: "primary", defaultModel: "primary-default", transport: routeOneTransport }),
          custom({ id: "secondary", defaultModel: "secondary-default", transport: fallbackTransport }),
        ],
        policy: { fallbackOn: ["unsupported_capability"] },
      });

      const content: readonly ContentPart[] = [
        { type: "text", text: "describe the clip" },
        part,
      ];

      const result = await router.completeObject({
        messages: [{ role: "user", content }],
        schema: answerSchema,
      });

      expect(result.value).toEqual({ answer: 7 });
      expect(result.completion.route.provider).toBe("secondary");

      // Route 1 failed before fetch and was never retried with a downgraded mode.
      expect(openai.recording.requests).toHaveLength(0);
      expect(routeOneRequests.map((request) => request.responseFormat?.type)).toEqual([
        "json_schema",
      ]);

      // Route 2 receives the original structured mode and untouched multimodal parts.
      expect(routeTwoRequests).toHaveLength(1);
      const fallbackRequest = routeTwoRequests[0];
      if (fallbackRequest === undefined) {
        throw new Error("fallback route received no request");
      }
      expect(fallbackRequest.request.responseFormat).toMatchObject({ type: "json_schema" });
      expect(fallbackRequest.request.messages).toEqual([{ role: "user", content }]);
    },
  );
});

describe("AnthropicMessagesTransport multimodal attachments", () => {
  it("still serializes image and PDF attachments", async () => {
    const { transport, recording } = anthropicSetup([anthropicMessageResponse()]);
    const content: readonly ContentPart[] = [
      { type: "text", text: "look" },
      { type: "image", source: { type: "base64", data: "AAA" }, mediaType: "image/jpeg" },
      base64File("application/pdf", "JVBERi0=", "doc.pdf"),
    ];

    await transport.complete(
      requestFor({ messages: [{ role: "user", content }] }, anthropicRoute),
    );

    expect(userParts(recording)).toEqual([
      { type: "text", text: "look" },
      { type: "image", source: { type: "base64", media_type: "image/jpeg", data: "AAA" } },
      {
        type: "document",
        source: { type: "base64", media_type: "application/pdf", data: "JVBERi0=" },
        title: "doc.pdf",
      },
    ]);
    recording.assertExhausted();
  });

  const rejected: readonly { readonly label: string; readonly part: ContentPart }[] = [
    { label: "audio/wav", part: base64File("audio/wav", "UklGRg==") },
    { label: "audio/mpeg", part: base64File("audio/mpeg", "SUQz") },
    { label: "video/mp4", part: base64File("video/mp4", "AAAAIGZ0eXA=") },
  ];

  it.each(rejected)(
    "rejects $label with unsupported_capability without calling fetch",
    async ({ part }) => {
      const { transport, recording } = anthropicSetup([]);

      const error = await capture(
        transport.complete(
          requestFor({ messages: [{ role: "user", content: [part] }] }, anthropicRoute),
        ),
      );

      expect(error).toBeInstanceOf(PelenError);
      expect((error as PelenError).code).toBe("unsupported_capability");
      expect((error as PelenError).route).toEqual(anthropicRoute);
      expect(isNonResponseFormatCapabilityError(error)).toBe(true);
      expect(recording.requests).toHaveLength(0);
    },
  );

  it.each(rejected)(
    "rejects $label in transport.stream() with unsupported_capability without calling fetch",
    async ({ part }) => {
      const { transport, recording } = anthropicSetup([]);

      const error = await capture(
        collectStream(
          transport.stream(
            requestFor({ messages: [{ role: "user", content: [part] }] }, anthropicRoute),
          ),
        ),
      );

      expect(error).toBeInstanceOf(PelenError);
      expect((error as PelenError).code).toBe("unsupported_capability");
      expect((error as PelenError).route).toEqual(anthropicRoute);
      expect(isNonResponseFormatCapabilityError(error)).toBe(true);
      expect(recording.requests).toHaveLength(0);
    },
  );
});

describe("ModelCapabilities multimodal flags", () => {
  it("accepts audioInput and videoInput booleans", () => {
    // Compile-time assertion: these properties must exist on ModelCapabilities.
    const capabilities: ModelCapabilities = {
      images: true,
      files: true,
      audioInput: true,
      videoInput: false,
    };

    expect(capabilities.audioInput).toBe(true);
    expect(capabilities.videoInput).toBe(false);
  });

  it("preserves audioInput and videoInput in router.ladderSettings.listProviderModels() for declared and discovered models", async () => {
    const noopTransport: Transport = {
      complete() {
        throw new Error("unexpected complete");
      },
      stream() {
        throw new Error("unexpected stream");
      },
    };
    const liveTransport: Transport = {
      ...noopTransport,
      async listModels() {
        return [
          {
            id: "live-mm",
            name: "Live Multimodal",
            capabilities: { images: true, audioInput: true, videoInput: true },
          },
        ];
      },
    };

    const router = createRouter({
      providers: [
        custom({
          id: "declared",
          defaultModel: "declared-mm",
          models: [
            {
              id: "declared-mm",
              name: "Declared Multimodal",
              capabilities: { images: true, files: true, audioInput: true, videoInput: false },
            },
          ],
          transport: noopTransport,
        }),
        custom({
          id: "discovered",
          defaultModel: "live-mm",
          transport: liveTransport,
        }),
      ],
    });

    const { ladderSettings } = router;
    if (ladderSettings === undefined) {
      throw new Error("expected router.ladderSettings to be defined");
    }

    const declaredCatalog = await ladderSettings.listProviderModels("declared");
    expect(declaredCatalog.models).toEqual([
      expect.objectContaining({
        id: "declared-mm",
        provider: "declared",
        source: "catalog",
        capabilities: { images: true, files: true, audioInput: true, videoInput: false },
      }),
    ]);

    const discoveredCatalog = await ladderSettings.listProviderModels("discovered");
    expect(discoveredCatalog.models).toEqual([
      expect.objectContaining({
        id: "live-mm",
        provider: "discovered",
        source: "live",
        capabilities: { images: true, audioInput: true, videoInput: true },
      }),
    ]);

    const catalog = await router.listModels({ refresh: true });
    const declaredRouterModel = catalog.models.find(
      (model) => model.provider === "declared" && model.id === "declared-mm",
    );
    const discoveredRouterModel = catalog.models.find(
      (model) => model.provider === "discovered" && model.id === "live-mm",
    );
    expect(declaredRouterModel?.capabilities).toEqual(declaredCatalog.models[0]?.capabilities);
    expect(discoveredRouterModel?.capabilities).toEqual(discoveredCatalog.models[0]?.capabilities);
  });
});

describe("GoogleGeminiTransport audioInput and videoInput capability guards", () => {
  it("serializes base64 audio and video files when audioInput/videoInput are allowed or omitted", async () => {
    const { transport, recording } = geminiSetup([geminiCompletionResponse()]);
    const content: readonly ContentPart[] = [
      base64File("audio/mpeg", "SUQz"),
      base64File("video/mp4", "AAAAIGZ0eXA="),
    ];

    await transport.complete(
      requestFor({ messages: [{ role: "user", content }] }, geminiRoute),
    );

    const body = bodyOf(requestAt(recording.requests, 0));
    expect(body.contents).toEqual([
      {
        role: "user",
        parts: [
          { inlineData: { mimeType: "audio/mpeg", data: "SUQz" } },
          { inlineData: { mimeType: "video/mp4", data: "AAAAIGZ0eXA=" } },
        ],
      },
    ]);
    recording.assertExhausted();
  });

  const guardedCases: readonly {
    readonly label: string;
    readonly part: ContentPart;
    readonly capabilities: ModelCapabilities;
  }[] = [
    {
      label: "audio/wav when audioInput is false",
      part: base64File("audio/wav", "UklGRg=="),
      capabilities: { files: true, audioInput: false, videoInput: true },
    },
    {
      label: "mixed-case AUDIO/MPEG with MIME parameters when audioInput is false",
      part: base64File(" AUDIO/MPEG; rate=44100 ", "SUQz"),
      capabilities: { files: true, audioInput: false },
    },
    {
      label: "URL audio/ogg when audioInput is false",
      part: {
        type: "file",
        source: { type: "url", url: "https://files.invalid/clip.ogg" },
        mediaType: "audio/ogg",
      },
      capabilities: { audioInput: false },
    },
    {
      label: "video/mp4 when videoInput is false",
      part: base64File("video/mp4", "AAAAIGZ0eXA="),
      capabilities: { files: true, audioInput: true, videoInput: false },
    },
    {
      label: "mixed-case VIDEO/WEBM with MIME parameters when videoInput is false",
      part: base64File(" VIDEO/WEBM; codecs=vp9 ", "GkXfo59C"),
      capabilities: { files: true, videoInput: false },
    },
    {
      label: "URL video/mp4 when videoInput is false",
      part: {
        type: "file",
        source: { type: "url", url: "https://files.invalid/clip.mp4" },
        mediaType: "video/mp4",
      },
      capabilities: { videoInput: false },
    },
  ];

  it.each(guardedCases)(
    "rejects $label with marked unsupported_capability before fetch in complete()",
    async ({ part, capabilities }) => {
      const { transport, recording } = geminiSetup([], capabilities);

      const error = await capture(
        transport.complete(
          requestFor({ messages: [{ role: "user", content: [part] }] }, geminiRoute),
        ),
      );

      expect(error).toBeInstanceOf(PelenError);
      expect((error as PelenError).code).toBe("unsupported_capability");
      expect((error as PelenError).route).toEqual(geminiRoute);
      expect(isNonResponseFormatCapabilityError(error)).toBe(true);
      expect(recording.requests).toHaveLength(0);
    },
  );

  it.each(guardedCases)(
    "rejects $label with marked unsupported_capability before fetch in stream()",
    async ({ part, capabilities }) => {
      const { transport, recording } = geminiSetup([], capabilities);

      const error = await capture(
        collectStream(
          transport.stream(
            requestFor({ messages: [{ role: "user", content: [part] }] }, geminiRoute),
          ),
        ),
      );

      expect(error).toBeInstanceOf(PelenError);
      expect((error as PelenError).code).toBe("unsupported_capability");
      expect((error as PelenError).route).toEqual(geminiRoute);
      expect(isNonResponseFormatCapabilityError(error)).toBe(true);
      expect(recording.requests).toHaveLength(0);
    },
  );

  it("still allows PDFs and opposite media types when only one of audioInput/videoInput is false", async () => {
    const { transport, recording } = geminiSetup([geminiCompletionResponse()], {
      files: true,
      audioInput: false,
      videoInput: true,
    });

    await transport.complete(
      requestFor(
        {
          messages: [
            {
              role: "user",
              content: [
                base64File("application/pdf", "JVBERi0="),
                base64File("video/mp4", "AAAAIGZ0eXA="),
              ],
            },
          ],
        },
        geminiRoute,
      ),
    );

    const body = bodyOf(requestAt(recording.requests, 0));
    expect(body.contents).toEqual([
      {
        role: "user",
        parts: [
          { inlineData: { mimeType: "application/pdf", data: "JVBERi0=" } },
          { inlineData: { mimeType: "video/mp4", data: "AAAAIGZ0eXA=" } },
        ],
      },
    ]);
    recording.assertExhausted();
  });
});

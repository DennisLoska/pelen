import OpenAI, {
  APIConnectionError,
  APIConnectionTimeoutError,
  APIError,
  APIUserAbortError,
} from "openai";
import type { ClientOptions } from "openai";
import type {
  TranscriptionCreateParamsNonStreaming,
} from "openai/resources/audio/transcriptions";
import type {
  ChatCompletion,
  ChatCompletionAssistantMessageParam,
  ChatCompletionChunk,
  ChatCompletionContentPart,
  ChatCompletionContentPartText,
  ChatCompletionCreateParamsBase,
  ChatCompletionCreateParamsNonStreaming,
  ChatCompletionCreateParamsStreaming,
  ChatCompletionMessageParam,
  ChatCompletionSystemMessageParam,
  ChatCompletionTool,
  ChatCompletionToolChoiceOption,
  ChatCompletionToolMessageParam,
  ChatCompletionUserMessageParam,
} from "openai/resources/chat/completions";
import type { CompletionUsage } from "openai/resources/completions";
import type { Stream } from "openai/core/streaming";

import {
  attachDiscoveredModelMetadata,
  extractOpenAIDiscoveryMetadata,
} from "../discovery-metadata.js";
import {
  isNonResponseFormatCapabilityError,
  PelenError,
  markNonResponseFormatCapabilityError,
} from "../errors.js";
import { unsupportedCapabilityError } from "../capabilities.js";
import { withProcessEnvMasked } from "../env.js";
import { resolvePromptCache } from "../prompt-cache.js";
import { createToolCallAssembler } from "../streams/assemble-tools.js";
import { createReasoningFilter } from "../streams/reasoning.js";
import { OPENCODE_GO_STT_UNSUPPORTED_HINT, toIso639Language } from "../transcription.js";
import type {
  Completion,
  CompletionRequest,
  ContentPart,
  EmbeddingTransportRequest,
  EmbeddingTransportResult,
  FinishReason,
  Message,
  ModelDefinition,
  ResponseFormat,
  Route,
  StreamEvent,
  ToolCall,
  ToolChoice,
  ToolDefinition,
  TranscriptionResult,
  TranscriptionTransportRequest,
  Transport,
  TransportRequest,
  Usage,
} from "../types.js";
import { CapabilityMemo } from "./cache-memo.js";
import { chatCapabilities } from "./capabilities.js";
import {
  classifyHttpFailure,
  hasOpenCodeGoMissingSessionIdentifier,
  hasOpenCodeGoUsageLimitIdentifier,
} from "./http-errors.js";
import type { TransportProviderKind } from "./http-errors.js";
import {
  discard,
  fetchMessageRule,
  isNetworkError,
  isRedirectResponse,
  isRecord,
  isRedirectStatus,
  redirectError,
  sanitizeHeaders,
} from "./http-shared.js";
import type { NetworkErrorVerdict } from "./http-shared.js";
import {
  hasOpenCodeGoMissingSessionEnvelope,
  hasOpenCodeGoUsageLimitEnvelope,
  withOpenCodeGoEnvelopeInspection,
} from "./opencode-go-envelope.js";
import { noteEmbeddingTokens, tokenCount } from "./partial-usage.js";
import { parseRateLimitHeaders } from "./rate-limits.js";
import type { ProviderRateLimits, RateLimitHeadersInput } from "./rate-limits.js";

/** OpenAI accepts at most this many texts per embeddings request. */
const MAX_EMBED_INPUTS = 2_048;

export interface OpenAIChatTransportOptions {
  apiKey: string;
  baseURL: string;
  fetch?: typeof globalThis.fetch;
  headers?: HeadersInit;
  models?: readonly ModelDefinition[];
  /** Actual provider kind, enabling exact provider-specific error codes. */
  providerKind?: TransportProviderKind;
  onRateLimits?: (rateLimits: ProviderRateLimits) => void;
  /** Shared per-model prompt-cache capability memo reused across transport instances. */
  cacheMemo?: CapabilityMemo<OpenAICacheMemoEntry>;
}

const TRANSPORT_BLOCKED_HEADERS = new Set([
  "authorization",
  "x-api-key",
  "api-key",
  "x-goog-api-key",
  "__proto__",
]);
const REQUEST_BLOCKED_HEADERS = new Set([
  "authorization",
  "x-api-key",
  "api-key",
  "x-goog-api-key",
  "x-opencode-session",
  "__proto__",
]);

function snapshotModel(model: ModelDefinition): ModelDefinition {
  return {
    ...model,
    ...(model.capabilities !== undefined ? { capabilities: { ...model.capabilities } } : {}),
  };
}

function toTextParts(parts: readonly ContentPart[], route: Route): ChatCompletionContentPartText[] {
  const textParts: ChatCompletionContentPartText[] = [];
  for (const part of parts) {
    if (part.type !== "text") {
      throw new PelenError("invalid_request", { route });
    }
    textParts.push({ type: "text", text: part.text });
  }
  return textParts;
}

function normalizeMediaType(mediaType: string): string {
  const semi = mediaType.indexOf(";");
  const base = semi === -1 ? mediaType : mediaType.slice(0, semi);
  return base.trim().toLowerCase();
}

function toUserContentPart(part: ContentPart, route: Route): ChatCompletionContentPart {
  switch (part.type) {
    case "text":
      return { type: "text", text: part.text };

    case "image": {
      const url =
        part.source.type === "url"
          ? part.source.url
          : `data:${part.mediaType ?? "image/png"};base64,${part.source.data}`;
      return {
        type: "image_url",
        image_url: { url },
      };
    }

    case "file": {
      if (part.source.type !== "base64") {
        throw markNonResponseFormatCapabilityError(
          new PelenError("unsupported_capability", { route }),
        );
      }
      const mediaType = normalizeMediaType(part.mediaType);
      if (mediaType === "audio/wav" || mediaType === "audio/mpeg") {
        return {
          type: "input_audio",
          input_audio: {
            data: part.source.data,
            format: mediaType === "audio/wav" ? "wav" : "mp3",
          },
        };
      }
      if (mediaType.startsWith("audio/") || mediaType.startsWith("video/")) {
        throw markNonResponseFormatCapabilityError(
          new PelenError("unsupported_capability", { route }),
        );
      }
      return {
        type: "file",
        file: {
          file_data: `data:${part.mediaType};base64,${part.source.data}`,
          ...(part.filename !== undefined ? { filename: part.filename } : {}),
        },
      };
    }
  }
}

function toWireMessage(message: Message, route: Route): ChatCompletionMessageParam {
  switch (message.role) {
    case "system": {
      const param: ChatCompletionSystemMessageParam = {
        role: "system",
        content:
          typeof message.content === "string"
            ? message.content
            : toTextParts(message.content, route),
      };
      return param;
    }

    case "user": {
      const param: ChatCompletionUserMessageParam = {
        role: "user",
        content:
          typeof message.content === "string"
            ? message.content
            : message.content.map((part) => toUserContentPart(part, route)),
      };
      return param;
    }

    case "assistant": {
      const param: ChatCompletionAssistantMessageParam = {
        role: "assistant",
      };

      if (typeof message.content === "string") {
        param.content = message.content;
      } else if (message.content !== undefined) {
        param.content = toTextParts(message.content, route);
      } else {
        param.content = null;
      }

      if (message.toolCalls !== undefined && message.toolCalls.length > 0) {
        param.tool_calls = message.toolCalls.map((call) => ({
          id: call.id,
          type: "function" as const,
          function: {
            name: call.name,
            arguments: call.arguments,
          },
        }));
      }

      return param;
    }

    case "tool": {
      const param: ChatCompletionToolMessageParam = {
        role: "tool",
        tool_call_id: message.toolCallId,
        content:
          typeof message.content === "string"
            ? message.content
            : toTextParts(message.content, route),
      };
      return param;
    }
  }
}

function toWireTools(tools: readonly ToolDefinition[]): ChatCompletionTool[] {
  return tools.map((tool) => ({
    type: "function" as const,
    function: {
      name: tool.name,
      ...(tool.description !== undefined ? { description: tool.description } : {}),
      parameters: tool.inputSchema,
      ...(tool.strict !== undefined ? { strict: tool.strict } : {}),
    },
  }));
}

function toWireToolChoice(choice: ToolChoice): ChatCompletionToolChoiceOption {
  if (typeof choice === "string") {
    return choice;
  }
  return {
    type: "function",
    function: { name: choice.name },
  };
}

function toWireResponseFormat(
  format: ResponseFormat,
): ChatCompletionCreateParamsBase["response_format"] {
  switch (format.type) {
    case "text":
      return { type: "text" };
    case "json_object":
      return { type: "json_object" };
    case "json_schema":
      return {
        type: "json_schema",
        json_schema: {
          name: format.name,
          schema: format.schema,
          ...(format.strict !== undefined ? { strict: format.strict } : {}),
        },
      };
  }
}

function normalizeFinishReason(reason: string | null | undefined): FinishReason {
  switch (reason) {
    case "stop":
      return "stop";
    case "length":
      return "length";
    case "tool_calls":
    case "function_call":
      return "tool_calls";
    case "content_filter":
      return "content_filter";
    default:
      return "unknown";
  }
}

function finiteNumber(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

function normalizeUsage(usage: CompletionUsage | null | undefined): Usage | undefined {
  if (usage == null) {
    return undefined;
  }

  const inputTokens = finiteNumber(usage.prompt_tokens);
  const outputTokens = finiteNumber(usage.completion_tokens);
  const totalTokens = finiteNumber(usage.total_tokens);
  const cachedInputTokens = finiteNumber(usage.prompt_tokens_details?.cached_tokens);
  const cacheWriteInputTokens = finiteNumber(usage.prompt_tokens_details?.cache_write_tokens);
  const reasoningTokens = finiteNumber(usage.completion_tokens_details?.reasoning_tokens);

  const normalized: Usage = {
    ...(inputTokens !== undefined ? { inputTokens } : {}),
    ...(outputTokens !== undefined ? { outputTokens } : {}),
    ...(totalTokens !== undefined ? { totalTokens } : {}),
    ...(cachedInputTokens !== undefined ? { cachedInputTokens } : {}),
    ...(cacheWriteInputTokens !== undefined ? { cacheWriteInputTokens } : {}),
    ...(reasoningTokens !== undefined ? { reasoningTokens } : {}),
  };

  return Object.keys(normalized).length > 0 ? normalized : undefined;
}

function readReasoningField(value: unknown): string | undefined {
  if (typeof value !== "object" || value === null) {
    return undefined;
  }
  const record = value as Record<string, unknown>;
  if (typeof record.reasoning_content === "string") {
    return record.reasoning_content;
  }
  if (typeof record.reasoning === "string") {
    return record.reasoning;
  }
  return undefined;
}

function readStringProperty(value: unknown, key: string): string | undefined {
  if (typeof value !== "object" || value === null) {
    return undefined;
  }
  const candidate = (value as Record<string, unknown>)[key];
  return typeof candidate === "string" ? candidate : undefined;
}

function nonEmptyString(value: unknown): string | undefined {
  if (typeof value !== "string") {
    return undefined;
  }
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function extractApiErrorParam(error: APIError): string | undefined {
  return nonEmptyString(error.param) ?? nonEmptyString(readStringProperty(error.error, "param"));
}

function extractApiErrorCode(error: APIError): string | undefined {
  return (
    nonEmptyString(error.code) ??
    nonEmptyString(readStringProperty(error.error, "code")) ??
    nonEmptyString(error.type) ??
    nonEmptyString(readStringProperty(error.error, "type"))
  );
}

function extractApiErrorType(error: APIError): string | undefined {
  return nonEmptyString(error.type) ?? nonEmptyString(readStringProperty(error.error, "type"));
}

/** An SDK connection error stands for its cause, and for a network failure without one. */
function openAINetworkRule(current: object): NetworkErrorVerdict {
  if (current instanceof APIConnectionError) {
    return current.cause === undefined ? "network" : "cause-only";
  }
  return fetchMessageRule(current);
}

function isAbortLikeError(error: unknown): boolean {
  if (error instanceof APIUserAbortError) {
    return true;
  }
  if (error instanceof Error && error.name === "AbortError") {
    return true;
  }
  return false;
}

const OPENCODE_GO_MISSING_SESSION_PAYLOAD = Object.freeze({ type: "MissingSessionID" });
const OPENCODE_GO_USAGE_LIMIT_PAYLOAD = Object.freeze({ name: "GoUsageLimitError" });

/**
 * Exact Go MissingSessionID payload for an SDK error, else undefined. The SDK
 * keeps only `body.error` (or an `event: error` payload without one), so the
 * kept object's own top level is the original top level or one level deep; it
 * is never searched further. The fetch-boundary mark covers an exact top-level
 * identifier the SDK dropped beside nested details.
 */
function openCodeGoMissingSessionPayload(
  error: APIError,
  providerKind: TransportProviderKind | undefined,
): unknown {
  if (providerKind !== "opencode-go") {
    return undefined;
  }
  return hasOpenCodeGoMissingSessionEnvelope(error.headers) ||
    hasOpenCodeGoMissingSessionIdentifier(error.error)
    ? OPENCODE_GO_MISSING_SESSION_PAYLOAD
    : undefined;
}

function openCodeGoErrorPayload(
  error: APIError,
  providerKind: TransportProviderKind | undefined,
  streamEvent: boolean,
): unknown {
  const missingSession = openCodeGoMissingSessionPayload(error, providerKind);
  if (missingSession !== undefined) {
    return missingSession;
  }
  if (
    streamEvent &&
    providerKind === "opencode-go" &&
    (hasOpenCodeGoUsageLimitEnvelope(error.headers) ||
      hasOpenCodeGoUsageLimitIdentifier(error.error))
  ) {
    return OPENCODE_GO_USAGE_LIMIT_PAYLOAD;
  }
  return undefined;
}

const MAX_CACHE_FALLBACK_ATTEMPTS = 3;
const PROMPT_CACHE_KEY_RE = /\bprompt_cache_key\b/i;
const PROMPT_CACHE_RETENTION_RE = /\bprompt_cache_retention\b/i;

export interface OpenAICacheMemoEntry {
  readonly keyUnsupported?: boolean;
  readonly retentionUnsupported?: boolean;
}

interface PromptCacheRejection {
  readonly keyRejected: boolean;
  readonly retentionRejected: boolean;
}

function extractExplicitApiErrorCode(error: APIError): string | undefined {
  return nonEmptyString(error.code) ?? nonEmptyString(readStringProperty(error.error, "code"));
}

function detectPromptCacheRejection(
  error: unknown,
  signal: AbortSignal,
  providerKind: TransportProviderKind | undefined,
  sent: { readonly sentKey: boolean; readonly sentRetention: boolean },
): PromptCacheRejection | undefined {
  if (signal.aborted || !(error instanceof APIError)) {
    return undefined;
  }
  if (error.status !== 400 && error.status !== 422) {
    return undefined;
  }
  if (!sent.sentKey && !sent.sentRetention) {
    return undefined;
  }
  // Exact Go MissingSessionID takes precedence, so it is reported without a retry or memo write.
  if (openCodeGoMissingSessionPayload(error, providerKind) !== undefined) {
    return undefined;
  }

  const providerCode = extractApiErrorCode(error);
  const classifiedWithoutParam = classifyHttpFailure({
    status: error.status,
    providerCode,
    signal,
    ...(providerKind !== undefined ? { providerKind } : {}),
  });
  if (classifiedWithoutParam.code === "policy") {
    return undefined;
  }

  const explicitCode = extractExplicitApiErrorCode(error);
  if (explicitCode !== undefined) {
    const classifiedExplicit = classifyHttpFailure({
      status: error.status,
      providerCode: explicitCode,
      parameter: "prompt_cache_key",
      signal,
      ...(providerKind !== undefined ? { providerKind } : {}),
    });
    if (classifiedExplicit.code !== "unsupported_capability") {
      return undefined;
    }
  }

  const param = extractApiErrorParam(error)?.toLowerCase();
  const message =
    param === undefined ? (readStringProperty(error.error, "message") ?? error.message) : "";
  const matchedKey =
    param !== undefined ? param === "prompt_cache_key" : PROMPT_CACHE_KEY_RE.test(message);
  const matchedRetention =
    param !== undefined
      ? param === "prompt_cache_retention"
      : PROMPT_CACHE_RETENTION_RE.test(message);

  const keyRejected = sent.sentKey && matchedKey;
  const retentionRejected = sent.sentRetention && matchedRetention;
  if (!keyRejected && !retentionRejected) {
    return undefined;
  }

  return { keyRejected, retentionRejected };
}

function mapTransportError(
  error: unknown,
  route: Route | undefined,
  signal: AbortSignal,
  providerKind?: TransportProviderKind,
): PelenError {
  if (error instanceof PelenError) {
    if (error.route !== undefined || route === undefined) {
      return error;
    }
    const wrapped = new PelenError(error.code, {
      route,
      ...(error.status !== undefined ? { status: error.status } : {}),
      ...(error.retryAfterMs !== undefined ? { retryAfterMs: error.retryAfterMs } : {}),
    });
    return isNonResponseFormatCapabilityError(error)
      ? markNonResponseFormatCapabilityError(wrapped)
      : wrapped;
  }

  if (signal.aborted || isAbortLikeError(error)) {
    return new PelenError("aborted", route !== undefined ? { route } : undefined);
  }

  if (error instanceof APIConnectionTimeoutError) {
    return new PelenError("timeout", route !== undefined ? { route } : undefined);
  }

  if (error instanceof APIConnectionError) {
    if (error.cause instanceof PelenError) {
      return error.cause;
    }
    if (error.cause instanceof OpaqueRedirectError) {
      return redirectError(0, route);
    }
    if (error.cause === undefined || isNetworkError(error.cause, openAINetworkRule)) {
      return classifyHttpFailure({ route, networkFailure: true, signal });
    }
    return new PelenError("internal", route !== undefined ? { route } : undefined);
  }

  if (error instanceof APIError) {
    const status = typeof error.status === "number" ? error.status : undefined;
    if (status !== undefined && isRedirectStatus(status)) {
      return redirectError(status, route);
    }
    const streamEvent = status === undefined;
    const providerCode = extractApiErrorCode(error);
    const providerType = extractApiErrorType(error);
    const parameter = extractApiErrorParam(error);
    const retryAfter = error.headers?.get("retry-after") ?? undefined;
    return classifyHttpFailure({
      route,
      status,
      providerCode,
      providerType,
      parameter,
      retryAfter,
      signal,
      ...(providerKind !== undefined ? { providerKind } : {}),
      // Only exact Go identifiers are passed on; status is absent only for
      // in-stream error events.
      errorPayload: openCodeGoErrorPayload(error, providerKind, streamEvent),
      streamEvent,
    });
  }

  if (isNetworkError(error, openAINetworkRule)) {
    return classifyHttpFailure({ route, networkFailure: true, signal });
  }

  return new PelenError("internal", route !== undefined ? { route } : undefined);
}

/** LM Studio reports a model that is not in memory with a generic 4xx and one of these messages. */
const MODEL_NOT_LOADED_RE =
  /\bno models? (?:is |are )?(?:currently )?loaded\b|\bmodel\b.{0,200}\b(?:is )?(?:not loaded|unloaded)\b|\bfailed to load model\b/i;
/** Short, because loading the model by hand resolves the failure. */
const MODEL_NOT_LOADED_RETRY_MS = 5_000;

function modelNotLoadedError(error: unknown, route: Route): PelenError | undefined {
  if (!(error instanceof APIError) || error.status === undefined || error.status === 401 || error.status === 403 ||
      error.status === 429 || !MODEL_NOT_LOADED_RE.test(error.message)) {
    return undefined;
  }
  return new PelenError("provider_unavailable", {
    route,
    status: error.status,
    retryAfterMs: MODEL_NOT_LOADED_RETRY_MS,
    hint: "The embedding model is not loaded. Load the model in LM Studio (for example with `lms load`) or enable just-in-time model loading.",
  });
}

class IsolatedOpenAI extends OpenAI {
  private readonly explicitApiKey: string;

  constructor(options: ClientOptions, apiKey: string) {
    super(options);
    this.explicitApiKey = apiKey;
    // Neutralize any ambient OPENAI_CUSTOM_HEADERS merged into _options.defaultHeaders.
    this._options = {
      ...this._options,
      defaultHeaders: options.defaultHeaders,
    };
  }

  protected override prepareRequest(request: RequestInit): Promise<void> {
    if (request.headers instanceof Headers) {
      request.headers.set("authorization", `Bearer ${this.explicitApiKey}`);
    }
    return Promise.resolve();
  }
}

function createIsolatedOpenAIClient(options: ClientOptions, apiKey: string): OpenAI {
  // IsolatedOpenAI also resets _options.defaultHeaders when masking is impossible.
  return withProcessEnvMasked("OPENAI_CUSTOM_HEADERS", () => new IsolatedOpenAI(options, apiKey));
}

/** Survives the SDK as the `cause` of an `APIConnectionError`; see {@link withRedirectRejection}. */
class OpaqueRedirectError extends Error {}

/**
 * Drops the headers and body of a redirect, which the SDK would otherwise read in
 * full, and leaves the 3xx status for `mapTransportError`. A browser's opaque redirect has
 * status 0, which the SDK reports like a failed connection, so it is marked here.
 */
function withRedirectRejection(
  customFetch: typeof globalThis.fetch | undefined,
): typeof globalThis.fetch {
  return async (input, init) => {
    const response = await (customFetch ?? globalThis.fetch)(input, init);
    if (!isRedirectResponse(response)) {
      return response;
    }
    discard(response.body);
    if (!isRedirectStatus(response.status)) {
      throw new OpaqueRedirectError();
    }
    return new Response(null, { status: response.status });
  };
}

/**
 * Exposes `Response` on the fetch function passed to the OpenAI SDK so its multipart
 * FormData capability check inspects `globalThis.Response` directly instead of issuing
 * a synthetic `fetch("data:,")` probe against caller-provided or mocked `fetch` functions.
 */
function withOpenAIFormDataFetch(baseFetch: typeof globalThis.fetch): typeof globalThis.fetch {
  const fetchFn: typeof globalThis.fetch = (input, init) => baseFetch(input, init);
  Object.defineProperty(fetchFn, "Response", {
    get: () => globalThis.Response,
    enumerable: false,
    configurable: true,
  });
  return fetchFn;
}

export class OpenAIChatTransport implements Transport {
  private readonly client: OpenAI;
  private readonly modelsById: ReadonlyMap<string, ModelDefinition>;
  private readonly providerKind: TransportProviderKind | undefined;
  private readonly onRateLimits: ((rateLimits: ProviderRateLimits) => void) | undefined;
  private readonly cacheMemo: CapabilityMemo<OpenAICacheMemoEntry>;

  constructor(options: OpenAIChatTransportOptions) {
    this.providerKind = options.providerKind;
    this.onRateLimits = options.onRateLimits;
    const defaultHeaders = sanitizeHeaders(options.headers, TRANSPORT_BLOCKED_HEADERS);
    this.modelsById = new Map(
      (options.models ?? []).map((model) => [model.id, snapshotModel(model)]),
    );
    this.cacheMemo = options.cacheMemo ?? new CapabilityMemo<OpenAICacheMemoEntry>();

    const fetchImpl = withRedirectRejection(options.fetch);
    this.client = createIsolatedOpenAIClient(
      {
        apiKey: options.apiKey,
        baseURL: options.baseURL,
        fetch:
          options.providerKind === "opencode-go"
            ? withOpenCodeGoEnvelopeInspection(fetchImpl)
            : withOpenAIFormDataFetch(fetchImpl),
        fetchOptions: { redirect: "manual" },
        maxRetries: 0,
        dangerouslyAllowBrowser: false,
        organization: null,
        project: null,
        adminAPIKey: null,
        webhookSecret: null,
        logLevel: "off",
        ...(Object.keys(defaultHeaders).length > 0 ? { defaultHeaders } : {}),
      },
      options.apiKey,
    );
  }

  private buildBaseParams(
    route: Route,
    request: Readonly<CompletionRequest>,
  ): {
    params: Omit<ChatCompletionCreateParamsBase, "stream" | "stream_options">;
    sentKey: boolean;
    sentRetention: boolean;
  } {
    const configured = this.modelsById.get(route.model)?.capabilities;
    const capabilities = chatCapabilities(route.model, configured);

    const params: Omit<ChatCompletionCreateParamsBase, "stream" | "stream_options"> = {
      model: route.model,
      messages: request.messages.map((message) => toWireMessage(message, route)),
    };

    if (request.maxTokens !== undefined) {
      if (capabilities.tokenField === "max_completion_tokens") {
        params.max_completion_tokens = request.maxTokens;
      } else {
        params.max_tokens = request.maxTokens;
      }
    }

    if (request.temperature !== undefined && capabilities.temperature) {
      params.temperature = request.temperature;
    }

    let sentKey = false;
    let sentRetention = false;
    const effectiveCache = resolvePromptCache({
      ...(request.promptCache !== undefined ? { request: request.promptCache } : {}),
      ...(request.promptCacheKey !== undefined ? { requestKey: request.promptCacheKey } : {}),
    });

    if (effectiveCache.mode === "auto" && capabilities.promptCache) {
      const memo = this.cacheMemo.get(route.model);
      if (
        effectiveCache.key !== undefined &&
        capabilities.promptCacheKey &&
        memo?.keyUnsupported !== true
      ) {
        params.prompt_cache_key = effectiveCache.key;
        sentKey = true;
      }
      if (effectiveCache.retention === "extended" && memo?.retentionUnsupported !== true) {
        params.prompt_cache_retention = "24h";
        sentRetention = true;
      }
    }

    if (request.tools !== undefined && request.tools.length > 0) {
      params.tools = toWireTools(request.tools);
    }

    if (request.toolChoice !== undefined) {
      params.tool_choice = toWireToolChoice(request.toolChoice);
    }

    if (request.responseFormat !== undefined) {
      params.response_format = toWireResponseFormat(request.responseFormat);
    }

    return { params, sentKey, sentRetention };
  }

  private requestOptions(transportRequest: TransportRequest): {
    signal: AbortSignal;
    headers?: Record<string, string>;
  } {
    const sanitized = sanitizeHeaders(transportRequest.headers, REQUEST_BLOCKED_HEADERS);
    return {
      signal: transportRequest.signal,
      ...(Object.keys(sanitized).length > 0 ? { headers: sanitized } : {}),
    };
  }

  private normalizeCompletion(
    response: ChatCompletion,
    route: Route,
    reasoningMode: "preserve" | "strip",
  ): Completion {
    const choice = Array.isArray(response.choices) ? response.choices[0] : undefined;
    if (choice === undefined) {
      throw new PelenError("invalid_output", { route });
    }

    const filter = createReasoningFilter(reasoningMode);
    const textChunks: string[] = [];
    const reasoningChunks: string[] = [];

    const collectEvents = (
      events: ReturnType<typeof filter.pushText>,
    ): void => {
      for (const event of events) {
        if (event.type === "text-delta") {
          textChunks.push(event.text);
        } else if (event.type === "reasoning-delta") {
          reasoningChunks.push(event.text);
        }
      }
    };

    const dedicatedReasoning = readReasoningField(choice.message);
    if (dedicatedReasoning !== undefined && dedicatedReasoning.length > 0) {
      collectEvents(filter.pushReasoning(dedicatedReasoning));
      collectEvents(filter.endReasoning());
    }

    if (typeof choice.message.content === "string" && choice.message.content.length > 0) {
      collectEvents(filter.pushText(choice.message.content));
    }

    collectEvents(filter.finish());

    const toolCalls: ToolCall[] = [];
    for (const call of choice.message.tool_calls ?? []) {
      if (call.type === "function") {
        toolCalls.push({
          id: call.id,
          name: call.function.name,
          arguments: call.function.arguments,
        });
      }
    }

    const reasoning = reasoningChunks.join("");
    const usage = normalizeUsage(response.usage);

    return {
      route: { provider: route.provider, model: route.model },
      text: textChunks.join(""),
      ...(reasoning.length > 0 ? { reasoning } : {}),
      toolCalls,
      finishReason: normalizeFinishReason(choice.finish_reason),
      ...(usage !== undefined ? { usage } : {}),
    };
  }

  private reportRateLimits(headers: RateLimitHeadersInput): void {
    if (this.onRateLimits === undefined) {
      return;
    }
    try {
      const parsed = parseRateLimitHeaders(headers);
      if (parsed !== undefined) {
        this.onRateLimits(parsed);
      }
    } catch {
      // Rate-limit parsing and callbacks must never disrupt transport execution.
    }
  }

  private reportErrorRateLimits(error: unknown): void {
    if (error instanceof APIError) {
      this.reportRateLimits(error.headers);
    }
  }

  private async executeWithCacheFallback<T>(
    route: Route,
    request: Readonly<CompletionRequest>,
    signal: AbortSignal,
    execute: (
      params: Omit<ChatCompletionCreateParamsBase, "stream" | "stream_options">,
    ) => Promise<{ data: T; response: Response }>,
  ): Promise<T> {
    for (let attempt = 0; attempt < MAX_CACHE_FALLBACK_ATTEMPTS; attempt += 1) {
      if (signal.aborted) {
        throw new PelenError("aborted", { route });
      }

      const { params, sentKey, sentRetention } = this.buildBaseParams(route, request);

      try {
        const { data, response: httpResponse } = await execute(params);
        this.reportRateLimits(httpResponse.headers);
        return data;
      } catch (error) {
        this.reportErrorRateLimits(error);
        const rejected =
          attempt + 1 < MAX_CACHE_FALLBACK_ATTEMPTS
            ? detectPromptCacheRejection(error, signal, this.providerKind, {
                sentKey,
                sentRetention,
              })
            : undefined;
        if (rejected !== undefined) {
          const previous = this.cacheMemo.get(route.model);
          this.cacheMemo.set(route.model, {
            ...(previous ?? {}),
            ...(rejected.keyRejected ? { keyUnsupported: true } : {}),
            ...(rejected.retentionRejected ? { retentionUnsupported: true } : {}),
          });
          continue;
        }
        throw mapTransportError(error, route, signal, this.providerKind);
      }
    }

    throw new PelenError("internal", { route });
  }

  async complete(transportRequest: TransportRequest): Promise<Completion> {
    const { route, request, signal } = transportRequest;
    if (signal.aborted) {
      throw new PelenError("aborted", { route });
    }

    const options = this.requestOptions(transportRequest);
    const response = await this.executeWithCacheFallback(route, request, signal, (params) => {
      const nonStreamingParams: ChatCompletionCreateParamsNonStreaming = params;
      return this.client.chat.completions.create(nonStreamingParams, options).withResponse();
    });
    return this.normalizeCompletion(response, route, request.reasoning ?? "preserve");
  }

  async *stream(transportRequest: TransportRequest): AsyncIterable<StreamEvent> {
    const { route, request, signal } = transportRequest;
    if (signal.aborted) {
      throw new PelenError("aborted", { route });
    }

    const options = this.requestOptions(transportRequest);
    const sdkStream: Stream<ChatCompletionChunk> = await this.executeWithCacheFallback(
      route,
      request,
      signal,
      (params) => {
        const streamingParams: ChatCompletionCreateParamsStreaming = {
          ...params,
          stream: true,
          stream_options: { include_usage: true },
        };
        return this.client.chat.completions.create(streamingParams, options).withResponse();
      },
    );

    const routeCopy: Route = { provider: route.provider, model: route.model };
    const reasoningFilter = createReasoningFilter(request.reasoning ?? "preserve");
    const toolAssembler = createToolCallAssembler();

    let finishReason: FinishReason = "unknown";
    let receivedFinish = false;
    let started = false;
    let usage: Usage | undefined;
    let completed = false;

    function* emit(event: StreamEvent): Generator<StreamEvent> {
      if (!started) {
        if (signal.aborted) {
          throw new PelenError("aborted", { route: routeCopy });
        }
        started = true;
        yield { type: "start", route: routeCopy };
      }
      if (signal.aborted) {
        throw new PelenError("aborted", { route: routeCopy });
      }
      yield event;
    }

    try {
      for await (const chunk of sdkStream) {
        if (signal.aborted) {
          throw new PelenError("aborted", { route: routeCopy });
        }

        const chunkUsage = normalizeUsage(chunk.usage);
        if (chunkUsage !== undefined) {
          usage = chunkUsage;
        }

        const choice = chunk.choices[0];
        if (choice === undefined) {
          continue;
        }

        const delta = choice.delta;
        const reasoningChunk = readReasoningField(delta);
        if (reasoningChunk !== undefined && reasoningChunk.length > 0) {
          for (const event of reasoningFilter.pushReasoning(reasoningChunk)) {
            yield* emit(event);
          }
        }

        if (typeof delta.content === "string" && delta.content.length > 0) {
          for (const event of reasoningFilter.endReasoning()) {
            yield* emit(event);
          }
          for (const event of reasoningFilter.pushText(delta.content)) {
            yield* emit(event);
          }
        }

        if (delta.tool_calls !== undefined && delta.tool_calls.length > 0) {
          for (const event of reasoningFilter.endReasoning()) {
            yield* emit(event);
          }
          for (const toolCall of delta.tool_calls) {
            const deltaEvent: Extract<StreamEvent, { type: "tool-call-delta" }> = {
              type: "tool-call-delta",
              index: toolCall.index,
              ...(toolCall.id !== undefined && toolCall.id.length > 0 ? { id: toolCall.id } : {}),
              ...(toolCall.function?.name !== undefined && toolCall.function.name.length > 0
                ? { name: toolCall.function.name }
                : {}),
              ...(toolCall.function?.arguments !== undefined &&
              toolCall.function.arguments.length > 0
                ? { argumentsDelta: toolCall.function.arguments }
                : {}),
            };
            toolAssembler.push(deltaEvent);
            yield* emit(deltaEvent);
          }
        }

        if (choice.finish_reason != null) {
          finishReason = normalizeFinishReason(choice.finish_reason);
          receivedFinish = true;
        }
      }

      if (signal.aborted) {
        throw new PelenError("aborted", { route: routeCopy });
      }

      if (!receivedFinish) {
        throw new PelenError("invalid_output", { route: routeCopy });
      }

      completed = true;

      for (const event of reasoningFilter.finish()) {
        yield* emit(event);
      }

      const assembledTools = toolAssembler.finish();
      for (const toolCall of assembledTools) {
        yield* emit({ type: "tool-call", toolCall });
      }

      yield* emit({
        type: "finish",
        route: routeCopy,
        reason: finishReason,
        ...(usage !== undefined ? { usage } : {}),
      });
    } catch (error) {
      throw mapTransportError(error, routeCopy, signal, this.providerKind);
    } finally {
      if (!completed && !sdkStream.controller.signal.aborted) {
        sdkStream.controller.abort();
      }
    }
  }

  async transcribe(transportRequest: TranscriptionTransportRequest): Promise<TranscriptionResult> {
    const { route, signal } = transportRequest;
    if (this.providerKind === "opencode-go") {
      throw new PelenError("unsupported_capability", {
        route,
        hint: OPENCODE_GO_STT_UNSUPPORTED_HINT,
      });
    }
    if (signal.aborted) {
      throw new PelenError("aborted", { route });
    }

    const sanitized = sanitizeHeaders(transportRequest.headers, REQUEST_BLOCKED_HEADERS);
    const options = {
      signal,
      ...(Object.keys(sanitized).length > 0 ? { headers: sanitized } : {}),
    };
    const file = new File(
      [transportRequest.audio.slice()],
      transportRequest.filename,
      { type: transportRequest.mimeType },
    );
    const isoLanguage = toIso639Language(transportRequest.language);
    const params: TranscriptionCreateParamsNonStreaming<"json"> = {
      file,
      model: route.model,
      response_format: "json",
      ...(isoLanguage !== undefined ? { language: isoLanguage } : {}),
      ...(transportRequest.prompt !== undefined ? { prompt: transportRequest.prompt } : {}),
    };

    try {
      const { data, response: httpResponse } = await this.client.audio.transcriptions
        .create(params, options)
        .withResponse();
      this.reportRateLimits(httpResponse.headers);

      if (typeof data !== "object" || data === null || typeof data.text !== "string") {
        throw new PelenError("invalid_output", { route });
      }

      const record = data as unknown as Record<string, unknown>;
      const directLanguage = nonEmptyString(record.language);
      const detectedLanguage =
        Array.isArray(data.languages) && data.languages.length > 0
          ? nonEmptyString(data.languages[0]?.code)
          : undefined;
      const language = directLanguage ?? detectedLanguage;

      const directDuration = finiteNumber(record.duration);
      const usageDuration =
        data.usage !== undefined && data.usage.type === "duration"
          ? finiteNumber(data.usage.seconds)
          : undefined;
      const durationSec = directDuration ?? usageDuration;

      let usage: Usage | undefined;
      if (data.usage !== undefined && data.usage.type === "tokens") {
        const inputTokens = finiteNumber(data.usage.input_tokens);
        const outputTokens = finiteNumber(data.usage.output_tokens);
        const totalTokens = finiteNumber(data.usage.total_tokens);
        const normalized: Usage = {
          ...(inputTokens !== undefined ? { inputTokens } : {}),
          ...(outputTokens !== undefined ? { outputTokens } : {}),
          ...(totalTokens !== undefined ? { totalTokens } : {}),
        };
        if (Object.keys(normalized).length > 0) {
          usage = normalized;
        }
      }

      return {
        text: data.text,
        route: { provider: route.provider, model: route.model },
        ...(language !== undefined ? { language } : {}),
        ...(durationSec !== undefined ? { durationSec } : {}),
        ...(usage !== undefined ? { usage } : {}),
      };
    } catch (error) {
      this.reportErrorRateLimits(error);
      throw mapTransportError(error, route, signal, this.providerKind);
    }
  }

  async embed(transportRequest: EmbeddingTransportRequest): Promise<EmbeddingTransportResult> {
    const { route, signal, input, dimensions } = transportRequest;
    if (this.providerKind === "opencode-go") throw unsupportedCapabilityError("embedding", route);
    if (signal.aborted) throw new PelenError("aborted", { route });

    const sanitized = sanitizeHeaders(transportRequest.headers, REQUEST_BLOCKED_HEADERS);
    const embeddings: (readonly number[])[] = [];
    let inputTokens = 0;
    let totalTokens: number | undefined = 0;
    let reported = true;
    try {
      for (let offset = 0; offset < input.length; offset += MAX_EMBED_INPUTS) {
        if (signal.aborted) throw new PelenError("aborted", { route });
        const batch = input.slice(offset, offset + MAX_EMBED_INPUTS);
        // Rate-limit headers are not reported: they describe the embedding quota, not the chat quota
        // that `router.status()` shows.
        const response: unknown = await this.client.embeddings.create(
          {
            model: route.model,
            input: batch,
            // The SDK defaults to base64, which many compatible servers do not implement.
            encoding_format: "float",
            ...(dimensions !== undefined ? { dimensions } : {}),
          },
          { signal, ...(Object.keys(sanitized).length > 0 ? { headers: sanitized } : {}) },
        );
        const usage = isRecord(response) && isRecord(response.usage) ? response.usage : {};
        const batchInput = tokenCount(usage.prompt_tokens);
        const batchTotal = tokenCount(usage.total_tokens);
        totalTokens = totalTokens === undefined || batchTotal === undefined ? undefined : totalTokens + batchTotal;
        if (batchInput !== undefined) {
          inputTokens += batchInput;
          noteEmbeddingTokens(transportRequest, inputTokens);
        } else {
          reported = false;
        }
        if (!isRecord(response) || !Array.isArray(response.data) || response.data.length !== batch.length) {
          throw new PelenError("invalid_output", { route });
        }
        (response.data as readonly unknown[]).forEach((item, position) => {
          if (!isRecord(item) || !Array.isArray(item.embedding)) throw new PelenError("invalid_output", { route });
          const index = item.index === undefined ? position : item.index;
          if (typeof index !== "number" || !Number.isInteger(index) || index < 0 || index >= batch.length ||
              embeddings[offset + index] !== undefined) {
            throw new PelenError("invalid_output", { route });
          }
          embeddings[offset + index] = item.embedding as readonly number[];
        });
      }
      return {
        embeddings,
        // A sum that misses a batch would look like a complete count.
        ...(reported
          ? { usage: { inputTokens, outputTokens: 0, ...(totalTokens !== undefined ? { totalTokens } : {}) } }
          : {}),
      };
    } catch (error) {
      if (!signal.aborted && error instanceof SyntaxError) throw new PelenError("invalid_output", { route });
      if (!signal.aborted && this.providerKind === "openai-compatible") {
        const notLoaded = modelNotLoadedError(error, route);
        if (notLoaded !== undefined) throw notLoaded;
      }
      throw mapTransportError(error, route, signal, this.providerKind);
    }
  }

  async listModels(options: { signal: AbortSignal }): Promise<readonly ModelDefinition[]> {
    if (options.signal.aborted) {
      throw new PelenError("aborted");
    }

    try {
      // The SDK's paginated model helper defaults missing data to an empty list.
      const payload = await this.client.get<unknown>("/models", { signal: options.signal });
      if (typeof payload !== "object" || payload === null || !("data" in payload) ||
          !Array.isArray(payload.data)) {
        throw new PelenError("invalid_output");
      }

      const items: readonly unknown[] = payload.data;
      const models: ModelDefinition[] = [];
      for (const item of items) {
        if (typeof item !== "object" || item === null || !("id" in item) ||
            typeof item.id !== "string" || item.id.length === 0) {
          continue;
        }
        const configured = this.modelsById.get(item.id);
        const model: ModelDefinition = {
          id: item.id,
          ...(configured?.name !== undefined ? { name: configured.name } : {}),
          protocol: configured?.protocol ?? "openai-chat",
          ...(configured?.capabilities !== undefined
            ? { capabilities: { ...configured.capabilities } }
            : {}),
        };
        const metadata = extractOpenAIDiscoveryMetadata(item as Record<string, unknown>);
        models.push(attachDiscoveredModelMetadata(model, metadata));
      }
      return models;
    } catch (error) {
      if (error instanceof SyntaxError) throw new PelenError("invalid_output");
      throw mapTransportError(error, undefined, options.signal, this.providerKind);
    }
  }

  async probe(options: { signal: AbortSignal }): Promise<"ready" | "unreachable" | "unknown"> {
    try {
      await this.client.models.list({ signal: options.signal });
      return "ready";
    } catch {
      return "unreachable";
    }
  }
}

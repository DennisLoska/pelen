import {
  attachDiscoveredModelMetadata,
  extractGeminiDiscoveryMetadata,
} from "../discovery-metadata.js";
import { PelenError } from "../errors.js";
import type {
  Completion,
  EmbeddingTransportRequest,
  EmbeddingTransportResult,
  ModelCapabilities,
  ModelDefinition,
  Route,
  StreamEvent,
  TranscriptionResult,
  TranscriptionTransportRequest,
  Transport,
  TransportRequest,
} from "../types.js";
import { encodeBase64 } from "./base64.js";
import { buildGeminiRequest, normalizeGeminiModelId } from "./google-gemini-content.js";
import {
  classifyGeminiFailure,
  mapGeminiTransportError,
  readGeminiErrorBody,
} from "./google-gemini-errors.js";
import {
  createGeminiStreamNormalizer,
  normalizeGeminiCompletion,
} from "./google-gemini-response.js";
import {
  isRecord,
  isRedirectResponse,
  readJsonResponse,
  rejectIfRedirect,
  sanitizeHeaders,
} from "./http-shared.js";
import { noteEmbeddingTokens } from "./partial-usage.js";
import { parseRateLimitHeaders } from "./rate-limits.js";
import type { ProviderRateLimits, RateLimitHeadersInput } from "./rate-limits.js";
import { parseSse } from "./sse.js";

export interface GoogleGeminiTransportOptions {
  apiKey: string;
  baseURL: string;
  fetch?: typeof globalThis.fetch;
  headers?: HeadersInit;
  models?: readonly ModelDefinition[];
  onRateLimits?: (rateLimits: ProviderRateLimits) => void;
}

const MODELS_PREFIX = "models/";
const MAX_LIST_MODELS_PAGES = 10;
const MAX_LIST_MODELS_ITEMS = 1_000;
/** Texts per `batchEmbedContents` call; larger inputs are split into sequential calls. */
const MAX_EMBED_BATCH = 100;

const BLOCKED_HEADERS = new Set([
  "authorization",
  "x-api-key",
  "api-key",
  "x-goog-api-key",
  "x-opencode-session",
  "anthropic-version",
  "__proto__",
]);

function snapshotModel(model: ModelDefinition): ModelDefinition {
  return {
    ...model,
    ...(model.capabilities !== undefined ? { capabilities: { ...model.capabilities } } : {}),
  };
}

function nonEmptyString(value: unknown): string | undefined {
  if (typeof value !== "string") {
    return undefined;
  }
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function stripModelsPrefix(id: string): string {
  return id.startsWith(MODELS_PREFIX) ? id.slice(MODELS_PREFIX.length) : id;
}

function normalizeListedModelId(value: unknown): string | undefined {
  const raw = nonEmptyString(value);
  if (raw === undefined) {
    return undefined;
  }
  try {
    return normalizeGeminiModelId(raw);
  } catch {
    return undefined;
  }
}

export class GoogleGeminiTransport implements Transport {
  private readonly apiKey: string;
  private readonly baseURL: string;
  private readonly fetchImpl: typeof globalThis.fetch;
  private readonly defaultHeaders: Readonly<Record<string, string>>;
  private readonly modelsById: ReadonlyMap<string, ModelDefinition>;
  private readonly modelsByNormalizedId: ReadonlyMap<string, ModelDefinition>;
  private readonly onRateLimits: ((rateLimits: ProviderRateLimits) => void) | undefined;

  constructor(options: GoogleGeminiTransportOptions) {
    this.apiKey = options.apiKey;
    this.baseURL = options.baseURL.replace(/\/+$/, "");
    const customFetch = options.fetch;
    this.fetchImpl =
      customFetch !== undefined
        ? (input, init) => customFetch(input, init)
        : (input, init) => globalThis.fetch(input, init);
    this.defaultHeaders = sanitizeHeaders(options.headers, BLOCKED_HEADERS);
    this.onRateLimits = options.onRateLimits;

    const byId = new Map<string, ModelDefinition>();
    const byNormalizedId = new Map<string, ModelDefinition>();
    for (const model of options.models ?? []) {
      const snap = snapshotModel(model);
      byId.set(snap.id, snap);
      const normalized = stripModelsPrefix(snap.id);
      if (normalized.length > 0 && !byNormalizedId.has(normalized)) {
        byNormalizedId.set(normalized, snap);
      }
    }
    this.modelsById = byId;
    this.modelsByNormalizedId = byNormalizedId;
  }

  private findConfiguredModel(
    rawModelId: string,
    normalizedModelId: string,
  ): ModelDefinition | undefined {
    return (
      this.modelsById.get(rawModelId) ??
      this.modelsById.get(normalizedModelId) ??
      this.modelsByNormalizedId.get(normalizedModelId)
    );
  }

  private findCapabilities(
    rawModelId: string,
    normalizedModelId: string,
  ): ModelCapabilities | undefined {
    return this.findConfiguredModel(rawModelId, normalizedModelId)?.capabilities;
  }

  private buildHeaders(
    requestHeaders?: Readonly<Record<string, string>>,
    options: { contentType?: string; accept?: string; route?: Route } = {},
  ): Headers {
    try {
      const headers = new Headers();

      for (const [key, value] of Object.entries(this.defaultHeaders)) {
        headers.set(key, value);
      }

      if (requestHeaders !== undefined) {
        const sanitized = sanitizeHeaders(requestHeaders, BLOCKED_HEADERS);
        for (const [key, value] of Object.entries(sanitized)) {
          headers.set(key, value);
        }
      }

      if (options.contentType !== undefined) {
        headers.set("content-type", options.contentType);
      }
      if (options.accept !== undefined) {
        headers.set("accept", options.accept);
      }

      headers.set("x-goog-api-key", this.apiKey);

      return headers;
    } catch {
      throw new PelenError(
        options.route !== undefined ? "invalid_request" : "configuration",
        options.route !== undefined ? { route: options.route } : undefined,
      );
    }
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

  private async sendGenerationRequest(
    transportRequest: TransportRequest,
    options: { action: "generateContent" | "streamGenerateContent"; accept: string },
  ): Promise<Response> {
    const { route, signal, headers: requestHeaders } = transportRequest;
    if (signal.aborted) {
      throw new PelenError("aborted", { route });
    }

    const normalizedModel = normalizeGeminiModelId(route.model, route);
    const capabilities = this.findCapabilities(route.model, normalizedModel);
    const body = buildGeminiRequest(transportRequest, capabilities);

    return this.post(
      `${encodeURIComponent(normalizedModel)}${
        options.action === "streamGenerateContent" ? ":streamGenerateContent?alt=sse" : ":generateContent"
      }`,
      body,
      { route, signal, headers: requestHeaders },
      { accept: options.accept },
    );
  }

  /** Sends one JSON request to `/models/<path>` and throws a classified error for every non-2xx answer. */
  private async post(
    path: string,
    body: unknown,
    request: Pick<TransportRequest, "route" | "signal" | "headers">,
    { accept = "application/json", reportRateLimits = true }: { accept?: string; reportRateLimits?: boolean } = {},
  ): Promise<Response> {
    const { route, signal } = request;
    let serializedBody: string;
    try {
      serializedBody = JSON.stringify(body);
    } catch {
      throw new PelenError("invalid_request", { route });
    }

    const headers = this.buildHeaders(request.headers, {
      contentType: "application/json",
      accept,
      route,
    });

    let response: Response;
    try {
      response = await this.fetchImpl(`${this.baseURL}/models/${path}`, {
        method: "POST",
        headers,
        body: serializedBody,
        redirect: "manual",
        signal,
      });
    } catch (error) {
      throw mapGeminiTransportError(error, { route, signal });
    }

    rejectIfRedirect(response, route);
    if (reportRateLimits) this.reportRateLimits(response.headers);
    if (!response.ok) {
      const errorPayload = await readGeminiErrorBody(response);
      throw classifyGeminiFailure({
        status: response.status,
        payload: errorPayload,
        retryAfterHeader: response.headers.get("retry-after"),
        route,
        signal,
      });
    }
    return response;
  }

  async complete(transportRequest: TransportRequest): Promise<Completion> {
    const response = await this.sendGenerationRequest(transportRequest, {
      action: "generateContent",
      accept: "application/json",
    });

    const payload = await readJsonResponse(response, transportRequest.route, (error) =>
      mapGeminiTransportError(error, transportRequest),
    );

    return normalizeGeminiCompletion(payload, transportRequest);
  }

  async *stream(transportRequest: TransportRequest): AsyncIterable<StreamEvent> {
    const { route, request, signal } = transportRequest;
    const response = await this.sendGenerationRequest(transportRequest, {
      action: "streamGenerateContent",
      accept: "text/event-stream",
    });

    if (response.body === null) {
      throw new PelenError("invalid_output", { route });
    }

    const responseBody = response.body;
    const routeCopy: Route = { provider: route.provider, model: route.model };
    const normalizer = createGeminiStreamNormalizer(
      routeCopy,
      request.reasoning ?? "preserve",
    );

    let started = false;
    let sseStarted = false;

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
      if (signal.aborted) {
        throw new PelenError("aborted", { route: routeCopy });
      }

      sseStarted = true;
      for await (const sseEvent of parseSse(responseBody, signal)) {
        if (signal.aborted) {
          throw new PelenError("aborted", { route: routeCopy });
        }

        let payload: unknown;
        try {
          payload = JSON.parse(sseEvent.data) as unknown;
        } catch {
          throw new PelenError("invalid_output", { route: routeCopy });
        }

        if (!isRecord(payload)) {
          throw new PelenError("invalid_output", { route: routeCopy });
        }

        if (payload.error !== undefined) {
          if (!isRecord(payload.error)) {
            throw new PelenError("invalid_output", { route: routeCopy });
          }
          const rawCode = payload.error.code;
          const httpStatus =
            typeof rawCode === "number" &&
            Number.isInteger(rawCode) &&
            rawCode >= 400 &&
            rawCode <= 599
              ? rawCode
              : undefined;
          throw classifyGeminiFailure({
            ...(httpStatus !== undefined ? { status: httpStatus } : {}),
            payload,
            retryAfterHeader: response.headers.get("retry-after"),
            route: routeCopy,
            signal,
          });
        }

        const events = normalizer.pushFrame(payload);

        for (const event of events) {
          yield* emit(event);
        }
      }

      if (signal.aborted) {
        throw new PelenError("aborted", { route: routeCopy });
      }

      const end = normalizer.finish();
      if (!end.hasTerminalSignal) {
        throw new PelenError("provider_unavailable", { route: routeCopy });
      }

      for (const event of end.events) {
        yield* emit(event);
      }

      yield* emit({
        type: "finish",
        route: routeCopy,
        reason: end.finishReason,
        ...(end.usage !== undefined ? { usage: end.usage } : {}),
      });
    } catch (error) {
      throw mapGeminiTransportError(error, { route: routeCopy, signal });
    } finally {
      if (!sseStarted && !responseBody.locked) {
        await responseBody.cancel().catch(() => undefined);
      }
    }
  }

  async transcribe(transportRequest: TranscriptionTransportRequest): Promise<TranscriptionResult> {
    const { route, signal, headers: requestHeaders } = transportRequest;
    if (signal.aborted) {
      throw new PelenError("aborted", { route });
    }

    const normalizedModel = normalizeGeminiModelId(route.model, route);
    const instructions = [
      "Transcribe the provided audio verbatim.",
      ...(transportRequest.language !== undefined
        ? [`Expected language: ${transportRequest.language}.`]
        : []),
      ...(transportRequest.prompt !== undefined
        ? [`Domain context and spelling hints: ${transportRequest.prompt}`]
        : []),
    ].join(" ");

    const body = {
      systemInstruction: {
        parts: [
          {
            text: "Transcribe the provided audio verbatim. Output only the spoken transcript with no commentary, preamble, formatting wrappers, or timestamps. If the audio contains no intelligible speech, return an empty string.",
          },
        ],
      },
      contents: [
        {
          role: "user",
          parts: [
            {
              inlineData: {
                mimeType: transportRequest.mimeType,
                data: encodeBase64(transportRequest.audio),
              },
            },
            { text: instructions },
          ],
        },
      ],
      generationConfig: {
        temperature: 0,
      },
    };

    const response = await this.post(`${encodeURIComponent(normalizedModel)}:generateContent`, body, {
      route,
      signal,
      headers: requestHeaders,
    });

    const payload = await readJsonResponse(response, route, (error) =>
      mapGeminiTransportError(error, { route, signal }),
    );
    const completion = normalizeGeminiCompletion(payload, {
      route,
      request: { messages: [], reasoning: "strip" },
      signal,
      headers: requestHeaders,
    });

    return {
      text: completion.text.trim(),
      route: { provider: route.provider, model: route.model },
      ...(completion.usage !== undefined ? { usage: completion.usage } : {}),
    };
  }

  async embed(transportRequest: EmbeddingTransportRequest): Promise<EmbeddingTransportResult> {
    const { route, signal, input, dimensions } = transportRequest;
    if (signal.aborted) throw new PelenError("aborted", { route });
    const model = normalizeGeminiModelId(route.model, route);
    const embeddings: (readonly number[])[] = [];
    let inputTokens = 0;
    let reported = true;

    for (let offset = 0; offset < input.length; offset += MAX_EMBED_BATCH) {
      if (signal.aborted) throw new PelenError("aborted", { route });
      // One request per text: several contents in one embedContent call would be merged into one vector.
      const requests = input.slice(offset, offset + MAX_EMBED_BATCH).map((text) => ({
        model: `${MODELS_PREFIX}${model}`,
        content: { parts: [{ text }] },
        ...(dimensions !== undefined ? { outputDimensionality: dimensions } : {}),
      }));
      // Rate-limit headers are not reported: `router.status()` shows the chat quota.
      const response = await this.post(
        `${encodeURIComponent(model)}:batchEmbedContents`,
        { requests },
        transportRequest,
        { reportRateLimits: false },
      );
      const payload = await readJsonResponse(response, route, (error) =>
        mapGeminiTransportError(error, { route, signal }),
      );
      const tokens = isRecord(payload) && isRecord(payload.usageMetadata)
        ? payload.usageMetadata.promptTokenCount
        : undefined;
      if (typeof tokens === "number" && Number.isSafeInteger(tokens) && tokens >= 0) {
        inputTokens += tokens;
        noteEmbeddingTokens(transportRequest, inputTokens);
      } else {
        reported = false;
      }
      if (!isRecord(payload) || !Array.isArray(payload.embeddings) || payload.embeddings.length !== requests.length) {
        throw new PelenError("invalid_output", { route });
      }
      for (const item of payload.embeddings as readonly unknown[]) {
        if (!isRecord(item) || !Array.isArray(item.values)) throw new PelenError("invalid_output", { route });
        embeddings.push(item.values as readonly number[]);
      }
    }

    return {
      embeddings,
      // A sum that misses a batch would look like a complete count.
      ...(reported ? { usage: { inputTokens, outputTokens: 0, totalTokens: inputTokens } } : {}),
    };
  }

  async listModels(options: { signal: AbortSignal }): Promise<readonly ModelDefinition[]> {
    const { signal } = options;
    if (signal.aborted) {
      throw new PelenError("aborted");
    }

    const headers = this.buildHeaders(undefined, { accept: "application/json" });
    const models: ModelDefinition[] = [];
    const seenIds = new Set<string>();
    const seenTokens = new Set<string>();
    let encodedPageToken = "";
    let itemCount = 0;

    for (
      let page = 0;
      page < MAX_LIST_MODELS_PAGES && itemCount < MAX_LIST_MODELS_ITEMS;
      page += 1
    ) {
      if (signal.aborted) {
        throw new PelenError("aborted");
      }

      const query = encodedPageToken === "" ? "" : `?pageToken=${encodedPageToken}`;
      let response: Response;
      try {
        response = await this.fetchImpl(`${this.baseURL}/models${query}`, {
          method: "GET",
          headers,
          redirect: "manual",
          signal,
        });
      } catch (error) {
        throw mapGeminiTransportError(error, { signal });
      }

      rejectIfRedirect(response, undefined);

      if (!response.ok) {
        const errorPayload = await readGeminiErrorBody(response);
        throw classifyGeminiFailure({
          status: response.status,
          payload: errorPayload,
          retryAfterHeader: response.headers.get("retry-after"),
          signal,
        });
      }

      const payload = await readJsonResponse(response, undefined, (error) =>
        mapGeminiTransportError(error, { signal }),
      );
      if (!isRecord(payload) || !Array.isArray(payload.models)) {
        throw new PelenError("invalid_output");
      }

      const items: readonly unknown[] = payload.models.slice(
        0,
        MAX_LIST_MODELS_ITEMS - itemCount,
      );
      itemCount += items.length;

      for (const item of items) {
        if (!isRecord(item)) {
          continue;
        }
        // Keep embedding and image models; discovery filters each capability by its methods.
        const metadata = extractGeminiDiscoveryMetadata(item);
        if (metadata?.supportedGenerationMethods === undefined) continue;

        const id = normalizeListedModelId(item.name);
        if (id === undefined || seenIds.has(id)) {
          continue;
        }
        seenIds.add(id);

        const rawName = nonEmptyString(item.name) ?? id;
        const configured = this.findConfiguredModel(rawName, id);
        const name = configured?.name ?? nonEmptyString(item.displayName);

        const model: ModelDefinition = {
          id,
          ...(name !== undefined ? { name } : {}),
          protocol: "google-gemini",
          ...(configured?.capabilities !== undefined
            ? { capabilities: { ...configured.capabilities } }
            : {}),
        };
        models.push(attachDiscoveredModelMetadata(model, metadata));
      }

      const nextPageToken = payload.nextPageToken;
      if (nextPageToken === undefined || nextPageToken === "") {
        break;
      }
      if (
        typeof nextPageToken !== "string" ||
        nextPageToken.trim().length === 0 ||
        seenTokens.has(nextPageToken)
      ) {
        throw new PelenError("invalid_output");
      }
      seenTokens.add(nextPageToken);

      try {
        encodedPageToken = encodeURIComponent(nextPageToken);
      } catch {
        throw new PelenError("invalid_output");
      }
    }

    return models;
  }

  async probe(options: { signal: AbortSignal }): Promise<"ready" | "unreachable" | "unknown"> {
    if (options.signal.aborted) {
      return "unreachable";
    }

    try {
      const headers = this.buildHeaders(undefined, { accept: "application/json" });
      const response = await this.fetchImpl(`${this.baseURL}/models?pageSize=1`, {
        method: "GET",
        headers,
        redirect: "manual",
        signal: options.signal,
      });
      await response.body?.cancel().catch(() => undefined);
      return !options.signal.aborted && response.ok && !isRedirectResponse(response)
        ? "ready"
        : "unreachable";
    } catch {
      return "unreachable";
    }
  }
}

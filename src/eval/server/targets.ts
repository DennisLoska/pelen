import {
  DEFAULT_MODEL_PRICING,
  estimateUsageCostUsd,
  type Completion,
  type CompletionRequest,
  type JsonSchema,
  type Message,
  type ProviderPricingTable,
  type Router,
  type StandardSchemaV1,
  type StructuredMode,
  type StructuredRequest,
  type StructuredSchema,
  type ZodLikeSchema,
} from "../../ai/index.js";
import type {
  EvalArtifact,
  EvalCase,
  EvalJsonArtifact,
  EvalModality,
  EvalTargetDescriptor,
  EvalTargetOutput,
  EvalTargetToolCall,
} from "../index.js";
import { EvalEngineError } from "./errors.js";

export interface EvalTargetContext {
  signal: AbortSignal;
  runId: string;
  datasetId: string;
  caseId: string;
  caseIndex: number;
  targetParams?: Record<string, unknown>;
}

export interface EvalTarget {
  readonly descriptor: EvalTargetDescriptor;
  execute(evalCase: EvalCase, ctx: EvalTargetContext): Promise<EvalTargetOutput>;
}

interface BaseTargetOptions {
  id: string;
  name: string;
  description?: string;
  modalities?: readonly EvalModality[];
  provider?: string;
  model?: string;
  metadata?: Record<string, unknown>;
}

export type FunctionTargetOutput = Omit<EvalTargetOutput, "latencyMs"> & {
  latencyMs?: number;
};

export interface CreateFunctionTargetOptions extends BaseTargetOptions {
  execute: (
    evalCase: EvalCase,
    ctx: EvalTargetContext,
  ) => Promise<FunctionTargetOutput> | FunctionTargetOutput;
}

export interface CreatePassthroughTargetOptions {
  id: string;
  name: string;
  description?: string;
  modalities?: readonly EvalModality[];
  metadata?: Record<string, unknown>;
}

export interface CreateRouterPromptTargetOptions extends BaseTargetOptions {
  router: Pick<Router, "complete">;
  systemPrompt?: string;
  temperature?: number;
  maxTokens?: number;
  fallback?: boolean;
  pricing?: ProviderPricingTable;
  buildMessages?: (evalCase: EvalCase, ctx: EvalTargetContext) => Message[];
}

export type StructuredTargetSchema<T> =
  | StandardSchemaV1<T>
  | ZodLikeSchema<T>
  | ((value: unknown) => T | Promise<T>);

export interface CreateStructuredTargetOptions<T = unknown> extends BaseTargetOptions {
  router: Pick<Router, "completeObject">;
  systemPrompt?: string;
  temperature?: number;
  maxTokens?: number;
  fallback?: boolean;
  pricing?: ProviderPricingTable;
  schemaName: string;
  jsonSchema: JsonSchema;
  schema?: StructuredTargetSchema<T>;
  modes?: readonly StructuredMode[];
  buildMessages?: (evalCase: EvalCase, ctx: EvalTargetContext) => Message[];
}

export interface CreateHttpTargetOptions extends BaseTargetOptions {
  url: string;
  headers?: HeadersInit;
  timeoutMs?: number;
  maxResponseBytes?: number;
  fetch?: typeof globalThis.fetch;
}

const DEFAULT_MAX_HTTP_RESPONSE_BYTES = 2 * 1024 * 1024;

function buildDescriptor(
  options: BaseTargetOptions,
  defaultModalities?: readonly EvalModality[],
): EvalTargetDescriptor {
  const modalities = options.modalities ?? defaultModalities;
  return {
    id: options.id,
    name: options.name,
    ...(options.description !== undefined ? { description: options.description } : {}),
    ...(modalities !== undefined ? { modalities: [...modalities] } : {}),
    ...(options.provider !== undefined ? { provider: options.provider } : {}),
    ...(options.model !== undefined ? { model: options.model } : {}),
    ...(options.metadata !== undefined ? { metadata: structuredClone(options.metadata) } : {}),
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isStandardSchema<T>(value: unknown): value is StandardSchemaV1<T> {
  return (
    typeof value === "object" &&
    value !== null &&
    "~standard" in value &&
    typeof (value as { "~standard"?: { validate?: unknown } })["~standard"]?.validate === "function"
  );
}

function isZodLikeSchema<T>(value: unknown): value is ZodLikeSchema<T> {
  return (
    typeof value === "object" &&
    value !== null &&
    "safeParse" in value &&
    typeof (value as { safeParse?: unknown }).safeParse === "function"
  );
}

function buildCaseMessages(evalCase: EvalCase, defaultSystemPrompt?: string): Message[] {
  const messages: Message[] = [];
  const systemPrompt = evalCase.input.systemPrompt ?? defaultSystemPrompt;

  if (evalCase.input.messages && evalCase.input.messages.length > 0) {
    const hasLeadingSystem = evalCase.input.messages[0]?.role === "system";
    if (systemPrompt !== undefined && !hasLeadingSystem) {
      messages.push({ role: "system", content: systemPrompt });
    }
    for (const msg of evalCase.input.messages) {
      if (msg.role === "tool") {
        messages.push({ role: "tool", toolCallId: "eval-tool", content: msg.content });
      } else if (msg.role === "assistant") {
        messages.push({ role: "assistant", content: msg.content });
      } else {
        messages.push({ role: msg.role, content: msg.content });
      }
    }
    if (evalCase.input.prompt !== undefined) {
      messages.push({ role: "user", content: evalCase.input.prompt });
    }
    return messages;
  }

  if (systemPrompt !== undefined) {
    messages.push({ role: "system", content: systemPrompt });
  }
  messages.push({ role: "user", content: evalCase.input.prompt ?? "" });
  return messages;
}

function safeParseJson(raw: string): unknown {
  try {
    return JSON.parse(raw);
  } catch {
    return raw;
  }
}

const TARGET_OUTPUT_KEYS: ReadonlySet<string> = new Set([
  "text",
  "json",
  "artifacts",
  "toolCalls",
  "refused",
  "latencyMs",
  "inputTokens",
  "outputTokens",
  "costUsd",
  "provider",
  "model",
  "metadata",
]);

const VALID_ARTIFACT_KINDS: ReadonlySet<EvalModality> = new Set([
  "text",
  "image",
  "audio",
  "video",
  "transition",
  "json",
  "trace",
]);

function isNonNegativeFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0;
}

function isEvalArtifact(value: unknown): value is EvalArtifact {
  return (
    isRecord(value) &&
    typeof value.kind === "string" &&
    VALID_ARTIFACT_KINDS.has(value.kind as EvalModality)
  );
}

function isEvalTargetToolCall(value: unknown): value is EvalTargetToolCall {
  return isRecord(value) && typeof value.name === "string";
}

function normalizeArtifacts(
  raw: unknown,
  fallback?: readonly EvalArtifact[],
): EvalArtifact[] | undefined {
  if (Array.isArray(raw)) {
    const valid = raw.filter(isEvalArtifact);
    if (valid.length > 0 || raw.length === 0) {
      return structuredClone(valid);
    }
    return fallback ? structuredClone([...fallback]) : undefined;
  }
  return fallback ? structuredClone([...fallback]) : undefined;
}

function normalizeToolCalls(raw: unknown): EvalTargetToolCall[] | undefined {
  if (!Array.isArray(raw)) {
    return undefined;
  }
  const valid = raw.filter(isEvalTargetToolCall);
  if (valid.length === 0 && raw.length > 0) {
    return undefined;
  }
  return structuredClone(valid);
}

function extractUsageMetrics(
  completion: Pick<Completion, "usage" | "route">,
  pricing: ProviderPricingTable,
): {
  inputTokens?: number;
  outputTokens?: number;
  costUsd?: number;
} {
  const inputTokens = completion.usage?.inputTokens;
  const outputTokens = completion.usage?.outputTokens;
  const costUsd =
    inputTokens !== undefined || outputTokens !== undefined
      ? estimateUsageCostUsd(
          completion.route.model,
          inputTokens ?? 0,
          outputTokens ?? 0,
          pricing,
          completion.usage?.cachedInputTokens,
        )
      : undefined;

  return {
    ...(inputTokens !== undefined ? { inputTokens } : {}),
    ...(outputTokens !== undefined ? { outputTokens } : {}),
    ...(costUsd !== undefined ? { costUsd } : {}),
  };
}

function normalizeTargetOutput(
  candidate: Record<string, unknown>,
  fallbackLatencyMs: number,
  fallbackArtifacts?: readonly EvalArtifact[],
): EvalTargetOutput {
  const latencyMs = isNonNegativeFiniteNumber(candidate.latencyMs)
    ? candidate.latencyMs
    : fallbackLatencyMs;

  const artifacts = normalizeArtifacts(candidate.artifacts, fallbackArtifacts);
  const toolCalls = normalizeToolCalls(candidate.toolCalls);

  return {
    ...(typeof candidate.text === "string" ? { text: candidate.text } : {}),
    ...(candidate.json !== undefined ? { json: structuredClone(candidate.json) } : {}),
    ...(artifacts !== undefined ? { artifacts } : {}),
    ...(toolCalls !== undefined ? { toolCalls } : {}),
    ...(typeof candidate.refused === "boolean" ? { refused: candidate.refused } : {}),
    latencyMs,
    ...(isNonNegativeFiniteNumber(candidate.inputTokens)
      ? { inputTokens: candidate.inputTokens }
      : {}),
    ...(isNonNegativeFiniteNumber(candidate.outputTokens)
      ? { outputTokens: candidate.outputTokens }
      : {}),
    ...(isNonNegativeFiniteNumber(candidate.costUsd) ? { costUsd: candidate.costUsd } : {}),
    ...(typeof candidate.provider === "string" ? { provider: candidate.provider } : {}),
    ...(typeof candidate.model === "string" ? { model: candidate.model } : {}),
    ...(isRecord(candidate.metadata) ? { metadata: structuredClone(candidate.metadata) } : {}),
  };
}

function mapUpstreamHttpError(status: number): EvalEngineError {
  if (status === 429) {
    return new EvalEngineError({
      code: "rate_limited",
      status: 429,
      message: "Target HTTP endpoint rate limited the request.",
      retryable: true,
    });
  }
  if (status === 408) {
    return new EvalEngineError({
      code: "timeout",
      status: 504,
      message: "Target HTTP request timed out.",
      retryable: true,
    });
  }
  if (status >= 500) {
    return new EvalEngineError({
      code: "internal",
      status: 502,
      message: "Target HTTP endpoint returned an upstream error.",
      retryable: true,
    });
  }
  return new EvalEngineError({
    code: "internal",
    status: 502,
    message: "Target HTTP endpoint rejected the request.",
    retryable: false,
  });
}

async function readResponseTextBounded(response: Response, maxBytes: number): Promise<string> {
  const contentLengthHeader = response.headers?.get("content-length") ?? null;
  if (contentLengthHeader !== null) {
    const declaredBytes = Number(contentLengthHeader);
    if (Number.isFinite(declaredBytes) && declaredBytes > maxBytes) {
      await response.body?.cancel().catch(() => {});
      throw new EvalEngineError({
        code: "payload_too_large",
        status: 413,
        message: `Target HTTP response exceeds maximum allowed size of ${maxBytes} bytes.`,
        retryable: false,
      });
    }
  }

  if (response.body && typeof response.body.getReader === "function") {
    const reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let totalBytes = 0;
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) {
          break;
        }
        if (value) {
          totalBytes += value.byteLength;
          if (totalBytes > maxBytes) {
            await reader.cancel().catch(() => {});
            throw new EvalEngineError({
              code: "payload_too_large",
              status: 413,
              message: `Target HTTP response exceeds maximum allowed size of ${maxBytes} bytes.`,
              retryable: false,
            });
          }
          chunks.push(value);
        }
      }
    } finally {
      reader.releaseLock();
    }
    return Buffer.concat(chunks, totalBytes).toString("utf8");
  }

  const text = await response.text();
  if (Buffer.byteLength(text, "utf8") > maxBytes) {
    throw new EvalEngineError({
      code: "payload_too_large",
      status: 413,
      message: `Target HTTP response exceeds maximum allowed size of ${maxBytes} bytes.`,
      retryable: false,
    });
  }
  return text;
}

/**
 * Wraps an arbitrary async or sync function as an `EvalTarget`, automatically
 * measuring `latencyMs` unless the callback provides an explicit value.
 */
export function createFunctionTarget(options: CreateFunctionTargetOptions): EvalTarget {
  const descriptor = buildDescriptor(options);

  return {
    descriptor,
    async execute(evalCase: EvalCase, ctx: EvalTargetContext): Promise<EvalTargetOutput> {
      const start = performance.now();
      const result = await options.execute(evalCase, ctx);
      const elapsed = Math.max(0, Math.round(performance.now() - start));
      return {
        ...result,
        latencyMs: result.latencyMs ?? elapsed,
      };
    },
  };
}

/**
 * Offline evaluation target that forwards pre-captured `input.variables.output`
 * and/or `input.artifacts` directly without invoking an LLM or network endpoint.
 */
export function createPassthroughTarget(options: CreatePassthroughTargetOptions): EvalTarget {
  const descriptor = buildDescriptor(options);

  return {
    descriptor,
    async execute(evalCase: EvalCase): Promise<EvalTargetOutput> {
      const start = performance.now();
      const rawOutput = evalCase.input.variables?.output;
      const inputArtifacts = evalCase.input.artifacts;
      const elapsed = Math.max(0, Math.round(performance.now() - start));

      if (typeof rawOutput === "string") {
        return {
          text: rawOutput,
          ...(inputArtifacts !== undefined ? { artifacts: structuredClone(inputArtifacts) } : {}),
          latencyMs: elapsed,
        };
      }

      if (isRecord(rawOutput)) {
        const keys = Object.keys(rawOutput);
        const isTargetOutputEnvelope =
          keys.length > 0 && keys.every((key) => TARGET_OUTPUT_KEYS.has(key));
        if (isTargetOutputEnvelope) {
          return normalizeTargetOutput(rawOutput, elapsed, inputArtifacts);
        }
        return {
          json: structuredClone(rawOutput),
          ...(inputArtifacts !== undefined ? { artifacts: structuredClone(inputArtifacts) } : {}),
          latencyMs: elapsed,
        };
      }

      if (rawOutput !== undefined) {
        return {
          json: structuredClone(rawOutput),
          ...(inputArtifacts !== undefined ? { artifacts: structuredClone(inputArtifacts) } : {}),
          latencyMs: elapsed,
        };
      }

      return {
        ...(inputArtifacts !== undefined ? { artifacts: structuredClone(inputArtifacts) } : {}),
        latencyMs: elapsed,
      };
    },
  };
}

/**
 * Target backed by `pelen/ai` `Router.complete`, mapping completion text, tool calls,
 * token usage, estimated USD cost, and resolved route metadata into `EvalTargetOutput`.
 */
export function createRouterPromptTarget(options: CreateRouterPromptTargetOptions): EvalTarget {
  const descriptor = buildDescriptor(options, ["text"]);
  const pricing = options.pricing ?? DEFAULT_MODEL_PRICING;

  return {
    descriptor,
    async execute(evalCase: EvalCase, ctx: EvalTargetContext): Promise<EvalTargetOutput> {
      const start = performance.now();
      const messages = options.buildMessages
        ? options.buildMessages(evalCase, ctx)
        : buildCaseMessages(evalCase, options.systemPrompt);

      const request: CompletionRequest = {
        messages,
        signal: ctx.signal,
        ...(options.provider !== undefined ? { provider: options.provider } : {}),
        ...(options.model !== undefined ? { model: options.model } : {}),
        ...(options.temperature !== undefined ? { temperature: options.temperature } : {}),
        ...(options.maxTokens !== undefined ? { maxTokens: options.maxTokens } : {}),
        ...(options.fallback !== undefined ? { fallback: options.fallback } : {}),
      };

      const completion = await options.router.complete(request);
      const latencyMs = Math.max(0, Math.round(performance.now() - start));

      const toolCalls: EvalTargetToolCall[] | undefined =
        completion.toolCalls.length > 0
          ? completion.toolCalls.map((tc) => ({
              id: tc.id,
              name: tc.name,
              args: safeParseJson(tc.arguments),
            }))
          : undefined;

      return {
        text: completion.text,
        ...(toolCalls !== undefined ? { toolCalls } : {}),
        ...(completion.finishReason === "content_filter" ? { refused: true } : {}),
        latencyMs,
        ...extractUsageMetrics(completion, pricing),
        provider: completion.route.provider,
        model: completion.route.model,
      };
    },
  };
}

/**
 * Target backed by `pelen/ai` `Router.completeObject`, bridging `StandardSchemaV1`
 * or Zod-like validators into `StructuredSchema<T>` and emitting an `EvalJsonArtifact`.
 */
export function createStructuredTarget<T = unknown>(
  options: CreateStructuredTargetOptions<T>,
): EvalTarget {
  const descriptor = buildDescriptor(options, ["json", "text"]);
  const pricing = options.pricing ?? DEFAULT_MODEL_PRICING;

  const structuredSchema: StructuredSchema<T> = {
    name: options.schemaName,
    jsonSchema: options.jsonSchema,
    async validate(value: unknown): Promise<T> {
      const validator = options.schema;
      if (validator === undefined) {
        return value as T;
      }
      if (typeof validator === "function") {
        return validator(value);
      }
      if (isStandardSchema<T>(validator)) {
        const result = await validator["~standard"].validate(value);
        if ("issues" in result && result.issues !== undefined) {
          const summary =
            result.issues.length > 0
              ? result.issues.map((issue) => issue.message).join("; ")
              : "Validation failed";
          throw new Error(`Schema validation failed for "${options.schemaName}": ${summary}`);
        }
        return result.value;
      }
      if (isZodLikeSchema<T>(validator)) {
        const parsed = validator.safeParse(value);
        if (!parsed.success) {
          throw new Error(`Schema validation failed for "${options.schemaName}".`);
        }
        return parsed.data;
      }
      return value as T;
    },
  };

  return {
    descriptor,
    async execute(evalCase: EvalCase, ctx: EvalTargetContext): Promise<EvalTargetOutput> {
      const start = performance.now();
      const messages = options.buildMessages
        ? options.buildMessages(evalCase, ctx)
        : buildCaseMessages(evalCase, options.systemPrompt);

      const request: StructuredRequest<T> = {
        messages,
        schema: structuredSchema,
        signal: ctx.signal,
        ...(options.modes !== undefined ? { modes: options.modes } : {}),
        ...(options.provider !== undefined ? { provider: options.provider } : {}),
        ...(options.model !== undefined ? { model: options.model } : {}),
        ...(options.temperature !== undefined ? { temperature: options.temperature } : {}),
        ...(options.maxTokens !== undefined ? { maxTokens: options.maxTokens } : {}),
        ...(options.fallback !== undefined ? { fallback: options.fallback } : {}),
      };

      const structured = await options.router.completeObject(request);
      const latencyMs = Math.max(0, Math.round(performance.now() - start));

      const serialized = JSON.stringify(structured.value);
      const jsonArtifact: EvalJsonArtifact = {
        kind: "json",
        value: structured.value,
        schemaName: options.schemaName,
      };

      const { completion } = structured;

      return {
        text: serialized,
        json: structured.value,
        artifacts: [jsonArtifact],
        latencyMs,
        ...extractUsageMetrics(completion, pricing),
        provider: completion.route.provider,
        model: completion.route.model,
      };
    },
  };
}

/**
 * Target that POSTs each case as JSON to a remote HTTP endpoint, enforces caller abort
 * and optional request timeout, and sanitizes non-2xx responses without leaking bodies.
 */
export function createHttpTarget(options: CreateHttpTargetOptions): EvalTarget {
  const descriptor = buildDescriptor(options);
  const fetchFn = options.fetch ?? globalThis.fetch;
  const maxResponseBytes =
    options.maxResponseBytes !== undefined &&
    Number.isFinite(options.maxResponseBytes) &&
    options.maxResponseBytes > 0
      ? Math.floor(options.maxResponseBytes)
      : DEFAULT_MAX_HTTP_RESPONSE_BYTES;

  return {
    descriptor,
    async execute(evalCase: EvalCase, ctx: EvalTargetContext): Promise<EvalTargetOutput> {
      const start = performance.now();
      const controller = new AbortController();
      let timedOut = false;
      let timer: ReturnType<typeof setTimeout> | undefined;

      const clearTimer = () => {
        if (timer !== undefined) {
          clearTimeout(timer);
          timer = undefined;
        }
      };

      const onParentAbort = () => {
        clearTimer();
        controller.abort(ctx.signal.reason ?? new DOMException("Aborted", "AbortError"));
      };

      if (ctx.signal.aborted) {
        onParentAbort();
      } else {
        ctx.signal.addEventListener("abort", onParentAbort, { once: true });
      }

      if (
        !controller.signal.aborted &&
        options.timeoutMs !== undefined &&
        Number.isFinite(options.timeoutMs) &&
        options.timeoutMs > 0
      ) {
        timer = setTimeout(() => {
          if (controller.signal.aborted) {
            return;
          }
          timedOut = true;
          controller.abort(new DOMException("Target HTTP request timed out", "TimeoutError"));
        }, options.timeoutMs);
      }

      try {
        if (ctx.signal.aborted) {
          throw new EvalEngineError({
            code: "cancelled",
            status: 499,
            message: "Target HTTP request was cancelled.",
            retryable: false,
          });
        }

        const headers = new Headers(options.headers);
        if (!headers.has("content-type")) {
          headers.set("content-type", "application/json");
        }

        const payload = {
          runId: ctx.runId,
          datasetId: ctx.datasetId,
          caseId: evalCase.id,
          caseIndex: ctx.caseIndex,
          ...(evalCase.externalId !== undefined ? { externalId: evalCase.externalId } : {}),
          input: evalCase.input,
          ...(ctx.targetParams !== undefined ? { targetParams: ctx.targetParams } : {}),
        };

        let response: Response;
        try {
          response = await fetchFn(options.url, {
            method: "POST",
            headers,
            body: JSON.stringify(payload),
            signal: controller.signal,
          });
        } catch {
          if (timedOut) {
            throw new EvalEngineError({
              code: "timeout",
              status: 504,
              message: "Target HTTP request timed out.",
              retryable: true,
            });
          }
          if (ctx.signal.aborted || controller.signal.aborted) {
            throw new EvalEngineError({
              code: "cancelled",
              status: 499,
              message: "Target HTTP request was cancelled.",
              retryable: false,
            });
          }
          throw new EvalEngineError({
            code: "internal",
            status: 502,
            message: "Target HTTP request failed.",
            retryable: true,
          });
        }

        if (!response.ok) {
          // Never read or surface raw upstream response bodies or statuses in error messages.
          await response.body?.cancel().catch(() => {});
          throw mapUpstreamHttpError(response.status);
        }

        let rawText: string;
        try {
          rawText = await readResponseTextBounded(response, maxResponseBytes);
        } catch (err) {
          if (err instanceof EvalEngineError) {
            throw err;
          }
          if (timedOut) {
            throw new EvalEngineError({
              code: "timeout",
              status: 504,
              message: "Target HTTP request timed out.",
              retryable: true,
            });
          }
          if (ctx.signal.aborted || controller.signal.aborted) {
            throw new EvalEngineError({
              code: "cancelled",
              status: 499,
              message: "Target HTTP request was cancelled.",
              retryable: false,
            });
          }
          throw new EvalEngineError({
            code: "internal",
            status: 502,
            message: "Target HTTP request failed.",
            retryable: true,
          });
        }

        let parsed: unknown;
        try {
          parsed = JSON.parse(rawText);
        } catch {
          throw new EvalEngineError({
            code: "internal",
            status: 502,
            message: "Target HTTP endpoint returned invalid JSON.",
            retryable: false,
          });
        }

        if (!isRecord(parsed)) {
          throw new EvalEngineError({
            code: "internal",
            status: 502,
            message: "Target HTTP endpoint must return a JSON object.",
            retryable: false,
          });
        }

        const elapsed = Math.max(0, Math.round(performance.now() - start));
        return normalizeTargetOutput(parsed, elapsed);
      } finally {
        clearTimer();
        ctx.signal.removeEventListener("abort", onParentAbort);
      }
    },
  };
}

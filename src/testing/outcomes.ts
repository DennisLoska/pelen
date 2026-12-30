import { PelenError } from "../ai/errors.js";
import type {
  Completion,
  EmbeddingTransportRequest,
  EmbeddingTransportResult,
  ErrorCode,
  FinishReason,
  Route,
  StreamEvent,
  ToolCall,
  TranscriptionResult,
  TranscriptionTransportRequest,
  TransportRequest,
  Usage,
} from "../ai/types.js";

declare const outcomeBrand: unique symbol;

/** Every Script Outcome kind; recorded as `ScriptedCall.outcome`. */
export type ScriptOutcomeKind =
  | "reply.text"
  | "reply.stream"
  | "reply.toolCalls"
  | "reply.object"
  | "reply.invalidJson"
  | "reply.transcript"
  | "reply.embedding"
  | "fail.rateLimited"
  | "fail.unavailable"
  | "fail.timeout"
  | "fail.auth"
  | "fail.policy"
  | "fail.invalidOutput"
  | "fail.streamCut"
  | "fail.hang"
  | "fail.error";

/** A frozen, branded description of how one scripted attempt resolves. Build it with `reply.*` or `fail.*`. */
export interface ScriptOutcome {
  /** Builder that produced the outcome. */
  readonly kind: ScriptOutcomeKind;
  /** Type-only brand identifying outcomes created by the Testing Kit builders. */
  readonly [outcomeBrand]: true;
}

/** Shared options for every `reply.*` builder. */
export interface ReplyOptions {
  /** Token usage on the Completion and the stream `finish` event. @default undefined */
  readonly usage?: Usage;
  /**
   * Finish reason reported by the Completion and the final stream event.
   * @default undefined — `"tool_calls"` for `reply.toolCalls` and streams containing tool calls, otherwise `"stop"`.
   */
  readonly finishReason?: FinishReason;
  /** Reasoning text, streamed as one `reasoning-delta` before any other chunk. @default undefined */
  readonly reasoning?: string;
}

/** Options for `reply.text`. */
export interface TextReplyOptions extends ReplyOptions {
  /** Characters per `text-delta` event; a positive integer or `Infinity`. @default Infinity */
  readonly chunkSize?: number;
}

/** Options for `reply.toolCalls`. */
export interface ToolCallsReplyOptions extends ReplyOptions {
  /** Assistant text emitted before the tool calls. @default undefined */
  readonly text?: string;
}

/** Options for `reply.transcript`. */
export interface TranscriptReplyOptions {
  /** Detected or reported language code on the {@link TranscriptionResult}. @default undefined */
  readonly language?: string;
  /** Audio duration in seconds on the {@link TranscriptionResult}. @default undefined */
  readonly durationSec?: number;
  /** Token usage on the {@link TranscriptionResult}. @default undefined */
  readonly usage?: Usage;
}

/** Options for `reply.embedding`. */
export interface EmbeddingReplyOptions {
  /** Token usage reported by the provider; the Router always reports `outputTokens: 0`. @default undefined */
  readonly usage?: Usage;
}

/** A tool call to script; `arguments` that are not strings are JSON-encoded. */
export interface ScriptedToolCall {
  /** Tool name. */
  readonly name: string;
  /** Tool arguments (string JSON or any JSON-serializable value). @default {} */
  readonly arguments?: unknown;
  /** Tool call id. @default undefined — generated as `call_1`, `call_2`, etc. in tool call order. */
  readonly id?: string;
}

/** A non-text chunk for `reply.stream`. */
export type StreamChunk =
  | {
      /** Text emitted as one `reasoning-delta` event. */
      readonly reasoning: string;
    }
  | {
      /** Call emitted as one `tool-call` event. */
      readonly toolCall: ScriptedToolCall;
    };

/** Options for `fail.rateLimited`. */
export interface RateLimitedOptions {
  /**
   * Retry-After hint in milliseconds, capped by `maxCooldownMs` when the Router applies a Cooldown.
   * @default undefined — the Router uses its policy's `defaultCooldownMs`.
   */
  readonly retryAfterMs?: number;
  /** HTTP status on the error. @default 429 */
  readonly status?: number;
}

/** Options for status-carrying `fail.*` builders. */
export interface FailStatusOptions {
  /**
   * HTTP status on the error.
   * @default undefined — `fail.unavailable` uses 503, `fail.auth` uses 401 and `fail.policy` uses 400.
   */
  readonly status?: number;
}

/** Options for `fail.streamCut`. */
export interface StreamCutOptions {
  /** Error code thrown when the stream breaks. @default "provider_unavailable" */
  readonly code?: ErrorCode;
}

type StreamPiece =
  | { readonly type: "text"; readonly text: string }
  | { readonly type: "reasoning"; readonly text: string }
  | { readonly type: "tool"; readonly call: ToolCall };

interface ReplySpec {
  readonly type: "reply";
  readonly text: string;
  readonly reasoning?: string;
  readonly toolCalls: readonly ToolCall[];
  readonly finishReason: FinishReason;
  readonly usage?: Usage;
  readonly pieces: readonly StreamPiece[];
}
interface TranscriptSpec {
  readonly type: "transcript";
  readonly text: string;
  readonly language?: string;
  readonly durationSec?: number;
  readonly usage?: Usage;
}
interface EmbeddingSpec {
  readonly type: "embedding";
  readonly vectors: readonly (readonly number[])[];
  /** One vector was given: repeat it for every input text. */
  readonly repeat: boolean;
  readonly usage?: Usage;
}
interface FailSpec {
  readonly type: "fail";
  readonly error: () => unknown;
}
interface CutSpec {
  readonly type: "cut";
  readonly partial: readonly string[];
  readonly code: ErrorCode;
}
interface HangSpec {
  readonly type: "hang";
}
type OutcomeSpec = ReplySpec | TranscriptSpec | EmbeddingSpec | FailSpec | CutSpec | HangSpec;

const ERROR_CODES = [
  "rate_limited",
  "provider_unavailable",
  "timeout",
  "aborted",
  "auth",
  "policy",
  "invalid_request",
  "unsupported_capability",
  "model_not_allowed",
  "route_unresolved",
  "invalid_output",
  "routes_exhausted",
  "configuration",
  "internal",
] as const satisfies readonly ErrorCode[];
const everyErrorCodeListed: [Exclude<ErrorCode, (typeof ERROR_CODES)[number]>] extends [never] ? true : false = true;
void everyErrorCodeListed;

function isErrorCode(value: string): value is ErrorCode {
  return (ERROR_CODES as readonly string[]).includes(value);
}

const specs = new WeakMap<object, OutcomeSpec>();

function outcome(kind: ScriptOutcomeKind, spec: OutcomeSpec): ScriptOutcome {
  const value = Object.freeze({ kind }) as ScriptOutcome;
  specs.set(value, Object.freeze(spec));
  return value;
}

/**
 * Whether `value` was built by `reply.*` or `fail.*` (internal; not part of the Entry Point).
 * @param value - Any value.
 * @returns `true` for Script Outcomes.
 */
export function isScriptOutcome(value: unknown): value is ScriptOutcome {
  return typeof value === "object" && value !== null && specs.has(value);
}

function specOf(value: ScriptOutcome): OutcomeSpec {
  const spec = specs.get(value);
  if (spec === undefined) {
    throw new TypeError("expected a ScriptOutcome built with reply.* or fail.*");
  }
  return spec;
}

function chunkText(text: string, chunkSize: number): string[] {
  if (chunkSize !== Infinity && (!Number.isInteger(chunkSize) || chunkSize <= 0)) {
    throw new RangeError(`reply.text: chunkSize must be a positive integer or Infinity (received ${String(chunkSize)})`);
  }
  if (text.length === 0) return [];
  if (chunkSize === Infinity) return [text];
  const chunks: string[] = [];
  for (let index = 0; index < text.length; index += chunkSize) chunks.push(text.slice(index, index + chunkSize));
  return chunks;
}

function toToolCall(call: ScriptedToolCall, index: number): ToolCall {
  if (typeof call !== "object" || call === null || typeof call.name !== "string" || call.name.length === 0) {
    throw new TypeError("scripted tool calls need a non-empty name");
  }
  const args: unknown = typeof call.arguments === "string" ? call.arguments : JSON.stringify(call.arguments ?? {});
  if (typeof args !== "string") {
    throw new TypeError(`scripted tool call "${call.name}" has arguments that are not JSON-serializable`);
  }
  return { id: call.id ?? `call_${index + 1}`, name: call.name, arguments: args };
}

function replySpec(pieces: readonly StreamPiece[], options: ReplyOptions, defaultFinish: FinishReason): ReplySpec {
  const all: StreamPiece[] =
    options.reasoning !== undefined && options.reasoning.length > 0
      ? [{ type: "reasoning", text: options.reasoning }, ...pieces]
      : [...pieces];
  let text = "";
  let reasoning = "";
  const toolCalls: ToolCall[] = [];
  for (const piece of all) {
    if (piece.type === "text") text += piece.text;
    else if (piece.type === "reasoning") reasoning += piece.text;
    else toolCalls.push(piece.call);
  }
  return {
    type: "reply",
    text,
    toolCalls,
    pieces: all,
    finishReason: options.finishReason ?? defaultFinish,
    ...(reasoning.length > 0 ? { reasoning } : {}),
    ...(options.usage !== undefined ? { usage: { ...options.usage } } : {}),
  };
}

function statusOf(options: FailStatusOptions, fallback: number): number {
  const status = options.status ?? fallback;
  if (!Number.isInteger(status)) throw new RangeError(`status must be an integer HTTP status (received ${String(status)})`);
  return status;
}

/** Successful outcome builders (see {@link reply}). */
export interface ReplyBuilders {
  /**
   * Plain text, split into `text-delta` chunks when streamed.
   * @param text - Assistant text.
   * @param options - Usage, finish reason, reasoning and chunk size.
   * @returns A reply outcome.
   * @remarks Throws a `TypeError` for non-string text or a `RangeError` when `chunkSize` is neither a positive integer nor `Infinity`.
   */
  text(text: string, options?: TextReplyOptions): ScriptOutcome;
  /**
   * Explicit stream chunks: strings become `text-delta`, `{ reasoning }` becomes `reasoning-delta`,
   * `{ toolCall }` becomes `tool-call`. `complete()` concatenates them.
   * @param chunks - Ordered chunks.
   * @param options - Usage, finish reason and leading reasoning.
   * @returns A reply outcome.
   * @remarks Throws a `TypeError` when a tool call has no name or non-serializable arguments.
   */
  stream(chunks: readonly (string | StreamChunk)[], options?: ReplyOptions): ScriptOutcome;
  /**
   * Tool calls with `finishReason: "tool_calls"`.
   * @param calls - Tool calls in order.
   * @param options - Optional leading text, usage, finish reason and reasoning.
   * @returns A reply outcome.
   * @remarks Throws a `TypeError` when a tool call has no name or non-serializable arguments.
   */
  toolCalls(calls: readonly ScriptedToolCall[], options?: ToolCallsReplyOptions): ScriptOutcome;
  /**
   * `JSON.stringify(value)` as text, for `completeObject()` (the caller's schema still validates it).
   * @param value - JSON-serializable value.
   * @param options - Usage, finish reason and reasoning.
   * @returns A reply outcome.
   * @remarks Throws a `TypeError` when `value` is not JSON-serializable.
   */
  object(value: unknown, options?: ReplyOptions): ScriptOutcome;
  /**
   * Malformed JSON text, so `completeObject()` raises `invalid_output` exactly like a real model.
   * @param raw - The text to return. @default "{not json"
   * @param options - Usage, finish reason and reasoning.
   * @returns A reply outcome.
   */
  invalidJson(raw?: string, options?: ReplyOptions): ScriptOutcome;
  /**
   * Speech-to-text transcript for `router.transcribe()`.
   * @param text - Transcribed text.
   * @param options - Optional language, duration in seconds, and token usage.
   * @returns A transcript reply outcome.
   * @remarks Throws a `TypeError` for non-string text or a `RangeError` when `durationSec` is negative or non-finite.
   */
  transcript(text: string, options?: TranscriptReplyOptions): ScriptOutcome;
  /**
   * Vectors for `router.embed()`: one vector repeated for every input text, or one vector per text.
   * @param vectors - A single vector, or a list with one vector per input text.
   * @param options - Optional token usage.
   * @returns An embedding reply outcome.
   * @remarks Throws a `TypeError` for an empty list or anything other than arrays of numbers. A list
   * whose length differs from the input raises `invalid_output`, like a misbehaving provider. Only
   * `router.embed()` accepts this outcome; any other call records a script violation.
   */
  embedding(vectors: readonly number[] | readonly (readonly number[])[], options?: EmbeddingReplyOptions): ScriptOutcome;
}

/** Failure outcome builders (see {@link fail}). Every failure throws a real `PelenError`. */
export interface FailBuilders {
  /**
   * `PelenError("rate_limited")`; falls back and sets a cooldown of `retryAfterMs` (else the policy default).
   * @param options - Retry-After hint and status.
   * @returns A failure outcome.
   * @remarks Throws a `RangeError` when `retryAfterMs` is negative or not finite, or `status` is not an integer.
   */
  rateLimited(options?: RateLimitedOptions): ScriptOutcome;
  /**
   * `PelenError("provider_unavailable")` (status 503 by default); falls back and cools down.
   * @param options - Status.
   * @returns A failure outcome.
   * @remarks Throws a `RangeError` when `status` is not an integer.
   */
  unavailable(options?: FailStatusOptions): ScriptOutcome;
  /**
   * An instant `PelenError("timeout")`; falls back, no cooldown under the default policy.
   * @returns A failure outcome.
   */
  timeout(): ScriptOutcome;
  /**
   * `PelenError("auth")` (status 401 by default); falls back on unpinned ladders without a Cooldown and stays terminal on Pinned Routes under the default policy.
   * @param options - Status.
   * @returns A failure outcome.
   * @remarks Throws a `RangeError` when `status` is not an integer.
   */
  auth(options?: FailStatusOptions): ScriptOutcome;
  /**
   * `PelenError("policy")` (status 400 by default); never falls back under the default policy.
   * @param options - Status.
   * @returns A failure outcome.
   * @remarks Throws a `RangeError` when `status` is not an integer.
   */
  policy(options?: FailStatusOptions): ScriptOutcome;
  /**
   * A transport-raised `PelenError("invalid_output")`; proves the Router refuses to fall back on it.
   * @returns A failure outcome.
   */
  invalidOutput(): ScriptOutcome;
  /**
   * A Stream Cut. With partial text the stream emits `start` + `text-delta`s and is committed, so the
   * Router records the failure (cooldown when the code is in `cooldownOn`) and rethrows without
   * fallback. With `[]` it fails before any event, allowing Fallback if the policy permits it.
   * The Transport's `complete()` rejects with a `PelenError` carrying the code.
   * @param partial - Text chunk(s) emitted before the cut. @default "partial"
   * @param options - Error code.
   * @returns A failure outcome.
   * @remarks Throws a `TypeError` when `options.code` is not an `ErrorCode`.
   */
  streamCut(partial?: string | readonly string[], options?: StreamCutOptions): ScriptOutcome;
  /**
   * Never settles until the attempt signal aborts (provider/request timeout or caller cancel).
   * @returns A failure outcome.
   */
  hang(): ScriptOutcome;
  /**
   * Throws a specific value: a `PelenError` as-is, an `ErrorCode` string as `new PelenError(code)`,
   * anything else verbatim (the Router masks it as `internal`).
   * @param error - The value to throw.
   * @returns A failure outcome.
   */
  error(error: unknown): ScriptOutcome;
}

const replyBuilders: ReplyBuilders = {
  text(text, options = {}) {
    if (typeof text !== "string") throw new TypeError("reply.text: text must be a string");
    const pieces = chunkText(text, options.chunkSize ?? Infinity).map((chunk): StreamPiece => ({ type: "text", text: chunk }));
    return outcome("reply.text", replySpec(pieces, options, "stop"));
  },
  stream(chunks, options = {}) {
    const pieces: StreamPiece[] = [];
    let tools = 0;
    for (const chunk of chunks) {
      if (typeof chunk === "string") pieces.push({ type: "text", text: chunk });
      else if ("reasoning" in chunk) pieces.push({ type: "reasoning", text: chunk.reasoning });
      else pieces.push({ type: "tool", call: toToolCall(chunk.toolCall, tools++) });
    }
    return outcome("reply.stream", replySpec(pieces, options, tools > 0 ? "tool_calls" : "stop"));
  },
  toolCalls(calls, options = {}) {
    const pieces: StreamPiece[] = options.text !== undefined && options.text.length > 0 ? [{ type: "text", text: options.text }] : [];
    calls.forEach((call, index) => pieces.push({ type: "tool", call: toToolCall(call, index) }));
    return outcome("reply.toolCalls", replySpec(pieces, options, "tool_calls"));
  },
  object(value, options = {}) {
    let text: unknown;
    try {
      text = JSON.stringify(value);
    } catch (error) {
      throw new TypeError("reply.object: value must be JSON-serializable", { cause: error });
    }
    if (typeof text !== "string") throw new TypeError("reply.object: value must be JSON-serializable");
    return outcome("reply.object", replySpec([{ type: "text", text }], options, "stop"));
  },
  invalidJson(raw = "{not json", options = {}) {
    return outcome("reply.invalidJson", replySpec(raw.length > 0 ? [{ type: "text", text: raw }] : [], options, "stop"));
  },
  transcript(text, options = {}) {
    if (typeof text !== "string") throw new TypeError("reply.transcript: text must be a string");
    if (
      options.durationSec !== undefined &&
      (typeof options.durationSec !== "number" || !Number.isFinite(options.durationSec) || options.durationSec < 0)
    ) {
      throw new RangeError(
        `reply.transcript: durationSec must be a finite, non-negative number (received ${String(options.durationSec)})`,
      );
    }
    return outcome("reply.transcript", {
      type: "transcript",
      text,
      ...(options.language !== undefined ? { language: options.language } : {}),
      ...(options.durationSec !== undefined ? { durationSec: options.durationSec } : {}),
      ...(options.usage !== undefined ? { usage: { ...options.usage } } : {}),
    });
  },
  embedding(vectors, options = {}) {
    const isVector = (value: unknown): value is readonly number[] =>
      Array.isArray(value) && value.length > 0 && value.every((entry) => typeof entry === "number");
    const repeat = isVector(vectors);
    const list = (repeat ? [vectors] : vectors) as readonly (readonly number[])[];
    if (!Array.isArray(list) || list.length === 0 || !list.every(isVector)) {
      throw new TypeError("reply.embedding: vectors must be a non-empty number array or a list of them");
    }
    return outcome("reply.embedding", {
      type: "embedding",
      vectors: list.map((vector) => [...vector]),
      repeat,
      ...(options.usage !== undefined ? { usage: { ...options.usage } } : {}),
    });
  },
};

/**
 * Whether an outcome can answer a call: embeddings only answer `embed()`, and `embed()` only accepts
 * embeddings or failures (internal).
 * @param value - Script Outcome.
 * @param method - Transport method that was called.
 * @returns `true` when the outcome fits.
 */
export function answers(value: ScriptOutcome, method: string): boolean {
  const { type } = specOf(value);
  if (type === "fail" || type === "cut" || type === "hang") return true;
  return (type === "embedding") === (method === "embed");
}

const failBuilders: FailBuilders = {
  rateLimited(options = {}) {
    const status = statusOf(options, 429);
    const retryAfterMs = options.retryAfterMs;
    if (retryAfterMs !== undefined && (!Number.isFinite(retryAfterMs) || retryAfterMs < 0)) {
      throw new RangeError(`fail.rateLimited: retryAfterMs must be a finite, non-negative number (received ${String(retryAfterMs)})`);
    }
    return outcome("fail.rateLimited", {
      type: "fail",
      error: () => new PelenError("rate_limited", { status, ...(retryAfterMs !== undefined ? { retryAfterMs } : {}) }),
    });
  },
  unavailable(options = {}) {
    const status = statusOf(options, 503);
    return outcome("fail.unavailable", { type: "fail", error: () => new PelenError("provider_unavailable", { status }) });
  },
  timeout() {
    return outcome("fail.timeout", { type: "fail", error: () => new PelenError("timeout") });
  },
  auth(options = {}) {
    const status = statusOf(options, 401);
    return outcome("fail.auth", { type: "fail", error: () => new PelenError("auth", { status }) });
  },
  policy(options = {}) {
    const status = statusOf(options, 400);
    return outcome("fail.policy", { type: "fail", error: () => new PelenError("policy", { status }) });
  },
  invalidOutput() {
    return outcome("fail.invalidOutput", { type: "fail", error: () => new PelenError("invalid_output") });
  },
  streamCut(partial = "partial", options = {}) {
    const code = options.code ?? "provider_unavailable";
    if (typeof code !== "string" || !isErrorCode(code)) throw new TypeError(`fail.streamCut: unknown error code ${JSON.stringify(code)}`);
    const pieces = typeof partial === "string" ? [partial] : [...partial];
    return outcome("fail.streamCut", { type: "cut", partial: pieces, code });
  },
  hang() {
    return outcome("fail.hang", { type: "hang" });
  },
  error(error) {
    const make =
      error instanceof PelenError
        ? () => error
        : typeof error === "string" && isErrorCode(error)
          ? () => new PelenError(error)
          : () => error;
    return outcome("fail.error", { type: "fail", error: make });
  },
};

/**
 * Successful Script Outcomes. Each renders for both `complete()` and `stream()`.
 *
 * @example
 * ```ts
 * import { createTestRouter, reply, scriptedProvider } from "@pelen/kit/testing";
 *
 * const t = createTestRouter({
 *   providers: [
 *     scriptedProvider("openai", [reply.text("Hello", { chunkSize: 2 }), reply.toolCalls([{ name: "lookup", arguments: { q: "pelen" } }])]),
 *   ],
 * });
 * const first = await t.router.complete({ messages: [{ role: "user", content: "hi" }] });
 * console.log(first.text); // "Hello"
 * ```
 */
export const reply: ReplyBuilders = Object.freeze(replyBuilders);

/**
 * Failure Script Outcomes for exercising Fallback, Cooldown and Retry policies.
 * The classified failures throw a `PelenError`. Use `fail.error` to throw an arbitrary value
 * or `fail.hang` to wait for the attempt signal to abort.
 *
 * @example
 * ```ts
 * import { createTestRouter, expectRoutes, fail, reply, scriptedProvider } from "@pelen/kit/testing";
 *
 * const t = createTestRouter({
 *   providers: [
 *     scriptedProvider("openai", [fail.rateLimited({ retryAfterMs: 30_000 })]),
 *     scriptedProvider("anthropic", [reply.text("fallback")]),
 *   ],
 * });
 * const completion = await t.router.complete({ messages: [{ role: "user", content: "hi" }] });
 * expectRoutes(completion).toHaveFailedWith("openai", "rate_limited").toHaveSucceededOn("anthropic");
 * ```
 */
export const fail: FailBuilders = Object.freeze(failBuilders);

function completionOf(spec: ReplySpec, route: Route): Completion {
  return {
    route: { provider: route.provider, model: route.model },
    text: spec.text,
    ...(spec.reasoning !== undefined ? { reasoning: spec.reasoning } : {}),
    toolCalls: spec.toolCalls.map((call) => ({ ...call })),
    finishReason: spec.finishReason,
    ...(spec.usage !== undefined ? { usage: { ...spec.usage } } : {}),
  };
}

function untilAborted(signal: AbortSignal): Promise<never> {
  return new Promise<never>((_resolve, reject) => {
    if (signal.aborted) {
      reject(signal.reason);
      return;
    }
    signal.addEventListener("abort", () => reject(signal.reason), { once: true });
  });
}

/**
 * Renders an outcome as a Transport `complete()` result (internal).
 * @param value - Script Outcome.
 * @param request - Transport request (route and attempt signal).
 * @returns The Completion for reply outcomes.
 * @throws The outcome's `PelenError` (or scripted value) for failure outcomes.
 */
export async function renderComplete(value: ScriptOutcome, request: TransportRequest): Promise<Completion> {
  const spec = specOf(value);
  switch (spec.type) {
    case "reply":
      return completionOf(spec, request.route);
    case "transcript":
      return {
        route: { provider: request.route.provider, model: request.route.model },
        text: spec.text,
        toolCalls: [],
        finishReason: "stop",
        ...(spec.usage !== undefined ? { usage: { ...spec.usage } } : {}),
      };
    case "embedding":
      throw new PelenError("internal");
    case "fail":
      throw spec.error();
    case "cut":
      throw new PelenError(spec.code);
    case "hang":
      return untilAborted(request.signal);
  }
}

/**
 * Renders an outcome as a Transport `transcribe()` result (internal).
 * @param value - Script Outcome.
 * @param request - Transcription transport request (route and attempt signal).
 * @returns The TranscriptionResult for transcript or reply outcomes.
 * @throws The outcome's `PelenError` (or scripted value) for failure outcomes.
 */
export async function renderTranscribe(
  value: ScriptOutcome,
  request: TranscriptionTransportRequest,
): Promise<TranscriptionResult> {
  const spec = specOf(value);
  switch (spec.type) {
    case "transcript":
      return {
        text: spec.text,
        route: { provider: request.route.provider, model: request.route.model },
        ...(spec.language !== undefined ? { language: spec.language } : {}),
        ...(spec.durationSec !== undefined ? { durationSec: spec.durationSec } : {}),
        ...(spec.usage !== undefined ? { usage: { ...spec.usage } } : {}),
      };
    case "reply":
      return {
        text: spec.text,
        route: { provider: request.route.provider, model: request.route.model },
        ...(spec.usage !== undefined ? { usage: { ...spec.usage } } : {}),
      };
    case "embedding":
      throw new PelenError("internal");
    case "fail":
      throw spec.error();
    case "cut":
      throw new PelenError(spec.code);
    case "hang":
      return untilAborted(request.signal);
  }
}

/**
 * Renders an outcome as a Transport `embed()` result (internal).
 * @param value - Script Outcome.
 * @param request - Embedding transport request (texts and attempt signal).
 * @returns The vectors for embedding outcomes.
 * @throws The outcome's `PelenError` (or scripted value) for failure outcomes.
 */
export async function renderEmbed(
  value: ScriptOutcome,
  request: EmbeddingTransportRequest,
): Promise<EmbeddingTransportResult> {
  const spec = specOf(value);
  switch (spec.type) {
    case "embedding":
      return {
        embeddings: spec.repeat ? request.input.map(() => [...spec.vectors[0]!]) : spec.vectors.map((vector) => [...vector]),
        ...(spec.usage !== undefined ? { usage: { ...spec.usage } } : {}),
      };
    case "reply":
    case "transcript":
      throw new PelenError("internal");
    case "fail":
      throw spec.error();
    case "cut":
      throw new PelenError(spec.code);
    case "hang":
      return untilAborted(request.signal);
  }
}

/**
 * Renders an outcome as Transport `stream()` events (internal).
 * @param value - Script Outcome.
 * @param request - Transport request (route and attempt signal).
 * @returns An async generator of Router stream events.
 */
export async function* renderStream(value: ScriptOutcome, request: TransportRequest): AsyncGenerator<StreamEvent> {
  const spec = specOf(value);
  switch (spec.type) {
    case "reply": {
      yield { type: "start", route: { provider: request.route.provider, model: request.route.model } };
      for (const piece of spec.pieces) {
        if (piece.type === "text") yield { type: "text-delta", text: piece.text };
        else if (piece.type === "reasoning") yield { type: "reasoning-delta", text: piece.text };
        else yield { type: "tool-call", toolCall: { ...piece.call } };
      }
      yield {
        type: "finish",
        route: { provider: request.route.provider, model: request.route.model },
        reason: spec.finishReason,
        ...(spec.usage !== undefined ? { usage: { ...spec.usage } } : {}),
      };
      return;
    }
    case "transcript": {
      yield { type: "start", route: { provider: request.route.provider, model: request.route.model } };
      if (spec.text.length > 0) yield { type: "text-delta", text: spec.text };
      yield {
        type: "finish",
        route: { provider: request.route.provider, model: request.route.model },
        reason: "stop",
        ...(spec.usage !== undefined ? { usage: { ...spec.usage } } : {}),
      };
      return;
    }
    case "embedding":
      throw new PelenError("internal");
    case "fail":
      throw spec.error();
    case "cut": {
      if (spec.partial.length > 0) {
        yield { type: "start", route: { provider: request.route.provider, model: request.route.model } };
        for (const text of spec.partial) yield { type: "text-delta", text };
      }
      throw new PelenError(spec.code);
    }
    case "hang":
      await untilAborted(request.signal);
  }
}

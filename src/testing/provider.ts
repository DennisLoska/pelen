import type {
  CompletionRequest,
  CustomProviderConfig,
  EmbeddingTransportRequest,
  ModelDefinition,
  ProviderId,
  Route,
  SharedProviderConfig,
  StreamEvent,
  TranscriptionTransportRequest,
  Transport,
} from "../ai/types.js";
import { PelenAssertionError, PelenScriptError } from "./errors.js";
import {
  answers,
  isScriptOutcome,
  renderComplete,
  renderEmbed,
  renderStream,
  renderTranscribe,
  type ScriptOutcome,
} from "./outcomes.js";

/** Snapshot of transcription payload metadata recorded on a {@link ScriptedCallInfo}. */
export interface ScriptedTranscriptionSnapshot {
  /** Byte length of the submitted audio payload. */
  readonly byteLength: number;
  /** Normalized lowercase audio MIME type. */
  readonly mimeType: string;
  /** Filename hint sent to the Transport. */
  readonly filename: string;
  /** Optional language hint sent to the Transport. */
  readonly language?: string;
  /** Optional prompt hint sent to the Transport. */
  readonly prompt?: string;
}

/** Snapshot of an embedding request recorded on a {@link ScriptedCallInfo}. */
export interface ScriptedEmbeddingSnapshot {
  /** Texts sent to the Transport, always as a list. */
  readonly input: readonly string[];
  /** Requested vector length, when the caller set one. */
  readonly dimensions?: number;
}

/** Facts about one scripted call, passed to script functions. */
export interface ScriptedCallInfo {
  /** Zero-based position of the call on this provider. */
  readonly index: number;
  /** Router method that reached the Transport. */
  readonly method: "complete" | "stream" | "transcribe" | "embed";
  /** Route the Router attempted. */
  readonly route: Route;
  /** Deep-frozen `structuredClone` of the completion request, without `signal` (empty messages for transcription and embedding calls). */
  readonly request: Readonly<CompletionRequest>;
  /** Frozen transcription metadata snapshot when `method` is `"transcribe"`. */
  readonly transcription?: ScriptedTranscriptionSnapshot;
  /** Frozen embedding snapshot when `method` is `"embed"`. */
  readonly embedding?: ScriptedEmbeddingSnapshot;
  /** Merged headers the Router sent to the Transport. */
  readonly headers: Readonly<Record<string, string>>;
}

/** A recorded call on a Scripted Provider. */
export interface ScriptedCall extends ScriptedCallInfo {
  /** Kind of the Script Outcome that answered, or `"violation"` when the script was exhausted or threw. */
  readonly outcome: string;
  /** Whether the attempt signal had aborted when the outcome settled. */
  readonly aborted: boolean;
  /** Whether the outcome has settled (resolved, rejected, or the stream ended). */
  readonly settled: boolean;
  /** `false` when the request could not be structured-cloned and was copied shallowly. */
  readonly cloned: boolean;
}

/** An ordered outcome queue, or a function choosing one outcome per call. */
export type Script = readonly ScriptOutcome[] | ((call: ScriptedCallInfo) => ScriptOutcome);

/** A per-model outcome queue created by {@link scriptedModel}. */
export interface ScriptedModel {
  /** Model id the queue answers for. */
  readonly model: string;
  /** The model's script. */
  readonly script: Script;
  /** Catalog definition advertised through `models` / `listModels()`. */
  readonly definition: ModelDefinition;
}

/** Options for {@link scriptedProvider}; every `SharedProviderConfig` field except `id`, `defaultModel`, `models` and `fetch` passes through. */
export interface ScriptedProviderOptions extends Omit<SharedProviderConfig, "id" | "defaultModel" | "models" | "fetch"> {
  /**
   * Model used when a request names none.
   * @default undefined — uses the first scripted Model's id, or `"test-model"` when there are no models.
   */
  readonly defaultModel?: string;
  /** Per-model queues; they also populate `models` and `listModels()`. A model without a queue uses the provider queue. @default [] */
  readonly models?: readonly ScriptedModel[];
  /**
   * Optional dedicated Script Outcome queue (or function) for `router.transcribe()` calls,
   * independent of the completion/stream queue.
   * @default undefined
   * Shares the provider or per-model queue.
   */
  readonly transcription?: Script;
  /**
   * Whether the Scripted Provider exposes `Transport.transcribe`. Set `false` to simulate a
   * provider without speech-to-text capability.
   * @default true
   */
  readonly supportsTranscription?: boolean;
  /**
   * Optional dedicated Script Outcome queue (or function) for `router.embed()` calls.
   * @default undefined
   * Shares the provider or per-model queue.
   */
  readonly embedding?: Script;
  /**
   * Whether the Scripted Provider exposes `Transport.embed`. Set `false` to simulate a provider
   * without an embeddings API.
   * @default true
   */
  readonly supportsEmbedding?: boolean;
  /** When a queue runs dry: record a `PelenScriptError` and fail the call, or repeat the last outcome. @default "throw" */
  readonly whenExhausted?: "throw" | "repeat-last";
}

/** A real `custom()` provider config whose Transport replays Script Outcomes and records every call. */
export interface ScriptedProvider extends CustomProviderConfig {
  /** Every call the Transport received, in order (a copy). */
  readonly calls: readonly ScriptedCall[];
  /** Outcomes still queued across the provider queue and all model queues. */
  readonly remaining: number;
  /** Script misuse recorded so far (exhausted or throwing scripts). */
  readonly violations: readonly PelenScriptError[];
  /**
   * Appends outcomes to the provider queue.
   * @param outcomes - Script Outcomes.
   * @remarks Throws a `TypeError` when an entry is not a Script Outcome.
   */
  enqueue(...outcomes: ScriptOutcome[]): void;
  /**
   * Asserts every queued outcome was consumed and no violation was recorded.
   * @throws {@link PelenAssertionError} Listing unconsumed outcome kinds and violations.
   */
  assertConsumed(): void;
}

const DEFAULT_MODEL = "test-model";
/** Scripted Providers keyed by their Transport, which survives spread copies such as `{ ...provider, timeoutMs }`. */
const scriptedProviders = new WeakMap<object, ScriptedProvider>();

/**
 * Resolves a provider config to the {@link scriptedProvider} that owns its Transport (internal).
 * Spread copies (`{ ...scriptedProvider("openai"), timeoutMs: 5 }`) keep the original Transport, so they
 * resolve to the original Scripted Provider whose `calls`, `remaining` and `violations` stay live.
 * @param value - Any value, typically a `ProviderConfig`.
 * @returns The owning Scripted Provider, or `undefined` when `value` carries no scripted Transport.
 */
export function scriptedProviderOf(value: unknown): ScriptedProvider | undefined {
  if (typeof value !== "object" || value === null || !("transport" in value)) return undefined;
  const transport: unknown = value.transport;
  return typeof transport === "object" && transport !== null ? scriptedProviders.get(transport) : undefined;
}

function validateScript(script: Script, owner: string): void {
  if (typeof script === "function") return;
  if (!Array.isArray(script)) throw new TypeError(`${owner}: script must be an array of outcomes or a function`);
  script.forEach((entry: unknown, index: number) => {
    if (!isScriptOutcome(entry)) {
      throw new TypeError(`${owner}: script entry #${index + 1} is not a ScriptOutcome; build entries with reply.* or fail.*`);
    }
  });
}

function deepFreeze<T>(value: T): T {
  if (typeof value === "object" && value !== null && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const key of Object.keys(value)) deepFreeze((value as Record<string, unknown>)[key]);
  }
  return value;
}

function snapshotRequest(request: Readonly<CompletionRequest>): { readonly value: Readonly<CompletionRequest>; readonly cloned: boolean } {
  const copy: Partial<CompletionRequest> = { ...request };
  delete copy.signal;
  try {
    return { value: deepFreeze(structuredClone(copy) as CompletionRequest), cloned: true };
  } catch {
    return { value: Object.freeze(copy as CompletionRequest), cloned: false };
  }
}

class OutcomeQueue {
  private readonly items: ScriptOutcome[];
  private last: ScriptOutcome | undefined;

  constructor(private readonly script: Script) {
    this.items = typeof script === "function" ? [] : [...script];
  }

  get size(): number {
    return this.items.length;
  }

  kinds(): string[] {
    return this.items.map((item) => item.kind);
  }

  push(outcomes: readonly ScriptOutcome[]): void {
    this.items.push(...outcomes);
  }

  take(call: ScriptedCallInfo, whenExhausted: "throw" | "repeat-last"): ScriptOutcome | undefined {
    const queued = this.items.shift();
    if (queued !== undefined) {
      this.last = queued;
      return queued;
    }
    if (typeof this.script === "function") {
      const produced = this.script(call);
      if (!isScriptOutcome(produced)) throw new TypeError("script functions must return a ScriptOutcome built with reply.* or fail.*");
      this.last = produced;
      return produced;
    }
    return whenExhausted === "repeat-last" ? this.last : undefined;
  }
}

type Started =
  | { readonly outcome: ScriptOutcome; readonly settle: () => void }
  | { readonly violation: PelenScriptError; readonly settle: () => void };

/**
 * Creates a per-model outcome queue for {@link scriptedProvider}'s `models` option.
 *
 * @param model - Model id.
 * @param script - Outcomes (or a function) for calls routed to this model.
 * @param definition - Extra catalog fields (`name`, `protocol`, `capabilities`); `id` is always `model`.
 * @returns A frozen Scripted Model.
 * @remarks Throws a `TypeError` for a blank Model id or a script other than a function or an array of Script Outcomes.
 * @example
 * ```ts
 * import { createTestRouter, reply, scriptedModel, scriptedProvider } from "@pelen/kit/testing";
 *
 * const t = createTestRouter({
 *   providers: [scriptedProvider("openai", [], { models: [scriptedModel("fast", [reply.text("quick")]), scriptedModel("smart", [reply.text("deep")])] })],
 * });
 * const completion = await t.router.complete({ model: "smart", messages: [{ role: "user", content: "hi" }] });
 * console.log(completion.text); // "deep"
 * ```
 */
export function scriptedModel(model: string, script: Script, definition: Partial<ModelDefinition> = {}): ScriptedModel {
  if (typeof model !== "string" || model.trim().length === 0) throw new TypeError("scriptedModel: model must be a non-empty string");
  validateScript(script, `scriptedModel("${model}")`);
  return Object.freeze({
    model,
    script: typeof script === "function" ? script : Object.freeze([...script]),
    definition: Object.freeze({ ...definition, id: model }),
  });
}

/**
 * Creates a Scripted Provider: a real `custom()` provider config whose Transport replays Script
 * Outcomes in order and records every call. Pass it to `createRouter`, `pelen().use()` or
 * `createTestRouter`.
 *
 * @param id - Provider id (also the ladder entry).
 * @param script - Outcome queue or per-call function. Defaults to `[]`.
 * @param options - Default model, per-model queues, exhaustion policy and shared provider options.
 * @returns The Scripted Provider.
 * @remarks Throws a `TypeError` for a blank Provider id, an invalid script, an unknown
 * `whenExhausted` policy or a duplicate Model id. A script function that throws or returns an
 * invalid outcome records a {@link PelenScriptError} when the Transport runs.
 * @example
 * ```ts
 * import { createRouter } from "@pelen/kit";
 * import { fail, reply, scriptedProvider } from "@pelen/kit/testing";
 *
 * const openai = scriptedProvider("openai", [fail.unavailable(), reply.text("second try")]);
 * const router = createRouter({ providers: [openai, scriptedProvider("anthropic", [reply.text("claude")])] });
 * await router.complete({ messages: [{ role: "user", content: "hi" }] });
 * console.log(openai.calls.length, openai.remaining); // 1 1
 * ```
 */
export function scriptedProvider(id: ProviderId, script: Script = [], options: ScriptedProviderOptions = {}): ScriptedProvider {
  if (typeof id !== "string" || id.trim().length === 0) throw new TypeError("scriptedProvider: id must be a non-empty string");
  validateScript(script, `scriptedProvider("${id}")`);
  const {
    defaultModel: defaultModelOption,
    models = [],
    transcription: transcriptionOption,
    supportsTranscription = true,
    embedding: embeddingOption,
    supportsEmbedding = true,
    whenExhausted = "throw",
    ...shared
  } = options;
  if (transcriptionOption !== undefined) {
    validateScript(transcriptionOption, `scriptedProvider("${id}").transcription`);
  }
  if (embeddingOption !== undefined) {
    validateScript(embeddingOption, `scriptedProvider("${id}").embedding`);
  }
  if (whenExhausted !== "throw" && whenExhausted !== "repeat-last") {
    throw new TypeError(`scriptedProvider("${id}"): whenExhausted must be "throw" or "repeat-last"`);
  }
  const seenModels = new Set<string>();
  for (const entry of models) {
    if (seenModels.has(entry.model)) {
      throw new TypeError(`scriptedProvider("${id}"): models contains duplicate model id "${entry.model}"; merge its outcomes into one scriptedModel`);
    }
    seenModels.add(entry.model);
  }
  const defaultModel = defaultModelOption ?? models[0]?.model ?? DEFAULT_MODEL;
  const providerQueue = new OutcomeQueue(script);
  const transcriptionQueue = transcriptionOption !== undefined ? new OutcomeQueue(transcriptionOption) : undefined;
  const embeddingQueue = embeddingOption !== undefined ? new OutcomeQueue(embeddingOption) : undefined;
  const modelQueues = new Map(models.map((entry) => [entry.model, new OutcomeQueue(entry.script)] as const));
  const definitions: ModelDefinition[] = models.map((entry) => ({ ...entry.definition }));
  const calls: ScriptedCall[] = [];
  const violations: PelenScriptError[] = [];

  const EMPTY_COMPLETION_REQUEST: Readonly<CompletionRequest> = Object.freeze({ messages: Object.freeze([]) });

  const begin = (
    method: ScriptedCallInfo["method"],
    routeInput: Route,
    headersInput: Readonly<Record<string, string>>,
    signal: AbortSignal,
    requestInput?: Readonly<CompletionRequest>,
    transcriptionInput?: TranscriptionTransportRequest,
    embeddingInput?: EmbeddingTransportRequest,
  ): Started => {
    const index = calls.length;
    const snapshot =
      requestInput !== undefined
        ? snapshotRequest(requestInput)
        : { value: EMPTY_COMPLETION_REQUEST, cloned: true };
    const transcriptionSnapshot: ScriptedTranscriptionSnapshot | undefined =
      transcriptionInput !== undefined
        ? Object.freeze({
            byteLength: transcriptionInput.audio.byteLength,
            mimeType: transcriptionInput.mimeType,
            filename: transcriptionInput.filename,
            ...(transcriptionInput.language !== undefined ? { language: transcriptionInput.language } : {}),
            ...(transcriptionInput.prompt !== undefined ? { prompt: transcriptionInput.prompt } : {}),
          })
        : undefined;
    const route: Route = Object.freeze({ provider: routeInput.provider, model: routeInput.model });
    const info: ScriptedCallInfo = Object.freeze({
      index,
      method,
      route,
      request: snapshot.value,
      ...(transcriptionSnapshot !== undefined ? { transcription: transcriptionSnapshot } : {}),
      ...(embeddingInput !== undefined
        ? {
            embedding: Object.freeze({
              input: Object.freeze([...embeddingInput.input]),
              ...(embeddingInput.dimensions !== undefined ? { dimensions: embeddingInput.dimensions } : {}),
            }),
          }
        : {}),
      headers: Object.freeze({ ...headersInput }),
    });
    const dedicated = method === "transcribe" ? transcriptionQueue : method === "embed" ? embeddingQueue : undefined;
    const queue = dedicated ?? modelQueues.get(route.model) ?? providerQueue;
    let chosen: ScriptOutcome | undefined;
    let violation: PelenScriptError | undefined;
    try {
      chosen = queue.take(info, whenExhausted);
      if (chosen === undefined) {
        violation = new PelenScriptError(
          `scripted provider "${id}" has no outcome left for call #${index + 1} (${method} ${id}/${route.model}); add outcomes or use whenExhausted: "repeat-last"`,
          { providerId: id, route },
        );
      } else if (!answers(chosen, method)) {
        violation = new PelenScriptError(
          `scripted provider "${id}" answered call #${index + 1} (${method}) with ${chosen.kind}; reply.embedding answers only embed(), and embed() accepts only reply.embedding or fail.*`,
          { providerId: id, route },
        );
      }
    } catch (error) {
      violation = new PelenScriptError(`script function of scripted provider "${id}" threw for call #${index + 1}`, {
        providerId: id,
        route,
        cause: error,
      });
    }
    let settled = false;
    let aborted = false;
    const settle = (): void => {
      if (settled) return;
      settled = true;
      aborted = signal.aborted;
    };
    calls.push(
      Object.freeze({
        ...info,
        outcome: violation === undefined && chosen !== undefined ? chosen.kind : "violation",
        cloned: snapshot.cloned,
        get aborted() {
          return aborted;
        },
        get settled() {
          return settled;
        },
      }),
    );
    if (violation !== undefined || chosen === undefined) {
      const error = violation ?? new PelenScriptError(`scripted provider "${id}" produced no outcome`, { providerId: id, route });
      violations.push(error);
      return { violation: error, settle };
    }
    return { outcome: chosen, settle };
  };

  const transport: Transport = {
    async complete(request) {
      const started = begin("complete", request.route, request.headers, request.signal, request.request);
      try {
        if ("violation" in started) throw started.violation;
        return await renderComplete(started.outcome, request);
      } finally {
        started.settle();
      }
    },
    stream(request) {
      const started = begin("stream", request.route, request.headers, request.signal, request.request);
      const { signal } = request;
      // An async generator runs nothing (not even its `finally`) until the first next(), and return()
      // on an unstarted generator skips the body entirely. The Router never pulls when the attempt
      // signal aborts between stream() and its first next(), so settle an unpulled call on abort or
      // return() here instead of relying on the generator body.
      let pulled = false;
      const settleUnpulled = (): void => {
        signal.removeEventListener("abort", settleUnpulled);
        if (!pulled) started.settle();
      };
      if (signal.aborted) started.settle();
      else signal.addEventListener("abort", settleUnpulled, { once: true });
      const generator = (async function* (): AsyncGenerator<StreamEvent> {
        try {
          if ("violation" in started) throw started.violation;
          yield* renderStream(started.outcome, request);
        } finally {
          signal.removeEventListener("abort", settleUnpulled);
          started.settle();
        }
      })();
      const iterator: AsyncIterableIterator<StreamEvent> = {
        next() {
          pulled = true;
          return generator.next();
        },
        return(value?: unknown) {
          settleUnpulled();
          return generator.return(value as undefined);
        },
        throw(error?: unknown) {
          settleUnpulled();
          return generator.throw(error);
        },
        [Symbol.asyncIterator]() {
          return iterator;
        },
      };
      return iterator;
    },
    ...(supportsTranscription
      ? {
          async transcribe(request: TranscriptionTransportRequest) {
            const started = begin("transcribe", request.route, request.headers, request.signal, undefined, request);
            try {
              if ("violation" in started) throw started.violation;
              return await renderTranscribe(started.outcome, request);
            } finally {
              started.settle();
            }
          },
        }
      : {}),
    ...(supportsEmbedding
      ? {
          async embed(request: EmbeddingTransportRequest) {
            const started = begin("embed", request.route, request.headers, request.signal, undefined, undefined, request);
            try {
              if ("violation" in started) throw started.violation;
              return await renderEmbed(started.outcome, request);
            } finally {
              started.settle();
            }
          },
        }
      : {}),
    async listModels() {
      return definitions.length > 0 ? definitions.map((entry) => ({ ...entry })) : [{ id: defaultModel }];
    },
  };

  const remainingKinds = (): string[] => [
    providerQueue,
    ...(transcriptionQueue !== undefined ? [transcriptionQueue] : []),
    ...(embeddingQueue !== undefined ? [embeddingQueue] : []),
    ...modelQueues.values(),
  ].flatMap((queue) => queue.kinds());

  const provider: ScriptedProvider = {
    ...shared,
    kind: "custom",
    id,
    defaultModel,
    ...(definitions.length > 0 ? { models: definitions } : {}),
    transport,
    get calls() {
      return Object.freeze([...calls]);
    },
    get remaining() {
      return remainingKinds().length;
    },
    get violations() {
      return Object.freeze([...violations]);
    },
    enqueue(...outcomes: ScriptOutcome[]) {
      validateScript(outcomes, `scriptedProvider("${id}").enqueue`);
      providerQueue.push(outcomes);
    },
    assertConsumed() {
      const kinds = remainingKinds();
      if (kinds.length === 0 && violations.length === 0) return;
      const problems: string[] = [];
      if (kinds.length > 0) problems.push(`has ${kinds.length} unconsumed outcome(s): ${kinds.join(", ")}`);
      if (violations.length > 0) problems.push(`recorded ${violations.length} script violation(s): ${violations[0]?.message ?? ""}`);
      throw new PelenAssertionError({
        message: `scripted provider "${id}" ${problems.join("; ")}`,
        operator: "assertConsumed",
        actual: { remaining: kinds, violations: violations.map((violation) => violation.message) },
        expected: { remaining: [], violations: [] },
      });
    },
  };
  scriptedProviders.set(transport, provider);
  return provider;
}

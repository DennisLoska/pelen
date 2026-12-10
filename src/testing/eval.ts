import { PelenError } from "../ai/errors.js";
import type { Completion, CompletionRequest, Route, StructuredCompletion, StructuredMode, StructuredRequest } from "../ai/types.js";
import type { EvalJudgeRouter, EvalScorerContext, EvalScorerFn } from "../eval/server/scorers/types.js";
import type { EvalScorerResult } from "../eval/types.js";
import { PelenScriptError } from "./errors.js";
import { isScriptOutcome, renderComplete } from "./outcomes.js";

/** A scripted scorer step: a score in `[0, 1]`, a partial result, or an `Error` to throw. */
export type ScorerScriptEntry = number | Partial<EvalScorerResult> | Error;

/** Steps in order, or a function choosing one per call. */
export type ScorerScript =
  | readonly ScorerScriptEntry[]
  | ((ctx: EvalScorerContext) => ScorerScriptEntry | Promise<ScorerScriptEntry>);

/** Options shared by {@link scriptedScorer} and {@link scriptedJudge}. */
export interface ScriptedEvalOptions {
  /** When the array runs dry: repeat the last entry, or throw `PelenScriptError`. @default "repeat-last" */
  readonly whenExhausted?: "repeat-last" | "throw";
}

/** An `EvalScorerFn` that replays a script and records the contexts it saw. */
export type ScriptedScorer = EvalScorerFn & {
  /** Contexts in order, without `signal` and `router` (a copy). */
  readonly calls: readonly Omit<EvalScorerContext, "signal" | "router">[];
  /** Entries not yet consumed (0 for function scripts). */
  readonly remaining: number;
};

function assertScore(score: number): void {
  if (!Number.isFinite(score)) throw new RangeError(`scripted scores must be finite numbers (received ${String(score)})`);
}

function takeEntry<T>(queue: T[], state: { last?: T }, whenExhausted: "repeat-last" | "throw", owner: string, index: number): T {
  const next = queue.shift();
  if (next !== undefined) {
    state.last = next;
    return next;
  }
  if (whenExhausted === "repeat-last" && state.last !== undefined) return state.last;
  throw new PelenScriptError(`${owner} has no entry left for call #${index + 1}`, { providerId: owner });
}

/**
 * Creates a scripted `EvalScorerFn`. A number becomes a result with that score and
 * `passed = score >= spec.threshold`; a partial result is merged over that; an `Error` is thrown.
 *
 * @param script - Steps or a per-call function.
 * @param options - Exhaustion policy.
 * @returns The scorer.
 * @throws {RangeError} When a scripted score is not finite.
 * @example
 * ```ts
 * import { scriptedScorer } from "@pelen/kit/testing";
 *
 * const scorer = scriptedScorer([1, 0.4, { score: 0, reason: "Refused." }]);
 * console.log(scorer.remaining); // 3
 * ```
 */
export function scriptedScorer(script: ScorerScript, options: ScriptedEvalOptions = {}): ScriptedScorer {
  const whenExhausted = options.whenExhausted ?? "repeat-last";
  const queue = typeof script === "function" ? [] : [...script];
  for (const entry of queue) {
    if (typeof entry === "number") assertScore(entry);
  }
  const state: { last?: ScorerScriptEntry } = {};
  const calls: Omit<EvalScorerContext, "signal" | "router">[] = [];
  const scorer = async (ctx: EvalScorerContext): Promise<EvalScorerResult> => {
    const { signal: _signal, router: _router, ...recorded } = ctx;
    void _signal;
    void _router;
    const index = calls.length;
    calls.push(Object.freeze(recorded));
    const entry = typeof script === "function" ? await script(ctx) : takeEntry(queue, state, whenExhausted, "scriptedScorer", index);
    if (entry instanceof Error) throw entry;
    const partial: Partial<EvalScorerResult> = typeof entry === "number" ? { score: entry } : entry;
    const score = partial.score ?? 1;
    assertScore(score);
    const passed = partial.passed ?? score >= ctx.spec.threshold;
    return {
      scorerId: ctx.spec.id,
      scorerName: ctx.spec.name,
      kind: ctx.spec.kind,
      score,
      passed,
      hardFail: ctx.spec.hardFail && !passed,
      reason: "Scripted score.",
      latencyMs: 0,
      ...partial,
    };
  };
  Object.defineProperties(scorer, {
    calls: { get: () => Object.freeze([...calls]) },
    remaining: { get: () => queue.length },
  });
  return scorer as ScriptedScorer;
}

/** One recorded judge call. */
export interface JudgeCall {
  /** Zero-based call index. */
  readonly index: number;
  /** Route the judge answered as. */
  readonly route: Route;
  /** The request without `schema` and `signal`. */
  readonly request: Readonly<Omit<CompletionRequest, "signal">>;
  /** `request.schema.name`. */
  readonly schemaName: string;
  /**
   * Script Outcome kind, `"value"` for plain values, `"pending"` while a script function is still
   * resolving, or `"error"` when the script threw, rejected or ran dry.
   */
  readonly outcome: string;
}

/** Plain JSON values (validated through the request schema) or Script Outcomes, in order, or a per-call function. */
export type JudgeScript = readonly unknown[] | ((request: StructuredRequest<unknown>, index: number) => unknown | Promise<unknown>);

/** Options for {@link scriptedJudge}. */
export interface ScriptedJudgeOptions extends ScriptedEvalOptions {
  /** Route reported when the request names no provider/model. @default { provider: "scripted-judge", model: "test-judge" } */
  readonly route?: Route;
}

/** An `EvalJudgeRouter` (`Pick<Router, "completeObject">`) that replays a script. */
export interface ScriptedJudge extends EvalJudgeRouter {
  /** Calls in order (a copy). */
  readonly calls: readonly JudgeCall[];
  /** Entries not yet consumed (0 for function scripts). */
  readonly remaining: number;
}

/**
 * Creates a scripted LLM judge for `llm_judge`, `vlm_judge` and panel scorers. Every answer goes
 * through `JSON.parse` and the caller's `schema.validate` (ADR 0003), so malformed or rejected
 * output raises `PelenError("invalid_output")` exactly like the real Router.
 *
 * @param script - Plain values, `reply.object`/`reply.invalidJson`/`fail.*` outcomes, or a function.
 * @param options - Default route and exhaustion policy.
 * @returns The judge.
 * @example
 * ```ts
 * import { fail, reply, scriptedJudge } from "@pelen/kit/testing";
 *
 * const judge = scriptedJudge([{ score: 0.9, reason: "Polite." }, reply.invalidJson(), fail.rateLimited()]);
 * console.log(judge.remaining); // 3
 * ```
 */
export function scriptedJudge(script: JudgeScript, options: ScriptedJudgeOptions = {}): ScriptedJudge {
  const whenExhausted = options.whenExhausted ?? "repeat-last";
  const fallbackRoute: Route = options.route ?? { provider: "scripted-judge", model: "test-judge" };
  const queue = typeof script === "function" ? [] : [...script];
  const state: { last?: unknown } = {};
  // Entries stay mutable internally so a reserved slot can be filled in once its script settles.
  const calls: { -readonly [K in keyof JudgeCall]: JudgeCall[K] }[] = [];
  const judge = {
    get calls(): readonly JudgeCall[] {
      return Object.freeze(calls.map((call) => Object.freeze({ ...call })));
    },
    get remaining() {
      return queue.length;
    },
    async completeObject<T>(request: StructuredRequest<T>): Promise<StructuredCompletion<T>> {
      // Reserve the index and the `calls` slot synchronously, before any await, so concurrent
      // calls (e.g. a judge panel's Promise.all) each get their own index.
      const index = calls.length;
      const route: Route = { provider: request.provider ?? fallbackRoute.provider, model: request.model ?? fallbackRoute.model };
      const { schema, signal, ...rest } = request;
      const call = {
        index,
        route: Object.freeze({ ...route }),
        request: Object.freeze({ ...rest }),
        schemaName: schema.name,
        outcome: "pending",
      };
      calls.push(call);
      let entry: unknown;
      try {
        entry =
          typeof script === "function"
            ? await script(request as StructuredRequest<unknown>, index)
            : takeEntry(queue, state, whenExhausted, "scriptedJudge", index);
      } catch (error) {
        call.outcome = "error";
        throw error;
      }
      call.outcome = isScriptOutcome(entry) ? entry.kind : "value";
      const completion: Completion = isScriptOutcome(entry)
        ? await renderComplete(entry, {
            route,
            request: rest,
            signal: signal ?? new AbortController().signal,
            headers: {},
          })
        : { route, text: JSON.stringify(entry) ?? "", toolCalls: [], finishReason: "stop" };
      let parsed: unknown;
      try {
        parsed = JSON.parse(completion.text);
      } catch {
        throw new PelenError("invalid_output", { route });
      }
      let value: T;
      try {
        value = await schema.validate(parsed);
      } catch {
        throw new PelenError("invalid_output", { route });
      }
      const mode: StructuredMode = request.modes?.[0] ?? "json_schema";
      return { value, mode, completion };
    },
  };
  return judge;
}

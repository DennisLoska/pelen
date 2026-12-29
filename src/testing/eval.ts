import { DEFAULT_ROUTING_POLICY } from "../ai/config.js";
import { PelenError, RoutesExhaustedError } from "../ai/errors.js";
import { cancellable, checkDeadline, requestDeadline } from "../ai/router/deadline.js";
import type { Deadline } from "../ai/router/deadline.js";
import { MODES, validateOutput } from "../ai/structured/structured.js";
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

function assertNoUndefinedEntries(queue: readonly unknown[], owner: string): void {
  const index = queue.indexOf(undefined);
  if (index !== -1) {
    throw new TypeError(`${owner}: script entry #${index + 1} is undefined; script a value, an outcome or an Error instead`);
  }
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
 * `passed = score >= spec.threshold`; a partial result is merged over that (keys set to `undefined`
 * keep the computed default); an `Error` is thrown.
 *
 * @param script - Steps or a per-call function.
 * @param options - Exhaustion policy.
 * @returns The scorer.
 * @remarks Throws a `TypeError` for an `undefined` array entry or a `RangeError` for a non-finite
 * numeric entry. Scores from partial results or functions are checked when the scorer runs.
 * A missing score defaults to 1. A non-finite score rejects that call with a `RangeError`.
 * An exhausted array with no entry to repeat rejects with {@link PelenScriptError}.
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
  assertNoUndefinedEntries(queue, "scriptedScorer");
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
    // Drop explicit `undefined` keys so they cannot overwrite the computed defaults below.
    const partial = (
      typeof entry === "number" ? { score: entry } : Object.fromEntries(Object.entries(entry).filter(([, value]) => value !== undefined))
    ) as Partial<EvalScorerResult>;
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
   * resolving, or `"error"` when the call was aborted or timed out before an entry was chosen, the
   * request was invalid, or the script threw, rejected, ran dry or chose an `Error`.
   */
  readonly outcome: string;
}

/**
 * Plain JSON values (validated through the request schema), Script Outcomes or `Error`s to throw, in
 * order, or a per-call function returning one of those.
 */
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

/** A Router `Deadline` with no time limit: it follows only the caller's signal and arms no timer. */
function signalDeadline(signal: AbortSignal | undefined): Deadline {
  const followed = signal ?? new AbortController().signal;
  return { signal: followed, remainingMs: () => (followed.aborted ? 0 : Infinity), dispose: () => undefined };
}

/**
 * Creates a scripted LLM judge for `llm_judge`, `vlm_judge` and panel scorers. Every answer goes
 * through the Router's JSON extraction (trimmed; a single ` ```json ` code fence is unwrapped) and the
 * caller's `schema.validate` (ADR 0003), so malformed or rejected output raises
 * `PelenError("invalid_output", { route })` like the real Router.
 *
 * Cancellation matches the Router too: an already-aborted `request.signal` rejects with
 * `PelenError("aborted", { route })` without consuming an entry; aborting while the call is pending
 * (for example on `fail.hang()` or a slow script function) rejects with that same error; and a set
 * `request.timeoutMs` (real time, not the Test Clock) rejects a still-pending call with
 * `PelenError("timeout", { route })`, using the Router's own request deadline (so huge values are
 * clamped, and a call that timed out never records a late answer). An invalid `timeoutMs` (not finite
 * or `<= 0`) or `modes` (empty or unknown) rejects with `PelenError("invalid_request")` without
 * consuming an entry. Without a signal or `timeoutMs`, `fail.hang()` never settles.
 * An `Error` entry (or one returned by a script function) is thrown as is. Fallback-eligible
 * `fail.*` outcomes (`rate_limited`, `provider_unavailable`, `timeout`, plus `auth` on unpinned
 * requests under the Router's default policy) are wrapped in {@link RoutesExhaustedError} with the
 * failed attempt, matching the real Router; pinned `auth` (`provider`, `model`, or `fallback: false`
 * without `fallback: true`), terminal failures (`policy`, `invalid_output`, etc.), validation
 * errors, and caller cancellation or `request.timeoutMs` expiry are thrown directly.
 *
 * @param script - Plain values, `reply.*`/`fail.*` outcomes, `Error`s, or a function.
 * @param options - Default route and exhaustion policy.
 * @returns The judge.
 * @remarks Throws a `TypeError` for an `undefined` array entry. When the queue is empty and no
 * entry can be repeated, `completeObject` rejects with {@link PelenScriptError}.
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
  assertNoUndefinedEntries(queue, "scriptedJudge");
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
      let deadline: Deadline;
      try {
        // Same order and checks as the Router: `modes`, then `timeoutMs` (via its own `requestDeadline`).
        const { modes, timeoutMs } = request;
        if (modes !== undefined && (!modes.length || modes.some((mode) => !MODES.includes(mode)))) throw new PelenError("invalid_request");
        deadline = timeoutMs === undefined ? signalDeadline(signal) : requestDeadline(timeoutMs, signal);
      } catch (error) {
        call.outcome = "error";
        throw error;
      }
      let scriptedFailure = false;
      try {
        // An already-aborted signal rejects before an entry is consumed.
        checkDeadline(deadline, signal, route);
        // Array entries are taken synchronously; a script function is raced against the deadline.
        const entry =
          typeof script === "function"
            ? await cancellable(async () => await script(request as StructuredRequest<unknown>, index), deadline.signal)
            : takeEntry(queue, state, whenExhausted, "scriptedJudge", index);
        // If the deadline fired, `cancellable` already rejected the call: a late answer is never recorded.
        checkDeadline(deadline, signal, route);
        if (entry instanceof Error) throw entry;
        scriptedFailure = isScriptOutcome(entry) && entry.kind.startsWith("fail.");
        call.outcome = isScriptOutcome(entry) ? entry.kind : "value";
        const completion: Completion = isScriptOutcome(entry)
          ? await cancellable(() => renderComplete(entry, { route, request: rest, signal: deadline.signal, headers: {} }), deadline.signal)
          : { route, text: JSON.stringify(entry) ?? "", toolCalls: [], finishReason: "stop" };
        const value = await validateOutput(schema, completion.text, route, deadline, signal);
        const mode: StructuredMode = request.modes?.[0] ?? "json_schema";
        return { value, mode, completion };
      } catch (error) {
        if (call.outcome === "pending") call.outcome = "error";
        // Caller abort wins over timeout; both carry the route, like the Router's `failure()`.
        checkDeadline(deadline, signal, route);
        const isPinned =
          (request.provider !== undefined ||
            request.model !== undefined ||
            request.fallback === false) &&
          request.fallback !== true;
        if (
          scriptedFailure &&
          error instanceof PelenError &&
          error.code !== "aborted" &&
          error.code !== "invalid_output" &&
          error.code !== "model_not_allowed" &&
          error.code !== "routes_exhausted" &&
          !(error.code === "auth" && isPinned) &&
          DEFAULT_ROUTING_POLICY.fallbackOn.includes(error.code)
        ) {
          throw new RoutesExhaustedError([{ route, outcome: "failed", code: error.code }]);
        }
        throw error;
      } finally {
        deadline.dispose();
      }
    },
  };
  return judge;
}

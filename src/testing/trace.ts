// Types-only placeholder so `errors.ts` can reference `CallTrace` before the Attempt Recorder
// lands; Task 3 of the #86 plan replaces this file with the full `trace.ts` implementation.
import type { Cooldown, ErrorCode, FallbackEvent, Route, RouterEvent } from "../ai/types.js";

/** Why the Router skipped a route without calling its Transport. */
export type SkipReason = "unconfigured" | "cooldown" | "budget";

/** One entry of an Attempt Trace. `attempt` is the Router's 1-based attempt counter for the call. */
export type AttemptRecord =
  | { readonly route: Route; readonly outcome: "succeeded"; readonly attempt: number }
  | { readonly route: Route; readonly outcome: "failed"; readonly code: ErrorCode; readonly attempt: number }
  | { readonly route: Route; readonly outcome: "skipped"; readonly reason: SkipReason };

/** Router method a trace belongs to. */
export type TracedMethod = "complete" | "stream" | "completeObject";

/** The Attempt Trace of one Router call. Every array getter returns a frozen copy. */
export interface CallTrace {
  /** 1-based id, unique per Attempt Recorder (0 for traces built from attempt lists). */
  readonly id: number;
  /** Router method. */
  readonly method: TracedMethod;
  /** Attempts, skips and the final success in order. */
  readonly attempts: readonly AttemptRecord[];
  /** Cooldowns the call set. */
  readonly cooldowns: readonly Cooldown[];
  /** Fallback hops the Router announced. */
  readonly fallbacks: readonly FallbackEvent[];
  /** Every Router event attributed to the call (including `cooldown-store-error`). */
  readonly events: readonly RouterEvent[];
  /** Recorder clock time when the call started. */
  readonly startedAt: number;
  /** `pending` until the call resolves, rejects, or its stream ends. */
  readonly status: "pending" | "succeeded" | "failed";
  /** Error code of a failed call. */
  readonly error?: { readonly code: ErrorCode };
  /** `true` when the call overlapped another traced call, so events could not be attributed. */
  readonly concurrent: boolean;
}

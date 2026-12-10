/**
 * Per-request state shared between the Pelen Server composer and the handlers it dispatches to.
 *
 * State is keyed by the original `Request` object in a module-private `WeakMap`, so it is released
 * with the request and cannot be forged through headers.
 *
 * @internal
 * @module
 */
import type { PelenErrorInfo } from "./types.js";

/**
 * Per-request state written by `createPelenServer` after `authorize` succeeds.
 *
 * @internal
 */
export interface RequestState {
  /** The principal returned by `authorize` (may legitimately be `undefined`). */
  readonly ctx: unknown;
  /** The Pelen Server SSE heartbeat interval, in milliseconds. */
  readonly heartbeatMs: number;
  /** Reports an error to the Pelen Server `onError` callback. */
  readonly report: (err: unknown, info: PelenErrorInfo<unknown>) => void;
}

const states = new WeakMap<Request, RequestState>();

/**
 * Records the state for an authorized request.
 *
 * @internal
 * @param req - The original request object passed to the Pelen Server.
 * @param state - The authorized request state.
 */
export function setRequestState(req: Request, state: RequestState): void {
  states.set(req, state);
}

/**
 * Reads the state recorded by {@link setRequestState}.
 *
 * @internal
 * @param req - The original request object passed to the Pelen Server.
 * @returns The authorized request state.
 * @throws {Error} When the request did not pass through `createPelenServer`'s authorize step
 *   (a programming error, surfaced as a 500).
 */
export function requestState(req: Request): RequestState {
  const state = states.get(req);
  if (state === undefined) throw new Error("pelen: request was not authorized by createPelenServer");
  return state;
}

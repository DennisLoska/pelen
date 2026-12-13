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
 * Per-request state recorded by the composer for every dispatched route (after `authorize` on
 * protected routes; `ctx` is `undefined` on public routes). Its presence is not proof of
 * authorization.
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
 * Records the state for a request the composer is about to dispatch to a route handler.
 *
 * @internal
 * @param req - The original request object passed to the Pelen Server.
 * @param state - The request state (`ctx` is `undefined` on public routes).
 */
export function setRequestState(req: Request, state: RequestState): void {
  states.set(req, state);
}

/**
 * Reads the state recorded by {@link setRequestState}.
 *
 * @internal
 * @param req - The original request object passed to the Pelen Server.
 * @returns The request state recorded by the composer for every dispatched route; `ctx` is
 *   `undefined` on public routes.
 * @throws {Error} When the request was not dispatched by `createPelenServer` (a programming error,
 *   surfaced as a 500).
 */
export function requestState(req: Request): RequestState {
  const state = states.get(req);
  if (state === undefined) throw new Error("pelen: request was not dispatched by createPelenServer");
  return state;
}

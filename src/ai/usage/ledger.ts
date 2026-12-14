import type { UsageLedger } from "./types.js";

/** @internal Optional default ledger for Router construction. */
export const implicitUsageLedger: unique symbol = Symbol("pelen.implicitUsageLedger");

/** @internal Construction-only usage defaults, outside the public RouterConfig. */
export interface UsageDefaults {
  readonly [implicitUsageLedger]?: UsageLedger;
}

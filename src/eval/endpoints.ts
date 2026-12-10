/** Default API Base used by every pelen client when none is given. */
const DEFAULT_API_BASE = "/api";

/**
 * Joins an API Base with an area path. Kept private per client area so each
 * area stays zero-import.
 */
function joinApiBase(apiBase: string | undefined, path: string): string {
  const base = apiBase ?? DEFAULT_API_BASE;
  if (base.includes("?") || base.includes("#")) {
    throw new TypeError(`apiBase must not contain "?" or "#" (received ${JSON.stringify(base)}).`);
  }
  return `${base.replace(/\/+$/, "")}${path}`;
}


/** Eval Endpoint Helpers: concrete Pelen Server paths for eval clients. */
export interface EvalEndpoints {
  /** Eval root that every eval route hangs off, e.g. `"/api/eval"`. */
  base: string;
}

/**
 * Derives the eval Endpoint Helpers from an API Base (the client-side mount
 * point of a Pelen Server).
 *
 * @param apiBase - API Base path or absolute URL; trailing slashes are ignored
 *   and `""`/`"/"` mean the origin root. Defaults to `"/api"` when omitted.
 * @default "/api"
 * @returns The eval root URL.
 * @throws {TypeError} When `apiBase` contains `?` or `#`.
 * @example
 * ```ts
 * import { createEvalClient, evalEndpoints } from "@pelen/kit/eval";
 *
 * const { base } = evalEndpoints("/api"); // "/api/eval"
 * const client = createEvalClient({ baseUrl: base });
 * ```
 */
export function evalEndpoints(apiBase?: string): EvalEndpoints {
  return { base: joinApiBase(apiBase, "/eval") };
}

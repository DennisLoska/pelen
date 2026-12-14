/**
 * Origin Guard: the Pelen Server's built-in CSRF and allowed-host protection.
 *
 * Modeled on Go 1.25 `http.CrossOriginProtection` plus explicit `Host` and optional `allowedHosts`
 * authority checks. Delegates to the shared Web-standard Origin Guard leaf in
 * `src/chat/server/origin-guard.ts` so it runs unchanged on Node, Bun, Deno and edge runtimes.
 *
 * @module
 */
import {
  createOriginGuard as createSharedOriginGuard,
  isUnsafeMethod,
  normalizeAllowedHosts,
  normalizeAllowedOrigins,
  type OriginGuard,
} from "../chat/server/origin-guard.js";
import type { PelenCsrfOptions } from "./types.js";

export { isUnsafeMethod, normalizeAllowedHosts, normalizeAllowedOrigins, type OriginGuard };

/**
 * Creates the Origin Guard (CSRF and optional allowed-host protection) the Pelen Server applies to
 * every route, including public routes and Custom Routes.
 *
 * Decision order (first rule that applies wins):
 * 1. `options === false` → allow (guard disabled).
 * 2. `allowedHosts` configured → require the request URL authority (and `Host` header, when
 *    present) to match an entry in `allowedHosts` on every HTTP method (including `GET`, `HEAD`,
 *    and `OPTIONS`); reject mismatches and malformed authorities.
 * 3. Safe method (`GET`, `HEAD`, `OPTIONS`) → allow.
 * 4. `Origin` exactly matches an `allowedOrigins` entry → allow.
 * 5. `Sec-Fetch-Site` present → allow only `same-origin` or `none`; `same-site`/`cross-site` → reject.
 * 6. No `Origin` → allow (non-browser client; it carries no ambient browser credentials).
 * 7. `Origin` must be a well-formed `http(s)://host[:port]` (not `"null"`, no path, query, fragment
 *    or userinfo) whose host equals the request URL host and, when present, the `Host` header.
 *    Scheme is not compared. Anything else → reject.
 *
 * `X-Forwarded-Host` is never trusted; list the browser origin in `allowedOrigins` when a proxy
 * rewrites `Host`, and configure `allowedHosts` to defend against DNS rebinding on every method.
 *
 * @param options - `false` disables the guard; otherwise a plain options object with optional
 *   `allowedOrigins` and `allowedHosts`. Defaults to `{}`.
 * @returns A predicate returning `true` when the request is allowed.
 * @remarks Throws a `TypeError` when `options` is neither `undefined`, `false`, nor a plain object,
 *   when an `allowedOrigins` entry is not an exact HTTP(S) origin, or when an `allowedHosts` entry
 *   is not a valid `host` or `host:port` authority.
 *
 * @example
 * ```ts
 * const guard = createOriginGuard({
 *   allowedOrigins: ["http://localhost:5173"],
 *   allowedHosts: ["localhost:3000"],
 * });
 * guard(new Request("http://localhost:3000/api/chat", { method: "POST", headers: { origin: "http://localhost:5173" } })); // true
 * ```
 */
export function createOriginGuard(options: false | PelenCsrfOptions | undefined): OriginGuard {
  return createSharedOriginGuard(options);
}

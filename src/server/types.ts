/**
 * Public types of the `@pelen/kit/server` Entry Point (the Pelen Server composer).
 *
 * @module
 */

/**
 * Names of the built-in Pelen Features a Pelen Server can mount, in canonical order.
 *
 * @example
 * ```ts
 * import type { PelenFeatureName } from "@pelen/kit/server";
 *
 * const mounted: PelenFeatureName[] = ["chat", "sessions", "settings"];
 * ```
 */
export type PelenFeatureName = "chat" | "sessions" | "settings" | "system" | "eval";

/**
 * Context passed to a Pelen Server `onError` callback, describing where an error surfaced.
 *
 * @typeParam Ctx - The principal type resolved by `authorize`.
 *
 * @example
 * ```ts
 * import type { PelenErrorInfo } from "@pelen/kit/server";
 *
 * function logError(err: unknown, info: PelenErrorInfo<{ userId: string }>): void {
 *   console.error(`[pelen:${info.feature}]`, info.ctx?.userId ?? "anonymous", info.request?.url, err);
 * }
 * ```
 */
export interface PelenErrorInfo<Ctx> {
  /** Where the error surfaced. `"route"` = custom route, `"server"` = composer pipeline. */
  feature: PelenFeatureName | "route" | "server";
  /** Principal, when known at the failure point. */
  ctx?: Ctx;
  /** The request, when the composer itself caught the error. */
  request?: Request;
}

/**
 * Options for the Pelen Server Origin Guard (CSRF protection on unsafe methods).
 *
 * @example
 * ```ts
 * import type { PelenCsrfOptions } from "@pelen/kit/server";
 *
 * // Vite dev proxy with `changeOrigin: true` rewrites Host, so list the browser origin explicitly.
 * const csrf: PelenCsrfOptions = { allowedOrigins: ["http://localhost:5173"] };
 * ```
 */
export interface PelenCsrfOptions {
  /**
   * Extra exact origins (scheme://host[:port]) allowed to send unsafe requests, e.g. a dev proxy
   * that rewrites Host, or a sibling app origin behind your own CORS layer. Validated at construction.
   * @default []
   */
  allowedOrigins?: readonly string[];
}

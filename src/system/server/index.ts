/**
 * Runtime-agnostic System Sampler and Fetch-standard HTTP and SSE handlers
 * that serve System Snapshots.
 *
 * @remarks Supply a custom {@link SystemProbe} or use the native sampler
 * from `@pelen/kit/system/native` on Node, Bun and Deno.
 *
 * @packageDocumentation
 */

export type {
  CreateSystemHandlerOptions,
  CreateSystemSSEHandlerOptions,
  CreateSystemSamplerOptions,
  SystemAuthorizeFn,
  SystemAuthorizeResult,
  SystemProbe,
  SystemProbeOptions,
  SystemSampler,
} from "./types.js";
export { createSystemSampler } from "./sampler.js";
export { createSystemHandler, type SystemHandler } from "./http.js";
export { createSystemSSEHandler } from "./sse.js";

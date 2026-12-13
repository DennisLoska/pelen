import { createSystemSampler } from "../server/sampler.js";
import type { SystemSampler } from "../server/types.js";
import { createNativeSystemProbe } from "./probe.js";
import type { CreateNativeSystemSamplerOptions } from "./types.js";

/**
 * Creates a System Sampler backed by the native OS/GPU probe (Node, Bun, Deno). Equivalent to
 * `createSystemSampler({ ...options, probe: createNativeSystemProbe(options.deps) })`.
 *
 * @param options - Sampler options (`minIntervalMs`, `includeHostname`, `enableGpu`, `now`)
 *   plus optional native probe `deps`. Defaults to `{}`.
 * @returns A coalescing, rate-limited System Sampler.
 * @example
 * ```ts
 * import { createSystemHandler } from "@pelen/kit/system/server";
 * import { createNativeSystemSampler } from "@pelen/kit/system/native";
 *
 * export const handleSystem = createSystemHandler({ sampler: createNativeSystemSampler({ minIntervalMs: 1_000 }) });
 * ```
 */
export function createNativeSystemSampler(options: CreateNativeSystemSamplerOptions = {}): SystemSampler {
  const { deps, ...samplerOptions } = options;
  return createSystemSampler({ ...samplerOptions, probe: createNativeSystemProbe(deps) });
}

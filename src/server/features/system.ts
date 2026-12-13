/**
 * `systemFeature`: the system telemetry Pelen Feature (`GET {basePath}/system` and
 * `GET {basePath}/system/stream`).
 *
 * @module
 */
import { createSystemHandler } from "../../system/server/http.js";
import { createSystemSSEHandler } from "../../system/server/sse.js";
import type { SystemSampler } from "../../system/server/types.js";
import { MOUNT, type InternalFeature } from "../internal.js";
import type { PelenFeature } from "../types.js";

const SYSTEM_MAX_BODY_BYTES = 1_048_576;
const DEFAULT_INTERVAL_MS = 2_000;

/**
 * Options for {@link systemFeature}.
 *
 * @example
 * ```ts
 * import { createNativeSystemProbe } from "@pelen/kit/system/native";
 * import { createSystemSampler } from "@pelen/kit/system/server";
 * import type { SystemFeatureOptions } from "@pelen/kit/server";
 *
 * const options: SystemFeatureOptions = {
 *   sampler: createSystemSampler({ probe: createNativeSystemProbe() }),
 *   intervalMs: 5_000,
 * };
 * ```
 */
export interface SystemFeatureOptions {
  /**
   * The System Sampler that reads host telemetry. Required: there is no native default, so the
   * Pelen Server stays runtime-agnostic (build one with `createSystemSampler` from
   * `@pelen/kit/system/server`).
   */
  sampler: SystemSampler;
  /**
   * Snapshot interval for `GET {basePath}/system/stream`, in milliseconds (at least 10).
   * @default 2_000
   */
  intervalMs?: number;
}

/**
 * Creates the system telemetry Pelen Feature for the `system` slot of `createPelenServer`. It mounts
 * `GET {basePath}/system` (one System Snapshot as JSON) and `GET {basePath}/system/stream` (snapshots
 * over SSE every `intervalMs`, with the server's `heartbeatMs` keep-alive). Both routes sit behind
 * the server's `authorize`; sampler errors are reported to the server `onError` with
 * `feature: "system"`. A failed snapshot request receives a sanitized 500. The stream
 * skips failed samples and continues sampling.
 *
 * Native telemetry requires Node, Bun or Deno. On edge runtimes, supply a Web-standard probe.
 *
 * @typeParam Ctx - The principal type resolved by the Pelen Server's `authorize`.
 * @param options - The System Sampler and stream interval.
 * @returns A Pelen Feature for `createPelenServer({ system })`.
 * @remarks Throws a `TypeError` if `sampler` is missing or has no `sample` function.
 *
 * @example
 * ```ts
 * import { createNativeSystemProbe } from "@pelen/kit/system/native";
 * import { createSystemSampler } from "@pelen/kit/system/server";
 * import { createPelenServer, systemFeature } from "@pelen/kit/server";
 *
 * export const server = createPelenServer({
 *   system: systemFeature({ sampler: createSystemSampler({ probe: createNativeSystemProbe() }) }),
 * });
 * ```
 */
export function systemFeature<Ctx = undefined>(options: SystemFeatureOptions): PelenFeature<"system", Ctx> {
  const sampler = (options as Partial<SystemFeatureOptions> | undefined)?.sampler;
  if (typeof sampler?.sample !== "function") {
    throw new TypeError("systemFeature({ sampler }) requires a System Sampler with a sample() function.");
  }
  const intervalMs = options.intervalMs ?? DEFAULT_INTERVAL_MS;

  const feature: InternalFeature = {
    name: "system",
    [MOUNT]: (env) => {
      // No inner `authorize`: the Pelen Server has already authorized every request it dispatches.
      const onError = (err: unknown): void => env.report(err, { feature: "system" });
      const snapshotHandler = createSystemHandler({ sampler, onError });
      const streamHandler = createSystemSSEHandler({ sampler, intervalMs, heartbeatMs: env.heartbeatMs, onError });
      return {
        routes: [
          {
            feature: "system",
            methods: ["GET"],
            pattern: "/system",
            maxBodyBytes: SYSTEM_MAX_BODY_BYTES,
            handler: (req) => snapshotHandler(req),
          },
          {
            feature: "system",
            methods: ["GET"],
            pattern: "/system/stream",
            maxBodyBytes: SYSTEM_MAX_BODY_BYTES,
            handler: (req) => streamHandler(req),
          },
        ],
        features: ["system"],
      };
    },
  };
  return feature as unknown as PelenFeature<"system", Ctx>;
}

import type { SystemSnapshot } from "../index.js";

export interface SystemProbeOptions {
  /** Include the host's OS hostname in the snapshot. Defaults to `false`. */
  includeHostname?: boolean;
  /** Probe NVIDIA / AMD GPUs via native CLI utilities. Defaults to `true`. */
  enableGpu?: boolean;
  signal?: AbortSignal;
}

export interface SystemProbe {
  sample(options?: SystemProbeOptions): Promise<SystemSnapshot>;
}

export interface SystemSampler {
  sample(signal?: AbortSignal): Promise<SystemSnapshot>;
}

export interface CreateSystemSamplerOptions {
  /**
   * System Probe to sample. Required: use `createNativeSystemProbe()` from
   * `@pelen/kit/system/native` on Node/Bun/Deno, or pass a custom probe on edge runtimes.
   */
  probe: SystemProbe;
  /** Minimum interval in milliseconds between live probe executions. Default `1000`. */
  minIntervalMs?: number;
  /** Include OS hostname in snapshots. Default `false`. */
  includeHostname?: boolean;
  /** Enable GPU probing. Default `true`. */
  enableGpu?: boolean;
  /** Clock seam for deterministic testing. Default `Date.now`. */
  now?: () => number;
}

export type SystemAuthorizeResult = boolean | Response | null | undefined;
export type SystemAuthorizeFn = (
  req: Request,
) => SystemAuthorizeResult | Promise<SystemAuthorizeResult>;

export interface CreateSystemHandlerOptions {
  sampler: SystemSampler;
  authorize?: SystemAuthorizeFn;
  onError?: (err: unknown) => void;
}

export interface CreateSystemSSEHandlerOptions {
  sampler: SystemSampler;
  /** Snapshot emission interval in milliseconds. Default `2000`. */
  intervalMs?: number;
  /** SSE heartbeat comment interval in milliseconds (`0` disables). Default `15000`. */
  heartbeatMs?: number;
  authorize?: SystemAuthorizeFn;
  onError?: (err: unknown) => void;
}

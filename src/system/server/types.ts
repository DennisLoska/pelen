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

/**
 * Options for {@link createSystemSampler}: the System Probe to sample plus rate-limit,
 * snapshot-content and clock settings applied to every probe invocation.
 */
export interface CreateSystemSamplerOptions {
  /**
   * System Probe to sample. Required (`createSystemSampler` throws a `TypeError` without it):
   * on Node/Bun/Deno use `createNativeSystemSampler()` from `@pelen/kit/system/native`
   * (which supplies the native probe), or pass a custom `SystemProbe` on edge runtimes.
   */
  probe: SystemProbe;
  /**
   * Minimum interval in milliseconds between live probe executions; callers inside the
   * window receive the cached snapshot. Non-finite values fall back to the default and
   * negative values clamp to `0`.
   * @default 1000
   */
  minIntervalMs?: number;
  /**
   * Include the host's OS hostname in snapshots.
   * @default false
   */
  includeHostname?: boolean;
  /**
   * Enable GPU probing (forwarded to the probe as `enableGpu`).
   * @default true
   */
  enableGpu?: boolean;
  /**
   * Millisecond clock seam used for cache expiry (deterministic testing).
   * @default `Date.now`
   */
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

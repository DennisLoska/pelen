import type { SystemSnapshot } from "../index.js";

/** Per-call options for {@link SystemProbe.sample}. */
export interface SystemProbeOptions {
  /**
   * Include the host's OS hostname in the snapshot.
   * @default false
   */
  includeHostname?: boolean;
  /**
   * Probe NVIDIA / AMD GPUs via native CLI utilities.
   * @default true
   */
  enableGpu?: boolean;
  /**
   * Abort signal that cancels the sample and any running child processes.
   * @default undefined — the sample cannot be cancelled.
   */
  signal?: AbortSignal;
}

/**
 * System Probe: the server-side seam that samples host hardware metrics into a System Snapshot.
 *
 * @see {@link createNativeSystemProbe}
 */
export interface SystemProbe {
  /** Samples the host once and resolves to a fresh System Snapshot; rejects with the abort reason when `options.signal` is aborted. */
  sample(options?: SystemProbeOptions): Promise<SystemSnapshot>;
}

/**
 * System Sampler: coalesces concurrent callers onto one in-flight System Probe run and caches the result.
 *
 * @see {@link createSystemSampler}
 */
export interface SystemSampler {
  /** Resolves to a cached or freshly probed System Snapshot; `signal` only stops this caller from waiting. */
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

/**
 * Verdict returned by a {@link SystemAuthorizeFn}.
 *
 * @remarks `true` or `undefined` allows the request; `false` or `null` answers `401` with a JSON
 * error; a `Response` is returned as-is (with `cache-control: no-store` added).
 */
export type SystemAuthorizeResult = boolean | Response | null | undefined;

/**
 * Authorization hook run before a system telemetry handler samples the host.
 *
 * @remarks May be async. A thrown `Response` is returned to the client; any other thrown error
 * is reported to `onError` and answered with `500`.
 */
export type SystemAuthorizeFn = (
  req: Request,
) => SystemAuthorizeResult | Promise<SystemAuthorizeResult>;

/** Options for {@link createSystemHandler}. */
export interface CreateSystemHandlerOptions {
  /** System Sampler that provides the snapshot for each request. */
  sampler: SystemSampler;
  /** Optional authorization hook run before sampling; see {@link SystemAuthorizeFn}. */
  authorize?: SystemAuthorizeFn;
  /** Called with errors thrown by `authorize` or the sampler; errors it throws are swallowed. */
  onError?: (err: unknown) => void;
}

/** Options for {@link createSystemSSEHandler}. */
export interface CreateSystemSSEHandlerOptions {
  /** System Sampler that provides the streamed snapshots. */
  sampler: SystemSampler;
  /**
   * Snapshot emission interval in milliseconds, clamped to at least `10`.
   * @default 2000
   */
  intervalMs?: number;
  /**
   * SSE heartbeat comment interval in milliseconds (`0` disables).
   * @default 15000
   */
  heartbeatMs?: number;
  /** Optional authorization hook run before the stream opens; see {@link SystemAuthorizeFn}. */
  authorize?: SystemAuthorizeFn;
  /** Called with errors thrown by `authorize` or the sampler; errors it throws are swallowed. */
  onError?: (err: unknown) => void;
}

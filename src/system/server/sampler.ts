import type { SystemSnapshot } from "../index.js";
import type { CreateSystemSamplerOptions, SystemProbe, SystemSampler } from "./types.js";

const DEFAULT_MIN_INTERVAL_MS = 1000;

const MISSING_PROBE_MESSAGE =
  'createSystemSampler requires a probe. On Node/Bun/Deno use createNativeSystemSampler() from "@pelen/kit/system/native"; on edge runtimes pass a custom SystemProbe.';

function abortError(signal: AbortSignal): Error {
  if (signal.reason instanceof Error) {
    return signal.reason;
  }
  const err = new Error("The operation was aborted.");
  err.name = "AbortError";
  return err;
}

function awaitWithSignal<T>(promise: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (signal === undefined) {
    return promise;
  }
  if (signal.aborted) {
    return Promise.reject(abortError(signal));
  }
  return new Promise<T>((resolve, reject) => {
    const onAbort = (): void => {
      reject(abortError(signal));
    };
    signal.addEventListener("abort", onAbort, { once: true });
    promise.then(
      (value) => {
        signal.removeEventListener("abort", onAbort);
        resolve(value);
      },
      (err) => {
        signal.removeEventListener("abort", onAbort);
        reject(err);
      },
    );
  });
}

/**
 * Creates a bounded System Sampler that coalesces concurrent callers onto a single
 * in-flight probe invocation and serves cached snapshots inside `minIntervalMs`.
 * The caller supplies the System Probe. Failed runs are never cached.
 * Aborting a caller's signal rejects only that caller with the abort reason.
 * The shared probe run continues for other callers.
 *
 * @param options - Sampler options; `probe` is required.
 * @returns A coalescing, rate-limited System Sampler.
 * @remarks Throws a `TypeError` when `options.probe` is missing or has no `sample` function.
 * @example
 * ```ts
 * import { createSystemSampler, type SystemProbe } from "@pelen/kit/system/server";
 *
 * declare const edgeProbe: SystemProbe;
 * const sampler = createSystemSampler({ probe: edgeProbe, minIntervalMs: 1_000 });
 * ```
 */
export function createSystemSampler(options: CreateSystemSamplerOptions): SystemSampler {
  const probe = (options as CreateSystemSamplerOptions | undefined)?.probe as SystemProbe | null | undefined;
  if (probe === undefined || probe === null || typeof probe.sample !== "function") {
    throw new TypeError(MISSING_PROBE_MESSAGE);
  }
  const minIntervalMs = Math.max(
    0,
    Number.isFinite(options?.minIntervalMs) ? (options?.minIntervalMs ?? DEFAULT_MIN_INTERVAL_MS) : DEFAULT_MIN_INTERVAL_MS,
  );
  const includeHostname = options?.includeHostname ?? false;
  const enableGpu = options?.enableGpu ?? true;
  const now = options?.now ?? Date.now;

  let cachedSnapshot: SystemSnapshot | undefined;
  let cachedAtMs = Number.NEGATIVE_INFINITY;
  let inFlight: Promise<SystemSnapshot> | undefined;

  return {
    async sample(signal?: AbortSignal): Promise<SystemSnapshot> {
      if (signal?.aborted) {
        throw abortError(signal);
      }

      if (cachedSnapshot !== undefined && now() - cachedAtMs < minIntervalMs) {
        return cachedSnapshot;
      }

      if (inFlight === undefined) {
        const pending = Promise.resolve()
          .then(() => probe.sample({ includeHostname, enableGpu }))
          .then((snapshot) => {
            cachedSnapshot = snapshot;
            cachedAtMs = now();
            return snapshot;
          })
          .finally(() => {
            if (inFlight === pending) {
              inFlight = undefined;
            }
          });
        inFlight = pending;
      }

      return awaitWithSignal(inFlight, signal);
    },
  };
}

import type { SystemSnapshot } from "../index.js";
import { createNativeSystemProbe } from "./probe.js";
import type { CreateSystemSamplerOptions, SystemSampler } from "./types.js";

const DEFAULT_MIN_INTERVAL_MS = 1000;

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
 */
export function createSystemSampler(options?: CreateSystemSamplerOptions): SystemSampler {
  const probe = options?.probe ?? createNativeSystemProbe();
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

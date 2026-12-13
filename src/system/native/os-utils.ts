import os from "node:os";

export interface OsCpuTicks {
  total: number;
  idle: number;
}

export function extractOsCpuTicks(cpus: readonly os.CpuInfo[]): OsCpuTicks[] {
  return cpus.map((cpu) => {
    const t = cpu.times;
    const total = t.user + t.nice + t.sys + t.idle + t.irq;
    return { total, idle: t.idle };
  });
}

export function computeTickPercent(prev: OsCpuTicks | undefined, curr: OsCpuTicks): number {
  const dtTotal = prev !== undefined ? curr.total - prev.total : curr.total;
  const dtIdle = prev !== undefined ? curr.idle - prev.idle : curr.idle;
  if (dtTotal <= 0) {
    return 0;
  }
  const busy = Math.max(0, dtTotal - Math.max(0, dtIdle));
  return Math.min(100, Math.max(0, Number(((busy / dtTotal) * 100).toFixed(1))));
}

export function abortReason(signal: AbortSignal): unknown {
  return signal.reason ?? new DOMException("The operation was aborted.", "AbortError");
}

export function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) {
    throw abortReason(signal);
  }
}

export function raceWithAbort<T>(promise: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (signal === undefined) {
    return promise;
  }
  if (signal.aborted) {
    void promise.catch(() => {});
    return Promise.reject(abortReason(signal));
  }
  return new Promise<T>((resolve, reject) => {
    const onAbort = (): void => {
      reject(abortReason(signal));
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

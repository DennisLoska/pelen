import os from "node:os";
import type { CpuTelemetry, DiskTelemetry, MemoryTelemetry, SystemSnapshot } from "../index.js";
import { defaultExecFile, probeGpus } from "./gpu.js";
import {
  defaultLinuxReaderDeps,
  sampleLinux,
  type LinuxProbeState,
  type LinuxReaderDeps,
} from "./linux.js";
import { sampleMacOs } from "./macos.js";
import {
  computeTickPercent,
  extractOsCpuTicks,
  raceWithAbort,
  throwIfAborted,
  type OsCpuTicks,
} from "./os-utils.js";
import type { SystemProbe, SystemProbeOptions } from "../server/types.js";
import type { NativeSystemProbeDeps } from "./types.js";

function sampleNodeOs(prevTicks: OsCpuTicks[] | undefined): {
  cpu: CpuTelemetry;
  memory: MemoryTelemetry;
  disks: DiskTelemetry[];
  nextTicks: OsCpuTicks[];
} {
  const cpus = os.cpus();
  const nextTicks = extractOsCpuTicks(cpus);
  const cores = nextTicks.map((tick, idx) => computeTickPercent(prevTicks?.[idx], tick));
  const usagePercent =
    cores.length > 0
      ? Number((cores.reduce((acc, v) => acc + v, 0) / cores.length).toFixed(1))
      : 0;
  const rawLoad = os.loadavg();
  const loadAvg: [number, number, number] = [rawLoad[0] ?? 0, rawLoad[1] ?? 0, rawLoad[2] ?? 0];
  const cpuModel = cpus[0]?.model;

  const totalBytes = os.totalmem();
  const freeBytes = os.freemem();
  const usedBytes = Math.max(0, totalBytes - freeBytes);

  return {
    cpu: {
      usagePercent,
      cores,
      loadAvg,
      ...(cpuModel !== undefined ? { model: cpuModel } : {}),
    },
    memory: {
      totalBytes,
      usedBytes,
      freeBytes,
      cachedBytes: 0,
      swapTotalBytes: 0,
      swapUsedBytes: 0,
    },
    disks: [],
    nextTicks,
  };
}

/**
 * Creates a native OS + GPU System Probe dispatching by platform (`linux` reads
 * `/proc` and `statfs`, `darwin` runs `sysctl`/`vm_stat`/`iostat`/`df`, anything
 * else falls back to `node:os`). GPUs are probed via `nvidia-smi` / `rocm-smi`
 * with `shell: false`. Omits `hostname` unless `includeHostname: true` is passed.
 *
 * Host Entry Point only (Node, Bun, Deno): it needs the `os`, `fs` and
 * `child_process` Host Capabilities. On edge runtimes implement `SystemProbe`.
 *
 * @param deps - Optional dependency overrides (platform, `execFile`, clock, file readers).
 *   Defaults to the real `process.platform`, `node:child_process`, `Date.now` and `node:fs/promises`.
 * @returns A stateful System Probe; CPU usage is computed from deltas between samples.
 * @example
 * ```ts
 * import { createSystemSampler } from "@pelen/kit/system/server";
 * import { createNativeSystemProbe } from "@pelen/kit/system/native";
 *
 * const sampler = createSystemSampler({ probe: createNativeSystemProbe(), minIntervalMs: 1_000 });
 * const snapshot = await sampler.sample();
 * console.log(snapshot.cpu.usagePercent);
 * ```
 */
export function createNativeSystemProbe(deps?: NativeSystemProbeDeps): SystemProbe {
  const platform = deps?.platform ?? process.platform;
  const execFile = deps?.execFile ?? defaultExecFile;
  const now = deps?.now ?? Date.now;
  const linuxDeps: LinuxReaderDeps = {
    readFile: deps?.readFile ?? defaultLinuxReaderDeps.readFile,
    readdir: deps?.readdir ?? defaultLinuxReaderDeps.readdir,
    statfs: deps?.statfs ?? defaultLinuxReaderDeps.statfs,
  };

  const linuxState: LinuxProbeState = {};
  const enoentCache = new Map<string, number>();
  let prevOsTicks: OsCpuTicks[] | undefined;

  return {
    async sample(options?: SystemProbeOptions): Promise<SystemSnapshot> {
      const signal = options?.signal;
      throwIfAborted(signal);

      const timestamp = now();
      const enableGpu = options?.enableGpu ?? true;
      const includeHostname = options?.includeHostname ?? false;

      const gpuPromise = enableGpu
        ? probeGpus(execFile, timestamp, enoentCache, signal)
        : Promise.resolve([]);

      const hostPromise = (async (): Promise<{
        cpu: CpuTelemetry;
        memory: MemoryTelemetry;
        disks: DiskTelemetry[];
      }> => {
        if (platform === "linux") {
          const linux = await sampleLinux(linuxDeps, linuxState, timestamp, signal);
          throwIfAborted(signal);
          if (linux !== undefined) {
            return linux;
          }
          const fallback = sampleNodeOs(prevOsTicks);
          prevOsTicks = fallback.nextTicks;
          return fallback;
        }
        if (platform === "darwin") {
          const mac = await sampleMacOs(execFile, timestamp, enoentCache, prevOsTicks, signal);
          throwIfAborted(signal);
          prevOsTicks = mac.nextTicks;
          return mac;
        }
        const fallback = sampleNodeOs(prevOsTicks);
        prevOsTicks = fallback.nextTicks;
        return fallback;
      })();

      const [hostMetrics, gpus] = await raceWithAbort(
        Promise.all([hostPromise, gpuPromise]),
        signal,
      );
      throwIfAborted(signal);

      return {
        timestamp,
        platform,
        ...(includeHostname ? { hostname: os.hostname() } : {}),
        uptimeSec: Math.floor(os.uptime()),
        cpu: hostMetrics.cpu,
        memory: hostMetrics.memory,
        gpus,
        disks: hostMetrics.disks,
      };
    },
  };
}

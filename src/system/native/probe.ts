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
 * Creates a native OS + GPU System Probe that dispatches by platform.
 *
 * On `linux` it reads `/proc/stat`, `/proc/meminfo`, `/proc/diskstats`, `/proc/mounts`,
 * `/sys/class/thermal` and `statfs` for each mount; on `darwin` it runs `sysctl`, `vm_stat`,
 * `df` and `iostat`; elsewhere (or when `/proc` is unreadable) it falls back to `node:os`
 * with no disk data. When GPU probing is enabled it also runs `nvidia-smi` and `rocm-smi`.
 * On Linux and the `node:os` fallback, CPU percentages (and Linux disk I/O rates) are deltas
 * against the previous `sample()` call of the same probe, so the first sample reports
 * utilization since boot and no disk rates. On `darwin`, disk `iops` and (when `iostat` is
 * available and its output parses) `cpu.usagePercent` come from a single `iostat -c 1` report,
 * so they are averages since boot rather than current load; otherwise `cpu.usagePercent` is
 * the `os.cpus()` per-core average since the previous sample (since boot on the first). `iops`
 * is the total across the disks `iostat` reports (at most 3 by default) and is set on the
 * first `df` entry only. Disk read/write byte rates and `fsType` are reported on Linux only.
 * The snapshot omits `hostname` unless `includeHostname: true` is passed.
 *
 * @param deps - Optional host seams (platform, clock, file system and command runner) for tests.
 * @returns A stateful {@link SystemProbe}.
 * @remarks Node, Bun and Deno only (Node APIs: `node:os`, `node:fs/promises`, `node:child_process`).
 * Commands run through native `execFile` with `shell: false`, a 1.5 s timeout (4 s for the GPU tools) and a
 * bounded output buffer; a missing binary (`ENOENT`) is skipped for 60 seconds and failed commands
 * yield partial data rather than errors, except that a failing GPU tool repeats its last reading for
 * up to 30 seconds. `sample()` rejects only with the abort reason when
 * its `signal` is aborted. Prefer wrapping the probe in {@link createSystemSampler} to coalesce
 * concurrent requests.
 * @example
 * ```ts
 * import { createNativeSystemProbe } from "@pelen/kit/system/native";
 *
 * const probe = createNativeSystemProbe();
 * const snapshot = await probe.sample({
 *   enableGpu: false,
 *   signal: AbortSignal.timeout(5_000),
 * });
 * console.log(snapshot.platform, snapshot.cpu.usagePercent, snapshot.disks.length);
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

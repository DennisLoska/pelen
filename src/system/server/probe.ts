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
import type { NativeSystemProbeDeps, SystemProbe, SystemProbeOptions } from "./types.js";

interface OsCpuTicks {
  total: number;
  idle: number;
}

function readOsCpuTicks(): OsCpuTicks[] {
  return os.cpus().map((cpu) => {
    const t = cpu.times;
    const total = t.user + t.nice + t.sys + t.idle + t.irq;
    return { total, idle: t.idle };
  });
}

function computeTickPercent(prev: OsCpuTicks | undefined, curr: OsCpuTicks): number {
  const dtTotal = prev !== undefined ? curr.total - prev.total : curr.total;
  const dtIdle = prev !== undefined ? curr.idle - prev.idle : curr.idle;
  if (dtTotal <= 0) {
    return 0;
  }
  const busy = Math.max(0, dtTotal - Math.max(0, dtIdle));
  return Math.min(100, Math.max(0, Number(((busy / dtTotal) * 100).toFixed(1))));
}

function sampleNodeOs(prevTicks: OsCpuTicks[] | undefined): {
  cpu: CpuTelemetry;
  memory: MemoryTelemetry;
  disks: DiskTelemetry[];
  nextTicks: OsCpuTicks[];
} {
  const nextTicks = readOsCpuTicks();
  const cores = nextTicks.map((tick, idx) => computeTickPercent(prevTicks?.[idx], tick));
  const usagePercent =
    cores.length > 0
      ? Number((cores.reduce((acc, v) => acc + v, 0) / cores.length).toFixed(1))
      : 0;
  const rawLoad = os.loadavg();
  const loadAvg: [number, number, number] = [rawLoad[0] ?? 0, rawLoad[1] ?? 0, rawLoad[2] ?? 0];
  const cpuModel = os.cpus()[0]?.model;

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
 * Creates a native OS + GPU System Probe dispatching by platform (`linux`, `darwin`,
 * or `node:os` fallback). Omits `hostname` unless `includeHostname: true` is passed.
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
      const timestamp = now();
      const enableGpu = options?.enableGpu ?? true;
      const includeHostname = options?.includeHostname ?? false;

      const gpuPromise = enableGpu
        ? probeGpus(execFile, timestamp, enoentCache, options?.signal)
        : Promise.resolve([]);

      let hostMetrics: { cpu: CpuTelemetry; memory: MemoryTelemetry; disks: DiskTelemetry[] };

      if (platform === "linux") {
        const linux = await sampleLinux(linuxDeps, linuxState, timestamp);
        if (linux !== undefined) {
          hostMetrics = linux;
        } else {
          const fallback = sampleNodeOs(prevOsTicks);
          prevOsTicks = fallback.nextTicks;
          hostMetrics = fallback;
        }
      } else if (platform === "darwin") {
        hostMetrics = await sampleMacOs(execFile, timestamp, enoentCache, options?.signal);
      } else {
        const fallback = sampleNodeOs(prevOsTicks);
        prevOsTicks = fallback.nextTicks;
        hostMetrics = fallback;
      }

      const gpus = await gpuPromise;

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

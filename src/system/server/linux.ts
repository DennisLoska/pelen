import { readdir as fsReaddir, readFile as fsReadFile, statfs as fsStatfs } from "node:fs/promises";
import os from "node:os";
import type { CpuTelemetry, DiskTelemetry, MemoryTelemetry } from "../index.js";
import {
  parseLinuxDiskstats,
  parseLinuxMeminfo,
  parseLinuxMounts,
  parseLinuxProcStat,
  type LinuxCpuTicks,
  type LinuxDiskstatEntry,
  type LinuxMountEntry,
  type LinuxProcStatSample,
} from "./linux-parsers.js";
import { throwIfAborted } from "./os-utils.js";
import type { StatFsResult } from "./types.js";

export {
  parseLinuxDiskstats,
  parseLinuxMeminfo,
  parseLinuxMounts,
  parseLinuxProcStat,
  type LinuxCpuTicks,
  type LinuxDiskstatEntry,
  type LinuxMountEntry,
  type LinuxProcStatSample,
};

export interface LinuxProbeState {
  prevStat?: LinuxProcStatSample;
  prevDiskstats?: Record<string, LinuxDiskstatEntry>;
  prevTimestampMs?: number;
}

export interface LinuxReaderDeps {
  readFile: (path: string, signal?: AbortSignal) => Promise<string>;
  readdir: (path: string) => Promise<string[]>;
  statfs: (path: string) => Promise<StatFsResult>;
}

const PREFERRED_THERMAL_TYPES = [
  "x86_pkg_temp",
  "k10temp",
  "coretemp",
  "cpu-thermal",
  "soc_thermal",
  "acpitz",
];

function computeCpuPercent(prev: LinuxCpuTicks | undefined, curr: LinuxCpuTicks): number {
  const dtTotal = prev !== undefined ? curr.total - prev.total : curr.total;
  const dtIdle = prev !== undefined ? curr.idle - prev.idle : curr.idle;
  if (dtTotal <= 0) return 0;
  const busy = Math.max(0, dtTotal - Math.max(0, dtIdle));
  return Math.min(100, Math.max(0, Number(((busy / dtTotal) * 100).toFixed(1))));
}

function resolveDiskstatKey(
  devicePath: string,
  stats: Record<string, LinuxDiskstatEntry>,
): string | undefined {
  const base = devicePath.replace(/^\/dev\//, "");
  if (Object.hasOwn(stats, base)) return base;
  const strippedNvme = base.replace(/p\d+$/, "");
  if (Object.hasOwn(stats, strippedNvme)) return strippedNvme;
  const strippedSd = base.replace(/\d+$/, "");
  if (Object.hasOwn(stats, strippedSd)) return strippedSd;
  return undefined;
}

export async function readLinuxThermalTempC(
  deps: LinuxReaderDeps,
  signal?: AbortSignal,
): Promise<number | undefined> {
  throwIfAborted(signal);
  let entries: string[];
  try {
    entries = await deps.readdir("/sys/class/thermal");
  } catch (err) {
    if (signal?.aborted) throw signal.reason ?? err;
    return undefined;
  }
  throwIfAborted(signal);

  const zones = entries.filter((name) => name.startsWith("thermal_zone"));
  let bestTemp: number | undefined;
  let bestPriority = Number.POSITIVE_INFINITY;

  await Promise.all(
    zones.map(async (zone) => {
      throwIfAborted(signal);
      try {
        const [rawTemp, rawType] = await Promise.all([
          deps.readFile(`/sys/class/thermal/${zone}/temp`, signal),
          deps.readFile(`/sys/class/thermal/${zone}/type`, signal).catch((err) => {
            if (signal?.aborted) throw signal.reason ?? err;
            return "";
          }),
        ]);
        throwIfAborted(signal);
        const trimmedTemp = rawTemp.trim();
        if (trimmedTemp.length === 0) return;
        const rawNum = Number(trimmedTemp);
        if (!Number.isFinite(rawNum)) return;
        const tempC = Math.abs(rawNum) >= 1000 ? rawNum / 1000 : rawNum;
        if (tempC < -20 || tempC > 150) return;
        const zoneType = rawType.trim().toLowerCase();
        const idx = PREFERRED_THERMAL_TYPES.indexOf(zoneType);
        const priority = idx === -1 ? PREFERRED_THERMAL_TYPES.length : idx;
        if (priority < bestPriority) {
          bestPriority = priority;
          bestTemp = Number(tempC.toFixed(1));
        }
      } catch (err) {
        if (signal?.aborted) throw signal.reason ?? err;
        // Ignore unreadable thermal zones.
      }
    }),
  );

  throwIfAborted(signal);
  return bestTemp;
}

export const defaultLinuxReaderDeps: LinuxReaderDeps = {
  readFile: (path, signal) =>
    fsReadFile(path, { encoding: "utf8", ...(signal !== undefined ? { signal } : {}) }),
  readdir: (path) => fsReaddir(path),
  statfs: async (path) => {
    const s = await fsStatfs(path);
    return {
      bsize: Number(s.bsize),
      blocks: Number(s.blocks),
      bfree: Number(s.bfree),
      bavail: Number(s.bavail),
    };
  },
};

export async function sampleLinux(
  deps: LinuxReaderDeps,
  state: LinuxProbeState,
  nowMs: number,
  signal?: AbortSignal,
): Promise<{ cpu: CpuTelemetry; memory: MemoryTelemetry; disks: DiskTelemetry[] } | undefined> {
  throwIfAborted(signal);
  let procStatRaw: string;
  let meminfoRaw: string;
  try {
    [procStatRaw, meminfoRaw] = await Promise.all([
      deps.readFile("/proc/stat", signal),
      deps.readFile("/proc/meminfo", signal),
    ]);
  } catch (err) {
    if (signal?.aborted) throw signal.reason ?? err;
    return undefined;
  }
  throwIfAborted(signal);

  const [diskstatsRaw, mountsRaw, temperatureC] = await Promise.all([
    deps.readFile("/proc/diskstats", signal).catch((err) => {
      if (signal?.aborted) throw signal.reason ?? err;
      return "";
    }),
    deps.readFile("/proc/mounts", signal).catch((err) => {
      if (signal?.aborted) throw signal.reason ?? err;
      return "";
    }),
    readLinuxThermalTempC(deps, signal),
  ]);
  throwIfAborted(signal);

  const stat = parseLinuxProcStat(procStatRaw);
  const memory = parseLinuxMeminfo(meminfoRaw);
  const nextDiskstats = diskstatsRaw.length > 0 ? parseLinuxDiskstats(diskstatsRaw) : {};
  const mounts = mountsRaw.length > 0 ? parseLinuxMounts(mountsRaw) : [];

  const usagePercent = computeCpuPercent(state.prevStat?.overall, stat.overall);
  const cores = stat.cores.map((core, i) => computeCpuPercent(state.prevStat?.cores[i], core));
  const rawLoad = os.loadavg();
  const loadAvg: [number, number, number] = [rawLoad[0] ?? 0, rawLoad[1] ?? 0, rawLoad[2] ?? 0];
  const cpuModel = os.cpus()[0]?.model;

  const dtSec =
    state.prevTimestampMs !== undefined && nowMs > state.prevTimestampMs
      ? (nowMs - state.prevTimestampMs) / 1000
      : 0;

  const disks: DiskTelemetry[] = [];
  await Promise.all(
    mounts.map(async (entry) => {
      throwIfAborted(signal);
      try {
        const fs = await deps.statfs(entry.mount);
        throwIfAborted(signal);
        const totalBytes = Math.max(0, fs.blocks * fs.bsize);
        if (totalBytes === 0) return;
        const availableBytes = Math.max(0, fs.bavail * fs.bsize);
        const usedBytes = Math.max(0, (fs.blocks - fs.bfree) * fs.bsize);

        let readBytesPerSec: number | undefined;
        let writeBytesPerSec: number | undefined;
        let iops: number | undefined;

        const key = resolveDiskstatKey(entry.device, nextDiskstats);
        const prev = key !== undefined ? state.prevDiskstats?.[key] : undefined;
        const curr = key !== undefined ? nextDiskstats[key] : undefined;
        if (prev !== undefined && curr !== undefined && dtSec > 0) {
          const dRead = Math.max(0, curr.sectorsRead - prev.sectorsRead);
          const dWrite = Math.max(0, curr.sectorsWritten - prev.sectorsWritten);
          const dOps = Math.max(0, curr.reads - prev.reads) + Math.max(0, curr.writes - prev.writes);
          readBytesPerSec = Math.round((dRead * 512) / dtSec);
          writeBytesPerSec = Math.round((dWrite * 512) / dtSec);
          iops = Math.round(dOps / dtSec);
        }

        disks.push({
          mount: entry.mount,
          device: entry.device,
          fsType: entry.fsType,
          totalBytes,
          usedBytes,
          availableBytes,
          ...(readBytesPerSec !== undefined ? { readBytesPerSec } : {}),
          ...(writeBytesPerSec !== undefined ? { writeBytesPerSec } : {}),
          ...(iops !== undefined ? { iops } : {}),
        });
      } catch (err) {
        if (signal?.aborted) throw signal.reason ?? err;
        // Ignore mounts that cannot be statfs'd.
      }
    }),
  );

  throwIfAborted(signal);
  disks.sort((a, b) => a.mount.localeCompare(b.mount));
  state.prevStat = stat;
  state.prevDiskstats = nextDiskstats;
  state.prevTimestampMs = nowMs;

  return {
    cpu: {
      usagePercent,
      cores,
      loadAvg,
      ...(temperatureC !== undefined ? { temperatureC } : {}),
      ...(cpuModel !== undefined ? { model: cpuModel } : {}),
    },
    memory,
    disks,
  };
}

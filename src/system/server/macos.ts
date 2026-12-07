import os from "node:os";
import type { CpuTelemetry, DiskTelemetry, MemoryTelemetry } from "../index.js";
import { buildSafeExecOptions, ENOENT_CACHE_TTL_MS, isEnoentCacheHit, isEnoentError } from "./gpu.js";
import { computeTickPercent, extractOsCpuTicks, throwIfAborted, type OsCpuTicks } from "./os-utils.js";
import type { ExecFileLike } from "./types.js";

export interface MacOsSysctlInfo {
  totalBytes?: number;
  cpuModel?: string;
  swapTotalBytes: number;
  swapUsedBytes: number;
}

export interface MacOsIostatInfo {
  cpuUsagePercent?: number;
  throughputBytesPerSec?: number;
  iops?: number;
}

function parseUnitBytes(numStr: string, unit: string): number {
  const value = Number(numStr);
  if (!Number.isFinite(value)) {
    return 0;
  }
  switch (unit.toUpperCase()) {
    case "K":
      return Math.round(value * 1024);
    case "M":
      return Math.round(value * 1024 ** 2);
    case "G":
      return Math.round(value * 1024 ** 3);
    case "T":
      return Math.round(value * 1024 ** 4);
    default:
      return Math.round(value);
  }
}

/** Parses `sysctl hw.memsize machdep.cpu.brand_string vm.swapusage` output. */
export function parseMacOsSysctl(output: string): MacOsSysctlInfo {
  let totalBytes: number | undefined;
  let cpuModel: string | undefined;
  let swapTotalBytes = 0;
  let swapUsedBytes = 0;

  for (const rawLine of output.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (line.startsWith("hw.memsize:")) {
      const n = Number(line.slice("hw.memsize:".length).trim());
      if (Number.isFinite(n) && n > 0) {
        totalBytes = n;
      }
    } else if (line.startsWith("machdep.cpu.brand_string:")) {
      const model = line.slice("machdep.cpu.brand_string:".length).trim();
      if (model.length > 0) {
        cpuModel = model;
      }
    } else if (line.startsWith("vm.swapusage:")) {
      const totalMatch = /total\s*=\s*([0-9.]+)([KMGTB]?)/i.exec(line);
      const usedMatch = /used\s*=\s*([0-9.]+)([KMGTB]?)/i.exec(line);
      if (totalMatch?.[1] !== undefined) {
        swapTotalBytes = parseUnitBytes(totalMatch[1], totalMatch[2] ?? "M");
      }
      if (usedMatch?.[1] !== undefined) {
        swapUsedBytes = parseUnitBytes(usedMatch[1], usedMatch[2] ?? "M");
      }
    }
  }

  return {
    ...(totalBytes !== undefined ? { totalBytes } : {}),
    ...(cpuModel !== undefined ? { cpuModel } : {}),
    swapTotalBytes,
    swapUsedBytes,
  };
}

/** Parses macOS `vm_stat` output into byte-denominated memory telemetry. */
export function parseMacOsVmStat(
  output: string,
  totalBytes: number,
  swapTotalBytes = 0,
  swapUsedBytes = 0,
): MemoryTelemetry {
  const pageSizeMatch = /page size of (\d+) bytes/i.exec(output);
  const pageSize = pageSizeMatch?.[1] !== undefined ? Number(pageSizeMatch[1]) : 4096;
  const counts = new Map<string, number>();

  for (const rawLine of output.split(/\r?\n/)) {
    const match = /^([^:]+):\s+(\d+)\.?$/.exec(rawLine.trim());
    if (match?.[1] !== undefined && match[2] !== undefined) {
      counts.set(match[1].trim().toLowerCase(), Number(match[2]));
    }
  }

  const active = (counts.get("pages active") ?? 0) * pageSize;
  const wired = (counts.get("pages wired down") ?? 0) * pageSize;
  const compressed = (counts.get("pages occupied by compressor") ?? 0) * pageSize;
  const cached =
    ((counts.get("file-backed pages") ?? 0) + (counts.get("pages purgeable") ?? 0)) * pageSize;
  const usedBytes = Math.min(totalBytes, Math.max(0, active + wired + compressed));
  const cachedBytes = Math.min(Math.max(0, totalBytes - usedBytes), Math.max(0, cached));
  const remainingFreeBytes = Math.max(0, totalBytes - usedBytes - cachedBytes);
  const pagesFree = counts.get("pages free");
  const freeBytes =
    pagesFree !== undefined
      ? Math.min(Math.max(0, pagesFree * pageSize), remainingFreeBytes)
      : remainingFreeBytes;

  return {
    totalBytes,
    usedBytes,
    freeBytes,
    cachedBytes,
    swapTotalBytes,
    swapUsedBytes,
  };
}

/** Parses POSIX `df -kP` output on macOS, filtering virtual mounts. */
export function parseMacOsDf(output: string): DiskTelemetry[] {
  const disks: DiskTelemetry[] = [];
  const seenMounts = new Set<string>();
  const lines = output.split(/\r?\n/).slice(1);

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (line.length === 0) {
      continue;
    }
    const parts = line.split(/\s+/);
    if (parts.length < 6) {
      continue;
    }
    const device = parts[0]!;
    if (!device.startsWith("/dev/")) {
      continue;
    }
    const totalKb = Number(parts[1]);
    const usedKb = Number(parts[2]);
    const availKb = Number(parts[3]);
    const mount = parts.slice(5).join(" ");
    if (
      !Number.isFinite(totalKb) ||
      !Number.isFinite(usedKb) ||
      !Number.isFinite(availKb) ||
      totalKb <= 0
    ) {
      continue;
    }
    if (
      mount.startsWith("/System/Volumes/") &&
      mount !== "/System/Volumes/Data"
    ) {
      continue;
    }
    if (seenMounts.has(mount)) {
      continue;
    }
    seenMounts.add(mount);

    disks.push({
      mount,
      device,
      totalBytes: totalKb * 1024,
      usedBytes: usedKb * 1024,
      availableBytes: availKb * 1024,
    });
  }

  return disks;
}

/** Parses macOS `iostat -c 1` output for aggregate CPU utilization and disk I/O. */
export function parseMacOsIostat(output: string): MacOsIostatInfo {
  const lines = output
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
  if (lines.length < 3) {
    return {};
  }
  const header = lines[1]!.split(/\s+/);
  const values = lines[lines.length - 1]!.split(/\s+/).map(Number);
  if (values.length !== header.length || values.some((v) => !Number.isFinite(v))) {
    return {};
  }

  let cpuUsagePercent: number | undefined;
  const usIdx = header.indexOf("us");
  const syIdx = header.indexOf("sy");
  const idIdx = header.indexOf("id");
  if (idIdx !== -1 && values[idIdx] !== undefined) {
    cpuUsagePercent = Math.min(100, Math.max(0, Number((100 - values[idIdx]!).toFixed(1))));
  } else if (
    usIdx !== -1 &&
    syIdx !== -1 &&
    values[usIdx] !== undefined &&
    values[syIdx] !== undefined
  ) {
    cpuUsagePercent = Math.min(100, Math.max(0, Number((values[usIdx]! + values[syIdx]!).toFixed(1))));
  }

  let totalTps = 0;
  let totalMbPerSec = 0;
  let foundDisk = false;
  for (let i = 0; i < header.length; i += 1) {
    if (header[i] === "tps" && values[i] !== undefined) {
      totalTps += values[i]!;
      foundDisk = true;
    } else if (header[i] === "MB/s" && values[i] !== undefined) {
      totalMbPerSec += values[i]!;
      foundDisk = true;
    }
  }

  return {
    ...(cpuUsagePercent !== undefined ? { cpuUsagePercent } : {}),
    ...(foundDisk ? { iops: Math.round(totalTps), throughputBytesPerSec: Math.round(totalMbPerSec * 1024 * 1024) } : {}),
  };
}

async function safeExecCached(
  execFile: ExecFileLike,
  binary: string,
  args: readonly string[],
  nowMs: number,
  enoentCache: Map<string, number>,
  signal?: AbortSignal,
): Promise<string | undefined> {
  throwIfAborted(signal);
  if (isEnoentCacheHit(enoentCache, binary, nowMs)) {
    return undefined;
  }
  try {
    const { stdout } = await execFile(binary, args, buildSafeExecOptions(signal));
    throwIfAborted(signal);
    enoentCache.delete(binary);
    return stdout;
  } catch (err) {
    if (signal?.aborted) {
      throw signal.reason ?? err;
    }
    if (isEnoentError(err)) {
      enoentCache.set(binary, nowMs + ENOENT_CACHE_TTL_MS);
    }
    return undefined;
  }
}

export async function sampleMacOs(
  execFile: ExecFileLike,
  nowMs: number,
  enoentCache: Map<string, number>,
  prevTicks?: OsCpuTicks[],
  signal?: AbortSignal,
): Promise<{
  cpu: CpuTelemetry;
  memory: MemoryTelemetry;
  disks: DiskTelemetry[];
  nextTicks: OsCpuTicks[];
}> {
  throwIfAborted(signal);
  const [sysctlOut, vmStatOut, dfOut, iostatOut] = await Promise.all([
    safeExecCached(
      execFile,
      "sysctl",
      ["hw.memsize", "machdep.cpu.brand_string", "vm.swapusage"],
      nowMs,
      enoentCache,
      signal,
    ),
    safeExecCached(execFile, "vm_stat", [], nowMs, enoentCache, signal),
    safeExecCached(execFile, "df", ["-kP"], nowMs, enoentCache, signal),
    safeExecCached(execFile, "iostat", ["-c", "1"], nowMs, enoentCache, signal),
  ]);
  throwIfAborted(signal);

  const sysctl = sysctlOut !== undefined ? parseMacOsSysctl(sysctlOut) : { swapTotalBytes: 0, swapUsedBytes: 0 };
  const totalBytes = sysctl.totalBytes ?? os.totalmem();
  const memory =
    vmStatOut !== undefined
      ? parseMacOsVmStat(vmStatOut, totalBytes, sysctl.swapTotalBytes, sysctl.swapUsedBytes)
      : {
          totalBytes,
          usedBytes: Math.max(0, totalBytes - os.freemem()),
          freeBytes: os.freemem(),
          cachedBytes: 0,
          swapTotalBytes: sysctl.swapTotalBytes,
          swapUsedBytes: sysctl.swapUsedBytes,
        };

  const iostat = iostatOut !== undefined ? parseMacOsIostat(iostatOut) : {};
  const disks = dfOut !== undefined ? parseMacOsDf(dfOut) : [];
  if (disks[0] !== undefined && iostat.iops !== undefined) {
    disks[0].iops = iostat.iops;
  }

  const cpus = os.cpus();
  const nextTicks = extractOsCpuTicks(cpus);
  const cores = nextTicks.map((tick, idx) => computeTickPercent(prevTicks?.[idx], tick));
  const avgCoreUsage =
    cores.length > 0
      ? Number((cores.reduce((acc, v) => acc + v, 0) / cores.length).toFixed(1))
      : 0;
  const rawLoad = os.loadavg();
  const loadAvg: [number, number, number] = [rawLoad[0] ?? 0, rawLoad[1] ?? 0, rawLoad[2] ?? 0];
  const cpuModel = sysctl.cpuModel ?? cpus[0]?.model;
  const usagePercent = iostat.cpuUsagePercent ?? avgCoreUsage;

  return {
    cpu: {
      usagePercent,
      cores,
      loadAvg,
      ...(cpuModel !== undefined ? { model: cpuModel } : {}),
    },
    memory,
    disks,
    nextTicks,
  };
}

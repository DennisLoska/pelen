import type { MemoryTelemetry } from "../index.js";

export interface LinuxCpuTicks {
  total: number;
  idle: number;
}

export interface LinuxProcStatSample {
  overall: LinuxCpuTicks;
  cores: LinuxCpuTicks[];
}

export interface LinuxDiskstatEntry {
  reads: number;
  sectorsRead: number;
  writes: number;
  sectorsWritten: number;
}

export interface LinuxMountEntry {
  device: string;
  mount: string;
  fsType: string;
}

const VIRTUAL_FS_TYPES = new Set([
  "autofs",
  "binfmt_misc",
  "bpf",
  "cgroup",
  "cgroup2",
  "configfs",
  "debugfs",
  "devpts",
  "devtmpfs",
  "efivarfs",
  "fuse.gvfsd-fuse",
  "fuse.portal",
  "fusectl",
  "hugetlbfs",
  "mqueue",
  "nsfs",
  "overlay",
  "proc",
  "pstore",
  "ramfs",
  "rpc_pipefs",
  "securityfs",
  "selinuxfs",
  "squashfs",
  "sysfs",
  "tmpfs",
  "tracefs",
]);

const VIRTUAL_MOUNT_PREFIXES = ["/proc", "/sys", "/dev", "/run", "/snap"] as const;

function parseCpuFields(parts: string[]): LinuxCpuTicks | undefined {
  const nums: number[] = [];
  for (let i = 1; i < Math.min(parts.length, 9); i += 1) {
    const n = Number(parts[i]);
    if (!Number.isFinite(n)) return undefined;
    nums.push(n);
  }
  if (nums.length < 4) return undefined;
  const idle = (nums[3] ?? 0) + (nums[4] ?? 0);
  let total = 0;
  for (const n of nums) total += n;
  return { total, idle };
}

/** Parses Linux `/proc/stat` into aggregate and per-core tick counters. */
export function parseLinuxProcStat(content: string): LinuxProcStatSample {
  let overall: LinuxCpuTicks = { total: 0, idle: 0 };
  const cores: LinuxCpuTicks[] = [];

  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line.startsWith("cpu")) continue;
    const parts = line.split(/\s+/);
    const label = parts[0];
    if (label === undefined) continue;
    const ticks = parseCpuFields(parts);
    if (ticks === undefined) continue;
    if (label === "cpu") overall = ticks;
    else if (/^cpu\d+$/.test(label)) cores.push(ticks);
  }

  return { overall, cores };
}

/** Parses Linux `/proc/meminfo` into byte-denominated memory telemetry. */
export function parseLinuxMeminfo(content: string): MemoryTelemetry {
  const valuesKb = new Map<string, number>();

  for (const rawLine of content.split(/\r?\n/)) {
    const match = /^([A-Za-z0-9_()]+):\s+(\d+)/.exec(rawLine.trim());
    if (match?.[1] !== undefined && match[2] !== undefined) {
      const num = Number(match[2]);
      if (Number.isFinite(num)) valuesKb.set(match[1], num);
    }
  }

  const totalBytes = (valuesKb.get("MemTotal") ?? 0) * 1024;
  const memFreeKb = valuesKb.get("MemFree");
  const memFreeBytes = (memFreeKb ?? 0) * 1024;
  const buffersBytes = (valuesKb.get("Buffers") ?? 0) * 1024;
  const rawCachedBytes = (valuesKb.get("Cached") ?? 0) * 1024;
  const shmemBytes = (valuesKb.get("Shmem") ?? 0) * 1024;
  const sReclaimableBytes = (valuesKb.get("SReclaimable") ?? 0) * 1024;
  const reclaimableCacheBytes =
    Math.max(0, rawCachedBytes - shmemBytes) + buffersBytes + sReclaimableBytes;
  const memAvailableKb = valuesKb.get("MemAvailable");
  const availableBytes =
    memAvailableKb !== undefined
      ? Math.min(totalBytes, memAvailableKb * 1024)
      : Math.min(totalBytes, memFreeBytes + reclaimableCacheBytes);

  const usedBytes = Math.max(0, totalBytes - availableBytes);
  const cachedBytes = Math.min(reclaimableCacheBytes, Math.max(0, totalBytes - usedBytes));
  const unallocatedBound = Math.max(0, totalBytes - usedBytes - cachedBytes);
  const freeBytes =
    memFreeKb !== undefined ? Math.min(memFreeBytes, unallocatedBound) : unallocatedBound;
  const swapTotalBytes = (valuesKb.get("SwapTotal") ?? 0) * 1024;
  const swapFreeBytes = (valuesKb.get("SwapFree") ?? 0) * 1024;
  const swapUsedBytes = Math.max(0, swapTotalBytes - swapFreeBytes);

  return { totalBytes, usedBytes, freeBytes, cachedBytes, swapTotalBytes, swapUsedBytes };
}

/** Parses Linux `/proc/diskstats` into per-device sector and I/O counters. */
export function parseLinuxDiskstats(content: string): Record<string, LinuxDiskstatEntry> {
  const result: Record<string, LinuxDiskstatEntry> = {};

  for (const rawLine of content.split(/\r?\n/)) {
    const parts = rawLine.trim().split(/\s+/);
    if (parts.length < 10) continue;
    const name = parts[2];
    if (name === undefined || /^(?:loop|ram)\d+$/.test(name)) continue;
    const reads = Number(parts[3]);
    const sectorsRead = Number(parts[5]);
    const writes = Number(parts[7]);
    const sectorsWritten = Number(parts[9]);
    if (
      !Number.isFinite(reads) ||
      !Number.isFinite(sectorsRead) ||
      !Number.isFinite(writes) ||
      !Number.isFinite(sectorsWritten)
    ) {
      continue;
    }
    result[name] = { reads, sectorsRead, writes, sectorsWritten };
  }

  return result;
}

function unescapeMountPath(raw: string): string {
  return raw.replace(/\\([0-7]{3})/g, (_, oct: string) => String.fromCharCode(parseInt(oct, 8)));
}

/** Parses Linux `/proc/mounts` while filtering virtual pseudo-filesystems. */
export function parseLinuxMounts(content: string): LinuxMountEntry[] {
  const byDevice = new Map<string, LinuxMountEntry>();

  for (const rawLine of content.split(/\r?\n/)) {
    const parts = rawLine.trim().split(/\s+/);
    if (parts.length < 3) continue;
    const device = parts[0];
    const rawMount = parts[1];
    const fsType = parts[2];
    if (!device || !rawMount || !fsType) continue;
    if (VIRTUAL_FS_TYPES.has(fsType) || (!device.startsWith("/dev/") && fsType !== "zfs")) {
      continue;
    }
    const mount = unescapeMountPath(rawMount);
    if (
      mount !== "/" &&
      VIRTUAL_MOUNT_PREFIXES.some((prefix) => mount === prefix || mount.startsWith(`${prefix}/`))
    ) {
      continue;
    }
    const existing = byDevice.get(device);
    if (existing === undefined || mount.length < existing.mount.length) {
      byDevice.set(device, { device, mount, fsType });
    }
  }

  return [...byDevice.values()];
}

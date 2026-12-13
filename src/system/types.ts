/** CPU section of a {@link SystemSnapshot}: utilization, load averages and optional sensor data. */
export interface CpuTelemetry {
  /** Aggregate CPU utilization percentage in `[0, 100]`. */
  usagePercent: number;
  /** Per-core CPU utilization percentages in `[0, 100]`. */
  cores: number[];
  /** 1-minute, 5-minute, and 15-minute load averages. */
  loadAvg: [number, number, number];
  /** Optional package or CPU sensor temperature in Celsius. */
  temperatureC?: number;
  /** Optional CPU brand / model description. */
  model?: string;
}

/**
 * GPU vendor reported in {@link GpuTelemetry.vendor}.
 *
 * @remarks The native probe from `@pelen/kit/system/server` emits only `"nvidia"` (from
 * `nvidia-smi`) and `"amd"` (from `rocm-smi`); Apple and Intel GPUs produce no entry.
 * `"apple"`, `"intel"` and `"unknown"` are available to custom `SystemProbe` implementations.
 */
export type GpuVendor = "nvidia" | "amd" | "apple" | "intel" | "unknown";

/** Telemetry for one GPU in {@link SystemSnapshot.gpus}. */
export interface GpuTelemetry {
  /** Zero-based device index as reported by the vendor tool. */
  index: number;
  /** Human-readable GPU model name. */
  name: string;
  /** Vendor that produced the reading. */
  vendor: GpuVendor;
  /** GPU core utilization percentage in `[0, 100]`. */
  utilizationPercent: number;
  /** Video memory in use, in bytes. */
  vramUsedBytes: number;
  /** Total video memory, in bytes. */
  vramTotalBytes: number;
  /** Optional GPU temperature in Celsius. */
  temperatureC?: number;
  /** Optional current power draw in watts. */
  powerWatts?: number;
  /** Optional configured power limit in watts. */
  powerLimitWatts?: number;
  /** Optional fan speed percentage in `[0, 100]`. */
  fanPercent?: number;
}

/** Memory section of a {@link SystemSnapshot}, in bytes. */
export interface MemoryTelemetry {
  /** Total physical memory, in bytes. */
  totalBytes: number;
  /** Memory in use, in bytes. */
  usedBytes: number;
  /** Free memory, in bytes. */
  freeBytes: number;
  /** Page-cache / file-backed memory, in bytes (`0` when the platform does not report it). */
  cachedBytes: number;
  /** Total swap space, in bytes (`0` when unavailable). */
  swapTotalBytes: number;
  /** Swap space in use, in bytes (`0` when unavailable). */
  swapUsedBytes: number;
}

/** Capacity and optional I/O rates for one mounted filesystem in {@link SystemSnapshot.disks}. */
export interface DiskTelemetry {
  /** Mount point path (for example `"/"`). */
  mount: string;
  /** Optional backing device (for example `"/dev/nvme0n1p2"`). */
  device?: string;
  /** Optional filesystem type (for example `"ext4"`); set by the native probe on Linux only. */
  fsType?: string;
  /** Filesystem capacity, in bytes. */
  totalBytes: number;
  /** Space in use, in bytes. */
  usedBytes: number;
  /** Space available to unprivileged users, in bytes. */
  availableBytes: number;
  /**
   * Optional read throughput in bytes per second, measured since the previous sample.
   *
   * @remarks Set by the native probe on Linux only; never set on macOS or the `node:os` fallback.
   */
  readBytesPerSec?: number;
  /**
   * Optional write throughput in bytes per second, measured since the previous sample.
   *
   * @remarks Set by the native probe on Linux only; never set on macOS or the `node:os` fallback.
   */
  writeBytesPerSec?: number;
  /**
   * Optional combined read and write operations per second.
   *
   * @remarks On Linux this is a per-device rate measured since the previous sample. On macOS
   * it is the total across the disks `iostat` reports (at most 3 by default) from a single
   * `iostat -c 1` report (an average since boot), set on the first `df` entry only.
   */
  iops?: number;
}

/**
 * System Snapshot: a point-in-time payload of host CPU, GPU, memory and disk telemetry.
 *
 * @remarks Produced on the server by a `SystemProbe` from `@pelen/kit/system/server` and
 * sent to clients as plain JSON, so every field is serializable.
 */
export interface SystemSnapshot {
  /** Unix epoch timestamp in milliseconds. */
  timestamp: number;
  /** Operating system identifier (for example `"linux"`, `"darwin"`, `"win32"`). */
  platform: string;
  /** Hostname, omitted by default unless explicitly opted in on the server. */
  hostname?: string;
  /** System uptime in seconds. */
  uptimeSec: number;
  /** CPU utilization, load averages and sensor data. */
  cpu: CpuTelemetry;
  /** Physical memory and swap usage. */
  memory: MemoryTelemetry;
  /** One entry per detected GPU; empty when none was found or GPU probing is disabled. */
  gpus: GpuTelemetry[];
  /** One entry per detected mounted filesystem; empty when the platform probe cannot read disks. */
  disks: DiskTelemetry[];
}

/**
 * System Telemetry Client: fetches single System Snapshots and, optionally, streams live ones.
 *
 * @see {@link sseSystemTelemetryClient}
 */
export interface SystemTelemetryClient {
  /** Fetches a single System Snapshot. */
  snapshot(signal?: AbortSignal): Promise<SystemSnapshot>;
  /** Streams live System Snapshots over SSE or a custom transport. */
  stream?: (signal?: AbortSignal) => AsyncIterable<SystemSnapshot>;
}

/**
 * Bounded, chronological history of System Snapshots, for sparklines and trend charts.
 *
 * @see {@link createTelemetryHistory}
 */
export interface TelemetryHistory {
  /** Maximum number of snapshots retained; older snapshots are evicted first. */
  readonly maxPoints: number;
  /** Appends a copy of `snapshot`, evicting the oldest entry when the history is full. */
  push(snapshot: SystemSnapshot): void;
  /** Returns copies of the retained snapshots, oldest first. */
  points(): SystemSnapshot[];
  /** Returns a copy of the newest snapshot, or `undefined` when the history is empty. */
  latest(): SystemSnapshot | undefined;
  /** Removes every retained snapshot. */
  clear(): void;
}

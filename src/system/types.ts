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

export type GpuVendor = "nvidia" | "amd" | "apple" | "intel" | "unknown";

export interface GpuTelemetry {
  index: number;
  name: string;
  vendor: GpuVendor;
  /** GPU core utilization percentage in `[0, 100]`. */
  utilizationPercent: number;
  vramUsedBytes: number;
  vramTotalBytes: number;
  temperatureC?: number;
  powerWatts?: number;
  powerLimitWatts?: number;
  fanPercent?: number;
}

export interface MemoryTelemetry {
  totalBytes: number;
  usedBytes: number;
  freeBytes: number;
  cachedBytes: number;
  swapTotalBytes: number;
  swapUsedBytes: number;
}

export interface DiskTelemetry {
  mount: string;
  device?: string;
  fsType?: string;
  totalBytes: number;
  usedBytes: number;
  availableBytes: number;
  readBytesPerSec?: number;
  writeBytesPerSec?: number;
  iops?: number;
}

export interface SystemSnapshot {
  /** Unix epoch timestamp in milliseconds. */
  timestamp: number;
  /** Operating system identifier (for example `"linux"`, `"darwin"`, `"win32"`). */
  platform: string;
  /** Hostname, omitted by default unless explicitly opted in on the server. */
  hostname?: string;
  /** System uptime in seconds. */
  uptimeSec: number;
  cpu: CpuTelemetry;
  memory: MemoryTelemetry;
  gpus: GpuTelemetry[];
  disks: DiskTelemetry[];
}

export interface SystemTelemetryClient {
  /** Fetches a single System Snapshot. */
  snapshot(signal?: AbortSignal): Promise<SystemSnapshot>;
  /** Streams live System Snapshots over SSE or a custom transport. */
  stream?: (signal?: AbortSignal) => AsyncIterable<SystemSnapshot>;
}

export interface TelemetryHistory {
  readonly maxPoints: number;
  push(snapshot: SystemSnapshot): void;
  points(): SystemSnapshot[];
  latest(): SystemSnapshot | undefined;
  clear(): void;
}

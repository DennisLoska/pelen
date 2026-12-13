import { z } from "zod";
import type {
  CpuTelemetry,
  DiskTelemetry,
  GpuTelemetry,
  MemoryTelemetry,
  SystemSnapshot,
} from "../system/index.js";
import { THEME_IDS, type ThemeId } from "../themes/index.js";

const MAX_ID_LEN = 200;
const MAX_SHORT_TEXT_LEN = 500;

const CpuTelemetrySchema = z.object({
  usagePercent: z.number().finite().min(0).max(100),
  cores: z.array(z.number().finite().min(0).max(100)),
  loadAvg: z.tuple([z.number().finite(), z.number().finite(), z.number().finite()]),
  temperatureC: z.number().finite().optional(),
  model: z.string().max(MAX_SHORT_TEXT_LEN).optional(),
}) satisfies z.ZodType<CpuTelemetry>;

const GpuTelemetrySchema = z.object({
  index: z.number().int().nonnegative(),
  name: z.string().max(MAX_SHORT_TEXT_LEN),
  vendor: z.enum(["nvidia", "amd", "apple", "intel", "unknown"]),
  utilizationPercent: z.number().finite().min(0).max(100),
  vramUsedBytes: z.number().finite().nonnegative(),
  vramTotalBytes: z.number().finite().nonnegative(),
  temperatureC: z.number().finite().optional(),
  powerWatts: z.number().finite().nonnegative().optional(),
  powerLimitWatts: z.number().finite().nonnegative().optional(),
  fanPercent: z.number().finite().min(0).max(100).optional(),
}) satisfies z.ZodType<GpuTelemetry>;

const MemoryTelemetrySchema = z.object({
  totalBytes: z.number().finite().nonnegative(),
  usedBytes: z.number().finite().nonnegative(),
  freeBytes: z.number().finite().nonnegative(),
  cachedBytes: z.number().finite().nonnegative(),
  swapTotalBytes: z.number().finite().nonnegative(),
  swapUsedBytes: z.number().finite().nonnegative(),
}) satisfies z.ZodType<MemoryTelemetry>;

const DiskTelemetrySchema = z.object({
  mount: z.string().min(1).max(MAX_SHORT_TEXT_LEN),
  device: z.string().max(MAX_SHORT_TEXT_LEN).optional(),
  fsType: z.string().max(MAX_ID_LEN).optional(),
  totalBytes: z.number().finite().nonnegative(),
  usedBytes: z.number().finite().nonnegative(),
  availableBytes: z.number().finite().nonnegative(),
  readBytesPerSec: z.number().finite().nonnegative().optional(),
  writeBytesPerSec: z.number().finite().nonnegative().optional(),
  iops: z.number().finite().nonnegative().optional(),
}) satisfies z.ZodType<DiskTelemetry>;

/** Zod v4 schema for a {@link SystemSnapshot}. */
export const SystemSnapshotSchema = z.object({
  timestamp: z.number().finite(),
  platform: z.string().min(1).max(MAX_ID_LEN),
  hostname: z.string().max(MAX_SHORT_TEXT_LEN).optional(),
  uptimeSec: z.number().finite().nonnegative(),
  cpu: CpuTelemetrySchema,
  memory: MemoryTelemetrySchema,
  gpus: z.array(GpuTelemetrySchema),
  disks: z.array(DiskTelemetrySchema),
}) satisfies z.ZodType<SystemSnapshot>;

/** Zod v4 enum schema accepting every built-in {@link ThemeId}. */
export const ThemeIdSchema = z.enum(THEME_IDS) satisfies z.ZodType<ThemeId>;

import { execFile as nodeExecFile } from "node:child_process";
import type { GpuTelemetry } from "../index.js";
import { throwIfAborted } from "./os-utils.js";
import type { ExecFileLike, ExecFileOptions } from "./types.js";

export const SAFE_EXEC_TIMEOUT_MS = 1500;
export const SAFE_EXEC_MAX_BUFFER = 512 * 1024;
export const ENOENT_CACHE_TTL_MS = 60_000;
/** `nvidia-smi` and `rocm-smi` regularly need seconds on a loaded host. */
export const GPU_EXEC_TIMEOUT_MS = 4000;
export const GPU_STALE_TTL_MS = 30_000;

const MIB = 1024 * 1024;

const NVIDIA_SMI_ARGS = [
  "--query-gpu=index,name,utilization.gpu,memory.used,memory.total,temperature.gpu,power.draw,power.limit,fan.speed",
  "--format=csv,noheader,nounits",
] as const;

const ROCM_SMI_ARGS = [
  "--showuse",
  "--showmeminfo",
  "vram",
  "--showtemp",
  "--showpower",
  "--showfan",
  "--showproductname",
  "--json",
] as const;

/** Last successful output per binary, scoped to the probe that owns the ENOENT cache. */
const lastOutputs = new WeakMap<Map<string, number>, Map<string, { stdout: string; atMs: number }>>();

const defaultEnoentCaches = new WeakMap<ExecFileLike, Map<string, number>>();

function getDefaultEnoentCache(execFile: ExecFileLike): Map<string, number> {
  let cache = defaultEnoentCaches.get(execFile);
  if (cache === undefined) {
    cache = new Map<string, number>();
    defaultEnoentCaches.set(execFile, cache);
  }
  return cache;
}

export function isEnoentCacheHit(
  negativeCache: Map<string, number>,
  binary: string,
  nowMs: number,
): boolean {
  const cachedUntil = negativeCache.get(binary);
  if (cachedUntil === undefined) {
    return false;
  }
  if (nowMs >= cachedUntil || cachedUntil - nowMs > ENOENT_CACHE_TTL_MS) {
    negativeCache.delete(binary);
    return false;
  }
  return true;
}

export function buildSafeExecOptions(signal?: AbortSignal): ExecFileOptions {
  return {
    shell: false,
    timeout: SAFE_EXEC_TIMEOUT_MS,
    maxBuffer: SAFE_EXEC_MAX_BUFFER,
    ...(signal !== undefined ? { signal } : {}),
  };
}

export const defaultExecFile: ExecFileLike = (file, args, options) =>
  new Promise((resolve, reject) => {
    nodeExecFile(
      file,
      [...args],
      {
        encoding: "utf8",
        shell: false,
        timeout: options.timeout,
        maxBuffer: options.maxBuffer,
        ...(options.signal !== undefined ? { signal: options.signal } : {}),
      },
      (err, stdout, stderr) => {
        if (err !== null) {
          reject(err);
          return;
        }
        resolve({ stdout: String(stdout), stderr: String(stderr) });
      },
    );
  });

export function isEnoentError(err: unknown): boolean {
  return typeof err === "object" && err !== null && (err as { code?: unknown }).code === "ENOENT";
}

function parseOptionalNumber(raw: unknown): number | undefined {
  if (typeof raw === "number") {
    return Number.isFinite(raw) ? raw : undefined;
  }
  if (typeof raw !== "string") {
    return undefined;
  }
  const trimmed = raw.trim();
  if (
    trimmed.length === 0 ||
    trimmed.startsWith("[") ||
    trimmed.toUpperCase() === "N/A" ||
    trimmed.toUpperCase() === "NAN"
  ) {
    return undefined;
  }
  const num = Number(trimmed);
  return Number.isFinite(num) ? num : undefined;
}

function clampPercent(value: number): number {
  return Math.min(100, Math.max(0, value));
}

/** Parses `nvidia-smi --query-gpu=... --format=csv,noheader,nounits` output. */
export function parseNvidiaSmiCsv(csv: string): GpuTelemetry[] {
  const gpus: GpuTelemetry[] = [];
  for (const rawLine of csv.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (line.length === 0) {
      continue;
    }
    const cols = line.split(",").map((col) => col.trim());
    if (cols.length < 5) {
      continue;
    }
    const index = parseOptionalNumber(cols[0]);
    const name = cols[1];
    if (index === undefined || !name) {
      continue;
    }
    const util = parseOptionalNumber(cols[2]) ?? 0;
    const vramUsedMib = parseOptionalNumber(cols[3]) ?? 0;
    const vramTotalMib = parseOptionalNumber(cols[4]) ?? 0;
    const temperatureC = parseOptionalNumber(cols[5]);
    const powerWatts = parseOptionalNumber(cols[6]);
    const powerLimitWatts = parseOptionalNumber(cols[7]);
    const fanPercent = parseOptionalNumber(cols[8]);

    gpus.push({
      index: Math.trunc(index),
      name,
      vendor: "nvidia",
      utilizationPercent: clampPercent(util),
      vramUsedBytes: Math.max(0, Math.round(vramUsedMib * MIB)),
      vramTotalBytes: Math.max(0, Math.round(vramTotalMib * MIB)),
      ...(temperatureC !== undefined ? { temperatureC } : {}),
      ...(powerWatts !== undefined ? { powerWatts } : {}),
      ...(powerLimitWatts !== undefined ? { powerLimitWatts } : {}),
      ...(fanPercent !== undefined ? { fanPercent: clampPercent(fanPercent) } : {}),
    });
  }
  return gpus;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Parses `rocm-smi --json` output into normalized GPU telemetry records. */
export function parseRocmSmiJson(raw: string): GpuTelemetry[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return [];
  }
  if (!isRecord(parsed)) {
    return [];
  }

  const gpus: GpuTelemetry[] = [];
  let fallbackIndex = 0;

  for (const [key, value] of Object.entries(parsed)) {
    if (!isRecord(value)) {
      continue;
    }
    const match = /^card(\d+)$/i.exec(key);
    const hasGpuMetric =
      "GPU use (%)" in value ||
      "VRAM Total Memory (B)" in value ||
      "Card Series" in value ||
      "Card Model" in value;
    if (match === null && !hasGpuMetric) {
      continue;
    }

    const index = match !== null ? Number(match[1]) : fallbackIndex;
    fallbackIndex += 1;

    const rawName = value["Card Series"] ?? value["Card Model"] ?? value["Device Name"];
    const name = typeof rawName === "string" && rawName.trim().length > 0 ? rawName.trim() : key;
    const util = parseOptionalNumber(value["GPU use (%)"]) ?? 0;
    const vramTotalBytes = parseOptionalNumber(value["VRAM Total Memory (B)"]) ?? 0;
    const vramUsedBytes = parseOptionalNumber(value["VRAM Total Used Memory (B)"]) ?? 0;
    const temperatureC =
      parseOptionalNumber(value["Temperature (Sensor edge) (C)"]) ??
      parseOptionalNumber(value["Temperature (Sensor junction) (C)"]);
    const powerWatts =
      parseOptionalNumber(value["Average Graphics Package Power (W)"]) ??
      parseOptionalNumber(value["Current Socket Graphics Package Power (W)"]);
    const powerLimitWatts = parseOptionalNumber(value["Max Graphics Package Power (W)"]);
    const fanPercent = parseOptionalNumber(value["Fan speed (%)"]);

    gpus.push({
      index,
      name,
      vendor: "amd",
      utilizationPercent: clampPercent(util),
      vramUsedBytes: Math.max(0, Math.round(vramUsedBytes)),
      vramTotalBytes: Math.max(0, Math.round(vramTotalBytes)),
      ...(temperatureC !== undefined ? { temperatureC } : {}),
      ...(powerWatts !== undefined ? { powerWatts } : {}),
      ...(powerLimitWatts !== undefined ? { powerLimitWatts } : {}),
      ...(fanPercent !== undefined ? { fanPercent: clampPercent(fanPercent) } : {}),
    });
  }

  return gpus;
}

async function execWithNegativeCache(
  execFile: ExecFileLike,
  binary: string,
  args: readonly string[],
  nowMs: number,
  negativeCache: Map<string, number>,
  signal?: AbortSignal,
): Promise<string | undefined> {
  throwIfAborted(signal);
  if (isEnoentCacheHit(negativeCache, binary, nowMs)) {
    return undefined;
  }

  let recent = lastOutputs.get(negativeCache);
  if (recent === undefined) {
    recent = new Map();
    lastOutputs.set(negativeCache, recent);
  }
  try {
    const { stdout } = await execFile(binary, args, { ...buildSafeExecOptions(signal), timeout: GPU_EXEC_TIMEOUT_MS });
    throwIfAborted(signal);
    negativeCache.delete(binary);
    recent.set(binary, { stdout, atMs: nowMs });
    return stdout;
  } catch (err) {
    if (signal?.aborted) {
      throw signal.reason ?? err;
    }
    if (isEnoentError(err)) {
      negativeCache.set(binary, nowMs + ENOENT_CACHE_TTL_MS);
      recent.delete(binary);
      return undefined;
    }
    // A timeout or driver hiccup must not make the GPU disappear: reuse a recent reading.
    const last = recent.get(binary);
    return last !== undefined && nowMs - last.atMs <= GPU_STALE_TTL_MS ? last.stdout : undefined;
  }
}

/**
 * Probes NVIDIA and AMD GPUs using `nvidia-smi` and `rocm-smi` with strict `shell: false`,
 * bounded timeouts/buffers, and a 60-second per-binary `ENOENT` negative cache. A run that fails for any other
 * reason (such as a timeout under load) repeats the last successful reading for up to 30 seconds.
 */
export async function probeGpus(
  execFile: ExecFileLike = defaultExecFile,
  nowMs: number = Date.now(),
  negativeCache?: Map<string, number>,
  signal?: AbortSignal,
): Promise<GpuTelemetry[]> {
  throwIfAborted(signal);
  const cache = negativeCache ?? getDefaultEnoentCache(execFile);
  const [nvidiaOut, rocmOut] = await Promise.all([
    execWithNegativeCache(execFile, "nvidia-smi", NVIDIA_SMI_ARGS, nowMs, cache, signal),
    execWithNegativeCache(execFile, "rocm-smi", ROCM_SMI_ARGS, nowMs, cache, signal),
  ]);
  throwIfAborted(signal);

  const gpus: GpuTelemetry[] = [];
  if (nvidiaOut !== undefined) {
    gpus.push(...parseNvidiaSmiCsv(nvidiaOut));
  }
  if (rocmOut !== undefined) {
    gpus.push(...parseRocmSmiJson(rocmOut));
  }
  return gpus;
}

import type { SystemSnapshot, TelemetryHistory } from "./types.js";

const DEFAULT_MAX_POINTS = 60;

function cloneSnapshot(snapshot: SystemSnapshot): SystemSnapshot {
  return {
    timestamp: snapshot.timestamp,
    platform: snapshot.platform,
    ...(snapshot.hostname !== undefined ? { hostname: snapshot.hostname } : {}),
    uptimeSec: snapshot.uptimeSec,
    cpu: {
      usagePercent: snapshot.cpu.usagePercent,
      cores: [...snapshot.cpu.cores],
      loadAvg: [snapshot.cpu.loadAvg[0], snapshot.cpu.loadAvg[1], snapshot.cpu.loadAvg[2]],
      ...(snapshot.cpu.temperatureC !== undefined ? { temperatureC: snapshot.cpu.temperatureC } : {}),
      ...(snapshot.cpu.model !== undefined ? { model: snapshot.cpu.model } : {}),
    },
    memory: {
      totalBytes: snapshot.memory.totalBytes,
      usedBytes: snapshot.memory.usedBytes,
      freeBytes: snapshot.memory.freeBytes,
      cachedBytes: snapshot.memory.cachedBytes,
      swapTotalBytes: snapshot.memory.swapTotalBytes,
      swapUsedBytes: snapshot.memory.swapUsedBytes,
    },
    gpus: snapshot.gpus.map((gpu) => ({ ...gpu })),
    disks: snapshot.disks.map((disk) => ({ ...disk })),
  };
}

/**
 * Creates a bounded ring buffer storing up to `maxPoints` System Snapshots in chronological order.
 *
 * Snapshots are deep-copied on `push` and on every read, so callers can neither mutate the
 * stored history nor be affected by later changes to a pushed object.
 *
 * @param maxPoints - Capacity; floored and clamped to at least `1`, and non-finite values fall back to `60`.
 * @returns An empty {@link TelemetryHistory}.
 * @remarks Isomorphic: works in browsers, Node and edge runtimes.
 * @example
 * ```ts
 * import { createTelemetryHistory, sseSystemTelemetryClient } from "@pelen/kit/system";
 *
 * const history = createTelemetryHistory(120);
 * const client = sseSystemTelemetryClient("https://example.com/api/system/stream");
 *
 * for await (const snapshot of client.stream?.() ?? []) {
 *   history.push(snapshot);
 *   const cpuSeries = history.points().map((point) => point.cpu.usagePercent);
 *   console.log(cpuSeries.length, history.latest()?.timestamp);
 * }
 * ```
 */
export function createTelemetryHistory(maxPoints = DEFAULT_MAX_POINTS): TelemetryHistory {
  const capacity = Number.isFinite(maxPoints) ? Math.max(1, Math.floor(maxPoints)) : DEFAULT_MAX_POINTS;
  const buffer: Array<SystemSnapshot | undefined> = new Array(capacity);
  let head = 0;
  let size = 0;

  return {
    maxPoints: capacity,

    push(snapshot: SystemSnapshot): void {
      const cloned = cloneSnapshot(snapshot);
      if (size < capacity) {
        buffer[(head + size) % capacity] = cloned;
        size += 1;
      } else {
        buffer[head] = cloned;
        head = (head + 1) % capacity;
      }
    },

    points(): SystemSnapshot[] {
      const result: SystemSnapshot[] = [];
      for (let i = 0; i < size; i += 1) {
        const entry = buffer[(head + i) % capacity];
        if (entry !== undefined) {
          result.push(cloneSnapshot(entry));
        }
      }
      return result;
    },

    latest(): SystemSnapshot | undefined {
      if (size === 0) {
        return undefined;
      }
      const entry = buffer[(head + size - 1) % capacity];
      return entry !== undefined ? cloneSnapshot(entry) : undefined;
    },

    clear(): void {
      buffer.fill(undefined);
      head = 0;
      size = 0;
    },
  };
}

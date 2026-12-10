import type { SystemProbe, SystemProbeOptions } from "../system/server/types.js";
import type { CpuTelemetry, MemoryTelemetry, SystemSnapshot } from "../system/types.js";
import { TEST_EPOCH_MS } from "./clock.js";
import { PelenScriptError } from "./errors.js";

const GIB = 1024 ** 3;

/** Overrides for {@link systemSnapshot}; `cpu` and `memory` merge field by field. */
export type SystemSnapshotOverrides = Partial<Omit<SystemSnapshot, "cpu" | "memory">> & {
  /** CPU fields to override. @default {} */
  readonly cpu?: Partial<CpuTelemetry>;
  /** Memory fields to override. @default {} */
  readonly memory?: Partial<MemoryTelemetry>;
};

/**
 * Builds a deterministic `SystemSnapshot` fixture: `TEST_EPOCH_MS`, `linux`, 1 h uptime, 25% CPU over
 * two cores, 8 GiB memory with 4 GiB used, no GPUs or disks. Returns a fresh deep copy every call.
 *
 * @param overrides - Fields to replace.
 * @returns The snapshot.
 * @example
 * ```ts
 * import { systemSnapshot } from "@pelen/kit/testing";
 *
 * const busy = systemSnapshot({ cpu: { usagePercent: 97 } });
 * console.log(busy.cpu.usagePercent, busy.memory.totalBytes); // 97 8589934592
 * ```
 */
export function systemSnapshot(overrides: SystemSnapshotOverrides = {}): SystemSnapshot {
  const { cpu, memory, ...rest } = overrides;
  return structuredClone({
    timestamp: TEST_EPOCH_MS,
    platform: "linux",
    uptimeSec: 3_600,
    gpus: [],
    disks: [],
    ...rest,
    cpu: { usagePercent: 25, cores: [20, 30], loadAvg: [0.5, 0.4, 0.3] as [number, number, number], ...cpu },
    memory: {
      totalBytes: 8 * GIB,
      usedBytes: 4 * GIB,
      freeBytes: 4 * GIB,
      cachedBytes: GIB,
      swapTotalBytes: 0,
      swapUsedBytes: 0,
      ...memory,
    },
  });
}

/** One recorded probe call. */
export interface SystemProbeCall {
  /** Zero-based call index. */
  readonly index: number;
  /** Options passed to `sample()`, without `signal`. */
  readonly options: Readonly<Omit<SystemProbeOptions, "signal">>;
}

/** Snapshots (or errors to reject with) in order, or a function choosing one per call. */
export type SystemProbeScript =
  | readonly (SystemSnapshot | Error)[]
  | ((call: SystemProbeCall) => SystemSnapshot | Error | Promise<SystemSnapshot>);

/** Options for {@link scriptedSystemProbe}. */
export interface ScriptedSystemProbeOptions {
  /** When the array runs dry: repeat the last snapshot, or reject with `PelenScriptError`. @default "repeat-last" */
  readonly whenExhausted?: "repeat-last" | "throw";
}

/** A `SystemProbe` that replays a script and records calls. */
export interface ScriptedSystemProbe extends SystemProbe {
  /** Calls in order (a copy). */
  readonly calls: readonly SystemProbeCall[];
  /** Entries not yet consumed (0 for function scripts). */
  readonly remaining: number;
}

/**
 * Creates a scripted `SystemProbe` for `createSystemSampler({ probe })`.
 *
 * @param script - Snapshots/errors or a per-call function.
 * @param options - Exhaustion policy.
 * @returns The probe.
 * @example
 * ```ts
 * import { createSystemSampler } from "@pelen/kit/system/server";
 * import { scriptedSystemProbe, systemSnapshot, testClock } from "@pelen/kit/testing";
 *
 * const clock = testClock();
 * const probe = scriptedSystemProbe([systemSnapshot({ cpu: { usagePercent: 10 } }), systemSnapshot({ cpu: { usagePercent: 90 } })]);
 * const sampler = createSystemSampler({ probe, now: clock.now, minIntervalMs: 1_000 });
 * await sampler.sample();
 * clock.advance(1_000);
 * console.log((await sampler.sample()).cpu.usagePercent); // 90
 * ```
 */
export function scriptedSystemProbe(script: SystemProbeScript, options: ScriptedSystemProbeOptions = {}): ScriptedSystemProbe {
  const whenExhausted = options.whenExhausted ?? "repeat-last";
  const queue = typeof script === "function" ? [] : [...script];
  let last: SystemSnapshot | Error | undefined;
  const calls: SystemProbeCall[] = [];
  return {
    get calls() {
      return Object.freeze([...calls]);
    },
    get remaining() {
      return queue.length;
    },
    async sample(sampleOptions: SystemProbeOptions = {}) {
      const { signal: _signal, ...rest } = sampleOptions;
      void _signal;
      const call: SystemProbeCall = Object.freeze({ index: calls.length, options: Object.freeze({ ...rest }) });
      calls.push(call);
      let entry: SystemSnapshot | Error | undefined;
      if (typeof script === "function") {
        entry = await script(call);
      } else {
        entry = queue.shift() ?? (whenExhausted === "repeat-last" ? last : undefined);
        if (entry === undefined) {
          throw new PelenScriptError(`scriptedSystemProbe has no snapshot left for sample #${call.index + 1}`, { providerId: "scriptedSystemProbe" });
        }
        last = entry;
      }
      if (entry instanceof Error) throw entry;
      return structuredClone(entry);
    },
  };
}

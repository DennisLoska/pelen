import type { CreateSystemSamplerOptions } from "../server/types.js";

/** Options passed to the injected `execFile` seam (never spawns a shell). */
export interface ExecFileOptions {
  /** Always `false`: the command is executed directly, never through a shell. */
  shell: false;
  /** Maximum run time in milliseconds before the child is killed (native probe passes `1500`). */
  timeout: number;
  /** Maximum bytes captured on stdout or stderr before the child is killed (native probe passes `524288`). */
  maxBuffer: number;
  /**
   * Abort signal that kills the child process when aborted.
   * @default undefined
   */
  signal?: AbortSignal;
}

/** Captured output of an `execFile` invocation. */
export interface ExecFileResult {
  /** Standard output decoded as UTF-8. */
  stdout: string;
  /** Standard error decoded as UTF-8. */
  stderr: string;
}

/**
 * Promise-based command runner for the native System Probe.
 *
 * @remarks Reject with an error whose `code` is `"ENOENT"` when a binary is missing.
 * The probe then skips that binary for 60 seconds.
 */
export type ExecFileLike = (
  file: string,
  args: readonly string[],
  options: ExecFileOptions,
) => Promise<ExecFileResult>;

/** Subset of `node:fs` `statfs` results the Linux probe reads. */
export interface StatFsResult {
  /** Filesystem block size in bytes (multiplier for the block counts below). */
  bsize: number;
  /** Total data blocks on the filesystem (`blocks * bsize` = total bytes). */
  blocks: number;
  /** Free blocks, including those reserved for root (`(blocks - bfree) * bsize` = used bytes). */
  bfree: number;
  /** Free blocks available to unprivileged users (`bavail * bsize` = available bytes). */
  bavail: number;
}

/** Dependency overrides for `createNativeSystemProbe` (tests, custom platforms). */
export interface NativeSystemProbeDeps {
  /**
   * Platform id selecting the probe strategy (`linux` reads `/proc` + `statfs`, `darwin`
   * runs `sysctl`/`vm_stat`/`iostat`/`df`, anything else falls back to `node:os`).
   * @default `process.platform`
   */
  platform?: string;
  /**
   * Shell-free command runner used for macOS probes and GPU probes (`nvidia-smi`, `rocm-smi`).
   * @default Promise wrapper around `execFile` from `node:child_process` (`shell: false`, UTF-8 output)
   */
  execFile?: ExecFileLike;
  /**
   * Millisecond clock used for snapshot timestamps and GPU negative-cache expiry.
   * @default `Date.now`
   */
  now?: () => number;
  /**
   * Reads a text file (Linux `/proc` and `/sys` entries) as UTF-8.
   * @default `readFile` from `node:fs/promises` with `encoding: "utf8"`
   */
  readFile?: (path: string) => Promise<string>;
  /**
   * Lists directory entry names (Linux `/sys/class/thermal` zone enumeration).
   * @default `readdir` from `node:fs/promises`
   */
  readdir?: (path: string) => Promise<string[]>;
  /**
   * Reads filesystem block counts for Linux disk usage.
   * @default `statfs` from `node:fs/promises`, with block counts coerced to `number`
   */
  statfs?: (path: string) => Promise<StatFsResult>;
}

/** Options for {@link createNativeSystemSampler}. */
export interface CreateNativeSystemSamplerOptions extends Omit<CreateSystemSamplerOptions, "probe"> {
  /**
   * Dependency overrides forwarded to `createNativeSystemProbe` (tests, custom platforms).
   * @default real `node:os`, `node:fs/promises` and `node:child_process`
   */
  deps?: NativeSystemProbeDeps;
}

import type { CreateSystemSamplerOptions } from "../server/types.js";

/** Options passed to the injected `execFile` seam (never spawns a shell). */
export interface ExecFileOptions {
  shell: false;
  timeout: number;
  maxBuffer: number;
  signal?: AbortSignal;
}

/** Captured output of an `execFile` invocation. */
export interface ExecFileResult {
  stdout: string;
  stderr: string;
}

/** Promise-based `execFile` seam used by the native probe (tests inject fakes). */
export type ExecFileLike = (
  file: string,
  args: readonly string[],
  options: ExecFileOptions,
) => Promise<ExecFileResult>;

/** Subset of `node:fs` `statfs` results the Linux probe reads. */
export interface StatFsResult {
  bsize: number;
  blocks: number;
  bfree: number;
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

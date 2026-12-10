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
  platform?: string;
  execFile?: ExecFileLike;
  now?: () => number;
  readFile?: (path: string) => Promise<string>;
  readdir?: (path: string) => Promise<string[]>;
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

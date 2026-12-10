/**
 * Host Entry Point `@pelen/kit/system/native` (Host Capabilities `os`, `fs`,
 * `child_process`): native System Probe and System Sampler for Node, Bun and Deno.
 * @packageDocumentation
 */
export { createNativeSystemProbe } from "./probe.js";
export { createNativeSystemSampler } from "./sampler.js";
export type {
  CreateNativeSystemSamplerOptions,
  ExecFileLike,
  ExecFileOptions,
  ExecFileResult,
  NativeSystemProbeDeps,
  StatFsResult,
} from "./types.js";

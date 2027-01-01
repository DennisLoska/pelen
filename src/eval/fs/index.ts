/**
 * Host Entry Point `@pelen/kit/eval/fs` (Host Capability `fs`): JSON-on-disk
 * `EvalStore` plus loaders for scorer and dataset directories. Runs on Node, Bun
 * and Deno; never import it from edge bundles.
 *
 * @packageDocumentation
 */
export { fileEvalStore } from "./file-store.js";
export type { FileEvalStoreOptions } from "./file-store.js";
export { loadDatasetDir, loadScorerDir } from "./load-dir.js";
export type { LoadDatasetDirOptions, LoadedScorerDir, LoadScorerDirOptions } from "./load-dir.js";

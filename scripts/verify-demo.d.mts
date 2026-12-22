import type { Scenario, LiveProvider } from "./lib/demo-server.mjs";
import type { RowId, SurfaceId } from "./lib/verification-matrix.mjs";
import type { RunManifest } from "./lib/verification-evidence.mjs";

export interface DemoOptions {
  surfaces?: SurfaceId[];
  shots?: SurfaceId[];
  before?: boolean;
  base?: string;
  record?: boolean;
  adhoc?: string[];
  scenario?: Scenario;
  serve?: boolean;
  live?: LiveProvider;
}

/** Invalid command line usage; `main` exits 2 with the message. */
export declare class UsageError extends Error {}
/** The run cannot take place on this machine right now; `main` exits 3 with `BLOCKED: <problem> - <fix>`. */
export declare class BlockedError extends Error {
  constructor(problem: string, fix: string);
}

/** Throws `UsageError`. Ad-hoc specs must exist below `demo/.verify/adhoc/` of `repoRoot` (default: this checkout). */
export declare function parseDemoArgs(argv: readonly string[], options?: { repoRoot?: string }): DemoOptions;
export declare function flattenResults(report: unknown): RunManifest["tests"];
export declare function rowsSupported(options: DemoOptions): RowId[];
export declare function keyframeArgs(video: string, outDir: string): string[];
export declare function hashFiles(dir: string): RunManifest["files"];
export declare function renderReport(manifest: RunManifest): string;
export declare function installKey(demoRoot: string): string;
/** Those of `surfaces` whose journey ran in light and dark and did not fail in any project. */
export declare function passedJourneys(report: unknown, surfaces: readonly SurfaceId[]): SurfaceId[];
/** Lines for the PR section; none for a failed run or one of uncommitted changes. */
export declare function suggestedRows(manifest: RunManifest): string[];
/** Takes the lock of this checkout and returns its release. Throws `BlockedError` while another run holds it. */
export declare function acquireLock(repoRoot: string): () => void;
/** Removes base worktrees whose owner process is gone; returns their directories. Call it while holding the lock. */
export declare function reapWorktrees(repoRoot: string): string[];

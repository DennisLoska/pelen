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
/** The next step for a run that can back V3 or V4, or null. */
export declare function publishHint(manifest: RunManifest): string | null;
/** Takes the lock of this checkout and returns its release. Throws `BlockedError` while another run holds it. */
export declare function acquireLock(repoRoot: string): () => void;
/** What is missing for the selected specs: a pass in both themes and, with `record`, in both recordings. */
export declare function specProblems(
  report: unknown, options: Pick<DemoOptions, "surfaces" | "adhoc" | "record">, repoRoot?: string,
): string[];
/** Video attachments of tests that passed in the Playwright report. */
export declare function passedVideos(report: unknown): { file: string; titles: string[]; project: string; path: string }[];

/** Copies the videos below `runDir` and extracts keyframes. A selected spec without them in either record project is a problem. */
export declare function collectRecordings(
  session: Pick<Session, "repoRoot" | "run">, report: unknown, options: Pick<DemoOptions, "surfaces" | "adhoc">, runDir: string,
): Promise<{ recordings: RunManifest["recordings"]; problems: string[] }>;

export interface Session {
  /** Owns `demo/.verify/state/`, where children and temporary directories are recorded. */
  readonly repoRoot: string;
  run(command: string, args: readonly string[], options?: {
    cwd?: string; extraEnv?: Record<string, string>; output?: "pipe" | "inherit" | "ignore"; stopSignal?: "SIGINT" | "SIGTERM";
  }): Promise<{ code: number | string; output: string }>;
  step(command: string, args: readonly string[], options?: { cwd?: string }): Promise<void>;
  defer(cleanup: () => unknown): () => Promise<void>;
  /** Stops all children and cleans up; false if anything is left. */
  end(): Promise<boolean>;
  assertActive(): void;
}
export declare function createSession(options?: { repoRoot?: string }): Session;
/** `worktrees` holds the checkout of a base, `live` the raw output of a live run, `media` the repository of a publish. */
export declare function ownTempDir(session: Session, kind: "worktrees" | "live" | "media"): { dir: string; remove: () => Promise<void> };
/** Stops recorded process groups whose owner process is gone and returns their IDs. */
export declare function reapProcessGroups(repoRoot: string, options?: { stopTimeoutMs?: number }): Promise<number[]>;
/** Removes recorded temporary directories whose owner process is gone and returns their paths. */
export declare function reapTempDirs(repoRoot: string): string[];

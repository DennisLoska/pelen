export type Scenario = "default" | "empty" | "stress";
export type LiveProvider = "openai" | "anthropic" | "gemini" | "opencode-go";
type Env = Readonly<Record<string, string | undefined>>;
export declare const SCENARIOS: readonly Scenario[];
/** Accepted key variables per provider; the first one set in the shell is used. */
export declare const LIVE_PROVIDERS: Readonly<Record<LiveProvider, readonly string[]>>;
export declare const STARTUP_LINE: RegExp;

/** Exact environment of the demo server. Nothing else from the host is passed on. */
export declare function buildServerEnv(options: {
  hostEnv: Env; tempDir: string; port?: number; live?: LiveProvider;
}): Record<string, string>;
/** Host environment for npm, Vite and Playwright without credential-named variables. */
export declare function buildToolEnv(hostEnv: Env): Record<string, string>;
/** The `dbId` that the demo reports in `/api/health` for a database path. */
export declare function databaseId(dbPath: string): string;
/** Throws unless the health body proves the expected mode and database. */
export declare function assertHealth(body: unknown, expected: { dbPath: string; live?: LiveProvider }): void;

export interface StartOptions {
  /** Directory containing `server/main.ts`; the candidate's `demo/` or the base worktree's. */
  demoRoot: string;
  /** Always the candidate worktree: owns `demo/.verify/state/`. */
  repoRoot: string;
  runId: string;
  /** PID of the process responsible for cleanup (for example `verify-demo.mjs` or a Playwright runner). */
  ownerPid: number;
  scenario?: Scenario;
  live?: LiveProvider;
  hostEnv?: Env;
  startTimeoutMs?: number;
  stopTimeoutMs?: number;
}
export interface DemoServer {
  readonly baseURL: string;
  readonly port: number;
  readonly tempDir: string;
  readonly dbPath: string;
  readonly attachmentsDir: string;
  pid(): number;
  /** Combined stdout and stderr so far. */
  output(): string;
  /** Stops and starts the server on the same port, database and attachments. */
  restart(): Promise<void>;
  /** Idempotent: SIGTERM, SIGKILL after the timeout, record and temp directory removed. Prints a warning when cleanup is incomplete. */
  stop(): Promise<void>;
}
export declare function startDemoServer(options: StartOptions): Promise<DemoServer>;

export interface ServerRecord {
  readonly pid: number; readonly runId: string; readonly ownerPid: number;
  readonly entry: string; readonly tempDir: string; readonly startedAt: string;
}
export declare function stateDir(repoRoot: string): string;
export declare function readServerRecords(repoRoot: string): ServerRecord[];
/** Command line of a live process, or null. */
export declare function commandLineOf(pid: number): string | null;
/** Records of this worktree whose process is alive and still runs the recorded entry. */
export declare function liveServerRecords(repoRoot: string): ServerRecord[];
/**
 * Stops leftovers of this worktree: servers of `runId`, or of runs whose owner process is gone.
 * Never signals a process whose command line does not contain the recorded entry.
 */
export declare function reapServers(repoRoot: string, options?: { runId?: string }): Promise<number[]>;

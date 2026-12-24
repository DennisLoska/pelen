import type { RunManifest } from "./verification-evidence.mjs";

/** The dedicated append-only branch that holds published Verification Media. */
export declare const MEDIA_BRANCH: "feat/screenshots";
export declare const MEDIA_START: string;
export declare const MEDIA_END: string;
export declare const MAX_PR_LENGTH: number;
export declare const MAX_FILE_BYTES: number;
export declare const MAX_TOTAL_BYTES: number;

type Env = Readonly<Record<string, string | undefined>>;
type RunIdentity = Pick<RunManifest, "id" | "head">;

/** Paths are relative to the run directory. */
export interface MediaFile { path: string; sha256: string }
export interface WithheldFile extends MediaFile { reason: "host-telemetry" }
export interface MediaSelection { published: MediaFile[]; withheld: WithheldFile[] }
/** `demo/.verify/media/<run-id>.json`. `repository` and `commit` are null only if nothing was published. */
export interface MediaReceipt extends MediaSelection {
  version: 1;
  runId: string;
  head: string;
  branch: "feat/screenshots";
  /** `<owner>/<repo>` on GitHub. */
  repository: string | null;
  /** Commit of the Media Branch that contains every published file. */
  commit: string | null;
}
export interface MediaItem extends MediaFile { runDir: string; /** Path on the Media Branch. */ target: string }
/** A scanned file with its path on the Media Branch. */
export interface BranchFile { path: string; data: Buffer }

export declare function keyShapeOf(text: string): string | undefined;
export declare function parseGitHubRemote(url: string): { owner: string; repo: string } | null;
export declare function selectFiles(manifest: RunManifest, options?: { allowHostTelemetry?: boolean }): MediaSelection;
export declare function mediaPath(run: RunIdentity, path: string): string;
export declare function scanMedia(
  items: readonly MediaItem[], options?: { env?: Env; texts?: readonly string[] },
): { files: BranchFile[]; errors: string[] };
export declare function createReceipt(
  run: RunIdentity, selection: MediaSelection, target: { repository: string | null; commit: string | null },
): MediaReceipt;
export declare function readReceipt(repoRoot: string, runId: string): MediaReceipt | null;
export declare function writeReceipt(repoRoot: string, receipt: MediaReceipt): void;
export declare function receiptProblem(manifest: RunManifest, receipt: MediaReceipt): string | null;
export declare function renderMediaBlock(runs: readonly { manifest: RunManifest; receipt: MediaReceipt }[]): string;
export declare function findMediaBlock(text: string): { text: string; runIds: string[] } | null;
export declare function markFences(lines: readonly string[]): boolean[];
export declare function upsertMediaBlock(text: string, block: string): string;
export declare function renderSummary(runs: readonly { dir: string; manifest: RunManifest }[]): string;
/** The remote is missing, refuses the push or keeps moving. */
export declare class MediaBlockedError extends Error {}
export declare function publishFiles(options: {
  /** An existing empty directory that becomes a bare repository; the caller removes it. */
  gitDir: string;
  remoteUrl: string;
  files: readonly BranchFile[];
  message: string;
  identity: { name: string; email: string };
  env?: Env;
}): { commit: string; pushed: boolean };

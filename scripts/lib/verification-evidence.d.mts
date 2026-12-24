import type { Plan, RowId, SurfaceId } from "./verification-matrix.mjs";

/** `demo/.verify/runs/<id>/manifest.json`, version 1. Paths are relative to the run directory. */
export interface RunManifest {
  version: 1;
  id: string;
  startedAt: string;
  finishedAt: string;
  mode: "offline" | "live";
  /** Merge base with the target branch, full SHA. */
  base: string;
  /** Commit under test, full SHA. */
  head: string;
  /** True if the tree had uncommitted or untracked files before or after the run. */
  dirty: boolean;
  result: "passed" | "failed";
  /** Rows this run can support as evidence. */
  rows: RowId[];
  /** Surfaces whose journeys ran. */
  journeys: SurfaceId[];
  shots: { surfaces: SurfaceId[]; before: string | null } | null;
  /**
   * `spec` is the repository-relative path of the recorded spec, `project` its Playwright project without
   * `-adhoc`. Older manifests lack both and cannot back V4.
   */
  recordings: { name: string; spec: string; project: string; video: string; sheets: string[] }[];
  /** Repository-relative ad-hoc spec paths. Recorded in both record projects, one covers every surface planned for V4. */
  adhoc: string[];
  tests: { title: string; project: string; status: string; durationMs: number }[];
  live: { provider: string; model: string; requests: number } | null;
  /** Every file of the run, including each video and sheet in `recordings`; an incomplete list makes the run unusable. */
  files: { path: string; sha256: string; bytes: number }[];
}
export type EvidenceStatus = "PASS" | "FAIL" | "BLOCKED" | "WAIVED" | "N/A";
/** `status` and `sha` come without surrounding `*`, `_` and backticks. */
export interface EvidenceRow { id: RowId; status: string; sha: string; detail: string }
export interface EvidenceCheck {
  /** Full SHA the plan starts from. */
  base: string;
  plan: Plan;
  /** Empty if the evidence is complete. */
  errors: string[];
  /** Waived rows in matrix order; a reason shaped like a key is replaced. */
  waived: { id: RowId; reason: string }[];
}

/** A child process of `verify:demo`, which leads its own process group. */
export interface GroupRecord {
  readonly pid: number;
  /** `processStart(pid)` when it was recorded. */
  readonly start: string;
  readonly stopSignal: "SIGINT" | "SIGTERM";
  readonly ownerPid: number;
  readonly ownerStart: string | null;
}

/** Identifies a live process together with its PID; null if there is no such process. */
export declare function processStart(pid: number): string | null;
/** Records in `demo/.verify/state/processes/`; `record` is null if the file is not a valid one. */
export declare function readGroupRecords(repoRoot: string): { name: string; record: GroupRecord | null }[];
/** Only a "running" group may be signalled: "unknown" ones lost the process that identifies them. */
export declare function groupState(record: Pick<GroupRecord, "pid" | "start">): "running" | "unknown" | "gone";

/** `ref`, else `git config branch.<current>.verifyBase`, else `origin/main`; returns the merge base with HEAD. */
export declare function resolveBase(repoRoot: string, ref?: string): string;
/** Plan for `from`..`to`; without `to`, the working tree including staged, unstaged and untracked files. */
export declare function planRange(options: { repoRoot: string; from: string; to?: string }): Plan;
/** Fixed beginnings of the angle-bracket placeholders emitted by `verify:plan -- --markdown` and `verify:demo`. */
export declare const PLACEHOLDER_PHRASES: Readonly<{
  readonly fillIn: string;
  readonly runJourneys: string;
  readonly whatYouSaw: string;
}>;
/** Playwright projects that record a spec, with normal and with reduced motion; ad-hoc specs add `-adhoc`. */
export declare const RECORD_PROJECTS: readonly string[];
/** Repository-relative path of the permanent journey of a Demo Surface. */
export declare function journeySpec(surface: SurfaceId): string;
/** Those of `RECORD_PROJECTS` without a recording of `spec` that has a keyframe sheet. */
export declare function missingRecordings(recordings: RunManifest["recordings"], spec: string): string[];
/** Quotes `text` as one word for a POSIX shell when needed. */
export declare function shellQuote(text: string): string;
export declare function renderPrSection(plan: Plan, head: string): string;
export declare function parsePrSection(text: string): { rows: Map<RowId, EvidenceRow>; errors: string[] };
export declare function readManifests(repoRoot: string): { dir: string; manifest: RunManifest }[];
/**
 * Checks the PR section in `file` (default `demo/.verify/pr.md`) against the plan for base..HEAD.
 *
 * V2, V3 and V4 are judged per planned surface: a surface is covered if a usable run shows it and
 * the diff from the run's head to HEAD does not select the row there (for V4: V3 or V4). Every
 * planned surface must be covered, and the SHA must be the head of a run that covers at least one.
 * V3 also needs before screenshots of the base, or of an ancestor of it since which V3 is not selected
 * on that surface. V4 needs both record projects, of the surface's journey or of an ad-hoc spec.
 * A waiver of these rows, and V9 on the surfaces of V2, is stale if the diff from its SHA selects a
 * planned surface. All other rows, and unselected ones, are stale if that diff selects the row.
 *
 * Once V3 and V4 hold, a PASS of either also needs the media block of `verify:publish-media`, backed by the
 * Media Receipts of runs that cover its surfaces. The PR text must have no local links and fit GitHub's limit.
 */
export declare function checkEvidence(options: { repoRoot: string; base?: string; file?: string }): EvidenceCheck;
/** Input of `verify:publish-media`. */
export interface MediaPlan {
  /** Absolute path of the PR text. */
  prFile: string;
  /** Per surface the newest run that backs a PASS of V3 or V4, oldest first. Empty if there are errors. */
  runs: { dir: string; manifest: RunManifest }[];
  /** Why V3 or V4 is not finished. */
  errors: string[];
}
/** Runs whose Verification Media belongs into the PR, by the rules of `checkEvidence` for V3 and V4. */
export declare function planMedia(options: { repoRoot: string; base?: string; file?: string }): MediaPlan;

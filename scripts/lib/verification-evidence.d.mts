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
  recordings: { name: string; video: string; sheets: string[] }[];
  /** Repository-relative ad-hoc spec paths. */
  adhoc: string[];
  tests: { title: string; project: string; status: string; durationMs: number }[];
  live: { provider: string; model: string; requests: number } | null;
  files: { path: string; sha256: string; bytes: number }[];
}
export type EvidenceStatus = "PASS" | "FAIL" | "BLOCKED" | "WAIVED" | "N/A";
export interface EvidenceRow { id: RowId; status: string; sha: string; detail: string }

/** `ref`, else `git config branch.<current>.verifyBase`, else `origin/main`; returns the merge base with HEAD. */
export declare function resolveBase(repoRoot: string, ref?: string): string;
/** Plan for `from`..`to`; without `to`, the working tree including staged, unstaged and untracked files. */
export declare function planRange(options: { repoRoot: string; from: string; to?: string }): Plan;
export declare function renderPrSection(plan: Plan, head: string): string;
export declare function parsePrSection(text: string): { rows: Map<RowId, EvidenceRow>; errors: string[] };
export declare function readManifests(repoRoot: string): { dir: string; manifest: RunManifest }[];
export declare function checkEvidence(options: { repoRoot: string; base?: string; file?: string }): { errors: string[]; plan: Plan };

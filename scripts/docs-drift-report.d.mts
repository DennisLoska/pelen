import type { DocsCheckReport } from "./lib/docs-sync/index.mjs";
export interface DriftIssue { number: number; body?: string | null; comments?: { body?: string | null }[] }
export type DriftPlan =
  | { action: "create"; title: string; body: string }
  | { action: "comment"; issue: number; body: string }
  | { action: "close"; issue: number; body: string }
  | { action: "skip"; issue: number; reason: string }
  | { action: "none" };
export declare const DRIFT_LABEL: string;
export declare const DRIFT_TITLE: string;
export function lastFingerprint(issue: DriftIssue): string | undefined;
export function renderDriftBody(report: DocsCheckReport | null, runUrl: string): string;
export function planDriftIssueAction(input: { report: DocsCheckReport | null; openIssues: readonly DriftIssue[]; runUrl: string }): DriftPlan;
export function runDriftReport(options: {
  reportPath: string;
  env?: Record<string, string | undefined>;
  gh?: (args: readonly string[]) => Promise<{ code: number; stdout: string; stderr: string }>;
  readFile?: (path: string) => string;
}): Promise<{ plan: DriftPlan; exitCode: number }>;

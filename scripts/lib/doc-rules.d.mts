import type { ApiLocation, ApiModel } from "./api-model.mjs";
export type RuleId =
  | "entry-summary" | "summary" | "member-summary" | "example-required" | "param" | "param-unknown"
  | "returns" | "returns-void" | "throws-format" | "default-required" | "unknown-tag" | "unrendered-tag" | "unresolved-link"
  | "link-private" | "internal-export" | "deprecated-reason" | "example-fence" | "example-import" | "example-compiles";
export interface Violation {
  rule: RuleId;
  specifier: string;
  /** Export name; `""` for `entry-summary`. */
  symbol: string;
  member?: string;
  detail?: string;
  message: string;
  location: ApiLocation;
}
export interface CoverageFilter {
  /** Entry keys (`./chat`) or slugs (`chat`). */
  entries?: readonly string[];
  /** Package-root-relative prefixes of the declaring `.d.ts` file (OR-ed; a leading `./` is ignored). */
  declPath?: readonly string[];
}
export interface CoverageRow { slug: string; specifier: string; exports: number; documented: number; violations: number }
export declare const TAG_VOCABULARY: readonly string[];
export function checkDocCoverage(model: ApiModel, filter?: CoverageFilter): Violation[];
export function matchesFilter(model: ApiModel, home: string, location: ApiLocation, filter?: CoverageFilter): boolean;
/** `declPath` prefixes (as given) that match no declaration file in the model; a leading `./` is ignored. */
export function unmatchedDeclPaths(model: ApiModel, declPath: readonly string[]): string[];
/** Whether `filter` matches no non-alias Entry Point summary, canonical own symbol or member. */
export function scopeIsEmpty(model: ApiModel, filter?: CoverageFilter): boolean;
export function violationId(violation: Violation): string;
export function formatViolation(violation: Violation): string;
export function coverageRows(model: ApiModel, violations: readonly Violation[], filter?: CoverageFilter): CoverageRow[];

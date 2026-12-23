export type RowId = "V0" | "V1" | "V2" | "V3" | "V4" | "V5" | "V6" | "V7" | "V8" | "V9";
export type SurfaceId = "tasks" | "chat" | "insights" | "eval" | "settings" | "system";
export interface MatrixRow {
  readonly id: RowId;
  readonly trigger: string;
  readonly verification: string;
  readonly skills: readonly string[];
  /** Printed when the row is not selected. */
  readonly skipReason: string;
}
export interface Surface { readonly id: SurfaceId; readonly path: string; readonly heading: string }
export interface PathRule {
  /** Human label used in reasons, e.g. `src/ui/chat/`. */
  readonly label: string;
  /** `dir/` = everything below; otherwise a full path where `*` stays inside a segment and `**` + `/` spans segments. */
  readonly paths: readonly string[];
  readonly except?: readonly string[];
  readonly rows: readonly RowId[];
  /** Surfaces whose journeys run (V2, V4). */
  readonly journeys: readonly SurfaceId[];
  /** Surfaces to screenshot (V3). */
  readonly shots: readonly SurfaceId[];
  /** Labels of rules this rule replaces for the same path. */
  readonly overrides?: readonly string[];
  /** Applies only when no other rule matches. */
  readonly fallback?: boolean;
  /** False when changed lines are never scanned for motion, although the path has screenshots. */
  readonly motion?: false;
  readonly note?: string;
}
export interface Change {
  readonly status: "added" | "modified" | "deleted" | "renamed";
  readonly path: string;
  /** Previous path of a rename. */
  readonly oldPath?: string;
}
export interface PlanInput {
  readonly changes: readonly Change[];
  /** Added and removed line contents by current path, without the leading `+`/`-`. */
  readonly changedLines?: Readonly<Record<string, readonly string[]>>;
}
export interface PlannedRow {
  readonly id: RowId;
  readonly selected: boolean;
  /** Never empty: why the row is selected, or why it is skipped. */
  readonly reasons: readonly string[];
  /** Journeys for V2, screenshots for V3, recordings for V4, otherwise empty. */
  readonly surfaces: readonly SurfaceId[];
}
export interface Plan {
  /** Always V0 to V9, in order. */
  readonly rows: readonly PlannedRow[];
  readonly journeys: readonly SurfaceId[];
  readonly shots: readonly SurfaceId[];
  readonly unclassified: readonly string[];
  readonly notes: readonly string[];
  /** One `verify:demo` command covering V2 to V4, or null. */
  readonly demoCommand: string | null;
}
export declare const ROWS: readonly MatrixRow[];
export declare const SURFACES: readonly Surface[];
export declare const PATH_RULES: readonly PathRule[];
export declare const MATRIX_START: string;
export declare const MATRIX_END: string;
export declare function rulesFor(path: string): readonly PathRule[];
/** True when changed lines of this path are scanned for motion. */
export declare function isRendered(path: string): boolean;
export declare function planFor(input: PlanInput): Plan;
/** The generated `AGENTS.md` block including both markers, without a trailing newline. */
export declare function renderMatrixSection(): string;

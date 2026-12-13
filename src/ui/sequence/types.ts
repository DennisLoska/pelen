import type { JSX } from "solid-js";

/** Semantic tone for a {@link SequenceCard} snapshot, stage group, or step. */
export type SequenceTone =
  | "pending"
  | "running"
  | "ok"
  | "resumed"
  | "skipped"
  | "warning"
  | "failed"
  | "interrupted";

/** Layout direction of a {@link SequenceCard}. */
export type SequenceOrientation = "vertical" | "horizontal";

/** Compact key/value metric chip displayed beneath a {@link SequenceStep}. */
export interface SequenceMetricChip {
  /** Short metric name (for example `"bundle"` or `"files"`). */
  label: string;
  /** Formatted metric value (for example `"18 KB"` or `"4"`). */
  value: string;
  /** Optional semantic tone for the chip. */
  tone?: SequenceTone;
}

/** Individual step within a {@link SequenceSnapshot}. */
export interface SequenceStep {
  /** Unique identifier within the snapshot. */
  id: string;
  /** Primary step label. */
  label: string;
  /** Optional secondary description or diagnostic line. */
  detail?: string;
  /** Semantic execution state tone. */
  tone: SequenceTone;
  /** Optional custom node icon overriding the tone default. */
  icon?: JSX.Element;
  /** Unix epoch timestamp (ms) when the step began running. */
  startedAt?: number;
  /** Unix epoch timestamp (ms) when the step finished. */
  endedAt?: number;
  /** Explicit duration in milliseconds (overrides elapsed computation when finished). */
  durationMs?: number;
  /** Optional metric chips displayed for this step. */
  metrics?: readonly SequenceMetricChip[];
}

/** Optional collapsible stage group containing ordered {@link SequenceStep} items. */
export interface SequenceGroup {
  /** Unique identifier within the snapshot. */
  id: string;
  /** Stage group heading. */
  label: string;
  /** Optional semantic tone override for the group header. */
  tone?: SequenceTone;
  /** Enables collapsing/expanding the group. @default false */
  collapsible?: boolean;
  /** Initial collapsed state when {@link SequenceGroup.collapsible} is `true`. @default false */
  defaultCollapsed?: boolean;
  /** Steps belonging to this group. */
  steps: readonly SequenceStep[];
}

/** Complete snapshot rendered by {@link SequenceCard}. */
export interface SequenceSnapshot {
  /** Optional identifier for the run or pipeline. */
  id?: string;
  /** Card title. */
  title: string;
  /** Optional subtitle or summary line. */
  subtitle?: string;
  /** Aggregate execution status tone. */
  status: SequenceTone;
  /** Unix epoch timestamp (ms) when the overall sequence started. */
  startedAt?: number;
  /** Unix epoch timestamp (ms) when the overall sequence ended. */
  endedAt?: number;
  /** Explicit overall duration in milliseconds. */
  durationMs?: number;
  /** Optional explicit progress percentage in `[0, 100]`. */
  progress?: number;
  /** Flat ordered steps (used when {@link SequenceSnapshot.groups} is omitted). */
  steps?: readonly SequenceStep[];
  /** Grouped stage sections (takes precedence over flat {@link SequenceSnapshot.steps} when provided). */
  groups?: readonly SequenceGroup[];
}

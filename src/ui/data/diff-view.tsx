import { createMemo, For, Show, type JSX } from "solid-js";
import { cn } from "../cn.js";
import { usePelenUi, type PelenUiDataMessages } from "../i18n/index.js";

const MAX_LCS_CELLS = 200_000;

/** Classification of a single line in a computed line diff. */
export type DiffLineKind = "context" | "add" | "del";

/** Single line entry produced by {@link computeLineDiff}. */
export interface DiffLine {
  /** Whether the line is unchanged (`context`), added (`add`), or removed (`del`). */
  kind: DiffLineKind;
  /** Raw line text without trailing newline. */
  text: string;
  /** 1-based line number in the `before` document (present for `context` and `del`). */
  beforeLine?: number;
  /** 1-based line number in the `after` document (present for `context` and `add`). */
  afterLine?: number;
}

/** Display layout mode for {@link DiffView}. */
export type DiffViewMode = "unified" | "split";

/** Input normalization format for {@link DiffView}. */
export type DiffViewFormat = "text" | "json";

/** Props for {@link DiffView}. */
export interface DiffViewProps {
  /** Baseline / previous content. */
  before: string;
  /** Candidate / next content. */
  after: string;
  /** Unified single-column or side-by-side split layout. @default "unified" */
  mode?: DiffViewMode;
  /** Pretty-prints valid JSON when set to `"json"`. @default "text" */
  format?: DiffViewFormat;
  /** Optional label for the `before` document. */
  beforeLabel?: string;
  /** Optional label for the `after` document. */
  afterLabel?: string;
  /** Additional classes merged onto the root container. */
  class?: string;
}

/** Props for {@link CompareBar}. */
export interface CompareBarProps {
  /** Metric label shown beside the comparison bar. */
  label: string;
  /** Signed delta value (for example `0.095` for `+9.5%`, or `-120` for `-120ms`). */
  delta: number;
  /** Maximum absolute delta corresponding to 100% half-track width. @default 1 */
  maxAbsDelta?: number;
  /** Optional formatter for the signed delta label. Defaults to percentage formatting (`+9.5%`). */
  formatDelta?: (delta: number) => string;
  /** When `true`, negative deltas receive the positive tone and positive deltas receive the negative tone. @default false */
  invertTone?: boolean;
  /** Additional classes merged onto the root container. */
  class?: string;
}

function splitLines(input: string): string[] {
  if (input.length === 0) return [];
  return input.replace(/\r\n/g, "\n").split("\n");
}

function normalizeDiffInput(input: string, format: DiffViewFormat): string {
  if (format !== "json") return input;
  try {
    return JSON.stringify(JSON.parse(input), null, 2);
  } catch {
    return input;
  }
}

/**
 * Computes a bounded LCS line diff between `before` and `after`.
 * Strips common prefix/suffix first and falls back to linear block replacement
 * if the differing middle exceeds the cell budget.
 *
 * @param before - Baseline text; `\r\n` line endings are normalized.
 * @param after - Candidate text; `\r\n` line endings are normalized.
 * @returns The ordered diff lines with 1-based `beforeLine`/`afterLine` numbers.
 * @remarks
 * The LCS table is capped at 200,000 cells; larger differing regions are reported as one removed block followed by one added block.
 * @example
 * ```ts
 * import { computeLineDiff } from "@pelen/kit/ui";
 *
 * const lines = computeLineDiff("a\nb\nc", "a\nB\nc");
 * const changed = lines.filter((line) => line.kind !== "context").length; // 2
 * ```
 */
export function computeLineDiff(before: string, after: string): DiffLine[] {
  const a = splitLines(before);
  const b = splitLines(after);

  let prefix = 0;
  const minLen = Math.min(a.length, b.length);
  while (prefix < minLen && a[prefix] === b[prefix]) {
    prefix += 1;
  }

  let suffix = 0;
  while (
    suffix < a.length - prefix &&
    suffix < b.length - prefix &&
    a[a.length - 1 - suffix] === b[b.length - 1 - suffix]
  ) {
    suffix += 1;
  }

  const out: DiffLine[] = [];

  for (let i = 0; i < prefix; i += 1) {
    out.push({
      kind: "context",
      text: a[i]!,
      beforeLine: i + 1,
      afterLine: i + 1,
    });
  }

  const midA = a.slice(prefix, a.length - suffix);
  const midB = b.slice(prefix, b.length - suffix);
  const m = midA.length;
  const n = midB.length;

  if (m === 0) {
    for (let j = 0; j < n; j += 1) {
      out.push({
        kind: "add",
        text: midB[j]!,
        afterLine: prefix + j + 1,
      });
    }
  } else if (n === 0) {
    for (let i = 0; i < m; i += 1) {
      out.push({
        kind: "del",
        text: midA[i]!,
        beforeLine: prefix + i + 1,
      });
    }
  } else if (m * n > MAX_LCS_CELLS) {
    for (let i = 0; i < m; i += 1) {
      out.push({
        kind: "del",
        text: midA[i]!,
        beforeLine: prefix + i + 1,
      });
    }
    for (let j = 0; j < n; j += 1) {
      out.push({
        kind: "add",
        text: midB[j]!,
        afterLine: prefix + j + 1,
      });
    }
  } else {
    const stride = n + 1;
    const dp = new Int32Array((m + 1) * stride);

    for (let i = m - 1; i >= 0; i -= 1) {
      const rowOffset = i * stride;
      const nextRowOffset = (i + 1) * stride;
      for (let j = n - 1; j >= 0; j -= 1) {
        if (midA[i] === midB[j]) {
          dp[rowOffset + j] = dp[nextRowOffset + j + 1]! + 1;
        } else {
          const down = dp[nextRowOffset + j]!;
          const right = dp[rowOffset + j + 1]!;
          dp[rowOffset + j] = down >= right ? down : right;
        }
      }
    }

    let i = 0;
    let j = 0;
    while (i < m && j < n) {
      if (midA[i] === midB[j]) {
        out.push({
          kind: "context",
          text: midA[i]!,
          beforeLine: prefix + i + 1,
          afterLine: prefix + j + 1,
        });
        i += 1;
        j += 1;
      } else if (dp[(i + 1) * stride + j]! >= dp[i * stride + j + 1]!) {
        out.push({
          kind: "del",
          text: midA[i]!,
          beforeLine: prefix + i + 1,
        });
        i += 1;
      } else {
        out.push({
          kind: "add",
          text: midB[j]!,
          afterLine: prefix + j + 1,
        });
        j += 1;
      }
    }

    while (i < m) {
      out.push({
        kind: "del",
        text: midA[i]!,
        beforeLine: prefix + i + 1,
      });
      i += 1;
    }

    while (j < n) {
      out.push({
        kind: "add",
        text: midB[j]!,
        afterLine: prefix + j + 1,
      });
      j += 1;
    }
  }

  for (let k = 0; k < suffix; k += 1) {
    const aIdx = a.length - suffix + k;
    const bIdx = b.length - suffix + k;
    out.push({
      kind: "context",
      text: a[aIdx]!,
      beforeLine: aIdx + 1,
      afterLine: bIdx + 1,
    });
  }

  return out;
}

interface SplitRow {
  left?: DiffLine;
  right?: DiffLine;
}

function buildSplitRows(lines: readonly DiffLine[]): SplitRow[] {
  const rows: SplitRow[] = [];
  let idx = 0;
  while (idx < lines.length) {
    const line = lines[idx]!;
    if (line.kind === "context") {
      rows.push({ left: line, right: line });
      idx += 1;
      continue;
    }

    const dels: DiffLine[] = [];
    const adds: DiffLine[] = [];
    while (idx < lines.length && lines[idx]!.kind !== "context") {
      const curr = lines[idx]!;
      if (curr.kind === "del") {
        dels.push(curr);
      } else {
        adds.push(curr);
      }
      idx += 1;
    }

    const pairCount = Math.max(dels.length, adds.length);
    for (let k = 0; k < pairCount; k += 1) {
      rows.push({ left: dels[k], right: adds[k] });
    }
  }
  return rows;
}

function diffRowClasses(kind: DiffLineKind): string {
  if (kind === "add") {
    return "border-l-2 border-syn-diff-add bg-syn-diff-add/15 text-foreground";
  }
  if (kind === "del") {
    return "border-l-2 border-syn-diff-del bg-syn-diff-del/15 text-foreground";
  }
  return "border-l-2 border-transparent text-muted-foreground";
}

function diffMarker(kind: DiffLineKind): string {
  if (kind === "add") return "+";
  if (kind === "del") return "-";
  return " ";
}

function diffMarkerClass(kind: DiffLineKind): string {
  if (kind === "add") return "text-syn-diff-add";
  if (kind === "del") return "text-syn-diff-del";
  return "text-muted-foreground/60";
}

function diffSrLabel(kind: DiffLineKind, messages: PelenUiDataMessages): string | undefined {
  if (kind === "add") return messages.diffAddedSr;
  if (kind === "del") return messages.diffRemovedSr;
  return undefined;
}

/**
 * Pure line-level diff viewer supporting unified and side-by-side split layouts for text and JSON.
 *
 * @example
 * ```tsx
 * import { DiffView } from "@pelen/kit/ui";
 *
 * export function OutputDiff() {
 *   return (
 *     <DiffView
 *       mode="split"
 *       format="json"
 *       beforeLabel="Baseline v1"
 *       afterLabel="Candidate v2"
 *       before='{"status":"pending","confidence":0.71}'
 *       after='{"status":"approved","confidence":0.94}'
 *     />
 *   );
 * }
 * ```
 */
export function DiffView(props: DiffViewProps): JSX.Element {
  const ui = usePelenUi();
  const mode = createMemo<DiffViewMode>(() => props.mode ?? "unified");
  const format = createMemo<DiffViewFormat>(() => props.format ?? "text");

  const diffLines = createMemo(() => {
    const normBefore = normalizeDiffInput(props.before, format());
    const normAfter = normalizeDiffInput(props.after, format());
    return computeLineDiff(normBefore, normAfter);
  });

  const hasChanges = createMemo(() => diffLines().some((line) => line.kind !== "context"));
  const counts = createMemo(() => {
    let added = 0;
    let removed = 0;
    for (const line of diffLines()) {
      if (line.kind === "add") added += 1;
      else if (line.kind === "del") removed += 1;
    }
    return { added, removed };
  });

  const splitRows = createMemo(() => (mode() === "split" ? buildSplitRows(diffLines()) : []));

  return (
    <div
      class={cn(
        "min-w-0 max-w-full overflow-hidden rounded-xl border border-border bg-card text-card-foreground shadow-xs",
        props.class,
      )}
    >
      <Show when={props.beforeLabel || props.afterLabel || hasChanges()}>
        <div class="flex flex-wrap items-center justify-between gap-2 border-b border-border bg-muted/40 px-3.5 py-2 text-xs">
          <div class="flex min-w-0 items-center gap-2 font-medium text-foreground">
            <Show when={props.beforeLabel}>
              <span class="truncate">{props.beforeLabel}</span>
            </Show>
            <Show when={props.beforeLabel && props.afterLabel}>
              <span class="text-muted-foreground" aria-hidden="true">
                →
              </span>
            </Show>
            <Show when={props.afterLabel}>
              <span class="truncate">{props.afterLabel}</span>
            </Show>
          </div>
          <Show when={hasChanges()}>
            <div class="flex shrink-0 items-center gap-2 font-mono tabular-nums">
              <span class="text-syn-diff-add">{`+${counts().added}`}</span>
              <span class="text-syn-diff-del">{`-${counts().removed}`}</span>
            </div>
          </Show>
        </div>
      </Show>

      <Show
        when={hasChanges()}
        fallback={
          <div class="px-4 py-6 text-center text-xs text-muted-foreground">
            {ui.messages().data.noDifferences}
          </div>
        }
      >
        <Show
          when={mode() === "split"}
          fallback={
            <div class="overflow-x-auto font-mono text-xs leading-5">
              <For each={diffLines()}>
                {(line) => (
                  <div
                    data-diff-kind={line.kind}
                    class={cn("grid grid-cols-[2.5rem_2.5rem_1.25rem_minmax(0,1fr)] px-2 py-0.5", diffRowClasses(line.kind))}
                  >
                    <span class="select-none pr-2 text-right text-muted-foreground/60 tabular-nums">
                      {line.beforeLine ?? ""}
                    </span>
                    <span class="select-none pr-2 text-right text-muted-foreground/60 tabular-nums">
                      {line.afterLine ?? ""}
                    </span>
                    <span
                      aria-hidden="true"
                      class={cn("select-none text-center font-semibold", diffMarkerClass(line.kind))}
                    >
                      {diffMarker(line.kind)}
                    </span>
                    <span class="min-w-0 whitespace-pre-wrap [overflow-wrap:anywhere]">
                      <Show when={diffSrLabel(line.kind, ui.messages().data)}>
                        {(sr) => <span class="sr-only">{sr()}</span>}
                      </Show>
                      {line.text}
                    </span>
                  </div>
                )}
              </For>
            </div>
          }
        >
          <div class="overflow-x-auto font-mono text-xs leading-5">
            <For each={splitRows()}>
              {(row) => (
                <div class="grid grid-cols-2 divide-x divide-border">
                  <Show
                    when={row.left}
                    fallback={<div class="bg-muted/20 px-2 py-0.5" />}
                  >
                    {(left) => (
                      <div
                        data-diff-kind={left().kind}
                        class={cn(
                          "grid min-w-0 grid-cols-[2.25rem_1.25rem_minmax(0,1fr)] px-2 py-0.5",
                          diffRowClasses(left().kind),
                        )}
                      >
                        <span class="select-none pr-2 text-right text-muted-foreground/60 tabular-nums">
                          {left().beforeLine ?? ""}
                        </span>
                        <span
                          aria-hidden="true"
                          class={cn("select-none text-center font-semibold", diffMarkerClass(left().kind))}
                        >
                          {diffMarker(left().kind)}
                        </span>
                        <span class="min-w-0 whitespace-pre-wrap [overflow-wrap:anywhere]">
                          <Show when={diffSrLabel(left().kind, ui.messages().data)}>
                            {(sr) => <span class="sr-only">{sr()}</span>}
                          </Show>
                          {left().text}
                        </span>
                      </div>
                    )}
                  </Show>

                  <Show
                    when={row.right}
                    fallback={<div class="bg-muted/20 px-2 py-0.5" />}
                  >
                    {(right) => (
                      <div
                        data-diff-kind={right().kind}
                        class={cn(
                          "grid min-w-0 grid-cols-[2.25rem_1.25rem_minmax(0,1fr)] px-2 py-0.5",
                          diffRowClasses(right().kind),
                        )}
                      >
                        <span class="select-none pr-2 text-right text-muted-foreground/60 tabular-nums">
                          {right().afterLine ?? ""}
                        </span>
                        <span
                          aria-hidden="true"
                          class={cn("select-none text-center font-semibold", diffMarkerClass(right().kind))}
                        >
                          {diffMarker(right().kind)}
                        </span>
                        <span class="min-w-0 whitespace-pre-wrap [overflow-wrap:anywhere]">
                          <Show when={diffSrLabel(right().kind, ui.messages().data)}>
                            {(sr) => <span class="sr-only">{sr()}</span>}
                          </Show>
                          {right().text}
                        </span>
                      </div>
                    )}
                  </Show>
                </div>
              )}
            </For>
          </div>
        </Show>
      </Show>
    </div>
  );
}

function defaultFormatDelta(delta: number): string {
  if (!Number.isFinite(delta) || Object.is(delta, -0) || delta === 0) {
    return "0.0%";
  }
  const pct = delta * 100;
  const sign = pct > 0 ? "+" : "";
  return `${sign}${pct.toFixed(1)}%`;
}

/**
 * Signed directional delta bar clamped to `[-1, 1]` around a center zero-axis divider.
 *
 * @example
 * ```tsx
 * import { CompareBar } from "@pelen/kit/ui";
 *
 * export function RegressionDeltas() {
 *   return (
 *     <div class="grid gap-3">
 *       <CompareBar label="Pass rate" delta={0.072} maxAbsDelta={0.25} />
 *       <CompareBar label="p50 latency" delta={-140} maxAbsDelta={400} invertTone formatDelta={(d) => `${d > 0 ? "+" : ""}${d}ms`} />
 *     </div>
 *   );
 * }
 * ```
 */
export function CompareBar(props: CompareBarProps): JSX.Element {
  const safeDelta = createMemo(() =>
    Number.isFinite(props.delta) && !Object.is(props.delta, -0) ? props.delta : 0,
  );

  const tone = createMemo<"positive" | "negative" | "neutral">(() => {
    const d = safeDelta();
    if (d === 0) return "neutral";
    const isPositive = props.invertTone ? d < 0 : d > 0;
    return isPositive ? "positive" : "negative";
  });

  const normalizedRatio = createMemo(() => {
    const d = safeDelta();
    const maxAbs =
      props.maxAbsDelta !== undefined &&
      Number.isFinite(props.maxAbsDelta) &&
      props.maxAbsDelta > 0
        ? props.maxAbsDelta
        : 1;
    return Math.max(-1, Math.min(1, d / maxAbs));
  });

  const formattedDelta = createMemo(() =>
    props.formatDelta ? props.formatDelta(safeDelta()) : defaultFormatDelta(safeDelta()),
  );

  const barToneClass = createMemo(() =>
    tone() === "positive" ? "bg-success" : "bg-destructive",
  );

  const valueToneClass = createMemo(() => {
    const t = tone();
    if (t === "positive") return "text-success";
    if (t === "negative") return "text-destructive";
    return "text-muted-foreground";
  });

  const leftWidth = createMemo(() => {
    const r = normalizedRatio();
    return r < 0 ? `${Number((Math.abs(r) * 100).toFixed(2))}%` : "0%";
  });

  const rightWidth = createMemo(() => {
    const r = normalizedRatio();
    return r > 0 ? `${Number((r * 100).toFixed(2))}%` : "0%";
  });

  return (
    <div
      data-tone={tone()}
      class={cn("flex flex-col gap-1.5", props.class)}
    >
      <div class="flex items-center justify-between gap-2 text-xs">
        <span class="truncate font-medium text-foreground">{props.label}</span>
        <span class={cn("shrink-0 font-mono font-medium tabular-nums", valueToneClass())}>
          {formattedDelta()}
        </span>
      </div>

      <div class="relative grid h-2.5 w-full grid-cols-2 items-center overflow-hidden rounded-full bg-muted">
        <div class="flex h-full justify-end overflow-hidden pr-px">
          <Show when={normalizedRatio() < 0}>
            <div
              class={cn("h-full rounded-l-full transition-[width] duration-200", barToneClass())}
              style={{ width: leftWidth() }}
            />
          </Show>
        </div>
        <div class="flex h-full justify-start overflow-hidden pl-px">
          <Show when={normalizedRatio() > 0}>
            <div
              class={cn("h-full rounded-r-full transition-[width] duration-200", barToneClass())}
              style={{ width: rightWidth() }}
            />
          </Show>
        </div>
        <span
          aria-hidden="true"
          class="pointer-events-none absolute inset-y-0 left-1/2 w-px -translate-x-1/2 bg-border"
        />
      </div>
    </div>
  );
}

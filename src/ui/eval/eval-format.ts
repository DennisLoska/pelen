import type { EvalRun, EvalRunStatus } from "../../eval/index.js";
import type { BadgeProps } from "../primitives/badge.js";

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MIN_SHARED_PREFIX = 6;

/** Formats a ratio in `[0, 1]` as a one-decimal percentage, or an em dash when missing. */
export function formatPercent(ratio: number | undefined): string {
  if (ratio === undefined || !Number.isFinite(ratio)) return "—";
  return `${(ratio * 100).toFixed(1)}%`;
}

/** Formats a duration in milliseconds as `ms` below 1 second or one-decimal seconds at/above 1 second. */
export function formatLatency(ms: number | undefined): string {
  if (ms === undefined || !Number.isFinite(ms)) return "—";
  const rounded = Math.round(ms);
  return rounded < 1000 ? `${rounded} ms` : `${(ms / 1000).toFixed(1)} s`;
}

/** Maps an evaluation run status to its semantic `Badge` variant. */
export function runStatusVariant(status: EvalRunStatus): BadgeProps["variant"] {
  switch (status) {
    case "completed":
      return "success";
    case "failed":
      return "destructive";
    case "running":
    case "queued":
      return "info";
    case "cancelled":
      return "warning";
  }
}

/** Shortens UUID-shaped identifiers to their first 8 hex characters while leaving other IDs intact. */
export function shortId(id: string): string {
  return UUID_PATTERN.test(id) ? id.slice(0, 8) : id;
}

/** Names an evaluation run: its label, otherwise its creation date and short ID. */
export function runLabel(run: Pick<EvalRun, "id" | "label" | "createdAt">): string {
  if (run.label) return run.label;
  return [formatTimestamp(run.createdAt), shortId(run.id)].filter(Boolean).join(" · ");
}

/** Returns a formatter that strips a shared `:` or `/` prefix of at least 6 characters from a set of IDs. */
export function stripSharedPrefix(ids: readonly string[]): (id: string) => string {
  const identity = (id: string): string => id;
  if (ids.length < 2) return identity;
  let prefix = ids[0] ?? "";
  for (const id of ids) {
    let i = 0;
    const max = Math.min(prefix.length, id.length);
    while (i < max && prefix.charCodeAt(i) === id.charCodeAt(i)) i += 1;
    prefix = prefix.slice(0, i);
    if (prefix.length === 0) return identity;
  }
  const cut = Math.max(prefix.lastIndexOf(":"), prefix.lastIndexOf("/")) + 1;
  if (cut < MIN_SHARED_PREFIX) return identity;
  const shared = prefix.slice(0, cut);
  return (id) => (id.length > shared.length && id.startsWith(shared) ? id.slice(shared.length) : id);
}

/** Formats an ISO timestamp into a short locale date/time string, or `undefined` if missing or invalid. */
export function formatTimestamp(iso: string | undefined): string | undefined {
  if (!iso) return undefined;
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return undefined;
  return new Intl.DateTimeFormat(undefined, {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(new Date(ms));
}

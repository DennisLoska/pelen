import type { EvalScorerResult, EvalScorerSpec } from "../../index.js";

export const MAX_REGEX_LENGTH = 512;
export const MAX_JSON_SCHEMA_DEPTH = 16;
export const MAX_DEEP_EQUAL_DEPTH = 16;

export const FORBIDDEN_PATH_SEGMENTS: ReadonlySet<string> = new Set([
  "__proto__",
  "constructor",
  "prototype",
]);

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function clampUnit(value: number): number {
  if (!Number.isFinite(value)) {
    return 0;
  }
  return Math.min(1, Math.max(0, value));
}

export function resolveThreshold(spec: EvalScorerSpec): number {
  return Number.isFinite(spec.threshold) ? clampUnit(spec.threshold) : 0.7;
}

export function buildResult(
  spec: EvalScorerSpec,
  startMs: number,
  score: number,
  passed: boolean,
  reason: string,
  details?: Readonly<Record<string, unknown>>,
): EvalScorerResult {
  const latencyMs = Math.max(0, Math.round(performance.now() - startMs));
  return {
    scorerId: spec.id,
    scorerName: spec.name,
    kind: spec.kind,
    score: clampUnit(score),
    passed,
    hardFail: Boolean(spec.hardFail),
    reason,
    latencyMs,
    ...(details !== undefined ? { details } : {}),
  };
}

export function toStringArray(value: unknown): string[] {
  if (!Array.isArray(value)) {
    return [];
  }
  return value.filter((item): item is string => typeof item === "string" && item.length > 0);
}

export function deepEqual(a: unknown, b: unknown, depth = 0): boolean {
  if (Object.is(a, b)) {
    return true;
  }
  if (depth >= MAX_DEEP_EQUAL_DEPTH) {
    return false;
  }
  if (typeof a !== typeof b || a === null || b === null) {
    return false;
  }
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) {
      return false;
    }
    for (let i = 0; i < a.length; i += 1) {
      if (!deepEqual(a[i], b[i], depth + 1)) {
        return false;
      }
    }
    return true;
  }
  if (isRecord(a) && isRecord(b)) {
    const keysA = Object.keys(a);
    const keysB = Object.keys(b);
    if (keysA.length !== keysB.length) {
      return false;
    }
    for (const key of keysA) {
      if (!Object.hasOwn(b, key) || !deepEqual(a[key], b[key], depth + 1)) {
        return false;
      }
    }
    return true;
  }
  return false;
}

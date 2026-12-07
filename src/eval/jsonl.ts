import type { EvalCaseDraft } from "./types.js";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Serializes an array of `EvalCaseDraft` items into newline-delimited JSON (JSONL).
 */
export function serializeEvalDatasetJsonl(cases: readonly EvalCaseDraft[]): string {
  return cases.map((item) => JSON.stringify(item)).join("\n");
}

/**
 * Parses a JSONL string into `EvalCaseDraft[]`, skipping blank lines and throwing
 * line-numbered errors on malformed JSON or invalid case shapes.
 */
export function parseEvalDatasetJsonl(jsonl: string): EvalCaseDraft[] {
  const lines = jsonl.split(/\r?\n/);
  const drafts: EvalCaseDraft[] = [];

  for (let i = 0; i < lines.length; i += 1) {
    const lineNumber = i + 1;
    const trimmed = (lines[i] ?? "").trim();
    if (trimmed.length === 0) {
      continue;
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(trimmed);
    } catch (err) {
      const detail = err instanceof Error ? err.message : "Invalid JSON";
      throw new Error(`Invalid JSONL at line ${lineNumber}: ${detail}`, { cause: err });
    }

    if (!isRecord(parsed)) {
      throw new Error(`Invalid JSONL at line ${lineNumber}: expected a JSON object`);
    }

    if (!isRecord(parsed.input)) {
      throw new Error(`Invalid JSONL at line ${lineNumber}: missing required "input" object`);
    }

    if (parsed.id !== undefined && typeof parsed.id !== "string") {
      throw new Error(`Invalid JSONL at line ${lineNumber}: "id" must be a string`);
    }

    if (parsed.externalId !== undefined && typeof parsed.externalId !== "string") {
      throw new Error(`Invalid JSONL at line ${lineNumber}: "externalId" must be a string`);
    }

    if (parsed.expected !== undefined && !isRecord(parsed.expected)) {
      throw new Error(`Invalid JSONL at line ${lineNumber}: "expected" must be an object`);
    }

    if (
      parsed.tags !== undefined &&
      (!Array.isArray(parsed.tags) || !parsed.tags.every((tag) => typeof tag === "string"))
    ) {
      throw new Error(`Invalid JSONL at line ${lineNumber}: "tags" must be an array of strings`);
    }

    if (parsed.metadata !== undefined && !isRecord(parsed.metadata)) {
      throw new Error(`Invalid JSONL at line ${lineNumber}: "metadata" must be an object`);
    }

    drafts.push(parsed as unknown as EvalCaseDraft);
  }

  return drafts;
}

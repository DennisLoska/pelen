import type {
  EvalArtifact,
  EvalCaseDraft,
  EvalCaseExpected,
  EvalCaseInput,
  EvalCaseMessage,
  EvalModality,
} from "./types.js";

const MESSAGE_ROLES: ReadonlySet<EvalCaseMessage["role"]> = new Set([
  "system",
  "user",
  "assistant",
  "tool",
]);

const ARTIFACT_KINDS: ReadonlySet<EvalModality> = new Set([
  "text",
  "image",
  "audio",
  "video",
  "transition",
  "json",
  "trace",
]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function validateInput(rawInput: Record<string, unknown>, lineNumber: number): EvalCaseInput {
  const cleanInput: EvalCaseInput = {};

  if (rawInput.prompt !== undefined) {
    if (typeof rawInput.prompt !== "string") {
      throw new Error(`Invalid JSONL at line ${lineNumber}: "input.prompt" must be a string`);
    }
    cleanInput.prompt = rawInput.prompt;
  }

  if (rawInput.systemPrompt !== undefined) {
    if (typeof rawInput.systemPrompt !== "string") {
      throw new Error(
        `Invalid JSONL at line ${lineNumber}: "input.systemPrompt" must be a string`,
      );
    }
    cleanInput.systemPrompt = rawInput.systemPrompt;
  }

  if (rawInput.messages !== undefined) {
    if (!Array.isArray(rawInput.messages)) {
      throw new Error(`Invalid JSONL at line ${lineNumber}: "input.messages" must be an array`);
    }
    const cleanMessages: EvalCaseMessage[] = [];
    for (const msg of rawInput.messages) {
      if (
        !isRecord(msg) ||
        typeof msg.role !== "string" ||
        !MESSAGE_ROLES.has(msg.role as EvalCaseMessage["role"]) ||
        typeof msg.content !== "string"
      ) {
        throw new Error(
          `Invalid JSONL at line ${lineNumber}: each "input.messages" item must have a valid role and string content`,
        );
      }
      cleanMessages.push({
        role: msg.role as EvalCaseMessage["role"],
        content: msg.content,
      });
    }
    cleanInput.messages = cleanMessages;
  }

  if (rawInput.variables !== undefined) {
    if (!isRecord(rawInput.variables)) {
      throw new Error(`Invalid JSONL at line ${lineNumber}: "input.variables" must be an object`);
    }
    cleanInput.variables = rawInput.variables;
  }

  if (rawInput.artifacts !== undefined) {
    if (!Array.isArray(rawInput.artifacts)) {
      throw new Error(`Invalid JSONL at line ${lineNumber}: "input.artifacts" must be an array`);
    }
    for (const artifact of rawInput.artifacts) {
      if (
        !isRecord(artifact) ||
        typeof artifact.kind !== "string" ||
        !ARTIFACT_KINDS.has(artifact.kind as EvalModality)
      ) {
        throw new Error(
          `Invalid JSONL at line ${lineNumber}: each "input.artifacts" item must be an object with a valid "kind"`,
        );
      }
    }
    cleanInput.artifacts = rawInput.artifacts as readonly EvalArtifact[];
  }

  if (rawInput.metadata !== undefined) {
    if (!isRecord(rawInput.metadata)) {
      throw new Error(`Invalid JSONL at line ${lineNumber}: "input.metadata" must be an object`);
    }
    cleanInput.metadata = rawInput.metadata;
  }

  return cleanInput;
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

    const input = validateInput(parsed.input, lineNumber);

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

    const draft: EvalCaseDraft = {
      ...(parsed.id !== undefined ? { id: parsed.id } : {}),
      ...(parsed.externalId !== undefined ? { externalId: parsed.externalId } : {}),
      input,
      ...(parsed.expected !== undefined ? { expected: parsed.expected as EvalCaseExpected } : {}),
      ...(parsed.tags !== undefined ? { tags: [...parsed.tags] } : {}),
      ...(parsed.metadata !== undefined ? { metadata: parsed.metadata } : {}),
    };

    drafts.push(draft);
  }

  return drafts;
}

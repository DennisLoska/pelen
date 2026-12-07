import {
  defineAgent,
  defineTool,
  type AgentDefinition,
  type AgentRouteSelector,
  type DefinedTool,
  type JsonSchema,
  type StandardSchemaIssue,
  type StandardSchemaV1,
} from "../../ai/index.js";
import type {
  EvalCaseDraft,
  EvalCaseExpected,
  EvalCaseInput,
  EvalModality,
  EvalScorerKind,
  EvalScorerSpec,
} from "../index.js";
import type { EvalEngine } from "./engine.js";
import { EvalEngineError } from "./errors.js";

const DEFAULT_MAX_CASES_PER_CALL = 25;
const DEFAULT_INSPECT_LIMIT = 20;
const MAX_INSPECT_LIMIT = 100;
const MAX_EXCERPT_LENGTH = 500;

const SCORER_KINDS: readonly EvalScorerKind[] = [
  "exact_match",
  "contains",
  "regex",
  "json_schema",
  "json_field_match",
  "numeric_range",
  "label_match",
  "guardrail_compliance",
  "latency_budget",
  "cost_budget",
  "image_technical",
  "audio_technical",
  "video_transition",
  "llm_judge",
  "judge_panel",
  "custom",
];
const SCORER_KIND_SET: ReadonlySet<string> = new Set(SCORER_KINDS);

const MODALITIES: readonly EvalModality[] = [
  "text",
  "image",
  "audio",
  "video",
  "transition",
  "json",
  "trace",
];
const MODALITY_SET: ReadonlySet<string> = new Set(MODALITIES);

const SECRET_PATTERNS: readonly [RegExp, string][] = [
  [/\bsk-ant-[A-Za-z0-9_-]{8,}/g, "[REDACTED]"],
  [/\bsk-(?:proj-|svcacct-|live-|test-)?[A-Za-z0-9_-]{12,}/g, "[REDACTED]"],
  [/\bgh[pousr]_[A-Za-z0-9]{16,}/g, "[REDACTED]"],
  [/\bAKIA[0-9A-Z]{16}\b/g, "[REDACTED]"],
  [/\beyJ[A-Za-z0-9_-]{4,}\.[A-Za-z0-9_-]{4,}\.[A-Za-z0-9_-]{4,}\b/g, "[REDACTED]"],
  [/(Bearer\s+)[A-Za-z0-9._~+/=-]{8,}/gi, "$1[REDACTED]"],
  [
    /\b((?:api[_-]?key|access[_-]?token|secret[_-]?key|password)\s*[:=]\s*["']?)[^\s"',;]{8,}(["']?)/gi,
    "$1[REDACTED]$2",
  ],
];

const DEFAULT_COPILOT_SYSTEM_PROMPT = `You are the Pelen Eval Copilot, an AI evaluation engineering assistant.
Your responsibilities:
1. Inspect existing Eval Datasets and Eval Cases to understand coverage gaps, edge cases, and failure modes.
2. Draft or persist high-signal Eval Cases covering happy paths, boundary conditions, adversarial prompt-injection/refusal checks, and regression guards.
3. Author declarative Eval Scorers — always prefer deterministic scorers with hardFail=true for objective safety, schema, budget, and compliance invariants, reserving llm_judge or judge_panel for subjective quality rubrics.
4. Diagnose failing Eval Runs by inspecting scorer reasons and sanitized output excerpts, and compare baseline vs. candidate runs to highlight regressions and improvements.
5. Respect persistence boundaries: when allowPersist is disabled, present drafts clearly for human approval rather than assuming changes were saved.`;

export interface CreateEvalCopilotToolsOptions {
  engine: EvalEngine;
  /** When `true`, `eval_upsert_cases` and `eval_upsert_scorer` persist changes to the engine store. Default: `false` (draft-only). */
  allowPersist?: boolean;
  /** Maximum number of cases allowed per `eval_draft_cases` / `eval_upsert_cases` invocation. Default: `25`. */
  maxCasesPerCall?: number;
}

export interface CreateEvalCopilotAgentOptions extends CreateEvalCopilotToolsOptions {
  name?: string;
  description?: string;
  systemPrompt?: string;
  route?: AgentRouteSelector;
  maxToolSteps?: number;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function makeSchema<T>(
  validator: (value: unknown) => { ok: true; value: T } | { ok: false; issues: StandardSchemaIssue[] },
): StandardSchemaV1<T> {
  return {
    "~standard": {
      version: 1,
      vendor: "pelen-eval",
      validate(value: unknown) {
        const result = validator(value);
        if (result.ok) {
          return { value: result.value };
        }
        return { issues: result.issues };
      },
    },
  };
}

function fail(message: string, path?: readonly PropertyKey[]): { ok: false; issues: StandardSchemaIssue[] } {
  return {
    ok: false,
    issues: [{ message, ...(path !== undefined ? { path } : {}) }],
  };
}

function validateCaseDraft(
  raw: unknown,
  index: number,
): { ok: true; value: EvalCaseDraft } | { ok: false; issues: StandardSchemaIssue[] } {
  if (!isRecord(raw)) {
    return fail(`Case at index ${index} must be an object.`, ["cases", index]);
  }
  if (!isRecord(raw.input)) {
    return fail(`Case at index ${index} must include an "input" object.`, ["cases", index, "input"]);
  }
  if (raw.id !== undefined && (typeof raw.id !== "string" || raw.id.trim().length === 0)) {
    return fail(`Case at index ${index} "id" must be a non-empty string.`, ["cases", index, "id"]);
  }
  if (
    raw.externalId !== undefined &&
    (typeof raw.externalId !== "string" || raw.externalId.trim().length === 0)
  ) {
    return fail(`Case at index ${index} "externalId" must be a non-empty string.`, [
      "cases",
      index,
      "externalId",
    ]);
  }
  if (raw.expected !== undefined && !isRecord(raw.expected)) {
    return fail(`Case at index ${index} "expected" must be an object.`, [
      "cases",
      index,
      "expected",
    ]);
  }
  if (
    raw.tags !== undefined &&
    (!Array.isArray(raw.tags) || !raw.tags.every((tag) => typeof tag === "string"))
  ) {
    return fail(`Case at index ${index} "tags" must be an array of strings.`, [
      "cases",
      index,
      "tags",
    ]);
  }
  if (raw.metadata !== undefined && !isRecord(raw.metadata)) {
    return fail(`Case at index ${index} "metadata" must be an object.`, [
      "cases",
      index,
      "metadata",
    ]);
  }

  return {
    ok: true,
    value: {
      ...(raw.id !== undefined ? { id: raw.id.trim() } : {}),
      ...(raw.externalId !== undefined ? { externalId: raw.externalId.trim() } : {}),
      input: structuredClone(raw.input) as EvalCaseInput,
      ...(raw.expected !== undefined
        ? { expected: structuredClone(raw.expected) as EvalCaseExpected }
        : {}),
      ...(raw.tags !== undefined ? { tags: [...raw.tags] } : {}),
      ...(raw.metadata !== undefined ? { metadata: structuredClone(raw.metadata) } : {}),
    },
  };
}

/**
 * Redacts API keys, Bearer tokens, JWTs, and common credential assignments from text
 * before returning excerpts or diagnostics to an AI Copilot.
 */
export function redactEvalSecrets(text: string): string {
  let sanitized = text;
  for (const [pattern, replacement] of SECRET_PATTERNS) {
    sanitized = sanitized.replace(pattern, replacement);
  }
  return sanitized;
}

function buildOutputExcerpt(
  output: { text?: string; json?: unknown } | undefined,
): string | undefined {
  if (output === undefined) {
    return undefined;
  }
  let raw: string | undefined;
  if (typeof output.text === "string" && output.text.length > 0) {
    raw = output.text;
  } else if (output.json !== undefined) {
    try {
      raw = JSON.stringify(output.json);
    } catch {
      raw = "[unserializable json]";
    }
  }
  if (raw === undefined) {
    return undefined;
  }
  const redacted = redactEvalSecrets(raw);
  if (redacted.length <= MAX_EXCERPT_LENGTH) {
    return redacted;
  }
  return `${redacted.slice(0, MAX_EXCERPT_LENGTH)}...`;
}

const CASE_DRAFT_JSON_SCHEMA: JsonSchema = {
  type: "object",
  required: ["input"],
  properties: {
    id: { type: "string" },
    externalId: { type: "string" },
    input: {
      type: "object",
      properties: {
        prompt: { type: "string" },
        systemPrompt: { type: "string" },
        variables: { type: "object" },
        metadata: { type: "object" },
      },
    },
    expected: {
      type: "object",
      properties: {
        text: { type: "string" },
        label: { type: "string" },
        shouldRefuse: { type: "boolean" },
        rubric: { type: "string" },
      },
    },
    tags: { type: "array", items: { type: "string" } },
    metadata: { type: "object" },
  },
};

/**
 * Creates the 7 validated `pelen/ai` `DefinedTool`s for the Eval Copilot without depending
 * on `pelen/chat/server` or `zod`.
 */
export function createEvalCopilotTools(
  options: CreateEvalCopilotToolsOptions,
): readonly DefinedTool<unknown, unknown, unknown>[] {
  const { engine } = options;
  const allowPersist = options.allowPersist === true;
  const maxCasesPerCall =
    options.maxCasesPerCall !== undefined &&
    Number.isFinite(options.maxCasesPerCall) &&
    options.maxCasesPerCall >= 1
      ? Math.floor(options.maxCasesPerCall)
      : DEFAULT_MAX_CASES_PER_CALL;

  const listDatasetsTool = defineTool({
    name: "eval_list_datasets",
    description: "List all evaluation datasets with their revisions, case counts, tags, and pinned baselines.",
    input: makeSchema<Record<string, never>>((raw) => {
      if (raw === undefined) {
        return { ok: true, value: {} };
      }
      if (!isRecord(raw)) {
        return fail("Expected an object argument.");
      }
      return { ok: true, value: {} };
    }),
    jsonSchema: {
      type: "object",
      properties: {},
      additionalProperties: false,
    },
    activityLabel: "Listing eval datasets",
    async execute() {
      const datasets = await engine.listDatasets();
      return { datasets };
    },
  });

  const listCasesTool = defineTool({
    name: "eval_list_cases",
    description: "List evaluation cases in a dataset with optional tag, modality, search, and limit filters.",
    input: makeSchema<{
      datasetId: string;
      tags?: string[];
      modality?: EvalModality;
      search?: string;
      limit?: number;
    }>((raw) => {
      if (!isRecord(raw)) {
        return fail("Expected an object argument.");
      }
      if (typeof raw.datasetId !== "string" || raw.datasetId.trim().length === 0) {
        return fail('"datasetId" must be a non-empty string.', ["datasetId"]);
      }
      let tags: string[] | undefined;
      if (raw.tags !== undefined) {
        if (!Array.isArray(raw.tags) || !raw.tags.every((t) => typeof t === "string")) {
          return fail('"tags" must be an array of strings.', ["tags"]);
        }
        tags = [...raw.tags];
      }
      let modality: EvalModality | undefined;
      if (raw.modality !== undefined) {
        if (typeof raw.modality !== "string" || !MODALITY_SET.has(raw.modality)) {
          return fail(`"modality" must be one of: ${MODALITIES.join(", ")}.`, ["modality"]);
        }
        modality = raw.modality as EvalModality;
      }
      let search: string | undefined;
      if (raw.search !== undefined) {
        if (typeof raw.search !== "string") {
          return fail('"search" must be a string.', ["search"]);
        }
        search = raw.search;
      }
      let limit: number | undefined;
      if (raw.limit !== undefined) {
        if (typeof raw.limit !== "number" || !Number.isInteger(raw.limit) || raw.limit < 1) {
          return fail('"limit" must be a positive integer.', ["limit"]);
        }
        limit = raw.limit;
      }
      return {
        ok: true,
        value: {
          datasetId: raw.datasetId.trim(),
          ...(tags !== undefined ? { tags } : {}),
          ...(modality !== undefined ? { modality } : {}),
          ...(search !== undefined ? { search } : {}),
          ...(limit !== undefined ? { limit } : {}),
        },
      };
    }),
    jsonSchema: {
      type: "object",
      required: ["datasetId"],
      properties: {
        datasetId: { type: "string", minLength: 1 },
        tags: { type: "array", items: { type: "string" } },
        modality: { type: "string", enum: [...MODALITIES] },
        search: { type: "string" },
        limit: { type: "integer", minimum: 1 },
      },
      additionalProperties: false,
    },
    activityLabel: "Listing eval cases",
    async execute(input) {
      const allMatching = await engine.listCases(input.datasetId, {
        ...(input.tags !== undefined ? { tags: input.tags } : {}),
        ...(input.modality !== undefined ? { modality: input.modality } : {}),
        ...(input.search !== undefined ? { search: input.search } : {}),
      });
      const cases = input.limit !== undefined ? allMatching.slice(0, input.limit) : allMatching;
      return {
        datasetId: input.datasetId,
        cases,
        total: allMatching.length,
      };
    },
  });

  const validateCasesPayload = (
    raw: unknown,
  ):
    | { ok: true; value: { datasetId: string; cases: EvalCaseDraft[] } }
    | { ok: false; issues: StandardSchemaIssue[] } => {
    if (!isRecord(raw)) {
      return fail("Expected an object argument.");
    }
    if (typeof raw.datasetId !== "string" || raw.datasetId.trim().length === 0) {
      return fail('"datasetId" must be a non-empty string.', ["datasetId"]);
    }
    if (!Array.isArray(raw.cases) || raw.cases.length === 0) {
      return fail('"cases" must be a non-empty array of case drafts.', ["cases"]);
    }
    const drafts: EvalCaseDraft[] = [];
    for (let i = 0; i < raw.cases.length; i += 1) {
      const validated = validateCaseDraft(raw.cases[i], i);
      if (!validated.ok) {
        return validated;
      }
      drafts.push(validated.value);
    }
    return {
      ok: true,
      value: {
        datasetId: raw.datasetId.trim(),
        cases: drafts,
      },
    };
  };

  const draftCasesTool = defineTool({
    name: "eval_draft_cases",
    description:
      "Validate and return draft evaluation cases for human review without mutating the dataset store.",
    input: makeSchema(validateCasesPayload),
    jsonSchema: {
      type: "object",
      required: ["datasetId", "cases"],
      properties: {
        datasetId: { type: "string", minLength: 1 },
        cases: {
          type: "array",
          minItems: 1,
          maxItems: maxCasesPerCall,
          items: CASE_DRAFT_JSON_SCHEMA,
        },
      },
      additionalProperties: false,
    },
    activityLabel: "Drafting eval cases",
    async execute(input) {
      if (input.cases.length > maxCasesPerCall) {
        throw new EvalEngineError({
          code: "bad_request",
          status: 400,
          message: `Cannot draft more than maxCasesPerCall limit of ${maxCasesPerCall} cases per call.`,
        });
      }
      await engine.getDataset(input.datasetId);
      return {
        datasetId: input.datasetId,
        persisted: false,
        count: input.cases.length,
        cases: input.cases,
      };
    },
  });

  const upsertCasesTool = defineTool({
    name: "eval_upsert_cases",
    description:
      "Upsert evaluation cases into a dataset when allowPersist is enabled, or return validated draft cases when persistence is disabled.",
    input: makeSchema(validateCasesPayload),
    jsonSchema: {
      type: "object",
      required: ["datasetId", "cases"],
      properties: {
        datasetId: { type: "string", minLength: 1 },
        cases: {
          type: "array",
          minItems: 1,
          maxItems: maxCasesPerCall,
          items: CASE_DRAFT_JSON_SCHEMA,
        },
      },
      additionalProperties: false,
    },
    activityLabel: allowPersist ? "Saving eval cases" : "Drafting eval cases",
    async execute(input) {
      if (input.cases.length > maxCasesPerCall) {
        throw new EvalEngineError({
          code: "bad_request",
          status: 400,
          message: `Cannot upsert more than maxCasesPerCall limit of ${maxCasesPerCall} cases per call.`,
        });
      }
      if (!allowPersist) {
        await engine.getDataset(input.datasetId);
        return {
          datasetId: input.datasetId,
          persisted: false,
          count: input.cases.length,
          cases: input.cases,
          message: "Persistence is disabled; returning validated draft cases only.",
        };
      }
      const saved = await engine.upsertCases(input.datasetId, input.cases);
      return {
        datasetId: input.datasetId,
        persisted: true,
        count: saved.length,
        cases: saved,
      };
    },
  });

  const upsertScorerTool = defineTool({
    name: "eval_upsert_scorer",
    description:
      "Create or update a declarative evaluation scorer when allowPersist is enabled, or return a validated draft scorer specification.",
    input: makeSchema<EvalScorerSpec>((raw) => {
      if (!isRecord(raw)) {
        return fail("Expected an object argument.");
      }
      if (typeof raw.id !== "string" || raw.id.trim().length === 0) {
        return fail('"id" must be a non-empty string.', ["id"]);
      }
      if (typeof raw.name !== "string" || raw.name.trim().length === 0) {
        return fail('"name" must be a non-empty string.', ["name"]);
      }
      if (typeof raw.kind !== "string" || !SCORER_KIND_SET.has(raw.kind)) {
        return fail(`"kind" must be one of: ${SCORER_KINDS.join(", ")}.`, ["kind"]);
      }
      if (raw.description !== undefined && typeof raw.description !== "string") {
        return fail('"description" must be a string.', ["description"]);
      }
      const weight = raw.weight ?? 1;
      if (typeof weight !== "number" || !Number.isFinite(weight) || weight < 0) {
        return fail('"weight" must be a non-negative finite number.', ["weight"]);
      }
      const threshold = raw.threshold ?? 0.7;
      if (
        typeof threshold !== "number" ||
        !Number.isFinite(threshold) ||
        threshold < 0 ||
        threshold > 1
      ) {
        return fail('"threshold" must be a finite number between 0 and 1.', ["threshold"]);
      }
      const hardFail = raw.hardFail ?? false;
      if (typeof hardFail !== "boolean") {
        return fail('"hardFail" must be a boolean.', ["hardFail"]);
      }
      const enabled = raw.enabled ?? true;
      if (typeof enabled !== "boolean") {
        return fail('"enabled" must be a boolean.', ["enabled"]);
      }
      const config = raw.config ?? {};
      if (!isRecord(config)) {
        return fail('"config" must be an object.', ["config"]);
      }

      return {
        ok: true,
        value: {
          id: raw.id.trim(),
          name: raw.name.trim(),
          ...(raw.description !== undefined ? { description: raw.description } : {}),
          kind: raw.kind as EvalScorerKind,
          weight,
          threshold,
          hardFail,
          enabled,
          config: structuredClone(config),
        },
      };
    }),
    jsonSchema: {
      type: "object",
      required: ["id", "name", "kind"],
      properties: {
        id: { type: "string", minLength: 1 },
        name: { type: "string", minLength: 1 },
        description: { type: "string" },
        kind: { type: "string", enum: [...SCORER_KINDS] },
        weight: { type: "number", minimum: 0 },
        threshold: { type: "number", minimum: 0, maximum: 1 },
        hardFail: { type: "boolean" },
        enabled: { type: "boolean" },
        config: { type: "object" },
      },
      additionalProperties: false,
    },
    activityLabel: allowPersist ? "Saving eval scorer" : "Drafting eval scorer",
    async execute(scorer) {
      if (!allowPersist) {
        return {
          persisted: false,
          scorer,
          message: "Persistence is disabled; returning validated draft scorer only.",
        };
      }
      const saved = await engine.saveScorer(scorer);
      return {
        persisted: true,
        scorer: saved,
      };
    },
  });

  const inspectRunFailuresTool = defineTool({
    name: "eval_inspect_run_failures",
    description:
      "Inspect failing and errored cases in an evaluation run with scorer rationales and secret-redacted output excerpts.",
    input: makeSchema<{ runId: string; limit?: number }>((raw) => {
      if (!isRecord(raw)) {
        return fail("Expected an object argument.");
      }
      if (typeof raw.runId !== "string" || raw.runId.trim().length === 0) {
        return fail('"runId" must be a non-empty string.', ["runId"]);
      }
      let limit: number | undefined;
      if (raw.limit !== undefined) {
        if (
          typeof raw.limit !== "number" ||
          !Number.isInteger(raw.limit) ||
          raw.limit < 1 ||
          raw.limit > MAX_INSPECT_LIMIT
        ) {
          return fail(`"limit" must be an integer between 1 and ${MAX_INSPECT_LIMIT}.`, ["limit"]);
        }
        limit = raw.limit;
      }
      return {
        ok: true,
        value: {
          runId: raw.runId.trim(),
          ...(limit !== undefined ? { limit } : {}),
        },
      };
    }),
    jsonSchema: {
      type: "object",
      required: ["runId"],
      properties: {
        runId: { type: "string", minLength: 1 },
        limit: { type: "integer", minimum: 1, maximum: MAX_INSPECT_LIMIT },
      },
      additionalProperties: false,
    },
    activityLabel: "Inspecting eval failures",
    async execute(input) {
      const detail = await engine.getRun(input.runId);
      const limit = input.limit ?? DEFAULT_INSPECT_LIMIT;
      const allFailures = detail.results.filter((res) => res.status !== "passed");
      const failures = allFailures.slice(0, limit).map((res) => {
        const outputExcerpt = buildOutputExcerpt(res.output);
        return {
          caseId: res.caseId,
          ...(res.externalId !== undefined ? { externalId: res.externalId } : {}),
          status: res.status,
          score: res.score,
          hardFailed: res.hardFailed,
          ...(res.error !== undefined ? { error: redactEvalSecrets(res.error) } : {}),
          ...(outputExcerpt !== undefined ? { outputExcerpt } : {}),
          scorerResults: res.scorerResults.map((sr) => ({
            scorerId: sr.scorerId,
            scorerName: sr.scorerName,
            kind: sr.kind,
            score: sr.score,
            passed: sr.passed,
            hardFail: sr.hardFail,
            reason: redactEvalSecrets(sr.reason),
          })),
        };
      });

      return {
        runId: detail.run.id,
        status: detail.run.status,
        totalCases: detail.results.length,
        totalFailures: allFailures.length,
        failures,
      };
    },
  });

  const compareRunsTool = defineTool({
    name: "eval_compare_runs",
    description:
      "Compare a baseline evaluation run against a candidate run, returning pass-rate/score/latency/cost deltas, regressions, and improvements.",
    input: makeSchema<{ baselineRunId: string; candidateRunId: string }>((raw) => {
      if (!isRecord(raw)) {
        return fail("Expected an object argument.");
      }
      if (typeof raw.baselineRunId !== "string" || raw.baselineRunId.trim().length === 0) {
        return fail('"baselineRunId" must be a non-empty string.', ["baselineRunId"]);
      }
      if (typeof raw.candidateRunId !== "string" || raw.candidateRunId.trim().length === 0) {
        return fail('"candidateRunId" must be a non-empty string.', ["candidateRunId"]);
      }
      return {
        ok: true,
        value: {
          baselineRunId: raw.baselineRunId.trim(),
          candidateRunId: raw.candidateRunId.trim(),
        },
      };
    }),
    jsonSchema: {
      type: "object",
      required: ["baselineRunId", "candidateRunId"],
      properties: {
        baselineRunId: { type: "string", minLength: 1 },
        candidateRunId: { type: "string", minLength: 1 },
      },
      additionalProperties: false,
    },
    activityLabel: "Comparing eval runs",
    async execute(input) {
      return engine.compareRuns(input.baselineRunId, input.candidateRunId);
    },
  });

  return [
    listDatasetsTool,
    listCasesTool,
    draftCasesTool,
    upsertCasesTool,
    upsertScorerTool,
    inspectRunFailuresTool,
    compareRunsTool,
  ];
}

/**
 * Creates a reusable `pelen/ai` `AgentDefinition` named `"eval-copilot"` pre-wired with
 * the 7 Eval Copilot tools and curation instructions.
 */
export function createEvalCopilotAgent(
  options: CreateEvalCopilotAgentOptions,
): AgentDefinition {
  const tools = createEvalCopilotTools(options);
  return defineAgent({
    name: options.name ?? "eval-copilot",
    description:
      options.description ??
      "AI evaluation curation assistant for drafting eval cases, authoring scorers, inspecting failures, and comparing runs.",
    systemPrompt: options.systemPrompt ?? DEFAULT_COPILOT_SYSTEM_PROMPT,
    tools,
    ...(options.route !== undefined ? { route: options.route } : {}),
    maxToolSteps: options.maxToolSteps ?? 8,
  });
}

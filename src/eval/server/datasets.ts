import type { EvalCaseDraft, EvalDatasetInput } from "../index.js";
import { badRequest, isRecord, validateCaseDraft, validateDatasetInput } from "./validation.js";

/**
 * Eval Dataset written in code: its fields, its Eval Cases and the Eval Target it is meant for.
 */
export interface EvalDatasetDefinition extends EvalDatasetInput {
  /** Identifier of the Eval Target the dataset is meant for. */
  targetId: string;
  /** Eval Cases of the dataset. */
  cases: readonly EvalCaseDraft[];
}

/**
 * {@link EvalDatasetDefinition} loaded from a dataset directory, ready to be written to an Eval Engine.
 */
export interface EvalDatasetSeed extends EvalDatasetDefinition {
  /** File name of the dataset module without its extension. */
  key: string;
}

/**
 * Validates an Eval Dataset written in code.
 *
 * @param definition - Name, target, cases and optional scorers, description, tags and metadata.
 * @returns A validated copy of the definition.
 * @throws {@link EvalEngineError} with code `bad_request` when a field or an Eval Case is invalid.
 * @remarks It stores nothing. Load a directory of datasets with `loadDatasetDir` from `@pelen/kit/eval/fs`, then
 * create each one with {@link EvalEngine.createDataset} and {@link EvalEngine.upsertCases}.
 * @example
 * ```ts
 * import { defineEvalDataset } from "@pelen/kit/eval/server";
 *
 * export default defineEvalDataset({
 *   name: "Support FAQ",
 *   targetId: "support-v2",
 *   scorerIds: ["reply-quality", "latency"],
 *   cases: [{ input: { prompt: "How do I reset my password?" } }],
 * });
 * ```
 */
export function defineEvalDataset(definition: EvalDatasetDefinition): EvalDatasetDefinition {
  const input = validateDatasetInput(definition);
  const { targetId, cases } = definition;
  if (typeof targetId !== "string" || targetId.trim().length === 0) {
    throw badRequest('Field "targetId" must be a non-empty string.');
  }
  if (!Array.isArray(cases) || !cases.every(isRecord)) {
    throw badRequest('Field "cases" must be an array of Eval Cases.');
  }
  return {
    ...input,
    targetId: targetId.trim(),
    cases: definition.cases.map((draft, index) => validateCaseDraft(draft, `cases[${index}]`)),
  };
}

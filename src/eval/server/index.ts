/**
 * Server-side Eval Engine for `@pelen/kit`: Eval Stores, Eval Targets, Eval Ingestion Adapters, deterministic, technical media and LLM/VLM judge Eval Scorers, the Fetch/SSE Eval Handler and the Eval Copilot.
 *
 * @remarks The runtime-agnostic engine wires LLM judges and targets to the `@pelen/kit/ai` Router. Pair it with the isomorphic `@pelen/kit/eval` client and types. Errors surface as {@link EvalEngineError} and are sanitized with {@link sanitizeEvalError} before reaching clients.
 *
 * @example
 * ```ts
 * import { createEvalEngine, createEvalHandler } from "@pelen/kit/eval/server";
 * import { fileEvalStore } from "@pelen/kit/eval/fs";
 *
 * const engine = createEvalEngine({ store: fileEvalStore({ dir: "./data/evals" }) });
 * export const handleEval = createEvalHandler({ engine, basePath: "/api/eval" });
 * ```
 *
 * @packageDocumentation
 */

export {
  EvalEngineError,
  sanitizeEvalError,
  type EvalEngineErrorOptions,
  type EvalErrorCode,
  type SafeEvalError,
} from "./errors.js";

export type { EvalCaseListFilter, EvalStore } from "./stores/types.js";
export { memoryEvalStore, type MemoryEvalStoreSeed } from "./stores/memory.js";

export {
  createFunctionTarget,
  createHttpTarget,
  createPassthroughTarget,
  createRouterPromptTarget,
  createStructuredTarget,
  type CreateFunctionTargetOptions,
  type CreateHttpTargetOptions,
  type CreatePassthroughTargetOptions,
  type CreateRouterPromptTargetOptions,
  type CreateStructuredTargetOptions,
  type EvalTarget,
  type EvalTargetContext,
  type FunctionTargetOutput,
  type StructuredTargetSchema,
} from "./targets.js";

export {
  createJsonlIngestionAdapter,
  createRecordMapperAdapter,
  type CreateJsonlIngestionAdapterOptions,
  type CreateRecordMapperAdapterOptions,
  type EvalIngestionAdapter,
  type EvalIngestionContext,
  type EvalIngestionItem,
} from "./ingestion.js";

export type {
  EvalJudgeRouter,
  EvalScorerContext,
  EvalScorerFn,
  EvalScorerRegistry,
} from "./scorers/types.js";

export {
  defineCustomScorer,
  type CustomScorerContext,
  type CustomScorerDefinition,
  type CustomScorerGrade,
  type CustomScorerRuleDefinition,
  type DefinedCustomScorer,
  type EvalScorerCheckOutcome,
  type InferScorerConfig,
} from "./scorers/define.js";

export {
  defineEvalDataset,
  type EvalDatasetDefinition,
  type EvalDatasetSeed,
} from "./datasets.js";

export {
  DETERMINISTIC_SCORERS,
  scoreContains,
  scoreCostBudget,
  scoreExactMatch,
  scoreGuardrailCompliance,
  scoreJsonFieldMatch,
  scoreJsonSchema,
  scoreLabelMatch,
  scoreLatencyBudget,
  scoreNumericRange,
  scoreRegex,
  type DeterministicScorerKind,
} from "./scorers/deterministic.js";

export { validateJsonSchema } from "./scorers/json-schema.js";

export {
  MEDIA_TECHNICAL_SCORERS,
  scoreAudioTechnical,
  scoreImageTechnical,
  scoreVideoTransition,
  type MediaTechnicalScorerKind,
} from "./scorers/media.js";

export {
  createJudgePanelScorer,
  createLlmJudgeScorer,
  escapeUntrustedTag,
  JUDGE_VERDICT_SCHEMA,
  type CreateJudgePanelScorerOptions,
  type CreateLlmJudgeScorerOptions,
  type JudgeCriterionScore,
  type JudgeRouteConfig,
  type JudgeVerdict,
} from "./scorers/llm-judge.js";

export {
  createDefaultScorerRegistry,
  type CreateDefaultScorerRegistryOptions,
} from "./scorers/registry.js";

export {
  createEvalEngine,
  type CreateEvalEngineOptions,
  type EvalAdapterDescriptor,
  type EvalEngine,
  type EvalEventListener,
} from "./engine.js";

export {
  createEvalWorkspaces,
  type CreateEvalWorkspacesOptions,
  type EvalWorkspaces,
} from "./workspaces.js";

export type { EvalEngineSource } from "./engine-source.js";

export {
  createEvalSSEHandler,
  type CreateEvalSSEHandlerOptions,
  type EvalAuthorizeFn,
  type EvalEngineForRequest,
  type EvalSSEHandler,
} from "./sse.js";

export {
  createEvalHandler,
  type CreateEvalHandlerOptions,
  type EvalHandler,
} from "./http.js";

export {
  createEvalCopilotAgent,
  createEvalCopilotTools,
  type CreateEvalCopilotAgentOptions,
  type CreateEvalCopilotToolsOptions,
} from "./copilot.js";

export { redactEvalSecrets } from "./secrets.js";

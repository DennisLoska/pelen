export {
  EvalEngineError,
  sanitizeEvalError,
  type EvalEngineErrorOptions,
  type EvalErrorCode,
  type SafeEvalError,
} from "./errors.js";

export type { EvalCaseListFilter, EvalStore } from "./stores/types.js";
export { memoryEvalStore, type MemoryEvalStoreSeed } from "./stores/memory.js";
export { fileEvalStore, type FileEvalStoreOptions } from "./stores/file.js";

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
  createEvalSSEHandler,
  type CreateEvalSSEHandlerOptions,
  type EvalAuthorizeFn,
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
  redactEvalSecrets,
  type CreateEvalCopilotAgentOptions,
  type CreateEvalCopilotToolsOptions,
} from "./copilot.js";

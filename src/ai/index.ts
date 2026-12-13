import { createBuilder } from "./builder.js";
import { createRouter } from "./router/router.js";
import type { Router, RouterBuilder, RouterConfig } from "./types.js";

export function pelen(): RouterBuilder;
export function pelen(config: RouterConfig): Router;
export function pelen(config?: RouterConfig): RouterBuilder | Router {
  return config === undefined ? createBuilder(createRouter) : createRouter(config);
}

export { createRouter };
export { opencodeGo, openai, anthropic, openaiCompatible, lmstudio, custom } from "./providers/index.js";
export { PELEN_VERSION, PELEN_USER_AGENT } from "./providers/opencode-go.js";
export { memoryCooldownStore, fileCooldownStore } from "./cooldowns/index.js";
export type { FileCooldownStoreOptions, MemoryCooldownStoreOptions } from "./cooldowns/index.js";
export { parseRateLimitHeaders } from "./transports/rate-limits.js";
export type { ProviderRateLimits, RateLimitHeadersInput } from "./transports/rate-limits.js";
export {
  DEFAULT_MODEL_PRICING,
  estimateUsageCostUsd,
  evaluateProviderBudget,
  memoryUsageLedger,
} from "./usage/index.js";
export type {
  BudgetEvaluation,
  BudgetMode,
  BudgetPolicy,
  MemoryUsageLedgerOptions,
  ModelPricing,
  ProviderPricingTable,
  ProviderUsageStatus,
  UsageLedger,
  UsageRecord,
  UsageSummary,
  UsageSummaryFilter,
} from "./usage/index.js";
export { PelenError, ModelNotAllowedError, RoutesExhaustedError } from "./errors.js";
export type { PelenErrorOptions } from "./errors.js";
export {
  defineTool,
  isDefinedTool,
  isToolMediaResult,
  toolMediaResult,
} from "./tools/index.js";
export type {
  DefinedTool,
  DefineToolOptions,
  InferToolInput,
  StandardSchemaIssue,
  StandardSchemaV1,
  ToolInputSchema,
  ToolMediaItem,
  ToolMediaKind,
  ToolMediaResult,
  ZodLikeSchema,
} from "./tools/index.js";
export {
  loadPromptDir,
  loadPromptFile,
  parsePromptMarkdown,
  renderPromptTemplate,
} from "./prompts/index.js";
export type {
  LoadPromptFileOptions,
  ParsedPromptMarkdown,
  PromptFrontmatterValue,
  PromptMeta,
  PromptScalar,
  PromptTemplate,
  RenderPromptTemplateOptions,
} from "./prompts/index.js";
export {
  blockedPatternsGuardrail,
  defineAgent,
  maxLengthGuardrail,
  piiRedactGuardrail,
  runInputGuardrails,
  runOutputGuardrails,
  runToolGuardrails,
  stripThinkTagsGuardrail,
  toolAllowlistGuardrail,
  toolOutputCapGuardrail,
} from "./agents/index.js";
export type {
  AgentDefinition,
  AgentDefinitionOptions,
  AgentGuardrails,
  AgentRouteSelector,
  AgentSystemPrompt,
  GuardrailVerdict,
  InputGuardrail,
  OutputGuardrail,
  StreamingTextTransform,
  ToolGuardrail,
  ToolGuardrailInput,
} from "./agents/index.js";
export type * from "./types.js";
export {
  KNOWN_MODELS,
  KNOWN_MODEL_PATTERNS,
  findKnownModels,
  getKnownModel,
  isCurrentModelId,
  listKnownModels,
} from "./models.js";
export type {
  AnthropicKnownModels,
  CurrentModelId,
  KnownModel,
  KnownModelEntry,
  KnownModelId,
  KnownModelProvider,
  KnownModelsTable,
  ModelId,
  ModelLifecycle,
  OpenAIKnownModels,
  OpenCodeGoKnownModels,
} from "./models.js";

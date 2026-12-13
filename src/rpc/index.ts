/**
 * Isomorphic RPC client: Zod v4 protocol schemas, the typed tRPC client factory
 * `createPelenClient`, and adapters turning a tRPC client into Chat Transport, AI Settings,
 * System Telemetry and Eval clients.
 *
 * @remarks Requires the Optional Peers `zod` and `@trpc/client` (plus `@trpc/server` for types).
 * Contains no server or Node-only code.
 *
 * @packageDocumentation
 */

export {
  AiModelOverrideSchema,
  AiSettingsSnapshotSchema,
  ChatAttachmentRefSchema,
  ChatEventSchema,
  ChatRequestSchema,
  ChatSessionSummarySchema,
  CustomPartSchema,
  MediaPartSchema,
  StoredChatMessageSchema,
  SystemSnapshotSchema,
  ThemeIdSchema,
  UiMessagePartSchema,
} from "./schemas.js";
export {
  EvalArtifactSchema,
  EvalCaseDraftSchema,
  EvalCaseExpectedSchema,
  EvalCaseInputSchema,
  EvalCaseResultSchema,
  EvalCaseSchema,
  EvalCaseStatusSchema,
  EvalCompareRunsInputSchema,
  EvalDatasetIdInputSchema,
  EvalDatasetInputSchema,
  EvalDatasetPatchSchema,
  EvalDatasetSchema,
  EvalDeleteCaseInputSchema,
  EvalEventSchema,
  EvalHumanReviewInputSchema,
  EvalHumanReviewSchema,
  EvalHumanVerdictSchema,
  EvalIdSchema,
  EvalImportJsonlInputSchema,
  EvalIngestInputSchema,
  EvalListCasesInputSchema,
  EvalListRunsInputSchema,
  EvalModalitySchema,
  EvalPinBaselineInputSchema,
  EvalRunConfigSchema,
  EvalRunIdInputSchema,
  EvalRunMetricsSchema,
  EvalRunSchema,
  EvalRunStatusSchema,
  EvalScorerIdInputSchema,
  EvalScorerKindSchema,
  EvalScorerPreviewInputSchema,
  EvalScorerResultSchema,
  EvalScorerSpecSchema,
  EvalStartRunInputSchema,
  EvalSubmitReviewInputSchema,
  EvalTargetDescriptorSchema,
  EvalTargetOutputSchema,
  EvalTraceSpanSchema,
  EvalUpdateDatasetInputSchema,
  EvalUpsertCasesInputSchema,
} from "./eval-schemas.js";
export {
  createPelenClient,
  trpcAiSettingsClient,
  trpcChatTransport,
  trpcEvalClient,
  trpcSystemTelemetryClient,
  zodStructuredSchema,
  type CreatePelenClientOptions,
} from "./client.js";
export type {
  AiSettingsTrpcClientLike,
  ChatTrpcClientLike,
  EvalTrpcClientLike,
  inferRouterInputs,
  inferRouterOutputs,
  PelenRouter,
  SystemTelemetryTrpcClientLike,
  TrpcCallOptions,
  ZodStructuredSchema,
} from "./types.js";

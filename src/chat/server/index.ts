/**
 * Fetch-standard chat server handlers, the Chat Engine and Chat Session Stores.
 *
 * {@link createChatHandler} streams Chat Events over SSE from a `@pelen/kit/ai` Router with a
 * bounded Tool Loop, {@link createChatSessionsHandler} lists, loads and deletes Chat Sessions,
 * and {@link createAiSettingsHandler} reads and saves Model Overrides. The transport-neutral
 * {@link createChatEngine} and {@link createAiSettingsService} back the same behavior for tRPC
 * and custom transports. The server handlers take a Fetch `Request` and return a `Response`.
 *
 * @packageDocumentation
 */

export * from "./types.js";
export {
  isToolCustomResult,
  toolCustomResult,
  type ToolCustomResult,
} from "./custom-result.js";
export type { ChatToolLike } from "./agent-adapter.js";
export * from "./error-map.js";
export * from "./sse-response.js";
export {
  defaultRouterStreamAdapter,
  type ChatModelTurn,
  type RouterStreamAdapter,
  type RouterStreamInput,
} from "./router-adapter.js";
export {
  isAbortError,
  runToolLoop,
  type RunToolLoopOptions,
  type ToolLoopResult,
} from "./tool-loop.js";
export * from "./message-mapper.js";
export * from "./sessions-handler.js";
export {
  ChatEngineError,
  createChatEngine,
  type ChatEngine,
  type ChatEngineErrorCode,
  type CreateChatEngineOptions,
} from "./chat-engine.js";
export * from "./handler.js";
export {
  AiSettingsError,
  buildAiSettingsSnapshot,
  createAiSettingsService,
  type AiCapabilitiesService,
  type AiCapabilityLadderStores,
  type AiChatRouting,
  type AiLadderService,
  type AiModelsService,
  type AiSettingsErrorCode,
  type AiSettingsService,
  type AiVoiceService,
  type BuildAiSettingsSnapshotOptions,
  type CreateAiSettingsServiceOptions,
} from "./ai-settings-service.js";
export {
  createAiSettingsCapabilitiesHandler,
  createAiSettingsHandler,
  createAiSettingsLadderHandlers,
  createAiSettingsModelsHandler,
  createAiSettingsVoiceHandler,
  type AiSettingsHandler,
  type AiSettingsLadderHandlers,
  type CreateAiSettingsHandlerOptions,
  type CreateAiSettingsServiceHandlerOptions,
} from "./ai-settings.js";
export {
  memoryDisabledModelStore,
  type AiDisabledModelStore,
} from "./disabled-model-store.js";
export {
  memoryLadderStore,
  type AiLadderStore,
  type AiLadderWriteResult,
  type StoredAiLadder,
} from "./ladder-store.js";
export {
  createUsageService,
  UsageServiceError,
  type CreateUsageServiceOptions,
  type UsageService,
  type UsageServiceErrorCode,
} from "./usage-service.js";
export {
  createUsageHandler,
  type CreateUsageHandlerOptions,
  type UsageHandler,
} from "./usage-handler.js";
export { memorySessionStore, type MemorySessionStoreOptions } from "./stores/memory.js";
export {
  ChatAttachmentCapacityError,
  type ChatAttachmentStore,
  type ChatAttachmentUploadInput,
  type StoredChatAttachment,
} from "./attachment-store.js";
export {
  memoryAttachmentStore,
  type MemoryAttachmentStoreOptions,
} from "./stores/memory-attachments.js";
export type {
  ChatAttachmentLimits,
  ChatAttachmentOptions,
} from "./attachments.js";
export {
  createChatAttachmentsHandler,
  type ChatAttachmentsHandler,
  type CreateChatAttachmentsHandlerOptions,
} from "./attachments-handler.js";
export {
  createChatTranscribeHandler,
  type ChatTranscribeHandler,
  type CreateChatTranscribeHandlerOptions,
} from "./transcribe-handler.js";

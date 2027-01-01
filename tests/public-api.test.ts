import { describe, expect, expectTypeOf, it } from "vitest";
import type {
  ContentPart,
  ModelCapabilities,
  RouteLadder,
  RouterLadderSettings,
  RouterModelSettings,
  RouterStatus,
  RouterTranscriptionSettings,
  SpeechTranscriber,
  TranscriptionConfig,
  TranscriptionModelDefinition,
  TranscriptionRequest,
  TranscriptionResult,
  TranscriptionRoute,
} from "../dist/ai/index.js";
import type {
  AiLadderClient,
  AiLadderRouteStatus,
  AiModelsClient,
  AiVoiceOverride,
  AiVoiceSettingsClient,
  AiVoiceSettingsSnapshot,
  ChatAttachmentRef,
  ChatAudioInput,
  ChatEndpoints,
  ChatTranscriptionResult,
  CreateVoiceSettingsClientOptions,
  DeleteChatAttachmentOptions,
  StoredChatMessage as ClientStoredChatMessage,
  TranscribeChatAudioOptions,
  UploadChatAttachmentOptions,
} from "../dist/chat/index.js";
import type { FileAttachmentStoreOptions } from "../dist/chat/fs/index.js";
import type {
  AiVoiceService,
  ChatAttachmentLimits,
  ChatAttachmentOptions,
  ChatAttachmentStore,
  ChatAttachmentUploadInput,
  ChatAttachmentsHandler,
  ChatTranscribeHandler,
  CreateChatAttachmentsHandlerOptions,
  CreateChatTranscribeHandlerOptions,
  MemoryAttachmentStoreOptions,
  RouterStreamInput,
  StoredChatAttachment,
  StoredChatMessage as ServerStoredChatMessage,
} from "../dist/chat/server/index.js";
import type { ChatVoiceFeatureOptions } from "../dist/server/index.js";
import type { ScriptedTranscriptionSnapshot, TranscriptReplyOptions } from "../dist/testing/index.js";
import type { ChatUploadOptions, ChatUploads, ComposerAttachment } from "../dist/ui/index.js";

describe("public package API", () => {
  it("exports stable entrypoint surfaces", async () => {
    const [
      root,
      ai,
      themes,
      chat,
      chatServer,
      system,
      systemServer,
      evalClient,
      evalServer,
      rpc,
      rpcServer,
      skills,
      testing,
      server,
      media,
    ] = await Promise.all([
      import("../dist/index.js"),
      import("../dist/ai/index.js"),
      import("../dist/themes/index.js"),
      import("../dist/chat/index.js"),
      import("../dist/chat/server/index.js"),
      import("../dist/system/index.js"),
      import("../dist/system/server/index.js"),
      import("../dist/eval/index.js"),
      import("../dist/eval/server/index.js"),
      import("../dist/rpc/index.js"),
      import("../dist/rpc/server/index.js"),
      import("../dist/skills/index.js"),
      import("../dist/testing/index.js"),
      import("../dist/server/index.js"),
      import("../dist/media/index.js"),
    ]);
    for (const mod of [
      root,
      ai,
      themes,
      chat,
      chatServer,
      system,
      systemServer,
      evalClient,
      evalServer,
      rpc,
      rpcServer,
      skills,
      testing,
      server,
      media,
    ]) {
      expect(Object.keys(mod).sort()).toMatchSnapshot();
    }
    expect(Object.keys(root).sort()).toEqual(Object.keys(ai).sort());
    expect(Object.keys(ai)).toEqual(
      expect.arrayContaining([
        "pelen",
        "createRouter",
        "PelenError",
        "ModelNotAllowedError",
        "RoutesExhaustedError",
        "PELEN_VERSION",
        "PELEN_USER_AGENT",
        "readEnv",
        "anthropic",
        "openai",
        "gemini",
        "DEFAULT_GEMINI_BASE_URL",
        "opencodeGo",
        "custom",
        "openaiCompatible",
        "lmstudio",
        "memoryCooldownStore",
        "memoryUsageLedger",
        "DEFAULT_MODEL_PRICING",
        "estimateUsageCostUsd",
        "resolveUsageCostUsd",
        "UnsupportedUsageQueryError",
        "evaluateProviderBudget",
        "parseRateLimitHeaders",
        "defineTool",
        "isDefinedTool",
        "toolMediaResult",
        "isToolMediaResult",
        "defineAgent",
        "parsePromptMarkdown",
        "renderPromptTemplate",
        "maxLengthGuardrail",
        "piiRedactGuardrail",
        "stripThinkTagsGuardrail",
        "toolAllowlistGuardrail",
        "toolOutputCapGuardrail",
        "blockedPatternsGuardrail",
        "runInputGuardrails",
        "runOutputGuardrails",
        "runToolGuardrails",
      ]),
    );
    expect(Object.keys(ai)).not.toContain("normalizeUsageAttribution");
    expect(Object.keys(themes)).toEqual(
      expect.arrayContaining([
        "THEMES",
        "THEME_IDS",
        "PALETTES",
        "SEMANTIC_TOKENS",
        "CHART_TOKENS",
        "SYNTAX_TOKENS",
        "TYPOGRAPHY",
        "initTheme",
        "setTheme",
        "getTheme",
        "subscribeTheme",
        "resolveTheme",
        "themeInlineScript",
        "THEME_INLINE_SCRIPT",
      ]),
    );
    expect(themes.THEME_IDS).toHaveLength(20);
    expect(themes.THEME_IDS).toEqual(
      expect.arrayContaining([
        "gallery",
        "white-cube",
        "atelier",
        "parchment",
        "obsidian",
        "lothendil",
        "lothendil-light",
      ]),
    );
    expect(Object.keys(chat)).toEqual(
      expect.arrayContaining([
        "encodeSSE",
        "createSSEParser",
        "parseChatEvent",
        "reduceChat",
        "initialChatState",
        "sseTransport",
        "scriptedTransport",
        "scriptedReply",
        "streamChat",
        "CHAT_PROTOCOL_HEADER",
        "CHAT_PROTOCOL_VERSION",
        "tokenizeCode",
        "MAX_HIGHLIGHT_CHARS",
        "safeMediaUrl",
        "chatEndpoints",
        "usageEndpoints",
        "isUsageSnapshot",
        "createUsageClient",
        "isChatUsage",
        "isCustomPart",
        "parseCustomPart",
        "MAX_CUSTOM_PART_ID_LEN",
        "MAX_CUSTOM_PART_KIND_LEN",
        "MAX_CUSTOM_PART_BYTES",
        "MAX_CUSTOM_PART_DEPTH",
        "MAX_CUSTOM_PART_NODES",
        "MAX_CUSTOM_PARTS_PER_MESSAGE",
        "normalizeChatSessionTitle",
        "MAX_CHAT_SESSION_TITLE_CHARS",
      ]),
    );
    expect(Object.keys(chatServer)).toEqual(
      expect.arrayContaining([
        "createSSEResponse",
        "createChatEngine",
        "ChatEngineError",
        "createChatHandler",
        "createChatSessionsHandler",
        "createHonoChatRoute",
        "createAiSettingsService",
        "AiSettingsError",
        "createAiSettingsHandler",
        "memorySessionStore",
        "createUsageService",
        "createUsageHandler",
        "UsageServiceError",
        "toChatError",
        "SAFE_CHAT_ERROR_MESSAGES",
        "runToolLoop",
        "defaultRouterStreamAdapter",
        "isToolCustomResult",
        "toolCustomResult",
      ]),
    );
    expect(Object.keys(chatServer)).not.toContain("runToolLoopInternal");
    expect(Object.keys(chatServer)).not.toContain("mapUsageServiceError");
    expect(Object.keys(chatServer)).not.toContain("parseUsageQueryFromUrl");
    expect(Object.keys(system)).toEqual(
      expect.arrayContaining([
        "formatGib",
        "formatBytesPerSec",
        "formatPercent",
        "formatTempC",
        "createTelemetryHistory",
        "fetchSystemSnapshot",
        "sseSystemTelemetryClient",
        "systemEndpoints",
      ]),
    );
    expect(Object.keys(systemServer)).toEqual(
      expect.arrayContaining([
        "createSystemSampler",
        "createSystemHandler",
        "createSystemSSEHandler",
      ]),
    );
    expect(Object.keys(evalClient)).toEqual(
      expect.arrayContaining([
        "safeArtifactUrl",
        "EVAL_PROTOCOL_HEADER",
        "EVAL_PROTOCOL_VERSION",
        "encodeEvalSSE",
        "createEvalSSEParser",
        "isEvalEvent",
        "isEvalArtifact",
        "isEvalTargetToolCall",
        "initialEvalRunStreamState",
        "reduceEvalRun",
        "wilsonInterval95",
        "percentile",
        "computeRunMetrics",
        "computeConcordance",
        "compareRuns",
        "mergeEvalUsage",
        "computeCaseUsage",
        "parseEvalDatasetJsonl",
        "serializeEvalDatasetJsonl",
        "createEvalClient",
        "EvalClientError",
        "evalEndpoints",
      ]),
    );
    expect(Object.keys(evalServer)).toEqual(
      expect.arrayContaining([
        "EvalEngineError",
        "sanitizeEvalError",
        "memoryEvalStore",
        "createFunctionTarget",
        "createHttpTarget",
        "createPassthroughTarget",
        "createRouterPromptTarget",
        "createStructuredTarget",
        "createJsonlIngestionAdapter",
        "createRecordMapperAdapter",
        "DETERMINISTIC_SCORERS",
        "MEDIA_TECHNICAL_SCORERS",
        "validateJsonSchema",
        "createLlmJudgeScorer",
        "createJudgePanelScorer",
        "createDefaultScorerRegistry",
        "createEvalEngine",
        "createEvalSSEHandler",
        "createEvalHandler",
        "createEvalCopilotTools",
        "createEvalCopilotAgent",
        "redactEvalSecrets",
      ]),
    );
    expect(Object.keys(rpc)).toEqual(
      expect.arrayContaining([
        "createPelenClient",
        "trpcChatTransport",
        "trpcAiSettingsClient",
        "trpcSystemTelemetryClient",
        "trpcEvalClient",
        "trpcUsageClient",
        "zodStructuredSchema",
        "ChatRequestSchema",
        "ChatEventSchema",
        "ChatUsageSchema",
        "CustomPartSchema",
        "MediaPartSchema",
        "UiMessagePartSchema",
        "UiMessageSchema",
        "AiSettingsSnapshotSchema",
        "SystemSnapshotSchema",
        "EvalDatasetSchema",
        "EvalRunSchema",
        "EvalEventSchema",
        "ThemeIdSchema",
        "UsageSnapshotQuerySchema",
        "UsageSnapshotTotalsSchema",
        "UsageSnapshotRowSchema",
        "UsageSnapshotCapSchema",
        "UsageSnapshotBudgetSchema",
        "UsageSnapshotSchema",
      ]),
    );
    expect(Object.keys(rpc)).not.toContain("createUsageTrpcRouter");
    expect(Object.keys(rpcServer)).toEqual(
      expect.arrayContaining([
        "createPelenTrpc",
        "createPelenRouter",
        "createChatTrpcRouter",
        "createAiSettingsTrpcRouter",
        "createSystemTrpcRouter",
        "createEvalTrpcRouter",
        "createUsageTrpcRouter",
        "createPelenFetchHandler",
        "createHonoTrpcRoute",
        "zodChatTool",
      ]),
    );
    expect(Object.keys(skills)).toEqual(expect.arrayContaining(["PELEN_SKILLS", "listSkills", "getSkill"]));
    expect(Object.keys(testing).sort()).toEqual([
      "PelenAssertionError",
      "PelenScriptError",
      "TEST_EPOCH_MS",
      "attemptRecorder",
      "chooseOption",
      "chooseSelectValue",
      "collectStream",
      "createTestRouter",
      "expectRoutes",
      "expectSelected",
      "fail",
      "formatTrace",
      "inspectableCooldownStore",
      "isSelectDisabled",
      "listOptions",
      "readChatEvents",
      "recordingEvalStore",
      "recordingUsageLedger",
      "reply",
      "runChatTurn",
      "scriptedJudge",
      "scriptedModel",
      "scriptedProvider",
      "scriptedScorer",
      "scriptedSystemProbe",
      "selectOptions",
      "selectTrigger",
      "selectedValue",
      "sequentialIds",
      "systemSnapshot",
      "testClock",
      "testSessionStore",
      "traceRouter",
    ]);
    expect(Object.keys(server).sort()).toEqual([
      "aiSettingsFeature",
      "chatFeature",
      "chatRoute",
      "createPelenServer",
      "evalFeature",
      "systemFeature",
      "usageFeature",
    ]);
  }, 30_000); // cold parallel import of every dist Entry Point

  it("exports the fallback ladder surfaces from the built package", async () => {
    const [chat, chatServer, rpc] = await Promise.all([
      import("../dist/chat/index.js"),
      import("../dist/chat/server/index.js"),
      import("../dist/rpc/index.js"),
    ]);

    expect(typeof chat.aiSettingsLadderEndpoints).toBe("function");
    expect(chat.aiSettingsLadderEndpoints("/api/ai/settings")).toEqual({
      ladder: "/api/ai/settings/ladder",
      models: "/api/ai/settings/ladder/models",
    });
    expect(typeof chat.aiSettingsModelsEndpoint).toBe("function");
    expect(chat.aiSettingsModelsEndpoint("/api/ai/settings")).toBe("/api/ai/settings/models");

    expect(typeof chatServer.memoryLadderStore).toBe("function");
    expect(typeof chatServer.createAiSettingsLadderHandlers).toBe("function");
    expect(typeof chatServer.memoryDisabledModelStore).toBe("function");
    expect(typeof chatServer.createAiSettingsModelsHandler).toBe("function");

    for (const name of [
      "AiProviderModelSourceSchema",
      "AiProviderModelDiscoveryIssueSchema",
      "AiLadderRouteStatusSchema",
      "AiLadderStateSchema",
      "AiLadderWriteSchema",
      "AiProviderModelsInputSchema",
      "AiProviderModelOptionSchema",
      "AiProviderModelsSchema",
      "AiModelInUseSchema",
      "AiModelSettingsSchema",
      "AiModelEnabledWriteSchema",
    ] as const) {
      expect(rpc[name], `@pelen/kit/rpc must export ${name}`).toBeDefined();
      expect(typeof rpc[name].safeParse, `@pelen/kit/rpc ${name} must be a Zod schema`).toBe("function");
    }
  }, 30_000);

  it("exports the fallback ladder types from the built declarations", () => {
    expectTypeOf<RouteLadder>().toMatchTypeOf<readonly { provider: string; model: string }[]>();
    expectTypeOf<RouteLadder[number]["model"]>().toEqualTypeOf<string>();
    expectTypeOf<RouterLadderSettings["validateLadder"]>().toBeFunction();
    expectTypeOf<RouterLadderSettings["listProviderModels"]>().toBeFunction();
    expectTypeOf<RouterModelSettings["allows"]>().toBeFunction();
    expectTypeOf<RouterModelSettings["listProviderModels"]>().toBeFunction();
    expectTypeOf<AiLadderClient["save"]>().toBeFunction();
    expectTypeOf<AiLadderClient["models"]>().toBeFunction();
    expectTypeOf<AiLadderClient["refreshModels"]>().toBeFunction();
    expectTypeOf<AiModelsClient["list"]>().toBeFunction();
    expectTypeOf<AiModelsClient["refresh"]>().toBeFunction();
    expectTypeOf<AiModelsClient["setEnabled"]>().toBeFunction();
    expectTypeOf<RouterStatus>().toHaveProperty("routes");
    expectTypeOf<AiLadderRouteStatus["state"]>().toEqualTypeOf<"ready" | "cooldown" | "unconfigured">();
  });

  it("exports Host Entry Point surfaces", async () => {
    const [ai, aiFs] = await Promise.all([
      import("../dist/ai/index.js"),
      import("../dist/ai/fs/index.js"),
    ]);
    expect(Object.keys(aiFs).sort()).toEqual([
      "fileCooldownStore",
      "loadPromptDir",
      "loadPromptFile",
      "openCodeAuthFile",
    ]);
    for (const moved of Object.keys(aiFs)) expect(Object.keys(ai)).not.toContain(moved);

    const [evalServer, evalFs] = await Promise.all([
      import("../dist/eval/server/index.js"),
      import("../dist/eval/fs/index.js"),
    ]);
    expect(Object.keys(evalFs).sort()).toEqual(["fileEvalStore"]);
    expect(Object.keys(evalServer)).not.toContain("fileEvalStore");

    const [systemServer, systemNative] = await Promise.all([
      import("../dist/system/server/index.js"),
      import("../dist/system/native/index.js"),
    ]);
    expect(Object.keys(systemNative).sort()).toEqual([
      "createNativeSystemProbe",
      "createNativeSystemSampler",
    ]);
    expect(Object.keys(systemServer)).not.toContain("createNativeSystemProbe");
  }, 30_000);

  it("exports the managed Chat Attachment runtime surfaces", async () => {
    const [chat, chatServer, chatFs] = await Promise.all([
      import("../dist/chat/index.js"),
      import("../dist/chat/server/index.js"),
      import("../dist/chat/fs/index.js"),
    ]);

    expect(Object.keys(chat)).toEqual(
      expect.arrayContaining([
        "uploadChatAttachment",
        "deleteChatAttachment",
        "ChatAttachmentUploadError",
        "DEFAULT_ATTACHMENT_ACCEPT",
        "ALLOWED_ATTACHMENT_MIME_TYPES",
      ]),
    );
    expect(typeof chat.uploadChatAttachment).toBe("function");
    expect(typeof chat.deleteChatAttachment).toBe("function");
    expect(typeof chat.ChatAttachmentUploadError).toBe("function");
    expect(chat.ALLOWED_ATTACHMENT_MIME_TYPES.length).toBeGreaterThan(0);
    expect(chat.DEFAULT_ATTACHMENT_ACCEPT).toBe(chat.ALLOWED_ATTACHMENT_MIME_TYPES.join(","));

    expect(Object.keys(chatServer)).toEqual(
      expect.arrayContaining([
        "memoryAttachmentStore",
        "ChatAttachmentCapacityError",
        "createChatAttachmentsHandler",
      ]),
    );
    expect(typeof chatServer.memoryAttachmentStore).toBe("function");
    expect(typeof chatServer.createChatAttachmentsHandler).toBe("function");
    expect(typeof chatServer.ChatAttachmentCapacityError).toBe("function");
    const capacityError = new chatServer.ChatAttachmentCapacityError("over capacity");
    expect(capacityError).toBeInstanceOf(Error);
    expect(capacityError.code).toBe("capacity_exceeded");

    expect(Object.keys(chatFs).sort()).toMatchSnapshot();
    expect(Object.keys(chatFs).sort()).toEqual(["fileAttachmentStore"]);
    expect(Object.keys(chatServer)).not.toContain("fileAttachmentStore");
  }, 30_000);

  it("exports managed Chat Attachment types from the built declarations", () => {
    expectTypeOf<ChatAttachmentStore["put"]>().toBeFunction();
    expectTypeOf<ChatAttachmentStore["stat"]>().toBeFunction();
    expectTypeOf<ChatAttachmentStore["read"]>().toBeFunction();
    expectTypeOf<ChatAttachmentStore["delete"]>().toBeFunction();

    expectTypeOf<ChatAttachmentUploadInput["name"]>().toEqualTypeOf<string>();
    expectTypeOf<ChatAttachmentUploadInput["mimeType"]>().toEqualTypeOf<string>();
    expectTypeOf<ChatAttachmentUploadInput["bytes"]>().toEqualTypeOf<Uint8Array>();

    expectTypeOf<StoredChatAttachment["id"]>().toEqualTypeOf<string>();
    expectTypeOf<StoredChatAttachment["name"]>().toEqualTypeOf<string>();
    expectTypeOf<StoredChatAttachment["mimeType"]>().toEqualTypeOf<string>();
    expectTypeOf<StoredChatAttachment["size"]>().toEqualTypeOf<number>();
    expectTypeOf<StoredChatAttachment["createdAt"]>().toEqualTypeOf<number>();

    expectTypeOf<ChatAttachmentLimits["maxFileBytes"]>().toEqualTypeOf<number | undefined>();
    expectTypeOf<ChatAttachmentLimits["maxAttachmentsPerMessage"]>().toEqualTypeOf<
      number | undefined
    >();
    expectTypeOf<ChatAttachmentLimits["allowedMimeTypes"]>().toEqualTypeOf<
      readonly string[] | undefined
    >();

    expectTypeOf<ChatAttachmentOptions["principal"]>().toBeFunction();
    expectTypeOf<ChatAttachmentOptions["store"]>().toEqualTypeOf<ChatAttachmentStore | undefined>();
    expectTypeOf<ChatAttachmentOptions["limits"]>().toEqualTypeOf<
      ChatAttachmentLimits | undefined
    >();
    expectTypeOf<ChatAttachmentOptions["basePath"]>().toEqualTypeOf<string | undefined>();

    expectTypeOf<MemoryAttachmentStoreOptions["maxBytes"]>().toEqualTypeOf<number | undefined>();
    expectTypeOf<MemoryAttachmentStoreOptions["maxEntries"]>().toEqualTypeOf<number | undefined>();
    expectTypeOf<MemoryAttachmentStoreOptions["now"]>().toEqualTypeOf<
      (() => number) | undefined
    >();

    expectTypeOf<CreateChatAttachmentsHandlerOptions["authorize"]>().toBeFunction();
    expectTypeOf<CreateChatAttachmentsHandlerOptions["basePath"]>().toEqualTypeOf<
      string | undefined
    >();
    expectTypeOf<CreateChatAttachmentsHandlerOptions["allowedOrigins"]>().toEqualTypeOf<
      readonly string[] | undefined
    >();
    expectTypeOf<ChatAttachmentsHandler>().toEqualTypeOf<
      (request: Request) => Promise<Response>
    >();
    expectTypeOf<RouterStreamInput["attachmentParts"]>().toEqualTypeOf<
      ReadonlyMap<string, ContentPart> | undefined
    >();

    expectTypeOf<FileAttachmentStoreOptions["directory"]>().toEqualTypeOf<string>();
    expectTypeOf<FileAttachmentStoreOptions["now"]>().toEqualTypeOf<(() => number) | undefined>();

    expectTypeOf<UploadChatAttachmentOptions["url"]>().toEqualTypeOf<string | undefined>();
    expectTypeOf<UploadChatAttachmentOptions["apiBase"]>().toEqualTypeOf<string | undefined>();
    expectTypeOf<UploadChatAttachmentOptions["signal"]>().toEqualTypeOf<AbortSignal | undefined>();
    expectTypeOf<DeleteChatAttachmentOptions["signal"]>().toEqualTypeOf<
      AbortSignal | undefined
    >();
    expectTypeOf<ChatEndpoints["attachments"]>().toEqualTypeOf<string>();

    expectTypeOf<ChatUploadOptions["url"]>().toEqualTypeOf<string | undefined>();
    expectTypeOf<ChatUploadOptions["maxFileBytes"]>().toEqualTypeOf<number | undefined>();
    expectTypeOf<NonNullable<ChatUploadOptions["upload"]>>().toBeFunction();
    expectTypeOf<ChatUploads["attachments"]>().toEqualTypeOf<() => ComposerAttachment[]>();
    expectTypeOf<ChatUploads["canSend"]>().toEqualTypeOf<() => boolean>();
    expectTypeOf<ComposerAttachment["ref"]>().toEqualTypeOf<ChatAttachmentRef | undefined>();
    expectTypeOf<ComposerAttachment["progress"]>().toEqualTypeOf<number | undefined>();
    expectTypeOf<ComposerAttachment["error"]>().toEqualTypeOf<string | undefined>();
    expectTypeOf<ComposerAttachment["retryable"]>().toEqualTypeOf<boolean | undefined>();

    expectTypeOf<ModelCapabilities["audioInput"]>().toEqualTypeOf<boolean | undefined>();
    expectTypeOf<ModelCapabilities["videoInput"]>().toEqualTypeOf<boolean | undefined>();
  });

  it("exports identical StoredChatMessage types from chat and chat/server", () => {
    expectTypeOf<ClientStoredChatMessage>().toEqualTypeOf<ServerStoredChatMessage>();
  });

  it("exports speech-to-text transcription runtime and type surfaces", async () => {
    const [ai, chat, chatServer, testing] = await Promise.all([
      import("../dist/ai/index.js"),
      import("../dist/chat/index.js"),
      import("../dist/chat/server/index.js"),
      import("../dist/testing/index.js"),
    ]);

    expect(ai.KNOWN_TRANSCRIPTION_MODELS.openai.length).toBeGreaterThan(0);
    expect(ai.KNOWN_TRANSCRIPTION_MODELS.gemini.length).toBeGreaterThan(0);
    expect("anthropic" in ai.KNOWN_TRANSCRIPTION_MODELS).toBe(false);

    expect(typeof chat.chatTranscribeEndpoint).toBe("function");
    expect(chat.chatTranscribeEndpoint("/api")).toBe("/api/chat/transcribe");
    expect(typeof chat.aiSettingsVoiceEndpoint).toBe("function");
    expect(chat.aiSettingsVoiceEndpoint("/api/ai/settings")).toBe("/api/ai/settings/voice");
    expect(typeof chat.transcribeChatAudio).toBe("function");
    expect(typeof chat.createVoiceSettingsClient).toBe("function");
    expect(typeof chat.ChatTranscribeError).toBe("function");
    expect(chat.ALLOWED_TRANSCRIPTION_MIME_TYPES.length).toBeGreaterThan(0);
    expect(chat.DEFAULT_MAX_TRANSCRIBE_BYTES).toBeGreaterThan(0);

    expect(typeof chatServer.createChatTranscribeHandler).toBe("function");
    expect(typeof chatServer.createAiSettingsVoiceHandler).toBe("function");

    expect(typeof testing.reply.transcript).toBe("function");

    expectTypeOf<SpeechTranscriber["transcribe"]>().toBeFunction();
    expectTypeOf<TranscriptionRequest["mimeType"]>().toEqualTypeOf<string | undefined>();
    expectTypeOf<TranscriptionResult["text"]>().toEqualTypeOf<string>();
    expectTypeOf<TranscriptionModelDefinition["id"]>().toEqualTypeOf<string>();
    expectTypeOf<TranscriptionRoute["provider"]>().toEqualTypeOf<string>();
    expectTypeOf<TranscriptionConfig["routes"]>().toEqualTypeOf<readonly (string | TranscriptionRoute)[] | undefined>();
    expectTypeOf<RouterTranscriptionSettings["status"]>().toBeFunction();
    expectTypeOf<RouterTranscriptionSettings["allows"]>().toBeFunction();
    expectTypeOf<AiVoiceOverride["model"]>().toEqualTypeOf<string>();
    expectTypeOf<AiVoiceSettingsSnapshot["editable"]>().toEqualTypeOf<boolean>();
    expectTypeOf<AiVoiceSettingsClient["save"]>().toBeFunction();
    expectTypeOf<AiVoiceSettingsClient["reset"]>().toBeFunction();
    expectTypeOf<ChatAudioInput>().not.toBeNever();
    expectTypeOf<ChatTranscriptionResult["text"]>().toEqualTypeOf<string>();
    expectTypeOf<TranscribeChatAudioOptions["language"]>().toEqualTypeOf<string | undefined>();
    expectTypeOf<CreateVoiceSettingsClientOptions["url"]>().toEqualTypeOf<string | undefined>();
    expectTypeOf<CreateChatTranscribeHandlerOptions["transcriber"]>().toEqualTypeOf<SpeechTranscriber>();
    expectTypeOf<ChatTranscribeHandler>().toEqualTypeOf<(request: Request) => Promise<Response>>();
    expectTypeOf<AiVoiceService["setOverride"]>().toBeFunction();
    expectTypeOf<ChatVoiceFeatureOptions["maxBytes"]>().toEqualTypeOf<number | undefined>();
    expectTypeOf<TranscriptReplyOptions["language"]>().toEqualTypeOf<string | undefined>();
    expectTypeOf<ScriptedTranscriptionSnapshot["mimeType"]>().toEqualTypeOf<string>();
  }, 30_000);
});

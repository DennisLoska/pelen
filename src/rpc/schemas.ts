import { z } from "zod";
import {
  MAX_ATTACHMENT_DATA_IMAGE_URL_LEN,
  safeAttachmentUrl,
} from "../chat/attachment-url.js";
import {
  safeMediaUrl,
  type AiCatalogModel,
  type AiModelOverride,
  type AiProviderRateLimits,
  type AiProviderStatus,
  type AiProviderUsage,
  type AiQuickPick,
  type AiSettingsSnapshot,
  type ChatAttachmentRef,
  type ChatEvent,
  type ChatRequest,
  type ChatSessionSummary,
  type MediaPart,
} from "../chat/index.js";

export { SystemSnapshotSchema, ThemeIdSchema } from "./schemas-system.js";

const MAX_ID_LEN = 200;
const MAX_URL_LEN = 8_192;
const MAX_SHORT_TEXT_LEN = 500;
const MAX_MESSAGE_LEN = 200_000;
const MAX_ATTACHMENTS = 32;

const boundedId = z.string().min(1).max(MAX_ID_LEN);

const safeMediaUrlSchema = z
  .string()
  .min(1)
  .max(MAX_URL_LEN)
  .refine((value) => safeMediaUrl(value) !== null, {
    message: "Invalid or unsafe media URL.",
  });

export const MediaPartSchema = z.object({
  type: z.literal("media"),
  id: boundedId.optional(),
  kind: z.enum(["image", "video", "audio"]),
  url: safeMediaUrlSchema,
  alt: z.string().max(2_000).optional(),
  title: z.string().max(MAX_SHORT_TEXT_LEN).optional(),
  mimeType: z.string().max(MAX_ID_LEN).optional(),
  poster: safeMediaUrlSchema.optional(),
  width: z.number().finite().nonnegative().optional(),
  height: z.number().finite().nonnegative().optional(),
  durationSec: z.number().finite().nonnegative().optional(),
  meta: z.record(z.string().max(MAX_ID_LEN), z.union([z.string().max(1_000), z.number().finite()])).optional(),
}) satisfies z.ZodType<MediaPart>;

export const ChatAttachmentRefSchema = z
  .object({
    id: boundedId,
    name: z.string().min(1).max(MAX_SHORT_TEXT_LEN),
    mimeType: z.string().min(1).max(MAX_ID_LEN),
    size: z.number().finite().nonnegative(),
    url: z.string().min(1).max(MAX_ATTACHMENT_DATA_IMAGE_URL_LEN).optional(),
  })
  .superRefine((attachment, ctx) => {
    if (
      attachment.url !== undefined &&
      safeAttachmentUrl(attachment.url, attachment.mimeType) === null
    ) {
      ctx.addIssue({
        code: "custom",
        path: ["url"],
        message: "Invalid or unsafe attachment URL.",
      });
    }
  }) satisfies z.ZodType<ChatAttachmentRef>;

export const ChatRequestSchema = z.object({
  sessionId: boundedId.optional(),
  message: z.object({
    content: z.string().max(MAX_MESSAGE_LEN),
    attachments: z.array(ChatAttachmentRefSchema).max(MAX_ATTACHMENTS).optional(),
  }),
  regenerate: z.boolean().optional(),
  clientMessageId: boundedId.optional(),
}) satisfies z.ZodType<ChatRequest>;

const ChatErrorCodeSchema = z.enum([
  "rate_limited",
  "timeout",
  "unavailable",
  "bad_output",
  "bad_request",
  "unauthorized",
  "internal",
]);

const ChatRouteInfoSchema = z.object({
  provider: z.string().min(1).max(MAX_ID_LEN),
  model: z.string().min(1).max(MAX_ID_LEN),
});

const ChatUsageSchema = z.object({
  inputTokens: z.number().finite().nonnegative().optional(),
  outputTokens: z.number().finite().nonnegative().optional(),
  totalTokens: z.number().finite().nonnegative().optional(),
});

export const ChatEventSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("session"),
    sessionId: z.string().max(MAX_ID_LEN),
    messageId: z.string().max(MAX_ID_LEN),
  }),
  z.object({
    type: z.literal("status"),
    phase: z.string().max(MAX_ID_LEN),
    label: z.string().max(MAX_SHORT_TEXT_LEN).optional(),
  }),
  z.object({
    type: z.literal("delta"),
    text: z.string(),
  }),
  z.object({
    type: z.literal("reasoning"),
    text: z.string(),
  }),
  z.object({
    type: z.literal("tool_call"),
    id: z.string().max(MAX_ID_LEN),
    name: z.string().max(MAX_ID_LEN),
    args: z.unknown(),
    activityLabel: z.string().max(MAX_SHORT_TEXT_LEN).optional(),
  }),
  z.object({
    type: z.literal("tool_result"),
    id: z.string().max(MAX_ID_LEN),
    ok: z.boolean(),
    summary: z.string().max(2_000).optional(),
    result: z.unknown().optional(),
  }),
  z.object({
    type: z.literal("media"),
    media: MediaPartSchema,
  }),
  z.object({
    type: z.literal("done"),
    finishReason: z.enum(["stop", "length", "tool_limit"]),
    route: ChatRouteInfoSchema.optional(),
    usage: ChatUsageSchema.optional(),
  }),
  z.object({
    type: z.literal("aborted"),
  }),
  z.object({
    type: z.literal("error"),
    code: ChatErrorCodeSchema,
    message: z.string().max(2_000),
    retryable: z.boolean(),
  }),
]) satisfies z.ZodType<ChatEvent>;

export const ChatSessionSummarySchema = z.object({
  id: boundedId,
  title: z.string().max(MAX_SHORT_TEXT_LEN),
  updatedAt: z.number().finite(),
  messageCount: z.number().int().nonnegative(),
}) satisfies z.ZodType<ChatSessionSummary>;

const StoredToolCallSchema = z.object({
  id: boundedId,
  name: z.string().min(1).max(MAX_ID_LEN),
  args: z.unknown(),
});

export const StoredChatMessageSchema = z.object({
  id: boundedId,
  role: z.enum(["user", "assistant", "tool"]),
  content: z.string().max(MAX_MESSAGE_LEN),
  createdAt: z.number().finite(),
  reasoning: z.string().max(MAX_MESSAGE_LEN).optional(),
  toolCalls: z.array(StoredToolCallSchema).optional(),
  toolCallId: boundedId.optional(),
  toolName: z.string().min(1).max(MAX_ID_LEN).optional(),
  ok: z.boolean().optional(),
  clientMessageId: boundedId.optional(),
  attachments: z.array(ChatAttachmentRefSchema).max(MAX_ATTACHMENTS).optional(),
  media: z.array(MediaPartSchema).optional(),
});

export const AiModelOverrideSchema = z.object({
  provider: z.string().trim().min(1).max(MAX_ID_LEN),
  model: z.string().trim().min(1).max(MAX_ID_LEN),
}) satisfies z.ZodType<AiModelOverride>;

const AiCapabilityTagSchema = z.enum(["vision", "tools", "json"]);

const AiProviderUsageSchema = z.object({
  requests: z.number().finite().nonnegative(),
  inputTokens: z.number().finite().nonnegative(),
  outputTokens: z.number().finite().nonnegative(),
  estimatedCostUsd: z.number().finite().nonnegative(),
  capUsd: z.number().finite().nonnegative().optional(),
  utilization: z.number().finite().nonnegative().optional(),
  exceeded: z.boolean().optional(),
}) satisfies z.ZodType<AiProviderUsage>;

const AiProviderRateLimitsSchema = z.object({
  limitRequests: z.number().finite().optional(),
  remainingRequests: z.number().finite().optional(),
  resetRequests: z.string().max(MAX_ID_LEN).optional(),
  limitTokens: z.number().finite().optional(),
  remainingTokens: z.number().finite().optional(),
  resetTokens: z.string().max(MAX_ID_LEN).optional(),
  resetAt: z.string().max(MAX_ID_LEN).optional(),
  remainingCredits: z.number().finite().optional(),
  balanceUsd: z.number().finite().optional(),
  updatedAt: z.string().max(MAX_ID_LEN).optional(),
}) satisfies z.ZodType<AiProviderRateLimits>;

const AiProviderStatusSchema = z.object({
  id: boundedId,
  label: z.string().max(MAX_SHORT_TEXT_LEN).optional(),
  state: z.enum(["ready", "cooldown", "unconfigured"]),
  cooldownUntil: z.string().max(MAX_ID_LEN).optional(),
  ladderIndex: z.number().int().nonnegative().optional(),
  usage: AiProviderUsageSchema.optional(),
  rateLimits: AiProviderRateLimitsSchema.optional(),
}) satisfies z.ZodType<AiProviderStatus>;

const AiCatalogModelSchema = z.object({
  provider: boundedId,
  model: boundedId,
  label: z.string().max(MAX_SHORT_TEXT_LEN).optional(),
  capabilities: z.array(AiCapabilityTagSchema),
}) satisfies z.ZodType<AiCatalogModel>;

const AiQuickPickSchema = z.object({
  id: boundedId,
  label: z.string().min(1).max(MAX_SHORT_TEXT_LEN),
  description: z.string().max(MAX_SHORT_TEXT_LEN).optional(),
  provider: boundedId,
  model: boundedId,
  capabilities: z.array(AiCapabilityTagSchema).optional(),
}) satisfies z.ZodType<AiQuickPick>;

export const AiSettingsSnapshotSchema = z.object({
  source: z.enum(["override", "defaults"]),
  effective: AiModelOverrideSchema.nullable(),
  effectiveStatus: z
    .object({
      state: z.enum(["ready", "cooldown", "unconfigured"]),
      cooldownUntil: z.string().max(MAX_ID_LEN).optional(),
    })
    .optional(),
  override: AiModelOverrideSchema.nullable(),
  ladder: z.array(boundedId),
  providers: z.array(AiProviderStatusSchema),
  catalog: z.array(AiCatalogModelSchema),
  quickPicks: z.array(AiQuickPickSchema),
  updatedAt: z.string().max(MAX_ID_LEN),
}) satisfies z.ZodType<AiSettingsSnapshot>;

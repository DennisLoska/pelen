import {
  isCustomPart,
  MAX_CUSTOM_PART_BYTES,
  MAX_CUSTOM_PART_DEPTH,
  MAX_CUSTOM_PART_ID_LEN,
  MAX_CUSTOM_PART_KIND_LEN,
  MAX_CUSTOM_PART_NODES,
  MAX_CUSTOM_PARTS_PER_MESSAGE,
  parseCustomPart,
  type ChatJsonValue,
  type CustomChatEvent,
  type CustomPart,
} from "./custom-part.js";
import { isRecord } from "./http-internal.js";
import { safeMediaUrl } from "./media-url.js";

export {
  isCustomPart,
  MAX_CUSTOM_PART_BYTES,
  MAX_CUSTOM_PART_DEPTH,
  MAX_CUSTOM_PART_ID_LEN,
  MAX_CUSTOM_PART_KIND_LEN,
  MAX_CUSTOM_PART_NODES,
  MAX_CUSTOM_PARTS_PER_MESSAGE,
  parseCustomPart,
  type ChatJsonValue,
  type CustomChatEvent,
  type CustomPart,
};

/**
 * Version number of the Chat Protocol spoken by this build.
 *
 * @remarks
 * Clients send it in the {@link CHAT_PROTOCOL_HEADER} request header and the server echoes it
 * on the response; `sseTransport` rejects a response whose header does not match with a
 * `bad_output` `error` Chat Event.
 */
export const CHAT_PROTOCOL_VERSION = 1 as const;
/**
 * Name of the HTTP header (`x-pelen-chat`) that carries {@link CHAT_PROTOCOL_VERSION} on chat requests and responses.
 */
export const CHAT_PROTOCOL_HEADER = "x-pelen-chat";

/**
 * Stable, client-safe error category carried by an `error` Chat Event.
 *
 * @remarks
 * Codes travel inside the stream and are never thrown. `rate_limited`, `timeout` and
 * `unavailable` are usually retryable; `bad_request` and `unauthorized` usually are not. Check
 * the event's `retryable` flag rather than inferring it from the code.
 */
export type ChatErrorCode =
  | "rate_limited"
  | "timeout"
  | "unavailable"
  | "bad_output"
  | "bad_request"
  | "unauthorized"
  | "internal";

/**
 * Every {@link ChatErrorCode} value, in declaration order, for runtime validation.
 */
export const CHAT_ERROR_CODES: readonly ChatErrorCode[] = [
  "rate_limited",
  "timeout",
  "unavailable",
  "bad_output",
  "bad_request",
  "unauthorized",
  "internal",
];

/** Token counts and estimated cost reported for one assistant turn or session aggregate. */
export interface ChatUsage {
  /** Prompt tokens consumed, including cached input tokens, when reported. */
  inputTokens?: number;
  /** Completion tokens generated, when reported. */
  outputTokens?: number;
  /** Total tokens (`inputTokens + outputTokens`), when reported. */
  totalTokens?: number;
  /** Cached subset of `inputTokens`, when the provider reports it. */
  cachedInputTokens?: number;
  /** Input tokens written into a provider Prompt Cache, when the provider reports it. */
  cacheWriteInputTokens?: number;
  /** Estimated spend in US dollars based on configured rates, when known. */
  estimatedCostUsd?: number;
  /** Whether at least one contributing model call lacked pricing coverage. */
  costIncomplete?: boolean;
}

/** Provider and model of the Route that answered an assistant turn. */
export interface ChatRouteInfo {
  /** Provider ID of the Route, for example `"anthropic"`. */
  provider: string;
  /** Model ID used on that provider. */
  model: string;
}

/**
 * Reason an assistant turn finished normally.
 *
 * @remarks
 * `"stop"`: the model ended its answer. `"length"`: the output token limit cut the answer.
 * `"tool_limit"`: the server's Tool Loop reached its step limit.
 */
export type ChatFinishReason = "stop" | "length" | "tool_limit";

/**
 * One typed Chat Event streamed from the chat server to the client over the Chat Protocol.
 *
 * @remarks
 * Each event travels as the JSON `data` of one SSE frame. After `session`, the host's
 * `onTurnStart` hook can emit `custom` events. If it throws, `error` follows `session`
 * and any such events, before the first `status` can be sent. Otherwise the turn can
 * proceed to `status` and the Tool Loop, which can interleave `reasoning`, `delta`,
 * `tool_call`, `tool_result`, `media`, `custom` and further `status` events.
 *
 * An input Guardrail block, early cancellation or failure to persist the user message
 * before `session` produces only `error` or `aborted`. Requests the handler refuses before streaming
 * (an invalid, too-large or too-long request, failed authorization, an unknown or busy session,
 * or a throwing input Guardrail, `store.load`/`store.create`, or `system`, `tools` or `route`
 * callback) get a non-2xx JSON response with no Chat Events; `sseTransport` reports that
 * response as a single `error` event.
 *
 * A complete stream ends with one terminal event, `done`, `aborted` or `error`. A
 * disconnect can prevent delivery of that event. The default error mapper hides
 * raw provider errors. Supply only client-safe messages in custom mappers and
 * Guardrail reasons. Validate incoming JSON with {@link isChatEvent}.
 */
export type ChatEvent =
  | {
      type: "session";
      /** Chat Session ID; a new ID when the request had none. */
      sessionId: string;
      /** ID of the assistant message this turn streams into. */
      messageId: string;
    }
  | {
      type: "status";
      /** Machine-readable phase of the turn, for example `"thinking"` or `"tool"`. */
      phase: string;
      /** Human-readable status for the Activity Indicator; falls back to `phase` when absent. */
      label?: string;
    }
  | {
      type: "delta";
      /** Next chunk of assistant answer text, appended to the current text part. */
      text: string;
    }
  | {
      type: "reasoning";
      /** Next chunk of model reasoning text, appended to the current reasoning part. */
      text: string;
    }
  | {
      type: "tool_call";
      /** Tool call ID that the matching `tool_result` event repeats. */
      id: string;
      /** Name of the tool being invoked. */
      name: string;
      /** Model arguments before tool Guardrails run, possibly raw text if JSON parsing failed. */
      args: unknown;
      /** Human-readable label shown in the Activity Indicator while the tool runs. */
      activityLabel?: string;
    }
  | {
      type: "tool_result";
      /** ID of the `tool_call` event this result completes. */
      id: string;
      /** Whether the tool succeeded. */
      ok: boolean;
      /** Short human-readable outcome of the tool call. */
      summary?: string;
      /** Client-safe JSON result of the tool, when the server chooses to expose it. */
      result?: unknown;
    }
  | {
      type: "media";
      /** Validated Media Part to append to the assistant message. */
      media: MediaPart;
    }
  | CustomChatEvent
  | {
      type: "done";
      /** Reason the turn finished. */
      finishReason: ChatFinishReason;
      /** Route that produced the answer, when known. */
      route?: ChatRouteInfo;
      /** Token usage of the turn, when the provider reported it. */
      usage?: ChatUsage;
    }
  | { type: "aborted" }
  | {
      type: "error";
      /** Client-safe error category. */
      code: ChatErrorCode;
      /** Sanitized human-readable message, safe to show to end users. */
      message: string;
      /** Whether resending the same request may succeed. */
      retryable: boolean;
    };

/**
 * Reference to a file attached to a chat message.
 *
 * @remarks
 * Managed attachments uploaded via `uploadChatAttachment` carry a server-issued managed ID
 * (`att_<32 hex>`) and canonical download `url`. Legacy client-supplied metadata-only references
 * remain accepted when no attachment store is configured.
 */
export interface ChatAttachmentRef {
  /** Server-issued managed ID (`att_<32 hex>`) for uploaded attachments, or a legacy client-assigned ID. */
  id: string;
  /** Original file name shown in the UI. */
  name: string;
  /** MIME type of the file, for example `"image/png"`. */
  mimeType: string;
  /** File size in bytes. */
  size: number;
  /** Canonical managed attachment download URL or uploaded file URL; the server rejects URLs that fail its safe-URL check. */
  url?: string;
}

/**
 * Body of one chat request that a Chat Transport sends to the chat server.
 *
 * @remarks
 * Sent as JSON in a `POST` to the Chat Handler; the response is a Chat Protocol SSE stream of
 * {@link ChatEvent} values.
 */
export interface ChatRequest {
  /** Chat Session to continue; omit to start a new Chat Session. */
  sessionId?: string;
  /** User message to send. */
  message: {
    /** Message text. */
    content: string;
    /** Files attached to the message. */
    attachments?: ChatAttachmentRef[];
  };
  /** Whether to regenerate the answer to the latest user message instead of appending `message`. */
  regenerate?: boolean;
  /**
   * Client-side ID of the user message, used to deduplicate resends and to detect superseded
   * regenerations.
   */
  clientMessageId?: string;
}

/**
 * Function that sends a {@link ChatRequest} and yields the resulting Chat Events.
 *
 * @remarks
 * A Chat Transport should end with one terminal event (`done`, `aborted` or `error`) and yield
 * `aborted` when `signal` aborts. Built-in transports are `sseTransport` (HTTP) and
 * `scriptedTransport` (deterministic, server-free).
 */
export type ChatTransport = (req: ChatRequest, signal: AbortSignal) => AsyncIterable<ChatEvent>;

/** List entry describing one stored Chat Session. */
export interface ChatSessionSummary {
  /** Chat Session ID. */
  id: string;
  /** Display title of the Chat Session. */
  title: string;
  /** Last update time in epoch milliseconds. */
  updatedAt: number;
  /** Number of stored messages in the Chat Session. */
  messageCount: number;
  /** Aggregated token usage and estimated cost across completed assistant turns, when recorded. */
  usage?: ChatUsage;
}

/** Message part holding answer or user text. */
export interface TextPart {
  /** Part discriminant. */
  type: "text";
  /** Text content, possibly Markdown. */
  text: string;
}

/** Message part holding model reasoning text. */
export interface ReasoningPart {
  /** Part discriminant. */
  type: "reasoning";
  /** Reasoning text streamed by the model. */
  text: string;
}

/** Message part tracking one tool call and its result. */
export interface ToolPart {
  /** Part discriminant. */
  type: "tool";
  /** Tool call ID from the `tool_call` Chat Event. */
  id: string;
  /** Name of the invoked tool. */
  name: string;
  /** Arguments from `tool_call`, before any tool Guardrail transformation. */
  args: unknown;
  /** Human-readable label shown in the Activity Indicator while the tool runs. */
  activityLabel?: string;
  /** Lifecycle state; running tools become `"failed"` when the turn ends without a result. */
  status: "running" | "done" | "failed";
  /** Short human-readable outcome of the tool call. */
  summary?: string;
  /** Client-safe JSON result of the tool. */
  result?: unknown;
}

/** Kind of media a Media Part renders. */
export type MediaKind = "image" | "video" | "audio";

/**
 * Media Part: a validated image, video or audio item shown inline in a chat message.
 *
 * @remarks
 * {@link isChatEvent} rejects a `media` Chat Event whose `url` or `poster` fails `safeMediaUrl`
 * with its default options (HTTP(S), root-relative and blob URLs only). This check
 * does not restrict the host or verify the media content.
 */
export interface MediaPart {
  /** Part discriminant. */
  type: "media";
  /** Optional stable ID of the media item. */
  id?: string;
  /** Media kind that selects the renderer. */
  kind: MediaKind;
  /** Media URL. */
  url: string;
  /** Alternative text for images. */
  alt?: string;
  /** Caption or title. */
  title?: string;
  /** MIME type, for example `"video/mp4"`. */
  mimeType?: string;
  /** Poster image URL for videos. */
  poster?: string;
  /** Intrinsic width in pixels. */
  width?: number;
  /** Intrinsic height in pixels. */
  height?: number;
  /** Duration in seconds for video and audio. */
  durationSec?: number;
  /** Extra display metadata as string or finite number values. */
  meta?: Record<string, string | number>;
}

/**
 * Discriminated union of renderable content parts inside a {@link UiMessage}.
 *
 * Includes built-in text, reasoning, tool, and media parts alongside
 * application-defined {@link CustomPart} (`type: "custom"`) display parts.
 */
export type UiMessagePart = TextPart | ReasoningPart | ToolPart | MediaPart | CustomPart;

/** Chat message as rendered by chat UIs and stored in chat state. */
export interface UiMessage {
  /** Message ID; assistant messages use the `messageId` from the `session` Chat Event. */
  id: string;
  /** Author of the message. */
  role: "user" | "assistant";
  /** Ordered content parts. */
  parts: UiMessagePart[];
  /** Files attached to a user message. */
  attachments?: ChatAttachmentRef[];
  /** Lifecycle state of the message. */
  status: "streaming" | "done" | "aborted" | "error";
  /** Error that ended the message, when `status` is `"error"`. */
  error?: {
    /** Client-safe error category. */
    code: ChatErrorCode;
    /** Sanitized human-readable message. */
    message: string;
    /** Whether resending may succeed. */
    retryable: boolean;
  };
  /** Creation time in epoch milliseconds. */
  createdAt: number;
  /** Token usage and estimated cost for a completed assistant message, when reported. */
  usage?: ChatUsage;
  /** Provider and Model Route that answered the assistant message, when known. */
  route?: ChatRouteInfo;
}

/** Capability tag shown next to a model in AI Settings UIs. */
export type AiCapabilityTag = "vision" | "tools" | "json";

/** Model Override: an explicit provider and model pair that pins chat routing. */
export interface AiModelOverride {
  /** Provider ID. */
  provider: string;
  /** Model ID on that provider. */
  model: string;
}

/** Quick Pick: a curated one-click provider and model preset for AI Settings UIs. */
export interface AiQuickPick {
  /** Stable preset ID. */
  id: string;
  /** Human-readable preset name. */
  label: string;
  /** Short description shown under the label. */
  description?: string;
  /** Provider ID the preset selects. */
  provider: string;
  /** Model ID the preset selects. */
  model: string;
  /** Capability tags shown with the preset. */
  capabilities?: AiCapabilityTag[];
}

/** Allowlisted model that the user may select in AI settings. */
export interface AiCatalogModel {
  /** Provider ID. */
  provider: string;
  /** Model ID on that provider. */
  model: string;
  /** Human-readable model name. */
  label?: string;
  /** Capability tags derived from the model's capabilities. */
  capabilities: AiCapabilityTag[];
}

/** Usage Ledger totals and Budget Policy state for one provider. */
export interface AiProviderUsage {
  /** Number of recorded requests. */
  requests: number;
  /** Recorded input tokens. */
  inputTokens: number;
  /** Recorded output tokens. */
  outputTokens: number;
  /** Estimated spend in US dollars. */
  estimatedCostUsd: number;
  /** Applicable spend cap in US dollars (provider cap, else total cap), when a Budget Policy sets one. */
  capUsd?: number;
  /**
   * Provider spend divided by the provider cap, or total spend across providers divided by the
   * total cap (`1` means the cap is reached).
   */
  utilization?: number;
  /** Whether spend reached the provider cap or the total cap. */
  exceeded?: boolean;
}

/** Provider Rate Limits parsed from the provider's latest response headers. */
export interface AiProviderRateLimits {
  /** Request limit of the current window. */
  limitRequests?: number;
  /** Requests left in the current window. */
  remainingRequests?: number;
  /** Raw request-window reset value from the provider header. */
  resetRequests?: string;
  /** Token limit of the current window. */
  limitTokens?: number;
  /** Tokens left in the current window. */
  remainingTokens?: number;
  /** Raw token-window reset value from the provider header. */
  resetTokens?: string;
  /** ISO 8601 timestamp of the most relevant reset (the exhausted window first). */
  resetAt?: string;
  /** Remaining provider credits. */
  remainingCredits?: number;
  /** Remaining account balance in US dollars. */
  balanceUsd?: number;
  /** ISO 8601 timestamp when these limits were captured. */
  updatedAt?: string;
}

/** Availability and telemetry of one configured provider. */
export interface AiProviderStatus {
  /** Provider ID. */
  id: string;
  /** Human-readable provider name. */
  label?: string;
  /** `"ready"`, in a Cooldown, or missing credentials. */
  state: "ready" | "cooldown" | "unconfigured";
  /** ISO 8601 end of the active Cooldown, when `state` is `"cooldown"`. */
  cooldownUntil?: string;
  /** Position of the provider in the Ladder, when it is on the Ladder. */
  ladderIndex?: number;
  /** Usage Ledger totals and budget state. */
  usage?: AiProviderUsage;
  /** Latest Provider Rate Limits. */
  rateLimits?: AiProviderRateLimits;
}

/** Availability of one step on the active Route Ladder. */
export interface AiLadderRouteStatus extends AiModelOverride {
  /** `"ready"`, in a Cooldown, or missing credentials. */
  state: AiProviderStatus["state"];
  /** ISO 8601 end of the active Cooldown, when `state` is `"cooldown"`. */
  cooldownUntil?: string;
  /** Whether a local server has this step's model loaded in memory; absent when not reported. */
  loaded?: boolean;
}

/**
 * Origin of an {@link AiProviderModelOption} shown in Ladder editing UIs.
 *
 * @remarks
 * `"live"`: fetched from live provider discovery. `"stale"`: served from a cached discovery result
 * after a refresh failed. `"catalog"`: taken from the deployment Catalog. `"saved"`: preserved from
 * the principal's saved Route Ladder even when discovery did not return it.
 */
export type AiProviderModelSource = "live" | "stale" | "catalog" | "saved";

/**
 * Non-fatal discovery issue encountered while loading Eligible Models for a provider.
 *
 * @remarks
 * `"unconfigured"`: the provider has no credentials. `"unsupported"`: the provider does not expose
 * live model listing. `"unauthorized"`, `"rate_limited"`, `"timeout"` and `"unavailable"`:
 * sanitized transport or upstream errors from the discovery request.
 */
export type AiProviderModelDiscoveryIssue =
  | "unconfigured"
  | "unsupported"
  | "unauthorized"
  | "rate_limited"
  | "timeout"
  | "unavailable";

/**
 * Editable Route Ladder state included in an {@link AiSettingsSnapshot} when Ladder editing is enabled.
 */
export interface AiLadderState {
  /** Opaque revision token passed back as `expectedRevision` for optimistic concurrency control. */
  revision: string;
  /** Deployment-configured Route Ladder used when no Ladder Override is active. */
  deployment: readonly AiModelOverride[];
  /** Saved principal Ladder Override, or `null` when routing uses the deployment Ladder. */
  saved: readonly AiModelOverride[] | null;
  /** Whether the saved Ladder Override is no longer valid against the current deployment policy. */
  invalid: boolean;
}

/**
 * Request payload for saving or clearing a principal Ladder Override.
 */
export interface AiLadderWrite {
  /** Revision token from the last {@link AiLadderState} read, used to reject stale writes. */
  expectedRevision: string;
  /** Ordered Route Ladder to save, or `null` to reset back to the deployment Ladder. */
  routes: readonly AiModelOverride[] | null;
}

/**
 * Eligible Model entry returned by provider model discovery for Ladder editing UIs.
 */
export interface AiProviderModelOption extends AiCatalogModel {
  /** Origin of this model entry. */
  source: AiProviderModelSource;
}

/**
 * Eligible Model list and discovery metadata for a single configured provider.
 */
export interface AiProviderModels {
  /** Provider ID the model list belongs to. */
  provider: string;
  /** Eligible Models available for selection on this provider. */
  models: readonly AiProviderModelOption[];
  /** Discovery issues encountered while building `models`, empty when live discovery succeeded. */
  issues: readonly AiProviderModelDiscoveryIssue[];
  /** ISO 8601 timestamp of the latest discovery attempt, or `null` when never checked. */
  checkedAt: string | null;
}

/**
 * Client for editing the Route Ladder and querying Eligible Models per provider.
 */
export interface AiLadderClient {
  /** Saves or clears the Ladder Override and resolves to the updated {@link AiSettingsSnapshot}. */
  save(input: AiLadderWrite, signal?: AbortSignal): Promise<AiSettingsSnapshot>;
  /** Loads Eligible Models for `provider`; `signal` cancels the request. */
  models(provider: string, signal?: AbortSignal): Promise<AiProviderModels>;
  /** Refreshes live model discovery for `provider` and resolves to the updated {@link AiProviderModels}. */
  refreshModels(provider: string, signal?: AbortSignal): Promise<AiProviderModels>;
}

/** Chat Route that cannot currently be disabled because active settings reference it. */
export interface AiModelInUse extends AiModelOverride {
  /** Active routing setting that references this Route. */
  usedBy: "override" | "ladder";
}

/** Model discovery and Disabled Model state included in an {@link AiSettingsSnapshot}. */
export interface AiModelSettings {
  /** Whether the server persists changes to Disabled Models. */
  editable: boolean;
  /** Disabled Models of the principal. */
  disabled: readonly AiModelOverride[];
  /**
   * Chat Routes in use. A Route used by the Model Override and the Route Ladder appears twice.
   * Steps of other active Capability Ladders are not repeated here; disabling one is rejected as well.
   */
  inUse: readonly AiModelInUse[];
}

/** Payload for enabling or disabling one provider model. */
export interface AiModelEnabledWrite {
  /** Provider ID. */
  provider: string;
  /** Model ID on that provider. */
  model: string;
  /** Whether the model can be selected. */
  enabled: boolean;
}

/** Client for discovering Eligible Models across providers and changing Disabled Models. */
export interface AiModelsClient {
  /** Lists Eligible Models for `provider`; `signal` cancels the request. */
  list(provider: string, signal?: AbortSignal): Promise<AiProviderModels>;
  /** Refreshes live discovery for `provider` and resolves to the updated {@link AiProviderModels}. */
  refresh(provider: string, signal?: AbortSignal): Promise<AiProviderModels>;
  /** Enables or disables one model and resolves to the updated {@link AiSettingsSnapshot}. */
  setEnabled(input: AiModelEnabledWrite, signal?: AbortSignal): Promise<AiSettingsSnapshot>;
}

/** Kind of AI work with its own models and its own Capability Ladder in AI settings. */
export type AiCapability = "chat" | "embedding" | "image" | "transcription";

/**
 * AI Capability whose saved ladder is edited through {@link AiCapabilitiesClient}. Chat keeps its own
 * {@link AiLadderClient}.
 */
export type AiLadderCapability = Exclude<AiCapability, "chat">;

/** Availability of one provider for an AI Capability in {@link AiCapabilityState}. */
export interface AiCapabilityProviderStatus
  extends Pick<AiProviderStatus, "id" | "label" | "state" | "cooldownUntil"> {
  /** Provider kind (for example `"openai"` or `"openai-compatible"`), when reported. */
  kind?: string;
  /** Default model of the provider for the capability, when known. */
  defaultModel?: string;
  /**
   * Whether a local provider has its active capability model (or any model for this capability)
   * loaded in memory; absent when the provider does not report load state.
   */
  loaded?: boolean;
}

/** Selectable model of an AI Capability in {@link AiCapabilityState}. */
export interface AiCapabilityModel extends AiCatalogModel {
  /** Concise description of quality, speed or cost trade-offs. */
  description?: string;
  /** Whether this is the provider's default model for the capability. */
  default?: boolean;
  /** Origin of the entry, when reported. */
  source?: AiProviderModelSource;
  /** Whether a local server has the model in memory; absent when the server does not report it. */
  loaded?: boolean;
  /** Native vector length, when known (`"embedding"` only). */
  dimensions?: number;
  /** Embedding Space of the model's vectors (`"embedding"` only). Changing it requires re-indexing. */
  space?: string;
}

/**
 * Settings state of one AI Capability, in the same shape for every capability.
 *
 * @remarks Never contains credentials. Read it with `capabilityState()`.
 */
export interface AiCapabilityState {
  /**
   * Whether a single model can be picked: by a Model Override for chat, a Voice Override for
   * transcription, or the first ladder step for embedding and image. The ladder is editable whenever
   * `ladder` is present.
   */
  editable: boolean;
  /** Route that currently serves the capability, or `null` when none is ready or known. */
  effective: AiModelOverride | null;
  /** Availability of the effective route, or of the pinned route when it is unavailable. */
  effectiveStatus?: Pick<AiProviderStatus, "state" | "cooldownUntil">;
  /** Active Model Override or Voice Override; always `null` for embedding and image. */
  override: AiModelOverride | null;
  /** Providers that can serve the capability. */
  providers: AiCapabilityProviderStatus[];
  /** Models the user may select for the capability. */
  catalog: AiCapabilityModel[];
  /** Steps of the active Capability Ladder in fallback order; empty when the saved ladder cannot be read. */
  routes: AiLadderRouteStatus[];
  /** Saved and deployment ladder; absent when it cannot be edited or its store cannot be read. */
  ladder?: AiLadderState;
}

/** Payload for saving or clearing the Ladder Override of one AI Capability. */
export interface AiCapabilityLadderWrite extends AiLadderWrite {
  /** AI Capability the ladder belongs to. */
  capability: AiLadderCapability;
}

/** Selectable model returned by model discovery for one AI Capability. */
export interface AiCapabilityModelOption extends AiCapabilityModel {
  /** Origin of this model entry. */
  source: AiProviderModelSource;
}

/** Models of one provider for one AI Capability, with discovery metadata. */
export interface AiCapabilityModels extends AiProviderModels {
  /** AI Capability the models serve. */
  capability: AiLadderCapability;
  /** Models available for the capability on this provider. */
  models: readonly AiCapabilityModelOption[];
}

/** Client for editing the Capability Ladders of embedding, image and transcription. */
export interface AiCapabilitiesClient {
  /** Saves or clears one Capability Ladder and resolves to the updated {@link AiSettingsSnapshot}. */
  save(input: AiCapabilityLadderWrite, signal?: AbortSignal): Promise<AiSettingsSnapshot>;
  /** Lists the models of `provider` for `capability`; `signal` cancels the request. */
  models(capability: AiLadderCapability, provider: string, signal?: AbortSignal): Promise<AiCapabilityModels>;
  /** Refreshes live discovery and resolves to the updated {@link AiCapabilityModels}. */
  refreshModels(
    capability: AiLadderCapability,
    provider: string,
    signal?: AbortSignal,
  ): Promise<AiCapabilityModels>;
}

/** Explicit provider and speech-to-text model override persisted for server-side voice transcription. */
export interface AiVoiceOverride {
  /** Registered STT-capable provider ID. */
  provider: string;
  /** Speech-to-text model ID on that provider. */
  model: string;
}

/** Sanitized availability of one speech-to-text capable provider in {@link AiVoiceSettingsSnapshot}. */
export interface AiVoiceProviderStatus {
  /** Registered provider ID. */
  id: string;
  /** Provider kind (for example `"openai"`, `"gemini"`, `"openai-compatible"`, or `"custom"`). */
  kind: string;
  /** Whether credentials are configured for this provider (`true` or `false` only; never secrets). */
  configured: boolean;
  /** `"ready"`, in a Cooldown, or missing credentials. */
  state: "ready" | "cooldown" | "unconfigured";
  /** ISO 8601 end of the active Cooldown, when `state` is `"cooldown"`. */
  cooldownUntil?: string;
  /** Default transcription model for this provider. */
  defaultModel: string;
}

/** Speech-to-text model entry exposed in {@link AiVoiceSettingsSnapshot}. */
export interface AiVoiceCatalogModel {
  /** Provider ID that serves this transcription model. */
  provider: string;
  /** Speech-to-text model ID. */
  model: string;
  /** Human-readable display label. */
  label: string;
  /** Optional concise description of trade-offs or capabilities. */
  description?: string;
  /** Whether this is the provider's default transcription model. */
  default?: boolean;
}

/**
 * Sanitized speech-to-text provider availability, catalog, and override state embedded on
 * {@link AiSettingsSnapshot.voiceSettings}.
 *
 * @remarks
 * Built on the server from the Router's transcription status. Never contains API keys
 * (`configured: true | false` only). Providers without STT support (such as Anthropic) are excluded.
 */
export interface AiVoiceSettingsSnapshot {
  /** Whether server-side transcription uses a persisted voice override or the default STT ladder. */
  source: "override" | "defaults";
  /** Whether the server persists voice override writes (`PUT`/`DELETE .../voice`). */
  editable: boolean;
  /** Effective transcription route currently ready to serve audio, or `null` when none is ready. */
  effective: AiVoiceOverride | null;
  /** Availability of the effective route, or the pinned override route when unavailable. */
  effectiveStatus?: Pick<AiProviderStatus, "state" | "cooldownUntil">;
  /** Active persisted voice override, or `null` when using the default transcription ladder. */
  override: AiVoiceOverride | null;
  /** STT-capable registered providers and their sanitized availability state. */
  providers: AiVoiceProviderStatus[];
  /** Curated and configured transcription models across STT-capable providers. */
  catalog: AiVoiceCatalogModel[];
  /** Active transcription fallback ladder in priority order: the valid saved ladder, else the deployment ladder. */
  routes: AiVoiceOverride[];
  /** Availability of every step in `routes`, when the server exposes transcription ladder editing. */
  ladderRoutes?: AiLadderRouteStatus[];
  /** Optional ladder state when the server exposes transcription ladder editing. */
  ladderSettings?: AiLadderState;
}

/** Client for saving and resetting the persisted server-side voice transcription override. */
export interface AiVoiceSettingsClient {
  /** Saves a voice transcription override and resolves to the updated {@link AiSettingsSnapshot}. */
  save(override: AiVoiceOverride, signal?: AbortSignal): Promise<AiSettingsSnapshot>;
  /** Clears the voice transcription override back to defaults and resolves to the updated {@link AiSettingsSnapshot}. */
  reset(signal?: AbortSignal): Promise<AiSettingsSnapshot>;
}

/** Normalized transcript payload returned by `POST {basePath}/chat/transcribe`. */
export interface ChatTranscriptionResult {
  /** Transcribed plain text. */
  text: string;
  /** Provider and model route that produced the transcript. */
  route: ChatRouteInfo;
  /** Detected or reported language code, when supplied by the server. */
  language?: string;
  /** Audio duration in seconds, when reported by the server. */
  durationSec?: number;
}

/**
 * AI Settings Snapshot: the serializable state that AI Settings UIs render.
 *
 * @remarks
 * Built on the server from the Router status and catalog; it never contains credentials. When the
 * server enables Ladder editing, `ladderSettings` exposes the deployment and saved Route Ladder
 * state.
 */
export interface AiSettingsSnapshot {
  /** Whether routing follows a Model Override or the default Ladder. */
  source: "override" | "defaults";
  /** Route chat requests currently use, or `null` when no route is available. */
  effective: AiModelOverride | null;
  /** Availability of the effective route, or the pinned route when unavailable. */
  effectiveStatus?: Pick<AiProviderStatus, "state" | "cooldownUntil">;
  /** Active Model Override, or `null` when routing uses defaults. */
  override: AiModelOverride | null;
  /** Unique provider IDs in fallback order. */
  ladder: string[];
  /** Status of each step on the active Route Ladder, in fallback order. */
  ladderRoutes?: AiLadderRouteStatus[];
  /** Status of every configured provider. */
  providers: AiProviderStatus[];
  /** Allowlisted models the user may select. */
  catalog: AiCatalogModel[];
  /** Curated Quick Picks. */
  quickPicks: AiQuickPick[];
  /** Optional Route Ladder state when the server exposes Ladder editing. */
  ladderSettings?: AiLadderState;
  /** Optional model discovery and Disabled Model state when the server supports it. */
  modelSettings?: AiModelSettings;
  /** Optional speech-to-text provider availability and override state when supported by the Router. */
  voiceSettings?: AiVoiceSettingsSnapshot;
  /**
   * Optional embedding and image state, for each capability whose ladder the server persists. Read
   * every capability alike with `capabilityState()`.
   */
  capabilities?: Partial<Record<"embedding" | "image", AiCapabilityState>>;
  /** ISO 8601 time the snapshot was built. */
  updatedAt: string;
}

/**
 * AI Settings Client: reads, saves and resets the Model Override from the browser.
 *
 * @remarks
 * Implemented by `trpcAiSettingsClient` from `@pelen/kit/rpc`, or by your own code; accepted by
 * `createAiSettings` and `AiSettingsPanel` in `@pelen/kit/ui`. Each method resolves to a fresh
 * {@link AiSettingsSnapshot}. Clients that support Ladder editing also expose the optional
 * `ladder` sub-client.
 */
export interface AiSettingsClient {
  /** Loads the current snapshot; `signal` cancels the request. */
  get(signal?: AbortSignal): Promise<AiSettingsSnapshot>;
  /** Saves `override` (`null` clears it) and resolves to the updated snapshot. */
  save(override: AiModelOverride | null, signal?: AbortSignal): Promise<AiSettingsSnapshot>;
  /** Clears the Model Override and resolves to the updated snapshot. */
  reset(signal?: AbortSignal): Promise<AiSettingsSnapshot>;
  /** Optional {@link AiLadderClient} for editing the Route Ladder and listing Eligible Models. */
  ladder?: AiLadderClient;
  /** Optional {@link AiModelsClient} for discovering Eligible Models and changing Disabled Models. */
  models?: AiModelsClient;
  /** Optional {@link AiVoiceSettingsClient} for saving and resetting server-side voice overrides. */
  voice?: AiVoiceSettingsClient;
  /** Optional {@link AiCapabilitiesClient} for editing embedding, image and transcription ladders. */
  capabilities?: AiCapabilitiesClient;
}

const CHAT_ERROR_CODE_SET: ReadonlySet<string> = new Set(CHAT_ERROR_CODES);

function isOptionalString(v: unknown): boolean {
  return v === undefined || typeof v === "string";
}

function isChatRouteInfo(v: unknown): v is ChatRouteInfo {
  return isRecord(v) && typeof v.provider === "string" && typeof v.model === "string";
}

/**
 * Checks whether an untrusted value is a well-formed {@link ChatUsage} object.
 *
 * Every present token count and estimated USD cost must be a finite non-negative number,
 * and `costIncomplete` must be a boolean when present.
 *
 * @param v - Value to check.
 * @returns `true` when `v` is a valid {@link ChatUsage}.
 * @example
 * ```ts
 * import { isChatUsage } from "@pelen/kit/chat";
 *
 * const value: unknown = { inputTokens: 120, outputTokens: 30, estimatedCostUsd: 0.002 };
 * if (isChatUsage(value)) {
 *   console.log(value.estimatedCostUsd);
 * }
 * ```
 */
export function isChatUsage(v: unknown): v is ChatUsage {
  return (
    isRecord(v) &&
    isOptionalNonNegativeNumber(v.inputTokens) &&
    isOptionalNonNegativeNumber(v.outputTokens) &&
    isOptionalNonNegativeNumber(v.totalTokens) &&
    isOptionalNonNegativeNumber(v.cachedInputTokens) &&
    isOptionalNonNegativeNumber(v.cacheWriteInputTokens) &&
    isOptionalNonNegativeNumber(v.estimatedCostUsd) &&
    (v.costIncomplete === undefined || typeof v.costIncomplete === "boolean")
  );
}

function isChatFinishReason(v: unknown): v is ChatFinishReason {
  return v === "stop" || v === "length" || v === "tool_limit";
}

function isMediaKind(v: unknown): v is MediaKind {
  return v === "image" || v === "video" || v === "audio";
}

function isOptionalNonNegativeNumber(v: unknown): boolean {
  return v === undefined || (typeof v === "number" && Number.isFinite(v) && v >= 0);
}

function isOptionalMediaMeta(v: unknown): boolean {
  if (v === undefined) {
    return true;
  }
  if (!isRecord(v)) {
    return false;
  }
  for (const value of Object.values(v)) {
    if (typeof value !== "string" && !(typeof value === "number" && Number.isFinite(value))) {
      return false;
    }
  }
  return true;
}

function isMediaPart(v: unknown): v is MediaPart {
  if (!isRecord(v)) {
    return false;
  }
  if (v.type !== "media" || !isMediaKind(v.kind) || typeof v.url !== "string") {
    return false;
  }
  if (safeMediaUrl(v.url) === null) {
    return false;
  }
  if (v.poster !== undefined && (typeof v.poster !== "string" || safeMediaUrl(v.poster) === null)) {
    return false;
  }
  return (
    isOptionalString(v.id) &&
    isOptionalString(v.alt) &&
    isOptionalString(v.title) &&
    isOptionalString(v.mimeType) &&
    isOptionalNonNegativeNumber(v.width) &&
    isOptionalNonNegativeNumber(v.height) &&
    isOptionalNonNegativeNumber(v.durationSec) &&
    isOptionalMediaMeta(v.meta)
  );
}

/**
 * Checks whether an untrusted value is a well-formed {@link ChatEvent}.
 *
 * Requires an own enumerable `type` data property and checks Media Part URLs with
 * {@link safeMediaUrl}. For `custom`, the own enumerable `part` data property must
 * pass {@link isCustomPart}. Use {@link parseChatEvent} to obtain a canonical copy
 * of a Custom Part event from JSON. Other event kinds can read properties directly,
 * so getters can throw. The guard does not validate application-specific tool arguments or results.
 *
 * @param v - Value to check, usually parsed SSE `data`.
 * @returns `true` when `v` is a valid Chat Event.
 * @example
 * ```ts
 * import { isChatEvent } from "@pelen/kit/chat";
 *
 * const value: unknown = JSON.parse('{"type":"delta","text":"Hi"}');
 * if (isChatEvent(value) && value.type === "delta") {
 *   console.log(value.text);
 * }
 * ```
 */
export function isChatEvent(v: unknown): v is ChatEvent {
  if (!isRecord(v)) {
    return false;
  }

  let typeDescriptor: PropertyDescriptor | undefined;
  try {
    typeDescriptor = Object.getOwnPropertyDescriptor(v, "type");
  } catch {
    return false;
  }
  if (!typeDescriptor?.enumerable || !Object.hasOwn(typeDescriptor, "value")) {
    return false;
  }

  const eventType = typeDescriptor.value;
  if (typeof eventType !== "string") {
    return false;
  }

  switch (eventType) {
    case "session":
      return typeof v.sessionId === "string" && typeof v.messageId === "string";
    case "status":
      return typeof v.phase === "string" && isOptionalString(v.label);
    case "delta":
    case "reasoning":
      return typeof v.text === "string";
    case "tool_call":
      return (
        typeof v.id === "string" &&
        typeof v.name === "string" &&
        Object.hasOwn(v, "args") &&
        isOptionalString(v.activityLabel)
      );
    case "tool_result":
      return (
        typeof v.id === "string" &&
        typeof v.ok === "boolean" &&
        isOptionalString(v.summary)
      );
    case "media":
      return isMediaPart(v.media);
    case "custom": {
      try {
        const partDescriptor = Object.getOwnPropertyDescriptor(v, "part");
        if (!partDescriptor?.enumerable || !Object.hasOwn(partDescriptor, "value")) {
          return false;
        }
        return isCustomPart(partDescriptor.value);
      } catch {
        return false;
      }
    }
    case "done":
      return (
        isChatFinishReason(v.finishReason) &&
        (v.route === undefined || isChatRouteInfo(v.route)) &&
        (v.usage === undefined || isChatUsage(v.usage))
      );
    case "aborted":
      return true;
    case "error":
      return (
        typeof v.code === "string" &&
        CHAT_ERROR_CODE_SET.has(v.code) &&
        typeof v.message === "string" &&
        typeof v.retryable === "boolean"
      );
    default:
      return false;
  }
}

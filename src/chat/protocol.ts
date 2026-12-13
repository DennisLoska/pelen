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

export const CHAT_PROTOCOL_VERSION = 1 as const;
export const CHAT_PROTOCOL_HEADER = "x-pelen-chat";

export type ChatErrorCode =
  | "rate_limited"
  | "timeout"
  | "unavailable"
  | "bad_output"
  | "bad_request"
  | "unauthorized"
  | "internal";

export const CHAT_ERROR_CODES: readonly ChatErrorCode[] = [
  "rate_limited",
  "timeout",
  "unavailable",
  "bad_output",
  "bad_request",
  "unauthorized",
  "internal",
];

export interface ChatUsage {
  inputTokens?: number;
  outputTokens?: number;
  totalTokens?: number;
}

export interface ChatRouteInfo {
  provider: string;
  model: string;
}

export type ChatFinishReason = "stop" | "length" | "tool_limit";

/**
 * Discriminated union of wire events streamed over a chat transport or SSE connection.
 *
 * Covers session lifecycle, status updates, assistant text and reasoning deltas,
 * tool calls and results, media parts, application-defined {@link CustomChatEvent}
 * (`type: "custom"`) envelopes, and terminal `done`, `aborted`, or `error` events.
 */
export type ChatEvent =
  | { type: "session"; sessionId: string; messageId: string }
  | { type: "status"; phase: string; label?: string }
  | { type: "delta"; text: string }
  | { type: "reasoning"; text: string }
  | { type: "tool_call"; id: string; name: string; args: unknown; activityLabel?: string }
  | { type: "tool_result"; id: string; ok: boolean; summary?: string; result?: unknown }
  | { type: "media"; media: MediaPart }
  | CustomChatEvent
  | { type: "done"; finishReason: ChatFinishReason; route?: ChatRouteInfo; usage?: ChatUsage }
  | { type: "aborted" }
  | { type: "error"; code: ChatErrorCode; message: string; retryable: boolean };

export interface ChatAttachmentRef {
  id: string;
  name: string;
  mimeType: string;
  size: number;
  url?: string;
}

export interface ChatRequest {
  sessionId?: string;
  message: { content: string; attachments?: ChatAttachmentRef[] };
  regenerate?: boolean;
  clientMessageId?: string;
}

export type ChatTransport = (req: ChatRequest, signal: AbortSignal) => AsyncIterable<ChatEvent>;

export interface ChatSessionSummary {
  id: string;
  title: string;
  updatedAt: number;
  messageCount: number;
}

export interface TextPart {
  type: "text";
  text: string;
}

export interface ReasoningPart {
  type: "reasoning";
  text: string;
}

export interface ToolPart {
  type: "tool";
  id: string;
  name: string;
  args: unknown;
  activityLabel?: string;
  status: "running" | "done" | "failed";
  summary?: string;
  result?: unknown;
}

export type MediaKind = "image" | "video" | "audio";

export interface MediaPart {
  type: "media";
  id?: string;
  kind: MediaKind;
  url: string;
  alt?: string;
  title?: string;
  mimeType?: string;
  poster?: string;
  width?: number;
  height?: number;
  durationSec?: number;
  meta?: Record<string, string | number>;
}

/**
 * Discriminated union of renderable content parts inside a {@link UiMessage}.
 *
 * Includes built-in text, reasoning, tool, and media parts alongside
 * application-defined {@link CustomPart} (`type: "custom"`) display parts.
 */
export type UiMessagePart = TextPart | ReasoningPart | ToolPart | MediaPart | CustomPart;

export interface UiMessage {
  id: string;
  role: "user" | "assistant";
  parts: UiMessagePart[];
  attachments?: ChatAttachmentRef[];
  status: "streaming" | "done" | "aborted" | "error";
  error?: { code: ChatErrorCode; message: string; retryable: boolean };
  createdAt: number;
}

export type AiCapabilityTag = "vision" | "tools" | "json";

export interface AiModelOverride {
  provider: string;
  model: string;
}

export interface AiQuickPick {
  id: string;
  label: string;
  description?: string;
  provider: string;
  model: string;
  capabilities?: AiCapabilityTag[];
}

export interface AiCatalogModel {
  provider: string;
  model: string;
  label?: string;
  capabilities: AiCapabilityTag[];
}

export interface AiProviderUsage {
  requests: number;
  inputTokens: number;
  outputTokens: number;
  estimatedCostUsd: number;
  capUsd?: number;
  utilization?: number;
  exceeded?: boolean;
}

export interface AiProviderRateLimits {
  limitRequests?: number;
  remainingRequests?: number;
  resetRequests?: string;
  limitTokens?: number;
  remainingTokens?: number;
  resetTokens?: string;
  resetAt?: string;
  remainingCredits?: number;
  balanceUsd?: number;
  updatedAt?: string;
}

export interface AiProviderStatus {
  id: string;
  label?: string;
  state: "ready" | "cooldown" | "unconfigured";
  cooldownUntil?: string;
  ladderIndex?: number;
  usage?: AiProviderUsage;
  rateLimits?: AiProviderRateLimits;
}

export interface AiSettingsSnapshot {
  source: "override" | "defaults";
  effective: AiModelOverride | null;
  /** Availability of the effective route, or the pinned route when unavailable. */
  effectiveStatus?: Pick<AiProviderStatus, "state" | "cooldownUntil">;
  override: AiModelOverride | null;
  ladder: string[];
  providers: AiProviderStatus[];
  catalog: AiCatalogModel[];
  quickPicks: AiQuickPick[];
  updatedAt: string;
}

export interface AiSettingsClient {
  get(signal?: AbortSignal): Promise<AiSettingsSnapshot>;
  save(override: AiModelOverride | null, signal?: AbortSignal): Promise<AiSettingsSnapshot>;
  reset(signal?: AbortSignal): Promise<AiSettingsSnapshot>;
}

const CHAT_ERROR_CODE_SET: ReadonlySet<string> = new Set(CHAT_ERROR_CODES);

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function isOptionalString(v: unknown): boolean {
  return v === undefined || typeof v === "string";
}

function isOptionalFiniteNumber(v: unknown): boolean {
  return v === undefined || (typeof v === "number" && Number.isFinite(v));
}

function isChatRouteInfo(v: unknown): v is ChatRouteInfo {
  return isRecord(v) && typeof v.provider === "string" && typeof v.model === "string";
}

function isChatUsage(v: unknown): v is ChatUsage {
  return (
    isRecord(v) &&
    isOptionalFiniteNumber(v.inputTokens) &&
    isOptionalFiniteNumber(v.outputTokens) &&
    isOptionalFiniteNumber(v.totalTokens)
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
 * Validates whether an unknown value is a well-formed {@link ChatEvent}.
 *
 * Inspects `type` strictly via its own enumerable data descriptor without
 * invoking getters. For `"custom"` events, also inspects `part` via its own
 * enumerable data descriptor and validates it with {@link isCustomPart}.
 *
 * @param v Candidate event value to validate.
 * @returns Whether `v` conforms to the Chat Event protocol.
 * @example
 * ```ts
 * import { isChatEvent } from "@pelen/kit/chat";
 *
 * const ok = isChatEvent({ type: "delta", text: "Ready" });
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

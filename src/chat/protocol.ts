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

export type ChatEvent =
  | { type: "session"; sessionId: string; messageId: string }
  | { type: "status"; phase: string; label?: string }
  | { type: "delta"; text: string }
  | { type: "reasoning"; text: string }
  | { type: "tool_call"; id: string; name: string; args: unknown }
  | { type: "tool_result"; id: string; ok: boolean; summary?: string; result?: unknown }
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
  status: "running" | "done" | "failed";
  summary?: string;
  result?: unknown;
}

export type UiMessagePart = TextPart | ReasoningPart | ToolPart;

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

export interface AiProviderStatus {
  id: string;
  label?: string;
  state: "ready" | "cooldown" | "unconfigured";
  cooldownUntil?: string;
  ladderIndex?: number;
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

export function isChatEvent(v: unknown): v is ChatEvent {
  if (!isRecord(v) || typeof v.type !== "string") {
    return false;
  }

  switch (v.type) {
    case "session":
      return typeof v.sessionId === "string" && typeof v.messageId === "string";
    case "status":
      return typeof v.phase === "string" && isOptionalString(v.label);
    case "delta":
    case "reasoning":
      return typeof v.text === "string";
    case "tool_call":
      return typeof v.id === "string" && typeof v.name === "string" && Object.hasOwn(v, "args");
    case "tool_result":
      return (
        typeof v.id === "string" &&
        typeof v.ok === "boolean" &&
        isOptionalString(v.summary)
      );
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

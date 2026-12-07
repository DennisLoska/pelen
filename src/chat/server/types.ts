import type { JsonSchema } from "../../ai/types.js";
import type { ChatAttachmentRef, ChatSessionSummary, MediaPart } from "../protocol.js";

/** A tool invocation requested by the model and persisted on an assistant message. */
export interface StoredToolCall {
  id: string;
  name: string;
  args: unknown;
}

/** One persisted message inside a Chat Session. */
export interface StoredChatMessage {
  id: string;
  role: "user" | "assistant" | "tool";
  content: string;
  createdAt: number;
  /** Reasoning text streamed alongside an assistant message. */
  reasoning?: string;
  /** Tool calls requested by an assistant message. */
  toolCalls?: StoredToolCall[];
  /** For `role: "tool"`: the id of the tool call this message answers. */
  toolCallId?: string;
  /** For `role: "tool"`: the name of the executed tool. */
  toolName?: string;
  /** For `role: "tool"`: whether the tool executed successfully. */
  ok?: boolean;
  /** For `role: "user"`: optional client-supplied id used to make unacknowledged retries idempotent. */
  clientMessageId?: string;
  /** For `role: "user"`: attachment references sent with the message. */
  attachments?: ChatAttachmentRef[];
  /** Media items produced or attached alongside the message. */
  media?: readonly MediaPart[];
}

/**
 * Database-agnostic persistence seam for Chat Sessions. Every operation is scoped by the
 * request context (`ctx`), so implementations can isolate sessions per principal.
 */
export interface ChatSessionStore<Ctx = undefined> {
  /**
   * Optional principal resolver used to scope per-session concurrency locks when distinct
   * principals may share a session ID while per-request metadata on `ctx` varies.
   */
  principal?(ctx: Ctx): string | symbol;
  /** Creates an empty session. `init.title` sets an explicit title; otherwise implementations may derive one. */
  create(ctx: Ctx, init?: { title?: string }): Promise<{ id: string }>;
  /** Returns the session's messages, or `null` when it does not exist for this principal. */
  load(ctx: Ctx, id: string): Promise<StoredChatMessage[] | null>;
  /** Appends messages in order. Throws `ChatSessionNotFoundError` for unknown/foreign sessions. */
  append(ctx: Ctx, id: string, messages: readonly StoredChatMessage[]): Promise<void>;
  /** Keeps only the first `keepCount` messages. Throws `ChatSessionNotFoundError` for unknown/foreign sessions. */
  truncate(ctx: Ctx, id: string, keepCount: number): Promise<void>;
  list(ctx: Ctx): Promise<ChatSessionSummary[]>;
  /** Deletes the session for this principal. Returns `true` if deleted, `false` if unknown or foreign. */
  delete(ctx: Ctx, id: string): Promise<boolean>;
}

/** The model-facing description of a tool. */
export interface ChatToolDefinition {
  name: string;
  description?: string;
  /** JSON Schema describing the tool arguments. */
  parameters: JsonSchema;
}

export interface ChatToolExecuteOptions<Ctx> {
  ctx: Ctx;
  signal: AbortSignal;
  toolCallId: string;
}

/** A server-side tool the Tool Loop may execute on behalf of the model. */
export interface ChatTool<Ctx = undefined> extends ChatToolDefinition {
  execute(args: unknown, options: ChatToolExecuteOptions<Ctx>): unknown;
  /** Produces the short client-visible summary of a successful result. */
  summarize?(result: unknown): string;
  /** Optional activity indicator label shown while this tool call is running. */
  resolveActivityLabel?(args: unknown): string | undefined;
}

export class ChatSessionNotFoundError extends Error {
  constructor() {
    super("Chat session not found.");
    this.name = "ChatSessionNotFoundError";
  }
}

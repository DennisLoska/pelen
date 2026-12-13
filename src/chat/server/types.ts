import type { JsonSchema } from "../../ai/types.js";
import type { CustomPart } from "../custom-part.js";
import type { ChatSessionSummary } from "../protocol.js";
import type { StoredChatMessage, StoredToolCall } from "../stored-types.js";

export type { StoredChatMessage, StoredToolCall };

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

/**
 * Publishes a validated {@link CustomPart} onto the active assistant message stream.
 *
 * Returns `true` when the part passes canonical validation, respects per-message ID
 * capacity and kind immutability, and is emitted while the owning scope is still open;
 * returns `false` otherwise.
 */
export type EmitCustomPart = (part: CustomPart) => boolean;

export interface ChatToolExecuteOptions<Ctx> {
  ctx: Ctx;
  signal: AbortSignal;
  toolCallId: string;
  /**
   * Execution-scoped emitter for publishing live {@link CustomPart} updates while this
   * tool call is actively running. Returns `false` if a part is rejected or once execution
   * returns, settles, throws, or is aborted.
   *
   * @default undefined
   */
  readonly emitCustomPart?: EmitCustomPart;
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

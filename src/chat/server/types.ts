import type { JsonSchema } from "../../ai/types.js";
import type { CustomPart } from "../custom-part.js";
import type { ChatRequest, ChatSessionSummary } from "../protocol.js";
import type { StoredChatMessage, StoredToolCall } from "../stored-types.js";

export type { StoredChatMessage, StoredToolCall };

/**
 * Database-agnostic persistence seam for Chat Sessions.
 *
 * Every operation is scoped by the request context (`ctx`), so implementations can isolate
 * sessions per principal. {@link memorySessionStore} is the built-in implementation; back
 * this interface with any database to persist sessions across restarts.
 *
 * @typeParam Ctx - Request context passed through from the Chat Handler or Chat Engine.
 * @see {@link memorySessionStore}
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
  /**
   * Appends messages in order.
   * @throws {@link ChatSessionNotFoundError} Rejects when the session is unknown or owned by another principal.
   */
  append(ctx: Ctx, id: string, messages: readonly StoredChatMessage[]): Promise<void>;
  /**
   * Keeps only the first `keepCount` messages.
   * @throws {@link ChatSessionNotFoundError} Rejects when the session is unknown or owned by another principal.
   */
  truncate(ctx: Ctx, id: string, keepCount: number): Promise<void>;
  /** Lists this principal's session summaries, most recently updated first. */
  list(ctx: Ctx): Promise<ChatSessionSummary[]>;
  /** Deletes the session for this principal. Returns `true` if deleted, `false` if unknown or foreign. */
  delete(ctx: Ctx, id: string): Promise<boolean>;
}

/** The model-facing description of a tool. */
export interface ChatToolDefinition {
  /** Unique tool name the model uses to request the tool. */
  name: string;
  /** Model-facing explanation of what the tool does and when to call it. */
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

/**
 * Context for publishing Custom Parts from the host application during an assistant turn.
 *
 * @typeParam Ctx Request context supplied to the Chat Engine.
 */
export interface ChatTurnContext<Ctx = unknown> {
  /** Request context supplied by the host. */
  readonly ctx: Ctx;
  /** Effective chat request after any input guardrail transformation. */
  readonly request: ChatRequest;
  /** ID of the Chat Session for this turn. */
  readonly sessionId: string;
  /** ID of the assistant message receiving the parts. */
  readonly messageId: string;
  /** Aborts when the caller cancels the turn or the session is deleted. */
  readonly signal: AbortSignal;
  /** Publishes a Custom Part while the turn is open, sharing the message's capacity with tools. */
  readonly emitCustomPart: EmitCustomPart;
}

/**
 * Runs synchronously after the session event and before the Tool Loop starts.
 *
 * @typeParam Ctx Request context supplied to the Chat Engine.
 * @param turn Context for the active assistant turn.
 * @returns An optional cleanup callback invoked once when the turn ends.
 */
export type OnChatTurnStart<Ctx = unknown> = (turn: ChatTurnContext<Ctx>) => void | (() => void);

/**
 * Per-call context passed to {@link ChatTool.execute}.
 *
 * @typeParam Ctx - Request context of the current chat turn.
 */
export interface ChatToolExecuteOptions<Ctx> {
  /** Request context of the turn that requested the tool. */
  ctx: Ctx;
  /** Aborted when the client disconnects or the turn is cancelled. */
  signal: AbortSignal;
  /** Id of the tool call being executed. */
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

/**
 * A server-side tool the Tool Loop may execute on behalf of the model.
 *
 * @typeParam Ctx - Request context passed to {@link ChatTool.execute}.
 */
export interface ChatTool<Ctx = undefined> extends ChatToolDefinition {
  /** Runs the tool with the model's arguments and returns (or resolves to) its result. */
  execute(args: unknown, options: ChatToolExecuteOptions<Ctx>): unknown;
  /** Produces the short client-visible summary of a successful result. */
  summarize?(result: unknown): string;
  /** Optional activity indicator label shown while this tool call is running. */
  resolveActivityLabel?(args: unknown): string | undefined;
}

/**
 * Error a {@link ChatSessionStore} raises when a session is unknown or owned by another principal.
 *
 * @remarks The Chat Engine treats it as a deleted session; custom stores throw it from
 * {@link ChatSessionStore.append} and {@link ChatSessionStore.truncate}.
 */
export class ChatSessionNotFoundError extends Error {
  /** Creates the error with the fixed message `"Chat session not found."`. */
  constructor() {
    super("Chat session not found.");
    this.name = "ChatSessionNotFoundError";
  }
}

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
 * The host and all tools share a limit of 64 distinct IDs per assistant message.
 * Buffered text and reasoning are flushed before a new snapshot is published.
 *
 * @param part - Complete snapshot to add or replace at the ID's original position.
 * @returns `true` on publication, or `false` for invalid data, a changed kind, an
 * additional ID beyond the limit, or a closed or aborted scope.
 * @remarks Live updates are immediately visible to clients, even if a later
 * Guardrail blocks the tool result. Publish only client-safe data.
 */
export type EmitCustomPart = (part: CustomPart) => boolean;

/**
 * Context for publishing Custom Parts from the host application during an assistant turn.
 *
 * @typeParam Ctx - Request context supplied to the Chat Engine.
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
 * @typeParam Ctx - Request context supplied to the Chat Engine.
 * @param turn - Context for the active assistant turn.
 * @returns An optional cleanup callback invoked once when the turn ends.
 * @remarks A synchronous exception goes to `onError` and ends the stream with a
 * sanitized `internal` error before the model runs. Cleanup runs with the emitter
 * closed, even on cancellation. Exceptions from cleanup are ignored.
 * @example
 * ```ts
 * import type { OnChatTurnStart } from "@pelen/kit/chat/server";
 *
 * const onTurnStart: OnChatTurnStart = ({ emitCustomPart }) => {
 *   const timer = setTimeout(() => {
 *     emitCustomPart({ type: "custom", id: "job", kind: "app.status", data: "Waiting" });
 *   }, 500);
 *   return () => clearTimeout(timer);
 * };
 * ```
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
   * @default undefined — the Tool Loop supplies this callback for each execution.
   */
  readonly emitCustomPart?: EmitCustomPart;
}

/**
 * A server-side tool the Tool Loop may execute on behalf of the model.
 *
 * @typeParam Ctx - Request context passed to {@link ChatTool.execute}.
 */
export interface ChatTool<Ctx = undefined> extends ChatToolDefinition {
  /**
   * Runs the tool with the arguments allowed by the tool Guardrails.
   * @param args - Model arguments after any before-tool transformation.
   * @param options - Request context, cancellation signal, call ID and live emitter.
   * @returns A result or promise of one. Return {@link toolCustomResult} to publish
   * Custom Parts only after the result passes the tool Guardrails.
   */
  execute(args: unknown, options: ChatToolExecuteOptions<Ctx>): unknown;
  /**
   * Produces a short client-visible summary when no applicable Custom Part summary was supplied.
   * @param result - Tool result with any Guardrail transformation applied to the model payload.
   * @returns The summary for the `tool_result` event, truncated by the Tool Loop to 200 characters.
   */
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

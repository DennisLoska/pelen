import type { Route, Router } from "../../ai/types.js";
import type { ChatEvent, ChatFinishReason, ChatRouteInfo, ChatUsage } from "../protocol.js";
import {
  defaultRouterStreamAdapter,
  type ChatModelTurn,
  type RouterStreamAdapter,
} from "./router-adapter.js";
import type { ChatTool, StoredChatMessage, StoredToolCall } from "./types.js";

export interface RunToolLoopOptions<Ctx> {
  router: Router;
  /** Defaults to `defaultRouterStreamAdapter`. */
  adapter?: RouterStreamAdapter;
  ctx: Ctx;
  /** Conversation history, ending with the user message being answered. */
  messages: readonly StoredChatMessage[];
  system?: string;
  tools?: readonly ChatTool<Ctx>[];
  /** Pinned Route for every model turn. */
  route?: Route;
  /** Maximum tool-execution rounds before stopping with `finishReason: "tool_limit"`. Must be a non-negative integer. Default 5. */
  maxToolSteps?: number;
  signal: AbortSignal;
  emit(event: ChatEvent): void;
  newId(): string;
  now?: () => number;
  /** Id for the first produced assistant message (e.g. the `session` event's `messageId`). */
  assistantMessageId?: string;
  /**
   * Caller-owned sink receiving produced messages as soon as they are final. On abort, partial
   * assistant text is pushed here before the `AbortError` is rethrown, so callers can persist it.
   */
  produced?: StoredChatMessage[];
}

export interface ToolLoopResult {
  produced: StoredChatMessage[];
  finishReason: ChatFinishReason;
  route?: ChatRouteInfo;
  usage?: ChatUsage;
}

const DEFAULT_MAX_TOOL_STEPS = 5;
const SUMMARY_MAX_CHARS = 200;
const TOOL_FAILED = "Tool execution failed";

/** Throws `RangeError` unless `value` is a non-negative integer (rejects `Infinity`, `NaN`, negatives). */
function assertMaxToolSteps(value: number): void {
  if (!Number.isInteger(value) || value < 0) {
    throw new RangeError("maxToolSteps must be a non-negative integer");
  }
}

function abortError(): Error {
  return new DOMException("The operation was aborted.", "AbortError");
}

export function isAbortError(err: unknown): boolean {
  return typeof err === "object" && err !== null && (err as { name?: unknown }).name === "AbortError";
}

function truncate(text: string, max = SUMMARY_MAX_CHARS): string {
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

function stringify(value: unknown): string {
  if (typeof value === "string") {
    return value;
  }
  try {
    return JSON.stringify(value) ?? "null";
  } catch {
    return "[unserializable result]";
  }
}

function addUsage(total: ChatUsage | undefined, next: ChatUsage | undefined): ChatUsage | undefined {
  if (next === undefined) {
    return total;
  }
  const sum: ChatUsage = { ...total };
  for (const key of ["inputTokens", "outputTokens", "totalTokens"] as const) {
    const value = next[key];
    if (value !== undefined) {
      sum[key] = (sum[key] ?? 0) + value;
    }
  }
  return sum;
}

function finishReasonOf(turn: ChatModelTurn): ChatFinishReason {
  return turn.finish === "length" ? "length" : "stop";
}

/**
 * Runs the bounded Tool Loop: streams a model turn, executes requested tools, appends the
 * assistant tool-call and `role: "tool"` messages, and re-invokes the model until it answers
 * without tools or `maxToolSteps` rounds have run.
 *
 * Text/reasoning chunks delivered in the same synchronous burst are coalesced into one event.
 */
export async function runToolLoop<Ctx>(o: RunToolLoopOptions<Ctx>): Promise<ToolLoopResult> {
  const maxToolSteps = o.maxToolSteps ?? DEFAULT_MAX_TOOL_STEPS;
  assertMaxToolSteps(maxToolSteps);
  const adapter = o.adapter ?? defaultRouterStreamAdapter;
  const tools = o.tools ?? [];
  const byName = new Map(tools.map((t) => [t.name, t]));
  const now = o.now ?? Date.now;
  const produced = o.produced ?? [];
  const history: StoredChatMessage[] = [...o.messages];
  let pendingAssistantId = o.assistantMessageId;
  let usage: ChatUsage | undefined;
  let route: ChatRouteInfo | undefined;
  let rounds = 0;

  let pending: { type: "delta" | "reasoning"; text: string } | null = null;
  let flushScheduled = false;
  const flush = (): void => {
    if (pending !== null) {
      const event = pending;
      pending = null;
      o.emit({ type: event.type, text: event.text });
    }
  };
  const push = (type: "delta" | "reasoning", text: string): void => {
    if (text.length === 0) {
      return;
    }
    if (pending !== null && pending.type !== type) {
      flush();
    }
    if (pending === null) {
      pending = { type, text: "" };
    }
    pending.text += text;
    if (!flushScheduled) {
      flushScheduled = true;
      queueMicrotask(() => {
        flushScheduled = false;
        flush();
      });
    }
  };

  const assistantId = (): string => {
    const id = pendingAssistantId ?? o.newId();
    pendingAssistantId = undefined;
    return id;
  };

  const assistant = (text: string, reasoning: string, toolCalls?: StoredToolCall[]): StoredChatMessage => ({
    id: assistantId(),
    role: "assistant",
    content: text,
    createdAt: now(),
    ...(reasoning.length > 0 ? { reasoning } : {}),
    ...(toolCalls !== undefined && toolCalls.length > 0 ? { toolCalls } : {}),
  });

  const pushPartial = (text: string, reasoning: string): void => {
    if (text.length > 0 || reasoning.length > 0) {
      produced.push(assistant(text, reasoning));
    }
  };

  const result = (finishReason: ChatFinishReason): ToolLoopResult => ({
    produced,
    finishReason,
    ...(route !== undefined ? { route } : {}),
    ...(usage !== undefined ? { usage } : {}),
  });

  while (true) {
    let text = "";
    let reasoning = "";
    let turn: ChatModelTurn;
    try {
      if (o.signal.aborted) {
        throw abortError();
      }
      turn = await adapter({
        router: o.router,
        messages: [...history],
        ...(o.system !== undefined ? { system: o.system } : {}),
        tools,
        ...(o.route !== undefined ? { route: o.route } : {}),
        signal: o.signal,
        onText: (chunk) => {
          text += chunk;
          push("delta", chunk);
        },
        onReasoning: (chunk) => {
          reasoning += chunk;
          push("reasoning", chunk);
        },
      });
    } catch (err) {
      flush();
      if (isAbortError(err) || o.signal.aborted) {
        pushPartial(text, reasoning);
        throw isAbortError(err) ? err : abortError();
      }
      throw err;
    }
    flush();

    usage = addUsage(usage, turn.usage);
    if (turn.route !== undefined) {
      route = { provider: turn.route.provider, model: turn.route.model };
    }

    if (turn.toolCalls.length === 0) {
      pushPartial(turn.text, turn.reasoning);
      return result(finishReasonOf(turn));
    }
    if (rounds >= maxToolSteps) {
      pushPartial(turn.text, turn.reasoning);
      return result("tool_limit");
    }

    const toolMessages: StoredChatMessage[] = [];
    for (const call of turn.toolCalls) {
      if (o.signal.aborted) {
        pushPartial(turn.text, turn.reasoning);
        throw abortError();
      }
      o.emit({ type: "tool_call", id: call.id, name: call.name, args: call.args });
      const tool = byName.get(call.name);
      let ok = false;
      let summary: string;
      let content: string;
      if (tool === undefined) {
        summary = truncate(`Unknown tool: ${call.name}`);
        content = summary;
      } else {
        try {
          const value: unknown = await tool.execute(call.args, {
            ctx: o.ctx,
            signal: o.signal,
            toolCallId: call.id,
          });
          ok = true;
          content = stringify(value);
          let custom: string | undefined;
          try {
            custom = tool.summarize?.(value);
          } catch {
            custom = undefined;
          }
          summary = truncate(typeof custom === "string" ? custom : content);
        } catch {
          // Never surface tool error messages: they may contain secrets.
          summary = TOOL_FAILED;
          content = TOOL_FAILED;
        }
      }
      o.emit({ type: "tool_result", id: call.id, ok, summary });
      toolMessages.push({
        id: o.newId(),
        role: "tool",
        content,
        createdAt: now(),
        toolCallId: call.id,
        toolName: call.name,
        ok,
      });
    }

    if (o.signal.aborted) {
      pushPartial(turn.text, turn.reasoning);
      throw abortError();
    }

    const step = [assistant(turn.text, turn.reasoning, turn.toolCalls), ...toolMessages];
    produced.push(...step);
    history.push(...step);
    rounds += 1;
    if (rounds >= maxToolSteps) {
      return result("tool_limit");
    }
  }
}

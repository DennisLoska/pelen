import type {
  CompletionRequest,
  FinishReason,
  Message,
  Route,
  Router,
  ToolCall,
  ToolDefinition,
} from "../../ai/types.js";
import type { ChatUsage } from "../protocol.js";
import type { ChatToolDefinition, StoredChatMessage, StoredToolCall } from "./types.js";

/** The assembled result of one streamed model turn. */
export interface ChatModelTurn {
  text: string;
  reasoning: string;
  toolCalls: StoredToolCall[];
  finish: FinishReason;
  route?: Route;
  usage?: ChatUsage;
}

export interface RouterStreamInput {
  router: Router;
  messages: readonly StoredChatMessage[];
  system?: string;
  tools: readonly ChatToolDefinition[];
  /** Pinned Route: when set, the request targets exactly this provider/model. */
  route?: Route;
  signal: AbortSignal;
  onText(text: string): void;
  onReasoning(text: string): void;
}

/** Seam between the Tool Loop and `pelen/ai`: streams one model turn. */
export type RouterStreamAdapter = (input: RouterStreamInput) => Promise<ChatModelTurn>;

function serializeArgs(args: unknown): string {
  if (args === undefined) return "{}";
  try {
    const value = typeof args === "object" && args !== null && !Array.isArray(args)
      ? args
      : { _raw: args };
    const serialized = JSON.stringify(value);
    return serialized?.startsWith("{") ? serialized : "{}";
  } catch {
    return "{}";
  }
}

function parseArgs(raw: string): unknown {
  if (raw.trim().length === 0) {
    return {};
  }
  try {
    return JSON.parse(raw) as unknown;
  } catch {
    // Keep malformed arguments verbatim so the tool can reject them and history round-trips.
    return raw;
  }
}

function toMessages(stored: readonly StoredChatMessage[], system?: string): Message[] {
  const out: Message[] = [];
  if (system !== undefined && system.length > 0) {
    out.push({ role: "system", content: system });
  }
  for (const m of stored) {
    if (m.role === "user") {
      const summary = m.attachments?.length
        ? `[Attachments: ${m.attachments.map((a) => `${a.name} (${a.mimeType}, ${a.size} B)`).join(", ")}]`
        : undefined;
      const content = summary === undefined
        ? m.content
        : m.content.trim().length > 0 ? `${m.content}\n\n${summary}` : summary;
      out.push({ role: "user", content });
    } else if (m.role === "tool") {
      out.push({
        role: "tool",
        toolCallId: m.toolCallId ?? "",
        content: m.content,
        ...(m.ok === false ? { isError: true } : {}),
      });
    } else {
      const toolCalls: ToolCall[] = (m.toolCalls ?? []).map((c) => ({
        id: c.id,
        name: c.name,
        arguments: serializeArgs(c.args),
      }));
      if (m.content.length === 0 && toolCalls.length === 0) {
        continue;
      }
      out.push({
        role: "assistant",
        ...(m.content.length > 0 ? { content: m.content } : {}),
        ...(toolCalls.length > 0 ? { toolCalls } : {}),
      });
    }
  }
  return out;
}

function toToolDefinitions(tools: readonly ChatToolDefinition[]): ToolDefinition[] {
  return tools.map((t) => ({
    name: t.name,
    ...(t.description !== undefined ? { description: t.description } : {}),
    inputSchema: t.parameters,
  }));
}

/** Default adapter: the sole coupling point between the chat server and `Router.stream()`. */
export const defaultRouterStreamAdapter: RouterStreamAdapter = async (input) => {
  const request: CompletionRequest = {
    messages: toMessages(input.messages, input.system),
    signal: input.signal,
    ...(input.tools.length > 0 ? { tools: toToolDefinitions(input.tools) } : {}),
    ...(input.route !== undefined
      ? { provider: input.route.provider, model: input.route.model }
      : {}),
  };

  const turn: ChatModelTurn = { text: "", reasoning: "", toolCalls: [], finish: "stop" };
  for await (const event of input.router.stream(request)) {
    switch (event.type) {
      case "start":
        turn.route = { provider: event.route.provider, model: event.route.model };
        break;
      case "text-delta":
        if (event.text.length > 0) {
          turn.text += event.text;
          input.onText(event.text);
        }
        break;
      case "reasoning-delta":
        if (event.text.length > 0) {
          turn.reasoning += event.text;
          input.onReasoning(event.text);
        }
        break;
      case "tool-call":
        turn.toolCalls.push({
          id: event.toolCall.id,
          name: event.toolCall.name,
          args: parseArgs(event.toolCall.arguments),
        });
        break;
      case "finish":
        turn.finish = event.reason;
        turn.route = { provider: event.route.provider, model: event.route.model };
        if (event.usage !== undefined) {
          const usage: ChatUsage = {};
          if (event.usage.inputTokens !== undefined) usage.inputTokens = event.usage.inputTokens;
          if (event.usage.outputTokens !== undefined) usage.outputTokens = event.usage.outputTokens;
          if (event.usage.totalTokens !== undefined) usage.totalTokens = event.usage.totalTokens;
          turn.usage = usage;
        }
        break;
      default:
        break;
    }
  }
  return turn;
};

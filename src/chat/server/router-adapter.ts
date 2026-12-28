import type {
  CompletionRequest,
  ContentPart,
  FinishReason,
  Message,
  PromptCacheOption,
  Route,
  RouteLadder,
  Router,
  ToolCall,
  ToolCallProviderMetadata,
  ToolDefinition,
} from "../../ai/types.js";
import type { UsageAttribution } from "../../ai/usage/types.js";
import type { ChatUsage } from "../protocol.js";
import type { ChatToolDefinition, StoredChatMessage, StoredToolCall } from "./types.js";

/** The assembled result of one streamed model turn. */
export interface ChatModelTurn {
  /** Full assistant text streamed during the turn. */
  text: string;
  /** Full reasoning text streamed during the turn. */
  reasoning: string;
  /** Tool calls the model requested; arguments are parsed JSON, or the raw string when malformed. */
  toolCalls: StoredToolCall[];
  /** Provider finish reason reported for the turn. */
  finish: FinishReason;
  /** Route that served the turn. */
  route?: Route;
  /** Token usage reported for the turn. */
  usage?: ChatUsage;
}

/** Input to a {@link RouterStreamAdapter} for one model turn. */
export interface RouterStreamInput {
  /** Router that serves the turn. */
  router: Router;
  /** Conversation history to send, including earlier tool calls and tool results. */
  messages: readonly StoredChatMessage[];
  /** System prompt sent ahead of the history. */
  system?: string;
  /** Tool definitions offered to the model; empty when no tools are available. */
  tools: readonly ChatToolDefinition[];
  /** Pinned Route: when set, the request targets exactly this provider/model. */
  route?: Route;
  /** Route Ladder used for automatic routing for this request. */
  ladder?: RouteLadder;
  /** Usage Attribution forwarded to the Router's Usage Ledger for this model call. */
  attribution?: UsageAttribution;
  /** Prompt Cache setting forwarded to the Router for this model call. */
  promptCache?: PromptCacheOption;
  /** Opaque Prompt Cache routing key forwarded to the Router for this model call. */
  promptCacheKey?: string;
  /**
   * Pre-hydrated multimodal `ContentPart` entries keyed by managed Chat Attachment ID.
   *
   * When present, {@link defaultRouterStreamAdapter} emits hydrated user attachments as
   * structured image or file content parts instead of `[Attachments: …]` text summaries.
   */
  attachmentParts?: ReadonlyMap<string, ContentPart>;
  /** Aborts the model stream when it fires. */
  signal: AbortSignal;
  /** Called with each non-empty assistant text chunk as it streams. */
  onText(text: string): void;
  /** Called with each non-empty reasoning chunk as it streams. */
  onReasoning(text: string): void;
}

/**
 * Router Stream Adapter: the seam through which the Tool Loop streams one model turn from a Router.
 *
 * @remarks Replace it (via {@link RunToolLoopOptions.adapter}) to test the Tool Loop without a
 * provider or to customize how history is sent; {@link defaultRouterStreamAdapter} is the default.
 */
export type RouterStreamAdapter = (input: RouterStreamInput) => Promise<ChatModelTurn>;

/**
 * Turn-local replay metadata keyed by in-memory assistant {@link StoredChatMessage} identity,
 * aligned by index with each assistant message's `toolCalls`.
 *
 * @internal
 */
export type TurnToolCallMetadata = ReadonlyMap<
  StoredChatMessage,
  readonly (ToolCallProviderMetadata | undefined)[]
>;

/**
 * Internal turn result carrying opaque provider tool-call replay metadata separately from the
 * clean {@link ChatModelTurn}.
 *
 * @internal
 */
export interface RouterStreamTurnWithMetadata {
  readonly turn: ChatModelTurn;
  readonly toolCallMetadata: readonly (ToolCallProviderMetadata | undefined)[];
}

function cloneToolCallMetadata(
  metadata: ToolCallProviderMetadata | undefined,
): ToolCallProviderMetadata | undefined {
  if (metadata === undefined) {
    return undefined;
  }
  const gemini = metadata.gemini;
  if (gemini === undefined) {
    return { ...metadata };
  }
  return {
    ...metadata,
    gemini: { ...gemini },
  };
}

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

function toMessages(
  stored: readonly StoredChatMessage[],
  system?: string,
  replayMetadata?: TurnToolCallMetadata,
  attachmentParts?: ReadonlyMap<string, ContentPart>,
): Message[] {
  const out: Message[] = [];
  if (system !== undefined && system.length > 0) {
    out.push({ role: "system", content: system });
  }
  for (const m of stored) {
    if (m.role === "user") {
      const attachments = m.attachments ?? [];
      const hydrated: ContentPart[] = [];
      const unhydrated: typeof attachments = [];
      if (attachmentParts !== undefined && attachmentParts.size > 0 && attachments.length > 0) {
        for (const a of attachments) {
          const part = attachmentParts.get(a.id);
          if (part !== undefined) {
            hydrated.push(part);
          } else {
            unhydrated.push(a);
          }
        }
      } else if (attachments.length > 0) {
        unhydrated.push(...attachments);
      }

      const summary = unhydrated.length > 0
        ? `[Attachments: ${unhydrated.map((a) => `${a.name} (${a.mimeType}, ${a.size} B)`).join(", ")}]`
        : undefined;
      const textContent = summary === undefined
        ? m.content
        : m.content.trim().length > 0 ? `${m.content}\n\n${summary}` : summary;

      if (hydrated.length > 0) {
        const parts: ContentPart[] = [];
        if (textContent.trim().length > 0) {
          parts.push({ type: "text", text: textContent });
        }
        parts.push(...hydrated);
        out.push({ role: "user", content: parts });
      } else {
        out.push({ role: "user", content: textContent });
      }
    } else if (m.role === "tool") {
      out.push({
        role: "tool",
        toolCallId: m.toolCallId ?? "",
        content: m.content,
        ...(m.ok === false ? { isError: true } : {}),
      });
    } else {
      const turnMetadata = replayMetadata?.get(m);
      const toolCalls: ToolCall[] = (m.toolCalls ?? []).map((c, index) => {
        const providerMetadata = cloneToolCallMetadata(turnMetadata?.[index]);
        return {
          id: c.id,
          name: c.name,
          arguments: serializeArgs(c.args),
          ...(providerMetadata !== undefined ? { providerMetadata } : {}),
        };
      });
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

/**
 * Streams one model turn from `Router.stream()`, reattaching any turn-local tool-call replay
 * metadata on outgoing assistant history and returning newly emitted metadata separately from
 * the clean {@link ChatModelTurn}.
 *
 * @internal
 */
export async function streamRouterTurnInternal(
  input: RouterStreamInput,
  replayMetadata?: TurnToolCallMetadata,
): Promise<RouterStreamTurnWithMetadata> {
  const request: CompletionRequest = {
    messages: toMessages(input.messages, input.system, replayMetadata, input.attachmentParts),
    signal: input.signal,
    ...(input.tools.length > 0 ? { tools: toToolDefinitions(input.tools) } : {}),
    ...(input.route !== undefined
      ? { provider: input.route.provider, model: input.route.model }
      : {}),
    ...(input.ladder !== undefined ? { ladder: input.ladder } : {}),
    ...(input.attribution !== undefined ? { attribution: input.attribution } : {}),
    ...(input.promptCache !== undefined ? { promptCache: input.promptCache } : {}),
    ...(input.promptCacheKey !== undefined ? { promptCacheKey: input.promptCacheKey } : {}),
  };

  const turn: ChatModelTurn = { text: "", reasoning: "", toolCalls: [], finish: "stop" };
  const toolCallMetadata: (ToolCallProviderMetadata | undefined)[] = [];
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
        toolCallMetadata.push(cloneToolCallMetadata(event.toolCall.providerMetadata));
        break;
      case "finish":
        turn.finish = event.reason;
        turn.route = { provider: event.route.provider, model: event.route.model };
        if (event.usage !== undefined) {
          const usage: ChatUsage = {};
          if (event.usage.inputTokens !== undefined) usage.inputTokens = event.usage.inputTokens;
          if (event.usage.outputTokens !== undefined) usage.outputTokens = event.usage.outputTokens;
          if (event.usage.totalTokens !== undefined) usage.totalTokens = event.usage.totalTokens;
          if (event.usage.cachedInputTokens !== undefined) {
            usage.cachedInputTokens = event.usage.cachedInputTokens;
          }
          if (
            typeof event.usage.cacheWriteInputTokens === "number" &&
            Number.isFinite(event.usage.cacheWriteInputTokens) &&
            event.usage.cacheWriteInputTokens >= 0
          ) {
            usage.cacheWriteInputTokens = event.usage.cacheWriteInputTokens;
          }
          const hasTokens =
            event.usage.inputTokens !== undefined || event.usage.outputTokens !== undefined;
          if (hasTokens && typeof input.router.usage?.estimate === "function") {
            const estimated = input.router.usage.estimate(event.route.model, {
              ...(usage.inputTokens !== undefined ? { inputTokens: usage.inputTokens } : {}),
              ...(usage.outputTokens !== undefined ? { outputTokens: usage.outputTokens } : {}),
              ...(usage.cachedInputTokens !== undefined
                ? { cachedInputTokens: usage.cachedInputTokens }
                : {}),
              ...(usage.cacheWriteInputTokens !== undefined
                ? { cacheWriteInputTokens: usage.cacheWriteInputTokens }
                : {}),
            });
            if (estimated !== undefined) {
              usage.estimatedCostUsd = estimated;
            } else {
              usage.costIncomplete = true;
            }
          }
          turn.usage = usage;
        }
        break;
      default:
        break;
    }
  }
  if (turn.finish === "content_filter") {
    turn.toolCalls.length = 0;
    toolCallMetadata.length = 0;
  }
  return { turn, toolCallMetadata };
}

/**
 * Default Router Stream Adapter: the sole coupling point between the chat server and `Router.stream()`.
 *
 * @param input - Router, history, tools and streaming callbacks for the turn.
 * @returns Resolves to the assembled turn once the Router stream finishes.
 * @remarks Server-only. Hydrated user attachments supplied via `attachmentParts` are sent as
 * multimodal image or file content parts, unhydrated attachments are described to the model as an
 * `[Attachments: …]` text line, tool-call arguments are re-serialized as JSON objects, and empty
 * assistant messages are skipped. Router errors (for example {@link RoutesExhaustedError})
 * propagate unchanged.
 * @example
 * ```ts
 * import { defaultRouterStreamAdapter } from "@pelen/kit/chat/server";
 * import type { Router } from "@pelen/kit/ai";
 *
 * declare const router: Router;
 *
 * const turn = await defaultRouterStreamAdapter({
 *   router,
 *   messages: [{ id: "m1", role: "user", content: "Hello!", createdAt: Date.now() }],
 *   system: "You are a concise assistant.",
 *   tools: [],
 *   signal: AbortSignal.timeout(60_000),
 *   onText: (text) => process.stdout.write(text),
 *   onReasoning: () => {},
 * });
 * console.log(turn.finish, turn.usage?.totalTokens);
 * ```
 */
export const defaultRouterStreamAdapter: RouterStreamAdapter = async (input) =>
  (await streamRouterTurnInternal(input)).turn;

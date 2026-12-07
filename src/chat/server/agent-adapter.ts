import type { AgentDefinition } from "../../ai/agents/define-agent.js";
import type { OutputGuardrail, StreamingTextTransform } from "../../ai/agents/guardrails.js";
import { isDefinedTool, type DefinedTool, type ToolMediaItem } from "../../ai/tools/define-tool.js";
import type { Route } from "../../ai/types.js";
import { safeMediaUrl } from "../media-url.js";
import type { MediaKind, MediaPart } from "../protocol.js";
import type { ChatTool } from "./types.js";

/** Accepts either a legacy `ChatTool` or a structured `DefinedTool` created with `defineTool`. */
export type ChatToolLike<Ctx = undefined> = ChatTool<Ctx> | DefinedTool<unknown, unknown, Ctx>;

/** Adapts a `DefinedTool` or `ChatTool` into the internal `ChatTool` interface. */
export function adaptChatTool<Ctx>(tool: ChatToolLike<Ctx>): ChatTool<Ctx> {
  if (!isDefinedTool<Ctx>(tool)) {
    return tool;
  }
  return {
    name: tool.name,
    ...(tool.description !== undefined ? { description: tool.description } : {}),
    parameters: tool.parameters,
    resolveActivityLabel: (args) => tool.resolveActivityLabel(args),
    execute: (args, options) => tool.run(args, options.ctx),
    ...(tool.summarize !== undefined ? { summarize: (result) => tool.summarize!(result) } : {}),
  };
}

export function adaptChatTools<Ctx>(tools: readonly ChatToolLike<Ctx>[]): ChatTool<Ctx>[] {
  return tools.map((tool) => adaptChatTool(tool));
}

export async function resolveAgentSystemPrompt<Ctx>(
  agent: AgentDefinition<Ctx>,
  ctx: Ctx,
): Promise<string | undefined> {
  const source =
    typeof agent.systemPrompt === "function" ? await agent.systemPrompt(ctx) : agent.systemPrompt;
  if (typeof source === "string") {
    return source;
  }
  if (source !== undefined && typeof source === "object" && typeof source.body === "string") {
    return source.body;
  }
  return undefined;
}

export async function resolveAgentRoute<Ctx>(
  agent: AgentDefinition<Ctx>,
  ctx: Ctx,
): Promise<Route | undefined> {
  if (agent.route === undefined) {
    return undefined;
  }
  if (typeof agent.route === "function") {
    return (await agent.route(ctx)) ?? undefined;
  }
  return agent.route;
}

function isMediaKind(value: unknown): value is MediaKind {
  return value === "image" || value === "video" || value === "audio";
}

/** Validates tool-returned media items via `safeMediaUrl` and converts them to `MediaPart[]`. */
export function sanitizeToolMediaParts(items: readonly ToolMediaItem[]): MediaPart[] {
  const result: MediaPart[] = [];
  for (const item of items) {
    if (!isMediaKind(item.kind) || typeof item.url !== "string") {
      continue;
    }
    const url = safeMediaUrl(item.url);
    if (url === null) {
      continue;
    }
    let poster: string | undefined;
    if (typeof item.poster === "string") {
      const safePoster = safeMediaUrl(item.poster);
      if (safePoster !== null) {
        poster = safePoster;
      }
    }
    const part: MediaPart = {
      type: "media",
      kind: item.kind,
      url,
    };
    if (item.id !== undefined) part.id = item.id;
    if (item.alt !== undefined) part.alt = item.alt;
    if (item.title !== undefined) part.title = item.title;
    if (item.mimeType !== undefined) part.mimeType = item.mimeType;
    if (poster !== undefined) part.poster = poster;
    if (item.width !== undefined) part.width = item.width;
    if (item.height !== undefined) part.height = item.height;
    if (item.durationSec !== undefined) part.durationSec = item.durationSec;
    if (item.meta !== undefined) part.meta = { ...item.meta };
    result.push(part);
  }
  return result;
}

export interface OutputStreamPipeline {
  readonly canStreamDirectly: boolean;
  push(chunk: string): string;
  flush(): string;
}

/**
 * Composes streaming transforms from `OutputGuardrail`s. When no guardrails are configured, or
 * every configured guardrail declares `streamingSafe: true` and provides `createStreamTransform`
 * or `transformChunk`, deltas stream immediately; otherwise deltas are buffered until the final
 * output guardrail check passes so blocked or untransformed text is never leaked.
 */
export function createOutputStreamPipeline<Ctx>(
  guardrails: readonly OutputGuardrail<Ctx>[],
  ctx: Ctx,
): OutputStreamPipeline {
  const canStreamDirectly =
    guardrails.length === 0 ||
    guardrails.every(
      (g) =>
        g.streamingSafe === true &&
        (typeof g.createStreamTransform === "function" ||
          typeof g.transformChunk === "function"),
    );
  const transforms: StreamingTextTransform[] = [];

  for (const guardrail of guardrails) {
    if (typeof guardrail.createStreamTransform === "function") {
      transforms.push(guardrail.createStreamTransform(ctx));
    } else if (typeof guardrail.transformChunk === "function") {
      const transformChunk = guardrail.transformChunk;
      transforms.push({
        push: (chunk) => transformChunk(chunk, ctx),
        flush: () => "",
      });
    }
  }

  return {
    canStreamDirectly,
    push(chunk: string): string {
      let current = chunk;
      for (const transform of transforms) {
        if (current.length === 0) {
          break;
        }
        current = transform.push(current);
      }
      return current;
    },
    flush(): string {
      let out = "";
      for (let i = 0; i < transforms.length; i += 1) {
        let tail = transforms[i]!.flush();
        for (let j = i + 1; j < transforms.length && tail.length > 0; j += 1) {
          tail = transforms[j]!.push(tail);
        }
        out += tail;
      }
      return out;
    },
  };
}

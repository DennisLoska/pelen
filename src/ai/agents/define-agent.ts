import type { PromptTemplate } from "../prompts/frontmatter.js";
import type { DefinedTool } from "../tools/define-tool.js";
import type { Route } from "../types.js";
import type { InputGuardrail, OutputGuardrail, ToolGuardrail } from "./guardrails.js";

type MaybePromise<T> = T | Promise<T>;

export type AgentSystemPrompt<Ctx = unknown> =
  | string
  | PromptTemplate
  | ((ctx: Ctx) => MaybePromise<string | PromptTemplate | undefined>);

export type AgentRouteSelector<Ctx = unknown> =
  | Route
  | ((ctx: Ctx) => MaybePromise<Route | null | undefined>);

export interface AgentGuardrails<Ctx = unknown> {
  readonly input?: readonly InputGuardrail<Ctx>[];
  readonly output?: readonly OutputGuardrail<Ctx>[];
  readonly tool?: readonly ToolGuardrail<Ctx>[];
}

export interface AgentDefinitionOptions<Ctx = unknown> {
  name: string;
  description?: string;
  systemPrompt: AgentSystemPrompt<Ctx>;
  tools?: readonly DefinedTool<unknown, unknown, Ctx>[];
  guardrails?: AgentGuardrails<Ctx>;
  route?: AgentRouteSelector<Ctx>;
  maxToolSteps?: number;
}

/** Declarative, reusable Agent Definition consumed by `createChatEngine` and `createChatHandler`. */
export interface AgentDefinition<Ctx = unknown> {
  readonly name: string;
  readonly description?: string;
  readonly systemPrompt: AgentSystemPrompt<Ctx>;
  readonly tools: readonly DefinedTool<unknown, unknown, Ctx>[];
  readonly guardrails: {
    readonly input: readonly InputGuardrail<Ctx>[];
    readonly output: readonly OutputGuardrail<Ctx>[];
    readonly tool: readonly ToolGuardrail<Ctx>[];
  };
  readonly route?: AgentRouteSelector<Ctx>;
  readonly maxToolSteps?: number;
}

/**
 * Defines a structured, reusable AI agent bundling a system prompt, validated tools, guardrails,
 * optional route pinning, and tool-step bounds.
 */
export function defineAgent<Ctx = unknown>(
  opts: AgentDefinitionOptions<Ctx>,
): AgentDefinition<Ctx> {
  if (typeof opts.name !== "string" || opts.name.trim().length === 0) {
    throw new TypeError("defineAgent requires a non-empty agent name.");
  }
  if (
    opts.maxToolSteps !== undefined &&
    (!Number.isInteger(opts.maxToolSteps) || opts.maxToolSteps < 0)
  ) {
    throw new RangeError("maxToolSteps must be a non-negative integer.");
  }

  return {
    name: opts.name,
    ...(opts.description !== undefined ? { description: opts.description } : {}),
    systemPrompt: opts.systemPrompt,
    tools: [...(opts.tools ?? [])],
    guardrails: {
      input: [...(opts.guardrails?.input ?? [])],
      output: [...(opts.guardrails?.output ?? [])],
      tool: [...(opts.guardrails?.tool ?? [])],
    },
    ...(opts.route !== undefined ? { route: opts.route } : {}),
    ...(opts.maxToolSteps !== undefined ? { maxToolSteps: opts.maxToolSteps } : {}),
  };
}

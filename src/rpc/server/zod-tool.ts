import { z } from "zod";
import {
  defineTool,
  type DefinedTool,
  type JsonSchema,
  type ZodLikeSchema,
} from "../../ai/index.js";

type MaybePromise<T> = T | Promise<T>;

/**
 * Options for {@link zodChatTool}.
 *
 * @typeParam TSchema - Zod schema of the tool input.
 * @typeParam TOutput - Result type of `execute`.
 * @typeParam TCtx - Request context passed to `execute`.
 */
export interface ZodChatToolOptions<
  TSchema extends z.ZodType,
  TOutput = unknown,
  TCtx = unknown,
> {
  /** Tool name the model calls. */
  name: string;
  /**
   * Description telling the model when to call the tool.
   * @default undefined — the tool is sent without a description.
   */
  description?: string;
  /** Zod v4 schema validating the model-supplied arguments. */
  input: TSchema;
  /**
   * Label, or function of the validated input returning one, shown while the tool runs.
   * @default undefined — `tool_call` events carry no activity label.
   */
  activityLabel?: string | ((input: z.output<TSchema>) => string);
  /** Called with the validated input and request context to run the tool. */
  execute: (input: z.output<TSchema>, ctx: TCtx) => MaybePromise<TOutput>;
  /**
   * Called with the tool result to produce the short summary sent in the `tool_result` Chat
   * Event.
   */
  summarize?: (result: TOutput) => string;
}

/**
 * Creates a Defined Tool from a Zod v4 schema for the Chat Engine's Tool Loop.
 *
 * The tool's JSON Schema is generated from the schema's input type as Draft-07, and
 * model-supplied arguments are validated with `input.safeParse` before `execute` runs.
 *
 * @typeParam TSchema - Zod schema of the tool input.
 * @typeParam TOutput - Result type of `execute`.
 * @typeParam TCtx - Request context passed to `execute`.
 * @param opts - Name, description, input schema, activity label, `execute` and `summarize`.
 * @returns A {@link DefinedTool} typed by the schema's output.
 * @remarks Server-only. Requires the Optional Peer `zod`. Throws a `TypeError` when `name` is
 * empty or whitespace.
 * @example
 * ```ts
 * import { z } from "zod";
 * import { zodChatTool } from "@pelen/kit/rpc/server";
 *
 * export const weatherTool = zodChatTool({
 *   name: "get_weather",
 *   description: "Look up the current weather for a city.",
 *   input: z.object({ city: z.string().min(1) }),
 *   activityLabel: (input) => `Checking the weather in ${input.city}`,
 *   execute: async ({ city }) => ({ city, tempC: 21 }),
 *   summarize: (result) => `${result.city}: ${result.tempC} °C`,
 * });
 * ```
 */
export function zodChatTool<
  TSchema extends z.ZodType,
  TOutput = unknown,
  TCtx = unknown,
>(opts: ZodChatToolOptions<TSchema, TOutput, TCtx>): DefinedTool<z.output<TSchema>, TOutput, TCtx> {
  const jsonSchema = z.toJSONSchema(opts.input, {
    target: "draft-7",
    io: "input",
  }) as JsonSchema;

  const zodAdapter: ZodLikeSchema<z.output<TSchema>> = {
    safeParse(raw: unknown) {
      return opts.input.safeParse(raw);
    },
  };

  return defineTool<ZodLikeSchema<z.output<TSchema>>, TOutput, TCtx>({
    name: opts.name,
    ...(opts.description !== undefined ? { description: opts.description } : {}),
    input: zodAdapter,
    jsonSchema,
    ...(opts.activityLabel !== undefined ? { activityLabel: opts.activityLabel } : {}),
    execute: opts.execute,
    ...(opts.summarize !== undefined ? { summarize: opts.summarize } : {}),
  });
}

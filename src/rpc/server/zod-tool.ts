import { z } from "zod";
import {
  defineTool,
  type DefinedTool,
  type JsonSchema,
  type ZodLikeSchema,
} from "../../ai/index.js";

type MaybePromise<T> = T | Promise<T>;

export interface ZodChatToolOptions<
  TSchema extends z.ZodType,
  TOutput = unknown,
  TCtx = unknown,
> {
  name: string;
  description?: string;
  input: TSchema;
  activityLabel?: string | ((input: z.output<TSchema>) => string);
  execute: (input: z.output<TSchema>, ctx: TCtx) => MaybePromise<TOutput>;
  summarize?: (result: TOutput) => string;
}

/**
 * Creates a `DefinedTool` backed by a Zod v4 schema: exports Draft-07 JSON Schema via
 * `z.toJSONSchema` and validates model-supplied arguments via `input.safeParse`.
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

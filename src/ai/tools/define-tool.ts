import type { JsonSchema } from "../types.js";

type MaybePromise<T> = T | Promise<T>;

const TOOL_MEDIA_RESULT_BRAND = Symbol.for("pelen.ai.toolMediaResult");
const DEFINED_TOOL_BRAND = Symbol.for("pelen.ai.definedTool");

/** Kind of media a tool can return to the chat client. */
export type ToolMediaKind = "image" | "video" | "audio";

/** Structural media item returned by a tool via `toolMediaResult`. */
export interface ToolMediaItem {
  /** Optional `media` tag, matching the Chat Protocol Media Part shape. */
  readonly type?: "media";
  /** Stable media ID. */
  readonly id?: string;
  /** Media kind. */
  readonly kind: ToolMediaKind;
  /** Media URL; items with an unsafe URL are dropped by the Chat Engine. */
  readonly url: string;
  /** Alternative text for accessibility. */
  readonly alt?: string;
  /** Display title. */
  readonly title?: string;
  /** MIME type, such as `image/png`. */
  readonly mimeType?: string;
  /** Poster image URL for videos. */
  readonly poster?: string;
  /** Width in pixels. */
  readonly width?: number;
  /** Height in pixels. */
  readonly height?: number;
  /** Duration in seconds for audio and video. */
  readonly durationSec?: number;
  /** Extra display metadata. */
  readonly meta?: Readonly<Record<string, string | number>>;
}

/**
 * Branded tool return value carrying LLM-safe `data` and client-bound `media`.
 *
 * @typeParam T - Type of the data sent back to the Model.
 */
export interface ToolMediaResult<T = unknown> {
  /** Tool output serialized back to the Model. */
  readonly data: T;
  /** Media items emitted to the chat client, never sent to the Model. */
  readonly media: readonly ToolMediaItem[];
  /** Short tool-result summary shown to the client when the tool has no `summarize`. */
  readonly summary?: string;
}

/**
 * Tags structured tool output with client-visible media items.
 *
 * The Chat Engine emits validated `media` events to the client while serializing only `data`
 * back to the LLM.
 *
 * @typeParam T - Type of the data sent back to the Model.
 * @param data - Tool output for the Model.
 * @param media - Media items for the client; the array is copied.
 * @param summary - Optional tool-result summary for the client.
 * @returns A branded result recognized by {@link isToolMediaResult}.
 * @example
 * ```ts
 * import { defineTool, toolMediaResult } from "@pelen/kit/ai";
 *
 * const renderChart = defineTool({
 *   name: "render_chart",
 *   jsonSchema: { type: "object", properties: { metric: { type: "string" } }, required: ["metric"] },
 *   execute: async (input: { metric: string }) =>
 *     toolMediaResult(
 *       { rendered: input.metric },
 *       [{ kind: "image", url: "https://example.com/chart.png", alt: `${input.metric} chart` }],
 *       "Rendered 1 chart",
 *     ),
 * });
 * ```
 */
export function toolMediaResult<T>(
  data: T,
  media: readonly ToolMediaItem[],
  summary?: string,
): ToolMediaResult<T> {
  const result: ToolMediaResult<T> =
    summary !== undefined
      ? { data, media: [...media], summary }
      : { data, media: [...media] };
  Object.defineProperty(result, TOOL_MEDIA_RESULT_BRAND, {
    value: true,
    enumerable: false,
    configurable: false,
    writable: false,
  });
  return result;
}

/**
 * Returns `true` when `value` was created with `toolMediaResult(...)`.
 *
 * @param value - Any tool return value.
 * @returns Whether `value` is a branded {@link ToolMediaResult}.
 * @example
 * ```ts
 * import { isToolMediaResult } from "@pelen/kit/ai";
 *
 * declare const output: unknown;
 *
 * const forModel = isToolMediaResult(output) ? output.data : output;
 * ```
 */
export function isToolMediaResult(value: unknown): value is ToolMediaResult {
  return (
    typeof value === "object" &&
    value !== null &&
    (value as Record<symbol, unknown>)[TOOL_MEDIA_RESULT_BRAND] === true
  );
}

/** Structural duck-type for Zod v3/v4 schemas without importing Zod at runtime. */
export interface ZodLikeSchema<T = unknown> {
  /**
   * Validates input without throwing.
   * @param input - Raw tool arguments.
   * @returns The parsed data on success, otherwise the validation error.
   */
  safeParse(input: unknown): { success: true; data: T } | { success: false; error: unknown };
  /**
   * Converts the schema to JSON Schema for the Model's tool definition.
   * @returns The JSON Schema.
   */
  toJSONSchema?(): JsonSchema;
}

/** Standard Schema v1 validation issue. */
export interface StandardSchemaIssue {
  /** Human-readable problem description. */
  readonly message: string;
  /** Location of the problem within the input. */
  readonly path?: ReadonlyArray<PropertyKey | { readonly key: PropertyKey }>;
}

/** Structural duck-type for Standard Schema v1 validators (`~standard`). */
export interface StandardSchemaV1<T = unknown> {
  /** Standard Schema interface implemented by the validator library. */
  readonly "~standard": {
    /** Standard Schema spec version. */
    readonly version: 1;
    /** Name of the validator library. */
    readonly vendor: string;
    /** Validates input and returns the typed value or the issues. */
    readonly validate: (
      value: unknown,
    ) => MaybePromise<
      | { readonly value: T; readonly issues?: undefined }
      | { readonly issues: readonly StandardSchemaIssue[] }
    >;
  };
}

/**
 * Runtime validator accepted by {@link defineTool}: a Zod-like schema or a Standard Schema v1
 * validator.
 *
 * @typeParam T - Validated input type.
 */
export type ToolInputSchema<T = unknown> = ZodLikeSchema<T> | StandardSchemaV1<T>;

/**
 * Validated input type inferred from a {@link ToolInputSchema}.
 *
 * @typeParam TSchema - Zod-like or Standard Schema v1 validator.
 */
export type InferToolInput<TSchema> =
  TSchema extends { readonly "~standard": { readonly validate: (value: unknown) => infer R } }
    ? Awaited<R> extends infer Res
      ? Res extends { readonly value: infer V; readonly issues?: undefined }
        ? V
        : never
      : never
    : TSchema extends { safeParse(input: unknown): infer R }
      ? R extends { success: true; data: infer D }
        ? D
        : never
      : unknown;

/**
 * Options for {@link defineTool}.
 *
 * @typeParam TInput - Validated input type.
 * @typeParam TOutput - Tool output type.
 * @typeParam TCtx - Per-request context passed to `execute`.
 */
export interface DefineToolOptions<TInput = unknown, TOutput = unknown, TCtx = unknown> {
  /** Tool name the Model calls; must be non-empty. */
  name: string;
  /**
   * Description that tells the Model when to call the tool.
   * @default undefined — the tool is sent without a description.
   */
  description?: string;
  /**
   * Runtime validator for the arguments.
   * @default undefined — arguments are passed to `execute` unvalidated.
   */
  input?: ToolInputSchema<TInput>;
  /**
   * JSON Schema of the arguments sent to the Model; takes precedence over `input.toJSONSchema()`.
   * @default undefined — `input.toJSONSchema()` when available, else an empty object schema.
   */
  jsonSchema?: JsonSchema;
  /**
   * Activity Indicator label shown while the tool runs, or a function computing it from the input.
   * @default undefined — no label; a function that throws or returns `""` also yields none.
   */
  activityLabel?: string | ((input: TInput) => string);
  /** Runs the tool with validated input and the per-request context. */
  execute: (input: TInput, ctx: TCtx) => MaybePromise<TOutput>;
  /** Builds the tool-result summary shown to the client from the raw output. */
  summarize?: (result: TOutput) => string;
}

/**
 * Strongly typed, validated AI tool created via `defineTool`.
 * `TInput` and `TOutput` appear only in covariant positions and `TCtx` only in contravariant
 * positions so any `DefinedTool<SpecificIn, SpecificOut, unknown>` is assignable to
 * `DefinedTool<unknown, unknown, SpecificCtx>` without `any`.
 */
export interface DefinedTool<TInput = unknown, TOutput = unknown, TCtx = unknown> {
  /** Tool name the Model calls. */
  readonly name: string;
  /** Description sent to the Model. */
  readonly description?: string;
  /** JSON Schema of the arguments. */
  readonly jsonSchema: JsonSchema;
  /** Alias of {@link DefinedTool.jsonSchema} for tool-definition formats that use `parameters`. */
  readonly parameters: JsonSchema;
  /**
   * Computes the Activity Indicator label for a call.
   * @param input - Tool arguments.
   * @returns The label, or `undefined` when there is none.
   */
  resolveActivityLabel(input: unknown): string | undefined;
  /**
   * Validates raw arguments with the `input` schema.
   * @param raw - Raw tool arguments.
   * @returns Resolves to the validated input; rejects with an `Error` listing the issues.
   */
  validate(raw: unknown): Promise<TInput>;
  /**
   * Validates raw arguments, then runs `execute`.
   * @param raw - Raw tool arguments.
   * @param ctx - Per-request context.
   * @returns Resolves to the tool output.
   */
  run(raw: unknown, ctx: TCtx): Promise<TOutput>;
  /**
   * Alias of {@link DefinedTool.run}.
   * @param raw - Raw tool arguments.
   * @param ctx - Per-request context.
   * @returns Resolves to the tool output.
   */
  execute(raw: unknown, ctx: TCtx): Promise<TOutput>;
  /**
   * Builds the tool-result summary shown to the client.
   * @param result - Raw tool output.
   * @returns The summary.
   */
  summarize?(result: unknown): string;
}

const DEFAULT_OBJECT_SCHEMA: JsonSchema = { type: "object", properties: {} };

function isStandardSchema<T>(schema: ToolInputSchema<T>): schema is StandardSchemaV1<T> {
  return (
    typeof schema === "object" &&
    schema !== null &&
    "~standard" in schema &&
    typeof schema["~standard"] === "object" &&
    schema["~standard"] !== null &&
    typeof schema["~standard"].validate === "function"
  );
}

function isZodLikeSchema<T>(schema: ToolInputSchema<T>): schema is ZodLikeSchema<T> {
  return (
    typeof schema === "object" &&
    schema !== null &&
    "safeParse" in schema &&
    typeof schema.safeParse === "function"
  );
}

function formatValidationError(toolName: string, err: unknown): Error {
  if (err instanceof Error) {
    return err;
  }
  if (typeof err === "string" && err.length > 0) {
    return new Error(err);
  }
  if (typeof err === "object" && err !== null && "issues" in err) {
    const issues = (err as { issues?: unknown }).issues;
    if (Array.isArray(issues) && issues.length > 0) {
      const messages = issues
        .map((issue) =>
          typeof issue === "object" && issue !== null && typeof (issue as { message?: unknown }).message === "string"
            ? (issue as { message: string }).message
            : null,
        )
        .filter((msg): msg is string => msg !== null && msg.length > 0);
      if (messages.length > 0) {
        return new Error(messages.join("; "));
      }
    }
  }
  return new Error(`Invalid arguments for tool "${toolName}".`);
}

function resolveJsonSchema<T>(opts: DefineToolOptions<T, unknown, unknown>): JsonSchema {
  if (opts.jsonSchema !== undefined) {
    return opts.jsonSchema;
  }
  if (opts.input !== undefined && isZodLikeSchema(opts.input) && typeof opts.input.toJSONSchema === "function") {
    return opts.input.toJSONSchema();
  }
  return DEFAULT_OBJECT_SCHEMA;
}

/**
 * Returns `true` when `value` was created by `defineTool(...)`.
 *
 * @typeParam TCtx - Context type the tool expects.
 * @param value - Any value, such as an entry of a mixed tool list.
 * @returns Whether `value` is a {@link DefinedTool}.
 * @example
 * ```ts
 * import { isDefinedTool } from "@pelen/kit/ai";
 *
 * declare const tools: readonly unknown[];
 *
 * const names = tools.filter((tool) => isDefinedTool(tool)).map((tool) => tool.name);
 * ```
 */
export function isDefinedTool<TCtx = unknown>(
  value: unknown,
): value is DefinedTool<unknown, unknown, TCtx> {
  return (
    typeof value === "object" &&
    value !== null &&
    (value as Record<symbol, unknown>)[DEFINED_TOOL_BRAND] === true
  );
}

/**
 * Defines a validated, framework-agnostic AI tool supporting Zod v4 (`safeParse` + `toJSONSchema`),
 * Standard Schema v1 (`~standard.validate`), or raw JSON Schema with optional dynamic activity labels.
 *
 * Pass an `input` schema to infer the input type, or omit it and declare the input type on
 * `execute` together with a `jsonSchema`.
 *
 * @typeParam TSchema - Zod-like or Standard Schema v1 validator.
 * @typeParam TInput - Input type when no `input` schema is given.
 * @typeParam TOutput - Tool output type.
 * @typeParam TCtx - Per-request context passed to `execute`.
 * @param opts - Name, description, schema, activity label, handler and summary function.
 * @returns A Defined Tool for `createChatHandler`, `createChatEngine` or {@link AgentDefinitionOptions.tools}.
 * @remarks Throws a `TypeError` when `name` is empty. Validation failures reject `run` with a
 * plain `Error` whose message joins the schema issues.
 * @example
 * ```ts
 * import { defineTool } from "@pelen/kit/ai";
 * import { z } from "zod";
 *
 * const getWeather = defineTool({
 *   name: "get_weather",
 *   description: "Current weather for a city.",
 *   input: z.object({ city: z.string().min(1) }),
 *   activityLabel: (input) => `Checking weather in ${input.city}`,
 *   execute: async ({ city }) => {
 *     const response = await fetch(`https://example.com/weather?city=${encodeURIComponent(city)}`);
 *     return (await response.json()) as { tempC: number };
 *   },
 *   summarize: (result) => `${result.tempC} °C`,
 * });
 * ```
 */
export function defineTool<
  TSchema extends ToolInputSchema<unknown>,
  TOutput = unknown,
  TCtx = unknown,
>(
  opts: Omit<DefineToolOptions<InferToolInput<TSchema>, TOutput, TCtx>, "input"> & {
    input: TSchema;
  },
): DefinedTool<InferToolInput<TSchema>, TOutput, TCtx>;
export function defineTool<TInput = unknown, TOutput = unknown, TCtx = unknown>(
  opts: Omit<DefineToolOptions<TInput, TOutput, TCtx>, "input"> & { input?: undefined },
): DefinedTool<TInput, TOutput, TCtx>;
export function defineTool<TInput = unknown, TOutput = unknown, TCtx = unknown>(
  opts: DefineToolOptions<TInput, TOutput, TCtx>,
): DefinedTool<TInput, TOutput, TCtx> {
  if (typeof opts.name !== "string" || opts.name.trim().length === 0) {
    throw new TypeError("defineTool requires a non-empty tool name.");
  }

  const schema = resolveJsonSchema(opts as DefineToolOptions<TInput, unknown, unknown>);

  async function validate(raw: unknown): Promise<TInput> {
    if (opts.input === undefined) {
      return raw as TInput;
    }
    if (isStandardSchema(opts.input)) {
      const outcome = await opts.input["~standard"].validate(raw);
      if ("issues" in outcome && outcome.issues !== undefined) {
        throw formatValidationError(opts.name, { issues: outcome.issues });
      }
      return outcome.value;
    }
    if (isZodLikeSchema(opts.input)) {
      const outcome = opts.input.safeParse(raw);
      if (!outcome.success) {
        throw formatValidationError(opts.name, outcome.error);
      }
      return outcome.data;
    }
    return raw as TInput;
  }

  function resolveActivityLabel(input: unknown): string | undefined {
    const label = opts.activityLabel;
    if (label === undefined) {
      return undefined;
    }
    if (typeof label === "string") {
      return label.length > 0 ? label : undefined;
    }
    try {
      const computed = label(input as TInput);
      return typeof computed === "string" && computed.length > 0 ? computed : undefined;
    } catch {
      return undefined;
    }
  }

  async function run(raw: unknown, ctx: TCtx): Promise<TOutput> {
    const validated = await validate(raw);
    return await opts.execute(validated, ctx);
  }

  const tool: DefinedTool<TInput, TOutput, TCtx> = {
    name: opts.name,
    ...(opts.description !== undefined ? { description: opts.description } : {}),
    jsonSchema: schema,
    parameters: schema,
    resolveActivityLabel,
    validate,
    run,
    execute: run,
    ...(opts.summarize !== undefined
      ? { summarize: (result: unknown) => opts.summarize!(result as TOutput) }
      : {}),
  };

  Object.defineProperty(tool, DEFINED_TOOL_BRAND, {
    value: true,
    enumerable: false,
    configurable: false,
    writable: false,
  });

  return tool;
}

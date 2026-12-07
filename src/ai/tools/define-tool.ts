import type { JsonSchema } from "../types.js";

type MaybePromise<T> = T | Promise<T>;

const TOOL_MEDIA_RESULT_BRAND = Symbol.for("pelen.ai.toolMediaResult");
const DEFINED_TOOL_BRAND = Symbol.for("pelen.ai.definedTool");

export type ToolMediaKind = "image" | "video" | "audio";

/** Structural media item returned by a tool via `toolMediaResult`. */
export interface ToolMediaItem {
  readonly type?: "media";
  readonly id?: string;
  readonly kind: ToolMediaKind;
  readonly url: string;
  readonly alt?: string;
  readonly title?: string;
  readonly mimeType?: string;
  readonly poster?: string;
  readonly width?: number;
  readonly height?: number;
  readonly durationSec?: number;
  readonly meta?: Readonly<Record<string, string | number>>;
}

/** Branded tool return value carrying LLM-safe `data` and client-bound `media`. */
export interface ToolMediaResult<T = unknown> {
  readonly data: T;
  readonly media: readonly ToolMediaItem[];
  readonly summary?: string;
}

/**
 * Tags structured tool output with client-visible media items. The chat engine emits validated
 * `media` events to the client while serializing only `data` back to the LLM.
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

/** Returns `true` when `value` was created with `toolMediaResult(...)`. */
export function isToolMediaResult(value: unknown): value is ToolMediaResult {
  return (
    typeof value === "object" &&
    value !== null &&
    (value as Record<symbol, unknown>)[TOOL_MEDIA_RESULT_BRAND] === true
  );
}

/** Structural duck-type for Zod v3/v4 schemas without importing Zod at runtime. */
export interface ZodLikeSchema<T = unknown> {
  safeParse(input: unknown): { success: true; data: T } | { success: false; error: unknown };
  toJSONSchema?(): JsonSchema;
}

/** Standard Schema v1 validation issue. */
export interface StandardSchemaIssue {
  readonly message: string;
  readonly path?: ReadonlyArray<PropertyKey | { readonly key: PropertyKey }>;
}

/** Structural duck-type for Standard Schema v1 validators (`~standard`). */
export interface StandardSchemaV1<T = unknown> {
  readonly "~standard": {
    readonly version: 1;
    readonly vendor: string;
    readonly validate: (
      value: unknown,
    ) => MaybePromise<
      | { readonly value: T; readonly issues?: undefined }
      | { readonly issues: readonly StandardSchemaIssue[] }
    >;
  };
}

export type ToolInputSchema<T = unknown> = ZodLikeSchema<T> | StandardSchemaV1<T>;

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

export interface DefineToolOptions<TInput = unknown, TOutput = unknown, TCtx = unknown> {
  name: string;
  description?: string;
  input?: ToolInputSchema<TInput>;
  jsonSchema?: JsonSchema;
  activityLabel?: string | ((input: TInput) => string);
  execute: (input: TInput, ctx: TCtx) => MaybePromise<TOutput>;
  summarize?: (result: TOutput) => string;
}

/**
 * Strongly typed, validated AI tool created via `defineTool`.
 * `TInput` and `TOutput` appear only in covariant positions and `TCtx` only in contravariant
 * positions so any `DefinedTool<SpecificIn, SpecificOut, unknown>` is assignable to
 * `DefinedTool<unknown, unknown, SpecificCtx>` without `any`.
 */
export interface DefinedTool<TInput = unknown, TOutput = unknown, TCtx = unknown> {
  readonly name: string;
  readonly description?: string;
  readonly jsonSchema: JsonSchema;
  readonly parameters: JsonSchema;
  resolveActivityLabel(input: unknown): string | undefined;
  validate(raw: unknown): Promise<TInput>;
  run(raw: unknown, ctx: TCtx): Promise<TOutput>;
  execute(raw: unknown, ctx: TCtx): Promise<TOutput>;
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

/** Returns `true` when `value` was created by `defineTool(...)`. */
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

import { z } from "zod";
import type { ZodStructuredSchema } from "./types.js";

/**
 * Converts a Zod v4 schema into a `pelen/ai`-compatible `StructuredSchema<T>` using
 * Draft-07 JSON Schema generation and `safeParse` validation.
 */
export function zodStructuredSchema<TSchema extends z.ZodType>(
  schema: TSchema,
  name: string,
): ZodStructuredSchema<z.output<TSchema>> {
  if (typeof name !== "string" || name.trim().length === 0) {
    throw new TypeError("zodStructuredSchema requires a non-empty schema name.");
  }
  const jsonSchema = z.toJSONSchema(schema, {
    target: "draft-7",
    io: "input",
  }) as Record<string, unknown>;

  return {
    name,
    jsonSchema,
    validate(raw: unknown): z.output<TSchema> {
      const parsed = schema.safeParse(raw);
      if (!parsed.success) {
        throw parsed.error;
      }
      return parsed.data;
    },
  };
}

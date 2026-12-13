import { z } from "zod";
import type { ZodStructuredSchema } from "./types.js";

/**
 * Converts a Zod v4 schema into a Structured Output schema accepted by `Router.completeObject`.
 *
 * The JSON Schema is generated from the schema's input type as Draft-07, and `validate` runs
 * `safeParse`, returning the parsed output.
 *
 * @typeParam TSchema - Zod schema type.
 * @param schema - Zod v4 schema describing the expected object.
 * @param name - Non-empty schema name sent to the provider.
 * @returns A {@link ZodStructuredSchema} whose `validate` throws the `ZodError` on invalid output.
 * @remarks Requires the Optional Peer `zod`. Throws a `TypeError` when `name` is empty or
 * whitespace.
 * @example
 * ```ts
 * import { z } from "zod";
 * import { anthropic, pelen } from "@pelen/kit/ai";
 * import { zodStructuredSchema } from "@pelen/kit/rpc";
 *
 * const Recipe = z.object({ title: z.string(), minutes: z.number().int() });
 * const router = pelen().use(anthropic({ defaultModel: "claude-sonnet-5-5" })).build();
 *
 * const { value } = await router.completeObject({
 *   schema: zodStructuredSchema(Recipe, "recipe"),
 *   messages: [{ role: "user", content: "Suggest a quick pasta recipe." }],
 * });
 * console.log(value.title, value.minutes);
 * ```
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

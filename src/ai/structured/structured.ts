import { isNonResponseFormatCapabilityError, PelenError } from "../errors.js";
import { cancellable, checkDeadline } from "../router/deadline.js";
import type { Deadline } from "../router/deadline.js";
import { extractJson } from "./json.js";
import type {
  Completion,
  CompletionRequest,
  Route,
  StructuredCompletion,
  StructuredMode,
  StructuredRequest,
  StructuredSchema,
} from "../types.js";

/**
 * Every structured-output mode the Router accepts, in its default fallback order
 * (`json_schema` → `json_object` → `prompt`). Internal: shared with `@pelen/kit/testing`, not part
 * of the public `@pelen/kit/ai` surface.
 *
 * @example
 * ```ts
 * const valid = request.modes?.every((mode) => MODES.includes(mode)) ?? true;
 * ```
 */
export const MODES: readonly StructuredMode[] = ["json_schema", "json_object", "prompt"];
export type StructuredCapabilityMemo = Map<string, Set<StructuredMode>>;
export type StructuredRouteExecutor<T> = (
  execute: (
    route: Route,
    attempt: (request: CompletionRequest) => Promise<Completion>,
    deadline: Deadline,
  ) => Promise<StructuredCompletion<T>>,
) => Promise<StructuredCompletion<T>>;

/**
 * Validates one structured-output completion like the Router does: extracts JSON from `text`
 * (trimmed; a single ` ```json ` fence is unwrapped), then runs `schema.validate` cancellably,
 * re-checking the deadline and caller signal around every step. Internal: shared with
 * `@pelen/kit/testing`, not part of the public `@pelen/kit/ai` surface.
 *
 * @param schema - The caller's schema; its `validate` result becomes the returned value.
 * @param text - Raw completion text to parse.
 * @param route - Route reported on any resulting error.
 * @param deadline - The Router deadline governing this attempt.
 * @param callerSignal - Optional caller abort signal, checked alongside the deadline.
 * @returns The value returned by `schema.validate`.
 * @throws {PelenError} `invalid_output` when the text is not JSON or `schema.validate` rejects;
 *   the deadline's timeout/abort error when the deadline expires or `callerSignal` aborts.
 *
 * @example
 * ```ts
 * const value = await validateOutput(schema, completion.text, completion.route, deadline, signal);
 * ```
 */
export async function validateOutput<T>(
  schema: StructuredSchema<T>,
  text: string,
  route: Route,
  deadline: Deadline,
  callerSignal?: AbortSignal,
): Promise<T> {
  checkDeadline(deadline, callerSignal, route);
  let parsed: unknown;
  try {
    parsed = extractJson(text);
  } catch {
    checkDeadline(deadline, callerSignal, route);
    throw new PelenError("invalid_output", { route });
  }
  checkDeadline(deadline, callerSignal, route);
  try {
    const value = await cancellable(async () => {
      checkDeadline(deadline, callerSignal, route);
      return await schema.validate(parsed);
    }, deadline.signal);
    checkDeadline(deadline, callerSignal, route);
    return value;
  } catch {
    checkDeadline(deadline, callerSignal, route);
    throw new PelenError("invalid_output", { route });
  }
}

export async function completeStructured<T>(
  request: StructuredRequest<T>,
  execute: StructuredRouteExecutor<T>,
  memo: StructuredCapabilityMemo,
): Promise<StructuredCompletion<T>> {
  const { schema, modes = MODES, ...base } = request;
  if (!modes.length || modes.some(mode => !MODES.includes(mode))) throw new PelenError("invalid_request");
  return execute(async (route, attempt, deadline) => {
    const key = JSON.stringify([route.provider, route.model]);
    for (const mode of modes) {
      if (memo.get(key)?.has(mode) ?? false) continue;
      const prepared: CompletionRequest = mode === "json_schema"
        ? { ...base, responseFormat: { type: "json_schema", name: schema.name, schema: schema.jsonSchema } }
        : {
            ...base,
            messages: [...base.messages, { role: "user", content: "Return only valid JSON matching this schema: " + JSON.stringify(schema.jsonSchema) }],
            ...(mode === "json_object" ? { responseFormat: { type: "json_object" } } : {}),
          };
      let completion: Completion;
      try {
        completion = await attempt(prepared);
      } catch (error) {
        if (
          mode === "prompt" ||
          !(error instanceof PelenError) ||
          error.code !== "unsupported_capability" ||
          isNonResponseFormatCapabilityError(error)
        ) {
          throw error;
        }
        let unsupported = memo.get(key);
        if (!unsupported) {
          unsupported = new Set();
          memo.set(key, unsupported);
        }
        unsupported.add(mode);
        continue;
      }
      const value = await validateOutput(schema, completion.text, completion.route, deadline, request.signal);
      return { completion, mode, value };
    }
    throw new PelenError("unsupported_capability", { route });
  });
}

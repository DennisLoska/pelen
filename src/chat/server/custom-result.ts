import type { CustomPart } from "../custom-part.js";

const brand: unique symbol = Symbol.for("@pelen/kit/tool-custom-result") as never;

/**
 * Branded tool return value pairing model-facing structured `data` with
 * application-defined {@link CustomPart} display snapshots emitted to the client.
 *
 * Construct instances with {@link toolCustomResult} so plain tool return values
 * containing `data` and `parts` properties are never mistaken for this envelope.
 *
 * @typeParam T - Type of the wrapped tool output, optionally including media.
 */
export interface ToolCustomResult<T = unknown> {
  /** Non-enumerable marker distinguishing the wrapper from ordinary tool output. */
  readonly [brand]: true;
  /** Tool output whose inner payload becomes the model-facing `role: "tool"` message. */
  readonly data: T;
  /** Client-safe display snapshots checked individually after the result passes the tool Guardrails. */
  readonly parts: readonly CustomPart[];
  /**
   * Client-visible `tool_result` summary. When a Guardrail transforms the tool output,
   * the loop stops selecting either supplied summary automatically and omits this
   * field from the `tool.summarize` input. The summarizer must return client-safe
   * text even though the original media summary can remain at `result.data.summary`.
   *
   * @default undefined
   */
  readonly summary?: string;
}

/**
 * Wraps structured tool output with client-visible {@link CustomPart} display snapshots.
 *
 * The wrapper copies the array shallowly. The Tool Loop unwraps any inner
 * {@link toolMediaResult} and runs the after-tool Guardrails on the model payload.
 * A block suppresses the returned media and Custom Parts. Otherwise the loop emits
 * media with checked URLs, then each accepted Custom Part in order, then `tool_result`.
 *
 * An after-tool transformation replaces the model payload and disables automatic
 * use of both supplied summaries. The loop calls `tool.summarize`, if configured,
 * with a new wrapper that omits the outer summary but keeps the parts. An inner
 * media result still carries its original `result.data.summary`. Return client-safe
 * text instead of forwarding that field verbatim. If no summary applies, the
 * serialized model payload supplies the event summary.
 *
 * @typeParam T - Type of the wrapped tool output.
 * @param data - Result for the model, optionally wrapped with {@link toolMediaResult}.
 * @param parts - Client-safe snapshots validated individually at emission time.
 * @param summary - Client-safe text that takes precedence over the tool summarizer and media
 * summary for an untransformed payload. Event summaries are limited to 200 UTF-16 code units.
 * @returns A branded {@link ToolCustomResult} recognized by {@link isToolCustomResult} and the tool loop.
 * @example
 * ```ts
 * import { toolCustomResult } from "@pelen/kit/chat/server";
 *
 * const result = toolCustomResult(
 *   { status: "ready", progress: 100 },
 *   [{ type: "custom", id: "job-1", kind: "demo.job_status", data: { pct: 100 } }],
 *   "Job complete",
 * );
 * ```
 */
export function toolCustomResult<T>(
  data: T,
  parts: readonly CustomPart[],
  summary?: string,
): ToolCustomResult<T> {
  const result: Record<PropertyKey, unknown> =
    summary !== undefined
      ? { data, parts: [...parts], summary }
      : { data, parts: [...parts] };
  Object.defineProperty(result, brand, {
    value: true,
    enumerable: false,
    configurable: false,
    writable: false,
  });
  return result as unknown as ToolCustomResult<T>;
}

/**
 * Checks for the brand and fields of a {@link ToolCustomResult}.
 *
 * Inspects own data descriptors for the brand, `data`, the `parts` array and any
 * optional `summary`. Reflection failures return `false`. This shape check cannot
 * prove origin. The Tool Loop validates individual parts at emission time.
 *
 * @param value - Candidate value returned by a tool.
 * @returns `true` if `value` carries the {@link ToolCustomResult} brand and own data fields.
 * @example
 * ```ts
 * import { isToolCustomResult, toolCustomResult } from "@pelen/kit/chat/server";
 *
 * const wrapped = toolCustomResult({ ok: true }, []);
 * if (isToolCustomResult(wrapped)) {
 *   console.log(wrapped.parts.length);
 * }
 * ```
 */
export function isToolCustomResult(value: unknown): value is ToolCustomResult {
  if (typeof value !== "object" || value === null) {
    return false;
  }
  try {
    const brandDescriptor = Object.getOwnPropertyDescriptor(value, brand);
    if (
      brandDescriptor === undefined ||
      !Object.hasOwn(brandDescriptor, "value") ||
      brandDescriptor.value !== true
    ) {
      return false;
    }
    if (!Object.hasOwn(value, "data")) {
      return false;
    }
    const dataDescriptor = Object.getOwnPropertyDescriptor(value, "data");
    if (dataDescriptor === undefined || !Object.hasOwn(dataDescriptor, "value")) {
      return false;
    }
    const partsDescriptor = Object.getOwnPropertyDescriptor(value, "parts");
    if (
      partsDescriptor === undefined ||
      !Object.hasOwn(partsDescriptor, "value") ||
      !Array.isArray(partsDescriptor.value)
    ) {
      return false;
    }
    const summaryDescriptor = Object.getOwnPropertyDescriptor(value, "summary");
    if (
      summaryDescriptor !== undefined &&
      (!Object.hasOwn(summaryDescriptor, "value") ||
        (summaryDescriptor.value !== undefined && typeof summaryDescriptor.value !== "string"))
    ) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

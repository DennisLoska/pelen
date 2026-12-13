import type { CustomPart } from "../custom-part.js";

const brand: unique symbol = Symbol.for("@pelen/kit/tool-custom-result") as never;

/**
 * Branded tool return value pairing model-facing structured `data` with
 * application-defined {@link CustomPart} display snapshots emitted to the client.
 *
 * Construct instances with {@link toolCustomResult} so plain tool return values
 * containing `data` and `parts` properties are never mistaken for this envelope.
 *
 * @typeParam T Type of the model-facing payload serialized back to the LLM.
 */
export interface ToolCustomResult<T = unknown> {
  readonly [brand]: true;
  /** Model-facing structured output serialized into the `role: "tool"` message. */
  readonly data: T;
  /** Application-defined display parts emitted to the client if the tool succeeds. */
  readonly parts: readonly CustomPart[];
  /**
   * Optional short client-visible summary for the `tool_result` event.
   *
   * @default undefined
   */
  readonly summary?: string;
}

/**
 * Wraps structured tool output with client-visible {@link CustomPart} display snapshots.
 *
 * The chat tool loop validates and emits each part in `parts` after tool guardrails allow
 * the result, while serializing only `data` back to the language model.
 *
 * @typeParam T Type of the model-facing payload serialized back to the LLM.
 * @param data Model-facing payload serialized into the tool result message (may itself be a `ToolMediaResult`).
 * @param parts Ordered list of {@link CustomPart} snapshots to emit to the client on success.
 * @param summary Optional short client-visible summary for the `tool_result` event.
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
 * Checks whether an unknown value is a branded {@link ToolCustomResult} created by
 * {@link toolCustomResult}.
 *
 * Uses own-property descriptor inspection inside a `try/catch` so revoked proxies and
 * objects with throwing getters safely return `false` without invoking user accessors.
 *
 * @param value Candidate value returned by a tool.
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

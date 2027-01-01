import { findCustomScorer, type EvalCustomScorerDescriptor } from "./custom-scorers.js";

/**
 * Real source code of one Eval Scorer, read from the module that the server runs.
 */
export interface EvalScorerSource {
  /** Registry key of the scorer: the Custom Scorer registration key or the built-in kind. */
  key: string;
  /** File name without any directory, such as `"reply-quality.ts"`. */
  filename: string;
  /** Language of the code. */
  language: "ts" | "js";
  /** Source code; for `"app"` sources exactly the text of the file when it was loaded. */
  code: string;
  /** Lowercase hex SHA-256 of `code` encoded as UTF-8. */
  sha256: string;
  /** `"app"` for the host's own Custom Scorers, `"builtin"` for scorers that ship with the kit. */
  origin: "app" | "builtin";
}

/**
 * Everything about an {@link EvalScorerSource} except its code, as listed on a Custom Scorer Descriptor.
 */
export type EvalScorerSourceInfo = Omit<EvalScorerSource, "code">;

/**
 * Returns the key to read a scorer's source with, following the server registry's precedence.
 *
 * @param spec - Scorer specification fields (`id`, `kind`, and `config`) to resolve.
 * @param descriptors - Registered Custom Scorer Descriptors, or `undefined` when they are unknown.
 * @returns The key of the matching Custom Scorer or the built-in kind, or `undefined` when the
 *   matching Custom Scorer exposes no source, a `custom` spec matches nothing or `descriptors` is
 *   `undefined`, since a Custom Scorer may then override the built-in kind.
 * @example
 * ```ts
 * import { scorerSourceKey } from "@pelen/kit/eval";
 *
 * console.log(scorerSourceKey({ id: "fast", kind: "latency_budget" }, [])); // "latency_budget"
 * ```
 */
export function scorerSourceKey(
  spec: Parameters<typeof findCustomScorer>[0],
  descriptors: readonly EvalCustomScorerDescriptor[] | undefined,
): string | undefined {
  if (descriptors === undefined) {
    return undefined;
  }
  const descriptor = findCustomScorer(spec, descriptors)?.descriptor;
  if (descriptor !== undefined) {
    return descriptor.source?.key;
  }
  return spec.kind === "custom" ? undefined : spec.kind;
}

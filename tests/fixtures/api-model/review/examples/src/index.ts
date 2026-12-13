/**
 * Doc Example compiler fixtures (T1c fix 2). `lib/` is generated from `src/` with
 * `tsc --declaration --emitDeclarationOnly --declarationMap`.
 *
 * @packageDocumentation
 */

/**
 * Result of a tool call (its name differs from {@link toolResult} only in casing).
 * @example
 * ```ts
 * import type { ToolResult } from "@fixture/examples";
 *
 * const caseUpper: ToolResult = { value: "one" };
 * ```
 */
export interface ToolResult {
  /** Wrapped value. */
  value: number;
}

/**
 * Wraps a value as a tool result.
 * @param value - Value to wrap.
 * @returns The wrapped value.
 * @example
 * ```ts
 * import { toolResult } from "@fixture/examples";
 *
 * const caseLower: string = toolResult(1);
 * ```
 */
export function toolResult(value: number): ToolResult {
  return { value };
}

/** Members whose example file names are easy to get wrong. */
export interface PathCommands {
  /**
   * SVG path data.
   * @example
   * ```ts
   * const memberD: number = "M0 0";
   * ```
   */
  d: string;
  /**
   * Name with a space.
   * @example
   * ```ts
   * const spaced: number = "x y";
   * ```
   */
  "x y": string;
  /**
   * Name with an underscore.
   * @example
   * ```ts
   * const underscored: number = "x_y";
   * ```
   */
  x_y: string;
}

/**
 * Examples that augment global or module scope.
 * @example
 * ```ts
 * declare global {
 *   interface Window { leakedFlag: number }
 * }
 * ```
 * @example
 * ```ts
 * declare module "@fixture/examples" {
 *   interface ToolResult { leakedField: string }
 * }
 * ```
 */
export const augmenting = 1;

/**
 * Reads what the augmentations would add.
 * @example
 * ```ts
 * import type { ToolResult } from "@fixture/examples";
 *
 * declare const result: ToolResult;
 * const flag: number = window.leakedFlag;
 * const field: string = result.leakedField;
 * ```
 */
export const leakReader = 2;

/**
 * Imports a type without `import type`.
 * @example
 * ```ts
 * import { ToolResult } from "@fixture/examples";
 *
 * declare const plain: ToolResult;
 * ```
 */
export const verbatimImport = 3;

/**
 * Imports the stylesheet export, then a misspelled one.
 * @example
 * ```ts
 * import "@fixture/examples/theme.css";
 * ```
 * @example
 * ```ts
 * import "@fixture/examples/them.css";
 * ```
 */
export const stylesheet = 4;

/**
 * Documented above line comments that the declaration file drops.
 * @example
 * ```ts
 * const mappedThroughComments: number = "nope";
 * ```
 */
// A line comment between the doc comment and the declaration.
// Another one, so the old offset is off by two.
export function mapped(): void {}

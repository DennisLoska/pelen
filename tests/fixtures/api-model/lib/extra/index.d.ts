export { createWidget, format as formatValue } from "../core/fns.js";
export type { ClassValue } from "clsx";
/**
 * Doubles a number.
 *
 * @param n - Input value.
 * @returns Twice `n`.
 * @example
 * ```ts
 * import { double } from "@fixture/kit/extra";
 *
 * const four: number = double(2);
 * ```
 */
export declare function double(n: number): number;

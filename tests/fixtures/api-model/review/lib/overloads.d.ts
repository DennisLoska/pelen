/** Runs things. */
export interface Runner {
    run(a: number): void;
    /**
     * Runs with two values.
     *
     * @param a - First value.
     * @param b - Second value.
     */
    run(a: number, b: number): void;
}
/** Parse failure. */
export declare class ParseError extends Error {
}
/** Radix failure. */
export declare class RadixError extends Error {
}
/**
 * Parses text.
 *
 * @param text - Text to parse.
 * @returns The number.
 * @throws {@link ParseError} when the text is empty.
 * @example First
 * ```ts
 * import { parse } from "@fixture/review";
 *
 * parse("1");
 * ```
 */
export declare function parse(text: string): number;
/**
 * Parses text with a radix.
 *
 * @param radix - Radix.
 * @returns The number.
 * @throws {@link ParseError} when the text is empty.
 * @throws {@link RadixError} when the radix is invalid.
 * @example First
 * ```ts
 * import { parse } from "@fixture/review";
 *
 * parse("1");
 * ```
 * @example Second
 * ```ts
 * import { parse } from "@fixture/review";
 *
 * parse("1", 10);
 * ```
 */
export declare function parse(text: string, radix: number): number;
/**
 * Shows a titled example.
 *
 * @example
 * Multi-line
 * title text
 * ```ts
 * import { titled } from "@fixture/review";
 *
 * titled();
 * ```
 */
export declare function titled(): void;

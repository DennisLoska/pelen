/** Replacement target. */
export interface Plain {
    /** Replacement field. */
    a: string;
}
/**
 * Deprecated with a labeled symbol link.
 *
 * @deprecated Use {@link Plain | the plain type}.
 */
export declare const oldLabeled: number;
/**
 * Deprecated with a labeled member link.
 *
 * @deprecated Use {@link Plain.a | its field}.
 */
export declare const oldMember: number;
/**
 * Deprecated with a URL link.
 *
 * @deprecated See {@link https://example.com}.
 */
export declare const oldUrl: number;
/**
 * Deprecated without a replacement.
 *
 * @deprecated Do not use.
 */
export declare const oldVague: number;
/**
 * Has an unterminated example fence.
 *
 * @example
 * ```ts
 * unterminated();
 */
export declare function unterminated(): void;
/** Renders `{{@index}}` inside a code span. */
export declare const codeSpanTag: string;
/** Uses a bare {@index} inline tag. */
export declare const bareInlineTag: string;
/** Renders \`{@index}\` with escaped backticks. */
export declare const escapedBacktickTag: string;
/** Renders \\`{{@index}}` after an escaped backslash. */
export declare const evenBackslashCodeSpanTag: string;
/** Closes `a\` before {@index}` inside prose. */
export declare const trailingBackslashCodeSpanTag: string;
/** Resolves \`{@link Plain}\` and ignores \\`{@link Plain}` as code. */
export declare const escapedBacktickLinks: string;
export {};

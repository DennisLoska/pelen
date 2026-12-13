export declare function noSummary(): void;
/**
 * Does a thing
 *
 * @example
 * ```ts
 * import { noPeriod } from "@fixture/kit/core";
 *
 * noPeriod();
 * ```
 */
export declare function noPeriod(): void;
/**
 * Joins values.
 *
 * @param a - First value.
 * @param c - Stale name.
 * @returns The joined text.
 * @example
 * ```ts
 * import { missingParam } from "@fixture/kit/core";
 *
 * missingParam("a", 1);
 * ```
 */
export declare function missingParam(a: string, b: number): string;
/**
 * Does nothing.
 *
 * @returns Nothing.
 * @example
 * ```ts
 * import { voidWithReturns } from "@fixture/kit/core";
 *
 * voidWithReturns();
 * ```
 */
export declare function voidWithReturns(): void;
/**
 * Reads a value.
 *
 * @example
 * ```ts
 * import { noReturns } from "@fixture/kit/core";
 *
 * noReturns();
 * ```
 */
export declare function noReturns(): string;
/**
 * Fails loudly.
 *
 * @throws Error when it fails.
 * @example
 * ```ts
 * import { badThrows } from "@fixture/kit/core";
 *
 * badThrows();
 * ```
 */
export declare function badThrows(): void;
/**
 * Fails with a non-error link.
 *
 * @throws {@link WidgetOptions} when it fails.
 * @example
 * ```ts
 * import { badThrowsNonError } from "@fixture/kit/core";
 *
 * badThrowsNonError();
 * ```
 */
export declare function badThrowsNonError(): void;
/**
 * Uses legacy tags.
 *
 * @since 1.0
 * @return Nothing.
 * @example
 * ```ts
 * import { badTag } from "@fixture/kit/core";
 *
 * badTag();
 * ```
 */
export declare function badTag(): void;
/**
 * Calls {@link nowhere} and {@link Hidden}.
 *
 * @example
 * ```ts
 * import { badLink } from "@fixture/kit/core";
 *
 * badLink();
 * ```
 */
export declare function badLink(): void;
/**
 * Old API.
 *
 * @deprecated
 * @example
 * ```ts
 * import { deprecatedNoReason } from "@fixture/kit/core";
 *
 * deprecatedNoReason();
 * ```
 */
export declare function deprecatedNoReason(): void;
/**
 * Hidden helper.
 *
 * @internal
 * @example
 * ```ts
 * import { internalFn } from "@fixture/kit/core";
 *
 * internalFn();
 * ```
 */
export declare function internalFn(): void;
/**
 * Has a bare example.
 *
 * @example
 * badExampleFence();
 */
export declare function badExampleFence(): void;
/**
 * Imports a foreign package.
 *
 * @example
 * ```ts
 * import { chunk } from "lodash";
 *
 * chunk([1], 1);
 * ```
 */
export declare function badExampleImport(): void;
/**
 * Has a broken example.
 *
 * @example
 * ```ts
 * import { badExampleCompile } from "@fixture/kit/core";
 * badExampleCompile(1);
 * ```
 */
export declare function badExampleCompile(): void;
interface Hidden {
    /** Hidden value. */
    value: number;
}
export {};

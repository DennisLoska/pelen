/** Model regression cases. @packageDocumentation */
import "./augment.js";

/** A pair of numbers. */
export interface Pair {
    /** First value. */
    a: number;
    /** Second value. */
    b: number;
}

/**
 * Takes part of a pair.
 * @param limit - Maximum count.
 */
export declare function take({ a }: Pair, limit: number): void;

/** Runs with no result. */
export declare function run(): void;
/**
 * Runs with a value from {@link MissingTarget}.
 * @param value - Input.
 * @returns The result.
 * @internal
 * @experimental
 * @since 1.0
 * @deprecated
 */
export declare function run(value: number): number;

/** Runs a job. */
export interface Runner {
    /** Runs with no result. */
    run(): void;
}

/** Uses the implicit constructor. */
export declare class ImplicitCtor {}
/** Hides its constructor. */
export declare class PrivateCtor { private constructor(); }
/** Requires a subclass. */
export declare abstract class AbstractBase {}
/** Inherits a public constructor. */
export declare class InheritedCtor extends AbstractBase {}
/** Restricts construction to subclasses. */
export declare class ProtectedCtor { protected constructor(); }
/** Inherits a protected constructor. */
export declare class InheritedProtected extends ProtectedCtor {}

/** Returns a callback or a count. */
export declare function choose(): () => string;
export declare function choose(count: number): number;

/** Returns a constructor or a conditional result. */
export declare function construct(): new () => Pair;
export declare function construct<T>(value: T): T extends string ? string : number;

/** The replacement. */
export declare function goodFn(): void;
/** Old operation. @deprecated Use {@link goodFn}. */
export declare function vagueOld(): void;
/** Old operation with a value. @deprecated No longer supported. */
export declare function vagueOld(value: number): void;
/** Old operation. @deprecated Use {@link goodFn}. */
export declare function clearOld(): void;
/** Old operation with a value. @deprecated Use `goodFn` instead. */
export declare function clearOld(value: number): void;

interface HiddenBase {
    /** Reads either type. @deprecated Use `fetch`. */
    read(): string | number;
    /** Fetches a value. */
    fetch(): string;
    fetch(index: number): number;
}

/** Reads only strings. */
interface Child extends HiddenBase {
    /** Reads a string. */
    read(): string;
}

export { Child };

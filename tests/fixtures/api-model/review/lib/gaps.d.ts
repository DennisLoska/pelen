/** Holder for member rule gaps. */
export interface Gadget {
    /** No period */
    label: string;
    /**
     * Runs once.
     *
     * @returns Nothing useful.
     */
    run(): void;
    /**
     * Flushes once.
     *
     * @returns Nothing useful.
     */
    flush(): Promise<void>;
    /**
     * Stops once.
     *
     * @throws Error when stopped twice.
     */
    stop(): void;
    /**
     * Starts once.
     *
     * @example
     * Plain text without a fence.
     */
    start(): string;
    /**
     * Computes a value.
     *
     * @returns The value.
     */
    compute(): number;
}
/** Options with empty or exclusion-only tags. */
export interface EmptyTagOptions {
    /**
     * Bare default.
     * @default
     */
    size?: number;
    /** Forbidden key. */
    gone?: never | undefined;
    /**
     * Valued default.
     * @default 3
     */
    count?: number;
}
/**
 * Has empty tags.
 *
 * @param x
 * @returns
 * @example
 * ```ts
 *
 * ```
 */
export declare function emptyTags(x: number): number;
/**
 * Uses tag aliases.
 *
 * @param value - Value.
 * @returns The value.
 * @template T
 * @beta
 * @alpha
 * @defaultValue 1
 * @since 1.0
 * @example
 * ```ts
 * import { aliasTags } from "@fixture/review";
 *
 * aliasTags(1);
 * ```
 */
export declare function aliasTags(value: number): number;
/**
 * Fails in a vague way.
 *
 * @throws Error when it fails.
 */
export declare function vagueThrows(): void;
/** Options whose defaults may continue on a second line. */
export interface ContinuationOptions {
    /**
     * Selected client.
     * @default undefined — no client is selected; with
     * <EvalLab client> it picks the first available one.
     */
    client?: unknown;
    /**
     * Retry count.
     * @default 3
     * Uses the documented retry count.
     */
    retries?: number;
}

import type { Widget, WidgetOptions } from "./types.js";
/** Default widget options. */
export declare const DEFAULT_OPTIONS: Readonly<WidgetOptions>;
/** Schema validating widget input. */
export declare const WidgetSchema: {
    shape: {
        name: string;
    };
    parse(input: unknown): Widget;
};
/**
 * Caches widgets.
 *
 * @example
 * ```ts
 * import { WidgetCache } from "@fixture/kit/core";
 *
 * const cache = new WidgetCache(10);
 * cache.clear();
 * ```
 */
export declare class WidgetCache {
    private store;
    /**
     * Creates a cache.
     *
     * @param size - Maximum entries.
     */
    constructor(size: number);
    /** Number of cached widgets. */
    get count(): number;
    /** Clears the cache. */
    clear(): void;
}

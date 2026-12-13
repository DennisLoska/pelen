/**
 * Amendment entry with an unresolved {@link NoSuchSymbol} link.
 *
 * @packageDocumentation
 */
/** Authorizer callback. */
export type AuthorizeFn = (req: string) => boolean;
/** Options for {@link NoSuchSymbol}. */
export interface AmendOptions {
    /** Authorizer. */
    authorize?: AuthorizeFn;
    /** Custom fetch. */
    fetch?: typeof fetch;
    /**
     * Handler mode.
     * @default {@link NoSuchSymbol}
     */
    mode?: string;
    /** Plain label. */
    label?: string;
    /** Must be omitted in this mode. */
    engine?: undefined;
    /** Forbidden key. */
    legacy?: never;
}
export {};

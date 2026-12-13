/** Exported base reused by both conditional branches; documented on its own page, never inlined. */
export interface ConditionalBase {
    /** Shared value. */
    shared: string;
}
type ContextOption<TCtx> = [Record<string, unknown>] extends [TCtx] ? ConditionalBase & {
    /** Builds the request context. */
    createContext?: (req: string) => TCtx;
} : ConditionalBase & {
    /** Builds the request context. */
    createContext: (req: string) => TCtx;
};
/** Options with a hidden conditional part. */
export type ConditionalOptions<TCtx = unknown> = {
    /** Endpoint path. */
    endpoint: string;
} & ContextOption<TCtx>;
type ModeOption<T> = [T] extends [string] ? {
    /** Not allowed for string contexts. */
    mode?: never;
} : {
    /** Selected mode. */
    mode?: "a" | "b";
};
/** Options whose hidden conditional declares `mode` in both branches. */
export type ModeOptions<T = unknown> = ModeOption<T>;
export {};

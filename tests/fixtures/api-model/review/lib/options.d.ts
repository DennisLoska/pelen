/** Default handler mode. */
export declare const DEFAULT_MODE: string;
/** Shared options of every handler. */
export interface SharedOptions {
    /** Shared tag. */
    tag?: string;
}
type Callback = (value: number) => void;
interface HiddenBase {
    /** Verbose logging. */
    verbose?: boolean;
}
interface EngineOptions<Ctx = undefined> {
    /** Pre-built engine. */
    engine: string;
    router?: undefined;
    /** Resolves the request context. */
    authorize?: (req: string) => Ctx | null;
    /** Called per value. */
    onValue?: Callback;
    /** Plain name. */
    name?: string;
    /** Either text or a thunk. */
    maybe?: string | (() => void);
    /** Custom fetch. */
    fetch?: typeof fetch;
}
interface RouterOptions<Ctx = undefined> extends HiddenBase {
    engine?: undefined;
    /** The router. */
    router: number;
    /** Resolves the request context. */
    authorize?: (req: string) => Ctx | null;
    /**
     * Handler mode.
     * @default {@link DEFAULT_MODE}
     */
    mode?: string;
}
type HiddenAlias = {
    /** Mixed flag. */
    mixed: boolean;
};
/** Options built from hidden interfaces. */
export type HandlerOptions<Ctx = undefined> = EngineOptions<Ctx> | RouterOptions<Ctx>;
/** Alias of a hidden interface. */
export type BareOptions = EngineOptions;
/** Hidden alias intersected with an exported interface. */
export type MixedOptions = HiddenAlias & SharedOptions;
/**
 * Uses `{@link SharedOptions}` literally and links {@link SharedOptions}.
 *
 * Links {@link Runner.run | a member} and {@link Runner.stale | a stale member}.
 */
export declare function linkSpans(): void;
declare const localValue: number;
declare function localFn(): void;
export { localValue as renamedValue, localFn as renamedFn };

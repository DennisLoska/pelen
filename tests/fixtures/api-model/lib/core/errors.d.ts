/** Failure codes of {@link KitError}. */
export type KitErrorCode = "denied" | "exhausted";
/** Base error of the fixture kit. */
export declare class KitError extends Error {
    /** Machine-readable failure code. */
    readonly code: KitErrorCode;
    /**
     * Creates a kit error.
     *
     * @param code - Failure code.
     */
    constructor(code: KitErrorCode);
}
/** Raised when {@link WidgetOptions.name | a name} is not allowed. */
export declare class NotAllowedError extends KitError {
    /** Creates the error. */
    constructor();
}

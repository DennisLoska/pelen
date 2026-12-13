/** Nested discriminated union. */
export type Nested = {
    kind: "a";
    /** Inner value. */
    inner: {
        mode: "x";
        /** X value. */
        x: number;
    } | {
        mode: "y";
        /** Y value. */
        y: number;
    };
} | {
    kind: "b";
    /** B value. */
    b: string;
};
/** Arms share the first literal property. */
export type SharedFirst = {
    ver: 1;
    type: "a";
    /** A value. */
    a: number;
} | {
    ver: 1;
    type: "b";
    /** B value. */
    b: number;
};
/** No literal property is unique across arms. */
export type NoUnique = {
    ver: 1;
    /** Shared value. */
    value: number;
} | {
    ver: 1;
    /** Shared value. */
    value: string;
};

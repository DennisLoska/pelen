interface Shared {
    /** Shared id. */
    id: string;
}
/** Siblings reuse one hidden type. */
export type Siblings = {
    from: {
        a: 1;
    } & Shared;
    to: {
        b: 2;
    } & Shared;
};
/** Extends a hidden type and reuses it in a nested property. */
export interface Reused extends Shared {
    nested: {
        x: 1;
    } & Shared;
}
interface TreeNode {
    /** Node value. */
    value: number;
    child: {
        deep: 1;
    } & TreeNode;
}
/** Self-referential hidden type. */
export type Tree = {
    root: {
        top: 1;
    } & TreeNode;
};
/**
 * Has a stray backtick in its body.
 *
 * A stray ` backtick.
 *
 * See {@link Siblings} and `code`.
 */
export declare function strayTick(): void;
export {};

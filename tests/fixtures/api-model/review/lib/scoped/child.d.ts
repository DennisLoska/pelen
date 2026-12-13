import type { ScopedBase } from "./base.js";
/** Public child whose inherited members are declared in base.d.ts. */
export interface ScopedChild extends ScopedBase {
    /** Own value. */
    value: number;
}

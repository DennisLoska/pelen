/** A public interface split across two merged declarations. */
export interface MergedRecord {
    /** First field. */
    a: string;
    /** Shared field documented on the first declaration. */
    shared: string;
}
export interface MergedRecord {
    shared: string;
    b: number;
    /** Third field on the second declaration. */
    c: boolean;
}
interface HiddenOverrideBase {
    /** Base doc. */
    value: string | number;
    /** First inherited field. */
    firstInherited: boolean;
    /** Second inherited field. */
    secondInherited: boolean;
}
/** Public interface that narrows an inherited property in a later declaration. */
export interface MergedOverrideChild extends HiddenOverrideBase {}
export interface MergedOverrideChild {
    /** Child doc. */
    value: string;
}
interface HiddenMergedOverride extends HiddenOverrideBase {
    /** Field from the first merged declaration. */
    label: string;
}
interface HiddenMergedOverride {
    /** Hidden override doc. */
    value: string;
}
/** Public interface that inherits a merged hidden base. */
export interface InheritsMergedOverride extends HiddenMergedOverride {}
/** Runtime token merged with a type alias. */
export declare const MergedToken: string;
export type MergedToken = {
    /** Token label. */
    label: string;
};
/** Exported base class with mixed member visibility. */
export declare class BaseBox {
    /** Inherited public method. */
    inheritedPublic(): void;
    protected inheritedProtected(): void;
    private inheritedPrivate(): void;
    /**
     * Inherited internal method.
     * @internal
     */
    inheritedInternal(): void;
}
/** Exported subclass with public, private, protected, ES private, and internal members. */
export declare class Box extends BaseBox {
    /** Public field. */
    visible: number;
    private hidden: number;
    protected guarded: number;
    #secret: number;
    /**
     * Internal field.
     * @internal
     */
    internalMember: number;
    private static hiddenStatic(): void;
    /** Public static method. */
    static publicStatic(): void;
}
/** Links {@link Box.visible}, {@link Box.inheritedPublic}, and {@link Box.publicStatic}. */
export interface PublicMemberLinks {
}
/** Links {@link Box.hidden}, {@link Box.guarded}, {@link Box.#secret}, {@link Box.internalMember}, {@link Box.hiddenStatic}, {@link Box.inheritedProtected}, {@link Box.inheritedPrivate}, and {@link Box.inheritedInternal}. */
export interface PrivateMemberLinks {
}
/** Links {@link Box.doesNotExist}. */
export interface MissingMemberLink {
}
export {};

/** Options for {@link createWidget}. */
export interface WidgetOptions {
    /** Widget name. */
    name: string;
    /**
     * Render retries.
     * @default 3
     */
    retries?: number;
    size?: number;
    /** Optional label without a default. */
    label?: string;
    /** Called after each render. */
    onRender?: () => void;
    /**
     * Nested retry policy.
     * @default undefined — retries are disabled.
     */
    retry?: {
        /** Maximum attempts. @default 2 */
        maxAttempts?: number;
        backoff?: number;
    };
}
/** A rendered widget. */
export interface Widget {
    /** Renders the widget. */
    render(): void;
}
/** Props of {@link Widget} views. */
export interface WidgetProps {
    /** Optional title. */
    title?: string;
}
/** Events emitted by a widget. */
export type WidgetEvent = {
    type: "open";
    /** Opening timestamp. */
    at: number;
} | {
    type: "close";
    reason: string;
};
/** A pair of numbers. */
export type Pair = {
    /** First value. */
    a: number;
    /** Second value. */
    b: number;
};
/** Widget sizes. */
export declare enum WidgetSize {
    /** Small widgets. */
    Small = 0,
    Large = 1
}
interface Base {
    /** Stable identifier. */
    id: string;
}
/** A child record. */
export interface Child extends Base {
    /** Display name. */
    name: string;
}
export {};

import type { Pair, Widget, WidgetEvent, WidgetOptions } from "./types.js";
/**
 * Creates a widget.
 *
 * Widgets render once per call.
 *
 * @param options - Widget options.
 * @returns The new widget.
 * @throws {@link KitError} when `options.name` is empty.
 * @example Basic usage
 * ```ts
 * import { createWidget } from "@fixture/kit/core";
 *
 * const widget = createWidget({ name: "a" });
 * if (widget) {
 *     widget.render();
 * }
 * ```
 */
export declare function createWidget(options: WidgetOptions): Widget;
/**
 * Formats a value.
 *
 * @param value - Value to format.
 * @param digits - Fraction digits.
 * @returns The formatted text.
 * @example
 * ```ts
 * import { format } from "@fixture/kit/core";
 *
 * format(1);
 * format(1, 2);
 * ```
 */
export declare function format(value: number): string;
export declare function format(value: number, digits: number): string;
/**
 * Creates a widget event.
 *
 * @param type - Event type.
 * @returns The event.
 * @example
 * ```ts
 * import { widgetEvent } from "@fixture/kit/core";
 *
 * const event = widgetEvent("open");
 * ```
 */
export declare function widgetEvent(type: "open"): WidgetEvent;
/**
 * Formats quickly.
 *
 * @param value - Value to format.
 * @returns The formatted text.
 * @example
 * ```ts
 * import { quickFormat } from "@fixture/kit/core";
 *
 * const text: string = quickFormat(2);
 * ```
 */
export declare const quickFormat: (value: number) => string;
/**
 * Waits for pending renders.
 *
 * @example
 * ```ts
 * import { promiseVoid } from "@fixture/kit/core";
 *
 * await promiseVoid();
 * ```
 */
export declare function promiseVoid(): Promise<void>;
/**
 * Sums a pair.
 *
 * @param pair - The pair to sum.
 * @returns The sum.
 * @example
 * ```ts
 * import { withBinding } from "@fixture/kit/core";
 *
 * const sum = withBinding({ a: 1, b: 2 });
 * ```
 */
export declare function withBinding({ a, b }: Pair): number;

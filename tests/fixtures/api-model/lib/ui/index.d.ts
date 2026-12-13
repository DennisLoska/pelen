/**
 * Fixture UI components.
 *
 * @packageDocumentation
 */
import type { Component, JSX } from "solid-js";
/** Props of {@link Panel}. */
export interface PanelProps {
    /** Panel title. */
    title: string;
    /** Optional footer content. */
    footer?: JSX.Element;
}
/**
 * Renders a titled panel.
 *
 * @example
 * ```tsx
 * import { Panel } from "@fixture/kit/ui";
 *
 * const view = <Panel title="Hello" />;
 * ```
 */
export declare function Panel(props: PanelProps): JSX.Element;
/** Renders a badge. */
export declare function Badge(props: PanelProps): JSX.Element;
/** Props shared by icons. */
export interface IconProps {
    /** Size in pixels. */
    size?: number;
}
/**
 * Creates an icon component.
 *
 * @param name - Display name.
 * @returns The icon component.
 * @example
 * ```tsx
 * import { createIcon } from "@fixture/kit/ui";
 *
 * const IconStar = createIcon("Star");
 * const view = <IconStar size={16} />;
 * ```
 */
export declare function createIcon(name: string): Component<IconProps>;
/** Geometric dot icon. */
export declare const IconDot: Component<IconProps>;

import { splitProps, type Component, type JSX } from "solid-js";
import { cn } from "../cn.js";

/** Props shared by every inline SVG icon in `@pelen/kit/ui`. */
export interface IconProps extends JSX.SvgSVGAttributes<SVGSVGElement> {
  /** Rendered width and height in pixels or CSS length. @default 16 */
  size?: number | string;
  /** Stroke width in SVG user units. @default 1.75 */
  strokeWidth?: number | string;
  /** Additional classes merged onto the `<svg>` element. */
  class?: string;
}

/**
 * Creates a decorative, `currentColor`-stroked 24×24 geometric icon component.
 * Icons are always `aria-hidden`; label the surrounding interactive control instead.
 *
 * @param displayName - Component name assigned to the returned function (shown in dev tools), for example `"IconDiamond"`.
 * @param renderPaths - Renders the SVG children drawn on the 24×24 `viewBox`.
 * @returns An icon component accepting {@link IconProps} (`size` defaults to `16`, `strokeWidth` to `1.75`).
 * @example
 * ```tsx
 * import { createIcon } from "@pelen/kit/ui";
 *
 * const IconDiamond = createIcon("IconDiamond", () => <path d="M12 3 21 12 12 21 3 12Z" />);
 *
 * export function Gem() {
 *   return <IconDiamond size={20} strokeWidth={2} class="text-primary" />;
 * }
 * ```
 */
export function createIcon(
  displayName: string,
  renderPaths: () => JSX.Element,
): Component<IconProps> {
  const Icon: Component<IconProps> = (props) => {
    const [local, rest] = splitProps(props, ["size", "strokeWidth", "class"]);
    return (
      <svg
        xmlns="http://www.w3.org/2000/svg"
        width={local.size ?? 16}
        height={local.size ?? 16}
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        stroke-width={local.strokeWidth ?? "1.75"}
        stroke-linecap="round"
        stroke-linejoin="round"
        class={cn("shrink-0", local.class)}
        {...rest}
        aria-hidden="true"
      >
        {renderPaths()}
      </svg>
    );
  };
  Object.defineProperty(Icon, "name", { value: displayName });
  return Icon;
}

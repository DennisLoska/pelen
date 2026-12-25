import { splitProps, type JSX } from "solid-js";
import { cn } from "../cn.js";
import { Button, type ButtonProps } from "./button.js";

const ICON_BUTTON_SIZES = {
  xs: "size-6",
  sm: "size-8",
  md: "size-9",
  lg: "size-10",
} as const;

/** Square size preset for {@link IconButton}. */
export type IconButtonSize = keyof typeof ICON_BUTTON_SIZES;

/** Props for {@link IconButton}. */
export interface IconButtonProps extends Omit<ButtonProps, "size" | "children"> {
  /** Accessible name for the icon-only button, rendered as `aria-label`. */
  label: string;
  /** Square dimensions preset (`size-6` / `size-8` / `size-9` / `size-10`). @default "md" */
  size?: IconButtonSize;
  /** Mobile hit area: `"auto"` is at least 44px square below `md`. Defaults to `"compact"` for `size="xs"` and `"auto"` otherwise. */
  touchTarget?: "auto" | "compact";
  /** Icon element rendered inside the square button. */
  children: JSX.Element;
}

/**
 * Square icon-only {@link Button} that always carries an accessible label.
 *
 * @example
 * ```tsx
 * import { IconButton, IconCopy } from "@pelen/kit/ui";
 *
 * export function CopyAction() {
 *   return (
 *     <IconButton label="Copy to clipboard" variant="ghost" size="sm" onClick={() => navigator.clipboard.writeText("pelen")}>
 *       <IconCopy />
 *     </IconButton>
 *   );
 * }
 * ```
 */
export function IconButton(props: IconButtonProps): JSX.Element {
  const [local, rest] = splitProps(props, ["label", "size", "touchTarget", "class", "children"]);
  return (
    <Button
      {...rest}
      size="icon"
      touchTarget={local.touchTarget ?? (local.size === "xs" ? "compact" : "auto")}
      aria-label={local.label}
      class={cn(ICON_BUTTON_SIZES[local.size ?? "md"], local.class)}
    >
      {local.children}
    </Button>
  );
}

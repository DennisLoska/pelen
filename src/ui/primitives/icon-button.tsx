import { mergeProps, splitProps, type JSX } from "solid-js";
import { Button, type ButtonProps } from "./button.js";

/** Props for {@link IconButton}. */
export interface IconButtonProps extends Omit<ButtonProps, "aria-label"> {
  /** Accessible name for the icon-only button, rendered as `aria-label`. */
  label: string;
  /** Height and padding preset. @default "icon" */
  size?: ButtonProps["size"];
}

/** Square icon-only {@link Button} that always carries an accessible label. */
export function IconButton(props: IconButtonProps): JSX.Element {
  const merged = mergeProps({ size: "icon" as const }, props);
  const [local, rest] = splitProps(merged, ["label"]);
  return <Button {...rest} aria-label={local.label} />;
}

import { splitProps, type JSX } from "solid-js";
import { Button, type ButtonProps } from "./button.js";

/** Props for {@link IconButton}. */
export interface IconButtonProps extends Omit<ButtonProps, "size" | "children"> {
  /** Accessible name for the icon-only button, rendered as `aria-label`. */
  label: string;
  /** Icon element rendered inside the square button. */
  children: JSX.Element;
}

/** Square icon-only {@link Button} that always carries an accessible label. */
export function IconButton(props: IconButtonProps): JSX.Element {
  const [local, rest] = splitProps(props, ["label", "children"]);
  return (
    <Button {...rest} size="icon" aria-label={local.label}>
      {local.children}
    </Button>
  );
}

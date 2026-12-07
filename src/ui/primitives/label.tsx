import { splitProps, type JSX } from "solid-js";
import { cn } from "../cn.js";

/** Props for {@link Label}. */
export interface LabelProps extends JSX.LabelHTMLAttributes<HTMLLabelElement> {
  /** Additional classes merged onto the `<label>` element. */
  class?: string;
}

/** Themed native `<label>` for form controls. */
export function Label(props: LabelProps): JSX.Element {
  const [local, rest] = splitProps(props, ["class"]);
  return (
    <label
      class={cn(
        "text-sm font-medium leading-none text-foreground peer-disabled:cursor-not-allowed peer-disabled:opacity-70",
        local.class,
      )}
      {...rest}
    />
  );
}

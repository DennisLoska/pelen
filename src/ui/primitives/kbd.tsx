import { splitProps, type JSX } from "solid-js";
import { cn } from "../cn.js";

/** Props for {@link Kbd}. */
export interface KbdProps extends JSX.HTMLAttributes<HTMLElement> {
  /** Additional classes merged onto the `<kbd>` element. */
  class?: string;
}

/**
 * Inline keyboard shortcut hint rendered as `<kbd>`.
 *
 * @example
 * ```tsx
 * import { Kbd } from "@pelen/kit/ui";
 *
 * export function SendHint() {
 *   return (
 *     <p class="text-sm">
 *       Press <Kbd>Enter</Kbd> to send, <Kbd>Shift</Kbd> + <Kbd>Enter</Kbd> for a new line.
 *     </p>
 *   );
 * }
 * ```
 */
export function Kbd(props: KbdProps): JSX.Element {
  const [local, rest] = splitProps(props, ["class"]);
  return (
    <kbd
      class={cn(
        "pointer-events-none inline-flex h-5 select-none items-center gap-1 rounded border border-border bg-muted px-1.5 font-mono text-[10px] font-medium text-muted-foreground",
        local.class,
      )}
      {...rest}
    />
  );
}

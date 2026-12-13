import { splitProps, type JSX } from "solid-js";
import { cn } from "../cn.js";

/** Props for {@link Textarea}. */
export interface TextareaProps extends JSX.TextareaHTMLAttributes<HTMLTextAreaElement> {
  /** Marks the control invalid (`aria-invalid="true"`) and applies error styling. @default false */
  invalid?: boolean;
  /** Additional classes merged onto the `<textarea>` element. */
  class?: string;
}

/**
 * Themed multi-line native text area.
 *
 * @example
 * ```tsx
 * import { Textarea } from "@pelen/kit/ui";
 *
 * export function SystemPrompt() {
 *   return <Textarea rows={4} placeholder="You are a helpful assistant…" aria-label="System prompt" />;
 * }
 * ```
 */
export function Textarea(props: TextareaProps): JSX.Element {
  const [local, rest] = splitProps(props, ["invalid", "class", "aria-invalid"]);
  return (
    <textarea
      class={cn(
        "flex min-h-[80px] w-full rounded-md border border-input bg-background px-3 py-2 text-sm text-foreground shadow-sm transition-colors placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50 aria-[invalid=true]:border-destructive aria-[invalid=true]:focus-visible:ring-destructive",
        local.class,
      )}
      {...rest}
      aria-invalid={local.invalid ? "true" : local["aria-invalid"]}
    />
  );
}

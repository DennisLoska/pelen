import { splitProps, type JSX } from "solid-js";
import { cn } from "../cn.js";

/** Props for {@link Spinner}. */
export interface SpinnerProps extends JSX.HTMLAttributes<HTMLSpanElement> {
  /** Screen-reader text announced while loading. @default "Loading" */
  label?: string;
  /** Diameter of the spinning ring in pixels. @default 16 */
  size?: number;
  /** Additional classes merged onto the root element. */
  class?: string;
}

/**
 * Animated loading indicator exposed as a polite `role="status"` region.
 *
 * @example
 * ```tsx
 * import { Spinner } from "@pelen/kit/ui";
 *
 * export function Loading() {
 *   return <Spinner label="Loading models" size={20} />;
 * }
 * ```
 */
export function Spinner(props: SpinnerProps): JSX.Element {
  const [local, rest] = splitProps(props, ["label", "size", "class"]);
  return (
    <span role="status" class={cn("inline-flex items-center justify-center", local.class)} {...rest}>
      <svg
        class="animate-spin"
        width={local.size ?? 16}
        height={local.size ?? 16}
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        stroke-width="2"
        stroke-linecap="round"
        aria-hidden="true"
      >
        <path d="M21 12a9 9 0 1 1-6.219-8.56" />
      </svg>
      <span class="sr-only">{local.label ?? "Loading"}</span>
    </span>
  );
}

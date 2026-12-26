import { Show, splitProps, type JSX } from "solid-js";
import { cn } from "../cn.js";
import { usePelenUi } from "../i18n/index.js";

/** Props for {@link Spinner}. */
export interface SpinnerProps extends JSX.HTMLAttributes<HTMLSpanElement> {
  /**
   * Screen-reader text announced while loading. Defaults to the active UI locale's loading label
   * (`"Loading"` in English). Pass `""` for decorative spinners next to visible loading text to
   * suppress the `sr-only` element.
   */
  label?: string;
  /** Diameter of the spinning ring in pixels. @default 16 */
  size?: number;
  /** Additional classes merged onto the root element. */
  class?: string;
}

/**
 * Animated loading indicator exposed as a polite `role="status"` region unless decorative (`label=""`).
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
  const ui = usePelenUi();
  const [local, rest] = splitProps(props, ["label", "size", "class"]);
  const resolvedLabel = (): string =>
    local.label !== undefined ? local.label : ui.messages().primitives.loading;
  const isDecorative = (): boolean => resolvedLabel().length === 0;
  return (
    <span
      role={isDecorative() ? undefined : "status"}
      aria-hidden={isDecorative() ? "true" : undefined}
      class={cn("inline-flex items-center justify-center", local.class)}
      {...rest}
    >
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
      <Show when={!isDecorative()}>
        <span class="sr-only">{resolvedLabel()}</span>
      </Show>
    </span>
  );
}

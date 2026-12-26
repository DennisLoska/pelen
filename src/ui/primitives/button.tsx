import { cva } from "class-variance-authority";
import { mergeProps, Show, splitProps, type JSX } from "solid-js";
import { cn } from "../cn.js";
import { Spinner } from "./spinner.js";

/**
 * Class recipe shared by {@link Button}, {@link IconButton}, and button-styled links.
 *
 * @param props - Optional `variant`, `size` and `touchTarget` keys (plus `class`/`className` to append); omitted `variant` and `size` use `"default"` and `"md"`, and an omitted `touchTarget` adds no touch classes.
 * @returns The class string for the requested variant and size.
 * @example
 * ```tsx
 * import { buttonVariants, cn } from "@pelen/kit/ui";
 *
 * export function DocsLink() {
 *   return (
 *     <a href="https://example.com/docs" class={cn(buttonVariants({ variant: "outline", size: "sm" }), "no-underline")}>
 *       Read the docs
 *     </a>
 *   );
 * }
 * ```
 */
export const buttonVariants = cva(
  "inline-flex cursor-pointer items-center justify-center gap-2 whitespace-nowrap rounded-md text-sm font-medium transition-colors active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background disabled:pointer-events-none disabled:opacity-50 [&_svg]:shrink-0",
  {
    variants: {
      variant: {
        default: "bg-primary text-primary-foreground hover:bg-primary/90",
        secondary: "bg-secondary text-secondary-foreground hover:bg-secondary/80",
        outline: "border border-input bg-background hover:bg-accent hover:text-accent-foreground",
        ghost: "hover:bg-accent hover:text-accent-foreground",
        destructive: "bg-destructive text-destructive-foreground hover:bg-destructive/90",
        link: "text-primary underline-offset-4 hover:underline",
      },
      size: {
        sm: "h-8 px-3 text-xs",
        md: "h-9 px-4",
        lg: "h-10 px-8",
        icon: "size-9",
      },
      touchTarget: {
        auto: "max-md:min-h-11",
        compact: "",
      },
    },
    compoundVariants: [
      {
        size: "icon",
        touchTarget: "auto",
        class: "max-md:min-w-11",
      },
    ],
    defaultVariants: {
      variant: "default",
      size: "md",
    },
  },
);

/** Props for {@link Button}. */
export interface ButtonProps extends JSX.ButtonHTMLAttributes<HTMLButtonElement> {
  /** Visual style of the button. @default "default" */
  variant?: "default" | "secondary" | "outline" | "ghost" | "destructive" | "link";
  /** Height and padding preset. @default "md" */
  size?: "sm" | "md" | "lg" | "icon";
  /** Mobile hit area: `"auto"` is at least 44px tall (44px square for `size="icon"`) below `md`, `"compact"` keeps the desktop height. @default "auto" */
  touchTarget?: "auto" | "compact";
  /** Shows a spinner, sets `aria-busy="true"`, and disables the button. @default false */
  loading?: boolean;
  /** Native button type; defaults to a non-submitting button. @default "button" */
  type?: "button" | "submit" | "reset";
  /** Additional classes merged onto the `<button>` element. */
  class?: string;
}

/**
 * Themed native `<button>` with variants and a loading state.
 *
 * @example
 * ```tsx
 * import { Button } from "@pelen/kit/ui";
 *
 * export function Actions() {
 *   return (
 *     <div class="flex flex-wrap gap-2">
 *       <Button onClick={() => console.log("saved")}>Save changes</Button>
 *       <Button variant="outline" size="sm">Cancel</Button>
 *       <Button variant="destructive" size="sm">Delete</Button>
 *       <Button loading>Saving…</Button>
 *     </div>
 *   );
 * }
 * ```
 */
export function Button(props: ButtonProps): JSX.Element {
  const merged = mergeProps({ type: "button" as const }, props);
  const [local, rest] = splitProps(merged, [
    "variant",
    "size",
    "touchTarget",
    "loading",
    "disabled",
    "class",
    "children",
  ]);
  return (
    <button
      {...rest}
      class={cn(
        buttonVariants({
          variant: local.variant,
          size: local.size,
          touchTarget: local.touchTarget ?? "auto",
        }),
        local.class,
      )}
      disabled={local.disabled || local.loading}
      aria-busy={local.loading ? "true" : rest["aria-busy"]}
    >
      <Show when={local.loading}>
        <Spinner aria-hidden="true" label="" />
      </Show>
      {local.children}
    </button>
  );
}

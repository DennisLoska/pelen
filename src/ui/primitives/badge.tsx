import { cva } from "class-variance-authority";
import { splitProps, type JSX } from "solid-js";
import { cn } from "../cn.js";

/** Class recipe for {@link Badge}. */
export const badgeVariants = cva(
  "inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-xs font-medium whitespace-nowrap transition-colors",
  {
    variants: {
      variant: {
        default: "border-transparent bg-primary text-primary-foreground",
        secondary: "border-transparent bg-secondary text-secondary-foreground",
        outline: "border-border text-foreground",
        destructive: "border-transparent bg-destructive text-destructive-foreground",
        success: "border-transparent bg-success text-success-foreground",
        warning: "border-transparent bg-warning text-warning-foreground",
        info: "border-transparent bg-info text-info-foreground",
      },
    },
    defaultVariants: {
      variant: "default",
    },
  },
);

/** Props for {@link Badge}. */
export interface BadgeProps extends JSX.HTMLAttributes<HTMLSpanElement> {
  /** Semantic color of the badge. @default "default" */
  variant?: "default" | "secondary" | "outline" | "destructive" | "success" | "warning" | "info";
  /** Additional classes merged onto the `<span>` element. */
  class?: string;
}

/** Compact inline status label. */
export function Badge(props: BadgeProps): JSX.Element {
  const [local, rest] = splitProps(props, ["variant", "class"]);
  return <span class={cn(badgeVariants({ variant: local.variant }), local.class)} {...rest} />;
}

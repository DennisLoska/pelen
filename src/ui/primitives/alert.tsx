import { cva } from "class-variance-authority";
import { splitProps, type JSX } from "solid-js";
import { cn } from "../cn.js";

const alertVariants = cva(
  "relative flex w-full flex-col gap-1 rounded-lg border px-4 py-3 text-sm [&>svg]:absolute [&>svg]:left-4 [&>svg]:top-3.5 [&>svg~*]:pl-7",
  {
    variants: {
      variant: {
        default: "border-border bg-card text-card-foreground",
        info: "border-info/50 bg-card text-info",
        success: "border-success/50 bg-card text-success",
        warning: "border-warning/50 bg-card text-warning",
        destructive: "border-destructive/50 bg-card text-destructive",
      },
    },
    defaultVariants: {
      variant: "default",
    },
  },
);

/** Props for {@link Alert}. */
export interface AlertProps extends JSX.HTMLAttributes<HTMLDivElement> {
  /** Semantic tone; `"destructive"` uses `role="alert"`, all others `role="status"`. @default "default" */
  variant?: "default" | "info" | "success" | "warning" | "destructive";
  /** Additional classes merged onto the alert container. */
  class?: string;
}

/**
 * Inline callout for contextual feedback messages.
 *
 * @example
 * ```tsx
 * import { Alert, AlertDescription, AlertTitle } from "@pelen/kit/ui";
 *
 * export function CooldownNotice() {
 *   return (
 *     <Alert variant="warning">
 *       <AlertTitle>Provider cooling down</AlertTitle>
 *       <AlertDescription>Requests fall back to the next Route until the Cooldown ends.</AlertDescription>
 *     </Alert>
 *   );
 * }
 * ```
 */
export function Alert(props: AlertProps): JSX.Element {
  const [local, rest] = splitProps(props, ["variant", "class"]);
  return (
    <div
      {...rest}
      role={local.variant === "destructive" ? "alert" : "status"}
      class={cn(alertVariants({ variant: local.variant }), local.class)}
    />
  );
}

/** Props for {@link AlertTitle}. */
export interface AlertTitleProps extends JSX.HTMLAttributes<HTMLDivElement> {
  /** Additional classes merged onto the title element. */
  class?: string;
}

/**
 * Emphasized first line of an {@link Alert}.
 *
 * @example
 * ```tsx
 * import { Alert, AlertDescription, AlertTitle } from "@pelen/kit/ui";
 *
 * export function CooldownNotice() {
 *   return (
 *     <Alert variant="warning">
 *       <AlertTitle>Provider cooling down</AlertTitle>
 *       <AlertDescription>Requests fall back to the next Route until the Cooldown ends.</AlertDescription>
 *     </Alert>
 *   );
 * }
 * ```
 */
export function AlertTitle(props: AlertTitleProps): JSX.Element {
  const [local, rest] = splitProps(props, ["class"]);
  return <div class={cn("font-medium leading-none tracking-tight", local.class)} {...rest} />;
}

/** Props for {@link AlertDescription}. */
export interface AlertDescriptionProps extends JSX.HTMLAttributes<HTMLDivElement> {
  /** Additional classes merged onto the description element. */
  class?: string;
}

/**
 * Supporting body text of an {@link Alert}.
 *
 * @example
 * ```tsx
 * import { Alert, AlertDescription, AlertTitle } from "@pelen/kit/ui";
 *
 * export function CooldownNotice() {
 *   return (
 *     <Alert variant="warning">
 *       <AlertTitle>Provider cooling down</AlertTitle>
 *       <AlertDescription>Requests fall back to the next Route until the Cooldown ends.</AlertDescription>
 *     </Alert>
 *   );
 * }
 * ```
 */
export function AlertDescription(props: AlertDescriptionProps): JSX.Element {
  const [local, rest] = splitProps(props, ["class"]);
  return <div class={cn("text-sm opacity-90 [&_p]:leading-relaxed", local.class)} {...rest} />;
}

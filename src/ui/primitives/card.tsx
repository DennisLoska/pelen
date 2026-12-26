import { splitProps, type JSX } from "solid-js";
import { cn } from "../cn.js";

/** Props for {@link Card}. */
export interface CardProps extends JSX.HTMLAttributes<HTMLDivElement> {
  /** Additional classes merged onto the card container. */
  class?: string;
}

/**
 * Bordered surface that groups related content.
 *
 * @example
 * ```tsx
 * import { Button, Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@pelen/kit/ui";
 *
 * export function UsageCard() {
 *   return (
 *     <Card class="max-w-sm">
 *       <CardHeader>
 *         <CardTitle>Monthly usage</CardTitle>
 *         <CardDescription>Tokens routed across all providers.</CardDescription>
 *       </CardHeader>
 *       <CardContent>1.2M tokens</CardContent>
 *       <CardFooter>
 *         <Button size="sm" variant="outline">View report</Button>
 *       </CardFooter>
 *     </Card>
 *   );
 * }
 * ```
 */
export function Card(props: CardProps): JSX.Element {
  const [local, rest] = splitProps(props, ["class"]);
  return (
    <div
      class={cn("min-w-0 rounded-lg border border-border bg-card text-card-foreground shadow-sm", local.class)}
      {...rest}
    />
  );
}

/** Props for {@link CardHeader}. */
export interface CardHeaderProps extends JSX.HTMLAttributes<HTMLDivElement> {
  /** Additional classes merged onto the header container. */
  class?: string;
}

/**
 * Top section of a {@link Card} holding its title and description.
 *
 * @example
 * ```tsx
 * import { Button, Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@pelen/kit/ui";
 *
 * export function UsageCard() {
 *   return (
 *     <Card class="max-w-sm">
 *       <CardHeader>
 *         <CardTitle>Monthly usage</CardTitle>
 *         <CardDescription>Tokens routed across all providers.</CardDescription>
 *       </CardHeader>
 *       <CardContent>1.2M tokens</CardContent>
 *       <CardFooter>
 *         <Button size="sm" variant="outline">View report</Button>
 *       </CardFooter>
 *     </Card>
 *   );
 * }
 * ```
 */
export function CardHeader(props: CardHeaderProps): JSX.Element {
  const [local, rest] = splitProps(props, ["class"]);
  return <div class={cn("flex min-w-0 flex-col gap-1.5 p-6", local.class)} {...rest} />;
}

/** Props for {@link CardTitle}. */
export interface CardTitleProps extends JSX.HTMLAttributes<HTMLHeadingElement> {
  /** Additional classes merged onto the `<h3>` element. */
  class?: string;
}

/**
 * Card heading rendered as an `<h3>`.
 *
 * @example
 * ```tsx
 * import { Button, Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@pelen/kit/ui";
 *
 * export function UsageCard() {
 *   return (
 *     <Card class="max-w-sm">
 *       <CardHeader>
 *         <CardTitle>Monthly usage</CardTitle>
 *         <CardDescription>Tokens routed across all providers.</CardDescription>
 *       </CardHeader>
 *       <CardContent>1.2M tokens</CardContent>
 *       <CardFooter>
 *         <Button size="sm" variant="outline">View report</Button>
 *       </CardFooter>
 *     </Card>
 *   );
 * }
 * ```
 */
export function CardTitle(props: CardTitleProps): JSX.Element {
  const [local, rest] = splitProps(props, ["class"]);
  return (
    <h3 class={cn("min-w-0 break-words text-lg font-semibold leading-none tracking-tight", local.class)} {...rest} />
  );
}

/** Props for {@link CardDescription}. */
export interface CardDescriptionProps extends JSX.HTMLAttributes<HTMLParagraphElement> {
  /** Additional classes merged onto the `<p>` element. */
  class?: string;
}

/**
 * Muted supporting text below a {@link CardTitle}.
 *
 * @example
 * ```tsx
 * import { Button, Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@pelen/kit/ui";
 *
 * export function UsageCard() {
 *   return (
 *     <Card class="max-w-sm">
 *       <CardHeader>
 *         <CardTitle>Monthly usage</CardTitle>
 *         <CardDescription>Tokens routed across all providers.</CardDescription>
 *       </CardHeader>
 *       <CardContent>1.2M tokens</CardContent>
 *       <CardFooter>
 *         <Button size="sm" variant="outline">View report</Button>
 *       </CardFooter>
 *     </Card>
 *   );
 * }
 * ```
 */
export function CardDescription(props: CardDescriptionProps): JSX.Element {
  const [local, rest] = splitProps(props, ["class"]);
  return <p class={cn("min-w-0 break-words text-sm text-muted-foreground", local.class)} {...rest} />;
}

/** Props for {@link CardContent}. */
export interface CardContentProps extends JSX.HTMLAttributes<HTMLDivElement> {
  /** Additional classes merged onto the content container. */
  class?: string;
}

/**
 * Main body of a {@link Card}.
 *
 * @example
 * ```tsx
 * import { Button, Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@pelen/kit/ui";
 *
 * export function UsageCard() {
 *   return (
 *     <Card class="max-w-sm">
 *       <CardHeader>
 *         <CardTitle>Monthly usage</CardTitle>
 *         <CardDescription>Tokens routed across all providers.</CardDescription>
 *       </CardHeader>
 *       <CardContent>1.2M tokens</CardContent>
 *       <CardFooter>
 *         <Button size="sm" variant="outline">View report</Button>
 *       </CardFooter>
 *     </Card>
 *   );
 * }
 * ```
 */
export function CardContent(props: CardContentProps): JSX.Element {
  const [local, rest] = splitProps(props, ["class"]);
  return <div class={cn("min-w-0 p-6 pt-0", local.class)} {...rest} />;
}

/** Props for {@link CardFooter}. */
export interface CardFooterProps extends JSX.HTMLAttributes<HTMLDivElement> {
  /** Additional classes merged onto the footer container. */
  class?: string;
}

/**
 * Bottom row of a {@link Card}, typically holding actions.
 *
 * @example
 * ```tsx
 * import { Button, Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@pelen/kit/ui";
 *
 * export function UsageCard() {
 *   return (
 *     <Card class="max-w-sm">
 *       <CardHeader>
 *         <CardTitle>Monthly usage</CardTitle>
 *         <CardDescription>Tokens routed across all providers.</CardDescription>
 *       </CardHeader>
 *       <CardContent>1.2M tokens</CardContent>
 *       <CardFooter>
 *         <Button size="sm" variant="outline">View report</Button>
 *       </CardFooter>
 *     </Card>
 *   );
 * }
 * ```
 */
export function CardFooter(props: CardFooterProps): JSX.Element {
  const [local, rest] = splitProps(props, ["class"]);
  return <div class={cn("flex min-w-0 items-center gap-2 p-6 pt-0", local.class)} {...rest} />;
}
